use crate::error::{FlydigiError, Result};
#[cfg(target_os = "linux")]
use crate::protocol::catalog::{CLASSIC_V1_VID_PRIMARY, CLASSIC_V1_VID_SECONDARY};
#[cfg(target_os = "linux")]
use crate::protocol::FLYDIGI_VID;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
#[cfg(target_os = "linux")]
use std::fs::{self, File, OpenOptions};
#[cfg(target_os = "linux")]
use std::io::{Read, Write};
#[cfg(target_os = "linux")]
use std::mem::{size_of, zeroed};
#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;
#[cfg(target_os = "linux")]
use std::os::unix::fs::OpenOptionsExt;
#[cfg(target_os = "linux")]
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{Notify, broadcast};

#[cfg(target_os = "linux")]
const XINPUT_VID: u16 = 0x045E;

// Linux input event types
const EV_SYN: u16 = 0x00;
const EV_KEY: u16 = 0x01;
const EV_ABS: u16 = 0x03;
#[cfg(target_os = "linux")]
const EV_FF: u16 = 0x15;
const SYN_REPORT: u16 = 0x00;

// Linux gamepad key codes
const BTN_SOUTH: u16 = 0x130;
const BTN_EAST: u16 = 0x131;
const BTN_NORTH: u16 = 0x133;
const BTN_WEST: u16 = 0x134;
const BTN_TL: u16 = 0x136;
const BTN_TR: u16 = 0x137;
const BTN_TL2: u16 = 0x138;
const BTN_TR2: u16 = 0x139;
const BTN_SELECT: u16 = 0x13A;
const BTN_START: u16 = 0x13B;
const BTN_MODE: u16 = 0x13C;
const BTN_THUMBL: u16 = 0x13D;
const BTN_THUMBR: u16 = 0x13E;
const BTN_DPAD_UP: u16 = 0x220;
const BTN_DPAD_DOWN: u16 = 0x221;
const BTN_DPAD_LEFT: u16 = 0x222;
const BTN_DPAD_RIGHT: u16 = 0x223;

// Linux gamepad abs codes
const ABS_X: u16 = 0x00;
const ABS_Y: u16 = 0x01;
const ABS_Z: u16 = 0x02;
const ABS_RX: u16 = 0x03;
const ABS_RY: u16 = 0x04;
const ABS_RZ: u16 = 0x05;
const ABS_HAT0X: u16 = 0x10;
const ABS_HAT0Y: u16 = 0x11;

// Force-feedback constants
#[cfg(target_os = "linux")]
const FF_RUMBLE: u16 = 0x50;

const MAX_HOLD_HISTORY: usize = 16;
const BROADCAST_MIN_INTERVAL: Duration = Duration::from_millis(16); // ~60 Hz cap

/// Canonical 23-button order used across snapshots, bitmasks, and combo labels.
pub const CANONICAL_BUTTONS: [&str; 23] = [
    "A", "B", "X", "Y", "LB", "RB", "LT", "RT", "BACK", "START", "HOME", "LS", "RS", "UP", "DOWN",
    "LEFT", "RIGHT", "M1", "M2", "M3", "M4", "M5", "M6",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvdevInfo {
    pub path: PathBuf,
    pub name: String,
    pub vendor: u16,
    pub product: u16,
    pub phys: String,
    pub has_ff_rumble: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveHold {
    pub label: String,
    pub started_ms: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HoldRecord {
    pub label: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LiveInputSnapshot {
    pub source: String,
    pub connected: bool,
    pub device_name: String,
    pub left_stick_x: f32,
    pub left_stick_y: f32,
    pub right_stick_x: f32,
    pub right_stick_y: f32,
    pub left_stick_raw: i16,
    pub left_stick_y_raw: i16,
    pub right_stick_raw: i16,
    pub right_stick_y_raw: i16,
    pub left_trigger: f32,
    pub left_trigger_raw: u8,
    pub right_trigger: f32,
    pub right_trigger_raw: u8,
    pub buttons: Vec<String>,
    pub buttons_raw: u32,
    pub polling_hz: u32,
    pub current_hold: Option<ActiveHold>,
    pub history: Vec<HoldRecord>,
}

impl Default for LiveInputSnapshot {
    fn default() -> Self {
        Self {
            source: "none".to_string(),
            connected: false,
            device_name: String::new(),
            left_stick_x: 0.0,
            left_stick_y: 0.0,
            right_stick_x: 0.0,
            right_stick_y: 0.0,
            left_stick_raw: 0,
            left_stick_y_raw: 0,
            right_stick_raw: 0,
            right_stick_y_raw: 0,
            left_trigger: 0.0,
            left_trigger_raw: 0,
            right_trigger: 0.0,
            right_trigger_raw: 0,
            buttons: Vec::new(),
            buttons_raw: 0,
            polling_hz: 0,
            current_hold: None,
            history: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct AxisRange {
    pub min: i32,
    pub max: i32,
}

impl AxisRange {
    pub const STICK_DEFAULT: Self = Self {
        min: -32768,
        max: 32767,
    };
    pub const TRIGGER_DEFAULT: Self = Self { min: 0, max: 255 };
}

#[derive(Debug, Clone, Copy)]
pub struct EvdevAxisRanges {
    pub lx: AxisRange,
    pub ly: AxisRange,
    pub rx: AxisRange,
    pub ry: AxisRange,
    pub lt: AxisRange,
    pub rt: AxisRange,
}

impl Default for EvdevAxisRanges {
    fn default() -> Self {
        Self {
            lx: AxisRange::STICK_DEFAULT,
            ly: AxisRange::STICK_DEFAULT,
            rx: AxisRange::STICK_DEFAULT,
            ry: AxisRange::STICK_DEFAULT,
            lt: AxisRange::TRIGGER_DEFAULT,
            rt: AxisRange::TRIGGER_DEFAULT,
        }
    }
}

/// Rolling 1-second input report rate calculator (microsecond precision).
#[derive(Debug, Clone, Default)]
pub struct PollingRateRing {
    timestamps_us: VecDeque<u64>,
}

impl PollingRateRing {
    pub fn record(&mut self, now_us: u64) {
        self.timestamps_us.push_back(now_us);
        self.prune(now_us);
    }

    pub fn hz(&mut self, now_us: u64) -> u32 {
        self.prune(now_us);
        self.timestamps_us.len() as u32
    }

    pub fn clear(&mut self) {
        self.timestamps_us.clear();
    }

    fn prune(&mut self, now_us: u64) {
        let cutoff = now_us.saturating_sub(1_000_000);
        while let Some(&front) = self.timestamps_us.front() {
            if front < cutoff {
                self.timestamps_us.pop_front();
            } else {
                break;
            }
        }
    }
}

/// Mutable internal state shared between `evdev` reader and GPA6 `0xEF`/`0x21` feeders.
#[derive(Debug, Clone)]
pub struct InputState {
    epoch: Instant,
    evdev_connected: bool,
    private_seen: bool,
    device_name: String,
    left_stick_x: f32,
    left_stick_y: f32,
    right_stick_x: f32,
    right_stick_y: f32,
    left_stick_raw: i16,
    left_stick_y_raw: i16,
    right_stick_raw: i16,
    right_stick_y_raw: i16,
    left_trigger: f32,
    left_trigger_raw: u8,
    right_trigger: f32,
    right_trigger_raw: u8,
    evdev_buttons: u32,
    private_buttons: u32,
    firmware_key_buttons: u32,
    polling_ring: PollingRateRing,
    current_hold: Option<ActiveHold>,
    history: VecDeque<HoldRecord>,
}

impl Default for InputState {
    fn default() -> Self {
        Self::new()
    }
}

impl InputState {
    pub fn new() -> Self {
        Self {
            epoch: Instant::now(),
            evdev_connected: false,
            private_seen: false,
            device_name: String::new(),
            left_stick_x: 0.0,
            left_stick_y: 0.0,
            right_stick_x: 0.0,
            right_stick_y: 0.0,
            left_stick_raw: 0,
            left_stick_y_raw: 0,
            right_stick_raw: 0,
            right_stick_y_raw: 0,
            left_trigger: 0.0,
            left_trigger_raw: 0,
            right_trigger: 0.0,
            right_trigger_raw: 0,
            evdev_buttons: 0,
            private_buttons: 0,
            firmware_key_buttons: 0,
            polling_ring: PollingRateRing::default(),
            current_hold: None,
            history: VecDeque::with_capacity(MAX_HOLD_HISTORY),
        }
    }

    pub fn now_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }

    pub fn now_us(&self) -> u64 {
        self.epoch.elapsed().as_micros() as u64
    }

    pub fn combined_buttons_raw(&self) -> u32 {
        self.evdev_buttons | self.private_buttons | self.firmware_key_buttons
    }

    pub fn set_evdev_device(&mut self, info: Option<&EvdevInfo>) {
        match info {
            Some(dev) => {
                self.evdev_connected = true;
                self.device_name = dev.name.clone();
            }
            None => {
                self.evdev_connected = false;
                self.evdev_buttons = 0;
                if !self.private_seen {
                    self.device_name.clear();
                }
                let now_ms = self.now_ms();
                self.update_hold_tracking(now_ms);
            }
        }
    }

    pub fn apply_evdev_event(&mut self, ev_type: u16, code: u16, value: i32, ranges: &EvdevAxisRanges) -> bool {
        let mut button_changed = false;
        match ev_type {
            EV_KEY => {
                if let Some(bit) = evdev_key_to_button_bit(code) {
                    let prev = self.evdev_buttons;
                    if value != 0 {
                        self.evdev_buttons |= 1u32 << bit;
                    } else {
                        self.evdev_buttons &= !(1u32 << bit);
                    }
                    button_changed = self.evdev_buttons != prev;
                }
            }
            EV_ABS => match code {
                ABS_X => {
                    let (norm, raw) = normalize_stick_axis(value, ranges.lx);
                    self.left_stick_x = norm;
                    self.left_stick_raw = raw;
                }
                ABS_Y => {
                    let (norm, raw) = normalize_stick_axis(value, ranges.ly);
                    self.left_stick_y = norm;
                    self.left_stick_y_raw = raw;
                }
                ABS_RX => {
                    let (norm, raw) = normalize_stick_axis(value, ranges.rx);
                    self.right_stick_x = norm;
                    self.right_stick_raw = raw;
                }
                ABS_RY => {
                    let (norm, raw) = normalize_stick_axis(value, ranges.ry);
                    self.right_stick_y = norm;
                    self.right_stick_y_raw = raw;
                }
                ABS_Z => {
                    let (norm, raw) = normalize_trigger_axis(value, ranges.lt);
                    self.left_trigger = norm;
                    self.left_trigger_raw = raw;
                    let prev = self.evdev_buttons;
                    if raw > 20 {
                        self.evdev_buttons |= 1u32 << button_index("LT").unwrap();
                    } else {
                        self.evdev_buttons &= !(1u32 << button_index("LT").unwrap());
                    }
                    button_changed = self.evdev_buttons != prev;
                }
                ABS_RZ => {
                    let (norm, raw) = normalize_trigger_axis(value, ranges.rt);
                    self.right_trigger = norm;
                    self.right_trigger_raw = raw;
                    let prev = self.evdev_buttons;
                    if raw > 20 {
                        self.evdev_buttons |= 1u32 << button_index("RT").unwrap();
                    } else {
                        self.evdev_buttons &= !(1u32 << button_index("RT").unwrap());
                    }
                    button_changed = self.evdev_buttons != prev;
                }
                ABS_HAT0X => {
                    let prev = self.evdev_buttons;
                    let left_bit = 1u32 << button_index("LEFT").unwrap();
                    let right_bit = 1u32 << button_index("RIGHT").unwrap();
                    self.evdev_buttons &= !(left_bit | right_bit);
                    if value < 0 {
                        self.evdev_buttons |= left_bit;
                    } else if value > 0 {
                        self.evdev_buttons |= right_bit;
                    }
                    button_changed = self.evdev_buttons != prev;
                }
                ABS_HAT0Y => {
                    let prev = self.evdev_buttons;
                    let up_bit = 1u32 << button_index("UP").unwrap();
                    let down_bit = 1u32 << button_index("DOWN").unwrap();
                    self.evdev_buttons &= !(up_bit | down_bit);
                    if value < 0 {
                        self.evdev_buttons |= up_bit;
                    } else if value > 0 {
                        self.evdev_buttons |= down_bit;
                    }
                    button_changed = self.evdev_buttons != prev;
                }
                _ => {}
            },
            EV_SYN if code == SYN_REPORT => {
                let now_us = self.now_us();
                self.polling_ring.record(now_us);
            }
            _ => {}
        }

        if button_changed {
            let now_ms = self.now_ms();
            self.update_hold_tracking(now_ms);
        }
        button_changed
    }

    pub fn update_hold_tracking(&mut self, now_ms: u64) {
        let buttons = decode_buttons_from_mask(self.combined_buttons_raw());
        let label = buttons.join(" + ");

        match &self.current_hold {
            Some(active) if active.label == label => {}
            Some(active) => {
                let duration_ms = now_ms.saturating_sub(active.started_ms);
                if self.history.len() >= MAX_HOLD_HISTORY {
                    self.history.pop_front();
                }
                self.history.push_back(HoldRecord {
                    label: active.label.clone(),
                    duration_ms,
                });
                if label.is_empty() {
                    self.current_hold = None;
                } else {
                    self.current_hold = Some(ActiveHold {
                        label,
                        started_ms: now_ms,
                        duration_ms: 0,
                    });
                }
            }
            None => {
                if !label.is_empty() {
                    self.current_hold = Some(ActiveHold {
                        label,
                        started_ms: now_ms,
                        duration_ms: 0,
                    });
                }
            }
        }
    }

    pub fn snapshot(&mut self) -> LiveInputSnapshot {
        let now_ms = self.now_ms();
        let now_us = self.now_us();
        self.snapshot_at(now_ms, now_us)
    }

    pub fn snapshot_at(&mut self, now_ms: u64, now_us: u64) -> LiveInputSnapshot {
        let source = match (self.evdev_connected, self.private_seen) {
            (true, true) => "combined",
            (true, false) => "evdev",
            (false, true) => "gpa6_private",
            (false, false) => "none",
        };

        let buttons_raw = self.combined_buttons_raw();
        let buttons = decode_buttons_from_mask(buttons_raw);
        let current_hold = self.current_hold.as_ref().map(|h| ActiveHold {
            label: h.label.clone(),
            started_ms: h.started_ms,
            duration_ms: now_ms.saturating_sub(h.started_ms),
        });

        LiveInputSnapshot {
            source: source.to_string(),
            connected: self.evdev_connected || self.private_seen,
            device_name: self.device_name.clone(),
            left_stick_x: self.left_stick_x,
            left_stick_y: self.left_stick_y,
            right_stick_x: self.right_stick_x,
            right_stick_y: self.right_stick_y,
            left_stick_raw: self.left_stick_raw,
            left_stick_y_raw: self.left_stick_y_raw,
            right_stick_raw: self.right_stick_raw,
            right_stick_y_raw: self.right_stick_y_raw,
            left_trigger: self.left_trigger,
            left_trigger_raw: self.left_trigger_raw,
            right_trigger: self.right_trigger,
            right_trigger_raw: self.right_trigger_raw,
            buttons,
            buttons_raw,
            polling_hz: self.polling_ring.hz(now_us),
            current_hold,
            history: self.history.iter().cloned().collect(),
        }
    }
}

/// Merge a GPA6 `0xEF` private HID report into `state`.
pub fn apply_private_report(
    state: &mut InputState,
    lx: i16,
    ly: i16,
    rx: i16,
    ry: i16,
    buttons_raw: u32,
) {
    let now_ms = state.now_ms();
    let now_us = state.now_us();
    apply_private_report_at(state, lx, ly, rx, ry, buttons_raw, now_ms, now_us);
}

#[allow(clippy::too_many_arguments)]
pub fn apply_private_report_at(
    state: &mut InputState,
    lx: i16,
    ly: i16,
    rx: i16,
    ry: i16,
    buttons_raw: u32,
    now_ms: u64,
    now_us: u64,
) {
    state.private_seen = true;
    if state.device_name.is_empty() {
        state.device_name = "Flydigi GPA6 Controller".to_string();
    }

    let (lx_f, lx_raw) = normalize_stick_axis(i32::from(lx), AxisRange::STICK_DEFAULT);
    let (ly_f, ly_raw) = normalize_stick_axis(i32::from(ly), AxisRange::STICK_DEFAULT);
    let (rx_f, rx_raw) = normalize_stick_axis(i32::from(rx), AxisRange::STICK_DEFAULT);
    let (ry_f, ry_raw) = normalize_stick_axis(i32::from(ry), AxisRange::STICK_DEFAULT);

    state.left_stick_x = lx_f;
    state.left_stick_y = ly_f;
    state.right_stick_x = rx_f;
    state.right_stick_y = ry_f;
    state.left_stick_raw = lx_raw;
    state.left_stick_y_raw = ly_raw;
    state.right_stick_raw = rx_raw;
    state.right_stick_y_raw = ry_raw;
    state.private_buttons = buttons_raw;

    if !state.evdev_connected {
        state.polling_ring.record(now_us);
    }
    state.update_hold_tracking(now_ms);
}

/// Apply a firmware `0x21` `KEY_DOWN` / `KEY_UP` event (covers all 23 buttons including `M1..M6`).
pub fn apply_firmware_key_event(state: &mut InputState, key: &str, pressed: bool) {
    let now_ms = state.now_ms();
    apply_firmware_key_event_at(state, key, pressed, now_ms);
}

pub fn apply_firmware_key_event_at(state: &mut InputState, key: &str, pressed: bool, now_ms: u64) {
    state.private_seen = true;
    if state.device_name.is_empty() {
        state.device_name = "Flydigi GPA6 Controller".to_string();
    }
    if let Some(bit) = button_index(key) {
        if pressed {
            state.firmware_key_buttons |= 1u32 << bit;
        } else {
            state.firmware_key_buttons &= !(1u32 << bit);
        }
        state.update_hold_tracking(now_ms);
    }
}

/// Normalize a joystick axis value using its `EVIOCGABS` min/max into `(-1.0..=1.0, i16)`.
pub fn normalize_stick_axis(raw: i32, range: AxisRange) -> (f32, i16) {
    if range.max <= range.min {
        return (0.0, 0);
    }
    let center = (f64::from(range.min) + f64::from(range.max)) * 0.5;
    let half_span = (f64::from(range.max) - f64::from(range.min)) * 0.5;
    if half_span <= 0.0 {
        return (0.0, 0);
    }
    let norm = ((f64::from(raw) - center) / half_span).clamp(-1.0, 1.0) as f32;
    let scaled_raw = if range.min == -32768 && range.max == 32767 {
        raw.clamp(-32768, 32767) as i16
    } else {
        (f64::from(norm) * 32767.0)
            .round()
            .clamp(-32768.0, 32767.0) as i16
    };
    (norm, scaled_raw)
}

/// Normalize a trigger axis value using its `EVIOCGABS` min/max into `(0.0..=1.0, u8)`.
pub fn normalize_trigger_axis(raw: i32, range: AxisRange) -> (f32, u8) {
    if range.max <= range.min {
        return (0.0, 0);
    }
    let span = f64::from(range.max) - f64::from(range.min);
    let norm = ((f64::from(raw) - f64::from(range.min)) / span).clamp(0.0, 1.0) as f32;
    let raw_u8 = (f64::from(norm) * 255.0).round().clamp(0.0, 255.0) as u8;
    (norm, raw_u8)
}

pub fn button_index(name: &str) -> Option<u32> {
    let upper = name.trim().to_ascii_uppercase();
    let canonical = match upper.as_str() {
        "A" | "BTN_SOUTH" | "SOUTH" => "A",
        "B" | "BTN_EAST" | "EAST" => "B",
        "X" | "BTN_NORTH" | "NORTH" => "X",
        "Y" | "BTN_WEST" | "WEST" => "Y",
        "LB" | "L1" | "BTN_TL" => "LB",
        "RB" | "R1" | "BTN_TR" => "RB",
        "LT" | "L2" | "BTN_TL2" => "LT",
        "RT" | "R2" | "BTN_TR2" => "RT",
        "BACK" | "SELECT" | "VIEW" | "MINUS" | "BTN_SELECT" => "BACK",
        "START" | "MENU" | "PLUS" | "BTN_START" => "START",
        "HOME" | "GUIDE" | "MODE" | "BTN_MODE" => "HOME",
        "LS" | "L3" | "THUMBL" | "BTN_THUMBL" => "LS",
        "RS" | "R3" | "THUMBR" | "BTN_THUMBR" => "RS",
        "UP" | "DPAD_UP" => "UP",
        "DOWN" | "DPAD_DOWN" => "DOWN",
        "LEFT" | "DPAD_LEFT" => "LEFT",
        "RIGHT" | "DPAD_RIGHT" => "RIGHT",
        "M1" => "M1",
        "M2" => "M2",
        "M3" => "M3",
        "M4" => "M4",
        "M5" => "M5",
        "M6" => "M6",
        _ => return None,
    };
    CANONICAL_BUTTONS
        .iter()
        .position(|&b| b == canonical)
        .map(|i| i as u32)
}

pub fn decode_buttons_from_mask(mask: u32) -> Vec<String> {
    let mut out = Vec::new();
    for (idx, &name) in CANONICAL_BUTTONS.iter().enumerate() {
        if (mask & (1u32 << idx)) != 0 {
            out.push(name.to_string());
        }
    }
    out
}

fn evdev_key_to_button_bit(code: u16) -> Option<u32> {
    let name = match code {
        BTN_SOUTH => "A",
        BTN_EAST => "B",
        BTN_NORTH => "X",
        BTN_WEST => "Y",
        BTN_TL => "LB",
        BTN_TR => "RB",
        BTN_TL2 => "LT",
        BTN_TR2 => "RT",
        BTN_SELECT => "BACK",
        BTN_START => "START",
        BTN_MODE => "HOME",
        BTN_THUMBL => "LS",
        BTN_THUMBR => "RS",
        BTN_DPAD_UP => "UP",
        BTN_DPAD_DOWN => "DOWN",
        BTN_DPAD_LEFT => "LEFT",
        BTN_DPAD_RIGHT => "RIGHT",
        _ => return None,
    };
    button_index(name)
}

// ---------------------------------------------------------------------------
// Linux evdev discovery, ioctls, and Force-Feedback Rumble
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy)]
#[allow(dead_code)]
struct RawInputEvent {
    tv_sec: libc::time_t,
    tv_usec: libc::suseconds_t,
    type_: u16,
    code: u16,
    value: i32,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
#[allow(dead_code)]
struct InputAbsInfo {
    value: i32,
    minimum: i32,
    maximum: i32,
    fuzz: i32,
    flat: i32,
    resolution: i32,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FfTrigger {
    button: u16,
    interval: u16,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FfReplay {
    length: u16,
    delay: u16,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
#[allow(dead_code)]
struct FfEnvelope {
    attack_length: u16,
    attack_level: u16,
    fade_length: u16,
    fade_level: u16,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy)]
#[allow(dead_code)]
struct FfPeriodicEffect {
    waveform: u16,
    period: u16,
    magnitude: i16,
    offset: i16,
    phase: u16,
    envelope: FfEnvelope,
    custom_len: u32,
    custom_data: *mut i16,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FfRumbleEffect {
    strong_magnitude: u16,
    weak_magnitude: u16,
}

#[cfg(target_os = "linux")]
#[repr(C)]
#[allow(dead_code)]
union FfEffectUnion {
    periodic: FfPeriodicEffect,
    rumble: FfRumbleEffect,
}

#[cfg(target_os = "linux")]
#[repr(C)]
struct FfEffect {
    type_: u16,
    id: i16,
    direction: u16,
    trigger: FfTrigger,
    replay: FfReplay,
    u: FfEffectUnion,
}

#[cfg(target_os = "linux")]
const fn ioc(dir: u64, ty: u8, nr: u8, size: usize) -> libc::Ioctl {
    ((dir << 30) | ((size as u64) << 16) | ((ty as u64) << 8) | (nr as u64)) as libc::Ioctl
}

#[cfg(target_os = "linux")]
const fn eviocgabs(abs: u16) -> libc::Ioctl {
    ioc(2, b'E', 0x40 + abs as u8, size_of::<InputAbsInfo>())
}

#[cfg(target_os = "linux")]
const EVIOCSFF: libc::Ioctl = ioc(1, b'E', 0x80, size_of::<FfEffect>());
#[cfg(target_os = "linux")]
const EVIOCRMFF: libc::Ioctl = ioc(1, b'E', 0x81, size_of::<libc::c_int>());

/// Scan `/sys/class/input/event*` for a Flydigi (`37d7`) or XInput (`045e`) gamepad.
#[cfg(target_os = "linux")]
pub fn find_flydigi_evdev() -> Option<EvdevInfo> {
    let entries = fs::read_dir("/sys/class/input").ok()?;
    let mut candidates: Vec<(u8, EvdevInfo)> = Vec::new();

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("event") {
            continue;
        }
        let dev_dir = entry.path().join("device");
        let Some(vendor) = read_hex_u16(&dev_dir.join("id/vendor")) else {
            continue;
        };
        let is_flydigi_vid = vendor == FLYDIGI_VID
            || vendor == CLASSIC_V1_VID_PRIMARY
            || vendor == CLASSIC_V1_VID_SECONDARY;
        if !is_flydigi_vid && vendor != XINPUT_VID {
            continue;
        }
        let product = read_hex_u16(&dev_dir.join("id/product")).unwrap_or(0);
        let dev_name = fs::read_to_string(dev_dir.join("name"))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let phys = fs::read_to_string(dev_dir.join("phys"))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();

        let key_caps = fs::read_to_string(dev_dir.join("capabilities/key")).unwrap_or_default();
        let abs_caps = fs::read_to_string(dev_dir.join("capabilities/abs")).unwrap_or_default();
        let ff_caps = fs::read_to_string(dev_dir.join("capabilities/ff")).unwrap_or_default();

        let has_gamepad_btn = sysfs_bitmask_has_bit(&key_caps, BTN_SOUTH as usize)
            || sysfs_bitmask_has_bit(&key_caps, BTN_START as usize);
        let has_sticks = sysfs_bitmask_has_bit(&abs_caps, ABS_X as usize)
            && sysfs_bitmask_has_bit(&abs_caps, ABS_Y as usize);
        if !has_gamepad_btn && !has_sticks {
            continue;
        }

        let has_ff_rumble = sysfs_bitmask_has_bit(&ff_caps, FF_RUMBLE as usize);
        let lower_name = dev_name.to_ascii_lowercase();
        let priority = if is_flydigi_vid {
            0
        } else if lower_name.contains("flydigi") {
            1
        } else {
            2
        };

        candidates.push((
            priority,
            EvdevInfo {
                path: PathBuf::from("/dev/input").join(&name),
                name: dev_name,
                vendor,
                product,
                phys,
                has_ff_rumble,
            },
        ));
    }

    candidates.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.path.cmp(&b.1.path)));
    candidates.into_iter().next().map(|(_, info)| info)
}

#[cfg(not(target_os = "linux"))]
pub fn find_flydigi_evdev() -> Option<EvdevInfo> {
    None
}

#[cfg(target_os = "linux")]
fn read_hex_u16(path: &Path) -> Option<u16> {
    let raw = fs::read_to_string(path).ok()?;
    u16::from_str_radix(raw.trim().trim_start_matches("0x"), 16).ok()
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn sysfs_bitmask_has_bit(text: &str, bit: usize) -> bool {
    let bits_per_word = usize::BITS as usize;
    let word_idx = bit / bits_per_word;
    let bit_in_word = bit % bits_per_word;
    let words: Vec<&str> = text.split_whitespace().collect();
    if word_idx >= words.len() {
        return false;
    }
    let raw_word = words[words.len() - 1 - word_idx];
    let Ok(val) = usize::from_str_radix(raw_word, 16) else {
        return false;
    };
    (val & (1usize << bit_in_word)) != 0
}

#[cfg(target_os = "linux")]
fn query_abs_range(fd: libc::c_int, abs_code: u16, fallback: AxisRange) -> AxisRange {
    let mut info = InputAbsInfo::default();
    let rc = unsafe { libc::ioctl(fd, eviocgabs(abs_code), &mut info as *mut InputAbsInfo) };
    if rc == 0 && info.maximum > info.minimum {
        AxisRange {
            min: info.minimum,
            max: info.maximum,
        }
    } else {
        fallback
    }
}

#[cfg(target_os = "linux")]
fn query_evdev_ranges(fd: libc::c_int) -> EvdevAxisRanges {
    EvdevAxisRanges {
        lx: query_abs_range(fd, ABS_X, AxisRange::STICK_DEFAULT),
        ly: query_abs_range(fd, ABS_Y, AxisRange::STICK_DEFAULT),
        rx: query_abs_range(fd, ABS_RX, AxisRange::STICK_DEFAULT),
        ry: query_abs_range(fd, ABS_RY, AxisRange::STICK_DEFAULT),
        lt: query_abs_range(fd, ABS_Z, AxisRange::TRIGGER_DEFAULT),
        rt: query_abs_range(fd, ABS_RZ, AxisRange::TRIGGER_DEFAULT),
    }
}

#[cfg(target_os = "linux")]
struct ActiveRumbleHandle {
    path: PathBuf,
    file: File,
    effect_id: i16,
}

#[cfg(target_os = "linux")]
static RUMBLE_SLOT: Mutex<Option<ActiveRumbleHandle>> = Mutex::new(None);

/// Trigger Linux Force-Feedback `FF_RUMBLE` on the active Flydigi/XInput `evdev` node.
/// Keeps the FF file descriptor open until replaced or stopped via `stop_evdev_rumble()`
/// so the kernel does not immediately cancel the effect on fd close.
#[cfg(target_os = "linux")]
pub fn trigger_evdev_rumble(strong: u16, weak: u16, duration_ms: u16) -> Result<()> {
    let dev = find_flydigi_evdev().ok_or_else(|| {
        FlydigiError::DeviceNotFound("no Flydigi or XInput evdev controller found".to_string())
    })?;

    let mut guard = RUMBLE_SLOT.lock().unwrap_or_else(|e| e.into_inner());

    // Reuse existing fd if it points to the same evdev path; otherwise open fresh.
    let same_path = guard
        .as_ref()
        .map(|h| h.path == dev.path)
        .unwrap_or(false);
    if !same_path {
        if let Some(mut old) = guard.take() {
            let _ = stop_effect_on_handle(&mut old);
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&dev.path)?;
        *guard = Some(ActiveRumbleHandle {
            path: dev.path.clone(),
            file,
            effect_id: -1,
        });
    }

    let handle = guard.as_mut().expect("rumble handle initialized");
    let mut effect: FfEffect = unsafe { zeroed() };
    effect.type_ = FF_RUMBLE;
    effect.id = handle.effect_id;
    effect.direction = 0;
    effect.trigger = FfTrigger {
        button: 0,
        interval: 0,
    };
    effect.replay = FfReplay {
        length: duration_ms.max(1),
        delay: 0,
    };
    effect.u = FfEffectUnion {
        rumble: FfRumbleEffect {
            strong_magnitude: strong,
            weak_magnitude: weak,
        },
    };

    let rc = unsafe { libc::ioctl(handle.file.as_raw_fd(), EVIOCSFF, &mut effect as *mut FfEffect) };
    if rc < 0 {
        let err = std::io::Error::last_os_error();
        *guard = None;
        return Err(FlydigiError::Io(err));
    }
    handle.effect_id = effect.id;

    let play_ev = RawInputEvent {
        tv_sec: 0,
        tv_usec: 0,
        type_: EV_FF,
        code: effect.id as u16,
        value: 1,
    };
    write_input_event(&mut handle.file, &play_ev)?;
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub fn trigger_evdev_rumble(_strong: u16, _weak: u16, _duration_ms: u16) -> Result<()> {
    Err(FlydigiError::Protocol(
        "evdev force-feedback is Linux-only; use GPA6 motor rumble on Windows/macOS".into(),
    ))
}

/// Stop any active `evdev` Force-Feedback rumble effect and release the handle.
#[cfg(target_os = "linux")]
pub fn stop_evdev_rumble() -> Result<()> {
    let mut guard = RUMBLE_SLOT.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut handle) = guard.take() {
        stop_effect_on_handle(&mut handle)?;
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub fn stop_evdev_rumble() -> Result<()> {
    Ok(())
}

#[cfg(target_os = "linux")]
fn stop_effect_on_handle(handle: &mut ActiveRumbleHandle) -> Result<()> {
    if handle.effect_id >= 0 {
        let stop_ev = RawInputEvent {
            tv_sec: 0,
            tv_usec: 0,
            type_: EV_FF,
            code: handle.effect_id as u16,
            value: 0,
        };
        let _ = write_input_event(&mut handle.file, &stop_ev);
        let id_arg = handle.effect_id as libc::c_int;
        let _ = unsafe { libc::ioctl(handle.file.as_raw_fd(), EVIOCRMFF, id_arg) };
        handle.effect_id = -1;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn write_input_event(file: &mut File, ev: &RawInputEvent) -> Result<()> {
    let bytes = unsafe {
        std::slice::from_raw_parts(
            (ev as *const RawInputEvent).cast::<u8>(),
            size_of::<RawInputEvent>(),
        )
    };
    file.write_all(bytes)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// InputMonitorService
// ---------------------------------------------------------------------------

pub struct InputMonitorService {
    state: Arc<Mutex<InputState>>,
    tx: broadcast::Sender<LiveInputSnapshot>,
    active: Arc<AtomicBool>,
    task_spawned: AtomicBool,
    wake: Arc<Notify>,
    last_broadcast: Arc<Mutex<Instant>>,
}

impl Default for InputMonitorService {
    fn default() -> Self {
        Self::new()
    }
}

impl InputMonitorService {
    pub fn new() -> Self {
        let (tx, _rx) = broadcast::channel(64);
        Self {
            state: Arc::new(Mutex::new(InputState::new())),
            tx,
            active: Arc::new(AtomicBool::new(false)),
            task_spawned: AtomicBool::new(false),
            wake: Arc::new(Notify::new()),
            last_broadcast: Arc::new(Mutex::new(
                Instant::now()
                    .checked_sub(BROADCAST_MIN_INTERVAL)
                    .unwrap_or_else(Instant::now),
            )),
        }
    }

    /// Explicitly start background `evdev` polling (even before any subscriber attaches).
    pub fn start(&self) {
        self.active.store(true, Ordering::Release);
        self.ensure_background_task();
        self.wake.notify_one();
    }

    /// Pause explicit background polling (will still run if active subscribers remain).
    pub fn stop(&self) {
        self.active.store(false, Ordering::Release);
        self.wake.notify_one();
    }

    pub fn snapshot(&self) -> LiveInputSnapshot {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.snapshot()
    }

    pub fn subscribe(&self) -> broadcast::Receiver<LiveInputSnapshot> {
        let rx = self.tx.subscribe();
        self.ensure_background_task();
        self.wake.notify_one();
        rx
    }

    pub fn push_private_report(&self, lx: i16, ly: i16, rx: i16, ry: i16, buttons_raw: u32) {
        let (snapshot, buttons_changed) = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let prev = guard.combined_buttons_raw();
            apply_private_report(&mut guard, lx, ly, rx, ry, buttons_raw);
            let changed = guard.combined_buttons_raw() != prev;
            (guard.snapshot(), changed)
        };
        self.maybe_broadcast(snapshot, buttons_changed);
    }

    pub fn push_key_event(&self, key: &str, pressed: bool) {
        let snapshot = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            apply_firmware_key_event(&mut guard, key, pressed);
            guard.snapshot()
        };
        self.maybe_broadcast(snapshot, true);
    }

    pub fn test_rumble(&self, strong: u16, weak: u16, duration_ms: u16) -> Result<()> {
        trigger_evdev_rumble(strong, weak, duration_ms)
    }

    pub fn stop_rumble(&self) -> Result<()> {
        stop_evdev_rumble()
    }

    fn maybe_broadcast(&self, snapshot: LiveInputSnapshot, force: bool) {
        if self.tx.receiver_count() == 0 {
            return;
        }
        let mut last = self.last_broadcast.lock().unwrap_or_else(|e| e.into_inner());
        if force || last.elapsed() >= BROADCAST_MIN_INTERVAL {
            *last = Instant::now();
            let _ = self.tx.send(snapshot);
        }
    }

    fn ensure_background_task(&self) {
        if self
            .task_spawned
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            self.task_spawned.store(false, Ordering::Release);
            return;
        };

        let state = Arc::clone(&self.state);
        let tx = self.tx.clone();
        let active = Arc::clone(&self.active);
        let wake = Arc::clone(&self.wake);
        let last_broadcast = Arc::clone(&self.last_broadcast);

        handle.spawn(async move {
            run_evdev_monitor_loop(state, tx, active, wake, last_broadcast).await;
        });
    }
}

#[cfg(target_os = "linux")]
async fn run_evdev_monitor_loop(
    state: Arc<Mutex<InputState>>,
    tx: broadcast::Sender<LiveInputSnapshot>,
    active: Arc<AtomicBool>,
    wake: Arc<Notify>,
    last_broadcast: Arc<Mutex<Instant>>,
) {
    loop {
        if !active.load(Ordering::Acquire) && tx.receiver_count() == 0 {
            wake.notified().await;
            continue;
        }

        let Some(dev_info) = find_flydigi_evdev() else {
            {
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                if guard.evdev_connected {
                    guard.set_evdev_device(None);
                    let snap = guard.snapshot();
                    let _ = tx.send(snap);
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_millis(500)) => {}
                _ = wake.notified() => {}
            }
            continue;
        };

        let open_res = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&dev_info.path);
        let Ok(file) = open_res else {
            tokio::time::sleep(Duration::from_millis(500)).await;
            continue;
        };

        let ranges = query_evdev_ranges(file.as_raw_fd());
        {
            let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
            guard.set_evdev_device(Some(&dev_info));
            let snap = guard.snapshot();
            let _ = tx.send(snap);
        }

        let state_bg = Arc::clone(&state);
        let tx_bg = tx.clone();
        let active_bg = Arc::clone(&active);
        let last_bc_bg = Arc::clone(&last_broadcast);

        let _ = tokio::task::spawn_blocking(move || {
            poll_evdev_file(file, ranges, state_bg, tx_bg, active_bg, last_bc_bg);
        })
        .await;

        {
            let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
            guard.set_evdev_device(None);
            let snap = guard.snapshot();
            let _ = tx.send(snap);
        }
    }
}

#[cfg(target_os = "linux")]
fn poll_evdev_file(
    mut file: File,
    ranges: EvdevAxisRanges,
    state: Arc<Mutex<InputState>>,
    tx: broadcast::Sender<LiveInputSnapshot>,
    active: Arc<AtomicBool>,
    last_broadcast: Arc<Mutex<Instant>>,
) {
    let fd = file.as_raw_fd();
    let ev_size = size_of::<RawInputEvent>();
    let mut buf = vec![0u8; ev_size * 64];

    while active.load(Ordering::Acquire) || tx.receiver_count() > 0 {
        let mut pfd = libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        };
        let rc = unsafe { libc::poll(&mut pfd as *mut libc::pollfd, 1, 16) };
        if rc < 0 {
            let err = std::io::Error::last_os_error();
            if err.kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            break;
        }
        if (pfd.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL)) != 0 {
            break;
        }

        let mut any_events = false;
        let mut button_changed = false;

        if rc > 0 && (pfd.revents & libc::POLLIN) != 0 {
            loop {
                match file.read(&mut buf) {
                    Ok(0) => return,
                    Ok(n) => {
                        let count = n / ev_size;
                        if count == 0 {
                            break;
                        }
                        any_events = true;
                        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                        for i in 0..count {
                            let mut ev: RawInputEvent = unsafe { zeroed() };
                            unsafe {
                                std::ptr::copy_nonoverlapping(
                                    buf.as_ptr().add(i * ev_size),
                                    (&mut ev as *mut RawInputEvent).cast::<u8>(),
                                    ev_size,
                                );
                            }
                            if guard.apply_evdev_event(ev.type_, ev.code, ev.value, &ranges) {
                                button_changed = true;
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => return,
                }
            }
        }

        if tx.receiver_count() > 0 {
            let mut last = last_broadcast.lock().unwrap_or_else(|e| e.into_inner());
            let should_send = button_changed
                || (any_events && last.elapsed() >= BROADCAST_MIN_INTERVAL)
                || last.elapsed() >= Duration::from_millis(100);
            if should_send {
                *last = Instant::now();
                let snap = {
                    let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                    guard.snapshot()
                };
                let _ = tx.send(snap);
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
async fn run_evdev_monitor_loop(
    state: Arc<Mutex<InputState>>,
    tx: broadcast::Sender<LiveInputSnapshot>,
    active: Arc<AtomicBool>,
    wake: Arc<Notify>,
    last_broadcast: Arc<Mutex<Instant>>,
) {
    loop {
        if !active.load(Ordering::Acquire) && tx.receiver_count() == 0 {
            wake.notified().await;
            continue;
        }

        if tx.receiver_count() > 0 {
            let should_send = {
                let mut last = last_broadcast.lock().unwrap_or_else(|e| e.into_inner());
                if last.elapsed() >= Duration::from_millis(100) {
                    *last = Instant::now();
                    true
                } else {
                    false
                }
            };
            if should_send {
                let snap = {
                    let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                    guard.snapshot()
                };
                let _ = tx.send(snap);
            }
        }

        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
            _ = wake.notified() => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn axis_normalization_handles_signed_and_unsigned_ranges() {
        // Signed 16-bit XInput stick
        let (n_min, r_min) = normalize_stick_axis(-32768, AxisRange::STICK_DEFAULT);
        assert!((n_min + 1.0).abs() < 1e-4);
        assert_eq!(r_min, -32768);

        let (n_max, r_max) = normalize_stick_axis(32767, AxisRange::STICK_DEFAULT);
        assert!((n_max - 1.0).abs() < 1e-4);
        assert_eq!(r_max, 32767);

        // Unsigned 8-bit HID stick (0..=255)
        let u8_range = AxisRange { min: 0, max: 255 };
        let (n_mid, r_mid) = normalize_stick_axis(128, u8_range);
        assert!(n_mid.abs() < 0.01);
        assert!(r_mid.abs() < 200);
        let (n_hi, r_hi) = normalize_stick_axis(255, u8_range);
        assert!((n_hi - 1.0).abs() < 1e-4);
        assert_eq!(r_hi, 32767);

        // 10-bit Xbox trigger (0..=1023)
        let trig_range = AxisRange { min: 0, max: 1023 };
        let (t0, tr0) = normalize_trigger_axis(0, trig_range);
        assert_eq!(t0, 0.0);
        assert_eq!(tr0, 0);
        let (t_half, tr_half) = normalize_trigger_axis(512, trig_range);
        assert!((t_half - 0.5).abs() < 0.01);
        assert!((tr_half as i32 - 128).abs() <= 1);
        let (t_full, tr_full) = normalize_trigger_axis(1023, trig_range);
        assert_eq!(t_full, 1.0);
        assert_eq!(tr_full, 255);
    }

    #[test]
    fn combo_hold_history_tracks_transitions_and_caps_at_16() {
        let mut state = InputState::new();

        // Press A at t=100ms, add M1 at t=250ms, release all at t=600ms.
        apply_firmware_key_event_at(&mut state, "A", true, 100);
        let snap1 = state.snapshot_at(180, 180_000);
        assert_eq!(snap1.buttons, vec!["A"]);
        assert_eq!(snap1.current_hold.as_ref().unwrap().label, "A");
        assert_eq!(snap1.current_hold.as_ref().unwrap().duration_ms, 80);

        apply_firmware_key_event_at(&mut state, "M1", true, 250);
        let snap2 = state.snapshot_at(300, 300_000);
        assert_eq!(snap2.buttons, vec!["A", "M1"]);
        assert_eq!(snap2.current_hold.as_ref().unwrap().label, "A + M1");
        assert_eq!(snap2.history.len(), 1);
        assert_eq!(snap2.history[0].label, "A");
        assert_eq!(snap2.history[0].duration_ms, 150);

        apply_firmware_key_event_at(&mut state, "A", false, 600);
        apply_firmware_key_event_at(&mut state, "M1", false, 600);
        let snap3 = state.snapshot_at(650, 650_000);
        assert!(snap3.current_hold.is_none());
        assert_eq!(snap3.history.len(), 3);
        assert_eq!(snap3.history[1].label, "A + M1");
        assert_eq!(snap3.history[1].duration_ms, 350);
        assert_eq!(snap3.history[2].label, "M1");
        assert_eq!(snap3.history[2].duration_ms, 0);

        // Push 20 more holds and verify ring cap of 16.
        for i in 0..20u64 {
            let t0 = 1000 + i * 100;
            apply_firmware_key_event_at(&mut state, "B", true, t0);
            apply_firmware_key_event_at(&mut state, "B", false, t0 + 40);
        }
        let snap4 = state.snapshot_at(5000, 5_000_000);
        assert_eq!(snap4.history.len(), MAX_HOLD_HISTORY);
        assert_eq!(snap4.history.last().unwrap().duration_ms, 40);
    }

    #[test]
    fn polling_hz_ring_prunes_outside_one_second_window() {
        let mut ring = PollingRateRing::default();
        // Simulate 1000 Hz (1000 us spacing) for 1.5 seconds (1500 events)
        for i in 0..1500u64 {
            ring.record(i * 1_000);
        }
        // At t = 1_499_000 us, events in [499_000..=1_499_000] = 1001 events
        let hz = ring.hz(1_499_000);
        assert!((999..=1001).contains(&hz), "expected ~1000 Hz, got {hz}");

        // Half a second later with no new events, half should have aged out
        let hz_half = ring.hz(1_999_000);
        assert!((499..=501).contains(&hz_half), "expected ~500 Hz, got {hz_half}");

        // More than 1 second later with no new events -> 0 Hz
        assert_eq!(ring.hz(3_000_000), 0);
    }

    #[test]
    fn sysfs_bitmask_parsing_and_private_report_merge() {
        // Bit 0x130 (304) in a 64-bit-word sysfs mask: word 4, bit 48 => 1 << 48 = 0x1000000000000
        if usize::BITS == 64 {
            let mask = "1000000000000 0 0 0 0";
            assert!(sysfs_bitmask_has_bit(mask, BTN_SOUTH as usize));
            assert!(!sysfs_bitmask_has_bit(mask, BTN_EAST as usize));
        }

        let mut state = InputState::new();
        let mask_a_m6 = (1u32 << button_index("A").unwrap()) | (1u32 << button_index("M6").unwrap());
        apply_private_report_at(&mut state, 16384, -32768, 0, 32767, mask_a_m6, 100, 100_000);
        let snap = state.snapshot_at(150, 150_000);
        assert_eq!(snap.source, "gpa6_private");
        assert!(snap.connected);
        assert!((snap.left_stick_x - 0.5).abs() < 0.01);
        assert!((snap.left_stick_y + 1.0).abs() < 1e-4);
        assert_eq!(snap.buttons, vec!["A", "M6"]);
        assert_eq!(snap.polling_hz, 1);
    }
}
