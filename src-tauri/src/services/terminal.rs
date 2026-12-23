use crate::services::workspace::{err, Result};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::ipc::Channel;

mod attachments;

#[cfg(test)]
mod stress;

#[cfg(test)]
mod color_tests;

#[cfg(test)]
mod test_support;

#[cfg(all(test, windows))]
mod environment_tests;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum TerminalEvent {
    Data {
        data: Vec<u8>,
    },
    Exit {
        code: Option<u32>,
    },
    Usage {
        usage: crate::services::agent_usage::Usage,
    },
    Command {
        command: crate::services::agent_command::AgentCommand,
    },
}
pub struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    program: String,
    attachments: attachments::Attachments,
}
#[derive(Default)]
pub struct Terminals {
    pub sessions: Arc<Mutex<HashMap<String, Session>>>,
    counter: AtomicU64,
    closed: AtomicBool,
}

/// Every desktop window owns its terminal group, including its shutdown lifecycle.
#[derive(Default)]
pub struct WindowTerminals(Mutex<HashMap<String, Arc<Terminals>>>);
impl WindowTerminals {
    pub fn register(&self, label: &str) -> Result<()> {
        self.0.lock().map_err(err)?.entry(label.into()).or_default();
        Ok(())
    }
    pub fn get(&self, label: &str) -> Result<Arc<Terminals>> {
        self.0
            .lock()
            .map_err(err)?
            .get(label)
            .cloned()
            .ok_or_else(|| "This workspace window has closed.".into())
    }
    pub fn close_window(&self, label: &str) {
        let group = self
            .0
            .lock()
            .ok()
            .and_then(|mut groups| groups.remove(label));
        if let Some(group) = group {
            group.close_all();
        }
    }
    pub fn close_all(&self) {
        let groups = self
            .0
            .lock()
            .map(|mut groups| groups.drain().map(|(_, group)| group).collect::<Vec<_>>())
            .unwrap_or_default();
        for group in groups {
            group.close_all();
        }
    }
}

pub(crate) fn program_command(program: impl AsRef<std::ffi::OsStr>, cwd: &Path) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(program);
    #[cfg(windows)]
    for (key, value) in std::env::vars_os() {
        cmd.env(key, value);
    }
    cmd.cwd(terminal_cwd(cwd));
    emdeck_session::configure_terminal_environment(&mut cmd);
    cmd
}

fn terminal_cwd(cwd: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let value = cwd.to_string_lossy();
        if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(drive) = value.strip_prefix(r"\\?\") {
            return PathBuf::from(drive);
        }
    }
    cwd.to_path_buf()
}

#[cfg(all(test, windows))]
#[test]
fn powershell_cwd_uses_a_normal_drive_path() {
    assert_eq!(
        terminal_cwd(Path::new(r"\\?\C:\Users\Example\repo")),
        PathBuf::from(r"C:\Users\Example\repo")
    );
    assert_eq!(
        terminal_cwd(Path::new(r"\\?\UNC\server\share\repo")),
        PathBuf::from(r"\\server\share\repo")
    );
}

#[cfg(test)]
#[test]
fn agent_launch_reads_interactive_bash_and_zsh_config() {
    for shell in ["/bin/bash", "/bin/zsh"] {
        let command = shell_command(shell, "claude", Path::new("."));
        let args = command.get_argv();
        assert_eq!(args[1].to_string_lossy(), "-lic");
        assert_eq!(args[2].to_string_lossy(), "claude");
    }
}

fn shell_command(shell: &str, command: &str, cwd: &Path) -> CommandBuilder {
    let program = if shell.trim().is_empty() {
        if cfg!(windows) {
            "powershell.exe".to_owned()
        } else {
            std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
        }
    } else {
        shell.to_owned()
    };
    let name = Path::new(&program)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let mut cmd = program_command(&program, cwd);
    if !command.trim().is_empty() {
        match name.as_str() {
            "powershell" | "pwsh" => {
                cmd.args(["-NoLogo", "-NoProfile", "-Command", command]);
            }
            "cmd" => {
                cmd.args(["/D", "/S", "/C", command]);
            }
            "zsh" | "bash" => {
                cmd.args(["-lic", command]);
            }
            _ => {
                cmd.args(["-lc", command]);
            }
        }
    } else if name == "powershell" || name == "pwsh" {
        cmd.arg("-NoLogo");
    }
    cmd
}

impl Terminals {
    #[cfg(test)]
    pub fn spawn(
        &self,
        cwd: &Path,
        shell: &str,
        command: &str,
        cols: u16,
        rows: u16,
        callback: impl Fn(TerminalEvent) -> bool + Send + Sync + 'static,
    ) -> Result<String> {
        self.spawn_with_usage(cwd, shell, command, cols, rows, false, None, callback)
    }
    #[allow(clippy::too_many_arguments)]
    pub fn spawn_with_usage(
        &self,
        cwd: &Path,
        shell: &str,
        command: &str,
        cols: u16,
        rows: u16,
        enhanced_usage: bool,
        resume: Option<&str>,
        callback: impl Fn(TerminalEvent) -> bool + Send + Sync + 'static,
    ) -> Result<String> {
        let reporting = enhanced_usage && command.trim() == "claude";
        let probe = if reporting {
            crate::services::agent_usage::Probe::reporting()?
        } else {
            crate::services::agent_usage::Probe::new()?
        };
        let launch = if reporting {
            probe.command(shell, resume)?
        } else {
            match emdeck_session::agent::resume_command(command.trim(), resume) {
                Some(args) => args.join(" "),
                None => command.into(),
            }
        };
        let mut command = shell_command(shell, &launch, cwd);
        command.env("EMDECK_AGENT_DIR", probe.directory());
        self.spawn_prepared(command, Some(probe), cols, rows, callback)
    }

    pub(crate) fn spawn_prepared(
        &self,
        command: CommandBuilder,
        probe: Option<crate::services::agent_usage::Probe>,
        cols: u16,
        rows: u16,
        callback: impl Fn(TerminalEvent) -> bool + Send + Sync + 'static,
    ) -> Result<String> {
        let mut sessions = self.sessions.lock().map_err(err)?;
        if self.closed.load(Ordering::Relaxed) {
            return Err("This workspace window has closed.".into());
        }
        if sessions.len() >= 12 {
            return Err(
                "Close a terminal before opening another (12 active panes maximum).".into(),
            );
        }
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: rows.max(2),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(err)?;
        let program = command.get_argv()[0].to_string_lossy().into_owned();
        let mut child = pair.slave.spawn_command(command).map_err(err)?;
        drop(pair.slave);
        let killer = emdeck_session::child_killer(&*child).inspect_err(|_| {
            let _ = child.kill();
        })?;
        let mut reader = pair.master.try_clone_reader().map_err(err)?;
        let writer = pair.master.take_writer().map_err(err)?;
        let id = format!("pty-{}", self.counter.fetch_add(1, Ordering::Relaxed));
        sessions.insert(
            id.clone(),
            Session {
                master: pair.master,
                writer,
                killer,
                program,
                attachments: attachments::Attachments::default(),
            },
        );
        let map = self.sessions.clone();
        let session_id = id.clone();
        let callback = Arc::new(callback);
        let output_callback = callback.clone();
        let output_thread = std::thread::spawn(move || {
            let mut bytes = [0u8; 8192];
            let mut last_usage = None;
            let mut last_modified = None;
            while let Ok(n) = reader.read(&mut bytes) {
                if n == 0 {
                    break;
                }
                if !output_callback(TerminalEvent::Data {
                    data: bytes[..n].to_vec(),
                }) {
                    break;
                }
                if let Some(command) = probe
                    .as_ref()
                    .and_then(|p| crate::services::agent_command::take(p.directory()))
                {
                    if !output_callback(TerminalEvent::Command { command }) {
                        break;
                    }
                }
                // The reporter writes before printing its status line. Inspect the
                // timestamp on output so a short final burst cannot be throttled away.
                if let Some(usage) = probe
                    .as_ref()
                    .and_then(|p| p.read_changed(&mut last_modified))
                {
                    if last_usage.as_ref() != Some(&usage) {
                        last_usage = Some(usage.clone());
                        if !output_callback(TerminalEvent::Usage { usage }) {
                            break;
                        }
                    }
                }
            }
            // A command written just before exit is only on disk; the probe directory
            // is deleted with the pane, so claim it here or it is lost unread.
            if let Some(command) = probe
                .as_ref()
                .and_then(|p| crate::services::agent_command::take(p.directory()))
            {
                let _ = output_callback(TerminalEvent::Command { command });
            }
            if let Some(usage) = probe.as_ref().and_then(|p| p.read()) {
                let _ = output_callback(TerminalEvent::Usage { usage });
            }
        });
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code());
            // ConPTY does not close the output pipe until the master is released.
            let _ = map.lock().map(|mut m| m.remove(&session_id));
            let _ = output_thread.join();
            callback(TerminalEvent::Exit { code });
        });
        Ok(id)
    }
    pub fn write(&self, id: &str, data: &str) -> Result<()> {
        let mut sessions = self.sessions.lock().map_err(err)?;
        let session = sessions.get_mut(id).ok_or("Terminal has exited.")?;
        session.writer.write_all(data.as_bytes()).map_err(err)?;
        session.writer.flush().map_err(err)
    }
    pub fn attachment(&self, id: &str, name: &str, data: &[u8]) -> Result<String> {
        let mut sessions = self.sessions.lock().map_err(err)?;
        let session = sessions.get_mut(id).ok_or("Terminal has exited.")?;
        let path = session.attachments.save(name, data)?;
        attachments::paths_input(&session.program, &[path])
    }
    pub fn path_input(&self, id: &str, paths: &[String]) -> Result<String> {
        let sessions = self.sessions.lock().map_err(err)?;
        let session = sessions.get(id).ok_or("Terminal has exited.")?;
        attachments::paths_input(&session.program, paths)
    }
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        let sessions = self.sessions.lock().map_err(err)?;
        let session = sessions.get(id).ok_or("Terminal has exited.")?;
        session
            .master
            .resize(PtySize {
                cols: cols.max(10),
                rows: rows.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(err)
    }
    pub fn close(&self, id: &str) -> Result<()> {
        if let Some(mut session) = self.sessions.lock().map_err(err)?.remove(id) {
            session.killer.kill().map_err(err)?;
        }
        Ok(())
    }
    pub fn close_all(&self) {
        if let Ok(mut sessions) = self.sessions.lock() {
            self.closed.store(true, Ordering::Relaxed);
            for (_, mut s) in sessions.drain() {
                let _ = s.killer.kill();
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn spawn_channel(
    terminals: &Terminals,
    cwd: &Path,
    shell: &str,
    command: &str,
    cols: u16,
    rows: u16,
    enhanced_usage: bool,
    resume: Option<&str>,
    channel: Channel<TerminalEvent>,
) -> Result<String> {
    terminals.spawn_with_usage(
        cwd,
        shell,
        command,
        cols,
        rows,
        enhanced_usage,
        resume,
        move |event| channel.send(event).is_ok(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn window_groups_are_independent_and_cannot_restart_after_closing() {
        let groups = WindowTerminals::default();
        groups.register("main").unwrap();
        groups.register("workspace-1").unwrap();
        let first = groups.get("main").unwrap();
        let second = groups.get("workspace-1").unwrap();
        assert!(!Arc::ptr_eq(&first, &second));
        groups.close_window("main");
        assert!(groups.get("main").is_err());
        assert!(first.closed.load(Ordering::Relaxed));
        assert!(!second.closed.load(Ordering::Relaxed));
        let dir = tempfile::tempdir().unwrap();
        assert!(first.spawn(dir.path(), "", "", 80, 24, |_| true).is_err());
        assert!(Arc::ptr_eq(&second, &groups.get("workspace-1").unwrap()));
        groups.close_all();
        assert!(second.closed.load(Ordering::Relaxed));
    }
    #[test]
    fn real_pty_streams_unicode_and_exit() {
        let temp = tempfile::tempdir().unwrap();
        let command = if cfg!(windows) {
            "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::WriteLine('EMDECK_PTY_READY'); $line = [Console]::ReadLine(); [Console]::WriteLine(('emdeck-pty-ok: café λ 🚀 ' + $line)); exit 0"
        } else {
            "printf 'EMDECK_PTY_READY\\n'; IFS= read -r line; printf 'emdeck-pty-ok: café λ 🚀 %s\\n' \"$line\"; exit 0"
        };
        let mut terminal = test_support::HeadlessTerminal::spawn(temp.path(), command);
        // Drain and answer the startup handshake before synchronously resizing ConPTY.
        terminal.wait_for_output("EMDECK_PTY_READY");
        terminal.terminals.resize(&terminal.id, 120, 40).unwrap();
        terminal
            .terminals
            .write(&terminal.id, "input-ok\r")
            .unwrap();
        let output = terminal.finish();
        let output = String::from_utf8_lossy(&output);
        assert!(
            output.contains("emdeck-pty-ok: café λ 🚀 input-ok"),
            "{output:?}"
        );
    }
}
