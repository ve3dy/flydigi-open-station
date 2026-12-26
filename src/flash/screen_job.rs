//! Screen preview encoding, stock `.bin` preview decoding, and background LCD upload job lifecycle.

use crate::error::{FlydigiError, Result};
use crate::flash::screen_cdc;
use crate::protocol::screen::{
    SCREEN_DEFAULT_FRAME_INTERVAL_MS, SCREEN_FRAME_BYTES, SCREEN_HEIGHT, SCREEN_MAX_FRAMES,
    SCREEN_WIDTH, ScreenCrop, decode_stock_screen_bin, encode_lvgl_frame_to_png,
    encode_media_to_screen_frames,
};
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenJobState {
    pub job_id: String,
    pub status: String,
    pub progress: f64,
    pub message: String,
    #[serde(skip)]
    pub cancelled: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPreviewParams {
    pub image_base64: String,
    pub crop_x: f32,
    pub crop_y: f32,
    pub zoom: f32,
    pub fps: u16,
    pub max_frames: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPreviewResult {
    pub width: usize,
    pub height: usize,
    pub frame_count: usize,
    pub total_bytes: usize,
    pub fps: u16,
    pub preview_frames_data_url: Vec<String>,
}

#[derive(Debug, Clone)]
pub enum ScreenUploadPayload {
    Image {
        image_base64: String,
        crop_x: f32,
        crop_y: f32,
        zoom: f32,
        fps: u16,
        max_frames: usize,
    },
    PreEncodedBin {
        data: Vec<u8>,
        frame_count: usize,
        fps: u16,
        label: String,
    },
    Frames {
        frames: Vec<Vec<u8>>,
        interval_ms: u16,
        is_restore_default: bool,
        label: String,
    },
}

/// Strip an optional `data:<mime>;base64,` prefix from a base64-encoded string.
pub fn strip_data_url_prefix(b64: &str) -> &str {
    match b64.find("base64,") {
        Some(idx) => &b64[idx + 7..],
        None => b64,
    }
}

/// Normalize pan offsets given either in `[-1.0, 1.0]` or percentage `[-50.0, 50.0]`.
pub fn normalize_screen_pan(v: f32) -> f32 {
    if v.abs() > 1.0 {
        (v / 50.0).clamp(-1.0, 1.0)
    } else {
        v.clamp(-1.0, 1.0)
    }
}

/// Evenly sample up to `max_samples` frame indices from `0..total`, inclusive of endpoints.
pub fn sample_indices(total: usize, max_samples: usize) -> Vec<usize> {
    if total == 0 || max_samples == 0 {
        return Vec::new();
    }
    if total <= max_samples {
        return (0..total).collect();
    }
    if max_samples == 1 {
        return vec![0];
    }
    (0..max_samples)
        .map(|i| (i * (total - 1)) / (max_samples - 1))
        .collect()
}

/// Decode a base64 PNG/JPEG/GIF, apply crop/pan/zoom, encode to LVGL RGB565 frames, and render PNG previews.
pub fn build_image_preview(params: &ScreenPreviewParams) -> Result<ScreenPreviewResult> {
    let raw = B64
        .decode(strip_data_url_prefix(params.image_base64.trim()))
        .map_err(|e| FlydigiError::InvalidImage(format!("invalid base64: {e}")))?;
    let crop = ScreenCrop {
        zoom: params.zoom.clamp(1.0, 3.0),
        pan_x: normalize_screen_pan(params.crop_x),
        pan_y: normalize_screen_pan(params.crop_y),
    };
    let end_frame = if params.max_frames == 0 {
        None
    } else {
        Some(params.max_frames.clamp(1, SCREEN_MAX_FRAMES))
    };
    let encoded = encode_media_to_screen_frames(&raw, crop, 0, end_frame)?;
    let total_bytes: usize = encoded.frames.iter().map(|f| f.len()).sum();
    let preview_urls: Vec<String> = encoded
        .frames
        .iter()
        .take(30)
        .filter_map(|f| encode_lvgl_frame_to_png(f).ok())
        .map(|png| format!("data:image/png;base64,{}", B64.encode(png)))
        .collect();

    Ok(ScreenPreviewResult {
        width: SCREEN_WIDTH as usize,
        height: SCREEN_HEIGHT as usize,
        frame_count: encoded.frames.len(),
        total_bytes,
        fps: params.fps.clamp(1, 60),
        preview_frames_data_url: preview_urls,
    })
}

/// Validate a stock LVGL RGB565 `.bin` blob and render up to 36 evenly sampled PNG frame previews.
pub fn build_stock_bin_preview(raw_bin: &[u8]) -> Result<ScreenPreviewResult> {
    let frames = decode_stock_screen_bin(raw_bin)?;
    let total_bytes = frames.len() * SCREEN_FRAME_BYTES;
    let idxs = sample_indices(frames.len(), 36);
    let preview_urls: Vec<String> = idxs
        .into_iter()
        .filter_map(|idx| encode_lvgl_frame_to_png(&frames[idx]).ok())
        .map(|png| format!("data:image/png;base64,{}", B64.encode(png)))
        .collect();
    let fps = (1000u16 / SCREEN_DEFAULT_FRAME_INTERVAL_MS.max(1)).max(1);

    Ok(ScreenPreviewResult {
        width: SCREEN_WIDTH as usize,
        height: SCREEN_HEIGHT as usize,
        frame_count: frames.len(),
        total_bytes,
        fps,
        preview_frames_data_url: preview_urls,
    })
}

#[derive(Clone, Default)]
pub struct ScreenJobManager {
    state: Arc<Mutex<Option<ScreenJobState>>>,
}

impl ScreenJobManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
        }
    }

    pub fn snapshot(&self) -> Option<ScreenJobState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn cancel(&self) -> bool {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let Some(job) = guard.as_mut() else {
            return false;
        };
        if matches!(job.status.as_str(), "done" | "error" | "cancelled") {
            return false;
        }
        job.cancelled.store(true, Ordering::SeqCst);
        job.status = "cancelled".into();
        job.message = "Upload cancelled".into();
        true
    }

    pub fn start_upload(
        &self,
        payload: ScreenUploadPayload,
        dry_run: bool,
        hw_lock: Arc<Mutex<()>>,
        on_complete: Option<Arc<dyn Fn() + Send + Sync>>,
    ) -> ScreenJobState {
        let job_id = format!("screen-{}", Uuid::new_v4());
        let cancelled = Arc::new(AtomicBool::new(false));
        let initial = ScreenJobState {
            job_id: job_id.clone(),
            status: "waiting_cdc".into(),
            progress: 5.0,
            message: if dry_run {
                "Dry-run: preparing LCD upload...".into()
            } else {
                "Entering LCD CDC upload mode (ffaa:5555)...".into()
            },
            cancelled: Arc::clone(&cancelled),
        };

        {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(prev) = guard.as_ref() {
                prev.cancelled.store(true, Ordering::SeqCst);
            }
            *guard = Some(initial.clone());
        }

        let store = Arc::clone(&self.state);
        let jid = job_id.clone();
        let cancel_flag = Arc::clone(&cancelled);

        std::thread::spawn(move || {
            let update_if_active = |status: &str, progress: f64, message: String| {
                if cancel_flag.load(Ordering::SeqCst) {
                    return;
                }
                let mut guard = store.lock().unwrap_or_else(|e| e.into_inner());
                if guard.as_ref().is_some_and(|cur| cur.job_id == jid) {
                    *guard = Some(ScreenJobState {
                        job_id: jid.clone(),
                        status: status.into(),
                        progress,
                        message,
                        cancelled: Arc::clone(&cancel_flag),
                    });
                }
            };

            let prepared = prepare_upload_frames(payload);
            let (frames, interval_ms, is_restore_default, label) = match prepared {
                Ok(v) => v,
                Err(e) => {
                    update_if_active("error", 0.0, e.to_string());
                    if let Some(cb) = on_complete {
                        cb();
                    }
                    return;
                }
            };

            if cancel_flag.load(Ordering::SeqCst) {
                if let Some(cb) = on_complete {
                    cb();
                }
                return;
            }

            if dry_run {
                let _lock = hw_lock.lock().unwrap_or_else(|e| e.into_inner());
                let total_bytes: usize = frames.iter().map(|f| f.len()).sum();
                let sectors = total_bytes.div_ceil(screen_cdc::ERASE_SECTOR_SIZE);
                let steps = [
                    (
                        25.0,
                        format!(
                            "Dry-run: encoded {} ({} frame(s), {} B)",
                            label,
                            frames.len(),
                            total_bytes
                        ),
                    ),
                    (
                        65.0,
                        format!(
                            "Dry-run: simulating CDC flash ({sectors} sectors, {interval_ms} ms/frame)"
                        ),
                    ),
                    (92.0, "Dry-run: verifying simulated CRC32".into()),
                ];
                for (pct, msg) in steps {
                    if cancel_flag.load(Ordering::SeqCst) {
                        if let Some(cb) = on_complete {
                            cb();
                        }
                        return;
                    }
                    update_if_active("uploading", pct, msg);
                    std::thread::sleep(Duration::from_millis(20));
                }
                if !cancel_flag.load(Ordering::SeqCst) {
                    update_if_active(
                        "done",
                        100.0,
                        format!(
                            "Dry-run uploaded {} ({} B, {} sectors, {} ms/frame)",
                            label, total_bytes, sectors, interval_ms
                        ),
                    );
                }
                if let Some(cb) = on_complete {
                    cb();
                }
                return;
            }

            let _lock = hw_lock.lock().unwrap_or_else(|e| e.into_inner());
            if cancel_flag.load(Ordering::SeqCst) {
                if let Some(cb) = on_complete {
                    cb();
                }
                return;
            }

            let outcome = screen_cdc::execute_live_screen_upload(
                &frames,
                interval_ms,
                is_restore_default,
                |pct, msg| {
                    update_if_active(
                        "uploading",
                        (pct * 100.0).clamp(0.0, 100.0),
                        msg.to_string(),
                    );
                },
            );

            match outcome {
                Ok(r) => {
                    update_if_active(
                        "done",
                        100.0,
                        format!(
                            "Uploaded {} B ({} sectors, CRC32 0x{:08X})",
                            r.bytes_written, r.sectors_erased, r.crc32
                        ),
                    );
                }
                Err(e) => {
                    update_if_active("error", 0.0, e.to_string());
                }
            }

            if let Some(cb) = on_complete {
                cb();
            }
        });

        initial
    }
}

fn prepare_upload_frames(payload: ScreenUploadPayload) -> Result<(Vec<Vec<u8>>, u16, bool, String)> {
    match payload {
        ScreenUploadPayload::Image {
            image_base64,
            crop_x,
            crop_y,
            zoom,
            fps,
            max_frames,
        } => {
            let raw = B64
                .decode(strip_data_url_prefix(image_base64.trim()))
                .map_err(|e| FlydigiError::InvalidImage(format!("invalid base64: {e}")))?;
            let crop = ScreenCrop {
                zoom: zoom.clamp(1.0, 3.0),
                pan_x: normalize_screen_pan(crop_x),
                pan_y: normalize_screen_pan(crop_y),
            };
            let end_frame = if max_frames == 0 {
                None
            } else {
                Some(max_frames.clamp(1, SCREEN_MAX_FRAMES))
            };
            let encoded = encode_media_to_screen_frames(&raw, crop, 0, end_frame)?;
            let interval_ms = (1000u16 / fps.clamp(1, 60)).clamp(1, 2500);
            let label = format!("custom image ({} frames)", encoded.frames.len());
            Ok((encoded.frames, interval_ms, false, label))
        }
        ScreenUploadPayload::PreEncodedBin {
            data,
            frame_count,
            fps,
            label,
        } => {
            let mut frames = decode_stock_screen_bin(&data)?;
            if frame_count > 0 && frame_count < frames.len() {
                frames.truncate(frame_count);
            }
            let lower = label.to_ascii_lowercase();
            let is_restore_default = lower.contains("stock") || lower.contains("default");
            let interval_ms = if fps == 0 {
                SCREEN_DEFAULT_FRAME_INTERVAL_MS
            } else {
                (1000u16 / fps.clamp(1, 60)).clamp(1, 2500)
            };
            Ok((frames, interval_ms, is_restore_default, label))
        }
        ScreenUploadPayload::Frames {
            frames,
            interval_ms,
            is_restore_default,
            label,
        } => {
            if frames.is_empty() {
                return Err(FlydigiError::InvalidImage("no screen frames provided".into()));
            }
            Ok((frames, interval_ms.clamp(1, 2500), is_restore_default, label))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::png::PngEncoder;
    use image::{ColorType, ImageEncoder};
    use std::sync::atomic::AtomicUsize;

    fn tiny_png_base64() -> String {
        let mut png = Vec::new();
        let rgba = [255u8, 64, 32, 255, 0, 128, 255, 255, 32, 255, 64, 255, 240, 240, 240, 255];
        PngEncoder::new(&mut png)
            .write_image(&rgba, 2, 2, ColorType::Rgba8.into())
            .expect("encode tiny png");
        format!("data:image/png;base64,{}", B64.encode(png))
    }

    #[test]
    fn strip_data_url_prefix_handles_data_urls_and_raw() {
        assert_eq!(strip_data_url_prefix("data:image/png;base64,AAAA"), "AAAA");
        assert_eq!(strip_data_url_prefix("data:image/gif;base64,R0lGOD"), "R0lGOD");
        assert_eq!(strip_data_url_prefix("RAWBASE64=="), "RAWBASE64==");
    }

    #[test]
    fn normalize_screen_pan_clamps_unit_and_percent_ranges() {
        assert_eq!(normalize_screen_pan(0.0), 0.0);
        assert_eq!(normalize_screen_pan(0.5), 0.5);
        assert_eq!(normalize_screen_pan(-1.0), -1.0);
        assert_eq!(normalize_screen_pan(25.0), 0.5);
        assert_eq!(normalize_screen_pan(-50.0), -1.0);
        assert_eq!(normalize_screen_pan(200.0), 1.0);
        assert_eq!(normalize_screen_pan(-200.0), -1.0);
    }

    #[test]
    fn sample_indices_covers_edge_cases_and_endpoints() {
        assert!(sample_indices(0, 10).is_empty());
        assert!(sample_indices(10, 0).is_empty());
        assert_eq!(sample_indices(4, 10), vec![0, 1, 2, 3]);
        assert_eq!(sample_indices(10, 1), vec![0]);
        let sampled = sample_indices(100, 5);
        assert_eq!(sampled.len(), 5);
        assert_eq!(sampled[0], 0);
        assert_eq!(*sampled.last().unwrap(), 99);
    }

    #[test]
    fn build_image_preview_encodes_tiny_png() {
        let params = ScreenPreviewParams {
            image_base64: tiny_png_base64(),
            crop_x: 0.0,
            crop_y: 0.0,
            zoom: 1.0,
            fps: 25,
            max_frames: 10,
        };
        let res = build_image_preview(&params).expect("preview should succeed");
        assert_eq!(res.width, SCREEN_WIDTH as usize);
        assert_eq!(res.height, SCREEN_HEIGHT as usize);
        assert_eq!(res.frame_count, 1);
        assert_eq!(res.total_bytes, SCREEN_FRAME_BYTES);
        assert_eq!(res.fps, 25);
        assert_eq!(res.preview_frames_data_url.len(), 1);
        assert!(res.preview_frames_data_url[0].starts_with("data:image/png;base64,"));
    }

    #[test]
    fn screen_job_manager_dry_run_completes_and_fires_callback() {
        let mgr = ScreenJobManager::new();
        assert!(mgr.snapshot().is_none());
        assert!(!mgr.cancel());

        let hw_lock = Arc::new(Mutex::new(()));
        let completed = Arc::new(AtomicUsize::new(0));
        let completed_cb = Arc::clone(&completed);

        let initial = mgr.start_upload(
            ScreenUploadPayload::Image {
                image_base64: tiny_png_base64(),
                crop_x: 0.0,
                crop_y: 0.0,
                zoom: 1.0,
                fps: 25,
                max_frames: 10,
            },
            true,
            hw_lock,
            Some(Arc::new(move || {
                completed_cb.fetch_add(1, Ordering::SeqCst);
            })),
        );
        assert_eq!(initial.status, "waiting_cdc");
        assert!(initial.job_id.starts_with("screen-"));

        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let final_state = loop {
            let st = mgr.snapshot().expect("job state should exist");
            if st.status == "done" || st.status == "error" {
                break st;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for dry-run job; last state={st:?}"
            );
            std::thread::sleep(Duration::from_millis(10));
        };

        assert_eq!(final_state.status, "done");
        assert_eq!(final_state.progress, 100.0);
        assert!(final_state.message.contains("Dry-run uploaded"));
        assert_eq!(completed.load(Ordering::SeqCst), 1);
        assert!(!mgr.cancel());
    }

    #[test]
    fn screen_job_manager_cancel_stops_dry_run_upload() {
        let mgr = ScreenJobManager::new();
        let hw_lock = Arc::new(Mutex::new(()));
        // Hold hw_lock so the worker blocks before finishing, making cancellation deterministic.
        let held = hw_lock.lock().unwrap();

        let _initial = mgr.start_upload(
            ScreenUploadPayload::Image {
                image_base64: tiny_png_base64(),
                crop_x: 0.0,
                crop_y: 0.0,
                zoom: 1.0,
                fps: 25,
                max_frames: 10,
            },
            true,
            Arc::clone(&hw_lock),
            None,
        );

        assert!(mgr.cancel());
        drop(held);

        std::thread::sleep(Duration::from_millis(120));
        let st = mgr.snapshot().expect("job state should exist");
        assert_eq!(st.status, "cancelled");
        assert!(st.cancelled.load(Ordering::SeqCst));
    }
}
