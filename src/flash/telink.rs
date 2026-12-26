//! Telink TLSR8208 HID OTA flasher for both Controller RF (`0xFFEF`) and 2.4 GHz Dongle (`0xFFEE`).
//! Byte-for-byte port of `FirmwareLibrary.HidUpdater`.

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use crate::protocol::crc::crc16_modbus;
use std::time::{Duration, Instant};

pub const REPORT_ID: u8 = 0x05;
pub const REPORT_LEN: usize = 64;
pub const TELINK_MAGIC: [u8; 4] = *b"KNLT";

#[derive(Debug, Clone)]
pub struct TelinkImageInfo {
    pub file_len: usize,
    pub declared_size: usize,
    pub header_version: u32,
    pub trailing_crc: u32,
}

/// Validate a Telink TLSR8208 firmware binary (`OTA_K6_Dongle_*.bin`, `OTA_K6_Gamepad8208_*.bin`)
/// and return the padded transfer buffer (`declared_size + 16` bytes of `0xFF`).
pub fn prepare_telink_image(raw: &[u8]) -> Result<(Vec<u8>, TelinkImageInfo)> {
    if raw.len() < 32 {
        return Err(FlydigiError::InvalidImage(
            "Telink image shorter than 32-byte header".into(),
        ));
    }
    if raw[8..12] != TELINK_MAGIC {
        return Err(FlydigiError::InvalidImage(format!(
            "Telink image missing KNLT magic at offset 8 (got {:02X?})",
            &raw[8..12]
        )));
    }
    let declared_size = u32::from_le_bytes([raw[24], raw[25], raw[26], raw[27]]) as usize;
    if declared_size < 28 || declared_size > raw.len() {
        return Err(FlydigiError::InvalidImage(format!(
            "Telink declared size {declared_size} out of bounds for file length {}",
            raw.len()
        )));
    }
    let trailing_crc = u32::from_le_bytes([
        raw[declared_size - 4],
        raw[declared_size - 3],
        raw[declared_size - 2],
        raw[declared_size - 1],
    ]);
    if trailing_crc == 0 || trailing_crc == u32::MAX {
        return Err(FlydigiError::InvalidImage(format!(
            "Telink image trailing CRC invalid: 0x{trailing_crc:08X}"
        )));
    }
    let header_version = u32::from_le_bytes([raw[2], raw[3], raw[4], raw[5]]);

    let mut padded = Vec::with_capacity(declared_size + 16);
    padded.extend_from_slice(&raw[..declared_size]);
    padded.resize(declared_size + 16, 0xFF);

    Ok((
        padded,
        TelinkImageInfo {
            file_len: raw.len(),
            declared_size,
            header_version,
            trailing_crc,
        },
    ))
}

pub fn build_start_report() -> [u8; REPORT_LEN] {
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_ID;
    r[1] = 0x02;
    r[2] = 0x02; // payload len
    r[3] = 0x00;
    r[4] = 0x01; // Telink OTA_START (0xFF01)
    r[5] = 0xFF;
    r
}

/// Build a 20-byte Telink OTA data sub-packet: `[idx_le16, data[16], crc16_modbus_le16]`.
pub fn build_subpacket(ota_index: u16, block16: &[u8; 16]) -> [u8; 20] {
    let mut sub = [0u8; 20];
    sub[0..2].copy_from_slice(&ota_index.to_le_bytes());
    sub[2..18].copy_from_slice(block16);
    let crc = crc16_modbus(&sub[0..18]);
    sub[18..20].copy_from_slice(&crc.to_le_bytes());
    sub
}

pub fn build_data_report(subpackets: &[[u8; 20]]) -> [u8; REPORT_LEN] {
    assert!(!subpackets.is_empty() && subpackets.len() <= 3);
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_ID;
    r[1] = 0x02;
    r[2] = (subpackets.len() * 20) as u8;
    r[3] = 0x00;
    for (i, sp) in subpackets.iter().enumerate() {
        r[4 + i * 20..4 + (i + 1) * 20].copy_from_slice(sp);
    }
    r
}

pub fn build_end_report(last_index: u16) -> [u8; REPORT_LEN] {
    let check = last_index.wrapping_neg(); // (ushort)(65535 - num3 + 1)
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_ID;
    r[1] = 0x02;
    r[2] = 0x06;
    r[3] = 0x00;
    r[4] = 0x02; // Telink OTA_END (0xFF02)
    r[5] = 0xFF;
    r[6..8].copy_from_slice(&last_index.to_le_bytes());
    r[8..10].copy_from_slice(&check.to_le_bytes());
    r
}

#[derive(Debug, Clone)]
pub struct TelinkResult {
    pub packets_sent: usize,
    pub blocks_sent: u16,
    pub declared_size: usize,
}

/// Execute Telink HID OTA on an opened `0xFFEF` (RF) or `0xFFEE` (Dongle) transport.
pub fn flash_telink<T: HidTransport + ?Sized, F: FnMut(f64, &str)>(
    transport: &mut T,
    padded: &[u8],
    declared_size: usize,
    ack_timeout: Duration,
    mut on_progress: F,
) -> Result<TelinkResult> {
    if padded.len() < declared_size + 16 {
        return Err(FlydigiError::InvalidImage(
            "Telink padded buffer missing 16-byte 0xFF tail".into(),
        ));
    }

    transport.drain()?;

    // 1. Send OTA Start & await ACK
    on_progress(0.0, "Telink OTA: sending START");
    transport.write_report(&build_start_report())?;
    wait_telink_ack(transport, ack_timeout, "START")?;

    // 2. Stream up to 3 x 20-byte sub-packets per HID report (stop-and-wait per HidUpdater.cs)
    let mut ota_index: u16 = 0;
    let mut packets_sent: usize = 1;
    let mut last_pct: usize = 0;

    loop {
        let mut batch: Vec<[u8; 20]> = Vec::with_capacity(3);
        for _ in 0..3 {
            let offset = (ota_index as usize) * 16;
            // Exact termination condition from HidUpdater.cs:190:
            // increment happens before check; if (ota_index * 16 >= source_bin_size + 16) { ota_index--; break; }
            let next_offset = (ota_index as usize + 1) * 16;
            if next_offset >= declared_size + 16 {
                break;
            }
            let mut block = [0xFFu8; 16];
            block.copy_from_slice(&padded[offset..offset + 16]);
            batch.push(build_subpacket(ota_index, &block));
            ota_index = ota_index
                .checked_add(1)
                .ok_or_else(|| FlydigiError::InvalidImage("Telink image exceeds 65535 blocks".into()))?;
        }

        if batch.is_empty() {
            break;
        }

        let report = build_data_report(&batch);
        transport.write_report(&report)?;
        packets_sent += 1;

        let pct = ((ota_index as usize * 16 * 100) / declared_size).min(99);
        if pct > last_pct {
            last_pct = pct;
            on_progress(
                pct as f64,
                &format!("Telink OTA: block {ota_index} ({pct}%)"),
            );
        }

        wait_telink_ack(transport, ack_timeout, "DATA")?;
    }

    // 3. Send OTA End
    let last_idx = ota_index.saturating_sub(1);
    transport.write_report(&build_end_report(last_idx))?;
    packets_sent += 1;

    // Best-effort wait for final status report (05 02 03 00 06 FF 00); device may reboot quickly.
    let mut scratch = [0u8; 64];
    if let Ok(Some(n)) = transport.read_report(&mut scratch, Duration::from_millis(500)) {
        check_telink_status_reply(&scratch[..n])?;
    }

    on_progress(100.0, "Telink OTA complete");
    Ok(TelinkResult {
        packets_sent,
        blocks_sent: ota_index,
        declared_size,
    })
}

fn wait_telink_ack<T: HidTransport + ?Sized>(
    transport: &mut T,
    timeout: Duration,
    stage: &str,
) -> Result<()> {
    let deadline = Instant::now() + timeout;
    let mut buf = [0u8; 64];
    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        if let Some(n) = transport.read_report(&mut buf, rem)?
            && n > 0
        {
            if buf[0] != REPORT_ID {
                return Err(FlydigiError::Protocol(format!(
                    "Telink {stage}: unexpected report ID 0x{:02X}",
                    buf[0]
                )));
            }
            check_telink_status_reply(&buf[..n])?;
            return Ok(());
        }
    }
    Err(FlydigiError::Timeout(format!(
        "Telink OTA ACK timeout during {stage}"
    )))
}

fn check_telink_status_reply(buf: &[u8]) -> Result<()> {
    if buf.len() >= 7
        && buf[0] == REPORT_ID
        && buf[1] == 0x02
        && buf[2] == 0x03
        && buf[3] == 0x00
        && buf[4] == 0x06
        && buf[5] == 0xFF
        && buf[6] != 0
    {
        return Err(FlydigiError::Protocol(format!(
            "Telink OTA failed with device error code 0x{:02X}",
            buf[6]
        )));
    }
    Ok(())
}
