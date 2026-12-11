use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::Value;
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoMetadata {
    width: u32,
    height: u32,
    duration: f64,
}

fn resolve_binary(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let env_name = if name == "ffmpeg" {
        "FFMPEG_PATH"
    } else {
        "FFPROBE_PATH"
    };
    let mut candidates = Vec::new();

    if let Some(path) = env::var_os(env_name) {
        candidates.push(PathBuf::from(path));
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.extend([
            resource_dir.join("binaries").join(name),
            resource_dir.join(name),
        ]);
    }

    if cfg!(debug_assertions) {
        candidates.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources/ffmpeg")
                .join(name),
        );
    }

    candidates.extend([
        PathBuf::from("/opt/homebrew/bin").join(name),
        PathBuf::from("/usr/local/bin").join(name),
        PathBuf::from("/opt/local/bin").join(name),
    ]);

    if let Some(path) = env::var_os("PATH") {
        candidates.extend(env::split_paths(&path).map(|directory| directory.join(name)));
    }

    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| {
            format!(
                "Could not find {name}. Install FFmpeg or set {env_name} to its executable path."
            )
        })
}

fn read_video_metadata(app: &AppHandle, input_path: &Path) -> Result<VideoMetadata, String> {
    if !input_path.is_file() {
        return Err("The selected video file does not exist.".to_string());
    }

    let ffprobe = resolve_binary(app, "ffprobe")?;
    let output = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:stream_tags=rotate:stream_side_data=rotation",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
        ])
        .arg(input_path)
        .output()
        .map_err(|error| format!("Could not run ffprobe: {error}"))?;

    if !output.status.success() {
        return Err(format!(
            "Could not read video metadata: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    let result: Value = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("Could not parse ffprobe output: {error}"))?;
    let stream = result
        .get("streams")
        .and_then(Value::as_array)
        .and_then(|streams| streams.first())
        .ok_or_else(|| "The selected file does not contain a video stream.".to_string())?;
    let mut width = stream
        .get("width")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| "Could not determine the video width.".to_string())?;
    let mut height = stream
        .get("height")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| "Could not determine the video height.".to_string())?;
    let rotation = stream
        .get("side_data_list")
        .and_then(Value::as_array)
        .and_then(|side_data| {
            side_data
                .iter()
                .find_map(|item| item.get("rotation").and_then(Value::as_f64))
        })
        .or_else(|| {
            stream
                .get("tags")
                .and_then(|tags| tags.get("rotate"))
                .and_then(Value::as_str)
                .and_then(|value| value.parse::<f64>().ok())
        })
        .unwrap_or(0.0);
    if (rotation.abs() % 180.0 - 90.0).abs() < 1.0 {
        std::mem::swap(&mut width, &mut height);
    }
    let duration = result
        .get("format")
        .and_then(|format| format.get("duration"))
        .and_then(Value::as_str)
        .and_then(|value| value.parse::<f64>().ok())
        .or_else(|| {
            stream
                .get("duration")
                .and_then(Value::as_str)
                .and_then(|value| value.parse::<f64>().ok())
        })
        .filter(|value| value.is_finite() && *value > 0.0)
        .ok_or_else(|| "Could not determine the video duration.".to_string())?;

    Ok(VideoMetadata {
        width,
        height,
        duration,
    })
}

#[tauri::command]
fn probe_video(app: AppHandle, input_path: String) -> Result<VideoMetadata, String> {
    read_video_metadata(&app, Path::new(&input_path))
}

#[tauri::command]
fn export_video(
    app: AppHandle,
    input_path: String,
    output_path: String,
    overlay_data_url: String,
) -> Result<(), String> {
    let input = PathBuf::from(input_path);
    let output = PathBuf::from(output_path);
    let metadata = read_video_metadata(&app, &input)?;
    if output.exists() && fs::canonicalize(&output).ok() == fs::canonicalize(&input).ok() {
        return Err("The output file cannot overwrite the source video.".to_string());
    }

    let encoded_overlay = overlay_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "The generated ad overlay is not a PNG image.".to_string())?;
    let overlay = STANDARD
        .decode(encoded_overlay)
        .map_err(|error| format!("Could not decode the ad overlay: {error}"))?;
    let mut overlay_file = tempfile::NamedTempFile::new()
        .map_err(|error| format!("Could not create a temporary overlay: {error}"))?;
    overlay_file
        .write_all(&overlay)
        .map_err(|error| format!("Could not save the temporary overlay: {error}"))?;

    let ffmpeg = resolve_binary(&app, "ffmpeg")?;
    let duration = format!("{:.6}", metadata.duration);
    let result = Command::new(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"])
        .arg(&input)
        .args(["-loop", "1", "-framerate", "30", "-i"])
        .arg(overlay_file.path())
        .args([
            "-filter_complex",
            "[0:v][1:v]overlay=0:0:shortest=1[v]",
            "-map",
            "[v]",
            "-map",
            "0:a?",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            "-t",
            duration.as_str(),
        ])
        .arg(&output)
        .output()
        .map_err(|error| format!("Could not run FFmpeg: {error}"))?;

    if !result.status.success() {
        return Err(format!(
            "FFmpeg could not export the video: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        ));
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![probe_video, export_video])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
