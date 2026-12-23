use crate::services::workspace::{err, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use sha1::{Digest, Sha1};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

const MODEL_NAME: &str = "ggml-base.bin";
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin";
const MODEL_SHA1: &str = "465707469ff3a37a2b9b8d8f89f2f99de7299dac";
const MAX_MODEL_BYTES: u64 = 200 * 1024 * 1024;
static CONTEXT: OnceLock<Mutex<Option<WhisperContext>>> = OnceLock::new();
static DOWNLOAD: Mutex<()> = Mutex::new(());

fn model_path(data: &Path) -> PathBuf {
    data.join("speech-models").join(MODEL_NAME)
}

pub fn model_ready(data: &Path) -> bool {
    fs::metadata(model_path(data))
        .is_ok_and(|metadata| metadata.is_file() && metadata.len() > 100 * 1024 * 1024)
}

pub fn prepare_model(data: &Path, mut progress: impl FnMut(u8)) -> Result<()> {
    let _guard = DOWNLOAD.lock().map_err(err)?;
    if model_ready(data) {
        progress(100);
        return Ok(());
    }
    let path = model_path(data);
    let directory = path.parent().ok_or("Missing speech model directory")?;
    fs::create_dir_all(directory).map_err(err)?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(err)?;
    let mut response = client
        .get(MODEL_URL)
        .send()
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
    if response
        .content_length()
        .is_some_and(|length| length > MAX_MODEL_BYTES)
    {
        return Err("Speech model download exceeds the size limit.".into());
    }
    let total = response.content_length().unwrap_or(142 * 1024 * 1024);
    let mut file = tempfile::NamedTempFile::new_in(directory).map_err(err)?;
    let mut hash = Sha1::new();
    let mut count = 0u64;
    let mut previous = 0;
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let read = response.read(&mut chunk).map_err(err)?;
        if read == 0 {
            break;
        }
        count += read as u64;
        if count > MAX_MODEL_BYTES {
            return Err("Speech model download exceeds the size limit.".into());
        }
        file.write_all(&chunk[..read]).map_err(err)?;
        hash.update(&chunk[..read]);
        let percent = ((count.saturating_mul(100) / total.max(1)).min(99)) as u8;
        if percent > previous {
            progress(percent);
            previous = percent;
        }
    }
    if format!("{:x}", hash.finalize()) != MODEL_SHA1 {
        return Err("Speech model checksum did not match the official release.".into());
    }
    file.persist(&path).map_err(err)?;
    progress(100);
    Ok(())
}

pub fn transcribe(data: &Path, encoded: &str) -> Result<String> {
    if !model_ready(data) {
        return Err("Download the local speech model first.".into());
    }
    if encoded.len() > 900_000 {
        return Err("Speech clip is too long.".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(err)?;
    if bytes.len() < 16_000 || bytes.len() > 640_000 || bytes.len() % 2 != 0 {
        return Err("Speech clip must be 0.5–20 seconds of 16 kHz mono audio.".into());
    }
    let audio: Vec<f32> = bytes
        .chunks_exact(2)
        .map(|sample| i16::from_le_bytes([sample[0], sample[1]]) as f32 / 32768.0)
        .collect();
    let mut cached = CONTEXT
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(err)?;
    if cached.is_none() {
        *cached = Some(
            WhisperContext::new_with_params(model_path(data), WhisperContextParameters::default())
                .map_err(err)?,
        );
    }
    let context = cached.as_ref().ok_or("Speech model is unavailable")?;
    let mut state = context.create_state().map_err(err)?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_no_timestamps(true);
    params.set_n_threads(4);
    state.full(params, &audio).map_err(err)?;
    Ok(state
        .as_iter()
        .map(|segment| segment.to_string())
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transcription_requires_an_installed_model() {
        let directory = tempfile::tempdir().unwrap();
        assert!(!model_ready(directory.path()));
        assert_eq!(
            transcribe(directory.path(), "AAAA").unwrap_err(),
            "Download the local speech model first."
        );
    }
}
