use crate::{error, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::{collections::HashMap, io::Write, path::Path};

const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
const MAX_SESSION_BYTES: usize = 100 * 1024 * 1024;
const MAX_CHUNK_BASE64: usize = 64 * 1024;

struct Upload {
    file: tempfile::NamedTempFile,
    size: usize,
    received: usize,
}

#[derive(Default)]
pub struct Attachments {
    directory: Option<tempfile::TempDir>,
    uploads: HashMap<String, Upload>,
    bytes: usize,
}

impl Attachments {
    pub fn cancel(&mut self, id: &str) {
        self.uploads.remove(id);
    }
    pub fn clear(&mut self) {
        self.uploads.clear();
    }
    pub fn begin(&mut self, name: &str, size: usize) -> Result<String> {
        let reserved: usize = self.uploads.values().map(|upload| upload.size).sum();
        if size > MAX_FILE_BYTES
            || self.bytes + reserved + size > MAX_SESSION_BYTES
            || self.uploads.len() >= 16
        {
            return Err(
                "Attachments are limited to 10 MiB per file and 100 MiB per session.".into(),
            );
        }
        if self.directory.is_none() {
            let directory = tempfile::Builder::new()
                .prefix("emdeck-attachments-")
                .tempdir()
                .map_err(error)?;
            crate::protect_private_path(directory.path())?;
            self.directory = Some(directory);
        }
        let name: String = name
            .chars()
            .map(|ch| {
                if ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                    ch
                } else {
                    '_'
                }
            })
            .take(100)
            .collect();
        let file = tempfile::Builder::new()
            .prefix("paste-")
            .suffix(&format!(
                "-{}",
                if name.is_empty() {
                    "clipboard.png"
                } else {
                    &name
                }
            ))
            .tempfile_in(self.directory.as_ref().unwrap().path())
            .map_err(error)?;
        let id = uuid::Uuid::new_v4().to_string();
        self.uploads.insert(
            id.clone(),
            Upload {
                file,
                size,
                received: 0,
            },
        );
        Ok(id)
    }

    pub fn chunk(
        &mut self,
        id: &str,
        data: &str,
        done: bool,
        shell: &str,
    ) -> Result<Option<String>> {
        let mut upload = self
            .uploads
            .remove(id)
            .ok_or("Attachment upload is no longer active.")?;
        if data.len() > MAX_CHUNK_BASE64 {
            return Err("Attachment chunk exceeds its limit.".into());
        }
        let bytes = STANDARD.decode(data).map_err(error)?;
        if upload.received + bytes.len() > upload.size {
            return Err("Attachment exceeds its declared size.".into());
        }
        upload.file.write_all(&bytes).map_err(error)?;
        upload.received += bytes.len();
        if !done {
            self.uploads.insert(id.into(), upload);
            return Ok(None);
        }
        if upload.received != upload.size {
            return Err("Attachment is incomplete.".into());
        }
        upload.file.flush().map_err(error)?;
        let input = quote_path(shell, upload.file.path())?;
        upload.file.keep().map_err(error)?;
        self.bytes += upload.size;
        Ok(Some(input))
    }
}

fn quote_path(shell: &str, path: &Path) -> Result<String> {
    let value = path.to_string_lossy();
    let shell = if shell.is_empty() && cfg!(windows) {
        "powershell.exe"
    } else {
        shell
    };
    let name = Path::new(shell)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let quoted = match name.as_str() {
        "powershell" | "pwsh" => format!("'{}'", value.replace('\'', "''")),
        "cmd" => {
            if value.contains(['%', '!', '"']) {
                return Err("This attachment path cannot be pasted safely into cmd.exe.".into());
            }
            format!("\"{value}\"")
        }
        _ => {
            let value = if cfg!(windows) {
                value.replace('\\', "/")
            } else {
                value.into_owned()
            };
            format!("'{}'", value.replace('\'', "'\\''"))
        }
    };
    Ok(format!("{quoted} "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_are_bounded_and_files_live_only_with_the_session() {
        let path = {
            let mut attachments = Attachments::default();
            let id = attachments.begin("../screen shot.png", 5).unwrap();
            assert!(attachments
                .chunk(&id, &STANDARD.encode(b"he"), false, "zsh")
                .unwrap()
                .is_none());
            let input = attachments
                .chunk(&id, &STANDARD.encode(b"llo"), true, "zsh")
                .unwrap()
                .unwrap();
            let path = input.trim().trim_matches('\'').replace("'\\''", "'");
            assert_eq!(std::fs::read(&path).unwrap(), b"hello");
            assert!(path.ends_with("screen_shot.png"));
            path
        };
        assert!(!Path::new(&path).exists());
    }

    #[test]
    fn rejects_oversize_and_incomplete_uploads() {
        let mut attachments = Attachments::default();
        assert!(attachments.begin("big.png", MAX_FILE_BYTES + 1).is_err());
        let id = attachments.begin("small.png", 1).unwrap();
        assert!(attachments
            .chunk(&id, &STANDARD.encode(b"ab"), true, "bash")
            .is_err());
        assert!(attachments.chunk(&id, "", true, "bash").is_err());
    }
}
