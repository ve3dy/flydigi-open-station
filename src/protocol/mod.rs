pub mod catalog;
pub mod classic_v1;
pub mod cloud;
pub mod crc;
pub mod dock;
pub mod global_config;
pub mod gpa6_ops;
pub mod lighting;
pub mod mapping;
pub mod motor;
pub mod screen;
pub mod station_codec;

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use serde::{Deserialize, Serialize};
use std::fmt;
use std::time::{Duration, Instant};

pub use catalog::{
    APEX5_V2_PID, APEX6_PID, CD2_DOCK_PID, FLYDIGI_VID, JIELI_OTA_PID, MH_K6UP_OTA_PID,
    MH_LEGACY_PID, MH_LEGACY_VID, VADER5_PID,
};

pub const USAGE_PAGE_PRIVATE: u16 = 0xFFA0;
pub const USAGE_PAGE_OTA_CTRL: u16 = 0xFFEF;
pub const USAGE_PAGE_OTA_DONGLE: u16 = 0xFFEE;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum ChipModule {
    Main = 0,
    Rf = 1,
    Si = 2,
    Screen = 4,
    Trigger = 5,
    Dongle = 6,
    Adc = 7,
    Led = 8,
}

impl ChipModule {
    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::Main),
            1 => Some(Self::Rf),
            2 => Some(Self::Si),
            4 => Some(Self::Screen),
            5 => Some(Self::Trigger),
            6 => Some(Self::Dongle),
            7 => Some(Self::Adc),
            8 => Some(Self::Led),
            _ => None,
        }
    }

    pub fn catalog_key(self) -> Option<&'static str> {
        match self {
            Self::Main => Some("main_chip"),
            Self::Rf => Some("rf_chip"),
            Self::Si => Some("si_chip"),
            Self::Screen => Some("screen_chip"),
            Self::Dongle => Some("dongle_chip"),
            _ => None,
        }
    }

    /// Upgrade mode target byte sent in GPA6 `0x1F` (verified from `xHaptics Engine.exe` `0x14027d190`).
    /// Returns `None` for `Dongle` (which skips controller upgrade mode entry).
    pub fn upgrade_mode_target(self) -> Option<u8> {
        match self {
            Self::Main => Some(0),
            Self::Rf => Some(1),
            Self::Si => Some(2),
            Self::Screen => Some(4),
            Self::Trigger => Some(3),
            Self::Dongle | Self::Adc | Self::Led => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum ChipType {
    Unknown = 0,
    Wch = 1,
    Telink = 2,
    Krly = 3,
    NearLink = 4,
    Megahunt = 5,
    Puya = 6,
    Esp = 7,
    Freq = 8,
    Jieli = 9,
}

impl ChipType {
    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Wch,
            2 => Self::Telink,
            3 => Self::Krly,
            4 => Self::NearLink,
            5 => Self::Megahunt,
            6 => Self::Puya,
            7 => Self::Esp,
            8 => Self::Freq,
            9 => Self::Jieli,
            _ => Self::Unknown,
        }
    }
}

/// Big-endian 16-bit nibble-packed firmware version (e.g. `0x9051` -> `"9.0.5.1"`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct FirmwareVersion(pub u16);

impl FirmwareVersion {
    pub fn is_present(self) -> bool {
        self.0 != 0
    }

    pub fn parse_dotted(s: &str) -> Option<Self> {
        let parts: Vec<u16> = s
            .trim()
            .split('.')
            .map(|p| p.parse::<u16>().ok())
            .collect::<Option<Vec<_>>>()?;
        if parts.len() != 4 || parts.iter().any(|&x| x > 15) {
            return None;
        }
        Some(Self(
            (parts[0] << 12) | (parts[1] << 8) | (parts[2] << 4) | parts[3],
        ))
    }

    pub fn to_dotted(self) -> String {
        format!(
            "{}.{}.{}.{}",
            (self.0 >> 12) & 0xF,
            (self.0 >> 8) & 0xF,
            (self.0 >> 4) & 0xF,
            self.0 & 0xF
        )
    }
}

impl fmt::Display for FirmwareVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_dotted())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub device_id: u8,
    pub model_name: String,
    pub device_code: String,
    pub connection_mode: u8,
    pub mac_addr: String,
    pub battery_level: u8,
    pub charge_state: u8,
    pub chip_type_main: u8,
    pub chip_type_recv: u8,
    pub gyro_type: u8,
    pub fw_main: FirmwareVersion,
    pub fw_recv: FirmwareVersion,
    pub fw_si: FirmwareVersion,
    pub fw_trigger: FirmwareVersion,
    pub fw_screen: FirmwareVersion,
    pub fw_adc: FirmwareVersion,
    pub fw_rf: FirmwareVersion,
    pub features: u8,
}

impl DeviceInfo {
    pub fn model_for_device_id(id: u8) -> (&'static str, &'static str) {
        if let Some(entry) = catalog::lookup_device(id) {
            (entry.name, entry.code)
        } else {
            ("Flydigi Controller", "k6")
        }
    }

    pub fn feature_names(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        let bits = [
            (0, "IMU"),
            (1, "LED"),
            (2, "Switch"),
            (3, "Screen"),
            (4, "TriggerHaptic"),
            (5, "TriggerVibrate"),
            (6, "Audio"),
            (7, "HapticGrip"),
        ];
        for (bit, name) in bits {
            if (self.features & (1 << bit)) != 0 {
                out.push(name);
            }
        }
        out
    }

    pub fn version_for_module(&self, module: ChipModule) -> FirmwareVersion {
        match module {
            ChipModule::Main => self.fw_main,
            ChipModule::Rf => self.fw_rf,
            ChipModule::Si => self.fw_si,
            ChipModule::Screen => self.fw_screen,
            ChipModule::Trigger => self.fw_trigger,
            ChipModule::Dongle => self.fw_recv,
            ChipModule::Adc => self.fw_adc,
            ChipModule::Led => FirmwareVersion(0),
        }
    }

    /// Percentage (`0..=100`) derived from the protocol's battery reading:
    /// - Apex 6 (`k6`): `0..=10` in 10% steps (`> 10` = unavailable)
    /// - Apex 5 / Vader 5 / Direwolf 4 (`k5` / `f5` / `fp4`): `0..=5` in 20% steps (or `100` when `charge_state == 2`)
    /// - Classic V1 (`0xEC`): direct `0..=100` percentage
    pub fn battery_percent(&self) -> Option<u8> {
        let step = catalog::lookup_device(self.device_id)
            .map(|e| e.battery_step_percent)
            .unwrap_or(10);
        match step {
            1 => (self.battery_level <= 100).then_some(self.battery_level),
            20 => {
                if self.charge_state == 2 {
                    Some(100)
                } else {
                    (self.battery_level <= 5).then(|| self.battery_level * 20)
                }
            }
            _ => (self.battery_level <= 10).then(|| self.battery_level * 10),
        }
    }

    /// Charging state derived from GPA6 `0x01` high nibble:
    /// `0` = discharging/not charging, `1` = charging, `2` = fully charged.
    pub fn charging_status(&self) -> &'static str {
        match self.charge_state {
            0 => "discharging",
            1 => "charging",
            2 => "charged",
            _ => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProtocolVersions {
    pub global: u16,
    pub mapping: u16,
    pub led: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SlotStatus {
    pub active_slot: u8,
    pub slot_crc16: [u16; 4],
    pub global_crc16: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ControllerBackup {
    pub captured_unix_secs: u64,
    pub uuid: String,
    pub device_info: DeviceInfo,
    pub protocol_versions: ProtocolVersions,
    pub slot_status: SlotStatus,
    pub ram_global_hex: String,
    pub ram_lighting_hex: String,
    pub ram_mapping_hex: String,
    pub ram_motors_hex: Option<String>,
}

/// Build a 32-byte GPA6 request body (without leading HID report ID byte).
pub fn build_gpa6_body(command: u8, payload: &[u8]) -> Result<[u8; 32]> {
    if payload.len() > 27 {
        return Err(FlydigiError::Protocol(format!(
            "GPA6 payload length {} exceeds max 27",
            payload.len()
        )));
    }
    let mut body = [0u8; 32];
    body[0] = 0x5A;
    body[1] = 0xA5;
    body[2] = command;
    body[3] = (payload.len() + 2) as u8;
    body[4..4 + payload.len()].copy_from_slice(payload);
    let cs: u8 = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    body[31] = cs;
    Ok(body)
}

/// Build GPA6 command `0x1F` (enter firmware upgrade mode) for a controller chip module.
pub fn build_enter_upgrade_mode_body(target: u8) -> [u8; 32] {
    build_gpa6_body(0x1F, &[target]).expect("1-byte payload always fits")
}

/// Wrap a 32-byte GPA6 body with the leading report ID byte for Linux `hidraw` writes
/// (`0x00` for unnumbered reports, or the explicit report ID when numbered).
pub fn wrap_gpa6_report(body: &[u8; 32], report_id: u8) -> [u8; 33] {
    let mut report = [0u8; 33];
    report[0] = report_id;
    report[1..33].copy_from_slice(body);
    report
}

/// Extract a validated 32-byte GPA6 reply body from a raw HID input report.
pub fn parse_gpa6_reply(raw: &[u8]) -> Option<[u8; 32]> {
    let start = if raw.len() >= 32 && raw[0] == 0x5A && raw[1] == 0xA5 {
        0
    } else if raw.len() >= 33 && raw[1] == 0x5A && raw[2] == 0xA5 {
        1
    } else {
        return None;
    };
    let mut body = [0u8; 32];
    body.copy_from_slice(&raw[start..start + 32]);
    let cs: u8 = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    if cs == body[31] {
        return Some(body);
    }
    None
}

/// Parse normal GPA6 success reply (`5A A5 cmd 01 00 payload... cs`).
pub fn parse_device_info_reply(body: &[u8; 32]) -> Result<DeviceInfo> {
    if body[2] != 0x01 || body[3] != 0x01 || body[4] != 0x00 {
        return Err(FlydigiError::Protocol(format!(
            "unexpected 0x01 reply header: {:02x?}",
            &body[0..6]
        )));
    }
    let p = &body[5..31];
    let device_id = p[0];
    let (model_name, device_code) = DeviceInfo::model_for_device_id(device_id);
    Ok(DeviceInfo {
        device_id,
        model_name: model_name.to_string(),
        device_code: device_code.to_string(),
        connection_mode: p[1],
        mac_addr: hex::encode(&p[2..6]),
        battery_level: p[6] & 0x0F,
        charge_state: p[6] >> 4,
        chip_type_main: p[7] & 0x0F,
        chip_type_recv: p[7] >> 4,
        gyro_type: p[8],
        fw_main: FirmwareVersion(u16::from_be_bytes([p[10], p[11]])),
        fw_recv: FirmwareVersion(u16::from_be_bytes([p[12], p[13]])),
        fw_si: FirmwareVersion(u16::from_be_bytes([p[14], p[15]])),
        fw_trigger: FirmwareVersion(u16::from_be_bytes([p[16], p[17]])),
        fw_screen: FirmwareVersion(u16::from_be_bytes([p[18], p[19]])),
        fw_adc: FirmwareVersion(u16::from_be_bytes([p[20], p[21]])),
        fw_rf: FirmwareVersion(u16::from_be_bytes([p[22], p[23]])),
        features: p[24],
    })
}

pub struct Gpa6Client<'a, T: HidTransport + ?Sized> {
    transport: &'a mut T,
    report_id: u8,
    timeout: Duration,
}

impl<'a, T: HidTransport + ?Sized> Gpa6Client<'a, T> {
    pub fn new(transport: &'a mut T) -> Self {
        let report_id = if transport.info().descriptor.uses_report_ids {
            3
        } else {
            0
        };
        Self {
            transport,
            report_id,
            timeout: Duration::from_millis(1500),
        }
    }

    pub fn exchange(&mut self, command: u8, payload: &[u8]) -> Result<[u8; 32]> {
        self.transport.drain()?;
        let body = build_gpa6_body(command, payload)?;
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;

        let deadline = Instant::now() + self.timeout;
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(reply) = parse_gpa6_reply(&buf[..n])
                && reply[2] == command
            {
                return Ok(reply);
            }
        }
        Err(FlydigiError::Timeout(format!(
            "GPA6 command 0x{command:02X}"
        )))
    }

    pub fn get_device_info(&mut self) -> Result<DeviceInfo> {
        let body = self.exchange(0x01, &[])?;
        parse_device_info_reply(&body)
    }

    pub fn get_uuid(&mut self) -> Result<String> {
        let body = self.exchange(0x04, &[])?;
        if body[3] != 0x01 || body[4] != 0x00 {
            return Err(FlydigiError::Protocol(format!(
                "0x04 get_uuid failed: {:02x?}",
                &body[0..8]
            )));
        }
        Ok(hex::encode(&body[5..21]))
    }

    pub fn get_protocol_versions(&mut self) -> Result<ProtocolVersions> {
        let body = self.exchange(0x07, &[])?;
        if body[3] != 0x01 || body[4] != 0x00 {
            return Err(FlydigiError::Protocol(format!(
                "0x07 get_protocol_versions failed: {:02x?}",
                &body[0..8]
            )));
        }
        Ok(ProtocolVersions {
            global: u16::from_le_bytes([body[5], body[6]]),
            mapping: u16::from_le_bytes([body[7], body[8]]),
            led: u16::from_le_bytes([body[9], body[10]]),
        })
    }

    pub fn get_slot_status(&mut self) -> Result<SlotStatus> {
        let body = self.exchange(0xA1, &[])?;
        if body[3] != 0x01 || body[4] != 0x00 {
            return Err(FlydigiError::Protocol(format!(
                "0xA1 get_slot_status failed: {:02x?}",
                &body[0..8]
            )));
        }
        Ok(SlotStatus {
            active_slot: body[5],
            slot_crc16: [
                u16::from_le_bytes([body[6], body[7]]),
                u16::from_le_bytes([body[8], body[9]]),
                u16::from_le_bytes([body[10], body[11]]),
                u16::from_le_bytes([body[12], body[13]]),
            ],
            global_crc16: u16::from_le_bytes([body[14], body[15]]),
        })
    }

    /// Read a RAM block (`ram_id`: 1=global, 4=lighting, 5=mapping, 6=motors) via GPA6 `0xA3`.
    /// Verifies slot consistency across all chunks and validates IEEE CRC-32 against device query.
    pub fn read_ram_block(&mut self, ram_id: u8) -> Result<Vec<u8>> {
        // Query header: payload [1, ram_id] -> v21 reply [5A A5 A3 01 status ramId slot len:u16 crc32:u32]
        let q = self.exchange(0xA3, &[1, ram_id])?;
        if q[3] != 1 || q[4] != 0 || q[5] != ram_id {
            return Err(FlydigiError::Protocol(format!(
                "0xA3 query failed for ram_id={ram_id}: {:02x?}",
                &q[0..16]
            )));
        }
        let expected_slot = q[6];
        let total_len = u16::from_le_bytes([q[7], q[8]]) as usize;
        let expected_crc = u32::from_le_bytes([q[9], q[10], q[11], q[12]]);

        let mut data = Vec::with_capacity(total_len);
        let chunk_count = total_len.div_ceil(16);
        for idx in 0..chunk_count {
            let chunk_idx = u8::try_from(idx).map_err(|_| {
                FlydigiError::Protocol(format!("RAM block {ram_id} exceeds 4096 bytes"))
            })?;
            let r = self.exchange(0xA3, &[0, ram_id, chunk_idx, 16])?;
            if r[3] != 0 || r[4] != 0 || r[5] != ram_id {
                return Err(FlydigiError::Protocol(format!(
                    "0xA3 chunk {chunk_idx} failed for ram_id={ram_id}: {:02x?}",
                    &r[0..16]
                )));
            }
            if r[6] != expected_slot {
                return Err(FlydigiError::Protocol(format!(
                    "slot changed mid-read ({expected_slot} -> {})",
                    r[6]
                )));
            }
            if r[9] != chunk_idx {
                return Err(FlydigiError::Protocol(format!(
                    "unexpected chunk index {} (expected {chunk_idx})",
                    r[9]
                )));
            }
            let count = (r[10] as usize).min(16);
            data.extend_from_slice(&r[11..11 + count]);
        }
        data.truncate(total_len);
        let actual_crc = crc::crc32_ieee(&data);
        if actual_crc != expected_crc {
            return Err(FlydigiError::Protocol(format!(
                "RAM {ram_id} CRC32 mismatch: got 0x{actual_crc:08X}, expected 0x{expected_crc:08X}"
            )));
        }
        Ok(data)
    }

    /// Capture a complete read-only backup of active controller configuration before flashing.
    pub fn capture_backup(&mut self) -> Result<ControllerBackup> {
        let device_info = self.get_device_info()?;
        let uuid = self.get_uuid()?;
        let protocol_versions = self.get_protocol_versions()?;
        let slot_status = self.get_slot_status()?;
        let ram_global = self.read_ram_block(1)?;
        let ram_lighting = self.read_ram_block(4)?;
        let ram_mapping = self.read_ram_block(5)?;
        let ram_motors = self.read_ram_block(6).ok().map(hex::encode);

        let captured_unix_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        Ok(ControllerBackup {
            captured_unix_secs,
            uuid,
            device_info,
            protocol_versions,
            slot_status,
            ram_global_hex: hex::encode(ram_global),
            ram_lighting_hex: hex::encode(ram_lighting),
            ram_mapping_hex: hex::encode(ram_mapping),
            ram_motors_hex: ram_motors,
        })
    }

    /// Send Flydigi V2 / GPA6 live 4-motor rumble command (`0x12`, unchecksummed, 6-byte length).
    /// Supported across Apex 5, Apex 6, Vader 5, and Direwolf 4.
    pub fn send_v2_rumble(&mut self, low: u8, high: u8, lt: u8, rt: u8) -> Result<()> {
        let mut body = [0u8; 32];
        body[0] = 0x5A;
        body[1] = 0xA5;
        body[2] = 0x12;
        body[3] = 6;
        body[4] = low;
        body[5] = high;
        body[6] = lt;
        body[7] = rt;
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    /// Send Apex 5 live ForceAdapt trigger effect (`0x51`, unchecksummed, length 10).
    pub fn send_v2_trigger_effect(&mut self, side: u8, mode: u8, params: [u8; 5]) -> Result<()> {
        let mut body = [0u8; 32];
        body[0] = 0x5A;
        body[1] = 0xA5;
        body[2] = 0x51;
        body[3] = 10;
        body[4] = 1; // apply
        body[5] = side; // 1 = left, 2 = right
        body[6] = mode;
        body[7..12].copy_from_slice(&params);
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    /// Send GPA6 command `0x1F` to request transition into firmware upgrade mode.
    /// Does not require an ACK because the controller immediately disconnects/re-enumerates.
    pub fn send_enter_upgrade_mode(&mut self, module: ChipModule) -> Result<()> {
        let Some(target) = module.upgrade_mode_target() else {
            return Ok(());
        };
        let body = build_enter_upgrade_mode_body(target);
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_device_info_reply(battery_byte: u8) -> [u8; 32] {
        let mut body = [0u8; 32];
        body[0] = 0x5A;
        body[1] = 0xA5;
        body[2] = 0x01;
        body[3] = 0x01;
        body[4] = 0x00;
        body[5] = 153; // Apex 6 Pro ZZZ
        body[11] = battery_byte; // p[6]
        let cs: u8 = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
        body[31] = cs;
        body
    }

    #[test]
    fn battery_percent_and_charging_status_validate_gpa6_nibbles() {
        let discharging = parse_device_info_reply(&make_device_info_reply(0x07)).unwrap();
        assert_eq!(discharging.battery_level, 7);
        assert_eq!(discharging.battery_percent(), Some(70));
        assert_eq!(discharging.charging_status(), "discharging");

        let charging = parse_device_info_reply(&make_device_info_reply(0x1A)).unwrap();
        assert_eq!(charging.battery_level, 10);
        assert_eq!(charging.battery_percent(), Some(100));
        assert_eq!(charging.charging_status(), "charging");

        let charged = parse_device_info_reply(&make_device_info_reply(0x2A)).unwrap();
        assert_eq!(charged.battery_level, 10);
        assert_eq!(charged.battery_percent(), Some(100));
        assert_eq!(charged.charging_status(), "charged");

        let unavailable = parse_device_info_reply(&make_device_info_reply(0x0F)).unwrap();
        assert_eq!(unavailable.battery_level, 15);
        assert_eq!(unavailable.battery_percent(), None);
        assert_eq!(unavailable.charging_status(), "discharging");

        let out_of_range = parse_device_info_reply(&make_device_info_reply(0x3B)).unwrap();
        assert_eq!(out_of_range.battery_percent(), None);
        assert_eq!(out_of_range.charging_status(), "unknown");
    }
}
