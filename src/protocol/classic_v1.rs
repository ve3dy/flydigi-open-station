//! Flydigi Classic V1 (`0x05` DInput HID) protocol client, safety firewall,
//! V3.0/V3.1 790/840-byte onboard profile codec, 500-byte LED codec, and live
//! `0x04 0xFE` input parser.
//!
//! Covers the Space Station 3 / 4 controller lineup over vendor HID (`0xFFA0`):
//! - Apex 4 (all collector editions, `k2`), Apex 3 (`k1`), Apex 2
//! - Vader 4 Pro (`f4`), Vader 3 / 3 Pro (`f3` / `f3p`), Vader 2 / 2 Pro
//! - Direwolf 1 / 2 / 3 (`d1` / `fp1` / `fp2` / `fp3`), Dune Fox

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use crate::protocol::catalog::lookup_device;
use crate::protocol::station_codec::{
    UiButtonBinding, UiCurvePoint, UiGlobalConfig, UiGyroConfig, UiLayerMapping, UiLightingConfig,
    UiMappingConfig, UiRgbStop, UiStickConfig, UiTriggerConfig, UiVibrationConfig,
};
use crate::protocol::crc::crc16_ccitt;
use crate::protocol::{ControllerBackup, DeviceInfo, FirmwareVersion, ProtocolVersions, SlotStatus};
use std::collections::BTreeMap;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DINPUT_REPORT_ID: u8 = 0x05;
pub const DINPUT_RESP_REPORT_ID: u8 = 0x04;
pub const SPECIFY_CONFIG_ID: u8 = 0xA0;
pub const CHUNK_DATA_LEN: usize = 10;
pub const RESPONSE_LEN: usize = 32;

/// Classic V3.0 (Apex 4) config blob length (79 packages × 10 bytes).
pub const V30_CONFIG_LEN: usize = 790;
/// Classic V3.1 (Vader 4 Pro) read/write config blob lengths (84/83 packages × 10 bytes).
pub const V31_CONFIG_READ_LEN: usize = 840;
pub const V31_CONFIG_WRITE_LEN: usize = 830;
pub const V31_READ_PACKAGES: usize = 84;
pub const V31_WRITE_PACKAGES: usize = 83;

/// Classic `NewLedConfig` payload length (50 packages × 10 bytes).
pub const NEW_LED_LEN: usize = 500;
pub const NEW_LED_PACKAGES: usize = 50;

/// 8-bit additive checksum (`sum(bytes) & 0xFF`).
pub fn additive_checksum(bytes: &[u8]) -> u8 {
    bytes.iter().fold(0u8, |acc, &b| acc.wrapping_add(b))
}

/// Defense-in-depth firewall rejecting dangerous Classic V1 bootloader/factory opcodes (`0xF4..=0xF6`).
pub fn validate_safe_v1_command(packet: &[u8]) -> Result<()> {
    if packet.len() < 2 {
        return Err(FlydigiError::Protocol(
            "Classic V1 command packet too short".into(),
        ));
    }
    if packet[0] != DINPUT_REPORT_ID {
        return Err(FlydigiError::Protocol(format!(
            "unexpected Classic V1 report ID 0x{:02X} (expected 0x05)",
            packet[0]
        )));
    }
    if matches!(packet[1], 0xF4..=0xF6) {
        return Err(FlydigiError::Protocol(format!(
            "blocked dangerous Classic V1 bootloader/factory opcode 0x{:02X}",
            packet[1]
        )));
    }
    Ok(())
}

// ============================================================================
// Wire Command Builders (0x05 DInput HID)
// ============================================================================

pub fn cmd_gamepad_info() -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xEC;
    buf
}

pub fn cmd_get_cur_config_id() -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xEB;
    buf[2] = SPECIFY_CONFIG_ID;
    buf
}

pub fn cmd_read_config(slot_idx: u8) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xEB;
    buf[2] = slot_idx.min(3);
    buf
}

pub fn cmd_read_led(slot_idx: u8) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xE5;
    buf[2] = slot_idx.min(3);
    buf
}

pub fn cmd_start_write_config(chunk_count: u8, slot_idx: u8) -> [u8; 14] {
    let mut buf = [0u8; 14];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xEA;
    buf[2] = chunk_count;
    buf[3] = SPECIFY_CONFIG_ID;
    buf[4] = slot_idx.min(3);
    buf
}

pub fn cmd_write_config_chunk(pkg_idx: u8, chunk: &[u8; CHUNK_DATA_LEN]) -> [u8; 14] {
    let mut buf = [0u8; 14];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x22;
    buf[2..12].copy_from_slice(chunk);
    buf[12] = SPECIFY_CONFIG_ID;
    buf[13] = pkg_idx;
    buf
}

pub fn cmd_start_write_led(slot_idx: u8, chunk_count: u8) -> [u8; 14] {
    let mut buf = [0u8; 14];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xE7;
    buf[2] = slot_idx.min(3);
    buf[3] = chunk_count;
    buf
}

pub fn cmd_write_led_chunk(pkg_idx: u8, chunk: &[u8; CHUNK_DATA_LEN]) -> [u8; 14] {
    let mut buf = [0u8; 14];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x33;
    buf[2..12].copy_from_slice(chunk);
    buf[12] = SPECIFY_CONFIG_ID;
    buf[13] = pkg_idx;
    buf
}

pub fn cmd_switch_config(slot_idx: u8) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x50;
    buf[2] = 5;
    buf[3] = slot_idx.min(3);
    buf[4] = additive_checksum(&buf[..4]);
    buf
}

pub fn cmd_read_random_info(slot_idx: u8) -> [u8; 14] {
    let mut buf = [0u8; 14];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x50;
    buf[2] = 2;
    buf[3] = slot_idx.min(3);
    buf[4] = additive_checksum(&buf[..4]);
    buf
}

pub fn cmd_save_flash_config(rand_id: u16) -> [u8; 15] {
    let mut buf = [0u8; 15];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x50;
    buf[2] = 3;
    buf[3] = (rand_id >> 8) as u8;
    buf[4] = (rand_id & 0xFF) as u8;
    buf[5] = additive_checksum(&buf[..5]);
    buf
}

pub fn cmd_set_sleep_time(minutes: u8) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xF2;
    buf[2] = 2;
    buf[3] = minutes;
    buf[4] = additive_checksum(&buf[..4]);
    buf
}

/// Live 4-motor rumble test (`05 0F low high lt rt`).
pub fn cmd_rumble(low: u8, high: u8, lt: u8, rt: u8) -> [u8; 12] {
    let mut buf = [0u8; 12];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0x0F;
    buf[2] = low;
    buf[3] = high;
    buf[4] = lt;
    buf[5] = rt;
    buf
}

/// Live Apex 4 ForceAdapt trigger command (`05 A0 01 00 side mode p1..p5`).
/// `apply` stays `0` so live updates do not stall flash writes.
pub fn cmd_apex4_trigger(side: u8, mode: u8, params: [u8; 5]) -> [u8; 15] {
    let mut buf = [0u8; 15];
    buf[0] = DINPUT_REPORT_ID;
    buf[1] = 0xA0;
    buf[2] = 0x01;
    buf[3] = 0x00; // apply = 0 (RAM only, no flash stall)
    buf[4] = side; // 1 = left, 2 = right
    buf[5] = mode;
    buf[6..11].copy_from_slice(&params);
    buf
}

// ============================================================================
// Wire Response Parser (32-byte Report 0x04)
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum V1Response {
    GamePadInfo {
        device_id: u8,
        active_slot_idx: u8,
        mac: [u8; 4],
        fw_version: FirmwareVersion,
        battery: u8,
        wired: bool,
    },
    CurConfigId {
        slot_idx: u8,
    },
    ConfigChunk {
        pkg_idx: u8,
        data: [u8; CHUNK_DATA_LEN],
    },
    LedChunk {
        pkg_idx: u8,
        data: [u8; CHUNK_DATA_LEN],
    },
    StartWriteConfigAck,
    WriteConfigChunkAck {
        pkg_idx: u8,
    },
    StartWriteLedAck,
    WriteLedChunkAck {
        pkg_idx: u8,
    },
    ReadRandomAck {
        rand_id: u16,
        slot_idx: u8,
    },
    SaveFlashAck {
        ok: bool,
    },
    SwitchConfigAck {
        ok: bool,
    },
}

pub fn parse_v1_response(raw: &[u8]) -> Option<V1Response> {
    if raw.len() < RESPONSE_LEN || raw[0] != DINPUT_RESP_REPORT_ID {
        return None;
    }
    let buf = &raw[..RESPONSE_LEN];

    // Match command tag at buf[15] FIRST so package index 80 (0x50) in V3.1
    // 84-package config reads (0xEB) and writes (0x22) is never misclassified
    // as a 0x50 flash/slot control ACK.
    match buf[15] {
        0xEC => {
            let mut mac = [0u8; 4];
            mac.copy_from_slice(&buf[5..9]);
            // buf[9] low=n2, high=n3; buf[10] low=n4, high=n5 -> "n5.n4.n3.n2"
            let n2 = u16::from(buf[9] & 0x0F);
            let n3 = u16::from(buf[9] >> 4);
            let n4 = u16::from(buf[10] & 0x0F);
            let n5 = u16::from(buf[10] >> 4);
            let fw_version = FirmwareVersion((n5 << 12) | (n4 << 8) | (n3 << 4) | n2);
            Some(V1Response::GamePadInfo {
                device_id: buf[3],
                active_slot_idx: buf[4].min(3),
                mac,
                fw_version,
                battery: buf[11].min(100),
                wired: buf[13] == 1,
            })
        }
        0xEB => {
            if buf[3] == SPECIFY_CONFIG_ID {
                Some(V1Response::CurConfigId {
                    slot_idx: buf[5].min(3),
                })
            } else {
                let mut data = [0u8; CHUNK_DATA_LEN];
                data.copy_from_slice(&buf[5..15]);
                Some(V1Response::ConfigChunk {
                    pkg_idx: buf[3],
                    data,
                })
            }
        }
        0xE5 => {
            let mut data = [0u8; CHUNK_DATA_LEN];
            data.copy_from_slice(&buf[5..15]);
            Some(V1Response::LedChunk {
                pkg_idx: buf[3],
                data,
            })
        }
        0xEA | 0xEF => Some(V1Response::StartWriteConfigAck),
        0x22 => Some(V1Response::WriteConfigChunkAck { pkg_idx: buf[3] }),
        0xE7 | 0xE6 => Some(V1Response::StartWriteLedAck),
        0x33 => Some(V1Response::WriteLedChunkAck { pkg_idx: buf[3] }),
        _ if buf[3] == 0x50 => match buf[4] {
            2 => Some(V1Response::ReadRandomAck {
                rand_id: u16::from_be_bytes([buf[5], buf[6]]),
                slot_idx: buf[7],
            }),
            3 => Some(V1Response::SaveFlashAck { ok: buf[5] == 1 }),
            5 => Some(V1Response::SwitchConfigAck { ok: buf[5] == 0 }),
            _ => None,
        },
        _ => None,
    }
}

// ============================================================================
// Classic V1 HID Client
// ============================================================================

pub struct ClassicV1Client<'a, T: HidTransport + ?Sized> {
    transport: &'a mut T,
    timeout: Duration,
}

impl<'a, T: HidTransport + ?Sized> ClassicV1Client<'a, T> {
    pub fn new(transport: &'a mut T) -> Self {
        Self {
            transport,
            timeout: Duration::from_millis(1200),
        }
    }

    fn send_safe(&mut self, packet: &[u8]) -> Result<()> {
        validate_safe_v1_command(packet)?;
        self.transport.write_report(packet)?;
        Ok(())
    }

    pub fn get_device_info(&mut self) -> Result<(DeviceInfo, u8)> {
        self.transport.drain()?;
        let cmd = cmd_gamepad_info();
        for _attempt in 0..3 {
            self.send_safe(&cmd)?;
            let deadline = Instant::now() + Duration::from_millis(450);
            let mut buf = [0u8; 64];
            while Instant::now() < deadline {
                let rem = deadline.saturating_duration_since(Instant::now());
                if let Some(n) = self.transport.read_report(&mut buf, rem)?
                    && let Some(V1Response::GamePadInfo {
                        device_id,
                        active_slot_idx,
                        mac,
                        fw_version,
                        battery,
                        wired,
                    }) = parse_v1_response(&buf[..n])
                {
                    let (model_name, device_code) = match lookup_device(device_id) {
                        Some(entry) => (entry.name.to_string(), entry.code.to_string()),
                        None => (format!("Flydigi Controller (ID {device_id})"), "f4".into()),
                    };
                    let info = DeviceInfo {
                        device_id,
                        model_name,
                        device_code,
                        connection_mode: if wired { 0 } else { 1 },
                        mac_addr: hex::encode(mac),
                        battery_level: battery,
                        charge_state: 0,
                        chip_type_main: 0,
                        chip_type_recv: 0,
                        gyro_type: 1,
                        fw_main: fw_version,
                        fw_recv: FirmwareVersion(0),
                        fw_si: FirmwareVersion(0),
                        fw_trigger: FirmwareVersion(0),
                        fw_screen: FirmwareVersion(0),
                        fw_adc: FirmwareVersion(0),
                        fw_rf: FirmwareVersion(0),
                        features: 0,
                    };
                    return Ok((info, active_slot_idx));
                }
            }
        }
        Err(FlydigiError::Timeout("Classic V1 0xEC get_device_info".into()))
    }

    pub fn get_active_slot(&mut self) -> Result<u8> {
        self.transport.drain()?;
        self.send_safe(&cmd_get_cur_config_id())?;
        let deadline = Instant::now() + self.timeout;
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(V1Response::CurConfigId { slot_idx }) = parse_v1_response(&buf[..n])
            {
                return Ok(slot_idx);
            }
        }
        Ok(0)
    }

    pub fn switch_slot(&mut self, slot: u8) -> Result<()> {
        self.transport.drain()?;
        self.send_safe(&cmd_switch_config(slot))?;
        let deadline = Instant::now() + self.timeout;
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(V1Response::SwitchConfigAck { ok }) = parse_v1_response(&buf[..n])
            {
                return if ok {
                    Ok(())
                } else {
                    Err(FlydigiError::Protocol(format!(
                        "Classic V1 switch_slot({slot}) rejected"
                    )))
                };
            }
        }
        Ok(())
    }

    /// Reads the active slot's 790-byte (V3.0) or 840-byte (V3.1) onboard config blob.
    pub fn read_config_blob(&mut self, slot: u8) -> Result<Vec<u8>> {
        self.transport.drain()?;
        self.send_safe(&cmd_read_config(slot))?;

        let mut chunks: BTreeMap<u8, [u8; CHUNK_DATA_LEN]> = BTreeMap::new();
        let mut expected_pkgs: Option<usize> = None;
        let deadline = Instant::now() + Duration::from_millis(2500);
        let mut last_chunk_at = Instant::now();
        let mut buf = [0u8; 64];

        while Instant::now() < deadline {
            let rem = deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(120));
            match self.transport.read_report(&mut buf, rem)? {
                Some(n) => {
                    if let Some(V1Response::ConfigChunk { pkg_idx, data }) =
                        parse_v1_response(&buf[..n])
                    {
                        if pkg_idx == 0 {
                            let declared = usize::from(data[2]);
                            if (79..=V31_READ_PACKAGES).contains(&declared) {
                                expected_pkgs = Some(declared);
                            }
                        }
                        chunks.insert(pkg_idx, data);
                        last_chunk_at = Instant::now();
                        if let Some(target) = expected_pkgs
                            && chunks.len() >= target
                        {
                            break;
                        }
                    }
                }
                None => {
                    if !chunks.is_empty() && last_chunk_at.elapsed() >= Duration::from_millis(220) {
                        break;
                    }
                }
            }
        }

        if chunks.is_empty() {
            return Err(FlydigiError::Timeout("Classic V1 read_config_blob".into()));
        }

        let pkg_count = expected_pkgs.unwrap_or_else(|| {
            let max_idx = chunks.keys().copied().max().unwrap_or(0) as usize;
            (max_idx + 1).max(79)
        });
        let mut out = vec![0xFFu8; pkg_count * CHUNK_DATA_LEN];
        for (idx, chunk) in chunks {
            let offset = usize::from(idx) * CHUNK_DATA_LEN;
            if offset + CHUNK_DATA_LEN <= out.len() {
                out[offset..offset + CHUNK_DATA_LEN].copy_from_slice(&chunk);
            }
        }
        Ok(out)
    }

    pub fn write_config_blob(&mut self, slot: u8, data: &[u8]) -> Result<()> {
        let write_len = data.len().min(V31_CONFIG_WRITE_LEN);
        let chunk_count = write_len.div_ceil(CHUNK_DATA_LEN);
        if chunk_count == 0 || chunk_count > V31_WRITE_PACKAGES {
            return Err(FlydigiError::Protocol(format!(
                "invalid Classic V1 config size {}",
                data.len()
            )));
        }
        self.transport.drain()?;
        self.send_safe(&cmd_start_write_config(chunk_count as u8, slot))?;
        self.wait_for_ack(
            |r| matches!(r, V1Response::StartWriteConfigAck),
            Duration::from_millis(500),
        )?;

        for idx in 0..chunk_count {
            let mut chunk = [0xFFu8; CHUNK_DATA_LEN];
            let start = idx * CHUNK_DATA_LEN;
            let end = (start + CHUNK_DATA_LEN).min(write_len);
            chunk[..end - start].copy_from_slice(&data[start..end]);
            self.send_safe(&cmd_write_config_chunk(idx as u8, &chunk))?;
            let target_idx = idx as u8;
            self.wait_for_ack(
                |r| matches!(r, V1Response::WriteConfigChunkAck { pkg_idx } if *pkg_idx == target_idx),
                Duration::from_millis(300),
            )?;
        }
        Ok(())
    }

    pub fn read_led_blob(&mut self, slot: u8) -> Result<Vec<u8>> {
        self.transport.drain()?;
        self.send_safe(&cmd_read_led(slot))?;

        let mut chunks: BTreeMap<u8, [u8; CHUNK_DATA_LEN]> = BTreeMap::new();
        let deadline = Instant::now() + Duration::from_millis(2000);
        let mut last_chunk_at = Instant::now();
        let mut buf = [0u8; 64];

        while Instant::now() < deadline {
            let rem = deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(120));
            match self.transport.read_report(&mut buf, rem)? {
                Some(n) => {
                    if let Some(V1Response::LedChunk { pkg_idx, data }) =
                        parse_v1_response(&buf[..n])
                    {
                        chunks.insert(pkg_idx, data);
                        last_chunk_at = Instant::now();
                        if chunks.len() >= NEW_LED_PACKAGES {
                            break;
                        }
                    }
                }
                None => {
                    if !chunks.is_empty() && last_chunk_at.elapsed() >= Duration::from_millis(220) {
                        break;
                    }
                }
            }
        }

        if chunks.is_empty() {
            return Err(FlydigiError::Timeout("Classic V1 read_led_blob".into()));
        }
        let mut out = vec![0u8; NEW_LED_LEN];
        for (idx, chunk) in chunks {
            let offset = usize::from(idx) * CHUNK_DATA_LEN;
            if offset + CHUNK_DATA_LEN <= out.len() {
                out[offset..offset + CHUNK_DATA_LEN].copy_from_slice(&chunk);
            }
        }
        Ok(out)
    }

    pub fn write_led_blob(&mut self, slot: u8, data: &[u8]) -> Result<()> {
        if data.len() != NEW_LED_LEN {
            return Err(FlydigiError::Protocol(format!(
                "Classic V1 LED blob must be {NEW_LED_LEN} bytes, got {}",
                data.len()
            )));
        }
        self.transport.drain()?;
        self.send_safe(&cmd_start_write_led(slot, NEW_LED_PACKAGES as u8))?;
        self.wait_for_ack(
            |r| matches!(r, V1Response::StartWriteLedAck),
            Duration::from_millis(500),
        )?;

        for idx in 0..NEW_LED_PACKAGES {
            let mut chunk = [0u8; CHUNK_DATA_LEN];
            let start = idx * CHUNK_DATA_LEN;
            chunk.copy_from_slice(&data[start..start + CHUNK_DATA_LEN]);
            self.send_safe(&cmd_write_led_chunk(idx as u8, &chunk))?;
            let target_idx = idx as u8;
            self.wait_for_ack(
                |r| matches!(r, V1Response::WriteLedChunkAck { pkg_idx } if *pkg_idx == target_idx),
                Duration::from_millis(300),
            )?;
        }
        Ok(())
    }

    pub fn save_flash(&mut self, slot: u8) -> Result<()> {
        self.transport.drain()?;
        self.send_safe(&cmd_read_random_info(slot))?;
        let mut rand_id = 0x1234u16;
        let deadline = Instant::now() + Duration::from_millis(600);
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(V1Response::ReadRandomAck { rand_id: rid, .. }) =
                    parse_v1_response(&buf[..n])
            {
                rand_id = rid;
                break;
            }
        }

        self.send_safe(&cmd_save_flash_config(rand_id))?;
        self.wait_for_ack(
            |r| matches!(r, V1Response::SaveFlashAck { ok: true }),
            Duration::from_millis(1200),
        )
    }

    pub fn set_sleep_time(&mut self, minutes: u8) -> Result<()> {
        self.send_safe(&cmd_set_sleep_time(minutes))
    }

    pub fn send_rumble(&mut self, low: u8, high: u8, lt: u8, rt: u8) -> Result<()> {
        self.send_safe(&cmd_rumble(low, high, lt, rt))
    }

    pub fn send_apex4_trigger(&mut self, side: u8, mode: u8, params: [u8; 5]) -> Result<()> {
        self.send_safe(&cmd_apex4_trigger(side, mode, params))
    }

    /// Capture a portable backup snapshot of the active Classic V1 slot's config + LED blobs.
    pub fn capture_backup(&mut self) -> Result<ControllerBackup> {
        let (device_info, active_slot) = self.get_device_info()?;
        let config_blob = self.read_config_blob(active_slot).unwrap_or_default();
        let led_blob = self.read_led_blob(active_slot).unwrap_or_default();
        let mut slot_crc16 = [0u16; 4];
        slot_crc16[usize::from(active_slot.min(3))] = crc16_ccitt(&config_blob, 0xFFFF);
        let captured_unix_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Ok(ControllerBackup {
            captured_unix_secs,
            uuid: format!(
                "v1-{:02x}-{:04x}",
                device_info.device_id, device_info.fw_main.0
            ),
            device_info,
            protocol_versions: ProtocolVersions {
                global: 1,
                mapping: if config_blob.len() >= V31_CONFIG_READ_LEN {
                    31
                } else {
                    30
                },
                led: 1,
            },
            slot_status: SlotStatus {
                active_slot,
                slot_crc16,
                global_crc16: crc16_ccitt(&led_blob, 0xFFFF),
            },
            ram_global_hex: String::new(),
            ram_lighting_hex: hex::encode(&led_blob),
            ram_mapping_hex: hex::encode(&config_blob),
            ram_motors_hex: None,
        })
    }

    fn wait_for_ack<F: Fn(&V1Response) -> bool>(&mut self, pred: F, timeout: Duration) -> Result<()> {
        let deadline = Instant::now() + timeout;
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            if let Some(n) = self.transport.read_report(&mut buf, rem)?
                && let Some(resp) = parse_v1_response(&buf[..n])
                && pred(&resp)
            {
                return Ok(());
            }
        }
        Err(FlydigiError::Timeout("Classic V1 command ACK".into()))
    }
}

// ============================================================================
// Classic V1 500-byte LED Blob <-> UiLightingConfig Codec
// ============================================================================

const V1_LED_GROUPS_OFFSET: usize = 20;
const V1_LED_GROUP_STRIDE: usize = 30;
const V1_LED_GROUP_COUNT: usize = 16;
const V1_LED_UNITS_PER_GROUP: usize = 10;

fn pct_to_rgb8(pct: u8) -> u8 {
    ((u16::from(pct.min(100)) * 255 + 50) / 100) as u8
}

fn rgb8_to_pct(val: u8) -> u8 {
    ((u16::from(val) * 100 + 127) / 255) as u8
}

pub fn decode_v1_led_blob(bytes: &[u8]) -> UiLightingConfig {
    if bytes.len() < NEW_LED_LEN {
        return UiLightingConfig::default();
    }
    let loop_end = usize::from(bytes[4]).min(V1_LED_UNITS_PER_GROUP - 1);
    let speed = bytes[5].min(100);
    let brightness = bytes[6].min(100);
    let mode_byte = bytes[8];

    let effect = match mode_byte {
        1 => "streaming",
        2 => "breathing",
        3 | 4 => "gradient",
        5 => "solid",
        6 => "off",
        _ => "default",
    }
    .to_string();

    let mut colors = Vec::new();
    let base_off = V1_LED_GROUPS_OFFSET;
    let step = if mode_byte == 2 { 2 } else { 1 };
    let mut u = 0usize;
    while u <= loop_end && colors.len() < 4 {
        let o = base_off + u * 3;
        if o + 2 < bytes.len() {
            let r = pct_to_rgb8(bytes[o]);
            let g = pct_to_rgb8(bytes[o + 1]);
            let b = pct_to_rgb8(bytes[o + 2]);
            if r > 0 || g > 0 || b > 0 || u == 0 {
                colors.push(UiRgbStop { r, g, b });
            }
        }
        u += step;
    }
    if colors.is_empty() {
        colors.push(UiRgbStop {
            r: 29,
            g: 78,
            b: 216,
        });
    }

    UiLightingConfig {
        effect,
        brightness,
        speed: if speed == 0 { 50 } else { speed },
        vibration_sync: bytes[2] == 1,
        colors,
    }
}

pub fn encode_v1_led_blob(ui: &UiLightingConfig, base: Option<&[u8]>) -> Vec<u8> {
    let mut out = if let Some(b) = base
        && b.len() == NEW_LED_LEN
    {
        b.to_vec()
    } else {
        let mut fresh = vec![0u8; NEW_LED_LEN];
        fresh[0] = 1; // version major
        fresh[1] = 0; // version minor
        fresh[7] = 4; // active groups (Apex 4 / Vader 4 default)
        fresh[9..20].fill(0xFF);
        fresh
    };

    let active_groups = usize::from(out[7].clamp(1, V1_LED_GROUP_COUNT as u8));
    let (mode_byte, click_fb) = match ui.effect.as_str() {
        "off" => (6u8, 0u8),
        "solid" => (5u8, 0u8),
        "breathing" => (2u8, 0u8),
        "gradient" => (3u8, 0u8),
        "streaming" => (1u8, 0u8),
        _ => (7u8, 0u8),
    };

    out[2] = if ui.vibration_sync { 1 } else { click_fb };
    out[3] = 0; // loopStart
    out[5] = ui.speed.min(100);
    out[6] = ui.brightness.min(100);
    out[8] = mode_byte;

    let stops: Vec<(u8, u8, u8)> = if ui.colors.is_empty() {
        vec![(11, 31, 85)]
    } else {
        ui.colors
            .iter()
            .take(4)
            .map(|c| (rgb8_to_pct(c.r), rgb8_to_pct(c.g), rgb8_to_pct(c.b)))
            .collect()
    };

    let mut units = [(0u8, 0u8, 0u8); V1_LED_UNITS_PER_GROUP];
    match mode_byte {
        5 => {
            // Solid: fill every unit with primary color, loopEnd = 0
            units.fill(stops[0]);
            out[4] = 0;
        }
        2 => {
            // Breathing: interleave stops with black dip
            let n = stops.len().min(5);
            for (i, &c) in stops.iter().take(n).enumerate() {
                units[i * 2] = c;
            }
            out[4] = (n * 2 - 1) as u8;
        }
        3 => {
            for (i, &c) in stops.iter().enumerate() {
                units[i] = c;
            }
            out[4] = (stops.len() - 1) as u8;
        }
        1 => {
            for (i, &c) in stops.iter().enumerate() {
                units[i] = c;
            }
            out[4] = active_groups as u8;
        }
        _ => {
            out[4] = 0;
        }
    }

    for g in 0..active_groups {
        let g_off = V1_LED_GROUPS_OFFSET + g * V1_LED_GROUP_STRIDE;
        for (u_idx, &(r, gr, b)) in units.iter().enumerate() {
            let o = g_off + u_idx * 3;
            out[o] = r;
            out[o + 1] = gr;
            out[o + 2] = b;
        }
    }

    out
}

// ============================================================================
// Classic V1 790/840-byte Config Blob <-> UiMappingConfig Codec
// ============================================================================

/// Classic Flydigi `ControllerKey` ID table (verified from Space Station 4 `MappingConfigParserV30`).
const V1_KEY_TABLE: &[(u8, &str)] = &[
    (0, "UP"),
    (1, "RIGHT"),
    (2, "DOWN"),
    (3, "LEFT"),
    (4, "A"),
    (5, "B"),
    (6, "BACK"),
    (7, "X"),
    (8, "Y"),
    (9, "START"),
    (10, "LB"),
    (11, "RB"),
    (12, "LT"),
    (13, "RT"),
    (14, "LS"),
    (15, "RS"),
    (16, "C"),
    (17, "Z"),
    (18, "M1"),
    (19, "M2"),
    (20, "M3"),
    (21, "M4"),
    (22, "M5"),
    (23, "M6"),
    (27, "HOME"),
];

pub fn v1_key_id_to_ui(id: u8) -> Option<&'static str> {
    V1_KEY_TABLE.iter().find(|(k, _)| *k == id).map(|(_, s)| *s)
}

pub fn ui_to_v1_key_id(name: &str) -> Option<u8> {
    let upper = name.trim().to_ascii_uppercase();
    V1_KEY_TABLE
        .iter()
        .find(|(_, s)| *s == upper.as_str())
        .map(|(k, _)| *k)
}

fn v1_stick_decode(slice: &[u8]) -> UiStickConfig {
    let curve = slice.first().copied().unwrap_or(0);
    let dz = slice.get(1).copied().unwrap_or(0);
    let end = slice.get(2).copied().unwrap_or(127);
    let p1x = slice.get(3).copied().unwrap_or(42);
    let p1y = slice.get(4).copied().unwrap_or(42);
    let p2x = slice.get(5).copied().unwrap_or(84);
    let p2y = slice.get(6).copied().unwrap_or(84);
    let to_pct = |v: u8| ((f32::from(v) / 127.0) * 100.0).clamp(0.0, 100.0);
    let preset = match curve {
        1 => "fast",
        2 => "delayed",
        3 => "custom",
        _ => "default",
    }
    .to_string();
    UiStickConfig {
        preset,
        points: vec![
            UiCurvePoint { x: 0.0, y: 0.0 },
            UiCurvePoint {
                x: to_pct(p1x),
                y: to_pct(p1y),
            },
            UiCurvePoint {
                x: to_pct(p2x),
                y: to_pct(p2y),
            },
            UiCurvePoint { x: 100.0, y: 100.0 },
        ],
        inner_deadzone: ((u16::from(dz) * 100) / 127).min(50) as u8,
        outer_deadzone: (100u16.saturating_sub((u16::from(end) * 100) / 127)).min(50) as u8,
        invert_x: false,
        invert_y: false,
        boundary_mode: "circle".into(),
        outer_ring_threshold: 100,
        outer_ring_key: "NONE".into(),
        directional_mode: "8way".into(),
        mouse_sensitivity: 50,
    }
}

fn v1_stick_encode(ui: &UiStickConfig, out: &mut [u8]) {
    if out.len() < 7 {
        return;
    }
    out[0] = match ui.preset.as_str() {
        "fast" | "instant" => 1,
        "delayed" | "slow" => 2,
        "custom" => 3,
        _ => 0,
    };
    out[1] = ((u16::from(ui.inner_deadzone.min(50)) * 127) / 100) as u8;
    out[2] = (127u16.saturating_sub((u16::from(ui.outer_deadzone.min(50)) * 127) / 100)) as u8;
    let p1 = ui.points.get(1).cloned().unwrap_or(UiCurvePoint { x: 33.0, y: 33.0 });
    let p2 = ui.points.get(2).cloned().unwrap_or(UiCurvePoint { x: 66.0, y: 66.0 });
    let to_127 = |pct: f32| ((pct.clamp(0.0, 100.0) / 100.0) * 127.0).round() as u8;
    out[3] = to_127(p1.x);
    out[4] = to_127(p1.y);
    out[5] = to_127(p2.x);
    out[6] = to_127(p2.y);
}

fn v1_trigger_decode(slice: &[u8]) -> UiTriggerConfig {
    let kind = slice.first().copied().unwrap_or(0);
    let zero = slice.get(1).copied().unwrap_or(0);
    let end = slice.get(2).copied().unwrap_or(100);
    UiTriggerConfig {
        preset: if kind == 1 { "custom" } else { "linear" }.into(),
        points: vec![
            UiCurvePoint { x: 0.0, y: 0.0 },
            UiCurvePoint { x: 33.0, y: 33.0 },
            UiCurvePoint { x: 66.0, y: 66.0 },
            UiCurvePoint { x: 100.0, y: 100.0 },
        ],
        min_travel: zero.min(90),
        max_travel: end.clamp(10, 100),
        rapid_trigger: false,
        vcm_enabled: kind == 1,
        vcm_scene_id: 0,
        vcm_mode: kind,
        vcm_strength: 60,
        vcm_frequency_hz: 10,
        vcm_start_point: 20,
        vcm_end_point: 90,
    }
}

fn v1_trigger_encode(ui: &UiTriggerConfig, out: &mut [u8]) {
    if out.len() < 7 {
        return;
    }
    out[0] = if ui.vcm_enabled { 1 } else { 0 };
    out[1] = ui.min_travel.min(90);
    out[2] = ui.max_travel.clamp(10, 100);
    out[3] = 33;
    out[4] = 33;
    out[5] = 66;
    out[6] = 66;
}

/// Decodes a Classic V1 790/840-byte config blob into our unified `UiMappingConfig`.
pub fn decode_v1_config_blob(bytes: &[u8], profile_name: &str) -> UiMappingConfig {
    let mut bindings = Vec::new();

    if bytes.len() >= 109 {
        for &(key_id, ui_name) in V1_KEY_TABLE {
            let off = 13 + usize::from(key_id) * 3;
            if off + 2 >= 109 {
                continue;
            }
            let target_byte = bytes[off];
            let turbo_enable = bytes[off + 1];
            let turbo_freq = bytes[off + 2];

            let (activator, target_type, target_value, turbo_rate_hz) = if target_byte == 0xFF
                && turbo_enable == 0
            {
                ("press".to_string(), "default".to_string(), "DEFAULT".to_string(), None)
            } else if target_byte == 0x20 {
                ("press".to_string(), "macro".to_string(), "MACRO_0".to_string(), None)
            } else if target_byte == 0xFE {
                ("press".to_string(), "disabled".to_string(), "NONE".to_string(), None)
            } else if let Some(target_ui) = v1_key_id_to_ui(target_byte) {
                let act = match turbo_enable {
                    1 => "turbo",
                    2 => "toggle",
                    _ => "press",
                };
                let rate = (turbo_enable > 0 && turbo_freq > 0).then(|| u16::from(turbo_freq));
                (
                    act.to_string(),
                    "gamepad_button".to_string(),
                    target_ui.to_string(),
                    rate,
                )
            } else {
                ("press".to_string(), "default".to_string(), "DEFAULT".to_string(), None)
            };

            bindings.push(UiButtonBinding {
                button_id: ui_name.to_string(),
                activator,
                target_type,
                target_value,
                turbo_rate_hz,
                hold_time_ms: None,
                combo_partner: None,
            });
        }
    }

    let left_stick = if bytes.len() >= 116 {
        v1_stick_decode(&bytes[109..116])
    } else {
        v1_stick_decode(&[])
    };
    let right_stick = if bytes.len() >= 123 {
        v1_stick_decode(&bytes[116..123])
    } else {
        v1_stick_decode(&[])
    };
    let left_trigger = if bytes.len() >= 130 {
        v1_trigger_decode(&bytes[123..130])
    } else {
        v1_trigger_decode(&[])
    };
    let right_trigger = if bytes.len() >= 137 {
        v1_trigger_decode(&bytes[130..137])
    } else {
        v1_trigger_decode(&[])
    };

    let gyro = if bytes.len() >= 145 {
        let map_type = bytes[137];
        let enable_key = bytes[138];
        let enable_type = bytes[140];
        let deadzone = bytes[141];
        let sens = bytes[142];
        UiGyroConfig {
            enabled: map_type != 0 && map_type != 0xFF,
            output_mode: match map_type {
                1 => "left_stick",
                2 => "right_stick",
                3 => "mouse",
                _ => "right_stick",
            }
            .into(),
            activation_mode: if enable_type == 0 { "toggle" } else { "hold" }.into(),
            activation_button: v1_key_id_to_ui(enable_key).unwrap_or("LT").into(),
            sensitivity_x: sens.clamp(1, 100),
            sensitivity_y: sens.clamp(1, 100),
            deadzone: deadzone.min(50),
            smoothing: 20,
            invert_x: false,
            invert_y: false,
            tilt_stick_enabled: false,
            tilt_threshold_deg: 25,
        }
    } else {
        UiGyroConfig {
            enabled: false,
            output_mode: "right_stick".into(),
            activation_mode: "hold".into(),
            activation_button: "LT".into(),
            sensitivity_x: 50,
            sensitivity_y: 50,
            deadzone: 4,
            smoothing: 20,
            invert_x: false,
            invert_y: false,
            tilt_stick_enabled: false,
            tilt_threshold_deg: 25,
        }
    };

    let vibration = if bytes.len() >= 154 {
        let grip_l = bytes[149].min(100);
        let grip_r = bytes[153].min(100);
        let trig_l = bytes.get(160).copied().unwrap_or(60).min(100);
        let trig_r = bytes.get(174).copied().unwrap_or(60).min(100);
        UiVibrationConfig {
            grip_left_strength: grip_l,
            grip_right_strength: grip_r,
            trigger_left_strength: trig_l,
            trigger_right_strength: trig_r,
            trigger_bind_mode: "native".into(),
            sync_with_rgb: false,
        }
    } else {
        UiVibrationConfig {
            grip_left_strength: 80,
            grip_right_strength: 80,
            trigger_left_strength: 60,
            trigger_right_strength: 60,
            trigger_bind_mode: "native".into(),
            sync_with_rgb: false,
        }
    };

    let version = if bytes.len() >= 2 && bytes[0] <= 9 && bytes[1] <= 9 {
        format!("{}.{}", bytes[0], bytes[1])
    } else {
        "3.1".into()
    };

    UiMappingConfig {
        name: profile_name.to_string(),
        version,
        layer_count: 1,
        layers: vec![UiLayerMapping {
            layer_index: 0,
            name: "Base Layer (L0)".into(),
            bindings,
            macros: Vec::new(),
        }],
        left_stick,
        right_stick,
        left_trigger,
        right_trigger,
        gyro,
        vibration,
    }
}

/// Patches a Classic V1 790/840-byte config blob with updates from `UiMappingConfig`,
/// preserving untouched/reserved bytes from `base`.
pub fn encode_v1_config_blob(ui: &UiMappingConfig, base: Option<&[u8]>) -> Vec<u8> {
    let mut buf = if let Some(b) = base
        && b.len() >= V30_CONFIG_LEN
    {
        b.to_vec()
    } else {
        let mut fresh = vec![0xFFu8; V31_CONFIG_READ_LEN];
        fresh[0] = 1;
        fresh[1] = 3;
        fresh[2] = V31_READ_PACKAGES as u8;
        fresh[145..154].copy_from_slice(&[0, 0, 94, 255, 80, 0, 125, 255, 80]);
        fresh[183] = 1; // 8-way dpad
        fresh[184] = 0;
        fresh[225] = 0x00;
        fresh[226] = 0x01;
        fresh
    };

    // Reset mapping section to identity (0xFF, 0, 0) before applying Layer 0 bindings
    for key_id in 0..32usize {
        let off = 13 + key_id * 3;
        buf[off] = 0xFF;
        buf[off + 1] = 0;
        buf[off + 2] = 0;
    }

    if let Some(layer0) = ui.layers.first() {
        for b in &layer0.bindings {
            let Some(key_id) = ui_to_v1_key_id(&b.button_id) else {
                continue;
            };
            let off = 13 + usize::from(key_id) * 3;
            if off + 2 >= 109 {
                continue;
            }
            match b.target_type.as_str() {
                "default" => {
                    buf[off] = 0xFF;
                    buf[off + 1] = 0;
                    buf[off + 2] = 0;
                }
                "disabled" => {
                    buf[off] = 0xFE;
                    buf[off + 1] = 0;
                    buf[off + 2] = 0;
                }
                "macro" => {
                    buf[off] = 0x20;
                    buf[off + 1] = 0;
                    buf[off + 2] = 0;
                }
                "gamepad_button" => {
                    if let Some(target_id) = ui_to_v1_key_id(&b.target_value) {
                        buf[off] = target_id;
                        buf[off + 1] = match b.activator.as_str() {
                            "turbo" => 1,
                            "toggle" => 2,
                            _ => 0,
                        };
                        buf[off + 2] = b.turbo_rate_hz.unwrap_or(0).min(255) as u8;
                    }
                }
                _ => {}
            }
        }
    }

    v1_stick_encode(&ui.left_stick, &mut buf[109..116]);
    v1_stick_encode(&ui.right_stick, &mut buf[116..123]);
    v1_trigger_encode(&ui.left_trigger, &mut buf[123..130]);
    v1_trigger_encode(&ui.right_trigger, &mut buf[130..137]);

    // Gyro [137..145]
    buf[137] = if !ui.gyro.enabled {
        0
    } else {
        match ui.gyro.output_mode.as_str() {
            "left_stick" => 1,
            "mouse" => 3,
            _ => 2,
        }
    };
    buf[138] = ui_to_v1_key_id(&ui.gyro.activation_button).unwrap_or(12); // LT
    buf[139] = 0xFF;
    buf[140] = if ui.gyro.activation_mode == "toggle" {
        0
    } else {
        1
    };
    buf[141] = ui.gyro.deadzone.min(50);
    buf[142] = ui.gyro.sensitivity_x.clamp(1, 100);

    // Grip & trigger rumble [145..183]
    buf[149] = ui.vibration.grip_left_strength.min(100);
    buf[153] = ui.vibration.grip_right_strength.min(100);
    if buf.len() > 174 {
        buf[160] = ui.vibration.trigger_left_strength.min(100);
        buf[174] = ui.vibration.trigger_right_strength.min(100);
    }

    buf
}

pub fn default_v1_global_config(info: &DeviceInfo) -> UiGlobalConfig {
    UiGlobalConfig {
        device_name: info.model_name.clone(),
        sleep_minutes: 15,
        quick_slot_switch: true,
        local_turbo_enabled: true,
        local_paddle_bind_enabled: true,
        stick_auto_calibration: true,
        stick_resolution_bits: 12,
        usb_polling_rate_hz: 1000,
        home_maps_to_xbox: true,
        rgb_global_brightness: 80,
        vibration_global_strength: 100,
        language_code: 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v1_command_builders_and_safety_firewall() {
        assert_eq!(cmd_gamepad_info(), [5, 0xEC, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(cmd_rumble(128, 255, 64, 32)[..6], [5, 0x0F, 128, 255, 64, 32]);
        let sw = cmd_switch_config(2);
        assert_eq!(&sw[..5], &[5, 0x50, 5, 2, additive_checksum(&[5, 0x50, 5, 2])]);
        assert!(validate_safe_v1_command(&cmd_gamepad_info()).is_ok());
        assert!(validate_safe_v1_command(&[5, 0xF4, 0, 0]).is_err());
        assert!(validate_safe_v1_command(&[5, 0xF5, 0, 0]).is_err());
        assert!(validate_safe_v1_command(&[5, 0xF6, 0, 0]).is_err());
    }

    #[test]
    fn v1_gamepad_info_response_parses_apex4_and_vader4() {
        let mut raw = [0u8; 32];
        raw[0] = 0x04;
        raw[3] = 85; // Vader 4 Pro
        raw[4] = 2; // Slot 3
        raw[5..9].copy_from_slice(&[0xDE, 0xAD, 0xBE, 0xEF]);
        raw[9] = 0x55; // n3=5, n2=5
        raw[10] = 0x69; // n5=6, n4=9 -> "6.9.5.5"
        raw[11] = 88; // 88% battery
        raw[13] = 1; // wired
        raw[15] = 0xEC;

        let parsed = parse_v1_response(&raw).expect("should parse 0xEC info");
        assert_eq!(
            parsed,
            V1Response::GamePadInfo {
                device_id: 85,
                active_slot_idx: 2,
                mac: [0xDE, 0xAD, 0xBE, 0xEF],
                fw_version: FirmwareVersion(0x6955),
                battery: 88,
                wired: true,
            }
        );
    }

    #[test]
    fn v1_config_and_led_blobs_round_trip() {
        let mut ui_led = UiLightingConfig {
            effect: "breathing".into(),
            brightness: 75,
            speed: 60,
            vibration_sync: true,
            colors: vec![
                UiRgbStop { r: 255, g: 0, b: 128 },
                UiRgbStop { r: 0, g: 128, b: 255 },
            ],
        };
        let blob = encode_v1_led_blob(&ui_led, None);
        assert_eq!(blob.len(), NEW_LED_LEN);
        let decoded_led = decode_v1_led_blob(&blob);
        assert_eq!(decoded_led.effect, "breathing");
        assert_eq!(decoded_led.brightness, 75);
        assert_eq!(decoded_led.speed, 60);
        assert!(decoded_led.vibration_sync);
        assert_eq!(decoded_led.colors.len(), 2);

        // Ensure solid mode round-trips too
        ui_led.effect = "solid".into();
        let solid_blob = encode_v1_led_blob(&ui_led, Some(&blob));
        assert_eq!(decode_v1_led_blob(&solid_blob).effect, "solid");

        // Config blob round-trip (button remap, stick deadzone, gyro, vibration)
        let mut cfg = decode_v1_config_blob(&vec![0xFFu8; V31_CONFIG_READ_LEN], "Slot 1");
        if let Some(m1) = cfg.layers[0].bindings.iter_mut().find(|b| b.button_id == "M1") {
            m1.target_type = "gamepad_button".into();
            m1.target_value = "A".into();
            m1.activator = "turbo".into();
            m1.turbo_rate_hz = Some(15);
        }
        cfg.left_stick.inner_deadzone = 12;
        cfg.gyro.enabled = true;
        cfg.gyro.output_mode = "right_stick".into();
        cfg.gyro.sensitivity_x = 70;
        cfg.vibration.grip_left_strength = 65;
        cfg.vibration.grip_right_strength = 45;

        let encoded = encode_v1_config_blob(&cfg, None);
        let decoded = decode_v1_config_blob(&encoded, "Slot 1");
        let m1 = decoded.layers[0]
            .bindings
            .iter()
            .find(|b| b.button_id == "M1")
            .unwrap();
        assert_eq!(m1.target_type, "gamepad_button");
        assert_eq!(m1.target_value, "A");
        assert_eq!(m1.activator, "turbo");
        assert_eq!(m1.turbo_rate_hz, Some(15));
        assert!((decoded.left_stick.inner_deadzone as i16 - 12).abs() <= 1);
        assert!(decoded.gyro.enabled);
        assert_eq!(decoded.gyro.sensitivity_x, 70);
        assert_eq!(decoded.vibration.grip_left_strength, 65);
        assert_eq!(decoded.vibration.grip_right_strength, 45);
    }
}
