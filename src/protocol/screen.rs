//! Apex 6 `160×80` LVGL RGB565 Screen Studio codec, media processor, and official catalog client.

use crate::error::{FlydigiError, Result};
use image::codecs::gif::GifDecoder;
use image::codecs::png::PngEncoder;
use image::imageops::{FilterType, crop_imm, resize};
use image::{AnimationDecoder, ColorType, ImageEncoder, RgbaImage};
use serde::{Deserialize, Serialize};
use std::io::Cursor;

pub const SCREEN_WIDTH: u32 = 160;
pub const SCREEN_HEIGHT: u32 = 80;
pub const SCREEN_PIXEL_COUNT: usize = (SCREEN_WIDTH as usize) * (SCREEN_HEIGHT as usize);
pub const SCREEN_MAX_FRAMES: usize = 150;
pub const SCREEN_FRAME_BYTES: usize = 25_604;

/// Official Space Station 5 frame interval for factory default screen animations (`40 ms` = 25 FPS).
pub const SCREEN_DEFAULT_FRAME_INTERVAL_MS: u16 = 40;

/// 4-byte LVGL v8 image header: `(4 | (160 << 10) | (80 << 21))` little-endian = `0x0A028004`.
pub const LVGL_HEADER: [u8; 4] = [0x04, 0x80, 0x02, 0x0A];

pub const SCREEN_CATALOG_URL: &str = "https://space_station.flydigi.com/api/screen_pic/list";

/// Known Apex 6 / 6 Pro SKU device IDs that ship official stock LCD animations on Space Station 5.
pub const STOCK_SCREEN_DEVICE_IDS: &[u8] = &[149, 150, 152, 153, 154, 155, 156, 157];

/// Official Space Station 5 stock LCD animation `.bin` URL for an Apex 6 `device_id`.
pub fn stock_screen_asset_url(device_id: u8) -> Option<&'static str> {
    match device_id {
        149 | 150 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_149-CKZaevgU.bin",
        ),
        152 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_152-DseUPZv5.bin",
        ),
        153 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_153-jnkQHoFE.bin",
        ),
        154 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_154-BVsaLdGx.bin",
        ),
        155 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_155-zRic__4l.bin",
        ),
        156 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_156-BKVX7q--.bin",
        ),
        157 => Some(
            "https://space_station.flydigi.com/assets/default_screen_image_157-CBcUEOIh.bin",
        ),
        _ => None,
    }
}

/// Validate and split an official Space Station 5 `default_screen_image_<id>.bin` blob into
/// individual `25,604`-byte LVGL v8 RGB565 frames.
pub fn decode_stock_screen_bin(raw: &[u8]) -> Result<Vec<Vec<u8>>> {
    if raw.is_empty() || !raw.len().is_multiple_of(SCREEN_FRAME_BYTES) {
        return Err(FlydigiError::InvalidImage(format!(
            "stock screen .bin length {} is not a non-zero multiple of {SCREEN_FRAME_BYTES}",
            raw.len()
        )));
    }
    let frame_count = raw.len() / SCREEN_FRAME_BYTES;
    if frame_count > SCREEN_MAX_FRAMES {
        return Err(FlydigiError::InvalidImage(format!(
            "stock screen .bin has {frame_count} frames (max {SCREEN_MAX_FRAMES})"
        )));
    }
    let mut frames = Vec::with_capacity(frame_count);
    for (idx, chunk) in raw.as_chunks::<SCREEN_FRAME_BYTES>().0.iter().enumerate() {
        if chunk[..4] != LVGL_HEADER {
            return Err(FlydigiError::InvalidImage(format!(
                "stock screen .bin frame {idx} has invalid LVGL header {:02x?} (expected {:02x?})",
                &chunk[..4],
                LVGL_HEADER
            )));
        }
        frames.push(chunk.to_vec());
    }
    Ok(frames)
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ScreenCrop {
    pub zoom: f32,
    pub pan_x: f32,
    pub pan_y: f32,
}

impl Default for ScreenCrop {
    fn default() -> Self {
        Self {
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncodedScreenAnimation {
    pub frames: Vec<Vec<u8>>,
    pub default_interval_ms: u16,
    pub total_source_frames: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenCatalogItem {
    #[serde(default)]
    pub id: serde_json::Value,
    #[serde(default, alias = "title")]
    pub name: String,
    #[serde(default, alias = "type")]
    pub media_type: String,
    #[serde(
        default,
        alias = "imagePath",
        alias = "pic_url",
        alias = "img_url",
        alias = "cover"
    )]
    pub preview_url: String,
    #[serde(default, alias = "bin_url", alias = "file_url", alias = "download_url")]
    pub url: String,
    #[serde(default)]
    pub device_code: String,
    #[serde(default)]
    pub frame_count: u32,
    #[serde(default, alias = "freq")]
    pub frame_rate: u32,
}

/// Encode a `160×80` RGBA8888 image (`51,200` bytes) into a `25,604`-byte LVGL big-endian RGB565 frame.
pub fn encode_rgba_to_lvgl_rgb565(rgba: &[u8]) -> Result<Vec<u8>> {
    let expected = SCREEN_PIXEL_COUNT * 4;
    if rgba.len() != expected {
        return Err(FlydigiError::InvalidImage(format!(
            "RGBA buffer length {} != expected {expected} (160×80×4)",
            rgba.len()
        )));
    }

    let mut out = Vec::with_capacity(SCREEN_FRAME_BYTES);
    out.extend_from_slice(&LVGL_HEADER);

    for px in rgba.as_chunks::<4>().0 {
        let r = (((px[0] as f32 / 8.0).round() as u32) * 8).min(248);
        let g = (((px[1] as f32 / 4.0).round() as u32) * 4).min(252);
        let b = (((px[2] as f32 / 8.0).round() as u32) * 8).min(248);
        let c = ((r << 8) | (g << 3) | (b >> 3)) as u16;
        out.push((c >> 8) as u8);
        out.push((c & 0xFF) as u8);
    }

    debug_assert_eq!(out.len(), SCREEN_FRAME_BYTES);
    Ok(out)
}

/// Decode a `25,604`-byte LVGL big-endian RGB565 frame back to `160×80` RGBA8888 (`51,200` bytes).
pub fn decode_lvgl_rgb565_to_rgba(frame: &[u8]) -> Result<Vec<u8>> {
    if frame.len() != SCREEN_FRAME_BYTES {
        return Err(FlydigiError::InvalidImage(format!(
            "LVGL frame length {} != expected {SCREEN_FRAME_BYTES}",
            frame.len()
        )));
    }
    if frame[..4] != LVGL_HEADER {
        return Err(FlydigiError::InvalidImage(format!(
            "invalid LVGL header {:02x?} (expected {:02x?})",
            &frame[..4],
            LVGL_HEADER
        )));
    }

    let mut rgba = Vec::with_capacity(SCREEN_PIXEL_COUNT * 4);
    for px in frame[4..].as_chunks::<2>().0 {
        let c = u16::from_be_bytes([px[0], px[1]]);
        let r = (((c >> 11) & 0x1F) as u8) << 3;
        let g = (((c >> 5) & 0x3F) as u8) << 2;
        let b = ((c & 0x1F) as u8) << 3;
        rgba.extend_from_slice(&[r, g, b, 255]);
    }
    Ok(rgba)
}

/// Render a `25,604`-byte LVGL RGB565 frame into an in-memory PNG for UI previews.
pub fn encode_lvgl_frame_to_png(frame: &[u8]) -> Result<Vec<u8>> {
    let rgba = decode_lvgl_rgb565_to_rgba(frame)?;
    let mut png_bytes = Vec::new();
    let encoder = PngEncoder::new(&mut png_bytes);
    encoder
        .write_image(&rgba, SCREEN_WIDTH, SCREEN_HEIGHT, ColorType::Rgba8.into())
        .map_err(|e| FlydigiError::InvalidImage(format!("PNG encode error: {e}")))?;
    Ok(png_bytes)
}

/// Decode PNG, JPEG, or animated GIF bytes, apply zoom/pan crop, resize to `160×80` (Lanczos3),
/// slice `[start_frame..end_frame]` up to `150` frames, and encode each frame to LVGL RGB565.
pub fn encode_media_to_screen_frames(
    bytes: &[u8],
    crop: ScreenCrop,
    start_frame: usize,
    end_frame: Option<usize>,
) -> Result<EncodedScreenAnimation> {
    let (raw_frames, default_interval_ms) = decode_source_frames(bytes)?;
    let total_source_frames = raw_frames.len();
    if total_source_frames == 0 {
        return Err(FlydigiError::InvalidImage(
            "source media contained zero frames".into(),
        ));
    }

    let start = start_frame.min(total_source_frames - 1);
    let end = end_frame
        .map(|e| e.min(total_source_frames))
        .unwrap_or(total_source_frames);
    let end = end.max(start + 1).min(total_source_frames);

    let slice = &raw_frames[start..end];
    let frame_limit = slice.len().min(SCREEN_MAX_FRAMES);

    let mut encoded = Vec::with_capacity(frame_limit);
    for img in &slice[..frame_limit] {
        let cropped = crop_for_screen(img, crop);
        let resized = resize(&cropped, SCREEN_WIDTH, SCREEN_HEIGHT, FilterType::Lanczos3);
        encoded.push(encode_rgba_to_lvgl_rgb565(resized.as_raw())?);
    }

    Ok(EncodedScreenAnimation {
        frames: encoded,
        default_interval_ms: default_interval_ms.clamp(1, 2500),
        total_source_frames,
    })
}

fn decode_source_frames(bytes: &[u8]) -> Result<(Vec<RgbaImage>, u16)> {
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        let decoder = GifDecoder::new(Cursor::new(bytes))
            .map_err(|e| FlydigiError::InvalidImage(format!("GIF decode error: {e}")))?;
        let raw_frames = decoder
            .into_frames()
            .collect_frames()
            .map_err(|e| FlydigiError::InvalidImage(format!("GIF frame decode error: {e}")))?;
        if raw_frames.is_empty() {
            return Err(FlydigiError::InvalidImage("GIF has no frames".into()));
        }
        let mut total_ms: u64 = 0;
        let mut images = Vec::with_capacity(raw_frames.len());
        for frame in raw_frames {
            let (num, den) = frame.delay().numer_denom_ms();
            let ms = if den == 0 || num == 0 { 60 } else { num / den };
            total_ms += u64::from(ms);
            images.push(frame.into_buffer());
        }
        let avg_ms = (total_ms / images.len() as u64).clamp(1, 2500) as u16;
        Ok((images, avg_ms))
    } else {
        let img = image::load_from_memory(bytes)
            .map_err(|e| FlydigiError::InvalidImage(format!("image decode error: {e}")))?
            .to_rgba8();
        Ok((vec![img], 60))
    }
}

fn crop_for_screen(img: &RgbaImage, crop: ScreenCrop) -> RgbaImage {
    let src_w = img.width().max(1) as f32;
    let src_h = img.height().max(1) as f32;
    let target_aspect = SCREEN_WIDTH as f32 / SCREEN_HEIGHT as f32; // 2.0
    let src_aspect = src_w / src_h;

    let (base_w, base_h) = if src_aspect >= target_aspect {
        (src_h * target_aspect, src_h)
    } else {
        (src_w, src_w / target_aspect)
    };

    let zoom = crop.zoom.clamp(1.0, 3.0);
    let pan_x = crop.pan_x.clamp(-1.0, 1.0);
    let pan_y = crop.pan_y.clamp(-1.0, 1.0);

    let crop_w = (base_w / zoom).max(1.0).min(src_w);
    let crop_h = (base_h / zoom).max(1.0).min(src_h);

    let max_x = (src_w - crop_w).max(0.0);
    let max_y = (src_h - crop_h).max(0.0);
    let x = ((max_x * 0.5) + pan_x * (max_x * 0.5))
        .clamp(0.0, max_x)
        .round() as u32;
    let y = ((max_y * 0.5) + pan_y * (max_y * 0.5))
        .clamp(0.0, max_y)
        .round() as u32;

    let w = (crop_w.round() as u32)
        .max(1)
        .min(img.width().saturating_sub(x).max(1));
    let h = (crop_h.round() as u32)
        .max(1)
        .min(img.height().saturating_sub(y).max(1));

    crop_imm(img, x, y, w, h).to_image()
}

#[derive(Debug, Deserialize)]
struct CatalogApiResponse {
    #[serde(default)]
    code: i32,
    #[serde(default, alias = "msg")]
    message: String,
    #[serde(default)]
    data: Option<serde_json::Value>,
}

/// Fetch official Apex 6 screen animations/images from Flydigi Space Station cloud catalog.
pub async fn fetch_official_screen_catalog(
    device_code: Option<&str>,
) -> Result<Vec<ScreenCatalogItem>> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()?;

    let mut items = fetch_catalog_once(&client, device_code).await?;
    if items.is_empty() && device_code.is_some() {
        items = fetch_catalog_once(&client, None).await?;
    }
    for item in &mut items {
        if item.url.is_empty() && !item.preview_url.is_empty() {
            item.url = item.preview_url.clone();
        } else if item.preview_url.is_empty() && !item.url.is_empty() {
            item.preview_url = item.url.clone();
        }
    }
    Ok(items)
}

async fn fetch_catalog_once(
    client: &reqwest::Client,
    device_code: Option<&str>,
) -> Result<Vec<ScreenCatalogItem>> {
    let mut query: Vec<(&str, &str)> = vec![("version", "0")];
    if let Some(code) = device_code
        && !code.is_empty()
    {
        query.push(("device_code", code));
    }

    let resp: CatalogApiResponse = client
        .get(SCREEN_CATALOG_URL)
        .query(&query)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    if resp.code != 0 {
        return Err(FlydigiError::Protocol(format!(
            "screen catalog returned code {}: {}",
            resp.code, resp.message
        )));
    }

    let Some(data) = resp.data else {
        return Ok(Vec::new());
    };

    if data.is_array() {
        return Ok(serde_json::from_value(data)?);
    }
    if let Some(list) = data.get("list").filter(|v| v.is_array()) {
        return Ok(serde_json::from_value(list.clone())?);
    }
    Ok(Vec::new())
}
