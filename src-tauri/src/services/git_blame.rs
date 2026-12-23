use crate::services::{git, workspace};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Component, Path},
    process::Stdio,
};
use workspace::{err, Result};

#[derive(Deserialize)]
pub struct Request {
    pub path: String,
    pub line: usize,
    pub content: String,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Attribution {
    Committed {
        hash: String,
        author: String,
        email: String,
        timestamp: i64,
        summary: String,
        original_path: String,
        original_line: usize,
    },
    Uncommitted,
    NoHistory,
}

fn validate(root: &Path, request: &Request) -> Result<()> {
    if request.content.len() as u64 > workspace::MAX_FILE_SIZE {
        return Err("Git blame supports editor contents up to 5 MB.".into());
    }
    if request.content.contains('\0') {
        return Err("Git blame is only available for text files.".into());
    }
    if request.path.is_empty()
        || request.path.contains('\0')
        || Path::new(&request.path)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("Choose a file inside the open project.".into());
    }
    let resolved = workspace::resolve(root, &request.path, true)?;
    let mut ancestor = root.to_path_buf();
    for part in Path::new(&request.path).components() {
        ancestor.push(part);
        if fs::symlink_metadata(&ancestor)
            .map_err(err)?
            .file_type()
            .is_symlink()
        {
            return Err("Git blame is unavailable for symbolic links.".into());
        }
    }
    if !resolved.is_file() {
        return Err("Choose a text file for Git blame.".into());
    }
    let editor_lines = request
        .content
        .bytes()
        .filter(|byte| *byte == b'\n')
        .count()
        + 1;
    if request.line == 0 || request.line > editor_lines {
        return Err("The selected line is outside this document.".into());
    }
    Ok(())
}

pub fn read(root: &Path, request: &Request) -> Result<Attribution> {
    validate(root, request)?;
    git::run(root, &["rev-parse", "--show-toplevel"])
        .map_err(|error| format!("Git blame requires a local Git repository. {error}"))?;
    let indexed = git::run(
        root,
        &[
            "--literal-pathspecs",
            "ls-files",
            "--stage",
            "-z",
            "--",
            &request.path,
        ],
    )?;
    if indexed.is_empty() || git::run(root, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return Ok(Attribution::NoHistory);
    }
    if indexed
        .split('\0')
        .filter(|entry| !entry.is_empty())
        .any(|entry| !entry.starts_with("100644 ") && !entry.starts_with("100755 "))
    {
        return Err("Git blame is unavailable for symbolic links and submodules.".into());
    }
    // CodeMirror has a final empty line after a newline; Git has no line to attribute there.
    if request.line > request.content.lines().count() {
        return Ok(Attribution::Uncommitted);
    }
    let range = format!("{},{}", request.line, request.line);
    let mut child = git::process(
        root,
        &[
            "--literal-pathspecs",
            "-c",
            "core.quotePath=false",
            "-c",
            "blame.blankBoundary=false",
            "blame",
            "--root",
            "--line-porcelain",
            "--encoding=UTF-8",
            "--no-textconv",
            "--no-ext-diff",
            "-L",
            &range,
            "--contents",
            "-",
            "--",
            &request.path,
        ],
    )
    .env("GIT_NO_LAZY_FETCH", "1")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(err)?;
    let mut input = child.stdin.take().ok_or("Could not open Git input.")?;
    // Drain output while feeding the buffer, including when Git rejects a large input early.
    let (output, written) = std::thread::scope(|scope| {
        let writer = scope.spawn(move || input.write_all(request.content.as_bytes()));
        let output = child.wait_with_output();
        (output, writer.join())
    });
    let output = output.map_err(err)?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    written
        .map_err(|_| "Could not send editor contents to Git.")?
        .map_err(err)?;
    parse(
        &String::from_utf8(output.stdout).map_err(err)?,
        request.line,
    )
}

fn parse(raw: &str, requested_line: usize) -> Result<Attribution> {
    let mut lines = raw.lines();
    let header: Vec<_> = lines
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .collect();
    if header.len() != 4
        || ![40, 64].contains(&header[0].len())
        || !header[0].bytes().all(|byte| byte.is_ascii_hexdigit())
        || header[2].parse::<usize>().ok() != Some(requested_line)
        || header[3] != "1"
    {
        return Err("Git returned an invalid line attribution.".into());
    }
    if header[0].bytes().all(|byte| byte == b'0') {
        return Ok(Attribution::Uncommitted);
    }
    let original_line = header[1].parse::<usize>().map_err(err)?;
    let fields: std::collections::HashMap<_, _> = lines
        .take_while(|line| !line.starts_with('\t'))
        .filter_map(|line| line.split_once(' '))
        .collect();
    let field = |key| {
        fields
            .get(key)
            .copied()
            .ok_or_else(|| format!("Git blame omitted {key}."))
    };
    Ok(Attribution::Committed {
        hash: header[0].into(),
        author: field("author")?.into(),
        email: field("author-mail")?
            .trim_start_matches('<')
            .trim_end_matches('>')
            .into(),
        timestamp: field("author-time")?.parse::<i64>().map_err(err)?,
        summary: field("summary")?.into(),
        original_path: decode_path(field("filename")?)?,
        original_line,
    })
}

fn decode_path(path: &str) -> Result<String> {
    if !path.starts_with('"') {
        return Ok(path.into());
    }
    let raw = path
        .strip_prefix('"')
        .and_then(|value| value.strip_suffix('"'))
        .ok_or("Invalid quoted Git path.")?;
    let mut bytes = raw.bytes();
    let mut decoded = Vec::new();
    while let Some(byte) = bytes.next() {
        if byte != b'\\' {
            decoded.push(byte);
            continue;
        }
        let escaped = bytes.next().ok_or("Invalid Git path escape.")?;
        decoded.push(match escaped {
            b'"' | b'\\' => escaped,
            b'a' => 7,
            b'b' => 8,
            b't' => b'\t',
            b'n' => b'\n',
            b'v' => 11,
            b'f' => 12,
            b'r' => b'\r',
            b'0'..=b'3' => {
                let second = bytes
                    .next()
                    .filter(|byte| (b'0'..=b'7').contains(byte))
                    .ok_or("Invalid Git path escape.")?;
                let third = bytes
                    .next()
                    .filter(|byte| (b'0'..=b'7').contains(byte))
                    .ok_or("Invalid Git path escape.")?;
                (escaped - b'0') * 64 + (second - b'0') * 8 + (third - b'0')
            }
            _ => return Err("Invalid Git path escape.".into()),
        });
    }
    String::from_utf8(decoded).map_err(err)
}

#[cfg(test)]
#[path = "git_blame_tests.rs"]
mod tests;
