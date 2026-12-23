use crate::services::{
    speech,
    workspace::{err, Result},
};
use tauri::Manager;

#[tauri::command]
pub(crate) fn speech_model_ready(app: tauri::AppHandle) -> Result<bool> {
    Ok(speech::model_ready(
        &app.path().app_data_dir().map_err(err)?,
    ))
}

#[tauri::command]
pub(crate) async fn speech_prepare_model(
    app: tauri::AppHandle,
    on_progress: tauri::ipc::Channel<u8>,
) -> Result<()> {
    let directory = app.path().app_data_dir().map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || {
        speech::prepare_model(&directory, |percent| {
            let _ = on_progress.send(percent);
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub(crate) async fn speech_transcribe(app: tauri::AppHandle, audio: String) -> Result<String> {
    let directory = app.path().app_data_dir().map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || speech::transcribe(&directory, &audio))
        .await
        .map_err(err)?
}
