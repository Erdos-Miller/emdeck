use crate::{
    services::{
        pool, terminal,
        workspace::{err, Result},
    },
    state::Projects,
};
use serde_json::Value;
use tauri::{ipc::Channel, State};
#[tauri::command]
pub(crate) fn pool_watch(
    window: tauri::Window,
    id: String,
    workspace: String,
    connection: String,
    program: String,
    on_frame: Channel<Value>,
    watches: State<'_, pool::Watches>,
) -> Result<()> {
    watches.start(
        window.label(),
        id,
        &workspace,
        connection,
        &program,
        move |frame| on_frame.send(frame).is_ok(),
    )
}
#[tauri::command]
pub(crate) fn pool_disconnect(
    window: tauri::Window,
    id: String,
    watches: State<'_, pool::Watches>,
) {
    watches.close(window.label(), Some(&id));
}
#[tauri::command]
pub(crate) async fn pool_action(
    window: tauri::Window,
    connection: String,
    watches: State<'_, pool::Watches>,
    action: pool::Action,
) -> Result<Value> {
    let program = watches.client(window.label(), &connection)?;
    tauri::async_runtime::spawn_blocking(move || pool::execute(&program, action))
        .await
        .map_err(err)?
}
#[tauri::command]
pub(crate) async fn pool_diff(
    window: tauri::Window,
    root: String,
    base: String,
    pushed: String,
    projects: State<'_, Projects>,
) -> Result<String> {
    let path = projects.root(window.label(), &root)?;
    tauri::async_runtime::spawn_blocking(move || pool::diff(&path, &base, &pushed))
        .await
        .map_err(err)?
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn pool_attach(
    window: tauri::Window,
    root: String,
    id: String,
    mode: pool::Mode,
    connection: String,
    watches: State<'_, pool::Watches>,
    cols: u16,
    rows: u16,
    on_event: Channel<terminal::TerminalEvent>,
    projects: State<'_, Projects>,
    terminals: State<'_, terminal::WindowTerminals>,
) -> Result<String> {
    let path = projects.root(window.label(), &root)?;
    let command = pool::attach(
        watches.client(window.label(), &connection)?,
        &path,
        &id,
        mode,
    )?;
    terminals
        .get(window.label())?
        .spawn_prepared(command, None, cols, rows, move |event| {
            on_event.send(event).is_ok()
        })
}
