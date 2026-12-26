//! MegaHunt MH2213 K6UP HID OTA flasher (`37d7:2f05`, UsagePage `0xFFEF`, Report ID `0x05`).
//! Byte-for-byte port of `FirmwareLibrary.MhHidOtaProtocol` + `MhHidOtaUpdater`.

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::{Duration, Instant};

pub const REPORT_ID: u8 = 0x05;
pub const REPORT_LEN: usize = 64;
pub const MAGIC: [u8; 4] = *b"K6UP";
pub const PROTOCOL_VERSION: u8 = 1;
pub const MAX_DATA_LEN: usize = 50;

pub const CMD_HELLO: u8 = 1;
pub const CMD_BEGIN: u8 = 2;
pub const CMD_DATA: u8 = 3;
pub const CMD_END: u8 = 4;
pub const CMD_STATUS: u8 = 5;
pub const CMD_ABORT: u8 = 6;
pub const CMD_RESET: u8 = 7;

pub const STATUS_OK: u8 = 0;
pub const STATUS_BAD_OFFSET: u8 = 6;
pub const STATUS_BUSY: u8 = 9;

pub const MH_APP_BASE: u64 = 0x0800_5000;
pub const MH_SRAM_START: u32 = 0x2000_0000;
pub const MH_SRAM_END: u32 = 0x2001_0000;

#[derive(Debug, Clone)]
pub struct MhImageInfo {
    pub raw_len: usize,
    pub padded_len: usize,
    pub initial_sp: u32,
    pub reset_vector: u32,
    pub crc32_mpeg2: u32,
}

/// Validate and 4-byte-align (with `0xFF`) an MH2213 APP firmware image.
pub fn prepare_mh_image(raw: &[u8], file_name: Option<&str>) -> Result<(Vec<u8>, MhImageInfo)> {
    if let Some(name) = file_name {
        let stem = Path::new(name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(name);
        let upper = stem.to_ascii_uppercase();
        if upper.contains("_ALL_") || upper.ends_with("_ALL") {
            return Err(FlydigiError::InvalidImage(
                "MH2213 HID OTA only accepts APP images; *_ALL_* images include the bootloader"
                    .into(),
            ));
        }
    }
    if raw.len() < 8 {
        return Err(FlydigiError::InvalidImage(
            "MH2213 image must contain at least an 8-byte Cortex-M vector table".into(),
        ));
    }

    let initial_sp = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);
    let reset_vector = u32::from_le_bytes([raw[4], raw[5], raw[6], raw[7]]);
    if !(MH_SRAM_START..MH_SRAM_END).contains(&initial_sp) {
        return Err(FlydigiError::InvalidImage(format!(
            "invalid MH2213 initial SP 0x{initial_sp:08X} (expected 0x20000000..0x20010000)"
        )));
    }

    let mut padded = raw.to_vec();
    let pad = (4 - (padded.len() % 4)) % 4;
    padded.resize(padded.len() + pad, 0xFF);

    let reset_addr = (reset_vector & !1) as u64;
    let app_end = MH_APP_BASE + padded.len() as u64;
    if (reset_vector & 1) == 0 || reset_addr < MH_APP_BASE || reset_addr >= app_end {
        return Err(FlydigiError::InvalidImage(format!(
            "invalid MH2213 reset vector 0x{reset_vector:08X} (expected Thumb address in 0x{MH_APP_BASE:08X}..0x{app_end:08X})"
        )));
    }

    let crc32_mpeg2 = crate::protocol::crc::crc32_mpeg2(raw);
    let info = MhImageInfo {
        raw_len: raw.len(),
        padded_len: padded.len(),
        initial_sp,
        reset_vector,
        crc32_mpeg2,
    };
    Ok((padded, info))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct K6upResponse {
    pub command: u8,
    pub sequence: u16,
    pub status: u8,
    pub state: u8,
    pub expected_length: u32,
    pub received_length: u32,
    pub image_crc: u32,
    pub last_error: u8,
    pub app_base: u32,
    pub app_end: u32,
    pub backup_base: u32,
    pub backup_end: u32,
    pub max_chunk: u16,
    pub protocol_version: u8,
}

pub fn status_name(status: u8) -> &'static str {
    match status {
        0 => "OK",
        1 => "BAD_REPORT",
        2 => "BAD_MAGIC",
        3 => "BAD_CMD",
        4 => "BAD_STATE",
        5 => "BAD_LEN",
        6 => "BAD_OFFSET",
        7 => "FLASH_ERR",
        8 => "VERIFY_ERR",
        9 => "BUSY",
        _ => "UNKNOWN",
    }
}

pub fn build_command(command: u8, sequence: u16, payload: &[u8]) -> Result<[u8; REPORT_LEN]> {
    if payload.len() > 56 {
        return Err(FlydigiError::Protocol(format!(
            "K6UP payload {} exceeds 56 bytes",
            payload.len()
        )));
    }
    let mut report = [0u8; REPORT_LEN];
    report[0] = REPORT_ID;
    report[1..5].copy_from_slice(&MAGIC);
    report[5] = command;
    report[6..8].copy_from_slice(&sequence.to_le_bytes());
    report[8..8 + payload.len()].copy_from_slice(payload);
    Ok(report)
}

pub fn build_data(sequence: u16, offset: u32, data: &[u8]) -> Result<[u8; REPORT_LEN]> {
    if data.is_empty() || data.len() > MAX_DATA_LEN || (data.len() & 1) != 0 {
        return Err(FlydigiError::Protocol(format!(
            "K6UP DATA length {} must be even and in 1..={MAX_DATA_LEN}",
            data.len()
        )));
    }
    let mut report = build_command(CMD_DATA, sequence, &[])?;
    report[8..12].copy_from_slice(&offset.to_le_bytes());
    report[12..14].copy_from_slice(&(data.len() as u16).to_le_bytes());
    report[14..14 + data.len()].copy_from_slice(data);
    Ok(report)
}

pub fn parse_response(input: &[u8]) -> Option<K6upResponse> {
    let mut buf = [0u8; REPORT_LEN];
    if input.len() >= REPORT_LEN && input[0] == REPORT_ID && input[1..5] == MAGIC {
        buf.copy_from_slice(&input[..REPORT_LEN]);
    } else if input.len() >= REPORT_LEN + 1
        && input[0] == 0
        && input[1] == REPORT_ID
        && input[2..6] == MAGIC
    {
        buf.copy_from_slice(&input[1..1 + REPORT_LEN]);
    } else if input.len() >= REPORT_LEN - 1 && input[0..4] == MAGIC {
        buf[0] = REPORT_ID;
        buf[1..REPORT_LEN].copy_from_slice(&input[..REPORT_LEN - 1]);
    } else {
        return None;
    }

    Some(K6upResponse {
        command: buf[5],
        sequence: u16::from_le_bytes([buf[6], buf[7]]),
        status: buf[8],
        state: buf[9],
        expected_length: u32::from_le_bytes([buf[10], buf[11], buf[12], buf[13]]),
        received_length: u32::from_le_bytes([buf[14], buf[15], buf[16], buf[17]]),
        image_crc: u32::from_le_bytes([buf[18], buf[19], buf[20], buf[21]]),
        last_error: buf[22],
        app_base: u32::from_le_bytes([buf[24], buf[25], buf[26], buf[27]]),
        app_end: u32::from_le_bytes([buf[28], buf[29], buf[30], buf[31]]),
        backup_base: u32::from_le_bytes([buf[32], buf[33], buf[34], buf[35]]),
        backup_end: u32::from_le_bytes([buf[36], buf[37], buf[38], buf[39]]),
        max_chunk: u16::from_le_bytes([buf[40], buf[41]]),
        protocol_version: buf[42],
    })
}

#[derive(Debug, Clone)]
pub struct K6upConfig {
    pub response_timeout: Duration,
    pub begin_timeout: Duration,
    pub end_timeout: Duration,
    pub reset_timeout: Duration,
    pub data_stall_timeout: Duration,
    pub data_window_chunks: usize,
    pub reset_after_update: bool,
}

impl Default for K6upConfig {
    fn default() -> Self {
        Self {
            response_timeout: Duration::from_secs(3),
            begin_timeout: Duration::from_secs(10),
            end_timeout: Duration::from_secs(10),
            reset_timeout: Duration::from_secs(3),
            data_stall_timeout: Duration::from_secs(5),
            data_window_chunks: 128,
            reset_after_update: true,
        }
    }
}

#[derive(Debug, Clone)]
pub struct K6upResult {
    pub image_len: usize,
    pub device_crc: u32,
    pub max_chunk: usize,
    pub reset_sent: bool,
}

/// Execute the complete K6UP HID OTA protocol on an already-opened `37d7:2f05` transport.
pub fn flash_k6up<T: HidTransport + ?Sized, F: FnMut(f64, &str)>(
    transport: &mut T,
    padded_image: &[u8],
    cfg: &K6upConfig,
    mut on_progress: F,
) -> Result<K6upResult> {
    if padded_image.is_empty() || padded_image.len() > u32::MAX as usize {
        return Err(FlydigiError::InvalidImage(
            "K6UP image length out of bounds".into(),
        ));
    }
    if (padded_image.len() % 4) != 0 {
        return Err(FlydigiError::InvalidImage(
            "K6UP image must be 4-byte aligned".into(),
        ));
    }

    let mut seq: u16 = 0;
    let next_seq = |s: &mut u16| -> u16 {
        let cur = *s;
        *s = s.wrapping_add(1);
        cur
    };

    // 1. HELLO
    let hello = send_command(
        transport,
        CMD_HELLO,
        &mut seq,
        &[],
        cfg.response_timeout,
    )?;
    ensure_ok(&hello, "HELLO")?;
    if hello.protocol_version != PROTOCOL_VERSION {
        return Err(FlydigiError::Protocol(format!(
            "unsupported K6UP protocol version {} (expected {PROTOCOL_VERSION})",
            hello.protocol_version
        )));
    }
    let max_chunk = hello.max_chunk as usize;
    if !(2..=MAX_DATA_LEN).contains(&max_chunk) || (max_chunk & 1) != 0 {
        return Err(FlydigiError::Protocol(format!(
            "invalid K6UP max_chunk={max_chunk}"
        )));
    }
    validate_capacity(&hello, padded_image.len())?;
    on_progress(
        5.0,
        &format!(
            "K6UP HELLO ok: proto={}, max_chunk={}, app=0x{:08X}..0x{:08X}",
            hello.protocol_version, max_chunk, hello.app_base, hello.app_end
        ),
    );

    // 2. BEGIN
    let len_bytes = (padded_image.len() as u32).to_le_bytes();
    let begin_res = send_command(
        transport,
        CMD_BEGIN,
        &mut seq,
        &len_bytes,
        cfg.begin_timeout,
    );
    if let Err(e) = begin_res.and_then(|r| ensure_ok(&r, "BEGIN")) {
        try_abort(transport, &mut seq);
        return Err(e);
    }
    on_progress(10.0, "K6UP BEGIN accepted");

    // 3. DATA (sliding window + STATUS reconciliation)
    if let Err(e) = send_data_stream(transport, padded_image, max_chunk, cfg, &mut seq, &mut on_progress) {
        try_abort(transport, &mut seq);
        return Err(e);
    }

    // 4. END
    let end_resp = match send_command(transport, CMD_END, &mut seq, &[], cfg.end_timeout) {
        Ok(r) => r,
        Err(e) => return Err(e),
    };
    if let Err(e) = ensure_ok(&end_resp, "END") {
        try_abort(transport, &mut seq);
        return Err(e);
    }
    if end_resp.expected_length != padded_image.len() as u32
        || end_resp.received_length != padded_image.len() as u32
    {
        try_abort(transport, &mut seq);
        return Err(FlydigiError::Protocol(format!(
            "K6UP END length mismatch: expected={}, received={}, host={}",
            end_resp.expected_length,
            end_resp.received_length,
            padded_image.len()
        )));
    }
    on_progress(
        95.0,
        &format!("K6UP END verified: CRC=0x{:08X}", end_resp.image_crc),
    );

    // 5. RESET (device may immediately disconnect before replying; treat BrokenPipe/timeout after write as reset)
    let mut reset_sent = false;
    if cfg.reset_after_update {
        let rseq = next_seq(&mut seq);
        let report = build_command(CMD_RESET, rseq, &[])?;
        transport.write_report(&report)?;
        reset_sent = true;
        // Best-effort read of RESET ACK; disconnection while rebooting is expected.
        let deadline = Instant::now() + cfg.reset_timeout;
        let mut buf = [0u8; 64];
        while Instant::now() < deadline {
            let rem = deadline.saturating_duration_since(Instant::now());
            match transport.read_report(&mut buf, rem) {
                Ok(Some(n)) => {
                    if let Some(resp) = parse_response(&buf[..n])
                        && resp.command == CMD_RESET
                        && resp.sequence == rseq
                    {
                        ensure_ok(&resp, "RESET")?;
                        break;
                    }
                }
                Ok(None) => break,
                Err(FlydigiError::Io(_)) => break,
                Err(e) => return Err(e),
            }
        }
        on_progress(98.0, "K6UP RESET sent; controller rebooting");
    }

    Ok(K6upResult {
        image_len: padded_image.len(),
        device_crc: end_resp.image_crc,
        max_chunk,
        reset_sent,
    })
}

fn validate_capacity(hello: &K6upResponse, image_len: usize) -> Result<()> {
    if hello.app_base != 0 && hello.app_end >= hello.app_base {
        let cap = (hello.app_end as u64 - hello.app_base as u64) + 1;
        if (image_len as u64) > cap {
            return Err(FlydigiError::InvalidImage(format!(
                "image ({image_len} bytes) exceeds APP range ({cap} bytes)"
            )));
        }
    }
    if hello.backup_base != 0 && hello.backup_end >= hello.backup_base {
        let cap = (hello.backup_end as u64 - hello.backup_base as u64) + 1;
        if (image_len as u64) > cap {
            return Err(FlydigiError::InvalidImage(format!(
                "image ({image_len} bytes) exceeds BACKUP range ({cap} bytes)"
            )));
        }
    }
    Ok(())
}

fn send_data_stream<T: HidTransport + ?Sized, F: FnMut(f64, &str)>(
    transport: &mut T,
    image: &[u8],
    chunk_size: usize,
    cfg: &K6upConfig,
    seq: &mut u16,
    on_progress: &mut F,
) -> Result<()> {
    let total = image.len();
    let window_bytes = chunk_size * cfg.data_window_chunks;
    let mut sent: usize = 0;
    let mut highest_sent: usize = 0;
    let mut device_acked: usize = 0;
    let mut need_status = false;
    let mut last_activity = Instant::now();
    let mut used_seqs: HashSet<u16> = HashSet::new();
    let mut seq_ends: HashMap<u16, usize> = HashMap::new();
    let mut last_pct: usize = 10;
    let mut scratch = [0u8; 64];

    while device_acked < total || sent < total {
        if need_status || sent >= total || sent.saturating_sub(device_acked) >= window_bytes {
            let st = send_status_with_retry(transport, seq, cfg)?;
            ensure_ok(&st, "STATUS")?;
            let rec = st.received_length as usize;
            if rec > total || rec > highest_sent {
                return Err(FlydigiError::Protocol(format!(
                    "STATUS received_length={rec} exceeds total={total}/highest_sent={highest_sent}"
                )));
            }
            if rec > device_acked {
                last_activity = Instant::now();
            }
            device_acked = rec;
            sent = rec;
            seq_ends.retain(|_, end| *end > rec);
            need_status = false;
            if device_acked >= total && sent >= total {
                break;
            }
            if last_activity.elapsed() > cfg.data_stall_timeout {
                return Err(FlydigiError::Timeout(format!(
                    "K6UP DATA stalled at {device_acked}/{total}"
                )));
            }
            continue;
        }

        let chunk_len = chunk_size.min(total - sent);
        let s = *seq;
        *seq = seq.wrapping_add(1);
        if !used_seqs.insert(s) {
            return Err(FlydigiError::Protocol(
                "K6UP DATA sequence space exhausted".into(),
            ));
        }
        let report = build_data(s, sent as u32, &image[sent..sent + chunk_len])?;
        transport.write_report(&report)?;
        sent += chunk_len;
        highest_sent = highest_sent.max(sent);
        seq_ends.insert(s, sent);

        let pct = 10 + ((sent * 80) / total).min(80);
        if pct > last_pct {
            last_pct = pct;
            on_progress(pct as f64, &format!("Transferring {sent}/{total} bytes"));
        }

        if let Some(n) = transport.read_report(&mut scratch, Duration::from_millis(1))?
            && let Some(resp) = parse_response(&scratch[..n])
            && resp.command == CMD_DATA
        {
            let rec = resp.received_length as usize;
            if rec <= total && rec <= highest_sent {
                match resp.status {
                    STATUS_OK => {
                        if rec >= device_acked && rec <= sent {
                            if rec > device_acked {
                                device_acked = rec;
                                last_activity = Instant::now();
                            }
                            seq_ends.retain(|_, end| *end > rec);
                        }
                    }
                    STATUS_BUSY | STATUS_BAD_OFFSET => {
                        if rec <= sent {
                            if rec > device_acked {
                                last_activity = Instant::now();
                            }
                            device_acked = rec;
                            sent = rec;
                            seq_ends.clear();
                            need_status = true;
                        }
                    }
                    _ => return Err(device_error("DATA", &resp)),
                }
            }
        }

        if last_activity.elapsed() > cfg.data_stall_timeout {
            return Err(FlydigiError::Timeout(format!(
                "K6UP DATA stalled at {device_acked}/{total}"
            )));
        }
    }

    on_progress(90.0, &format!("K6UP DATA complete ({total} bytes)"));
    Ok(())
}

fn send_status_with_retry<T: HidTransport + ?Sized>(
    transport: &mut T,
    seq: &mut u16,
    cfg: &K6upConfig,
) -> Result<K6upResponse> {
    let start = Instant::now();
    let mut last_busy: Option<K6upResponse> = None;
    while start.elapsed() < cfg.data_stall_timeout {
        let resp = send_command(transport, CMD_STATUS, seq, &[], cfg.response_timeout)?;
        if resp.status != STATUS_BUSY {
            return Ok(resp);
        }
        last_busy = Some(resp);
        let sleep_ms = ((start.elapsed().as_millis() / 10) as u64).clamp(2, 25);
        std::thread::sleep(Duration::from_millis(sleep_ms));
    }
    if let Some(r) = last_busy {
        return Err(device_error("STATUS", &r));
    }
    Err(FlydigiError::Timeout("K6UP STATUS BUSY timeout".into()))
}

fn send_command<T: HidTransport + ?Sized>(
    transport: &mut T,
    command: u8,
    seq: &mut u16,
    payload: &[u8],
    timeout: Duration,
) -> Result<K6upResponse> {
    let s = *seq;
    *seq = seq.wrapping_add(1);
    let report = build_command(command, s, payload)?;
    transport.write_report(&report)?;
    let deadline = Instant::now() + timeout;
    let mut buf = [0u8; 64];
    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        if let Some(n) = transport.read_report(&mut buf, rem)?
            && let Some(resp) = parse_response(&buf[..n])
            && resp.command == command
            && resp.sequence == s
        {
            return Ok(resp);
        }
    }
    Err(FlydigiError::Timeout(format!(
        "K6UP command 0x{command:02X} (seq={s})"
    )))
}

fn try_abort<T: HidTransport + ?Sized>(transport: &mut T, seq: &mut u16) {
    let s = *seq;
    *seq = seq.wrapping_add(1);
    if let Ok(report) = build_command(CMD_ABORT, s, &[]) {
        let _ = transport.write_report(&report);
    }
}

fn ensure_ok(resp: &K6upResponse, op: &str) -> Result<()> {
    if resp.status == STATUS_OK {
        Ok(())
    } else {
        Err(device_error(op, resp))
    }
}

fn device_error(op: &str, resp: &K6upResponse) -> FlydigiError {
    FlydigiError::Protocol(format!(
        "K6UP {op} rejected: {} (0x{:02X}), state=0x{:02X}, received={}/{}, last_error=0x{:02X}",
        status_name(resp.status),
        resp.status,
        resp.state,
        resp.received_length,
        resp.expected_length,
        resp.last_error
    ))
}
