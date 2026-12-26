use crate::error::{FlydigiError, Result};
use crate::hid::HidTransport;
use crate::protocol::crc::crc32_ieee;
use crate::protocol::global_config::{GlobalConfig, GlobalField};
use crate::protocol::lighting::{LightingConfig, decode_lighting_ram, encode_lighting_ram};
use crate::protocol::mapping::{MappingConfig, decode_mapping_ram, encode_mapping_ram};
use crate::protocol::motor::{
    K6RealtimeSample, MotorArea, MotorRamState, MotorTarget, build_realtime_haptics_body,
};
use crate::protocol::{
    Gpa6Client, SlotStatus, build_gpa6_body, parse_gpa6_reply, wrap_gpa6_report,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const RAM_ID_GLOBAL: u8 = 1;
pub const RAM_ID_LIGHTING: u8 = 4;
pub const RAM_ID_MAPPING: u8 = 5;
pub const RAM_ID_MOTORS: u8 = 6;

const A4_SUB_FULL_BEGIN: u8 = 0;
const A4_SUB_FULL_CHUNK: u8 = 1;
const A4_SUB_COMMIT: u8 = 2;
const A4_SUB_ABORT: u8 = 3;
const A4_SUB_DELTA_BEGIN: u8 = 16;
const A4_SUB_DELTA_SPLICE: u8 = 17;
const A4_CHUNK_SIZE: usize = 16;
const A4_DELTA_MAX_INSERT: usize = 21;
const A4_DELTA_RATIO_MAX: f64 = 0.7;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RamQueryInfo {
    pub status: u8,
    pub ram_id: u8,
    pub active_slot: u8,
    pub data_len: u16,
    pub crc32: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RamCommitAck {
    pub status: u8,
    pub ram_id: u8,
    pub active_slot: u8,
    pub final_len: u16,
    pub final_crc32: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum ResetTarget {
    User0 = 0,
    User1 = 1,
    User2 = 2,
    User3 = 3,
    Global = 128,
    Factory = 129,
    All = 255,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct LcdSettings {
    pub schema_version: u8,
    pub valid: bool,
    pub default_animation_enabled: bool,
    pub status_bar_resident: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThirdPartyStatus {
    pub active: bool,
    pub allow_thirdparty: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrivateInputReport {
    pub joystick_lx: i16,
    pub joystick_ly: i16,
    pub joystick_rx: i16,
    pub joystick_ry: i16,
    pub buttons_raw: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FirmwareEvent {
    SlotChanged {
        new_slot_id: u8,
    },
    CalBegin,
    CalEnd,
    StickLReady,
    StickRReady,
    TrigLReady,
    TrigRReady,
    KeyDown {
        key: Option<String>,
        raw_name: String,
    },
    KeyUp {
        key: Option<String>,
        raw_name: String,
    },
    PairCleared,
    MacroRecStart {
        source_key: String,
    },
    MacroRecFinish,
    Unknown {
        raw: String,
    },
}

#[derive(Debug, Clone)]
struct DeltaSplice {
    offset: usize,
    delete_len: usize,
    insert_bytes: Vec<u8>,
}

#[derive(Debug, Clone, Copy)]
struct MatchSpan {
    previous: usize,
    target: usize,
    size: usize,
}

fn find_longest_match(
    prev: &[u8],
    target_positions: &HashMap<u8, Vec<usize>>,
    p_lo: usize,
    p_hi: usize,
    t_lo: usize,
    t_hi: usize,
) -> MatchSpan {
    let mut best = MatchSpan {
        previous: p_lo,
        target: t_lo,
        size: 0,
    };
    let mut prev_run: HashMap<usize, usize> = HashMap::new();
    for (a, &byte) in prev.iter().enumerate().take(p_hi).skip(p_lo) {
        let mut next_run: HashMap<usize, usize> = HashMap::new();
        if let Some(positions) = target_positions.get(&byte) {
            for &h in positions {
                if h < t_lo {
                    continue;
                }
                if h >= t_hi {
                    break;
                }
                let run = h
                    .checked_sub(1)
                    .and_then(|k| prev_run.get(&k).copied())
                    .unwrap_or(0)
                    + 1;
                next_run.insert(h, run);
                if run > best.size {
                    best = MatchSpan {
                        previous: a + 1 - run,
                        target: h + 1 - run,
                        size: run,
                    };
                }
            }
        }
        prev_run = next_run;
    }
    best
}

fn compute_delta_splices(prev: &[u8], target: &[u8]) -> Option<Vec<DeltaSplice>> {
    let mut target_positions: HashMap<u8, Vec<usize>> = HashMap::new();
    for (idx, &b) in target.iter().enumerate() {
        target_positions.entry(b).or_default().push(idx);
    }

    let mut matches: Vec<MatchSpan> = Vec::new();
    let mut stack = vec![(0usize, prev.len(), 0usize, target.len())];
    while let Some((p_lo, p_hi, t_lo, t_hi)) = stack.pop() {
        let m = find_longest_match(prev, &target_positions, p_lo, p_hi, t_lo, t_hi);
        if m.size == 0 {
            continue;
        }
        matches.push(m);
        if p_lo < m.previous && t_lo < m.target {
            stack.push((p_lo, m.previous, t_lo, m.target));
        }
        let p_end = m.previous + m.size;
        let t_end = m.target + m.size;
        if p_end < p_hi && t_end < t_hi {
            stack.push((p_end, p_hi, t_end, t_hi));
        }
    }

    matches.sort_by_key(|m| (m.previous, m.target));
    let mut merged: Vec<MatchSpan> = Vec::new();
    for m in matches {
        if let Some(last) = merged.last_mut()
            && last.previous + last.size == m.previous
            && last.target + last.size == m.target
        {
            last.size += m.size;
        } else {
            merged.push(m);
        }
    }
    merged.push(MatchSpan {
        previous: prev.len(),
        target: target.len(),
        size: 0,
    });

    let mut splices = Vec::new();
    let mut p_cur = 0usize;
    let mut t_cur = 0usize;
    for m in merged {
        if p_cur < m.previous || t_cur < m.target {
            let insert = &target[t_cur..m.target];
            if insert.len() > A4_DELTA_MAX_INSERT {
                return None;
            }
            splices.push(DeltaSplice {
                offset: p_cur,
                delete_len: m.previous - p_cur,
                insert_bytes: insert.to_vec(),
            });
        }
        p_cur = m.previous + m.size;
        t_cur = m.target + m.size;
    }

    // Apply from highest offset to lowest so earlier offsets stay valid.
    splices.sort_by_key(|a| std::cmp::Reverse(a.offset));
    Some(splices)
}

fn build_test_bridge_body(command: u8, payload: &[u8]) -> Result<[u8; 32]> {
    if payload.len() > 27 {
        return Err(FlydigiError::Protocol(format!(
            "testBridge payload length {} exceeds max 27",
            payload.len()
        )));
    }
    let mut body = [0u8; 32];
    body[0] = 0x5A;
    body[1] = 0xA5;
    body[2] = command;
    body[3] = payload.len() as u8;
    body[4..4 + payload.len()].copy_from_slice(payload);
    let cs = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    body[31] = cs;
    Ok(body)
}

fn check_normal_ack(body: &[u8; 32], cmd: u8) -> Result<()> {
    if body[2] != cmd || body[3] != 0x01 || body[4] != 0x00 {
        return Err(FlydigiError::Protocol(format!(
            "GPA6 0x{cmd:02X} failed: {:02x?}",
            &body[0..8]
        )));
    }
    Ok(())
}

impl<'a, T: HidTransport + ?Sized> Gpa6Client<'a, T> {
    /// Exchange a GPA6 v2.1 command (`0xA3`/`0xA4`) where `body[3]` is a sub-operation code
    /// rather than `pkgCount`, filtering replies with `accept`.
    pub fn exchange_v21(
        &mut self,
        command: u8,
        payload: &[u8],
        accept: impl Fn(&[u8; 32]) -> bool,
    ) -> Result<[u8; 32]> {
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
                && accept(&reply)
            {
                return Ok(reply);
            }
        }
        Err(FlydigiError::Timeout(format!(
            "GPA6 v2.1 command 0x{command:02X}"
        )))
    }

    /// Query RAM block metadata (`0xA3` sub-op `1`).
    pub fn query_ram_block(&mut self, ram_id: u8) -> Result<RamQueryInfo> {
        let r = self.exchange_v21(0xA3, &[1, ram_id], |b| b[3] == 1 && b[5] == ram_id)?;
        Ok(RamQueryInfo {
            status: r[4],
            ram_id: r[5],
            active_slot: r[6],
            data_len: u16::from_le_bytes([r[7], r[8]]),
            crc32: u32::from_le_bytes([r[9], r[10], r[11], r[12]]),
        })
    }

    /// Abort an in-progress `0xA4` RAM write transaction.
    pub fn abort_ram_write(&mut self) -> Result<()> {
        let _ = self.exchange_v21(0xA4, &[A4_SUB_ABORT], |b| b[3] == A4_SUB_ABORT)?;
        Ok(())
    }

    /// Write an entire RAM block via GPA6 `0xA4` (`FULL_BEGIN`, 16B `FULL_CHUNK`s, `COMMIT`)
    /// and verify committed length and IEEE CRC-32.
    pub fn write_ram_block_full(&mut self, ram_id: u8, data: &[u8]) -> Result<RamCommitAck> {
        let total_len = u16::try_from(data.len()).map_err(|_| {
            FlydigiError::Protocol(format!("RAM block too large: {} bytes", data.len()))
        })?;
        let crc = crc32_ieee(data);

        // FULL_BEGIN: [0, ram_id, len:u16_le, crc32:u32_le]
        let mut begin = [0u8; 8];
        begin[0] = A4_SUB_FULL_BEGIN;
        begin[1] = ram_id;
        begin[2..4].copy_from_slice(&total_len.to_le_bytes());
        begin[4..8].copy_from_slice(&crc.to_le_bytes());
        let b_ack =
            self.exchange_v21(0xA4, &begin, |b| b[3] == A4_SUB_FULL_BEGIN && b[5] == ram_id)?;
        if b_ack[4] != 0 {
            return Err(FlydigiError::Protocol(format!(
                "0xA4 FULL_BEGIN ram_id={ram_id} status={}",
                b_ack[4]
            )));
        }

        // FULL_CHUNK: [1, off:u16_le, chunk_len, bytes...]
        let mut offset = 0usize;
        while offset < data.len() {
            let end = (offset + A4_CHUNK_SIZE).min(data.len());
            let chunk = &data[offset..end];
            let mut pkt = Vec::with_capacity(4 + chunk.len());
            pkt.push(A4_SUB_FULL_CHUNK);
            pkt.extend_from_slice(&(offset as u16).to_le_bytes());
            pkt.push(chunk.len() as u8);
            pkt.extend_from_slice(chunk);
            let c_ack = self.exchange_v21(0xA4, &pkt, |b| {
                b[3] == A4_SUB_FULL_CHUNK && b[5] == ram_id
            })?;
            if c_ack[4] != 0 {
                return Err(FlydigiError::Protocol(format!(
                    "0xA4 FULL_CHUNK ram_id={ram_id} offset={offset} status={}",
                    c_ack[4]
                )));
            }
            offset = end;
        }

        // COMMIT: [2, len:u16_le, crc32:u32_le]
        let mut commit = [0u8; 7];
        commit[0] = A4_SUB_COMMIT;
        commit[1..3].copy_from_slice(&total_len.to_le_bytes());
        commit[3..7].copy_from_slice(&crc.to_le_bytes());
        let ack_body =
            self.exchange_v21(0xA4, &commit, |b| b[3] == A4_SUB_COMMIT && b[5] == ram_id)?;
        let ack = RamCommitAck {
            status: ack_body[4],
            ram_id: ack_body[5],
            active_slot: ack_body[6],
            final_len: u16::from_le_bytes([ack_body[7], ack_body[8]]),
            final_crc32: u32::from_le_bytes([ack_body[9], ack_body[10], ack_body[11], ack_body[12]]),
        };
        if ack.final_len != total_len || ack.final_crc32 != crc {
            return Err(FlydigiError::Protocol(format!(
                "0xA4 COMMIT mismatch for ram_id={ram_id}: len {}/{total_len} crc 0x{:08X}/0x{crc:08X} status={}",
                ack.final_len, ack.final_crc32, ack.status
            )));
        }
        Ok(ack)
    }

    fn write_ram_block_delta(
        &mut self,
        ram_id: u8,
        prev: &[u8],
        target: &[u8],
        splices: &[DeltaSplice],
    ) -> Result<RamCommitAck> {
        let base_len = u16::try_from(prev.len())
            .map_err(|_| FlydigiError::Protocol("delta base_len overflow".into()))?;
        let base_crc = crc32_ieee(prev);
        let target_len = u16::try_from(target.len())
            .map_err(|_| FlydigiError::Protocol("delta target_len overflow".into()))?;
        let target_crc = crc32_ieee(target);
        let total_insert: usize = splices.iter().map(|s| s.insert_bytes.len()).sum();
        let total_insert_u16 = u16::try_from(total_insert)
            .map_err(|_| FlydigiError::Protocol("delta total_insert overflow".into()))?;

        // DELTA_BEGIN: [16, ram_id, base_len:u16, base_crc:u32, target_len:u16, target_crc:u32, total_insert:u16]
        let mut begin = [0u8; 16];
        begin[0] = A4_SUB_DELTA_BEGIN;
        begin[1] = ram_id;
        begin[2..4].copy_from_slice(&base_len.to_le_bytes());
        begin[4..8].copy_from_slice(&base_crc.to_le_bytes());
        begin[8..10].copy_from_slice(&target_len.to_le_bytes());
        begin[10..14].copy_from_slice(&target_crc.to_le_bytes());
        begin[14..16].copy_from_slice(&total_insert_u16.to_le_bytes());
        let b_ack = self.exchange_v21(0xA4, &begin, |b| {
            b[3] == A4_SUB_DELTA_BEGIN && b[5] == ram_id
        })?;
        if b_ack[4] != 0 {
            return Err(FlydigiError::Protocol(format!(
                "0xA4 DELTA_BEGIN ram_id={ram_id} status={}",
                b_ack[4]
            )));
        }

        // DELTA_SPLICE: [17, off:u16_le, del_len:u16_le, ins_len:u8, ins_bytes...]
        for sp in splices {
            let mut pkt = Vec::with_capacity(6 + sp.insert_bytes.len());
            pkt.push(A4_SUB_DELTA_SPLICE);
            pkt.extend_from_slice(&(sp.offset as u16).to_le_bytes());
            pkt.extend_from_slice(&(sp.delete_len as u16).to_le_bytes());
            pkt.push(sp.insert_bytes.len() as u8);
            pkt.extend_from_slice(&sp.insert_bytes);
            let s_ack = self.exchange_v21(0xA4, &pkt, |b| {
                b[3] == A4_SUB_DELTA_SPLICE && b[5] == ram_id
            })?;
            if s_ack[4] != 0 {
                return Err(FlydigiError::Protocol(format!(
                    "0xA4 DELTA_SPLICE offset={} status={}",
                    sp.offset, s_ack[4]
                )));
            }
        }

        // COMMIT
        let mut commit = [0u8; 7];
        commit[0] = A4_SUB_COMMIT;
        commit[1..3].copy_from_slice(&target_len.to_le_bytes());
        commit[3..7].copy_from_slice(&target_crc.to_le_bytes());
        let ack_body =
            self.exchange_v21(0xA4, &commit, |b| b[3] == A4_SUB_COMMIT && b[5] == ram_id)?;
        let ack = RamCommitAck {
            status: ack_body[4],
            ram_id: ack_body[5],
            active_slot: ack_body[6],
            final_len: u16::from_le_bytes([ack_body[7], ack_body[8]]),
            final_crc32: u32::from_le_bytes([ack_body[9], ack_body[10], ack_body[11], ack_body[12]]),
        };
        if ack.final_len != target_len || ack.final_crc32 != target_crc {
            return Err(FlydigiError::Protocol(format!(
                "0xA4 DELTA COMMIT mismatch: len {}/{target_len} crc 0x{:08X}/0x{target_crc:08X}",
                ack.final_len, ack.final_crc32
            )));
        }
        Ok(ack)
    }

    /// Write a RAM block using `0xA4` delta-splice when `previous` matches the device's current
    /// block and the delta fits within limits (`<= 21B` per splice, total insert `<= 70%`),
    /// otherwise falls back cleanly to `write_ram_block_full`.
    pub fn write_ram_block_smart(
        &mut self,
        ram_id: u8,
        data: &[u8],
        previous: Option<&[u8]>,
    ) -> Result<(String, RamCommitAck)> {
        if let Some(prev) = previous
            && !prev.is_empty()
        {
            let delta_attempt = (|| -> Result<Option<RamCommitAck>> {
                let q = self.query_ram_block(ram_id)?;
                if q.status != 0
                    || q.data_len as usize != prev.len()
                    || q.crc32 != crc32_ieee(prev)
                {
                    return Ok(None);
                }
                let Some(splices) = compute_delta_splices(prev, data) else {
                    return Ok(None);
                };
                let total_insert: usize = splices.iter().map(|s| s.insert_bytes.len()).sum();
                if (total_insert as f64) > (data.len() as f64) * A4_DELTA_RATIO_MAX {
                    return Ok(None);
                }
                let ack = self.write_ram_block_delta(ram_id, prev, data, &splices)?;
                Ok(Some(ack))
            })();

            match delta_attempt {
                Ok(Some(ack)) => return Ok(("delta".to_string(), ack)),
                Ok(None) => {}
                Err(_) => {
                    let _ = self.abort_ram_write();
                }
            }
        }
        let ack = self.write_ram_block_full(ram_id, data)?;
        Ok(("full".to_string(), ack))
    }

    pub fn get_global_config(&mut self) -> Result<GlobalConfig> {
        let raw = self.read_ram_block(RAM_ID_GLOBAL)?;
        GlobalConfig::decode_ram(&raw)
    }

    pub fn set_global_field(&mut self, field: &GlobalField) -> Result<()> {
        let payload = field.encode_payload()?;
        let body = self.exchange(0xA0, &payload)?;
        check_normal_ack(&body, 0xA0)?;
        let status = body[5];
        if status != 0 {
            let reason = match status {
                1 => "ERR",
                2 => "ERR_LEN",
                3 => "ERR_UNKNOWN",
                _ => "UNKNOWN",
            };
            return Err(FlydigiError::Protocol(format!(
                "0xA0 SetDeviceConfig field={} failed: {reason} ({status})",
                field.field_id()
            )));
        }
        Ok(())
    }

    pub fn get_lighting_config(&mut self) -> Result<LightingConfig> {
        let raw = self.read_ram_block(RAM_ID_LIGHTING)?;
        decode_lighting_ram(&raw)
    }

    pub fn write_lighting_config(
        &mut self,
        cfg: &LightingConfig,
        previous: Option<&[u8]>,
    ) -> Result<(Vec<u8>, String, RamCommitAck)> {
        let wrapped = encode_lighting_ram(cfg)?;
        let (mode, ack) = self.write_ram_block_smart(RAM_ID_LIGHTING, &wrapped, previous)?;
        Ok((wrapped, mode, ack))
    }

    pub fn get_mapping_config(&mut self) -> Result<MappingConfig> {
        let raw = self.read_ram_block(RAM_ID_MAPPING)?;
        decode_mapping_ram(&raw)
    }

    pub fn write_mapping_config(
        &mut self,
        cfg: &MappingConfig,
        previous: Option<&[u8]>,
    ) -> Result<(Vec<u8>, String, RamCommitAck)> {
        let wrapped = encode_mapping_ram(cfg)?;
        let (mode, ack) = self.write_ram_block_smart(RAM_ID_MAPPING, &wrapped, previous)?;
        Ok((wrapped, mode, ack))
    }

    pub fn get_motor_ram(&mut self) -> Result<MotorRamState> {
        let raw = self.read_ram_block(RAM_ID_MOTORS)?;
        MotorRamState::decode_ram(&raw)
    }

    pub fn set_motor(
        &mut self,
        area: MotorArea,
        target: MotorTarget,
        mode: u8,
        params: &[u8],
    ) -> Result<()> {
        let mut payload = Vec::with_capacity(3 + params.len());
        payload.push(area as u8);
        payload.push(target as u8);
        payload.push(mode);
        payload.extend_from_slice(params);
        let body = self.exchange(0x53, &payload)?;
        check_normal_ack(&body, 0x53)
    }

    /// Send GPA6 `0x57` realtime haptics frame (fire-and-forget; no ACK wait).
    pub fn send_realtime_haptics(&mut self, samples: &[K6RealtimeSample; 8]) -> Result<()> {
        let body = build_realtime_haptics_body(samples);
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    pub fn switch_slot(&mut self, slot: u8) -> Result<SlotStatus> {
        let body = self.exchange(0xA2, &[slot])?;
        check_normal_ack(&body, 0xA2)?;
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

    pub fn save_slot(&mut self, slot: u8) -> Result<()> {
        let body = self.exchange(0xA7, &[1, slot])?;
        check_normal_ack(&body, 0xA7)
    }

    pub fn reset_config(&mut self, target: ResetTarget) -> Result<()> {
        let body = self.exchange(0xAF, &[target as u8])?;
        check_normal_ack(&body, 0xAF)
    }

    /// Read LCD settings (`0xAC`), retrying up to 5×100ms while `valid != 1`.
    pub fn get_lcd_settings(&mut self) -> Result<LcdSettings> {
        let mut last = None;
        for attempt in 0..5 {
            let body = self.exchange(0xAC, &[])?;
            check_normal_ack(&body, 0xAC)?;
            let schema_version = body[5];
            let valid_raw = body[6];
            let default_anim_raw = body[7];
            let status_bar_raw = body[8];
            if schema_version != 1 {
                return Err(FlydigiError::Protocol(format!(
                    "unsupported LCD settings schema: {schema_version}"
                )));
            }
            if valid_raw > 1 || default_anim_raw > 1 || status_bar_raw > 1 {
                return Err(FlydigiError::Protocol(format!(
                    "invalid LCD settings response bytes: {:02x?}",
                    &body[5..9]
                )));
            }
            let settings = LcdSettings {
                schema_version,
                valid: valid_raw == 1,
                default_animation_enabled: default_anim_raw == 1,
                status_bar_resident: status_bar_raw == 1,
            };
            if settings.valid {
                return Ok(settings);
            }
            last = Some(settings);
            if attempt < 4 {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        Ok(last.expect("loop runs at least once"))
    }

    pub fn set_lcd_default_animation(&mut self, enabled: bool) -> Result<()> {
        let val = u8::from(enabled);
        let body = self.exchange(0xAD, &[0, val])?;
        check_normal_ack(&body, 0xAD)?;
        if body[5] != 0 || body[6] != val {
            return Err(FlydigiError::Protocol(format!(
                "0xAD LCD settings ack mismatch: got [{}, {}], expected [0, {val}]",
                body[5], body[6]
            )));
        }
        Ok(())
    }

    pub fn get_thirdparty_status(&mut self) -> Result<ThirdPartyStatus> {
        let body = self.exchange(0x10, &[])?;
        check_normal_ack(&body, 0x10)?;
        Ok(ThirdPartyStatus {
            active: body[5] != 0,
            allow_thirdparty: body[9] != 0,
        })
    }

    /// Set input report mode (`0x11`, 27-byte payload; fire-and-forget).
    pub fn set_input_report_mode(&mut self, dinput_enabled: bool) -> Result<()> {
        let mut payload = [0u8; 27];
        payload[0] = 0xFF;
        payload[1] = u8::from(dinput_enabled);
        payload[2] = 0xFF;
        payload[3] = 0xFF;
        payload[4] = 0xFF;
        let body = build_gpa6_body(0x11, &payload)?;
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    /// Send ASCII CLI command via GPA6 `0x20` (e.g. `"ENABLE_KEY_EVENT"`, `"DISABLE_KEY_EVENT"`).
    pub fn send_cli_command(&mut self, cmd: &str) -> Result<()> {
        let body = self.exchange(0x20, cmd.as_bytes())?;
        check_normal_ack(&body, 0x20)
    }

    /// Start stick/trigger calibration (`0x34` testBridge payload `[0x00, 0x81, 0x03, 0x01]`).
    pub fn start_calibration(&mut self) -> Result<()> {
        let body = build_test_bridge_body(0x34, &[0x00, 0x81, 0x03, 0x01])?;
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    /// Finish stick/trigger calibration (`0x34` testBridge payload `[0x00, 0x81, 0x03, 0x02]`).
    pub fn finish_calibration(&mut self) -> Result<()> {
        let body = build_test_bridge_body(0x34, &[0x00, 0x81, 0x03, 0x02])?;
        let report = wrap_gpa6_report(&body, self.report_id);
        self.transport.write_report(&report)?;
        Ok(())
    }

    /// Query SKU info (`0x0F`): returns `(value, sku_name)`.
    pub fn get_sku_info(&mut self) -> Result<(u8, String)> {
        let body = self.exchange(0x0F, &[])?;
        check_normal_ack(&body, 0x0F)?;
        let value = body[5];
        let raw_name = &body[6..26];
        let end = raw_name
            .iter()
            .rposition(|&b| b != 0)
            .map(|i| i + 1)
            .unwrap_or(0);
        let sku_name = String::from_utf8_lossy(&raw_name[..end]).into_owned();
        Ok((value, sku_name))
    }
}

/// Parse a `0xEF` private input report (`5A A5 EF` + 4×`i16_le` stick axes + `u32_le` `buttons_raw` at `body[3..15]`).
pub fn parse_private_input_report(raw: &[u8]) -> Option<PrivateInputReport> {
    let body = parse_gpa6_reply(raw)?;
    if body[2] != 0xEF {
        return None;
    }
    Some(PrivateInputReport {
        joystick_lx: i16::from_le_bytes([body[3], body[4]]),
        joystick_ly: i16::from_le_bytes([body[5], body[6]]),
        joystick_rx: i16::from_le_bytes([body[7], body[8]]),
        joystick_ry: i16::from_le_bytes([body[9], body[10]]),
        buttons_raw: u32::from_le_bytes([body[11], body[12], body[13], body[14]]),
    })
}

fn normalize_firmware_key_name(raw: &str) -> Option<String> {
    let key = raw.strip_prefix("GP_").unwrap_or(raw);
    let mapped = match key {
        "DPAD_UP" => "up",
        "DPAD_RIGHT" => "right",
        "DPAD_DOWN" => "down",
        "DPAD_LEFT" => "left",
        "A" => "a",
        "B" => "b",
        "SELECT" => "select",
        "X" => "x",
        "Y" => "y",
        "START" => "start",
        "LB" => "lb",
        "RB" => "rb",
        "LT" => "lt",
        "RT" => "rt",
        "THL" => "thl",
        "THR" => "thr",
        "C" => "c",
        "Z" => "z",
        "M1" => "m1",
        "M2" => "m2",
        "M3" => "m3",
        "M4" => "m4",
        "M5" => "m5",
        "M6" => "m6",
        "MENU" => "menu",
        "MODE" => "turbo",
        "BACK" => "back",
        "HOME" => "home",
        "KEYW" => "keyw",
        "KEYA" => "keya",
        "KEYS" => "keys",
        "KEYD" => "keyd",
        _ => return None,
    };
    Some(mapped.to_string())
}

/// Parse an ASCII firmware event string from GPA6 `0x21`.
pub fn parse_firmware_event_text(text: &str) -> FirmwareEvent {
    let trimmed = text.trim();
    let mut parts = trimmed.split_whitespace();
    let head = parts.next().unwrap_or("");
    let arg = parts.next().unwrap_or("");
    match head {
        "SLOT_CHANGED" => match arg.parse::<u8>() {
            Ok(slot) => FirmwareEvent::SlotChanged { new_slot_id: slot },
            Err(_) => FirmwareEvent::Unknown {
                raw: text.to_string(),
            },
        },
        "CAL_BEGIN" => FirmwareEvent::CalBegin,
        "CAL_END" => FirmwareEvent::CalEnd,
        "STICK_L_READY" => FirmwareEvent::StickLReady,
        "STICK_R_READY" => FirmwareEvent::StickRReady,
        "TRIG_L_READY" => FirmwareEvent::TrigLReady,
        "TRIG_R_READY" => FirmwareEvent::TrigRReady,
        "KEY_DOWN" => FirmwareEvent::KeyDown {
            key: normalize_firmware_key_name(arg),
            raw_name: arg.to_string(),
        },
        "KEY_UP" => FirmwareEvent::KeyUp {
            key: normalize_firmware_key_name(arg),
            raw_name: arg.to_string(),
        },
        "PAIR_CLEARED" => FirmwareEvent::PairCleared,
        "MACRO_REC_START" => FirmwareEvent::MacroRecStart {
            source_key: arg.to_string(),
        },
        "MACRO_REC_FINISH" => FirmwareEvent::MacroRecFinish,
        _ => FirmwareEvent::Unknown {
            raw: text.to_string(),
        },
    }
}

/// Parse a raw HID input report carrying a GPA6 `0x21` firmware event.
pub fn parse_firmware_event_report(raw: &[u8]) -> Option<FirmwareEvent> {
    let body = parse_gpa6_reply(raw)?;
    if body[2] != 0x21 {
        return None;
    }
    let payload = &body[5..31];
    let nul = payload.iter().position(|&b| b == 0).unwrap_or(payload.len());
    if nul == 0 {
        return None;
    }
    let text = String::from_utf8_lossy(&payload[..nul]);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(parse_firmware_event_text(trimmed))
}
