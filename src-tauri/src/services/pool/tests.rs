use super::*;

#[cfg(unix)]
fn fixture(script: &str) -> (Watches, mpsc::Receiver<Value>, tempfile::TempDir) {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("client");
    std::fs::write(&file, format!("#!/bin/sh\n{script}\n")).unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o700)).unwrap();
    let watches = Watches::default();
    let (tx, rx) = mpsc::channel();
    watches
        .start_client(
            "main",
            "subscription".into(),
            "demo",
            "team".into(),
            file,
            move |frame| tx.send(frame).is_ok(),
        )
        .unwrap();
    (watches, rx, dir)
}

#[cfg(unix)]
#[test]
fn closed_stdout_does_not_leave_a_live_watcher() {
    let (_watches, rx, _dir) = fixture("exec 1>&-\nexec sleep 5");
    let event = rx
        .recv_timeout(Duration::from_secs(2))
        .expect("the UI must learn that inventory ended");
    assert_eq!(event["type"], "closed");
}

#[cfg(unix)]
#[test]
fn noisy_watcher_keeps_its_pipe_and_reports_its_last_error() {
    let (_watches, rx, _dir) = fixture(
        r#"set -e
          head -c 131072 /dev/zero >&2
          echo '{"v":1,"type":"heartbeat","generation":"test","seq":1}'
          echo 'last error' >&2
          exit 1"#,
    );
    let event = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert_eq!(event["type"], "heartbeat");
    let closed = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(closed["message"].as_str().unwrap().contains("last error"));
}
#[test]
fn shutdown_waits_for_the_current_watcher_and_ignores_late_disconnects() {
    let watches = Watches::default();
    let (stop, cancel) = mpsc::channel();
    let (done, stopped) = mpsc::channel();
    watches.0.lock().unwrap().insert(
        "main".into(),
        Watch {
            id: "new".into(),
            connection: "team".into(),
            program: PathBuf::from("client"),
            stop,
            stopped,
        },
    );
    assert!(watches.client("main", "other").is_err());
    assert!(watches.client("other", "team").is_err());
    assert_eq!(
        watches.client("main", "team").unwrap(),
        PathBuf::from("client")
    );
    watches.close("main", Some("old"));
    assert!(matches!(cancel.try_recv(), Err(mpsc::TryRecvError::Empty)));
    let (closed, check) = mpsc::channel();
    let supervisor = thread::spawn(move || {
        cancel.recv_timeout(Duration::from_secs(2)).unwrap();
        closed.send(()).unwrap();
        done.send(()).unwrap();
    });
    watches.close_all();
    check.try_recv().unwrap();
    supervisor.join().unwrap();
}

#[test]
fn only_explicit_verbs_and_positional_text() {
    for invalid in [
        "./client",
        "../client",
        "run.cmd",
        "client --flag",
        "run.BAT",
        "x/y",
    ] {
        assert!(binary(invalid).is_err());
    }
    let a = Action::Launch {
        interactive: false,
        repo: "team/app".into(),
        revision: "feature/one".into(),
        key: "unique-key".into(),
        harness: "codex".into(),
        prompt: "--into main $(echo test)".into(),
    };
    assert_eq!(
        a.args().unwrap(),
        [
            "task",
            "--json",
            "--repo",
            "team/app",
            "--from",
            "feature/one",
            "--idempotency-key",
            "unique-key",
            "--harness",
            "codex",
            "--",
            "--into main $(echo test)"
        ]
    );
    assert!(Action::Stop {
        id: "--shell".into()
    }
    .args()
    .is_err());
    assert!(serde_json::from_str::<Action>(r#"{"kind":"delete","id":"a"}"#).is_err());
    assert!(serde_json::from_str::<Mode>(r#""--drive""#).is_err());
}
#[test]
fn strips_private_inventory_and_rejects_other_versions() {
    let input = br#"{"v":1,"seq":0,"generation":"a","type":"snapshot","viewer":{"person":"me","workspace":"team"},"complete":true,"capabilities":{"fromRevision":true,"idempotencyKey":true},"agents":[{"name":"one","workspace":"team","state":"parked","repo":"team/app","harness":"test","unackedAlerts":0,"pendingMessages":0,"brief":"private"}],"sessions":[]}
{"v":1,"seq":1,"generation":"a","type":"session.upsert","session":{"id":"s1","task":"one","workspace":"team","repo":"team/app","step":"running","requestedAt":1,"hasReport":false,"attachAccess":{"watch":true,"drive":false,"shell":false},"outcome":{"kind":"done","report":"private"},"attach":"private"}}
{"v":2}
"#;
    let frames = std::cell::RefCell::new(vec![]);
    let result = read_frames(&input[..], |frame| {
        frames.borrow_mut().push(frame);
        true
    });
    assert!(result.unwrap_err().contains("version"));
    let frames = frames.into_inner();
    assert_eq!(frames.len(), 2);
    assert_eq!(frames[0]["agents"][0]["name"], "one");
    assert_eq!(frames[1]["session"]["outcome"]["kind"], "done");
    assert!(!serde_json::to_string(&frames).unwrap().contains("private"));
}

#[test]
fn invalid_attachment_permissions_never_reach_the_view() {
    let input=br#"{"v":1,"seq":1,"generation":"a","type":"session.upsert","session":{"id":"s1","task":"one","workspace":"team","repo":"team/app","step":"running","requestedAt":1,"hasReport":false,"attachAccess":{"watch":"false","drive":false,"shell":false}}}"#;
    assert!(read_frames(&input[..], |_| panic!("invalid permissions forwarded")).is_err());
}
#[test]
fn diff_checks_both_revisions_before_git() {
    assert!(diff(Path::new("."), "--help", &"a".repeat(40))
        .unwrap_err()
        .contains("commit IDs"));
}
