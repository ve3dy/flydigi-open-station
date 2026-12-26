//! JieLi AC6951D8 (SI audio/HD-rumble chip) HID OTA flasher (`37d7:2f09`, UsagePage `0xFFEF`, Usage `0x01`).
//! Byte-for-byte port of `FirmwareLibrary.JieliHidOtaProtocol` + `JieliHidOtaUpdater`.

use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use crate::protocol::crc::crc16_ccitt;
use std::time::{Duration, Instant};

pub const REPORT_LEN: usize = 64;
pub const REPORT_OUT_ID: u8 = 0xA1; // 161
pub const REPORT_IN_ID: u8 = 0xA2; // 162
pub const MAX_FRAGMENT_DATA: usize = 54;
pub const DEFAULT_CHUNK_SIZE: u16 = 256;

pub const CMD_START: u8 = 1;
pub const CMD_DATA: u8 = 2;
pub const CMD_VERIFY: u8 = 3;
pub const CMD_STATUS: u8 = 4;
pub const CMD_ABORT: u8 = 5;

pub const STATE_SUCCESS: u8 = 5;
pub const STATE_FAILED: u8 = 6;
pub const STATE_REBOOTING: u8 = 7;

#[derive(Debug, Clone)]
pub struct JieliImageInfo {
    pub len: usize,
    pub crc16_ccitt: u16,
}

pub fn inspect_jieli_image(raw: &[u8]) -> Result<JieliImageInfo> {
    if raw.is_empty() || raw.len() > u32::MAX as usize {
        return Err(FlydigiError::InvalidImage(
            "JieLi firmware image is empty or exceeds u32 length".into(),
        ));
    }
    Ok(JieliImageInfo {
        len: raw.len(),
        crc16_ccitt: crc16_ccitt(raw, 0x0000),
    })
}

pub fn build_start(file_size: u32, file_crc: u16, max_chunk: u16) -> [u8; REPORT_LEN] {
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_OUT_ID;
    r[1] = CMD_START;
    r[2..6].copy_from_slice(&file_size.to_le_bytes());
    r[6..8].copy_from_slice(&file_crc.to_le_bytes());
    r[8..10].copy_from_slice(&max_chunk.to_le_bytes());
    r
}

pub fn build_data(
    offset: u32,
    chunk_total: u16,
    is_last_in_chunk: bool,
    payload: &[u8],
) -> Result<[u8; REPORT_LEN]> {
    if payload.len() > MAX_FRAGMENT_DATA {
        return Err(FlydigiError::Protocol(format!(
            "JieLi fragment {} exceeds {MAX_FRAGMENT_DATA}",
            payload.len()
        )));
    }
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_OUT_ID;
    r[1] = CMD_DATA;
    r[2] = u8::from(is_last_in_chunk);
    r[3..5].copy_from_slice(&chunk_total.to_le_bytes());
    r[5..9].copy_from_slice(&offset.to_le_bytes());
    r[9] = payload.len() as u8;
    r[10..10 + payload.len()].copy_from_slice(payload);
    Ok(r)
}

pub fn build_simple(command: u8) -> [u8; REPORT_LEN] {
    let mut r = [0u8; REPORT_LEN];
    r[0] = REPORT_OUT_ID;
    r[1] = command;
    r
}

#[derive(Debug, Clone)]
pub struct JieliResponse {
    pub command: u8,
    pub status: u8,
    pub body: Vec<u8>,
}

pub fn parse_response(input: &[u8]) -> Option<JieliResponse> {
    let offset = if input.len() >= 65 && input[0] != REPORT_IN_ID && input[1] == REPORT_IN_ID {
        1
    } else {
        0
    };
    let slice = &input[offset..];
    if slice.len() < 3 || slice[0] != REPORT_IN_ID {
        return None;
    }
    let end = slice.len().min(REPORT_LEN);
    Some(JieliResponse {
        command: slice[1],
        status: slice[2],
        body: slice[3..end].to_vec(),
    })
}

#[derive(Debug, Clone)]
pub struct JieliConfig {
    pub chunk_size: u16,
    pub fragment_size: usize,
    pub response_timeout: Duration,
    pub verify_timeout: Duration,
    pub status_poll_interval: Duration,
}

impl Default for JieliConfig {
    fn default() -> Self {
        Self {
            chunk_size: DEFAULT_CHUNK_SIZE,
            fragment_size: MAX_FRAGMENT_DATA,
            response_timeout: Duration::from_secs(3),
            verify_timeout: Duration::from_secs(60),
            status_poll_interval: Duration::from_millis(200),
        }
    }
}

#[derive(Debug, Clone)]
pub struct JieliResult {
    pub bytes_sent: usize,
    pub crc16_ccitt: u16,
    pub accepted_chunk: usize,
    pub final_state: u8,
}

pub fn flash_jieli<T: HidTransport + ?Sized, F: FnMut(f64, &str)>(
    transport: &mut T,
    firmware: &[u8],
    cfg: &JieliConfig,
    mut on_progress: F,
) -> Result<JieliResult> {
    let info = inspect_jieli_image(firmware)?;
    on_progress(
        0.0,
        &format!(
            "JieLi OTA: {} bytes, CRC16-CCITT=0x{:04X}",
            info.len, info.crc16_ccitt
        ),
    );

    // 1. START
    let start_resp = send_receive(
        transport,
        &build_start(firmware.len() as u32, info.crc16_ccitt, cfg.chunk_size),
        CMD_START,
        cfg.response_timeout,
    )?;
    ensure_ok(&start_resp, "START")?;
    let dev_chunk = if start_resp.body.len() >= 3 {
        u16::from_le_bytes([start_resp.body[1], start_resp.body[2]])
    } else {
        cfg.chunk_size
    };
    let accepted_chunk = if dev_chunk == 0 {
        cfg.chunk_size as usize
    } else {
        dev_chunk.min(cfg.chunk_size) as usize
    };

    // 2. DATA fragments
    let res = (|| -> Result<u8> {
        let mut last_pct: i32 = -1;
        let mut offset = 0usize;
        while offset < firmware.len() {
            let chunk_len = accepted_chunk.min(firmware.len() - offset);
            let mut sub = 0usize;
            while sub < chunk_len {
                let frag_len = cfg.fragment_size.min(chunk_len - sub);
                let is_last = sub + frag_len >= chunk_len;
                let abs_off = offset + sub;
                let pkt = build_data(
                    abs_off as u32,
                    chunk_len as u16,
                    is_last,
                    &firmware[abs_off..abs_off + frag_len],
                )?;
                let resp = send_receive(transport, &pkt, CMD_DATA, cfg.response_timeout)?;
                ensure_ok(&resp, &format!("DATA off={abs_off}"))?;

                let ack_pos = if resp.body.len() >= 6 {
                    u32::from_le_bytes([resp.body[2], resp.body[3], resp.body[4], resp.body[5]])
                        as usize
                } else {
                    abs_off + frag_len
                };
                let pct = ((ack_pos * 100) / firmware.len()).min(100) as i32;
                if pct > last_pct {
                    last_pct = pct;
                    on_progress(
                        (pct as f64 * 0.9).min(90.0),
                        &format!("JieLi transfer: {ack_pos}/{} ({pct}%)", firmware.len()),
                    );
                }
                sub += frag_len;
            }
            offset += chunk_len;
        }

        // 3. VERIFY
        let _verify_resp = send_receive(
            transport,
            &build_simple(CMD_VERIFY),
            CMD_VERIFY,
            cfg.response_timeout,
        )?;
        on_progress(90.0, "JieLi VERIFY submitted; polling status");

        // 4. STATUS poll
        let start = Instant::now();
        while start.elapsed() < cfg.verify_timeout {
            let st = send_receive(
                transport,
                &build_simple(CMD_STATUS),
                CMD_STATUS,
                cfg.response_timeout,
            )?;
            let state = st.body.first().copied().unwrap_or(0);
            let err = st.body.get(1).copied().unwrap_or(0);
            let prog = st.body.get(2).copied().unwrap_or(0);
            on_progress(
                (90.0 + prog as f64 * 0.09).min(99.0),
                &format!("JieLi STATUS state={state}, err={err}, progress={prog}%"),
            );
            if state == STATE_SUCCESS || state == STATE_REBOOTING {
                on_progress(100.0, "JieLi OTA complete");
                return Ok(state);
            }
            if state == STATE_FAILED {
                return Err(FlydigiError::Protocol(format!(
                    "JieLi device reported OTA failure (err={err})"
                )));
            }
            std::thread::sleep(cfg.status_poll_interval);
        }
        Err(FlydigiError::Timeout("JieLi verify status timeout".into()))
    })();

    match res {
        Ok(final_state) => Ok(JieliResult {
            bytes_sent: firmware.len(),
            crc16_ccitt: info.crc16_ccitt,
            accepted_chunk,
            final_state,
        }),
        Err(e) => {
            let _ = transport.write_report(&build_simple(CMD_ABORT));
            Err(e)
        }
    }
}

fn send_receive<T: HidTransport + ?Sized>(
    transport: &mut T,
    packet: &[u8; REPORT_LEN],
    expected_cmd: u8,
    timeout: Duration,
) -> Result<JieliResponse> {
    transport.write_report(packet)?;
    let deadline = Instant::now() + timeout;
    let mut buf = [0u8; 128];
    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        if let Some(n) = transport.read_report(&mut buf, rem)?
            && let Some(resp) = parse_response(&buf[..n])
            && resp.command == expected_cmd
        {
            return Ok(resp);
        }
    }
    Err(FlydigiError::Timeout(format!(
        "JieLi command 0x{expected_cmd:02X}"
    )))
}

fn ensure_ok(resp: &JieliResponse, op: &str) -> Result<()> {
    if resp.status == 0 {
        Ok(())
    } else {
        let err = resp.body.first().copied().unwrap_or(0xFF);
        Err(FlydigiError::Protocol(format!(
            "JieLi {op} failed: status={}, err={err}",
            resp.status
        )))
    }
}
