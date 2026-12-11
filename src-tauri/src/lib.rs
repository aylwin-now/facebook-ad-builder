use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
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

#[derive(Deserialize)]
struct CreativeRect {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

fn png_dimensions(png: &[u8]) -> Result<(u32, u32), String> {
    if png.len() < 24 || !png.starts_with(b"\x89PNG\r\n\x1a\n") || &png[12..16] != b"IHDR" {
        return Err("The ad layout is not a valid PNG image.".to_string());
    }

    let width = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let height = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    if width == 0 || height == 0 {
        return Err("The ad layout has invalid dimensions.".to_string());
    }

    Ok((width, height))
}

fn validate_creative_rect(png: &[u8], rect: &CreativeRect) -> Result<(u32, u32), String> {
    let (canvas_width, canvas_height) = png_dimensions(png)?;
    let right = rect
        .x
        .checked_add(rect.width)
        .ok_or_else(|| "The video area exceeds the ad layout.".to_string())?;
    let bottom = rect
        .y
        .checked_add(rect.height)
        .ok_or_else(|| "The video area exceeds the ad layout.".to_string())?;

    if rect.width == 0 || rect.height == 0 || right > canvas_width || bottom > canvas_height {
        return Err("The video area is outside the ad layout.".to_string());
    }

    Ok((canvas_width, canvas_height))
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
    creative_rect: CreativeRect,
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
    let (canvas_width, canvas_height) = validate_creative_rect(&overlay, &creative_rect)?;
    let mut overlay_file = tempfile::NamedTempFile::new()
        .map_err(|error| format!("Could not create a temporary overlay: {error}"))?;
    overlay_file
        .write_all(&overlay)
        .map_err(|error| format!("Could not save the temporary overlay: {error}"))?;

    let ffmpeg = resolve_binary(&app, "ffmpeg")?;
    let duration = format!("{:.6}", metadata.duration);
    let filter_graph = format!(
        "[0:v]scale={}:{}:flags=lanczos,format=rgba,pad={}:{}:{}:{}:color=black@0[creative];[creative][1:v]overlay=0:0:shortest=1:format=auto,pad=ceil(iw/2)*2:ceil(ih/2)*2:color=white[v]",
        creative_rect.width,
        creative_rect.height,
        canvas_width,
        canvas_height,
        creative_rect.x,
        creative_rect.y
    );
    let result = Command::new(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"])
        .arg(&input)
        .args(["-loop", "1", "-framerate", "30", "-i"])
        .arg(overlay_file.path())
        .args([
            "-filter_complex",
            filter_graph.as_str(),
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

#[tauri::command]
fn save_png(output_path: String, png_data_url: String) -> Result<(), String> {
    let output = PathBuf::from(output_path);
    if output
        .extension()
        .and_then(|extension| extension.to_str())
        .is_none_or(|extension| !extension.eq_ignore_ascii_case("png"))
    {
        return Err("The PNG output filename must end in .png.".to_string());
    }

    let encoded_png = png_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "The ad preview is not a PNG image.".to_string())?;
    let png = STANDARD
        .decode(encoded_png)
        .map_err(|error| format!("Could not decode the PNG image: {error}"))?;
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("The exported data is not a valid PNG image.".to_string());
    }

    fs::write(output, png).map_err(|error| format!("Could not save the PNG image: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{CreativeRect, save_png, validate_creative_rect};
    use base64::{Engine, engine::general_purpose::STANDARD};
    use std::fs;

    #[test]
    fn saves_decoded_png_bytes_to_the_requested_path() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("ad-preview.png");
        let png_bytes = b"\x89PNG\r\n\x1a\n";
        let png_data_url = format!("data:image/png;base64,{}", STANDARD.encode(png_bytes));

        save_png(output.to_string_lossy().to_string(), png_data_url).unwrap();

        assert_eq!(fs::read(output).unwrap(), png_bytes);
    }

    #[test]
    fn rejects_non_png_output_paths() {
        let result = save_png(
            "ad-preview.jpg".to_string(),
            "data:image/png;base64,".to_string(),
        );

        assert!(result.is_err());
    }

    #[test]
    fn validates_video_area_inside_layout_bounds() {
        let mut png_header = b"\x89PNG\r\n\x1a\n".to_vec();
        png_header.extend_from_slice(&[0, 0, 0, 13]);
        png_header.extend_from_slice(b"IHDR");
        png_header.extend_from_slice(&100u32.to_be_bytes());
        png_header.extend_from_slice(&80u32.to_be_bytes());
        let rect = CreativeRect {
            x: 10,
            y: 20,
            width: 70,
            height: 50,
        };

        assert_eq!(
            validate_creative_rect(&png_header, &rect).unwrap(),
            (100, 80)
        );
    }

    #[test]
    fn rejects_video_area_outside_layout_bounds() {
        let mut png_header = b"\x89PNG\r\n\x1a\n".to_vec();
        png_header.extend_from_slice(&[0, 0, 0, 13]);
        png_header.extend_from_slice(b"IHDR");
        png_header.extend_from_slice(&100u32.to_be_bytes());
        png_header.extend_from_slice(&80u32.to_be_bytes());
        let rect = CreativeRect {
            x: 10,
            y: 20,
            width: 91,
            height: 50,
        };

        assert!(validate_creative_rect(&png_header, &rect).is_err());
    }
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
        .invoke_handler(tauri::generate_handler![
            probe_video,
            export_video,
            save_png
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
