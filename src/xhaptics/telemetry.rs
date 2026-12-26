//! UDP Racing Telemetry Haptics (`127.0.0.1:5300` default).
//!
//! Parses Forza Horizon / Motorsport Data Out (Sled / Dash / FH4-FH5), F1 UDP Car Telemetry,
//! and JSON test packets, synthesizing crisp trigger ABS/lock/slip pulses and stereo grip
//! engine/redline/gear-shift/surface/impact haptics.

use std::f32::consts::PI;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::net::UdpSocket;
use tokio::sync::{broadcast, mpsc};

use crate::error::{FlydigiError, Result};
use crate::xhaptics::audio::CancellationFlag;
use crate::xhaptics::dsp::{
    HAPTIC_SUBSAMPLES, HapticFrame, WAVE_POINTS, WaveSnapshot, float_to_haptic_u8, now_ms,
};

/// Racing haptics preset profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RacingPreset {
    Balanced,
    Enhanced,
    Custom,
}

impl Default for RacingPreset {
    fn default() -> Self {
        Self::Balanced
    }
}

/// Toggle and gain multiplier for an individual racing telemetry haptic event.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingEventSetting {
    pub enabled: bool,
    pub gain: f32,
}

impl RacingEventSetting {
    pub const fn new(enabled: bool, gain: f32) -> Self {
        Self { enabled, gain }
    }
}

/// Event toggles & gains for all 10 racing telemetry channels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingEventGains {
    pub abs: RacingEventSetting,
    pub engine: RacingEventSetting,
    pub impact: RacingEventSetting,
    pub launch_spin: RacingEventSetting,
    pub puddle: RacingEventSetting,
    pub redline: RacingEventSetting,
    pub rough_surface: RacingEventSetting,
    pub gear_shift: RacingEventSetting,
    pub tire_slip: RacingEventSetting,
    pub wheel_lock: RacingEventSetting,
}

impl Default for RacingEventGains {
    fn default() -> Self {
        Self::balanced()
    }
}

impl RacingEventGains {
    pub fn balanced() -> Self {
        Self {
            abs: RacingEventSetting::new(true, 0.85),
            engine: RacingEventSetting::new(true, 0.45),
            impact: RacingEventSetting::new(true, 1.0),
            launch_spin: RacingEventSetting::new(true, 0.70),
            puddle: RacingEventSetting::new(true, 0.65),
            redline: RacingEventSetting::new(true, 0.80),
            rough_surface: RacingEventSetting::new(true, 0.60),
            gear_shift: RacingEventSetting::new(true, 0.85),
            tire_slip: RacingEventSetting::new(true, 0.70),
            wheel_lock: RacingEventSetting::new(true, 0.90),
        }
    }

    pub fn enhanced() -> Self {
        Self {
            abs: RacingEventSetting::new(true, 1.15),
            engine: RacingEventSetting::new(true, 0.65),
            impact: RacingEventSetting::new(true, 1.25),
            launch_spin: RacingEventSetting::new(true, 0.95),
            puddle: RacingEventSetting::new(true, 0.90),
            redline: RacingEventSetting::new(true, 1.05),
            rough_surface: RacingEventSetting::new(true, 0.85),
            gear_shift: RacingEventSetting::new(true, 1.10),
            tire_slip: RacingEventSetting::new(true, 0.95),
            wheel_lock: RacingEventSetting::new(true, 1.15),
        }
    }
}

/// Detection thresholds for racing telemetry synthesis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingThresholds {
    /// Minimum normalized brake pedal input (0.0..=1.0) to trigger ABS/lock evaluation.
    pub brake_force: f32,
    /// Wheel lock slip sensitivity (lower = triggers earlier).
    pub lock_sensitivity: f32,
    /// Minimum vehicle speed (m/s) before road/ABS haptics engage.
    pub min_speed: f32,
    /// Rough surface rumble sensitivity multiplier.
    pub road_sensitivity: f32,
    /// Tire slip ratio threshold (typically ~0.85..=1.25).
    pub slip_threshold: f32,
}

impl Default for RacingThresholds {
    fn default() -> Self {
        Self {
            brake_force: 0.35,
            lock_sensitivity: 0.85,
            min_speed: 3.0,
            road_sensitivity: 1.0,
            slip_threshold: 0.95,
        }
    }
}

/// Complete configuration for the UDP Racing Telemetry Haptics backend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingTelemetryConfig {
    #[serde(default = "default_bind_address")]
    pub bind_address: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub preset: RacingPreset,
    #[serde(default = "default_true")]
    pub enable_grips: bool,
    #[serde(default = "default_true")]
    pub enable_triggers: bool,
    #[serde(default)]
    pub events: RacingEventGains,
    #[serde(default)]
    pub thresholds: RacingThresholds,
}

fn default_bind_address() -> String {
    "127.0.0.1".to_string()
}

fn default_port() -> u16 {
    5300
}

fn default_true() -> bool {
    true
}

impl Default for RacingTelemetryConfig {
    fn default() -> Self {
        Self {
            bind_address: default_bind_address(),
            port: default_port(),
            preset: RacingPreset::Balanced,
            enable_grips: true,
            enable_triggers: true,
            events: RacingEventGains::balanced(),
            thresholds: RacingThresholds::default(),
        }
    }
}

impl RacingTelemetryConfig {
    /// Applies a named preset (`balanced` or `enhanced`) to event gains.
    pub fn apply_preset(&mut self, preset: RacingPreset) {
        self.preset = preset;
        match preset {
            RacingPreset::Balanced => self.events = RacingEventGains::balanced(),
            RacingPreset::Enhanced => self.events = RacingEventGains::enhanced(),
            RacingPreset::Custom => {}
        }
    }
}

/// Normalized racing telemetry snapshot parsed from Forza, F1, or JSON test UDP datagrams.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingTelemetryPacket {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub is_race_on: bool,
    #[serde(default)]
    pub engine_max_rpm: f32,
    #[serde(default)]
    pub current_rpm: f32,
    #[serde(default)]
    pub speed_mps: f32,
    #[serde(default)]
    pub tire_slip_ratio: [f32; 4],
    #[serde(default)]
    pub surface_rumble: [f32; 4],
    #[serde(default)]
    pub tire_in_puddle: [f32; 4],
    #[serde(default)]
    pub brake: f32,
    #[serde(default)]
    pub accel: f32,
    #[serde(default)]
    pub gear: i8,
    #[serde(default)]
    pub norm_suspension_travel: [f32; 4],
    #[serde(default)]
    pub accel_x: f32,
    #[serde(default)]
    pub accel_y: f32,
    #[serde(default)]
    pub accel_z: f32,
    #[serde(default)]
    pub rev_lights_pct: f32,
}

/// Live telemetry metrics exposed to the companion UI and status endpoints.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RacingLiveMetrics {
    pub packets_received: u64,
    pub source: String,
    pub is_race_on: bool,
    pub speed_kmh: f32,
    pub rpm: f32,
    pub max_rpm: f32,
    pub rpm_pct: f32,
    pub gear: i8,
    pub throttle: f32,
    pub brake: f32,
    pub trigger_intensity: f32,
    pub grip_left_intensity: f32,
    pub grip_right_intensity: f32,
    pub active_events: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsonRacingTestPacket {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default = "default_true")]
    is_race_on: bool,
    #[serde(default = "default_max_rpm")]
    engine_max_rpm: f32,
    #[serde(default)]
    current_rpm: f32,
    #[serde(default)]
    speed_mps: f32,
    #[serde(default)]
    tire_slip_ratio: [f32; 4],
    #[serde(default)]
    surface_rumble: [f32; 4],
    #[serde(default)]
    tire_in_puddle: [f32; 4],
    #[serde(default)]
    brake: f32,
    #[serde(default)]
    accel: f32,
    #[serde(default)]
    gear: i8,
    #[serde(default)]
    norm_suspension_travel: [f32; 4],
    #[serde(default)]
    accel_x: f32,
    #[serde(default)]
    accel_y: f32,
    #[serde(default)]
    accel_z: f32,
    #[serde(default)]
    rev_lights_pct: f32,
}

fn default_max_rpm() -> f32 {
    8000.0
}

#[inline]
fn read_i32_le(buf: &[u8], offset: usize) -> i32 {
    i32::from_le_bytes([
        buf[offset],
        buf[offset + 1],
        buf[offset + 2],
        buf[offset + 3],
    ])
}

#[inline]
fn read_u16_le(buf: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([buf[offset], buf[offset + 1]])
}

#[inline]
fn read_f32_le(buf: &[u8], offset: usize) -> f32 {
    let v = f32::from_le_bytes([
        buf[offset],
        buf[offset + 1],
        buf[offset + 2],
        buf[offset + 3],
    ]);
    if v.is_finite() { v } else { 0.0 }
}

/// Parses a UDP datagram from JSON test format, F1 UDP Car Telemetry, or Forza Data Out.
pub fn parse_telemetry_packet(data: &[u8]) -> Option<RacingTelemetryPacket> {
    if data.is_empty() {
        return None;
    }

    // 1. JSON test packet (`{"type":"racing_test",...}`).
    if data[0] == b'{' {
        if let Ok(json_pkt) = serde_json::from_slice::<JsonRacingTestPacket>(data) {
            if json_pkt.kind.is_none() || json_pkt.kind.as_deref() == Some("racing_test") {
                return Some(RacingTelemetryPacket {
                    source: "json-test".to_string(),
                    is_race_on: json_pkt.is_race_on,
                    engine_max_rpm: json_pkt.engine_max_rpm,
                    current_rpm: json_pkt.current_rpm,
                    speed_mps: json_pkt.speed_mps,
                    tire_slip_ratio: json_pkt.tire_slip_ratio,
                    surface_rumble: json_pkt.surface_rumble,
                    tire_in_puddle: json_pkt.tire_in_puddle,
                    brake: json_pkt.brake.clamp(0.0, 1.0),
                    accel: json_pkt.accel.clamp(0.0, 1.0),
                    gear: json_pkt.gear,
                    norm_suspension_travel: json_pkt.norm_suspension_travel,
                    accel_x: json_pkt.accel_x,
                    accel_y: json_pkt.accel_y,
                    accel_z: json_pkt.accel_z,
                    rev_lights_pct: json_pkt.rev_lights_pct.clamp(0.0, 100.0),
                });
            }
        }
        return None;
    }

    // 2. F1 UDP Telemetry (packetFormat >= 2020, packetId == 6 Car Telemetry).
    if let Some(f1) = parse_f1_udp_packet(data) {
        return Some(f1);
    }

    // 3. Forza Horizon / Motorsport Data Out (Sled >= 232, Dash >= 311, FH4/FH5 >= 324).
    if data.len() >= 232 {
        return Some(parse_forza_packet(data));
    }

    None
}

fn parse_f1_udp_packet(data: &[u8]) -> Option<RacingTelemetryPacket> {
    if data.len() < 84 {
        return None;
    }
    let packet_format = read_u16_le(data, 0);
    if !(2020..=2035).contains(&packet_format) {
        return None;
    }

    let (header_size, packet_id, player_idx, entry_stride) = if packet_format >= 2023 {
        if data.len() < 29 {
            return None;
        }
        (29usize, data[6], data[27] as usize, 60usize)
    } else {
        if data.len() < 24 {
            return None;
        }
        (24usize, data[5], data[21] as usize, 60usize)
    };

    // Packet ID 6 = Car Telemetry.
    if packet_id != 6 {
        return None;
    }

    let base = header_size.checked_add(player_idx.checked_mul(entry_stride)?)?;
    if base + 20 > data.len() {
        return None;
    }

    let speed_kmh = f32::from(read_u16_le(data, base));
    let throttle = read_f32_le(data, base + 2).clamp(0.0, 1.0);
    let brake = read_f32_le(data, base + 10).clamp(0.0, 1.0);
    let gear = data[base + 15] as i8;
    let engine_rpm = f32::from(read_u16_le(data, base + 16));
    let rev_lights_pct = f32::from(data[base + 19]).clamp(0.0, 100.0);

    // Estimate max RPM when F1 car telemetry packet doesn't include max RPM directly.
    let estimated_max_rpm = if rev_lights_pct > 20.0 && engine_rpm > 1000.0 {
        (engine_rpm / (0.75 + 0.25 * (rev_lights_pct / 100.0))).max(12_000.0)
    } else {
        13_500.0
    };

    Some(RacingTelemetryPacket {
        source: format!("f1-{packet_format}"),
        is_race_on: true,
        engine_max_rpm: estimated_max_rpm,
        current_rpm: engine_rpm,
        speed_mps: speed_kmh / 3.6,
        tire_slip_ratio: [0.0; 4],
        surface_rumble: [0.0; 4],
        tire_in_puddle: [0.0; 4],
        brake,
        accel: throttle,
        gear,
        norm_suspension_travel: [0.0; 4],
        accel_x: 0.0,
        accel_y: 0.0,
        accel_z: 0.0,
        rev_lights_pct,
    })
}

fn parse_forza_packet(data: &[u8]) -> RacingTelemetryPacket {
    let is_race_on = read_i32_le(data, 0) != 0;
    let engine_max_rpm = read_f32_le(data, 8);
    let current_rpm = read_f32_le(data, 16);

    let accel_x = read_f32_le(data, 20);
    let accel_y = read_f32_le(data, 24);
    let accel_z = read_f32_le(data, 28);

    let vel_x = read_f32_le(data, 32);
    let vel_y = read_f32_le(data, 36);
    let vel_z = read_f32_le(data, 40);
    let mut speed_mps = (vel_x * vel_x + vel_y * vel_y + vel_z * vel_z).sqrt();

    let norm_suspension_travel = [
        read_f32_le(data, 68),
        read_f32_le(data, 72),
        read_f32_le(data, 76),
        read_f32_le(data, 80),
    ];

    let tire_slip_ratio = [
        read_f32_le(data, 84),
        read_f32_le(data, 88),
        read_f32_le(data, 92),
        read_f32_le(data, 96),
    ];

    let tire_in_puddle = [
        read_f32_le(data, 116),
        read_f32_le(data, 120),
        read_f32_le(data, 124),
        read_f32_le(data, 128),
    ];

    let surface_rumble = [
        read_f32_le(data, 152),
        read_f32_le(data, 156),
        read_f32_le(data, 160),
        read_f32_le(data, 164),
    ];

    let mut accel = 0.0f32;
    let mut brake = 0.0f32;
    let mut gear = 0i8;
    let source;

    if data.len() >= 324 {
        // Forza Horizon 4/5 inserts a 12-byte unknown buffer between Sled (232) and Dash (244).
        source = "forza-fh";
        let dash = 244;
        let dash_speed = read_f32_le(data, dash + 12);
        if dash_speed > 0.0 {
            speed_mps = dash_speed;
        }
        accel = f32::from(data[dash + 71]) / 255.0;
        brake = f32::from(data[dash + 72]) / 255.0;
        gear = data[dash + 75] as i8;
    } else if data.len() >= 311 {
        // Forza Motorsport 7 / 2023 Dash format (311+ bytes, dash begins at 232).
        source = "forza-dash";
        let dash = 232;
        let dash_speed = read_f32_le(data, dash + 12);
        if dash_speed > 0.0 {
            speed_mps = dash_speed;
        }
        accel = f32::from(data[dash + 71]) / 255.0;
        brake = f32::from(data[dash + 72]) / 255.0;
        gear = data[dash + 75] as i8;
    } else {
        source = "forza-sled";
    }

    let rpm_pct = if engine_max_rpm > 1.0 {
        (current_rpm / engine_max_rpm * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    RacingTelemetryPacket {
        source: source.to_string(),
        is_race_on,
        engine_max_rpm,
        current_rpm,
        speed_mps,
        tire_slip_ratio,
        surface_rumble,
        tire_in_puddle,
        brake,
        accel,
        gear,
        norm_suspension_travel,
        accel_x,
        accel_y,
        accel_z,
        rev_lights_pct: rpm_pct,
    }
}

/// Synthesizes an 8-sample [`HapticFrame`] and [`RacingLiveMetrics`] from telemetry.
pub fn synthesize_racing_haptics(
    pkt: &RacingTelemetryPacket,
    prev_pkt: Option<&RacingTelemetryPacket>,
    cfg: &RacingTelemetryConfig,
) -> (HapticFrame, RacingLiveMetrics) {
    let rpm_pct = if pkt.engine_max_rpm > 1.0 {
        (pkt.current_rpm / pkt.engine_max_rpm * 100.0).clamp(0.0, 100.0)
    } else {
        pkt.rev_lights_pct.clamp(0.0, 100.0)
    };

    let mut metrics = RacingLiveMetrics {
        packets_received: 1,
        source: pkt.source.clone(),
        is_race_on: pkt.is_race_on,
        speed_kmh: pkt.speed_mps * 3.6,
        rpm: pkt.current_rpm,
        max_rpm: pkt.engine_max_rpm,
        rpm_pct,
        gear: pkt.gear,
        throttle: pkt.accel,
        brake: pkt.brake,
        trigger_intensity: 0.0,
        grip_left_intensity: 0.0,
        grip_right_intensity: 0.0,
        active_events: Vec::new(),
    };

    if !pkt.is_race_on {
        return (HapticFrame::neutral(), metrics);
    }

    let ev = &cfg.events;
    let th = &cfg.thresholds;
    let moving = pkt.speed_mps >= th.min_speed;

    let max_slip = pkt
        .tire_slip_ratio
        .iter()
        .map(|s| s.abs())
        .fold(0.0f32, f32::max);

    // --- Trigger channel: ABS, wheel lock, tire slip, launch spin ---
    let mut trigger_amp = 0.0f32;
    let mut trigger_pulse_hz = 75.0f32;

    if cfg.enable_triggers {
        if ev.abs.enabled && moving && pkt.brake >= th.brake_force && max_slip >= th.lock_sensitivity
        {
            let strength = ((pkt.brake - th.brake_force) / (1.0 - th.brake_force).max(0.1))
                .clamp(0.25, 1.0)
                * ev.abs.gain;
            trigger_amp = trigger_amp.max(strength);
            trigger_pulse_hz = 45.0;
            metrics.active_events.push("abs".to_string());
        }

        if ev.wheel_lock.enabled
            && moving
            && pkt.brake >= th.brake_force
            && max_slip >= th.lock_sensitivity * 1.15
        {
            let strength = ((max_slip - th.lock_sensitivity) * 0.8 + 0.35).clamp(0.0, 1.0)
                * ev.wheel_lock.gain;
            trigger_amp = trigger_amp.max(strength);
            trigger_pulse_hz = 60.0;
            metrics.active_events.push("wheel_lock".to_string());
        }

        if ev.tire_slip.enabled && moving && max_slip >= th.slip_threshold {
            let strength =
                ((max_slip - th.slip_threshold) * 0.7 + 0.25).clamp(0.0, 1.0) * ev.tire_slip.gain;
            trigger_amp = trigger_amp.max(strength);
            metrics.active_events.push("tire_slip".to_string());
        }

        if ev.launch_spin.enabled
            && pkt.accel >= 0.75
            && pkt.speed_mps < 20.0
            && max_slip >= th.slip_threshold
        {
            let strength = (pkt.accel * 0.85 * ev.launch_spin.gain).clamp(0.0, 1.0);
            trigger_amp = trigger_amp.max(strength);
            trigger_pulse_hz = 95.0;
            metrics.active_events.push("launch_spin".to_string());
        }
    }
    trigger_amp = trigger_amp.clamp(0.0, 1.0);

    // --- Grip channels (stereo L/R): engine, redline, gear shift, surface, puddle, impact ---
    let mut grip_l = 0.0f32;
    let mut grip_r = 0.0f32;
    let mut grip_freq_hz = 65.0f32;

    if cfg.enable_grips {
        if ev.engine.enabled && rpm_pct > 5.0 {
            let eng = ((rpm_pct / 100.0).powf(1.3) * 0.45 * ev.engine.gain).clamp(0.0, 0.7);
            grip_l += eng;
            grip_r += eng;
            grip_freq_hz = 45.0 + (rpm_pct / 100.0) * 85.0;
            metrics.active_events.push("engine".to_string());
        }

        if ev.redline.enabled && (rpm_pct >= 92.0 || pkt.rev_lights_pct >= 90.0) {
            let red = (0.75 * ev.redline.gain).clamp(0.0, 1.0);
            grip_l = grip_l.max(red);
            grip_r = grip_r.max(red);
            grip_freq_hz = 140.0;
            metrics.active_events.push("redline".to_string());
        }

        if ev.gear_shift.enabled
            && let Some(prev) = prev_pkt
            && prev.is_race_on
            && prev.gear != pkt.gear
            && pkt.gear > 0
        {
            let shift = (0.85 * ev.gear_shift.gain).clamp(0.0, 1.0);
            grip_l = grip_l.max(shift);
            grip_r = grip_r.max(shift);
            grip_freq_hz = 75.0;
            metrics.active_events.push("gear_shift".to_string());
        }

        if ev.rough_surface.enabled && moving {
            let left_surf = (pkt.surface_rumble[0].abs() + pkt.surface_rumble[2].abs()) * 0.5;
            let right_surf = (pkt.surface_rumble[1].abs() + pkt.surface_rumble[3].abs()) * 0.5;
            let scale = th.road_sensitivity * ev.rough_surface.gain;
            if left_surf > 0.05 || right_surf > 0.05 {
                grip_l += (left_surf * scale).clamp(0.0, 0.8);
                grip_r += (right_surf * scale).clamp(0.0, 0.8);
                metrics.active_events.push("rough_surface".to_string());
            }
        }

        if ev.puddle.enabled && moving {
            let left_pud = (pkt.tire_in_puddle[0].abs() + pkt.tire_in_puddle[2].abs()) * 0.5;
            let right_pud = (pkt.tire_in_puddle[1].abs() + pkt.tire_in_puddle[3].abs()) * 0.5;
            if left_pud > 0.1 || right_pud > 0.1 {
                grip_l += (left_pud * 0.6 * ev.puddle.gain).clamp(0.0, 0.75);
                grip_r += (right_pud * 0.6 * ev.puddle.gain).clamp(0.0, 0.75);
                metrics.active_events.push("puddle".to_string());
            }
        }

        if ev.impact.enabled
            && let Some(prev) = prev_pkt
            && prev.is_race_on
        {
            let dx = pkt.accel_x - prev.accel_x;
            let dy = pkt.accel_y - prev.accel_y;
            let dz = pkt.accel_z - prev.accel_z;
            let jerk = (dx * dx + dy * dy + dz * dz).sqrt();
            if jerk > 18.0 {
                let imp = (((jerk - 18.0) / 40.0).clamp(0.35, 1.0) * ev.impact.gain).clamp(0.0, 1.0);
                // Directional bias from lateral acceleration delta.
                let l_bias = if dx < 0.0 { 1.0 } else { 0.75 };
                let r_bias = if dx > 0.0 { 1.0 } else { 0.75 };
                grip_l = grip_l.max(imp * l_bias);
                grip_r = grip_r.max(imp * r_bias);
                metrics.active_events.push("impact".to_string());
            }
        }
    }

    grip_l = grip_l.clamp(0.0, 1.0);
    grip_r = grip_r.clamp(0.0, 1.0);

    metrics.trigger_intensity = trigger_amp;
    metrics.grip_left_intensity = grip_l;
    metrics.grip_right_intensity = grip_r;

    // Synthesize 8 sub-samples across the ~10.67 ms window (~750 Hz carrier).
    let dt = 1.0 / 750.0;
    let mut samples = [[128u8; 3]; HAPTIC_SUBSAMPLES];
    for (i, sample) in samples.iter_mut().enumerate() {
        let t = (i as f32 + 0.5) * dt;
        let trig_wave = (2.0 * PI * trigger_pulse_hz * t).sin();
        let gl_wave = (2.0 * PI * grip_freq_hz * t).sin();
        let gr_wave = (2.0 * PI * grip_freq_hz * t + PI).sin();

        *sample = [
            float_to_haptic_u8(trigger_amp * trig_wave),
            float_to_haptic_u8(grip_l * gl_wave),
            float_to_haptic_u8(grip_r * gr_wave),
        ];
    }

    (HapticFrame { samples }, metrics)
}

/// Runs the async UDP Racing Telemetry listener on `cfg.bind_address:cfg.port`.
pub async fn run_udp_telemetry_listener(
    cfg: RacingTelemetryConfig,
    frame_tx: mpsc::Sender<HapticFrame>,
    wave_tx: broadcast::Sender<WaveSnapshot>,
    metrics: Arc<RwLock<RacingLiveMetrics>>,
    stop: CancellationFlag,
) -> Result<()> {
    let bind_addr = format!("{}:{}", cfg.bind_address, cfg.port);
    let socket = UdpSocket::bind(&bind_addr)
        .await
        .map_err(|e| FlydigiError::Protocol(format!("Failed to bind UDP {bind_addr}: {e}")))?;

    let mut buf = [0u8; 2048];
    let mut prev_pkt: Option<RacingTelemetryPacket> = None;
    let mut packet_count: u64 = 0;

    let mut wave_tl = vec![0.0f32; WAVE_POINTS];
    let mut wave_tr = vec![0.0f32; WAVE_POINTS];
    let mut wave_gl = vec![0.0f32; WAVE_POINTS];
    let mut wave_gr = vec![0.0f32; WAVE_POINTS];

    while !stop.is_cancelled() {
        let recv = tokio::time::timeout(Duration::from_millis(150), socket.recv(&mut buf)).await;
        let Ok(Ok(len)) = recv else {
            continue;
        };

        let Some(pkt) = parse_telemetry_packet(&buf[..len]) else {
            continue;
        };

        packet_count = packet_count.saturating_add(1);
        let (frame, mut live) = synthesize_racing_haptics(&pkt, prev_pkt.as_ref(), &cfg);
        live.packets_received = packet_count;

        if let Ok(mut guard) = metrics.write() {
            *guard = live.clone();
        }

        let _ = frame_tx.try_send(frame);

        // Update 64-point oscilloscope buffers from the 8 haptic sub-samples.
        let keep = WAVE_POINTS - HAPTIC_SUBSAMPLES;
        wave_tl.copy_within(HAPTIC_SUBSAMPLES.., 0);
        wave_tr.copy_within(HAPTIC_SUBSAMPLES.., 0);
        wave_gl.copy_within(HAPTIC_SUBSAMPLES.., 0);
        wave_gr.copy_within(HAPTIC_SUBSAMPLES.., 0);
        for i in 0..HAPTIC_SUBSAMPLES {
            let t = (f32::from(frame.samples[i][0]) - 128.0) / 127.0;
            let gl = (f32::from(frame.samples[i][1]) - 128.0) / 127.0;
            let gr = (f32::from(frame.samples[i][2]) - 128.0) / 127.0;
            wave_tl[keep + i] = t;
            wave_tr[keep + i] = t;
            wave_gl[keep + i] = gl;
            wave_gr[keep + i] = gr;
        }

        let _ = wave_tx.send(WaveSnapshot {
            ts_ms: now_ms(),
            audio_in: vec![0.0; WAVE_POINTS],
            trigger_left_out: wave_tl.clone(),
            trigger_right_out: wave_tr.clone(),
            grip_left_out: wave_gl.clone(),
            grip_right_out: wave_gr.clone(),
            rms_db: -60.0 + live.rpm_pct * 0.6,
            auto_gain_db: 0.0,
            active_backend: "racing-telemetry".to_string(),
        });

        prev_pkt = Some(pkt);
    }

    Ok(())
}
