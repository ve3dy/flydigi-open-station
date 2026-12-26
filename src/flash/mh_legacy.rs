//! Legacy MegaHunt MH2213 HID Feature-Report Bootloader (`0483:5720`).
//! Byte-for-byte port of `tool/mhtool/hid_boot_command.exe` (reverse-engineered from x86_64 disassembly).

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use crate::protocol::crc::crc32_mpeg2;

pub const REPORT_ADDR: u8 = 0x01;
pub const REPORT_DATA: u8 = 0x02;
pub const REPORT_FLAG: u8 = 0x03;
pub const REPORT_ERASE: u8 = 0x04;
pub const REPORT_REBOOT: u8 = 0x05;

pub const CHUNK_LEN: usize = 60; // 0x3C
pub const DATA_FEATURE_LEN: usize = 63; // 0x3F
pub const FLAG_MAGIC: u32 = 0xA5A5_A5A5;
pub const RETRIES: usize = 3;

#[derive(Debug, Clone)]
pub struct MhLegacyResult {
    pub bytes_written: usize,
    pub crc32_mpeg2: u32,
    pub verified: bool,
}

fn send_feature_retry<T: HidTransport + ?Sized>(transport: &mut T, buf: &[u8], op: &str) -> Result<()> {
    let mut last_err = None;
    for _ in 0..RETRIES {
        match transport.send_feature_report(buf) {
            Ok(_) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
    }
    Err(FlydigiError::Protocol(format!(
        "MH legacy {op} failed after {RETRIES} attempts: {}",
        last_err.map(|e| e.to_string()).unwrap_or_default()
    )))
}

fn get_feature_retry<T: HidTransport + ?Sized>(
    transport: &mut T,
    report_id: u8,
    len: usize,
    op: &str,
) -> Result<Vec<u8>> {
    let mut last_err = None;
    for _ in 0..RETRIES {
        match transport.get_feature_report(report_id, len) {
            Ok(data) => return Ok(data),
            Err(e) => last_err = Some(e),
        }
    }
    Err(FlydigiError::Protocol(format!(
        "MH legacy {op} failed after {RETRIES} attempts: {}",
        last_err.map(|e| e.to_string()).unwrap_or_default()
    )))
}

pub fn build_set_address(addr: u32) -> [u8; 9] {
    let mut buf = [0u8; 9];
    buf[0] = REPORT_ADDR;
    buf[1..5].copy_from_slice(&addr.to_le_bytes());
    buf
}

pub fn build_erase(size: u32) -> [u8; 5] {
    let mut buf = [0u8; 5];
    buf[0] = REPORT_ERASE;
    buf[1..5].copy_from_slice(&size.to_le_bytes());
    buf
}

pub fn build_data_chunk(chunk: &[u8]) -> Result<[u8; DATA_FEATURE_LEN]> {
    if chunk.len() > CHUNK_LEN {
        return Err(FlydigiError::Protocol(format!(
            "MH legacy chunk {} exceeds {CHUNK_LEN}",
            chunk.len()
        )));
    }
    let mut buf = [0u8; DATA_FEATURE_LEN];
    buf[0] = REPORT_DATA;
    buf[1] = chunk.len() as u8;
    buf[2] = 0x00;
    buf[3..3 + chunk.len()].copy_from_slice(chunk);
    Ok(buf)
}

pub fn build_flag(crc: u32, size: u32) -> [u8; 13] {
    let mut buf = [0u8; 13];
    buf[0] = REPORT_FLAG;
    buf[1..5].copy_from_slice(&FLAG_MAGIC.to_le_bytes());
    buf[5..9].copy_from_slice(&crc.to_le_bytes());
    buf[9..13].copy_from_slice(&size.to_le_bytes());
    buf
}

pub fn build_reboot() -> [u8; 5] {
    let mut buf = [0u8; 5];
    buf[0] = REPORT_REBOOT;
    buf[1..5].copy_from_slice(&FLAG_MAGIC.to_le_bytes());
    buf
}

/// Execute the full legacy MegaHunt `0483:5720` Erase -> Program -> Flag -> Verify -> Reboot sequence.
pub fn flash_mh_legacy<T: HidTransport + ?Sized, F: FnMut(f64, &str)>(
    transport: &mut T,
    raw_image: &[u8],
    reboot: bool,
    mut on_progress: F,
) -> Result<MhLegacyResult> {
    if raw_image.is_empty() || raw_image.len() > u32::MAX as usize {
        return Err(FlydigiError::InvalidImage(
            "MH legacy image length out of bounds".into(),
        ));
    }
    let size = raw_image.len() as u32;
    let expected_crc = crc32_mpeg2(raw_image);

    // 1. SetAddress(0) + Erase(size)
    on_progress(0.0, "MH legacy: setting address 0 and erasing flash");
    send_feature_retry(transport, &build_set_address(0), "set_address(0)")?;
    send_feature_retry(transport, &build_erase(size), "erase")?;

    // 2. Program chunks of 60 bytes
    let mut written: usize = 0;
    let mut last_pct: usize = 0;
    for chunk in raw_image.chunks(CHUNK_LEN) {
        let pkt = build_data_chunk(chunk)?;
        send_feature_retry(transport, &pkt, "program_chunk")?;
        written += chunk.len();
        let pct = (written * 50) / raw_image.len();
        if pct > last_pct {
            last_pct = pct;
            on_progress(pct as f64, &format!("Program: {written}/{size} bytes"));
        }
    }

    // 3. Write flag (0xA5A5A5A5, CRC32-MPEG2, size)
    let flag_pkt = build_flag(expected_crc, size);
    send_feature_retry(transport, &flag_pkt, "write_flag")?;
    on_progress(50.0, &format!("Program complete (CRC=0x{expected_crc:08X}); verifying"));

    // 4. Verify: SetAddress(0), read back every 60-byte chunk, verify byte-for-byte
    send_feature_retry(transport, &build_set_address(0), "verify set_address(0)")?;
    let mut verified: usize = 0;
    for (idx, chunk) in raw_image.chunks(CHUNK_LEN).enumerate() {
        let read_buf = get_feature_retry(transport, REPORT_DATA, DATA_FEATURE_LEN, "verify_read")?;
        if read_buf.len() < 3 + chunk.len() {
            return Err(FlydigiError::Protocol(format!(
                "MH legacy verify read short at chunk {idx}: got {} bytes",
                read_buf.len()
            )));
        }
        if &read_buf[3..3 + chunk.len()] != chunk {
            return Err(FlydigiError::Protocol(format!(
                "MH legacy verify mismatch at offset {}",
                idx * CHUNK_LEN
            )));
        }
        verified += chunk.len();
        let pct = 50 + (verified * 48) / raw_image.len();
        if pct > last_pct {
            last_pct = pct;
            on_progress(pct as f64, &format!("Verify: {verified}/{size} bytes"));
        }
    }

    // 5. Verify flag
    let read_flag = get_feature_retry(transport, REPORT_FLAG, 13, "verify_flag")?;
    if read_flag.len() < 13 || read_flag[1..13] != flag_pkt[1..13] {
        return Err(FlydigiError::Protocol(format!(
            "MH legacy flag verification mismatch: got {:02x?}, expected {:02x?}",
            read_flag, flag_pkt
        )));
    }
    on_progress(98.0, "Verify complete; rebooting");

    // 6. Reboot
    if reboot {
        send_feature_retry(transport, &build_reboot(), "reboot")?;
    }
    on_progress(100.0, "MH legacy update complete");

    Ok(MhLegacyResult {
        bytes_written: raw_image.len(),
        crc32_mpeg2: expected_crc,
        verified: true,
    })
}
