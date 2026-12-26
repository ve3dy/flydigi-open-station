use crate::error::{FlydigiError, Result};
use serde::{Deserialize, Serialize};

pub const GLOBAL_RAM_STRUCT_LEN: usize = 80;
pub const GLOBAL_RAM_PREFIX_LEN: usize = 2;
pub const GLOBAL_DISPLAY_NAME_MAX_BYTES: usize = 26;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlobalConfig {
    pub display_name: String,
    pub enable_quick_switch: bool,
    pub enable_js_center_auto_adjust: bool,
    pub enable_local_map: bool,
    pub allow_thirdparty: bool,
    pub enable_xinput_home: bool,
    pub sleep_time: u8,
    pub usb_return_rate_hz: u16,
    pub js_resolution: u8,
    pub raw_blob: Vec<u8>,
}

impl GlobalConfig {
    /// Decode `ramId = 1` global config RAM block.
    ///
    /// Accepts either the 82-byte wire block (`[2-byte prefix] + [80-byte struct]`)
    /// or an 80-byte struct slice directly.
    pub fn decode_ram(raw: &[u8]) -> Result<Self> {
        let blob = if raw.len() >= GLOBAL_RAM_PREFIX_LEN + GLOBAL_RAM_STRUCT_LEN {
            &raw[GLOBAL_RAM_PREFIX_LEN..GLOBAL_RAM_PREFIX_LEN + GLOBAL_RAM_STRUCT_LEN]
        } else if raw.len() >= GLOBAL_RAM_STRUCT_LEN {
            &raw[..GLOBAL_RAM_STRUCT_LEN]
        } else {
            return Err(FlydigiError::Protocol(format!(
                "global config RAM block too short: {} bytes (expected >= {})",
                raw.len(),
                GLOBAL_RAM_STRUCT_LEN
            )));
        };

        let name_slice = &blob[7..39];
        let name_end = name_slice.iter().position(|&b| b == 0).unwrap_or(32);
        let display_name = String::from_utf8_lossy(&name_slice[..name_end]).into_owned();

        let rate_raw = u16::from_le_bytes([blob[41], blob[42]]);
        let usb_return_rate_hz = match rate_raw {
            125 | 250 | 500 | 1000 => rate_raw,
            _ => 1000,
        };

        let res_raw = blob[43];
        let js_resolution = if (8..=12).contains(&res_raw) {
            res_raw
        } else {
            12
        };

        Ok(Self {
            display_name,
            enable_quick_switch: blob[4] == 1,
            enable_js_center_auto_adjust: blob[39] == 1,
            enable_local_map: blob[40] == 1,
            allow_thirdparty: blob[47] == 1,
            enable_xinput_home: blob[52] == 1,
            sleep_time: blob[3],
            usb_return_rate_hz,
            js_resolution,
            raw_blob: blob.to_vec(),
        })
    }
}

/// Fields writable via GPA6 `0xA0 SetDeviceConfig`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GlobalField {
    DisplayName(String),
    EnableQuickSwitch(bool),
    EnableLocalMap(bool),
    EnableJsCenterAutoAdjust(bool),
    SleepTime(u8),
    UsbReturnRateHz(u16),
    JsResolution(u8),
    AllowThirdparty(bool),
    EnableXinputHome(bool),
}

impl GlobalField {
    pub fn field_id(&self) -> u8 {
        match self {
            Self::DisplayName(_) => 1,
            Self::EnableQuickSwitch(_) => 20,
            Self::EnableLocalMap(_) => 23,
            Self::EnableJsCenterAutoAdjust(_) => 25,
            Self::SleepTime(_) => 32,
            Self::UsbReturnRateHz(_) => 33,
            Self::JsResolution(_) => 34,
            Self::AllowThirdparty(_) => 37,
            Self::EnableXinputHome(_) => 38,
        }
    }

    pub fn encode_data(&self) -> Result<Vec<u8>> {
        match self {
            Self::DisplayName(name) => Ok(truncate_utf8_bytes(name, GLOBAL_DISPLAY_NAME_MAX_BYTES)),
            Self::EnableQuickSwitch(v)
            | Self::EnableLocalMap(v)
            | Self::EnableJsCenterAutoAdjust(v)
            | Self::AllowThirdparty(v)
            | Self::EnableXinputHome(v) => Ok(vec![u8::from(*v)]),
            Self::SleepTime(mins) => Ok(vec![*mins]),
            Self::UsbReturnRateHz(hz) => {
                if !matches!(hz, 125 | 250 | 500 | 1000) {
                    return Err(FlydigiError::Protocol(format!(
                        "invalid usb_return_rate_hz {hz} (expected 125, 250, 500, or 1000)"
                    )));
                }
                Ok(hz.to_le_bytes().to_vec())
            }
            Self::JsResolution(bits) => {
                if !(8..=12).contains(bits) {
                    return Err(FlydigiError::Protocol(format!(
                        "invalid js_resolution {bits} (expected 8..=12)"
                    )));
                }
                Ok(vec![*bits])
            }
        }
    }

    /// Encode full `0xA0` payload: `[field_id, data...]`.
    pub fn encode_payload(&self) -> Result<Vec<u8>> {
        let data = self.encode_data()?;
        let mut out = Vec::with_capacity(1 + data.len());
        out.push(self.field_id());
        out.extend_from_slice(&data);
        Ok(out)
    }
}

fn truncate_utf8_bytes(s: &str, max_bytes: usize) -> Vec<u8> {
    let bytes = s.as_bytes();
    if bytes.len() <= max_bytes {
        return bytes.to_vec();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    bytes[..end].to_vec()
}
