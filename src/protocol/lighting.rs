use crate::error::{FlydigiError, Result};
use crate::protocol::crc::crc16_ccitt;
use serde::{Deserialize, Serialize};

pub const LIGHTING_MAGIC: &[u8; 4] = b"LGHT";
pub const LIGHTING_EMPTY_MARKER: &[u8; 4] = b"RGBD";
pub const LIGHTING_HEADER_LEN: usize = 12;
pub const LIGHTING_TRAILER_LEN: usize = 2;
pub const LIGHTING_PROTOCOL_VERSION: u16 = 2;
pub const MAX_LIGHTING_COLORS: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct RgbColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl RgbColor {
    pub const fn new(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b }
    }

    pub fn from_hex(s: &str) -> Result<Self> {
        let trimmed = s.strip_prefix('#').unwrap_or(s);
        if trimmed.len() != 6 {
            return Err(FlydigiError::Protocol(format!(
                "invalid hex RGB color '{s}' (expected 6 hex digits)"
            )));
        }
        let r = u8::from_str_radix(&trimmed[0..2], 16)
            .map_err(|_| FlydigiError::Protocol(format!("invalid hex RGB color '{s}'")))?;
        let g = u8::from_str_radix(&trimmed[2..4], 16)
            .map_err(|_| FlydigiError::Protocol(format!("invalid hex RGB color '{s}'")))?;
        let b = u8::from_str_radix(&trimmed[4..6], 16)
            .map_err(|_| FlydigiError::Protocol(format!("invalid hex RGB color '{s}'")))?;
        Ok(Self { r, g, b })
    }

    pub fn to_hex(self) -> String {
        format!("#{:02X}{:02X}{:02X}", self.r, self.g, self.b)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum LightMode {
    Off = 0,
    Solid = 1,
    Breathing = 2,
    Gradient = 3,
    Streaming = 4,
    Default = 5,
}

impl TryFrom<u8> for LightMode {
    type Error = FlydigiError;

    fn try_from(value: u8) -> Result<Self> {
        match value {
            0 => Ok(Self::Off),
            1 => Ok(Self::Solid),
            2 => Ok(Self::Breathing),
            3 => Ok(Self::Gradient),
            4 => Ok(Self::Streaming),
            5 => Ok(Self::Default),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown lighting mode byte: {value}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum LightingBase {
    Off,
    Solid {
        color: RgbColor,
        brightness: u8,
    },
    Breathing {
        colors: Vec<RgbColor>,
        brightness: u8,
        speed: u8,
    },
    Gradient {
        colors: Vec<RgbColor>,
        brightness: u8,
        speed: u8,
    },
    Streaming {
        brightness: u8,
        speed: u8,
    },
    Default {
        brightness: u8,
        speed: u8,
    },
}

impl LightingBase {
    pub fn mode(&self) -> LightMode {
        match self {
            Self::Off => LightMode::Off,
            Self::Solid { .. } => LightMode::Solid,
            Self::Breathing { .. } => LightMode::Breathing,
            Self::Gradient { .. } => LightMode::Gradient,
            Self::Streaming { .. } => LightMode::Streaming,
            Self::Default { .. } => LightMode::Default,
        }
    }

    /// Convert UI speed step (`1..=10`) to protocol speed (`10..=100`).
    pub fn speed_step_to_raw(step: u8) -> u8 {
        step.clamp(1, 10) * 10
    }

    /// Convert protocol speed (`10..=100`) to UI speed step (`1..=10`).
    pub fn raw_to_speed_step(speed: u8) -> u8 {
        (speed.clamp(10, 100) / 10).clamp(1, 10)
    }

    pub fn speed_step(&self) -> Option<u8> {
        match self {
            Self::Breathing { speed, .. }
            | Self::Gradient { speed, .. }
            | Self::Streaming { speed, .. }
            | Self::Default { speed, .. } => Some(Self::raw_to_speed_step(*speed)),
            Self::Off | Self::Solid { .. } => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LightingConfig {
    pub version: u16,
    pub base: LightingBase,
    pub vibration: bool,
}

impl Default for LightingConfig {
    fn default() -> Self {
        Self {
            version: LIGHTING_PROTOCOL_VERSION,
            base: LightingBase::Off,
            vibration: false,
        }
    }
}

fn sum16(bytes: &[u8]) -> u16 {
    bytes
        .iter()
        .fold(0u16, |acc, &b| acc.wrapping_add(u16::from(b)))
}

/// Wrap a raw `LGHT` or `XMUL` binary payload with the 4-byte GPA6 RAM envelope:
/// `[total_len: u16_le (payload.len() + 4), crc16_ccitt(payload, 0xFFFF): u16_le]`.
pub fn wrap_ram_envelope(payload: &[u8]) -> Result<Vec<u8>> {
    let total_len = payload
        .len()
        .checked_add(4)
        .ok_or_else(|| FlydigiError::Protocol("RAM envelope length overflow".into()))?;
    let total_len_u16 = u16::try_from(total_len).map_err(|_| {
        FlydigiError::Protocol(format!("RAM blob too long: {total_len}B > 65535"))
    })?;
    let crc = crc16_ccitt(payload, 0xFFFF);
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&total_len_u16.to_le_bytes());
    out.extend_from_slice(&crc.to_le_bytes());
    out.extend_from_slice(payload);
    Ok(out)
}

/// Unwrap and validate a 4-byte GPA6 RAM envelope, returning the inner payload slice.
pub fn unwrap_ram_envelope(raw: &[u8]) -> Result<&[u8]> {
    if raw.len() < 4 {
        return Err(FlydigiError::Protocol(format!(
            "RAM envelope too short: {} bytes",
            raw.len()
        )));
    }
    let total_len = u16::from_le_bytes([raw[0], raw[1]]) as usize;
    let expected_crc = u16::from_le_bytes([raw[2], raw[3]]);
    if total_len < 4 || total_len > raw.len() {
        return Err(FlydigiError::Protocol(format!(
            "RAM envelope length {total_len} out of bounds for {} bytes",
            raw.len()
        )));
    }
    let payload = &raw[4..total_len];
    let actual_crc = crc16_ccitt(payload, 0xFFFF);
    if actual_crc != expected_crc {
        return Err(FlydigiError::Protocol(format!(
            "RAM envelope CRC16-CCITT mismatch: got 0x{actual_crc:04X}, expected 0x{expected_crc:04X}"
        )));
    }
    Ok(payload)
}

/// Serialize `LightingConfig` into an unwrapped `LGHT` binary buffer.
pub fn encode_lighting_bin(cfg: &LightingConfig) -> Result<Vec<u8>> {
    let mut payload = Vec::with_capacity(32);
    payload.push(cfg.base.mode() as u8);
    match &cfg.base {
        LightingBase::Off => {}
        LightingBase::Solid { color, brightness } => {
            payload.extend_from_slice(&[color.r, color.g, color.b, *brightness]);
        }
        LightingBase::Breathing {
            colors,
            brightness,
            speed,
        }
        | LightingBase::Gradient {
            colors,
            brightness,
            speed,
        } => {
            let count = colors.len().min(MAX_LIGHTING_COLORS);
            payload.extend_from_slice(&[*brightness, *speed, count as u8]);
            for c in &colors[..count] {
                payload.extend_from_slice(&[c.r, c.g, c.b]);
            }
        }
        LightingBase::Streaming { brightness, speed }
        | LightingBase::Default { brightness, speed } => {
            payload.extend_from_slice(&[*brightness, *speed]);
        }
    }
    payload.push(u8::from(cfg.vibration));

    let payload_len = u32::try_from(payload.len())
        .map_err(|_| FlydigiError::Protocol("LGHT payload length overflow".into()))?;
    let mut header = [0u8; LIGHTING_HEADER_LEN];
    header[0..4].copy_from_slice(LIGHTING_MAGIC);
    header[4..6].copy_from_slice(&cfg.version.to_le_bytes());
    header[6..10].copy_from_slice(&payload_len.to_le_bytes());
    let header_sum = sum16(&header[0..10]);
    header[10..12].copy_from_slice(&header_sum.to_le_bytes());

    let data_sum = sum16(&payload);

    let mut out = Vec::with_capacity(LIGHTING_HEADER_LEN + payload.len() + LIGHTING_TRAILER_LEN);
    out.extend_from_slice(&header);
    out.extend_from_slice(&payload);
    out.extend_from_slice(&data_sum.to_le_bytes());
    Ok(out)
}

/// Deserialize an unwrapped `LGHT` binary buffer into `LightingConfig`.
pub fn decode_lighting_bin(raw: &[u8]) -> Result<LightingConfig> {
    if raw.len() < LIGHTING_HEADER_LEN + LIGHTING_TRAILER_LEN {
        return Err(FlydigiError::Protocol(format!(
            "LGHT binary too short: {} bytes",
            raw.len()
        )));
    }
    if &raw[0..4] != LIGHTING_MAGIC {
        return Err(FlydigiError::Protocol(format!(
            "LGHT magic mismatch: {:02x?}",
            &raw[0..4]
        )));
    }
    let version = u16::from_le_bytes([raw[4], raw[5]]);
    let payload_len = u32::from_le_bytes([raw[6], raw[7], raw[8], raw[9]]) as usize;
    let header_sum = u16::from_le_bytes([raw[10], raw[11]]);
    let calc_header_sum = sum16(&raw[0..10]);
    if header_sum != calc_header_sum {
        return Err(FlydigiError::Protocol(format!(
            "LGHT header checksum mismatch: got 0x{header_sum:04X}, expected 0x{calc_header_sum:04X}"
        )));
    }

    let payload_end = LIGHTING_HEADER_LEN
        .checked_add(payload_len)
        .ok_or_else(|| FlydigiError::Protocol("LGHT payload_len overflow".into()))?;
    if raw.len() < payload_end + LIGHTING_TRAILER_LEN {
        return Err(FlydigiError::Protocol(format!(
            "LGHT payload_len={payload_len} out of bounds for {} bytes",
            raw.len()
        )));
    }

    let payload = &raw[LIGHTING_HEADER_LEN..payload_end];
    let data_sum = u16::from_le_bytes([raw[payload_end], raw[payload_end + 1]]);
    let calc_data_sum = sum16(payload);
    if data_sum != calc_data_sum {
        return Err(FlydigiError::Protocol(format!(
            "LGHT data checksum mismatch: got 0x{data_sum:04X}, expected 0x{calc_data_sum:04X}"
        )));
    }

    if payload.is_empty() {
        return Err(FlydigiError::Protocol("LGHT payload missing mode byte".into()));
    }
    let mode = LightMode::try_from(payload[0])?;
    let mut off = 1;
    let base = match mode {
        LightMode::Off => LightingBase::Off,
        LightMode::Solid => {
            if off + 4 > payload.len() {
                return Err(FlydigiError::Protocol("LGHT SOLID payload truncated".into()));
            }
            let color = RgbColor::new(payload[off], payload[off + 1], payload[off + 2]);
            let brightness = payload[off + 3];
            off += 4;
            LightingBase::Solid { color, brightness }
        }
        LightMode::Breathing | LightMode::Gradient => {
            if off + 3 > payload.len() {
                return Err(FlydigiError::Protocol(format!(
                    "LGHT {:?} payload truncated",
                    mode
                )));
            }
            let brightness = payload[off];
            let speed = payload[off + 1];
            let raw_count = payload[off + 2] as usize;
            off += 3;
            let keep = raw_count.min(MAX_LIGHTING_COLORS);
            let total_color_bytes = raw_count * 3;
            if off + total_color_bytes > payload.len() {
                return Err(FlydigiError::Protocol(format!(
                    "LGHT {:?} color data truncated",
                    mode
                )));
            }
            let mut colors = Vec::with_capacity(keep);
            for i in 0..keep {
                let idx = off + i * 3;
                colors.push(RgbColor::new(
                    payload[idx],
                    payload[idx + 1],
                    payload[idx + 2],
                ));
            }
            off += total_color_bytes;
            if mode == LightMode::Breathing {
                LightingBase::Breathing {
                    colors,
                    brightness,
                    speed,
                }
            } else {
                LightingBase::Gradient {
                    colors,
                    brightness,
                    speed,
                }
            }
        }
        LightMode::Streaming => {
            if off + 2 > payload.len() {
                return Err(FlydigiError::Protocol(
                    "LGHT STREAMING payload truncated".into(),
                ));
            }
            let brightness = payload[off];
            let speed = payload[off + 1];
            off += 2;
            LightingBase::Streaming { brightness, speed }
        }
        LightMode::Default => {
            if off + 2 > payload.len() {
                return Err(FlydigiError::Protocol(
                    "LGHT DEFAULT payload truncated".into(),
                ));
            }
            let brightness = payload[off];
            let speed = payload[off + 1];
            off += 2;
            LightingBase::Default { brightness, speed }
        }
    };

    let vibration = if off < payload.len() {
        (payload[off] & 1) != 0
    } else {
        false
    };

    Ok(LightingConfig {
        version,
        base,
        vibration,
    })
}

/// Encode `LightingConfig` wrapped in the 4-byte GPA6 RAM envelope ready for `0xA4` (`ramId = 4`).
pub fn encode_lighting_ram(cfg: &LightingConfig) -> Result<Vec<u8>> {
    let bin = encode_lighting_bin(cfg)?;
    wrap_ram_envelope(&bin)
}

/// Decode `ramId = 4` lighting RAM block (supports 4-byte wrapped `LGHT`, bare `LGHT`,
/// or the 8-byte `"RGBD"` empty marker).
pub fn decode_lighting_ram(raw: &[u8]) -> Result<LightingConfig> {
    if raw.len() >= 4 && &raw[0..4] == LIGHTING_EMPTY_MARKER {
        return Ok(LightingConfig::default());
    }
    if raw.len() >= 8 && &raw[4..8] == LIGHTING_EMPTY_MARKER {
        return Ok(LightingConfig::default());
    }
    if raw.len() >= 8 && &raw[4..8] == LIGHTING_MAGIC {
        let inner = unwrap_ram_envelope(raw)?;
        return decode_lighting_bin(inner);
    }
    if raw.len() >= 4 && &raw[0..4] == LIGHTING_MAGIC {
        return decode_lighting_bin(raw);
    }
    Err(FlydigiError::Protocol(format!(
        "unrecognized lighting RAM header: {:02x?}",
        &raw[..raw.len().min(8)]
    )))
}
