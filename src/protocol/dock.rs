//! Flydigi CD2 Charging Dock (`37d7:6001`) HID protocol, 162-LED triangular matrix
//! preset/media engine, and chunked LED animation uploader.

use crate::error::{FlydigiError, Result};
use crate::hid::{DeviceSession, HidDeviceInfo, HidTransport};
use crate::protocol::{CD2_DOCK_PID, FLYDIGI_VID, USAGE_PAGE_PRIVATE};
use image::codecs::gif::GifDecoder;
use image::{AnimationDecoder, RgbaImage};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::time::{Duration, Instant};

pub const DOCK_CMD_REPORT_LEN: usize = 32;
pub const DOCK_UPLOAD_REPORT_LEN: usize = 64;
pub const DOCK_UPLOAD_CHUNK_SIZE: usize = 50;
pub const DOCK_PRESET_ANIMATED_FRAMES: usize = 50;
pub const DOCK_MAX_CUSTOM_FRAMES: usize = 100;

/// Number of LEDs in each of the 16 rows of the CD2 triangular LED matrix (sum = 162).
pub const DOCK_LED_ROWS: [usize; 16] = [
    14, 15, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
];
pub const DOCK_LED_COUNT: usize = 162;

pub const SPEED_TO_PERIOD_GRADIENT: [u8; 11] = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1];
pub const SPEED_TO_PERIOD_OTHER: [u8; 11] = [5, 5, 4, 4, 3, 3, 2, 2, 1, 1, 1];

pub const CMD_GET_DETAIL: u8 = 0x01;
pub const CMD_GET_UID: u8 = 0x04;
pub const CMD_SET_SLEEP_WHEN_CHARGING: u8 = 0x11;
pub const CMD_SET_LED_SYNC: u8 = 0x12;
pub const CMD_SET_CLOSE_WITH_SYSTEM: u8 = 0x13;
pub const CMD_READ_LED_CONFIG: u8 = 0x14;
pub const CMD_SET_SHOW_ANIMATION: u8 = 0x19;
pub const CMD_LED_UPLOAD_START: u8 = 0x61;
pub const CMD_LED_UPLOAD_DATA: u8 = 0x62;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum DockLedMode {
    Off = 0,
    Solid = 1,
    Default = 2,
    Custom = 3,
    DiagonalFlow = 4,
    Breath = 5,
    Gradient = 6,
    WaveGradient = 7,
    Rainbow = 8,
    Pulse = 9,
}

impl DockLedMode {
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::Off),
            1 => Some(Self::Solid),
            2 => Some(Self::Default),
            3 => Some(Self::Custom),
            4 => Some(Self::DiagonalFlow),
            5 => Some(Self::Breath),
            6 => Some(Self::Gradient),
            7 => Some(Self::WaveGradient),
            8 => Some(Self::Rainbow),
            9 => Some(Self::Pulse),
            _ => None,
        }
    }

    pub fn is_animated(self) -> bool {
        !matches!(self, Self::Off | Self::Solid | Self::Gradient)
    }

    /// Map UI speed (`0..=10`) to hardware period byte.
    pub fn speed_to_period(self, speed: u8) -> u8 {
        let idx = usize::from(speed.min(10));
        match self {
            Self::Gradient => SPEED_TO_PERIOD_GRADIENT[idx],
            _ => SPEED_TO_PERIOD_OTHER[idx],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum DockLedDirection {
    None = 0,
    ToRight = 1,
    ToLeft = 2,
    ToDown = 3,
    ToUp = 4,
    ToRightDown = 5,
    ToRightUp = 6,
    ToLeftDown = 7,
    ToLeftUp = 8,
}

impl DockLedDirection {
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::None),
            1 => Some(Self::ToRight),
            2 => Some(Self::ToLeft),
            3 => Some(Self::ToDown),
            4 => Some(Self::ToUp),
            5 => Some(Self::ToRightDown),
            6 => Some(Self::ToRightUp),
            7 => Some(Self::ToLeftDown),
            8 => Some(Self::ToLeftUp),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DockOption {
    /// `0x11` — Smart Start/Stop (mutually exclusive with `ShowAnimationWhenCharging`).
    SleepWhenCharging,
    /// `0x12` — Lighting Sync with controller.
    LedSync,
    /// `0x13` — Lights Off with System.
    CloseWithSystem,
    /// `0x19` — Battery Animation while charging (mutually exclusive with `SleepWhenCharging`).
    ShowAnimationWhenCharging,
}

impl DockOption {
    pub fn cmd_id(self) -> u8 {
        match self {
            Self::SleepWhenCharging => CMD_SET_SLEEP_WHEN_CHARGING,
            Self::LedSync => CMD_SET_LED_SYNC,
            Self::CloseWithSystem => CMD_SET_CLOSE_WITH_SYSTEM,
            Self::ShowAnimationWhenCharging => CMD_SET_SHOW_ANIMATION,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DockDetail {
    pub device_type: u8,
    pub variant_name: String,
    pub sleep_when_charging: bool,
    pub led_sync: bool,
    pub close_with_system: bool,
    pub show_animation_when_charging: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DockLedConfig {
    pub mode: DockLedMode,
    pub brightness: u8,
    pub period: u8,
    pub direction: DockLedDirection,
    pub colors: Vec<[u8; 3]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct MediaCrop {
    pub zoom: f32,
    pub pan_x: f32,
    pub pan_y: f32,
}

impl Default for MediaCrop {
    fn default() -> Self {
        Self {
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockCustomMedia {
    pub frames: Vec<Vec<[u8; 3]>>,
    pub frame_interval_ms: u16,
    pub total_source_frames: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DockFrame {
    pub cmd_id: u8,
    pub payload: Vec<u8>,
}

pub fn dock_variant_name(device_type: u8) -> &'static str {
    match device_type {
        0 => "CD2 Pro",
        1 => "CD2 EVA",
        2 => "CD2 Castorice",
        3 => "CD2 Skirk",
        4 => "CD2 Elysia",
        5 => "K6 Phantom Blade Zero",
        6 => "K6 Phainon",
        7 => "K6 Zenless Zone Zero",
        8 => "K6 Endfield Arcane",
        9 => "K6 Endfield Camille",
        10 => "K6 EVA Ayanami Rei",
        _ => "CD2 Unknown",
    }
}

/// All known CD2 Charging Dock `device_type` IDs with official Space Station 5 default `.dat` assets.
pub const STOCK_DOCK_DEVICE_TYPES: &[u8] = &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/// Official Space Station 5 stock CD2 Dock lighting `.dat` URL for a dock `device_type`.
pub fn stock_dock_asset_url(device_type: u8) -> Option<&'static str> {
    match device_type {
        0 => Some("https://space_station.flydigi.com/assets/default_mapping_0-CcFPX9jr.dat"),
        1 => Some("https://space_station.flydigi.com/assets/default_mapping_1-1GlAotYk.dat"),
        2 => Some("https://space_station.flydigi.com/assets/default_mapping_2-B6VYlbXD.dat"),
        3 => Some("https://space_station.flydigi.com/assets/default_mapping_3-CLifgyJE.dat"),
        4 => Some("https://space_station.flydigi.com/assets/default_mapping_4-CuYkDoXW.dat"),
        5 => Some("https://space_station.flydigi.com/assets/default_mapping_5-YN6xld8W.dat"),
        6 => Some("https://space_station.flydigi.com/assets/default_mapping_6-dfNjHRXl.dat"),
        7 => Some("https://space_station.flydigi.com/assets/default_mapping_7-Bs1mflWP.dat"),
        8 => Some("https://space_station.flydigi.com/assets/default_mapping_8-D-anfOfg.dat"),
        9 => Some("https://space_station.flydigi.com/assets/default_mapping_9-B22VF4tJ.dat"),
        10 => Some("https://space_station.flydigi.com/assets/default_mapping_10-DcrI0LYi.dat"),
        _ => None,
    }
}

/// Decoded `ChargerMappingConfigBean.currentLedConfig` from an official CD2 `default_mapping_<N>.dat`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecodedDockStockMapping {
    pub cfg_id: u32,
    pub title: String,
    pub mode: DockLedMode,
    pub period: u8,
    pub brightness: u8,
    pub direction: DockLedDirection,
    pub use_color_count: u8,
    pub palette: Vec<[u8; 3]>,
    pub frames: Vec<Vec<[u8; 3]>>,
}

impl DecodedDockStockMapping {
    /// Playback interval in milliseconds matching Space Station 5's preview loop
    /// (`20 * max(1, period)` for non-custom modes, `10 * max(1, period)` for custom mode).
    pub fn frame_interval_ms(&self) -> u16 {
        let p = u16::from(self.period.max(1));
        if self.mode == DockLedMode::Custom {
            p * 10
        } else {
            p * 20
        }
    }

    /// Serialize into the exact `0x61`/`0x62` wire blob format produced by Space Station 5 (`D0(e)`).
    pub fn to_upload_blob(&self) -> Result<Vec<u8>> {
        if self.frames.is_empty() || self.frames.len() > usize::from(u8::MAX) {
            return Err(FlydigiError::Protocol(format!(
                "invalid stock dock LED frame count {} (expected 1..=255)",
                self.frames.len()
            )));
        }
        for (idx, frame) in self.frames.iter().enumerate() {
            if frame.len() != DOCK_LED_COUNT {
                return Err(FlydigiError::Protocol(format!(
                    "stock dock LED frame {idx} has {} LEDs (expected {DOCK_LED_COUNT})",
                    frame.len()
                )));
            }
        }
        let total = 6 + self.palette.len() * 3 + self.frames.len() * DOCK_LED_COUNT * 3;
        let mut out = Vec::with_capacity(total);
        out.push(self.frames.len() as u8);
        out.push(self.period);
        out.push(self.brightness);
        out.push(self.mode as u8);
        out.push(self.direction as u8);
        out.push(self.use_color_count);
        for &[r, g, b] in &self.palette {
            out.extend_from_slice(&[r, g, b]);
        }
        for frame in &self.frames {
            for &[r, g, b] in frame {
                out.extend_from_slice(&[r, g, b]);
            }
        }
        Ok(out)
    }
}

fn pb_read_varint(buf: &[u8], pos: &mut usize) -> Result<u64> {
    let mut val = 0u64;
    let mut shift = 0u32;
    loop {
        let b = *buf.get(*pos).ok_or_else(|| {
            FlydigiError::Protocol("unexpected EOF while decoding protobuf varint".into())
        })?;
        *pos += 1;
        val |= u64::from(b & 0x7F)
            .checked_shl(shift)
            .ok_or_else(|| FlydigiError::Protocol("protobuf varint overflow".into()))?;
        if (b & 0x80) == 0 {
            return Ok(val);
        }
        shift += 7;
        if shift >= 64 {
            return Err(FlydigiError::Protocol(
                "protobuf varint exceeds 64 bits".into(),
            ));
        }
    }
}

fn pb_read_bytes<'a>(buf: &'a [u8], pos: &mut usize) -> Result<&'a [u8]> {
    let len = usize::try_from(pb_read_varint(buf, pos)?)
        .map_err(|_| FlydigiError::Protocol("protobuf length overflow".into()))?;
    let end = pos
        .checked_add(len)
        .ok_or_else(|| FlydigiError::Protocol("protobuf slice end overflow".into()))?;
    let slice = buf.get(*pos..end).ok_or_else(|| {
        FlydigiError::Protocol(format!(
            "protobuf length-delimited field truncated ({end} > {})",
            buf.len()
        ))
    })?;
    *pos = end;
    Ok(slice)
}

fn pb_skip_field(buf: &[u8], pos: &mut usize, wire_type: u64) -> Result<()> {
    match wire_type {
        0 => {
            let _ = pb_read_varint(buf, pos)?;
            Ok(())
        }
        1 => {
            let end = pos
                .checked_add(8)
                .filter(|&e| e <= buf.len())
                .ok_or_else(|| FlydigiError::Protocol("truncated protobuf fixed64".into()))?;
            *pos = end;
            Ok(())
        }
        2 => {
            let _ = pb_read_bytes(buf, pos)?;
            Ok(())
        }
        5 => {
            let end = pos
                .checked_add(4)
                .filter(|&e| e <= buf.len())
                .ok_or_else(|| FlydigiError::Protocol("truncated protobuf fixed32".into()))?;
            *pos = end;
            Ok(())
        }
        other => Err(FlydigiError::Protocol(format!(
            "unsupported protobuf wire type {other}"
        ))),
    }
}

fn pb_decode_color(buf: &[u8]) -> Result<[u8; 3]> {
    let mut pos = 0;
    let mut rgb = [0u8; 3];
    while pos < buf.len() {
        let tag = pb_read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            (1, 0) => rgb[0] = pb_read_varint(buf, &mut pos)?.min(255) as u8,
            (2, 0) => rgb[1] = pb_read_varint(buf, &mut pos)?.min(255) as u8,
            (3, 0) => rgb[2] = pb_read_varint(buf, &mut pos)?.min(255) as u8,
            _ => pb_skip_field(buf, &mut pos, wire)?,
        }
    }
    Ok(rgb)
}

fn pb_decode_framed_led_color(buf: &[u8]) -> Result<Vec<[u8; 3]>> {
    let mut pos = 0;
    let mut colors = Vec::with_capacity(DOCK_LED_COUNT);
    while pos < buf.len() {
        let tag = pb_read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            (2, 2) => {
                let raw = pb_read_bytes(buf, &mut pos)?;
                colors.push(pb_decode_color(raw)?);
            }
            _ => pb_skip_field(buf, &mut pos, wire)?,
        }
    }
    if colors.len() != DOCK_LED_COUNT {
        return Err(FlydigiError::InvalidImage(format!(
            "stock dock protobuf frame had {} LEDs (expected {DOCK_LED_COUNT})",
            colors.len()
        )));
    }
    Ok(colors)
}

/// Decode an official Flydigi CD2 `default_mapping_<N>.dat` (`ChargerMappingConfigBean` protobuf).
pub fn decode_dock_mapping_dat(raw: &[u8]) -> Result<DecodedDockStockMapping> {
    if raw.is_empty() {
        return Err(FlydigiError::InvalidImage(
            "stock dock .dat file is empty".into(),
        ));
    }
    let mut pos = 0;
    let mut cfg_id = 0u32;
    let mut title = String::new();
    let mut current_raw: Option<&[u8]> = None;

    while pos < raw.len() {
        let tag = pb_read_varint(raw, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            (1, 0) => cfg_id = pb_read_varint(raw, &mut pos)? as u32,
            (2, 2) => {
                let s = pb_read_bytes(raw, &mut pos)?;
                title = String::from_utf8_lossy(s).into_owned();
            }
            (7, 2) => current_raw = Some(pb_read_bytes(raw, &mut pos)?),
            _ => pb_skip_field(raw, &mut pos, wire)?,
        }
    }

    let led_buf = current_raw.ok_or_else(|| {
        FlydigiError::InvalidImage(
            "stock dock .dat missing currentLedConfig (field 7)".into(),
        )
    })?;

    let mut lpos = 0;
    let mut mode_raw = 0u8;
    let mut period = 1u8;
    let mut brightness = 100u8;
    let mut palette = Vec::new();
    let mut use_color_count = 0u8;
    let mut dir_raw = 0u8;
    let mut frames = Vec::new();

    while lpos < led_buf.len() {
        let tag = pb_read_varint(led_buf, &mut lpos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            (1, 0) => mode_raw = pb_read_varint(led_buf, &mut lpos)?.min(255) as u8,
            (2, 0) => period = pb_read_varint(led_buf, &mut lpos)?.min(255) as u8,
            (3, 0) => brightness = pb_read_varint(led_buf, &mut lpos)?.min(255) as u8,
            (4, 2) => {
                let c = pb_read_bytes(led_buf, &mut lpos)?;
                palette.push(pb_decode_color(c)?);
            }
            (5, 0) => use_color_count = pb_read_varint(led_buf, &mut lpos)?.min(255) as u8,
            (6, 0) => dir_raw = pb_read_varint(led_buf, &mut lpos)?.min(255) as u8,
            (7, 2) => {
                let f = pb_read_bytes(led_buf, &mut lpos)?;
                frames.push(pb_decode_framed_led_color(f)?);
            }
            _ => pb_skip_field(led_buf, &mut lpos, wire)?,
        }
    }

    let mode = DockLedMode::from_u8(mode_raw).ok_or_else(|| {
        FlydigiError::InvalidImage(format!("unknown stock dock LED mode {mode_raw}"))
    })?;
    let direction = DockLedDirection::from_u8(dir_raw).ok_or_else(|| {
        FlydigiError::InvalidImage(format!("unknown stock dock LED direction {dir_raw}"))
    })?;
    if frames.is_empty() || frames.len() > usize::from(u8::MAX) {
        return Err(FlydigiError::InvalidImage(format!(
            "stock dock .dat has invalid frame count {} (expected 1..=255)",
            frames.len()
        )));
    }

    Ok(DecodedDockStockMapping {
        cfg_id,
        title,
        mode,
        period,
        brightness,
        direction,
        use_color_count,
        palette,
        frames,
    })
}

#[inline]
fn sum8(bytes: &[u8]) -> u8 {
    bytes.iter().fold(0u8, |acc, &b| acc.wrapping_add(b))
}

/// Build a CD2 dock output report body (without leading Linux `hidraw` report ID byte).
///
/// Output length is 64 bytes for `0x62` (upload data) and 32 bytes for all other commands.
pub fn build_dock_body(cmd_id: u8, payload: &[u8]) -> Result<Vec<u8>> {
    let report_len = if cmd_id == CMD_LED_UPLOAD_DATA {
        DOCK_UPLOAD_REPORT_LEN
    } else {
        DOCK_CMD_REPORT_LEN
    };
    let max_payload = report_len - 5; // [5A, A5, cmd, len, payload..., cs]
    if payload.len() > max_payload {
        return Err(FlydigiError::Protocol(format!(
            "dock cmd 0x{cmd_id:02X} payload too large ({} > {max_payload})",
            payload.len()
        )));
    }
    let mut body = vec![0u8; report_len];
    body[0] = 0x5A;
    body[1] = 0xA5;
    body[2] = cmd_id;
    body[3] = (payload.len() + 2) as u8;
    body[4..4 + payload.len()].copy_from_slice(payload);
    let cs_pos = 4 + payload.len();
    body[cs_pos] = sum8(&body[2..cs_pos]);
    Ok(body)
}

/// Prefix a dock report body with the leading HID report ID byte (`0x00` for unnumbered
/// reports on Linux `hidraw`), producing a 33-byte or 65-byte write buffer.
pub fn wrap_dock_report(body: &[u8], report_id: u8) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 1);
    out.push(report_id);
    out.extend_from_slice(body);
    out
}

/// Parse and checksum-validate a CD2 dock HID input report.
///
/// Locates `[0x5A, 0xA5]` at index 0 or 1, validates `sum8` at `len_field + 2`
/// (with fallback to `len_field + 3`), and returns `(cmd_id, payload)`.
pub fn parse_dock_reply(raw: &[u8]) -> Option<DockFrame> {
    let start = if raw.len() >= 5 && raw[0] == 0x5A && raw[1] == 0xA5 {
        0
    } else if raw.len() >= 6 && raw[1] == 0x5A && raw[2] == 0xA5 {
        1
    } else {
        return None;
    };

    let frame = &raw[start..];
    let cmd_id = frame[2];
    let len_field = usize::from(frame[3]);

    for offset in [2usize, 3usize] {
        let cs_pos = len_field.saturating_add(offset);
        if cs_pos >= 4 && cs_pos < frame.len() && sum8(&frame[2..cs_pos]) == frame[cs_pos] {
            return Some(DockFrame {
                cmd_id,
                payload: frame[4..cs_pos].to_vec(),
            });
        }
    }
    None
}

pub fn parse_dock_detail_payload(payload: &[u8]) -> Result<DockDetail> {
    if payload.len() < 18 {
        return Err(FlydigiError::Protocol(format!(
            "dock 0x01 detail payload too short ({} < 18)",
            payload.len()
        )));
    }
    let device_type = payload[2];
    Ok(DockDetail {
        device_type,
        variant_name: dock_variant_name(device_type).to_string(),
        sleep_when_charging: payload[14] == 1,
        led_sync: payload[15] == 1,
        close_with_system: payload[16] == 1,
        show_animation_when_charging: payload[17] == 1,
    })
}

pub fn parse_dock_uid_payload(payload: &[u8]) -> Result<String> {
    if payload.len() < 15 {
        return Err(FlydigiError::Protocol(format!(
            "dock 0x04 UID payload too short ({} < 15)",
            payload.len()
        )));
    }
    Ok(hex::encode(&payload[2..15]))
}

pub fn parse_dock_led_config_payload(payload: &[u8]) -> Result<DockLedConfig> {
    if payload.len() < 6 {
        return Err(FlydigiError::Protocol(format!(
            "dock 0x14 LED config payload too short ({} < 6)",
            payload.len()
        )));
    }
    // Stored LED header matches upload blob layout:
    // [frame_count, period, brightness, mode, direction, color_count, palette RGB...]
    let period = payload[1];
    let brightness = payload[2];
    let mode = DockLedMode::from_u8(payload[3]).ok_or_else(|| {
        FlydigiError::Protocol(format!("unknown dock LED mode byte 0x{:02X}", payload[3]))
    })?;
    let direction = DockLedDirection::from_u8(payload[4]).ok_or_else(|| {
        FlydigiError::Protocol(format!(
            "unknown dock LED direction byte 0x{:02X}",
            payload[4]
        ))
    })?;
    let declared_colors = usize::from(payload[5]);
    let available_colors = (payload.len() - 6) / 3;
    let color_count = declared_colors.min(available_colors);
    let mut colors = Vec::with_capacity(color_count);
    for i in 0..color_count {
        let base = 6 + i * 3;
        colors.push([payload[base], payload[base + 1], payload[base + 2]]);
    }
    Ok(DockLedConfig {
        mode,
        brightness,
        period,
        direction,
        colors,
    })
}

/// Normalized `(x, y)` coordinates in `[0.0, 1.0]` for all 162 LEDs of the CD2 triangular matrix.
pub fn dock_led_coords() -> Vec<(f32, f32)> {
    let mut coords = Vec::with_capacity(DOCK_LED_COUNT);
    let max_cols = 16.0f32;
    let last_row = (DOCK_LED_ROWS.len() - 1) as f32;
    for (row_idx, &cols) in DOCK_LED_ROWS.iter().enumerate() {
        let y = row_idx as f32 / last_row;
        let x_offset = (max_cols - cols as f32) * 0.5;
        for col_idx in 0..cols {
            let x = ((col_idx as f32 + x_offset) / (max_cols - 1.0)).clamp(0.0, 1.0);
            coords.push((x, y));
        }
    }
    debug_assert_eq!(coords.len(), DOCK_LED_COUNT);
    coords
}

fn direction_projection(x: f32, y: f32, direction: DockLedDirection) -> f32 {
    match direction {
        DockLedDirection::None | DockLedDirection::ToRight => x,
        DockLedDirection::ToLeft => 1.0 - x,
        DockLedDirection::ToDown => y,
        DockLedDirection::ToUp => 1.0 - y,
        DockLedDirection::ToRightDown => (x + y) * 0.5,
        DockLedDirection::ToRightUp => (x + (1.0 - y)) * 0.5,
        DockLedDirection::ToLeftDown => ((1.0 - x) + y) * 0.5,
        DockLedDirection::ToLeftUp => ((1.0 - x) + (1.0 - y)) * 0.5,
    }
}

fn scale_rgb(rgb: [u8; 3], scale: f32) -> [u8; 3] {
    let s = scale.clamp(0.0, 1.0);
    [
        (rgb[0] as f32 * s).round().clamp(0.0, 255.0) as u8,
        (rgb[1] as f32 * s).round().clamp(0.0, 255.0) as u8,
        (rgb[2] as f32 * s).round().clamp(0.0, 255.0) as u8,
    ]
}

fn lerp_palette(palette: &[[u8; 3]], t: f32, cyclic: bool) -> [u8; 3] {
    if palette.is_empty() {
        return [0, 0, 0];
    }
    if palette.len() == 1 {
        return palette[0];
    }
    let wrapped = if cyclic {
        t.rem_euclid(1.0)
    } else {
        t.clamp(0.0, 1.0)
    };
    let segs = if cyclic {
        palette.len()
    } else {
        palette.len() - 1
    };
    let scaled = wrapped * segs as f32;
    let idx = (scaled.floor() as usize).min(segs - 1);
    let frac = scaled - idx as f32;
    let a = palette[idx];
    let b = palette[(idx + 1) % palette.len()];
    [
        (a[0] as f32 + (b[0] as f32 - a[0] as f32) * frac).round() as u8,
        (a[1] as f32 + (b[1] as f32 - a[1] as f32) * frac).round() as u8,
        (a[2] as f32 + (b[2] as f32 - a[2] as f32) * frac).round() as u8,
    ]
}

fn hsv_to_rgb(h: f32, s: f32, v: f32) -> [u8; 3] {
    let h6 = h.rem_euclid(1.0) * 6.0;
    let sector = h6.floor() as i32;
    let f = h6 - sector as f32;
    let p = v * (1.0 - s);
    let q = v * (1.0 - f * s);
    let t = v * (1.0 - (1.0 - f) * s);
    let (r, g, b) = match sector.rem_euclid(6) {
        0 => (v, t, p),
        1 => (q, v, p),
        2 => (p, v, t),
        3 => (p, q, v),
        4 => (t, p, v),
        _ => (v, p, q),
    };
    [
        (r * 255.0).round().clamp(0.0, 255.0) as u8,
        (g * 255.0).round().clamp(0.0, 255.0) as u8,
        (b * 255.0).round().clamp(0.0, 255.0) as u8,
    ]
}

/// Generate 162-LED RGB frames for any dock lighting preset.
///
/// Produces 1 frame for static modes (`Off`, `Solid`, `Gradient`) and 50 frames for animated
/// modes so both live UI previews and `0x61`/`0x62` hardware uploads share identical frames.
pub fn generate_preset_frames(
    mode: DockLedMode,
    direction: DockLedDirection,
    colors: &[[u8; 3]],
    brightness: u8,
    speed: u8,
) -> Vec<Vec<[u8; 3]>> {
    let _period = mode.speed_to_period(speed);
    let b_scale = if brightness <= 100 {
        brightness as f32 / 100.0
    } else {
        brightness as f32 / 255.0
    };

    if mode == DockLedMode::Off {
        return vec![vec![[0, 0, 0]; DOCK_LED_COUNT]];
    }

    let default_single = [[0u8, 180, 255]];
    let default_multi = [[0u8, 200, 255], [140, 80, 255], [255, 60, 160]];
    let palette: &[[u8; 3]] = if !colors.is_empty() {
        colors
    } else if matches!(
        mode,
        DockLedMode::Solid | DockLedMode::Breath | DockLedMode::Pulse
    ) {
        &default_single
    } else {
        &default_multi
    };

    let coords = dock_led_coords();
    let frame_count = if mode.is_animated() {
        DOCK_PRESET_ANIMATED_FRAMES
    } else {
        1
    };

    let effective_dir = if direction == DockLedDirection::None
        && matches!(mode, DockLedMode::Default | DockLedMode::DiagonalFlow)
    {
        DockLedDirection::ToRightDown
    } else {
        direction
    };

    let mut frames = Vec::with_capacity(frame_count);
    for frame_idx in 0..frame_count {
        let phase = frame_idx as f32 / frame_count as f32;
        let mut frame = Vec::with_capacity(DOCK_LED_COUNT);
        for &(x, y) in &coords {
            let rgb = match mode {
                DockLedMode::Off => [0, 0, 0],
                DockLedMode::Solid => scale_rgb(palette[0], b_scale),
                DockLedMode::Gradient => {
                    let t = direction_projection(x, y, effective_dir);
                    scale_rgb(lerp_palette(palette, t, false), b_scale)
                }
                DockLedMode::Default | DockLedMode::DiagonalFlow | DockLedMode::Custom => {
                    let t = direction_projection(x, y, effective_dir) - phase;
                    scale_rgb(lerp_palette(palette, t, true), b_scale)
                }
                DockLedMode::Breath => {
                    let wave = 0.15 + 0.85 * (0.5 - 0.5 * (std::f32::consts::TAU * phase).cos());
                    let base = lerp_palette(palette, phase, true);
                    scale_rgb(base, b_scale * wave)
                }
                DockLedMode::WaveGradient => {
                    let p = direction_projection(x, y, effective_dir);
                    let wave = 0.35
                        + 0.65
                            * (0.5
                                + 0.5 * (std::f32::consts::TAU * (p * 1.5 - phase)).sin());
                    let base = lerp_palette(palette, p - phase, true);
                    scale_rgb(base, b_scale * wave)
                }
                DockLedMode::Rainbow => {
                    let hue = direction_projection(x, y, effective_dir) - phase;
                    hsv_to_rgb(hue, 1.0, b_scale)
                }
                DockLedMode::Pulse => {
                    let dx = x - 0.5;
                    let dy = y - 0.5;
                    let dist = (dx * dx + dy * dy).sqrt() / 0.72;
                    let ring = (dist - phase).rem_euclid(1.0);
                    let intensity = (1.0 - (ring * 3.0).min(1.0)).powf(1.5);
                    let base = lerp_palette(palette, phase, true);
                    scale_rgb(base, b_scale * (0.1 + 0.9 * intensity))
                }
            };
            frame.push(rgb);
        }
        frames.push(frame);
    }
    frames
}

/// Sample a PNG, JPEG, or animated GIF onto the 162-LED triangular dock matrix.
pub fn sample_media_to_dock_frames(
    bytes: &[u8],
    max_frames: usize,
    crop: Option<MediaCrop>,
) -> Result<DockCustomMedia> {
    let max_frames = max_frames.clamp(1, DOCK_MAX_CUSTOM_FRAMES);
    let crop = crop.unwrap_or_default();

    let (source_frames, frame_interval_ms) = decode_media_rgba_frames(bytes)?;
    let total_source_frames = source_frames.len();
    if total_source_frames == 0 {
        return Err(FlydigiError::InvalidImage(
            "media contained zero frames".into(),
        ));
    }

    let selected_indices: Vec<usize> = if total_source_frames <= max_frames {
        (0..total_source_frames).collect()
    } else {
        (0..max_frames)
            .map(|i| (i * total_source_frames) / max_frames)
            .collect()
    };

    let coords = dock_led_coords();
    let mut frames = Vec::with_capacity(selected_indices.len());
    for idx in selected_indices {
        let img = &source_frames[idx];
        frames.push(sample_rgba_to_162(img, &coords, crop));
    }

    Ok(DockCustomMedia {
        frames,
        frame_interval_ms,
        total_source_frames,
    })
}

fn decode_media_rgba_frames(bytes: &[u8]) -> Result<(Vec<RgbaImage>, u16)> {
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
        let avg_ms = (total_ms / images.len() as u64).clamp(20, 2500) as u16;
        Ok((images, avg_ms))
    } else {
        let img = image::load_from_memory(bytes)
            .map_err(|e| FlydigiError::InvalidImage(format!("image decode error: {e}")))?
            .to_rgba8();
        Ok((vec![img], 60))
    }
}

fn sample_rgba_to_162(img: &RgbaImage, coords: &[(f32, f32)], crop: MediaCrop) -> Vec<[u8; 3]> {
    let w = img.width().max(1) as f32;
    let h = img.height().max(1) as f32;
    let zoom = crop.zoom.clamp(1.0, 3.0);
    let pan_x = crop.pan_x.clamp(-1.0, 1.0);
    let pan_y = crop.pan_y.clamp(-1.0, 1.0);

    let win_w = w / zoom;
    let win_h = h / zoom;
    let max_off_x = (w - win_w) * 0.5;
    let max_off_y = (h - win_h) * 0.5;
    let origin_x = max_off_x + pan_x * max_off_x;
    let origin_y = max_off_y + pan_y * max_off_y;

    let max_px_x = (img.width().saturating_sub(1)) as i32;
    let max_px_y = (img.height().saturating_sub(1)) as i32;

    let mut out = Vec::with_capacity(DOCK_LED_COUNT);
    for &(lx, ly) in coords {
        let cx = (origin_x + lx * (win_w - 1.0).max(0.0)).round() as i32;
        let cy = (origin_y + ly * (win_h - 1.0).max(0.0)).round() as i32;

        let mut r_acc = 0u32;
        let mut g_acc = 0u32;
        let mut b_acc = 0u32;
        let mut count = 0u32;
        for dy in -1..=1 {
            for dx in -1..=1 {
                let px = (cx + dx).clamp(0, max_px_x) as u32;
                let py = (cy + dy).clamp(0, max_px_y) as u32;
                let p = img.get_pixel(px, py).0;
                let a = u32::from(p[3]);
                r_acc += (u32::from(p[0]) * a) / 255;
                g_acc += (u32::from(p[1]) * a) / 255;
                b_acc += (u32::from(p[2]) * a) / 255;
                count += 1;
            }
        }
        out.push([
            (r_acc / count) as u8,
            (g_acc / count) as u8,
            (b_acc / count) as u8,
        ]);
    }
    out
}

/// Serialize a CD2 dock LED configuration + frames into the binary upload blob for `0x61`/`0x62`.
///
/// Format:
/// `[frames.len() as u8, period, brightness, mode as u8, direction as u8, palette_colors.len() as u8, palette RGB..., frame0 162×RGB, ...]`
pub fn serialize_led_upload_blob(
    mode: DockLedMode,
    direction: DockLedDirection,
    brightness: u8,
    period: u8,
    palette_colors: &[[u8; 3]],
    frames: &[Vec<[u8; 3]>],
) -> Result<Vec<u8>> {
    if frames.is_empty() || frames.len() > usize::from(u8::MAX) {
        return Err(FlydigiError::Protocol(format!(
            "invalid dock LED frame count {} (expected 1..=255)",
            frames.len()
        )));
    }
    if palette_colors.len() > usize::from(u8::MAX) {
        return Err(FlydigiError::Protocol(format!(
            "too many palette colors ({} > 255)",
            palette_colors.len()
        )));
    }
    for (idx, frame) in frames.iter().enumerate() {
        if frame.len() != DOCK_LED_COUNT {
            return Err(FlydigiError::Protocol(format!(
                "dock LED frame {idx} has {} LEDs (expected {DOCK_LED_COUNT})",
                frame.len()
            )));
        }
    }

    let total_bytes = 6 + palette_colors.len() * 3 + frames.len() * DOCK_LED_COUNT * 3;
    let mut out = Vec::with_capacity(total_bytes);
    out.push(frames.len() as u8);
    out.push(period);
    out.push(brightness);
    out.push(mode as u8);
    out.push(direction as u8);
    out.push(palette_colors.len() as u8);
    for &[r, g, b] in palette_colors {
        out.extend_from_slice(&[r, g, b]);
    }
    for frame in frames {
        for &[r, g, b] in frame {
            out.extend_from_slice(&[r, g, b]);
        }
    }
    Ok(out)
}

/// Locate the Flydigi CD2 Charging Dock (`37d7:6001`) HID interface.
pub fn find_dock_hid() -> Result<HidDeviceInfo> {
    let devs = DeviceSession::global().enumerate(Some(FLYDIGI_VID))?;
    let matching: Vec<HidDeviceInfo> = devs
        .into_iter()
        .filter(|d| d.pid == CD2_DOCK_PID)
        .collect();
    if let Some(priv_if) = matching
        .iter()
        .find(|d| d.descriptor.has_usage_page(USAGE_PAGE_PRIVATE))
    {
        return Ok(priv_if.clone());
    }
    matching.into_iter().next().ok_or_else(|| {
        FlydigiError::DeviceNotFound(format!(
            "Flydigi CD2 Dock ({FLYDIGI_VID:04x}:{CD2_DOCK_PID:04x}) not found"
        ))
    })
}

pub struct DockClient<'a, T: HidTransport + ?Sized> {
    transport: &'a mut T,
    report_id: u8,
    timeout: Duration,
}

impl<'a, T: HidTransport + ?Sized> DockClient<'a, T> {
    pub fn new(transport: &'a mut T) -> Self {
        let desc = &transport.info().descriptor;
        let report_id = if desc.uses_report_ids {
            desc.output_report_ids.first().copied().unwrap_or(0)
        } else {
            0
        };
        Self {
            transport,
            report_id,
            timeout: Duration::from_millis(1500),
        }
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn exchange(&mut self, cmd_id: u8, payload: &[u8]) -> Result<DockFrame> {
        self.transport.drain()?;
        let body = build_dock_body(cmd_id, payload)?;
        let report = wrap_dock_report(&body, self.report_id);
        self.transport.write_report(&report)?;

        let deadline = Instant::now() + self.timeout;
        let mut buf = [0u8; 65];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(frame) = parse_dock_reply(&buf[..n])
                && frame.cmd_id == cmd_id
            {
                return Ok(frame);
            }
        }
        Err(FlydigiError::Timeout(format!(
            "CD2 dock command 0x{cmd_id:02X}"
        )))
    }

    pub fn get_detail(&mut self) -> Result<DockDetail> {
        let frame = self.exchange(CMD_GET_DETAIL, &[])?;
        parse_dock_detail_payload(&frame.payload)
    }

    pub fn get_uid(&mut self) -> Result<String> {
        let frame = self.exchange(CMD_GET_UID, &[])?;
        parse_dock_uid_payload(&frame.payload)
    }

    pub fn read_led_config(&mut self) -> Result<DockLedConfig> {
        let frame = self.exchange(CMD_READ_LED_CONFIG, &[])?;
        parse_dock_led_config_payload(&frame.payload)
    }

    fn set_option_raw(&mut self, opt: DockOption, value: bool) -> Result<()> {
        let cmd = opt.cmd_id();
        let frame = self.exchange(cmd, &[u8::from(value)])?;
        if frame.payload.first().copied() != Some(0) {
            return Err(FlydigiError::Protocol(format!(
                "dock option 0x{cmd:02X} rejected with payload {:02x?}",
                frame.payload
            )));
        }
        Ok(())
    }

    /// Update a dock behavior option and read back `0x01` (`DockDetail`) to verify.
    ///
    /// Enforces mutual exclusion between `SleepWhenCharging` (`0x11`) and
    /// `ShowAnimationWhenCharging` (`0x19`): enabling one first disables the peer.
    pub fn set_option(&mut self, opt: DockOption, value: bool) -> Result<DockDetail> {
        if value {
            match opt {
                DockOption::SleepWhenCharging => {
                    self.set_option_raw(DockOption::ShowAnimationWhenCharging, false)?;
                }
                DockOption::ShowAnimationWhenCharging => {
                    self.set_option_raw(DockOption::SleepWhenCharging, false)?;
                }
                DockOption::LedSync | DockOption::CloseWithSystem => {}
            }
        }
        self.set_option_raw(opt, value)?;
        self.get_detail()
    }

    /// Upload a serialized LED blob via `0x61` (start) and chunked `0x62` (50-byte payloads).
    pub fn upload_led_blob(
        &mut self,
        blob: &[u8],
        mut on_progress: impl FnMut(f64),
    ) -> Result<()> {
        if blob.is_empty() {
            return Err(FlydigiError::Protocol(
                "dock LED upload blob cannot be empty".into(),
            ));
        }
        let pkt_count = blob.len().div_ceil(DOCK_UPLOAD_CHUNK_SIZE);
        let cnt_u16 = u16::try_from(pkt_count).map_err(|_| {
            FlydigiError::Protocol(format!(
                "dock LED upload blob too large ({pkt_count} packets > 65535)"
            ))
        })?;
        let [cnt_hi, cnt_lo] = cnt_u16.to_be_bytes();

        let start_ack = self.exchange(CMD_LED_UPLOAD_START, &[0x0A, 0x00, 0x00, cnt_hi, cnt_lo])?;
        if let Some(&status) = start_ack.payload.first()
            && status != 0
        {
            return Err(FlydigiError::Protocol(format!(
                "dock 0x61 upload start rejected with status 0x{status:02X}"
            )));
        }

        for (idx, chunk) in blob.chunks(DOCK_UPLOAD_CHUNK_SIZE).enumerate() {
            let [idx_hi, idx_lo] = (idx as u16).to_be_bytes();
            let mut pkt = Vec::with_capacity(5 + chunk.len());
            pkt.push(cnt_hi);
            pkt.push(cnt_lo);
            pkt.push(idx_hi);
            pkt.push(idx_lo);
            pkt.push(chunk.len() as u8);
            pkt.extend_from_slice(chunk);

            let ack = self.exchange(CMD_LED_UPLOAD_DATA, &pkt)?;
            if ack.payload.len() < 5 || ack.payload[4] != 0 {
                return Err(FlydigiError::Protocol(format!(
                    "dock 0x62 chunk {idx}/{pkt_count} failed ACK: {:02x?}",
                    ack.payload
                )));
            }
            on_progress((idx + 1) as f64 / pkt_count as f64);
        }

        Ok(())
    }
}
