use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tempfile::{Builder as TempFileBuilder, NamedTempFile};

const CAROUSEL_FRAME_COUNT: usize = 90;
const MAX_IMAGE_FILE_BYTES: usize = 25 * 1024 * 1024;
const MAX_CAROUSEL_IMAGE_COUNT: usize = 20;
const MAX_CAROUSEL_IMAGE_BYTES: usize = 48 * 1024 * 1024;
const MAX_PNG_BYTES: usize = 32 * 1024 * 1024;
const MAX_CAROUSEL_FRAME_BYTES: usize = 4 * 1024 * 1024;
const MAX_CAROUSEL_FRAME_TOTAL_ENCODED_BYTES: usize = 64 * 1024 * 1024;
const MAX_PNG_DIMENSION: u32 = 8192;
const MAX_PNG_PIXELS: u64 = 16 * 1024 * 1024;
const MAX_PNG_DECODED_BYTES: usize = 64 * 1024 * 1024;
const MAX_PROCESS_STDOUT_BYTES: usize = 1024 * 1024;
const MAX_PROCESS_STDERR_BYTES: usize = 32 * 1024;
const FFPROBE_TIMEOUT: Duration = Duration::from_secs(30);
const VIDEO_EXPORT_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const CAROUSEL_EXPORT_TIMEOUT: Duration = Duration::from_secs(2 * 60);

#[derive(Debug)]
struct CapturedStream {
    bytes: Vec<u8>,
    truncated: bool,
}

#[derive(Debug)]
struct ProcessOutput {
    status: ExitStatus,
    stdout: CapturedStream,
    stderr: CapturedStream,
}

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
    let mut decoder = png::Decoder::new(Cursor::new(png));
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let mut reader = decoder
        .read_info()
        .map_err(|_| "The ad layout is not a valid PNG image.".to_string())?;
    if reader.info().animation_control.is_some() {
        return Err("Animated PNG images are not supported.".to_string());
    }
    let (width, height) = reader.info().size();
    if width == 0
        || height == 0
        || width > MAX_PNG_DIMENSION
        || height > MAX_PNG_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_PNG_PIXELS
    {
        return Err("The ad layout has invalid dimensions.".to_string());
    }

    let output_size = reader
        .output_buffer_size()
        .filter(|size| *size <= MAX_PNG_DECODED_BYTES)
        .ok_or_else(|| "The ad layout exceeds the allowed decoded size.".to_string())?;
    let mut decoded = vec![0; output_size];
    reader
        .next_frame(&mut decoded)
        .map_err(|_| "The ad layout is not a valid PNG image.".to_string())?;
    reader
        .finish()
        .map_err(|_| "The ad layout is not a valid PNG image.".to_string())?;
    Ok((width, height))
}

fn read_file_limited(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|error| format!("Could not read {label}: {error}"))?;
    let metadata = file
        .metadata()
        .map_err(|error| format!("Could not inspect {label}: {error}"))?;
    if !metadata.is_file() {
        return Err(format!("{label} is not a regular file."));
    }
    if metadata.len() > max_bytes as u64 {
        return Err(format!("{label} exceeds the {max_bytes}-byte size limit."));
    }

    let mut contents = Vec::with_capacity(metadata.len() as usize);
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut contents)
        .map_err(|error| format!("Could not read {label}: {error}"))?;
    if contents.len() > max_bytes {
        return Err(format!("{label} exceeds the {max_bytes}-byte size limit."));
    }
    Ok(contents)
}

fn check_encoded_size(encoded: &str, max_bytes: usize, label: &str) -> Result<(), String> {
    let max_encoded_bytes = max_bytes.saturating_add(2) / 3 * 4;
    if encoded.len() > max_encoded_bytes {
        return Err(format!("{label} exceeds the allowed size."));
    }
    Ok(())
}

fn capture_stream<R: Read>(mut reader: R, max_bytes: usize) -> std::io::Result<CapturedStream> {
    let mut bytes = Vec::with_capacity(max_bytes.min(8192));
    let mut truncated = false;
    let mut buffer = [0; 8192];
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        let retained = read.min(max_bytes.saturating_sub(bytes.len()));
        bytes.extend_from_slice(&buffer[..retained]);
        truncated |= retained < read;
    }
    Ok(CapturedStream { bytes, truncated })
}

fn join_capture(
    handle: thread::JoinHandle<std::io::Result<CapturedStream>>,
    stream_name: &str,
) -> Result<CapturedStream, String> {
    handle
        .join()
        .map_err(|_| format!("Could not collect process {stream_name}."))?
        .map_err(|error| format!("Could not read process {stream_name}: {error}"))
}

fn log_capture_error(result: Result<CapturedStream, String>) {
    if let Err(error) = result {
        log::error!("{error}");
    }
}

fn terminate_child(child: &mut Child) {
    if let Err(error) = child.kill() {
        log::error!("Could not terminate child process: {error}");
    }
    if let Err(error) = child.wait() {
        log::error!("Could not wait for child process termination: {error}");
    }
}

fn run_process(
    command: &mut Command,
    program: &str,
    timeout: Duration,
    stdout_limit: usize,
    stderr_limit: usize,
) -> Result<ProcessOutput, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            log::error!("Could not start {program}: {error}");
            format!("Could not start {program}.")
        })?;
    let stdout = child.stdout.take().ok_or_else(|| {
        terminate_child(&mut child);
        format!("Could not capture {program} output.")
    })?;
    let stderr = child.stderr.take().ok_or_else(|| {
        terminate_child(&mut child);
        format!("Could not capture {program} errors.")
    })?;
    let stdout_reader = thread::spawn(move || capture_stream(stdout, stdout_limit));
    let stderr_reader = thread::spawn(move || capture_stream(stderr, stderr_limit));
    let deadline = Instant::now() + timeout;

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
            Ok(None) => {
                terminate_child(&mut child);
                log_capture_error(join_capture(stdout_reader, "stdout"));
                log_capture_error(join_capture(stderr_reader, "stderr"));
                log::error!(
                    "{program} exceeded its {} second timeout.",
                    timeout.as_secs()
                );
                return Err(format!(
                    "{program} timed out after {} seconds.",
                    timeout.as_secs()
                ));
            }
            Err(error) => {
                terminate_child(&mut child);
                log_capture_error(join_capture(stdout_reader, "stdout"));
                log_capture_error(join_capture(stderr_reader, "stderr"));
                log::error!("Could not monitor {program}: {error}");
                return Err(format!("Could not monitor {program}."));
            }
        }
    };

    Ok(ProcessOutput {
        status,
        stdout: join_capture(stdout_reader, "stdout")?,
        stderr: join_capture(stderr_reader, "stderr")?,
    })
}

fn process_error_details(output: &ProcessOutput) -> String {
    let mut details = String::from_utf8_lossy(&output.stderr.bytes)
        .trim()
        .to_string();
    if output.stderr.truncated {
        details.push_str(" [stderr truncated]");
    }
    details
}

fn log_process_failure(program: &str, output: &ProcessOutput) {
    log::error!(
        "{program} exited with status {}: {}",
        output.status,
        process_error_details(output)
    );
}

fn validate_output_path(path: &Path, extension: &str) -> Result<PathBuf, String> {
    if path
        .extension()
        .and_then(|value| value.to_str())
        .is_none_or(|value| !value.eq_ignore_ascii_case(extension))
    {
        return Err(format!("The output filename must end in .{extension}."));
    }
    let file_name = path
        .file_name()
        .ok_or_else(|| "Choose a valid output filename.".to_string())?;
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let canonical_parent = fs::canonicalize(parent)
        .map_err(|error| format!("Could not access the output folder: {error}"))?;
    if !canonical_parent.is_dir() {
        return Err("The output folder is not a directory.".to_string());
    }

    let output = canonical_parent.join(file_name);
    match fs::symlink_metadata(&output) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err("The output file cannot be a symbolic link.".to_string());
        }
        Ok(metadata) if !metadata.is_file() => {
            return Err("The output path is not a regular file.".to_string());
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Could not inspect the output path: {error}")),
    }
    Ok(output)
}

fn create_temporary_output(output: &Path, extension: &str) -> Result<NamedTempFile, String> {
    let parent = output
        .parent()
        .ok_or_else(|| "Could not determine the output folder.".to_string())?;
    TempFileBuilder::new()
        .prefix(".facebook-ad-export-")
        .suffix(&format!(".{extension}"))
        .tempfile_in(parent)
        .map_err(|error| format!("Could not create a temporary output file: {error}"))
}

fn ensure_not_overwriting_input(input: &Path, output: &Path) -> Result<(), String> {
    let canonical_input = fs::canonicalize(input)
        .map_err(|error| format!("Could not access the selected video: {error}"))?;
    let same_output = match fs::canonicalize(output) {
        Ok(canonical_output) => canonical_output == canonical_input,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => output == canonical_input,
        Err(error) => return Err(format!("Could not inspect the output path: {error}")),
    };
    if same_output {
        return Err("The output file cannot overwrite the source video.".to_string());
    }
    Ok(())
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(windows)]
    {
        path.extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    }
    #[cfg(not(any(unix, windows)))]
    {
        true
    }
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

fn write_carousel_frames(frame_data_urls: &[String], frames_dir: &Path) -> Result<(), String> {
    if frame_data_urls.len() != CAROUSEL_FRAME_COUNT {
        return Err(format!(
            "A three-second carousel video requires exactly {CAROUSEL_FRAME_COUNT} frames."
        ));
    }

    let mut total_encoded_bytes = 0usize;
    for (index, data_url) in frame_data_urls.iter().enumerate() {
        let encoded_frame = data_url
            .strip_prefix("data:image/jpeg;base64,")
            .ok_or_else(|| "A carousel frame is not a JPEG image.".to_string())?;
        check_encoded_size(encoded_frame, MAX_CAROUSEL_FRAME_BYTES, "Carousel frame")?;
        total_encoded_bytes = total_encoded_bytes
            .checked_add(data_url.len())
            .ok_or_else(|| "The carousel frame payload is too large.".to_string())?;
        if total_encoded_bytes > MAX_CAROUSEL_FRAME_TOTAL_ENCODED_BYTES {
            return Err("The carousel frame payload exceeds the allowed size.".to_string());
        }
        let frame = STANDARD
            .decode(encoded_frame)
            .map_err(|_| format!("Could not decode carousel frame {index}."))?;
        if frame.len() > MAX_CAROUSEL_FRAME_BYTES {
            return Err(format!("Carousel frame {index} exceeds the allowed size."));
        }
        if !frame.starts_with(&[0xff, 0xd8, 0xff]) {
            return Err(format!("Carousel frame {index} is not a valid JPEG image."));
        }

        fs::write(frames_dir.join(format!("frame-{index:03}.jpg")), frame)
            .map_err(|error| format!("Could not save carousel frame {index}: {error}"))?;
    }

    Ok(())
}

fn image_file_data_url(image_path: &str) -> Result<String, String> {
    let path = Path::new(image_path);
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| "Images must be JPG, JPEG, or PNG files.".to_string())?;
    let content_type = match extension.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        _ => return Err("Images must be JPG, JPEG, or PNG files.".to_string()),
    };
    let image = read_file_limited(path, MAX_IMAGE_FILE_BYTES, "selected image")?;
    let valid_image = match content_type {
        "image/jpeg" => image.starts_with(&[0xff, 0xd8, 0xff]),
        "image/png" => image.starts_with(b"\x89PNG\r\n\x1a\n"),
        _ => false,
    };
    if !valid_image {
        return Err("The selected file is not a valid image.".to_string());
    }

    Ok(format!(
        "data:{content_type};base64,{}",
        STANDARD.encode(image)
    ))
}

fn read_carousel_image_data(image_paths: &[String]) -> Result<Vec<String>, String> {
    if image_paths.len() < 2 {
        return Err("A carousel video requires at least two images.".to_string());
    }
    if image_paths.len() > MAX_CAROUSEL_IMAGE_COUNT {
        return Err(format!(
            "A carousel can contain at most {MAX_CAROUSEL_IMAGE_COUNT} images."
        ));
    }

    let mut total_image_bytes = 0usize;
    image_paths
        .iter()
        .map(|image_path| {
            let path = Path::new(image_path);
            let extension = path
                .extension()
                .and_then(|extension| extension.to_str())
                .map(str::to_ascii_lowercase)
                .ok_or_else(|| "Images must be JPG, JPEG, or PNG files.".to_string())?;
            let content_type = match extension.as_str() {
                "jpg" | "jpeg" => "image/jpeg",
                "png" => "image/png",
                _ => return Err("Images must be JPG, JPEG, or PNG files.".to_string()),
            };
            let image = read_file_limited(path, MAX_IMAGE_FILE_BYTES, "carousel image")?;
            total_image_bytes = total_image_bytes
                .checked_add(image.len())
                .ok_or_else(|| "The selected carousel images are too large.".to_string())?;
            if total_image_bytes > MAX_CAROUSEL_IMAGE_BYTES {
                return Err("The selected carousel images exceed the total size limit.".to_string());
            }
            let valid_image = match content_type {
                "image/jpeg" => image.starts_with(&[0xff, 0xd8, 0xff]),
                "image/png" => image.starts_with(b"\x89PNG\r\n\x1a\n"),
                _ => false,
            };
            if !valid_image {
                return Err("A selected carousel file is not a valid image.".to_string());
            }
            Ok(format!(
                "data:{content_type};base64,{}",
                STANDARD.encode(image)
            ))
        })
        .collect()
}

fn resolve_binary(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let env_name = match name {
        "ffmpeg" => "FFMPEG_PATH",
        "ffprobe" => "FFPROBE_PATH",
        _ => return Err("Unsupported media processor.".to_string()),
    };
    let mut candidates = Vec::new();

    if cfg!(debug_assertions)
        && let Some(path) = env::var_os(env_name)
    {
        candidates.push(PathBuf::from(path));
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("binaries").join(name));
        if cfg!(debug_assertions) {
            candidates.push(resource_dir.join(name));
        }
    }

    if cfg!(debug_assertions) {
        candidates.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources/ffmpeg")
                .join(name),
        );
        candidates.extend([
            PathBuf::from("/opt/homebrew/bin").join(name),
            PathBuf::from("/usr/local/bin").join(name),
            PathBuf::from("/opt/local/bin").join(name),
        ]);
        if let Some(path) = env::var_os("PATH") {
            candidates.extend(env::split_paths(&path).map(|directory| directory.join(name)));
        }
    }

    candidates
        .into_iter()
        .find(|path| is_executable_file(path))
        .ok_or_else(|| {
            if cfg!(debug_assertions) {
                format!(
                    "Could not find executable {name}. Check the development PATH or {env_name}."
                )
            } else {
                format!("Could not find the bundled {name} executable.")
            }
        })
}

fn read_video_metadata(app: &AppHandle, input_path: &Path) -> Result<VideoMetadata, String> {
    if !input_path.is_file() {
        return Err("The selected video file does not exist.".to_string());
    }

    let ffprobe = resolve_binary(app, "ffprobe")?;
    let mut command = Command::new(ffprobe);
    command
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
        .arg(input_path);
    let output = run_process(
        &mut command,
        "ffprobe",
        FFPROBE_TIMEOUT,
        MAX_PROCESS_STDOUT_BYTES,
        MAX_PROCESS_STDERR_BYTES,
    )?;

    if !output.status.success() {
        log_process_failure("ffprobe", &output);
        return Err("Could not read video metadata. See application logs for details.".to_string());
    }
    if output.stdout.truncated {
        return Err("The video metadata response exceeded the allowed size.".to_string());
    }

    let result: Value = serde_json::from_slice(&output.stdout.bytes)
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
    let output = validate_output_path(Path::new(&output_path), "mp4")?;
    ensure_not_overwriting_input(&input, &output)?;
    let metadata = read_video_metadata(&app, &input)?;

    let encoded_overlay = overlay_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "The generated ad overlay is not a PNG image.".to_string())?;
    check_encoded_size(encoded_overlay, MAX_PNG_BYTES, "The ad overlay")?;
    let overlay = STANDARD
        .decode(encoded_overlay)
        .map_err(|_| "Could not decode the ad overlay.".to_string())?;
    if overlay.len() > MAX_PNG_BYTES {
        return Err("The ad overlay exceeds the allowed size.".to_string());
    }
    let (canvas_width, canvas_height) = validate_creative_rect(&overlay, &creative_rect)?;
    let mut overlay_file = tempfile::NamedTempFile::new()
        .map_err(|error| format!("Could not create a temporary overlay: {error}"))?;
    overlay_file
        .write_all(&overlay)
        .map_err(|error| format!("Could not save the temporary overlay: {error}"))?;

    let ffmpeg = resolve_binary(&app, "ffmpeg")?;
    let output_file = create_temporary_output(&output, "mp4")?;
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
    let mut command = Command::new(ffmpeg);
    command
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
        .arg(output_file.path());
    let result = run_process(
        &mut command,
        "ffmpeg",
        VIDEO_EXPORT_TIMEOUT,
        0,
        MAX_PROCESS_STDERR_BYTES,
    )?;

    if !result.status.success() {
        log_process_failure("ffmpeg", &result);
        return Err(
            "FFmpeg could not export the video. See application logs for details.".to_string(),
        );
    }

    output_file
        .persist(&output)
        .map(|_| ())
        .map_err(|error| format!("Could not save the exported video: {}", error.error))
}

#[tauri::command]
fn read_image_data(input_path: String) -> Result<String, String> {
    image_file_data_url(&input_path)
}

#[tauri::command]
fn read_carousel_images(image_paths: Vec<String>) -> Result<Vec<String>, String> {
    read_carousel_image_data(&image_paths)
}

#[tauri::command]
fn export_carousel_video(
    app: AppHandle,
    output_path: String,
    frame_data_urls: Vec<String>,
) -> Result<(), String> {
    let output = validate_output_path(Path::new(&output_path), "mp4")?;

    let frames_dir = tempfile::tempdir()
        .map_err(|error| format!("Could not create temporary frames: {error}"))?;
    write_carousel_frames(&frame_data_urls, frames_dir.path())?;

    let ffmpeg = resolve_binary(&app, "ffmpeg")?;
    let output_file = create_temporary_output(&output, "mp4")?;
    let frame_pattern = frames_dir.path().join("frame-%03d.jpg");
    let mut command = Command::new(ffmpeg);
    command
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-framerate",
            "30",
            "-i",
        ])
        .arg(frame_pattern)
        .args([
            "-frames:v",
            "90",
            "-t",
            "3",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-an",
            "-movflags",
            "+faststart",
        ])
        .arg(output_file.path());
    let result = run_process(
        &mut command,
        "ffmpeg",
        CAROUSEL_EXPORT_TIMEOUT,
        0,
        MAX_PROCESS_STDERR_BYTES,
    )?;

    if !result.status.success() {
        log_process_failure("ffmpeg", &result);
        return Err(
            "FFmpeg could not export the carousel video. See application logs for details."
                .to_string(),
        );
    }

    output_file.persist(&output).map(|_| ()).map_err(|error| {
        format!(
            "Could not save the exported carousel video: {}",
            error.error
        )
    })
}

#[tauri::command]
fn save_png(output_path: String, png_data_url: String) -> Result<(), String> {
    let output = validate_output_path(Path::new(&output_path), "png")?;

    let encoded_png = png_data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "The ad preview is not a PNG image.".to_string())?;
    check_encoded_size(encoded_png, MAX_PNG_BYTES, "The PNG image")?;
    let png = STANDARD
        .decode(encoded_png)
        .map_err(|_| "Could not decode the PNG image.".to_string())?;
    if png.len() > MAX_PNG_BYTES {
        return Err("The PNG image exceeds the allowed size.".to_string());
    }
    png_dimensions(&png)?;

    let mut output_file = create_temporary_output(&output, "png")?;
    output_file
        .write_all(&png)
        .map_err(|error| format!("Could not save the PNG image: {error}"))?;
    output_file
        .persist(&output)
        .map(|_| ())
        .map_err(|error| format!("Could not save the PNG image: {}", error.error))
}

#[cfg(test)]
mod tests {
    use super::{
        CAROUSEL_FRAME_COUNT, CreativeRect, MAX_CAROUSEL_FRAME_BYTES, capture_stream,
        create_temporary_output, image_file_data_url, is_executable_file, png_dimensions,
        read_carousel_image_data, read_file_limited, run_process, save_png, validate_creative_rect,
        validate_output_path, write_carousel_frames,
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    use std::{
        fs,
        io::Write,
        process::Command,
        time::{Duration, Instant},
    };

    fn png_with_dimensions(width: u32, height: u32) -> Vec<u8> {
        let mut png = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().unwrap();
            writer
                .write_image_data(&vec![0; (width * height * 4) as usize])
                .unwrap();
        }
        png
    }

    #[test]
    fn saves_decoded_png_bytes_to_the_requested_path() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("ad-preview.png");
        let png_bytes = png_with_dimensions(1, 1);
        let png_data_url = format!("data:image/png;base64,{}", STANDARD.encode(&png_bytes));

        save_png(output.to_string_lossy().to_string(), png_data_url).unwrap();

        assert_eq!(fs::read(output).unwrap(), png_bytes);
    }

    #[test]
    fn rejects_png_with_invalid_chunk_crc() {
        let mut png = png_with_dimensions(1, 1);
        png[29] ^= 1;

        assert!(png_dimensions(&png).is_err());
    }

    #[test]
    fn rejects_files_larger_than_the_read_limit() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("large-image.png");
        fs::write(&path, [0; 4]).unwrap();

        assert!(read_file_limited(&path, 3, "test image").is_err());
    }

    #[test]
    fn limits_captured_process_output_while_draining_the_stream() {
        let captured = capture_stream(&b"abcdefgh"[..], 4).unwrap();

        assert_eq!(captured.bytes, b"abcd");
        assert!(captured.truncated);
    }

    #[cfg(unix)]
    #[test]
    fn times_out_and_kills_a_stalled_child_process() {
        let start = Instant::now();
        let mut command = Command::new("sleep");
        command.arg("5");
        let result = run_process(&mut command, "sleep", Duration::from_millis(50), 32, 32);

        assert!(result.unwrap_err().contains("timed out"));
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_output_symlinks() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("target.png");
        let link = directory.path().join("output.png");
        fs::write(&target, b"existing").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();

        assert!(validate_output_path(&link, "png").is_err());
    }

    #[test]
    fn atomic_output_replaces_an_existing_regular_file() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("output.png");
        fs::write(&output, b"old").unwrap();
        let mut temporary = create_temporary_output(&output, "png").unwrap();
        temporary.write_all(b"new").unwrap();

        temporary.persist(&output).unwrap();

        assert_eq!(fs::read(output).unwrap(), b"new");
    }

    #[cfg(unix)]
    #[test]
    fn executable_detection_requires_execute_permission() {
        use std::os::unix::fs::PermissionsExt;

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("not-executable");
        fs::write(&path, b"binary").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();

        assert!(!is_executable_file(&path));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(is_executable_file(&path));
    }

    #[test]
    fn rejects_oversized_carousel_frames_before_decoding() {
        let directory = tempfile::tempdir().unwrap();
        let oversized = format!(
            "data:image/jpeg;base64,{}",
            "A".repeat((MAX_CAROUSEL_FRAME_BYTES / 3 + 1) * 4)
        );
        let frames = std::iter::once(oversized)
            .chain(std::iter::repeat_n(String::new(), CAROUSEL_FRAME_COUNT - 1))
            .collect::<Vec<_>>();

        assert!(write_carousel_frames(&frames, directory.path()).is_err());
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
        let png_header = png_with_dimensions(100, 80);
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
        let png_header = png_with_dimensions(100, 80);
        let rect = CreativeRect {
            x: 10,
            y: 20,
            width: 91,
            height: 50,
        };

        assert!(validate_creative_rect(&png_header, &rect).is_err());
    }

    #[test]
    fn writes_three_seconds_of_jpeg_frames_in_sequence_order() {
        let directory = tempfile::tempdir().unwrap();
        let jpeg = [0xff, 0xd8, 0xff, 0xd9];
        let data_url = format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg));
        let frames = vec![data_url; CAROUSEL_FRAME_COUNT];

        write_carousel_frames(&frames, directory.path()).unwrap();

        assert_eq!(
            fs::read(directory.path().join("frame-000.jpg")).unwrap(),
            jpeg
        );
        assert_eq!(
            fs::read(
                directory
                    .path()
                    .join(format!("frame-{:03}.jpg", CAROUSEL_FRAME_COUNT - 1))
            )
            .unwrap(),
            jpeg
        );
    }

    #[test]
    fn rejects_an_incomplete_carousel_frame_sequence() {
        let directory = tempfile::tempdir().unwrap();

        assert!(write_carousel_frames(&[], directory.path()).is_err());
    }

    #[test]
    fn reads_selected_images_as_data_urls_for_carousel_rendering() {
        let directory = tempfile::tempdir().unwrap();
        let image_bytes = b"\x89PNG\r\n\x1a\nimage";
        let first = directory.path().join("first.png");
        let second = directory.path().join("second.png");
        fs::write(&first, image_bytes).unwrap();
        fs::write(&second, image_bytes).unwrap();
        let paths = vec![
            first.to_string_lossy().to_string(),
            second.to_string_lossy().to_string(),
        ];

        let data_urls = read_carousel_image_data(&paths).unwrap();

        assert_eq!(data_urls.len(), 2);
        assert!(data_urls[0].starts_with("data:image/png;base64,"));
        assert_eq!(
            STANDARD
                .decode(data_urls[0].strip_prefix("data:image/png;base64,").unwrap())
                .unwrap(),
            image_bytes
        );
    }

    #[test]
    fn rejects_non_image_files_for_carousel_rendering() {
        let directory = tempfile::tempdir().unwrap();
        let first = directory.path().join("first.txt");
        let second = directory.path().join("second.png");
        fs::write(&first, b"not an image").unwrap();
        fs::write(&second, b"\x89PNG\r\n\x1a\nimage").unwrap();
        let paths = vec![
            first.to_string_lossy().to_string(),
            second.to_string_lossy().to_string(),
        ];

        assert!(read_carousel_image_data(&paths).is_err());
    }

    #[test]
    fn reads_selected_image_as_a_data_url() {
        let directory = tempfile::tempdir().unwrap();
        let image_path = directory.path().join("selected.png");
        let image_bytes = b"\x89PNG\r\n\x1a\nimage";
        fs::write(&image_path, image_bytes).unwrap();

        let data_url = image_file_data_url(&image_path.to_string_lossy()).unwrap();

        assert_eq!(
            data_url,
            format!("data:image/png;base64,{}", STANDARD.encode(image_bytes))
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let log_level = if cfg!(debug_assertions) {
                log::LevelFilter::Info
            } else {
                log::LevelFilter::Error
            };
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log_level)
                    .build(),
            )?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe_video,
            export_video,
            read_image_data,
            read_carousel_images,
            export_carousel_video,
            save_png
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
