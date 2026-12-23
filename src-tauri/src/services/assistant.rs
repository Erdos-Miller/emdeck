use crate::services::{
    codex_usage,
    workspace::{err, Result},
};
use std::{
    fs,
    io::Write,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub fn ask(prompt: &str) -> Result<String> {
    if prompt.trim().is_empty() || prompt.len() > 16_000 {
        return Err("Assistant request must contain 1–16,000 bytes.".into());
    }
    let directory = tempfile::Builder::new()
        .prefix("emdeck-assistant-")
        .tempdir()
        .map_err(err)?;
    let output = directory.path().join("reply.txt");
    let stdout = directory.path().join("stdout.txt");
    let errors = directory.path().join("errors.txt");
    let mut command = Command::new(codex_usage::binary()?);
    command
        .args([
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "--model",
            "gpt-6-sol",
            "--config",
            "model_reasoning_effort=\"low\"",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--output-last-message",
        ])
        .arg(&output)
        .arg("-");
    command
        .current_dir(directory.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::from(fs::File::create(&stdout).map_err(err)?))
        .stderr(Stdio::from(fs::File::create(&errors).map_err(err)?));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(err)?;
    if let Some(mut input) = child.stdin.take() {
        input.write_all(prompt.as_bytes()).map_err(err)?;
    }
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            let reply = fs::read_to_string(&output).map_err(err)?;
            if !status.success() {
                let detail = fs::read_to_string(&errors).unwrap_or_default();
                return Err(format!(
                    "Assistant provider failed: {}",
                    detail.chars().take(600).collect::<String>()
                ));
            }
            let text = reply.trim();
            if text.is_empty() {
                return Err("Assistant provider returned no response.".into());
            }
            return Ok(text.chars().take(16_000).collect());
        }
        if start.elapsed() > Duration::from_secs(90) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Assistant provider timed out after 90 seconds.".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
}
