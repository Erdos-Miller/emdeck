use crate::services::{
    assistant,
    workspace::{err, Result},
};

#[tauri::command]
pub(crate) async fn assistant_ask(prompt: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || assistant::ask(&prompt))
        .await
        .map_err(err)?
}
