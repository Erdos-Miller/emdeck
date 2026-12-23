use super::*;
use std::path::PathBuf;

fn run(root: &Path, args: &[&str]) -> String {
    let output = git::process(root, args)
        .env("GIT_CONFIG_GLOBAL", root.join("empty-global-config"))
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn repository() -> (tempfile::TempDir, PathBuf) {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    run(&root, &["init", "-b", "main"]);
    run(&root, &["config", "user.name", "Alice Example"]);
    run(&root, &["config", "user.email", "alice@example.test"]);
    run(&root, &["config", "commit.gpgsign", "false"]);
    run(&root, &["config", "core.autocrlf", "false"]);
    run(&root, &["config", "core.hooksPath", ".no-hooks"]);
    fs::write(root.join("notes.ts"), "first\nsecond\nthird\n").unwrap();
    run(&root, &["add", "--", "notes.ts"]);
    run(&root, &["commit", "-m", "Initial lines"]);
    (directory, root)
}

fn request(path: &str, line: usize, content: &str) -> Request {
    Request {
        path: path.into(),
        line,
        content: content.into(),
    }
}

fn value(root: &Path, path: &str, line: usize, content: &str) -> serde_json::Value {
    serde_json::to_value(read(root, &request(path, line, content)).unwrap()).unwrap()
}

#[test]
fn attributes_actual_editor_lines_to_authors_without_saving_or_staging() {
    let (_directory, root) = repository();
    run(&root, &["config", "user.name", "Bob Example"]);
    run(&root, &["config", "user.email", "bob@example.test"]);
    let saved = "first\nsecond changed\nthird\n";
    fs::write(root.join("notes.ts"), saved).unwrap();
    run(&root, &["add", "--", "notes.ts"]);
    run(&root, &["commit", "-m", "Change the second line"]);
    let head = run(&root, &["rev-parse", "HEAD"]).trim().to_owned();
    let index = fs::read(root.join(".git/index")).unwrap();
    let buffer = format!("unsaved heading\n{saved}");
    let blame = value(&root, "notes.ts", 3, &buffer);
    assert_eq!(blame["kind"], "committed");
    assert_eq!(blame["author"], "Bob Example");
    assert_eq!(blame["email"], "bob@example.test");
    assert_eq!(blame["hash"], head);
    assert_eq!(blame["summary"], "Change the second line");
    assert_eq!(blame["originalLine"], 2);
    assert_eq!(blame["originalPath"], "notes.ts");
    assert!(blame["timestamp"].as_i64().unwrap() > 0);
    assert_eq!(
        value(&root, "notes.ts", 2, &buffer)["author"],
        "Alice Example"
    );
    assert_eq!(value(&root, "notes.ts", 1, &buffer)["kind"], "uncommitted");
    assert_eq!(
        value(&root, "notes.ts", 3, "first\nsecond changed\nnew draft\n")["kind"],
        "uncommitted"
    );
    assert_eq!(fs::read_to_string(root.join("notes.ts")).unwrap(), saved);
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);
    assert!(run(&root, &["status", "--porcelain"]).is_empty());
    assert_eq!(run(&root, &["rev-parse", "HEAD"]).trim(), head);
}

#[test]
fn committed_and_staged_renames_preserve_original_authorship_and_literal_paths() {
    let (_directory, root) = repository();
    let path = "renamed [one] ü.ts";
    run(&root, &["mv", "--", "notes.ts", path]);
    let content = fs::read_to_string(root.join(path)).unwrap();
    let staged = value(&root, path, 2, &content);
    assert_eq!(staged["author"], "Alice Example");
    assert_eq!(staged["originalPath"], "notes.ts");
    run(&root, &["commit", "-m", "Rename the file"]);
    let committed = value(&root, path, 2, &content);
    assert_eq!(committed["author"], "Alice Example");
    assert_eq!(committed["originalPath"], "notes.ts");
    fs::write(root.join(path), "new first\nsecond\nthird\n").unwrap();
    run(&root, &["add", "--", path]);
    run(&root, &["commit", "-m", "Edit Unicode path"]);
    assert_eq!(
        value(&root, path, 1, "new first\nsecond\nthird\n")["originalPath"],
        path
    );
}

#[test]
fn no_history_and_final_empty_lines_have_no_invented_author() {
    let (_directory, root) = repository();
    fs::write(root.join("new.ts"), "new\n").unwrap();
    assert_eq!(value(&root, "new.ts", 1, "new\n")["kind"], "no-history");
    assert_eq!(
        value(&root, "notes.ts", 4, "first\nsecond\nthird\n")["kind"],
        "uncommitted"
    );
    assert_eq!(value(&root, "notes.ts", 1, "")["kind"], "uncommitted");
    run(&root, &["add", "--", "new.ts"]);
    // A newly staged line still must not borrow an author from another file.
    let staged = value(&root, "new.ts", 1, "new\n");
    assert_ne!(staged["kind"], "committed");
    let unborn = tempfile::tempdir().unwrap();
    let empty_root = unborn.path().canonicalize().unwrap();
    run(&empty_root, &["init", "-b", "main"]);
    fs::write(empty_root.join("new.ts"), "new\n").unwrap();
    run(&empty_root, &["add", "--", "new.ts"]);
    assert_eq!(
        value(&empty_root, "new.ts", 1, "new\n")["kind"],
        "no-history"
    );
}

#[test]
fn crlf_buffers_keep_line_mapping_and_ignore_external_text_conversion() {
    let (_directory, root) = repository();
    run(&root, &["config", "core.autocrlf", "true"]);
    run(&root, &["config", "blame.blankBoundary", "true"]);
    run(
        &root,
        &[
            "config",
            "diff.blame-test.textconv",
            "this-command-must-not-run",
        ],
    );
    fs::write(root.join(".gitattributes"), "*.ts diff=blame-test\n").unwrap();
    let blame = value(&root, "notes.ts", 2, "first\r\nsecond\r\nthird\r\n");
    assert_eq!(blame["author"], "Alice Example");
    assert_eq!(blame["originalLine"], 2);
}

#[test]
fn rejects_invalid_paths_lines_binary_and_oversized_buffers() {
    let (_directory, root) = repository();
    for path in [
        "",
        "../outside.ts",
        ".git/config",
        "notes.ts\0",
        "/notes.ts",
    ] {
        assert!(read(&root, &request(path, 1, "first")).is_err(), "{path}");
    }
    for line in [0, 5, usize::MAX] {
        assert!(read(&root, &request("notes.ts", line, "first\nsecond\nthird\n")).is_err());
    }
    assert!(read(&root, &request("notes.ts", 1, "binary\0data"))
        .unwrap_err()
        .contains("text files"));
    assert!(read(
        &root,
        &request(
            "notes.ts",
            1,
            &"x".repeat(workspace::MAX_FILE_SIZE as usize + 1)
        )
    )
    .unwrap_err()
    .contains("5 MB"));
    let directory = tempfile::tempdir().unwrap();
    fs::write(directory.path().join("plain.txt"), "text").unwrap();
    assert!(read(
        &directory.path().canonicalize().unwrap(),
        &request("plain.txt", 1, "text")
    )
    .unwrap_err()
    .contains("local Git repository"));
}

#[test]
fn streams_large_unsaved_buffers_through_stdin_without_losing_committed_lines() {
    let (_directory, root) = repository();
    let buffer = format!("first\nsecond\nthird\n{}", "draft\n".repeat(50000));
    assert_eq!(
        value(&root, "notes.ts", 2, &buffer)["author"],
        "Alice Example"
    );
}

#[test]
fn parses_quoted_paths_and_rejects_malformed_attributions() {
    assert_eq!(
        decode_path(r#""folder/a\t\"name\".ts""#).unwrap(),
        "folder/a\t\"name\".ts"
    );
    assert_eq!(decode_path(r#""caf\303\251.ts""#).unwrap(), "café.ts");
    assert!(decode_path(r#""bad\9.ts""#).is_err());
    assert!(parse("garbage", 1).is_err());
    let hash = "f".repeat(64);
    let porcelain = format!("{hash} 7 3 1\nauthor Ada Example\nauthor-mail <ada@example.test>\nauthor-time 1735689600\nsummary Add support\nfuture-header ignored\nfilename old.ts\n\tsummary this is source text\n");
    let blame = serde_json::to_value(parse(&porcelain, 3).unwrap()).unwrap();
    assert_eq!(blame["summary"], "Add support");
    assert_eq!(blame["originalLine"], 7);
    assert!(parse(&porcelain, 7).is_err());
}

#[cfg(unix)]
#[test]
fn rejects_links_inside_or_outside_the_project() {
    let (_directory, root) = repository();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("outside.ts"), "outside").unwrap();
    for (name, target) in [
        ("local.ts", root.join("notes.ts")),
        ("external.ts", outside.path().join("outside.ts")),
    ] {
        std::os::unix::fs::symlink(target, root.join(name)).unwrap();
        assert!(read(&root, &request(name, 1, "first")).is_err());
    }
}
