// The configured client owns authentication, inventory, SSH and the lifetime of remote machines.
mod inventory;
use super::{
    git, terminal,
    workspace::{err, Result},
};
use portable_pty::CommandBuilder;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

// Only the user's saved connection selects a client. Never resolve a program from
// a project directory, an inventory event, or the contents of an agent message.
fn binary(program: &str) -> Result<PathBuf> {
    let name = token(program)?;
    if name.len() > 100
        || name.starts_with('.')
        || name.to_ascii_lowercase().ends_with(".cmd")
        || name.to_ascii_lowercase().ends_with(".bat")
    {
        return Err("Enter a client executable name without arguments.".into());
    }
    let file = if cfg!(windows) && !name.to_ascii_lowercase().ends_with(".exe") {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    let mut dirs = Vec::new();
    if let Some(dir) = env::var_os("EMDECK_CLIENT_DIR") {
        dirs.push(PathBuf::from(dir));
    }
    if let Some(path) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path));
    }
    if let Some(home) = env::home_dir() {
        dirs.push(home.join(".local/bin"));
    }
    dirs.into_iter()
        .filter(|p| p.is_absolute())
        .map(|d| d.join(&file))
        .find(|p| p.is_file())
        .ok_or_else(|| {
            format!("Cannot find {name}. Install the client on your PATH and reconnect.")
        })
}
fn command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}
fn token(s: &str) -> Result<&str> {
    if s.is_empty()
        || s.len() > 160
        || s.starts_with('-')
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
    {
        return Err("Invalid Pool identifier.".into());
    }
    Ok(s)
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Watch,
    Drive,
    Shell,
}
pub fn attach(program: PathBuf, root: &Path, id: &str, mode: Mode) -> Result<CommandBuilder> {
    let mut cmd = terminal::program_command(program, root);
    cmd.args([
        "attach",
        token(id)?,
        match mode {
            Mode::Watch => "--watch",
            Mode::Drive => "--drive",
            Mode::Shell => "--shell",
        },
    ]);
    Ok(cmd)
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Launch {
        interactive: bool,
        repo: String,
        revision: String,
        harness: String,
        prompt: String,
        key: String,
    },
    Message {
        agent: bool,
        id: String,
        text: String,
    },
    Wake {
        id: String,
    },
    Park {
        id: String,
    },
    Stop {
        id: String,
    },
    Report {
        id: String,
    },
}
impl Action {
    fn args(&self) -> Result<Vec<&str>> {
        Ok(match self {
            Self::Launch {
                interactive,
                repo,
                revision,
                harness,
                prompt,
                key,
            } => {
                let (owner, name) = repo.split_once('/').ok_or("Use owner/repository.")?;
                token(owner)?;
                token(name)?;
                if revision.is_empty()
                    || revision.starts_with('-')
                    || revision.chars().any(char::is_whitespace)
                    || (!interactive && prompt.trim().is_empty())
                    || prompt.trim() == "-"
                {
                    return Err("Enter a revision and a task description.".into());
                }
                let mut args = vec![
                    if *interactive { "open" } else { "task" },
                    "--json",
                    "--repo",
                    repo.as_str(),
                    "--from",
                    revision,
                    "--idempotency-key",
                    token(key)?,
                ];
                if !harness.is_empty() {
                    args.extend(["--harness", token(harness)?]);
                }
                if !prompt.is_empty() {
                    args.extend(["--", prompt]);
                }
                args
            }
            Self::Message { agent, id, text } => {
                if text.trim().is_empty() {
                    return Err("Enter a message.".into());
                }
                let mut args = if *agent { vec!["agent"] } else { vec![] };
                args.extend(["say", "--json", "--", token(id)?, text.as_str()]);
                args
            }
            Self::Wake { id } => vec!["agent", "wake", token(id)?, "--json"],
            Self::Park { id } => vec!["agent", "park", token(id)?, "--json"],
            Self::Stop { id } => vec!["stop", token(id)?, "--json"],
            Self::Report { id } => vec!["report", token(id)?, "--json"],
        })
    }
}
fn diagnostic(code: Option<i32>, stderr: String) -> String {
    match code {
        Some(3) => "Sign in through the configured client and reconnect.".into(),
        Some(4) => "Pool refused access. Check your workspace and permissions.".into(),
        _ if stderr.contains("no command watch") => {
            "The configured client must support the v1 inventory protocol.".into()
        }
        _ if !stderr.trim().is_empty() => stderr.trim().chars().take(500).collect(),
        _ => format!("Pool disconnected (exit {code:?}). Reconnect to refresh."),
    }
}
// Keep reading until EOF so a verbose client never loses its stderr pipe.
// Only the last diagnostic is useful and it must not grow with the session.
fn stderr_tail(mut reader: impl Read + Send + 'static) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut tail = Vec::new();
        let mut buf = [0; 8192];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            tail.extend_from_slice(&buf[..n]);
            tail.drain(..tail.len().saturating_sub(500));
        }
        let _ = tx.send(String::from_utf8_lossy(&tail).into_owned());
    });
    rx
}

fn exit_message(code: Option<i32>, errors: &mpsc::Receiver<String>) -> String {
    // A descendant may still hold the pipe after the client exits.
    diagnostic(
        code,
        errors
            .recv_timeout(Duration::from_millis(150))
            .unwrap_or_default(),
    )
}

fn response(reader: impl Read + Send + 'static) -> mpsc::Receiver<Result<Value>> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut data = Vec::new();
        let result = match reader.take(LIMIT + 1).read_to_end(&mut data) {
            Err(e) => Err(err(e)),
            Ok(n) if n as u64 > LIMIT => Err("Pool response exceeds 8 MB.".into()),
            Ok(_) => serde_json::from_slice(&data).map_err(|_| {
                "Pool returned invalid JSON. Check the inventory before retrying.".into()
            }),
        };
        let _ = tx.send(result);
    });
    rx
}
pub fn execute(program: &Path, action: Action) -> Result<Value> {
    let mut child = command(program).args(action.args()?).spawn().map_err(err)?;
    let out = response(child.stdout.take().unwrap());
    let errors = stderr_tail(child.stderr.take().unwrap());
    let start = std::time::Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            break status;
        }
        if start.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Pool timed out. Check the inventory before retrying.".into());
        }
        thread::sleep(Duration::from_millis(40));
    };
    if !status.success() {
        return Err(exit_message(status.code(), &errors));
    }
    let data = out
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| "Could not read Pool output.")??;
    Ok(match action {
        Action::Report { .. } => json!({"report":data["report"].as_str()}),
        Action::Launch { .. } => json!({"id":data["id"].as_str()}),
        _ => json!({}),
    })
}
pub fn diff(root: &Path, base: &str, pushed: &str) -> Result<String> {
    if [base, pushed]
        .iter()
        .any(|id| id.len() != 40 || !id.bytes().all(|c| c.is_ascii_hexdigit()))
    {
        return Err("Expected two full commit IDs.".into());
    }
    let patch = git::run(
        root,
        &["diff", "--no-ext-diff", "--no-textconv", base, pushed, "--"],
    )?;
    if patch.len() > 2 * 1024 * 1024 {
        return Err("Diff exceeds 2 MB. Review in Git.".into());
    }
    Ok(patch)
}

// Wait for the child to exit before the desktop runtime can tear down its supervisor.
struct Watch {
    id: String,
    connection: String,
    program: PathBuf,
    stop: mpsc::Sender<()>,
    stopped: mpsc::Receiver<()>,
}
impl Drop for Watch {
    fn drop(&mut self) {
        let _ = self.stop.send(());
        let _ = self.stopped.recv_timeout(Duration::from_millis(500));
    }
}
#[derive(Default)]
pub struct Watches(Mutex<HashMap<String, Watch>>);
impl Watches {
    pub fn close(&self, window: &str, id: Option<&str>) {
        if let Ok(mut map) = self.0.lock() {
            if map
                .get(window)
                .is_some_and(|watch| id.is_none_or(|i| watch.id == i))
            {
                map.remove(window);
            }
        }
    }
    pub fn close_all(&self) {
        if let Ok(mut map) = self.0.lock() {
            map.clear();
        }
    }
    pub fn client(&self, window: &str, connection: &str) -> Result<PathBuf> {
        self.0
            .lock()
            .map_err(err)?
            .get(window)
            .filter(|w| w.connection == connection)
            .map(|w| w.program.clone())
            .ok_or_else(|| "Reconnect to this pool first.".into())
    }
    pub fn start(
        &self,
        window: &str,
        id: String,
        workspace: &str,
        connection: String,
        program: &str,
        send: impl Fn(Value) -> bool + Send + Sync + 'static,
    ) -> Result<()> {
        self.start_client(window, id, workspace, connection, binary(program)?, send)
    }
    fn start_client(
        &self,
        window: &str,
        id: String,
        workspace: &str,
        connection: String,
        program: PathBuf,
        send: impl Fn(Value) -> bool + Send + Sync + 'static,
    ) -> Result<()> {
        let mut child = command(&program)
            .args(["watch", "--json", "--workspace", token(workspace)?])
            .spawn()
            .map_err(err)?;
        let stdout = child.stdout.take().unwrap();
        let errors = stderr_tail(child.stderr.take().unwrap());
        let (closed, stop) = mpsc::channel();
        let (done, stopped) = mpsc::channel();
        self.0.lock().map_err(err)?.insert(
            window.to_owned(),
            Watch {
                id,
                connection,
                program,
                stop: closed,
                stopped,
            },
        );
        let send = std::sync::Arc::new(send);
        let output = send.clone();
        let (finished, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = finished.send(read_frames(stdout, |v| output(v)));
        });
        thread::spawn(move || {
            let failure = supervise(&mut child, stop, rx, errors);
            let _ = child.kill();
            let _ = child.wait();
            let _ = done.send(());
            if let Some(message) = failure {
                send(json!({"type":"closed","message":message}));
            }
        });
        Ok(())
    }
}
// Keep cancellation live even if the client closes stdout before exiting.
fn supervise(
    child: &mut std::process::Child,
    stop: mpsc::Receiver<()>,
    finished: mpsc::Receiver<Result<()>>,
    errors: mpsc::Receiver<String>,
) -> Option<String> {
    let mut eof = None;
    loop {
        if !matches!(
            stop.recv_timeout(Duration::from_millis(40)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ) {
            return None;
        }
        if eof.is_none() {
            match finished.try_recv() {
                Ok(Err(message)) => return Some(message),
                Ok(Ok(())) | Err(mpsc::TryRecvError::Disconnected) => {
                    eof = Some(std::time::Instant::now())
                }
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                // Let the reader deliver any final buffered frames before the close event.
                if eof.is_none() {
                    if let Ok(Err(message)) = finished.recv_timeout(Duration::from_millis(100)) {
                        return Some(message);
                    }
                }
                return Some(exit_message(status.code(), &errors));
            }
            Err(e) => return Some(err(e)),
            Ok(None) if eof.is_some_and(|since| since.elapsed() > Duration::from_millis(200)) => {
                return Some("Inventory stream ended. Reconnect to refresh.".into())
            }
            Ok(None) => {}
        }
    }
}
fn read_frames(input: impl Read, send: impl Fn(Value) -> bool) -> Result<()> {
    const MAX: u64 = 16 * 1024 * 1024;
    let mut input = BufReader::new(input);
    loop {
        let mut line = Vec::new();
        if (&mut input)
            .take(MAX)
            .read_until(b'\n', &mut line)
            .map_err(err)?
            == 0
        {
            return Ok(());
        }
        if line.len() as u64 >= MAX {
            return Err("Pool inventory exceeds the 16 MB frame limit.".into());
        }
        let frame: inventory::Frame = serde_json::from_slice(&line)
            .map_err(|_| "Invalid inventory frame. Check the client protocol version.")?;
        if frame.v != 1 {
            return Err("Unsupported Pool version. Update Emdeck and the client.".into());
        }
        let frame = serde_json::to_value(frame).map_err(err)?;
        if !send(frame) {
            return Err("Pool view closed.".into());
        }
    }
}
#[cfg(test)]
mod tests;
