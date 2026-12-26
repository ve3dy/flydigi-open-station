//! Flydigi X-Haptics DSP profile catalog and real-time audio-to-haptics processor.
//!
//! Embeds all official Flydigi Space Station 5 DSP presets directly into the binary
//! and implements a pure-Rust 512-point radix-2 FFT spectral-flux / HPSS-style
//! audio-to-haptics pipeline outputting 8-sample `0x57` realtime frames (~750 Hz)
//! alongside 64-point oscilloscope snapshots.

use std::collections::BTreeMap;
use std::f32::consts::PI;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{FlydigiError, Result};

/// Audio sample rate expected by the DSP pipeline (48 kHz stereo).
pub const SAMPLE_RATE: f32 = 48_000.0;
/// FFT and hop size in stereo frames (512 frames @ 48 kHz ≈ 10.67 ms).
pub const HOP_SIZE: usize = 512;
/// Number of unique positive frequency bins for a 512-point real FFT.
const FFT_BINS: usize = HOP_SIZE / 2 + 1;
/// Number of points emitted per channel in [`WaveSnapshot`].
pub const WAVE_POINTS: usize = 64;
/// Number of haptic sub-samples per 512-frame hop (matches GPA6 `0x57`).
pub const HAPTIC_SUBSAMPLES: usize = 8;

/// Localized display text used in Flydigi JSON profiles.
///
/// Some presets store a plain string while schema v3 game profiles store `{ "zh", "en" }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum LocalizedText {
    Plain(String),
    Bilingual {
        #[serde(default)]
        zh: String,
        #[serde(default)]
        en: String,
    },
}

impl Default for LocalizedText {
    fn default() -> Self {
        Self::Plain(String::new())
    }
}

impl LocalizedText {
    /// Returns English text when available, falling back to Chinese or plain string.
    pub fn display(&self) -> &str {
        match self {
            Self::Plain(s) => s.as_str(),
            Self::Bilingual { zh, en } => {
                if !en.is_empty() {
                    en.as_str()
                } else {
                    zh.as_str()
                }
            }
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_one() -> f32 {
    1.0
}

fn default_schema_v3() -> u32 {
    3
}

fn default_handover_ms() -> f32 {
    70.0
}

/// Auto-gain DSP profile (`assets/xhaptics/dsp_profiles/auto_gain/*.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoGainProfile {
    #[serde(default)]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub module: String,
    #[serde(default)]
    pub attack_deadband_db: f32,
    #[serde(default)]
    pub attack_discount_db: f32,
    #[serde(default)]
    pub attack_hold_seconds: f32,
    #[serde(default)]
    pub band_high_percentile: f32,
    #[serde(default)]
    pub band_low_percentile: f32,
    #[serde(default)]
    pub confidence_end_db: f32,
    #[serde(default)]
    pub confidence_slope: f32,
    #[serde(default)]
    pub confidence_start_db: f32,
    #[serde(default)]
    pub history_seconds: f32,
    #[serde(default = "default_max_peak_db")]
    pub max_current_peak_db: f32,
    #[serde(default = "default_min_peak_db")]
    pub min_current_peak_db: f32,
    #[serde(default)]
    pub peak_percentile: f32,
    #[serde(default)]
    pub release_deadband_db: f32,
    #[serde(default = "default_one")]
    pub release_max_db_per_sec: f32,
    #[serde(default = "default_silence_freeze_db")]
    pub silence_freeze_below_db: f32,
    #[serde(default = "default_target_level_db")]
    pub target_level_db: f32,
    #[serde(default = "default_autogain_low_hz")]
    pub auto_gain_band_low_hz: f32,
    #[serde(default = "default_autogain_high_hz")]
    pub auto_gain_band_high_hz: f32,
}

fn default_max_peak_db() -> f32 {
    -2.0
}
fn default_min_peak_db() -> f32 {
    -25.0
}
fn default_silence_freeze_db() -> f32 {
    -120.0
}
fn default_target_level_db() -> f32 {
    -7.0
}
fn default_autogain_low_hz() -> f32 {
    50.0
}
fn default_autogain_high_hz() -> f32 {
    300.0
}

/// Frequency band mapping parameters inside `mapper.bands`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapperBand {
    #[serde(default)]
    pub low_hz: f32,
    #[serde(default)]
    pub high_hz: f32,
    #[serde(default = "default_threshold_db")]
    pub threshold_db: f32,
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default = "default_one")]
    pub attack_ms: f32,
    #[serde(default = "default_release_ms")]
    pub release_ms: f32,
    #[serde(default)]
    pub carrier_hz: Option<f32>,
}

fn default_threshold_db() -> f32 {
    -32.0
}
fn default_release_ms() -> f32 {
    12.0
}

/// Mapper section shared by grip, trigger, and fusion DSP presets.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapperConfig {
    #[serde(default)]
    pub bands: Vec<MapperBand>,
    #[serde(default)]
    pub phase_offset_r_deg: f32,
}

/// HPSS transient extraction parameters used in grip and trigger DSP presets.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HpssConfig {
    #[serde(default = "default_abs_floor_db")]
    pub abs_floor_db: f32,
    #[serde(default = "default_analysis_low_hz")]
    pub analysis_low_hz: f32,
    #[serde(default = "default_analysis_high_hz")]
    pub analysis_high_hz: f32,
    #[serde(default = "default_enhance_decay_ms")]
    pub enhance_decay_ms: f32,
    #[serde(default = "default_enhance_lockout_ms")]
    pub enhance_lockout_ms: f32,
    #[serde(default = "default_enhance_max_db")]
    pub enhance_max_db: f32,
    #[serde(default)]
    pub event_occupancy_threshold: f32,
    #[serde(default = "default_flux_floor_db")]
    pub flux_floor_db: f32,
    #[serde(default = "default_analysis_high_hz")]
    pub flux_high_hz: f32,
    #[serde(default = "default_flux_low_hz")]
    pub flux_low_hz: f32,
    #[serde(default)]
    pub harmonic_percentile: f32,
    #[serde(default)]
    pub harmonic_tolerance_hz: f32,
    #[serde(default = "default_harmonic_window_ms")]
    pub harmonic_window_ms: f32,
    #[serde(default = "default_mask_floor")]
    pub mask_floor: f32,
    #[serde(default = "default_mask_power")]
    pub mask_power: f32,
    #[serde(default)]
    pub occupancy_band_count: u32,
    #[serde(default)]
    pub occupancy_contrast_db: f32,
    #[serde(default)]
    pub occupancy_flatness_min: f32,
    #[serde(default)]
    pub occupancy_narrow_gain: f32,
    #[serde(default)]
    pub occupancy_threshold: f32,
    #[serde(default = "default_onset_threshold")]
    pub onset_threshold: f32,
    #[serde(default)]
    pub peak_clip_high_hz: f32,
    #[serde(default)]
    pub peak_clip_low_hz: f32,
    #[serde(default)]
    pub peak_clip_ratio_db: f32,
    #[serde(default)]
    pub peak_clip_transition_hz: f32,
    #[serde(default)]
    pub percussive_span_hz: f32,
}

fn default_abs_floor_db() -> f32 {
    -75.0
}
fn default_analysis_low_hz() -> f32 {
    300.0
}
fn default_analysis_high_hz() -> f32 {
    12_000.0
}
fn default_enhance_decay_ms() -> f32 {
    20.0
}
fn default_enhance_lockout_ms() -> f32 {
    30.0
}
fn default_enhance_max_db() -> f32 {
    5.0
}
fn default_flux_floor_db() -> f32 {
    -30.0
}
fn default_flux_low_hz() -> f32 {
    1800.0
}
fn default_harmonic_window_ms() -> f32 {
    250.0
}
fn default_mask_floor() -> f32 {
    0.4
}
fn default_mask_power() -> f32 {
    2.0
}
fn default_onset_threshold() -> f32 {
    2.5
}

impl Default for HpssConfig {
    fn default() -> Self {
        Self {
            abs_floor_db: default_abs_floor_db(),
            analysis_low_hz: default_analysis_low_hz(),
            analysis_high_hz: default_analysis_high_hz(),
            enhance_decay_ms: default_enhance_decay_ms(),
            enhance_lockout_ms: default_enhance_lockout_ms(),
            enhance_max_db: default_enhance_max_db(),
            event_occupancy_threshold: 0.2,
            flux_floor_db: default_flux_floor_db(),
            flux_high_hz: default_analysis_high_hz(),
            flux_low_hz: default_flux_low_hz(),
            harmonic_percentile: 25.0,
            harmonic_tolerance_hz: 100.0,
            harmonic_window_ms: default_harmonic_window_ms(),
            mask_floor: default_mask_floor(),
            mask_power: default_mask_power(),
            occupancy_band_count: 12,
            occupancy_contrast_db: 5.0,
            occupancy_flatness_min: 0.0,
            occupancy_narrow_gain: 0.5,
            occupancy_threshold: 0.3,
            onset_threshold: default_onset_threshold(),
            peak_clip_high_hz: 5000.0,
            peak_clip_low_hz: 0.0,
            peak_clip_ratio_db: 9.0,
            peak_clip_transition_hz: 500.0,
            percussive_span_hz: 300.0,
        }
    }
}

/// Grip DSP profile (`assets/xhaptics/dsp_profiles/grip_dsp/*.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GripDspProfile {
    #[serde(default)]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub module: String,
    #[serde(default)]
    pub variant: Option<String>,
    #[serde(default)]
    pub algorithm: Option<String>,
    #[serde(default)]
    pub algorithm_version: Option<String>,
    #[serde(default)]
    pub normalize_mix: bool,
    #[serde(default)]
    pub hpss: Option<HpssConfig>,
    #[serde(default)]
    pub mapper: Option<MapperConfig>,
    /// Legacy v1/v2 `gripDsp` payload preserved verbatim.
    #[serde(default)]
    pub grip_dsp: Option<serde_json::Value>,
}

impl GripDspProfile {
    /// Returns active mapper bands, synthesizing equivalent bands for legacy v1/v2 presets.
    pub fn effective_bands(&self) -> Vec<MapperBand> {
        if let Some(mapper) = &self.mapper
            && !mapper.bands.is_empty()
        {
            return mapper.bands.clone();
        }
        vec![
            MapperBand {
                low_hz: 80.0,
                high_hz: 600.0,
                threshold_db: -34.0,
                gain_db: 7.0,
                attack_ms: 1.0,
                release_ms: 24.0,
                carrier_hz: Some(65.0),
            },
            MapperBand {
                low_hz: 600.0,
                high_hz: 3000.0,
                threshold_db: -32.0,
                gain_db: 8.0,
                attack_ms: 1.0,
                release_ms: 14.0,
                carrier_hz: Some(95.0),
            },
            MapperBand {
                low_hz: 3000.0,
                high_hz: 12_000.0,
                threshold_db: -35.0,
                gain_db: 10.0,
                attack_ms: 1.0,
                release_ms: 6.0,
                carrier_hz: Some(165.0),
            },
        ]
    }

    pub fn phase_offset_r_deg(&self) -> f32 {
        self.mapper
            .as_ref()
            .map(|m| m.phase_offset_r_deg)
            .unwrap_or(180.0)
    }
}

/// Trigger DSP profile (`assets/xhaptics/dsp_profiles/trigger_dsp/*.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerDspProfile {
    #[serde(default)]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub module: String,
    #[serde(default)]
    pub algorithm: Option<String>,
    #[serde(default)]
    pub algorithm_version: Option<String>,
    #[serde(default)]
    pub normalize_mix: bool,
    #[serde(default)]
    pub hpss: Option<HpssConfig>,
    #[serde(default)]
    pub mapper: Option<MapperConfig>,
}

impl TriggerDspProfile {
    pub fn effective_bands(&self) -> Vec<MapperBand> {
        if let Some(mapper) = &self.mapper
            && !mapper.bands.is_empty()
        {
            return mapper.bands.clone();
        }
        vec![
            MapperBand {
                low_hz: 1000.0,
                high_hz: 2500.0,
                threshold_db: -30.0,
                gain_db: 4.0,
                attack_ms: 1.0,
                release_ms: 10.0,
                carrier_hz: Some(60.0),
            },
            MapperBand {
                low_hz: 2500.0,
                high_hz: 5000.0,
                threshold_db: -32.0,
                gain_db: 6.0,
                attack_ms: 1.0,
                release_ms: 5.0,
                carrier_hz: Some(80.0),
            },
            MapperBand {
                low_hz: 5000.0,
                high_hz: 12_000.0,
                threshold_db: -32.0,
                gain_db: 8.0,
                attack_ms: 1.0,
                release_ms: 3.0,
                carrier_hz: Some(130.0),
            },
        ]
    }
}

/// Fusion DSP profile (`assets/xhaptics/dsp_profiles/fusion_dsp/*.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FusionDspProfile {
    #[serde(default)]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub module: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub carriers: Option<serde_json::Value>,
    #[serde(default)]
    pub mapper: Option<MapperConfig>,
    #[serde(default = "default_one")]
    pub mismatch_ratio: f32,
    #[serde(default = "default_one")]
    pub output_gain_left: f32,
    #[serde(default = "default_one")]
    pub output_gain_right: f32,
    #[serde(default = "default_one")]
    pub supplement_gain: f32,
    #[serde(default)]
    pub target: Option<serde_json::Value>,
    #[serde(default)]
    pub window: Option<serde_json::Value>,
    #[serde(default)]
    pub window_delay_ms: f32,
}

impl FusionDspProfile {
    pub fn effective_bands(&self) -> Vec<MapperBand> {
        if let Some(mapper) = &self.mapper
            && !mapper.bands.is_empty()
        {
            return mapper.bands.clone();
        }
        vec![MapperBand {
            low_hz: 300.0,
            high_hz: 3000.0,
            threshold_db: -30.0,
            gain_db: 8.0,
            attack_ms: 1.0,
            release_ms: 10.0,
            carrier_hz: Some(90.0),
        }]
    }
}

/// Per-channel voice activity detector parameters.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceVadChannelConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_confirm_windows")]
    pub confirm_windows: u32,
    #[serde(default = "default_hold_windows")]
    pub hold_windows: u32,
    #[serde(default = "default_p_voice_start")]
    pub p_voice_start: f32,
    #[serde(default = "default_p_voice_full")]
    pub p_voice_full: f32,
    #[serde(default = "default_vad_min_gain")]
    pub min_gain: f32,
}

fn default_confirm_windows() -> u32 {
    2
}
fn default_hold_windows() -> u32 {
    1
}
fn default_p_voice_start() -> f32 {
    0.2
}
fn default_p_voice_full() -> f32 {
    0.35
}
fn default_vad_min_gain() -> f32 {
    0.05
}

impl Default for VoiceVadChannelConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            confirm_windows: 2,
            hold_windows: 1,
            p_voice_start: 0.2,
            p_voice_full: 0.35,
            min_gain: 0.05,
        }
    }
}

/// Voice VAD profile (`assets/xhaptics/dsp_profiles/voice_vad/*.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceVadProfile {
    #[serde(default)]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub module: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub grip: VoiceVadChannelConfig,
    #[serde(default)]
    pub trigger: VoiceVadChannelConfig,
}

/// Composer soft-knee output shaper channel configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerChannelConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_one")]
    pub ceiling: f32,
    #[serde(default)]
    pub drive_gain_db: f32,
    #[serde(default = "default_knee")]
    pub knee: f32,
    #[serde(default = "default_resonance_release_ms")]
    pub resonance_release_ms: f32,
    #[serde(default = "default_resonance_rms_limit")]
    pub resonance_rms_limit: f32,
}

fn default_knee() -> f32 {
    0.7
}
fn default_resonance_release_ms() -> f32 {
    40.0
}
fn default_resonance_rms_limit() -> f32 {
    1.25
}

impl Default for ComposerChannelConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            ceiling: 1.0,
            drive_gain_db: 0.0,
            knee: 0.9,
            resonance_release_ms: 40.0,
            resonance_rms_limit: 1.25,
        }
    }
}

/// Final USB output composer profile (`assets/xhaptics/dsp_profiles/composer/default.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerProfile {
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub module: String,
    #[serde(default)]
    pub grip: ComposerChannelConfig,
    #[serde(default)]
    pub trigger: ComposerChannelConfig,
}

/// Friendly high-level mode for grip or trigger haptics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum XHapticsPartMode {
    Off,
    Pure,
    Audio,
    Full,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoGainRef {
    pub profile: String,
}

impl Default for AutoGainRef {
    fn default() -> Self {
        Self {
            profile: "auto_gain/responsive".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MixChannelRef {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_one")]
    pub gain: f32,
    pub profile: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerFusionRef {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_one")]
    pub gain: f32,
    #[serde(default = "default_left_weight")]
    pub left_weight: f32,
    #[serde(default = "default_right_weight")]
    pub right_weight: f32,
    pub profile: String,
}

fn default_left_weight() -> f32 {
    0.2
}
fn default_right_weight() -> f32 {
    0.8
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GripMixConfig {
    pub fusion: MixChannelRef,
    pub grip: MixChannelRef,
    #[serde(default = "default_handover_ms")]
    pub handover_ms: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GripSectionConfig {
    pub mix: GripMixConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerMixConfig {
    pub fusion: TriggerFusionRef,
    pub trigger: MixChannelRef,
    #[serde(default = "default_handover_ms")]
    pub handover_ms: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerSectionConfig {
    pub mix: TriggerMixConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceVadRef {
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub profile: String,
}

impl Default for VoiceVadRef {
    fn default() -> Self {
        Self {
            enabled: true,
            profile: "voice_vad/strict".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeMixConfig {
    #[serde(default = "default_fusion_release_ms")]
    pub fusion_release_ms: f32,
    #[serde(default = "default_grip_active_hold_sec")]
    pub grip_active_hold_sec: f32,
    #[serde(default = "default_trigger_duck_grip_pct")]
    pub trigger_duck_grip_pct: f32,
    #[serde(default = "default_trigger_duck_user_index")]
    pub trigger_duck_user_index: i32,
    #[serde(default = "default_one")]
    pub trigger_mix_curve: f32,
    #[serde(default = "default_trigger_mix_full_pct")]
    pub trigger_mix_full_pct: f32,
    #[serde(default = "default_trigger_mix_start_pct")]
    pub trigger_mix_start_pct: f32,
}

fn default_fusion_release_ms() -> f32 {
    100.0
}
fn default_grip_active_hold_sec() -> f32 {
    900.0
}
fn default_trigger_duck_grip_pct() -> f32 {
    20.0
}
fn default_trigger_duck_user_index() -> i32 {
    -1
}
fn default_trigger_mix_full_pct() -> f32 {
    20.0
}
fn default_trigger_mix_start_pct() -> f32 {
    10.0
}

impl Default for RuntimeMixConfig {
    fn default() -> Self {
        Self {
            fusion_release_ms: 100.0,
            grip_active_hold_sec: 900.0,
            trigger_duck_grip_pct: 20.0,
            trigger_duck_user_index: -1,
            trigger_mix_curve: 1.0,
            trigger_mix_full_pct: 20.0,
            trigger_mix_start_pct: 10.0,
        }
    }
}

/// Flydigi X-Haptics Game Profile (schemaVersion 3 compatible).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsGameConfig {
    #[serde(default = "default_schema_v3")]
    pub schema_version: u32,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub display_name: LocalizedText,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub auto_gain: AutoGainRef,
    pub grip: GripSectionConfig,
    pub trigger: TriggerSectionConfig,
    #[serde(default)]
    pub voice_vad: VoiceVadRef,
    #[serde(default)]
    pub runtime: RuntimeMixConfig,
}

impl Default for XHapticsGameConfig {
    fn default() -> Self {
        Self {
            schema_version: 3,
            id: "default".to_string(),
            display_name: LocalizedText::Bilingual {
                zh: "默认配置".to_string(),
                en: "Default configuration".to_string(),
            },
            description: LocalizedText::default(),
            enabled: true,
            auto_gain: AutoGainRef::default(),
            grip: GripSectionConfig {
                mix: GripMixConfig {
                    fusion: MixChannelRef {
                        enabled: true,
                        gain: 0.8,
                        profile: "fusion_dsp/texture-high".to_string(),
                    },
                    grip: MixChannelRef {
                        enabled: true,
                        gain: 0.3,
                        profile: "grip_dsp/hpss-balanced".to_string(),
                    },
                    handover_ms: 70.0,
                },
            },
            trigger: TriggerSectionConfig {
                mix: TriggerMixConfig {
                    fusion: TriggerFusionRef {
                        enabled: true,
                        gain: 0.6667,
                        left_weight: 0.2,
                        right_weight: 0.8,
                        profile: "fusion_dsp/texture-high".to_string(),
                    },
                    trigger: MixChannelRef {
                        enabled: true,
                        gain: 0.5333,
                        profile: "trigger_dsp/hpss-punch".to_string(),
                    },
                    handover_ms: 70.0,
                },
            },
            voice_vad: VoiceVadRef::default(),
            runtime: RuntimeMixConfig::default(),
        }
    }
}

impl XHapticsGameConfig {
    /// Derives the high-level mode (`Off / Pure / Audio / Full`) for grip haptics.
    pub fn grip_mode(&self) -> XHapticsPartMode {
        match (self.grip.mix.fusion.enabled, self.grip.mix.grip.enabled) {
            (false, false) => XHapticsPartMode::Off,
            (true, false) => XHapticsPartMode::Pure,
            (false, true) => XHapticsPartMode::Audio,
            (true, true) => XHapticsPartMode::Full,
        }
    }

    /// Sets the high-level mode for grip haptics.
    pub fn set_grip_mode(&mut self, mode: XHapticsPartMode) {
        match mode {
            XHapticsPartMode::Off => {
                self.grip.mix.fusion.enabled = false;
                self.grip.mix.grip.enabled = false;
            }
            XHapticsPartMode::Pure => {
                self.grip.mix.fusion.enabled = true;
                self.grip.mix.grip.enabled = false;
            }
            XHapticsPartMode::Audio => {
                self.grip.mix.fusion.enabled = false;
                self.grip.mix.grip.enabled = true;
            }
            XHapticsPartMode::Full => {
                self.grip.mix.fusion.enabled = true;
                self.grip.mix.grip.enabled = true;
            }
        }
    }

    /// Derives the high-level mode (`Off / Pure / Audio / Full`) for trigger haptics.
    pub fn trigger_mode(&self) -> XHapticsPartMode {
        match (
            self.trigger.mix.fusion.enabled,
            self.trigger.mix.trigger.enabled,
        ) {
            (false, false) => XHapticsPartMode::Off,
            (true, false) => XHapticsPartMode::Pure,
            (false, true) => XHapticsPartMode::Audio,
            (true, true) => XHapticsPartMode::Full,
        }
    }

    /// Sets the high-level mode for trigger haptics.
    pub fn set_trigger_mode(&mut self, mode: XHapticsPartMode) {
        match mode {
            XHapticsPartMode::Off => {
                self.trigger.mix.fusion.enabled = false;
                self.trigger.mix.trigger.enabled = false;
            }
            XHapticsPartMode::Pure => {
                self.trigger.mix.fusion.enabled = true;
                self.trigger.mix.trigger.enabled = false;
            }
            XHapticsPartMode::Audio => {
                self.trigger.mix.fusion.enabled = false;
                self.trigger.mix.trigger.enabled = true;
            }
            XHapticsPartMode::Full => {
                self.trigger.mix.fusion.enabled = true;
                self.trigger.mix.trigger.enabled = true;
            }
        }
    }

    /// Grip native/fusion strength as percentage (10..=150).
    pub fn grip_native_strength_pct(&self) -> u16 {
        (self.grip.mix.fusion.gain * 100.0).round().clamp(10.0, 150.0) as u16
    }

    pub fn set_grip_native_strength_pct(&mut self, pct: u16) {
        self.grip.mix.fusion.gain = f32::from(pct.clamp(10, 150)) / 100.0;
    }

    /// Grip audio DSP strength as percentage (10..=150).
    pub fn grip_audio_strength_pct(&self) -> u16 {
        (self.grip.mix.grip.gain * 100.0).round().clamp(10.0, 150.0) as u16
    }

    pub fn set_grip_audio_strength_pct(&mut self, pct: u16) {
        self.grip.mix.grip.gain = f32::from(pct.clamp(10, 150)) / 100.0;
    }

    /// Trigger native/fusion strength as percentage (10..=150).
    pub fn trigger_native_strength_pct(&self) -> u16 {
        (self.trigger.mix.fusion.gain * 100.0)
            .round()
            .clamp(10.0, 150.0) as u16
    }

    pub fn set_trigger_native_strength_pct(&mut self, pct: u16) {
        self.trigger.mix.fusion.gain = f32::from(pct.clamp(10, 150)) / 100.0;
    }

    /// Trigger audio DSP strength as percentage (10..=150).
    pub fn trigger_audio_strength_pct(&self) -> u16 {
        (self.trigger.mix.trigger.gain * 100.0)
            .round()
            .clamp(10.0, 150.0) as u16
    }

    pub fn set_trigger_audio_strength_pct(&mut self, pct: u16) {
        self.trigger.mix.trigger.gain = f32::from(pct.clamp(10, 150)) / 100.0;
    }
}

/// Complete embedded catalog of official Flydigi X-Haptics DSP presets.
#[derive(Debug, Clone, Serialize)]
pub struct DspCatalog {
    pub auto_gain: BTreeMap<String, AutoGainProfile>,
    pub fusion_dsp: BTreeMap<String, FusionDspProfile>,
    pub grip_dsp: BTreeMap<String, GripDspProfile>,
    pub trigger_dsp: BTreeMap<String, TriggerDspProfile>,
    pub voice_vad: BTreeMap<String, VoiceVadProfile>,
    pub composer: BTreeMap<String, ComposerProfile>,
    pub game_profiles: BTreeMap<String, XHapticsGameConfig>,
}

fn strip_profile_prefix<'a>(key: &'a str, prefix: &str) -> &'a str {
    key.strip_prefix(prefix)
        .and_then(|rest| rest.strip_prefix('/'))
        .unwrap_or(key)
}

impl DspCatalog {
    /// Parses all embedded official Flydigi JSON profiles into a self-contained catalog.
    pub fn load_embedded() -> Result<Self> {
        let mut auto_gain = BTreeMap::new();
        for (name, raw) in [
            (
                "default",
                include_str!("../../assets/xhaptics/dsp_profiles/auto_gain/default.json"),
            ),
            (
                "responsive",
                include_str!("../../assets/xhaptics/dsp_profiles/auto_gain/responsive.json"),
            ),
            (
                "stable",
                include_str!("../../assets/xhaptics/dsp_profiles/auto_gain/stable.json"),
            ),
        ] {
            let parsed: AutoGainProfile = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid auto_gain/{name}.json: {e}"))
            })?;
            auto_gain.insert(name.to_string(), parsed);
        }

        let mut fusion_dsp = BTreeMap::new();
        for (name, raw) in [
            (
                "native-first",
                include_str!("../../assets/xhaptics/dsp_profiles/fusion_dsp/native-first.json"),
            ),
            (
                "texture-balanced",
                include_str!("../../assets/xhaptics/dsp_profiles/fusion_dsp/texture-balanced.json"),
            ),
            (
                "texture-high",
                include_str!("../../assets/xhaptics/dsp_profiles/fusion_dsp/texture-high.json"),
            ),
            (
                "texture-max",
                include_str!("../../assets/xhaptics/dsp_profiles/fusion_dsp/texture-max.json"),
            ),
            (
                "texture-soft",
                include_str!("../../assets/xhaptics/dsp_profiles/fusion_dsp/texture-soft.json"),
            ),
        ] {
            let parsed: FusionDspProfile = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid fusion_dsp/{name}.json: {e}"))
            })?;
            fusion_dsp.insert(name.to_string(), parsed);
        }

        let mut grip_dsp = BTreeMap::new();
        for (name, raw) in [
            (
                "hpss-balanced",
                include_str!("../../assets/xhaptics/dsp_profiles/grip_dsp/hpss-balanced.json"),
            ),
            (
                "hpss-full-texture",
                include_str!("../../assets/xhaptics/dsp_profiles/grip_dsp/hpss-full-texture.json"),
            ),
            (
                "hpss-rounded",
                include_str!("../../assets/xhaptics/dsp_profiles/grip_dsp/hpss-rounded.json"),
            ),
            (
                "hpss-sensitive",
                include_str!("../../assets/xhaptics/dsp_profiles/grip_dsp/hpss-sensitive.json"),
            ),
            (
                "hpss-sharp",
                include_str!("../../assets/xhaptics/dsp_profiles/grip_dsp/hpss-sharp.json"),
            ),
            (
                "v1-x-grip-textured-pulse-v2",
                include_str!(
                    "../../assets/xhaptics/dsp_profiles/grip_dsp/v1-x-grip-textured-pulse-v2.json"
                ),
            ),
            (
                "v2-x-grip-wide-dynamic-v1.07",
                include_str!(
                    "../../assets/xhaptics/dsp_profiles/grip_dsp/v2-x-grip-wide-dynamic-v1.07.json"
                ),
            ),
        ] {
            let parsed: GripDspProfile = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid grip_dsp/{name}.json: {e}"))
            })?;
            grip_dsp.insert(name.to_string(), parsed);
        }

        let mut trigger_dsp = BTreeMap::new();
        for (name, raw) in [
            (
                "hpss-punch",
                include_str!("../../assets/xhaptics/dsp_profiles/trigger_dsp/hpss-punch.json"),
            ),
            (
                "hpss-sensitive",
                include_str!("../../assets/xhaptics/dsp_profiles/trigger_dsp/hpss-sensitive.json"),
            ),
            (
                "hpss-vehicle",
                include_str!("../../assets/xhaptics/dsp_profiles/trigger_dsp/hpss-vehicle.json"),
            ),
        ] {
            let parsed: TriggerDspProfile = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid trigger_dsp/{name}.json: {e}"))
            })?;
            trigger_dsp.insert(name.to_string(), parsed);
        }

        let mut voice_vad = BTreeMap::new();
        for (name, raw) in [
            (
                "balanced",
                include_str!("../../assets/xhaptics/dsp_profiles/voice_vad/balanced.json"),
            ),
            (
                "relaxed",
                include_str!("../../assets/xhaptics/dsp_profiles/voice_vad/relaxed.json"),
            ),
            (
                "strict",
                include_str!("../../assets/xhaptics/dsp_profiles/voice_vad/strict.json"),
            ),
        ] {
            let parsed: VoiceVadProfile = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid voice_vad/{name}.json: {e}"))
            })?;
            voice_vad.insert(name.to_string(), parsed);
        }

        let mut composer = BTreeMap::new();
        let composer_default: ComposerProfile = serde_json::from_str(include_str!(
            "../../assets/xhaptics/dsp_profiles/composer/default.json"
        ))
        .map_err(|e| FlydigiError::Protocol(format!("Invalid composer/default.json: {e}")))?;
        composer.insert("default".to_string(), composer_default);

        let mut game_profiles = BTreeMap::new();
        for (name, raw) in [
            (
                "default",
                include_str!("../../assets/xhaptics/game_profiles/default.json"),
            ),
            (
                "enhance",
                include_str!("../../assets/xhaptics/game_profiles/enhance.json"),
            ),
        ] {
            let parsed: XHapticsGameConfig = serde_json::from_str(raw).map_err(|e| {
                FlydigiError::Protocol(format!("Invalid game_profiles/{name}.json: {e}"))
            })?;
            game_profiles.insert(name.to_string(), parsed);
        }

        Ok(Self {
            auto_gain,
            fusion_dsp,
            grip_dsp,
            trigger_dsp,
            voice_vad,
            composer,
            game_profiles,
        })
    }

    pub fn get_auto_gain(&self, key: &str) -> Option<&AutoGainProfile> {
        self.auto_gain.get(strip_profile_prefix(key, "auto_gain"))
    }

    pub fn get_fusion_dsp(&self, key: &str) -> Option<&FusionDspProfile> {
        self.fusion_dsp.get(strip_profile_prefix(key, "fusion_dsp"))
    }

    pub fn get_grip_dsp(&self, key: &str) -> Option<&GripDspProfile> {
        self.grip_dsp.get(strip_profile_prefix(key, "grip_dsp"))
    }

    pub fn get_trigger_dsp(&self, key: &str) -> Option<&TriggerDspProfile> {
        self.trigger_dsp
            .get(strip_profile_prefix(key, "trigger_dsp"))
    }

    pub fn get_voice_vad(&self, key: &str) -> Option<&VoiceVadProfile> {
        self.voice_vad.get(strip_profile_prefix(key, "voice_vad"))
    }

    pub fn get_composer(&self, key: &str) -> Option<&ComposerProfile> {
        self.composer.get(strip_profile_prefix(key, "composer"))
    }

    pub fn get_game_profile(&self, key: &str) -> Option<&XHapticsGameConfig> {
        self.game_profiles
            .get(strip_profile_prefix(key, "game_profiles"))
    }
}

/// 8-sample realtime haptic frame matching GPA6 `0x57` (`K6TriggerRealtime`) wire format.
///
/// Each sample is `[trigger, left_grip, right_grip]` centered at `128` (`0..=255`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HapticFrame {
    pub samples: [[u8; 3]; HAPTIC_SUBSAMPLES],
}

impl HapticFrame {
    /// Neutral (zero vibration) frame with all channels centered at 128.
    pub const fn neutral() -> Self {
        Self {
            samples: [[128, 128, 128]; HAPTIC_SUBSAMPLES],
        }
    }

    /// Returns true if every sample across all 3 channels is exactly centered at 128.
    pub fn is_neutral(&self) -> bool {
        self.samples.iter().all(|s| *s == [128, 128, 128])
    }
}

impl Default for HapticFrame {
    fn default() -> Self {
        Self::neutral()
    }
}

/// 64-point oscilloscope telemetry snapshot emitted for UI rendering.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveSnapshot {
    pub ts_ms: u64,
    pub audio_in: Vec<f32>,
    pub trigger_left_out: Vec<f32>,
    pub trigger_right_out: Vec<f32>,
    pub grip_left_out: Vec<f32>,
    pub grip_right_out: Vec<f32>,
    pub rms_db: f32,
    pub auto_gain_db: f32,
    pub active_backend: String,
}

impl WaveSnapshot {
    pub fn empty(active_backend: impl Into<String>) -> Self {
        Self {
            ts_ms: now_ms(),
            audio_in: vec![0.0; WAVE_POINTS],
            trigger_left_out: vec![0.0; WAVE_POINTS],
            trigger_right_out: vec![0.0; WAVE_POINTS],
            grip_left_out: vec![0.0; WAVE_POINTS],
            grip_right_out: vec![0.0; WAVE_POINTS],
            rms_db: -120.0,
            auto_gain_db: 0.0,
            active_backend: active_backend.into(),
        }
    }
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// In-place radix-2 Cooley-Tukey FFT on a power-of-two complex buffer `(re, im)`.
fn fft_radix2(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    debug_assert!(n.is_power_of_two() && im.len() == n);

    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let angle = -2.0 * PI / (len as f32);
        let (wlen_sin, wlen_cos) = angle.sin_cos();
        for start in (0..n).step_by(len) {
            let mut wr = 1.0f32;
            let mut wi = 0.0f32;
            for k in 0..half {
                let u_re = re[start + k];
                let u_im = im[start + k];
                let v_re = re[start + k + half] * wr - im[start + k + half] * wi;
                let v_im = re[start + k + half] * wi + im[start + k + half] * wr;
                re[start + k] = u_re + v_re;
                im[start + k] = u_im + v_im;
                re[start + k + half] = u_re - v_re;
                im[start + k + half] = u_im - v_im;
                let next_wr = wr * wlen_cos - wi * wlen_sin;
                wi = wr * wlen_sin + wi * wlen_cos;
                wr = next_wr;
            }
        }
        len <<= 1;
    }
}

/// Soft-knee ceiling compressor matching Flydigi's composer profile.
fn apply_composer(x: f32, cfg: &ComposerChannelConfig) -> f32 {
    let drive = if cfg.enabled {
        db_to_lin(cfg.drive_gain_db)
    } else {
        1.0
    };
    let v = (x * drive).max(0.0);
    let ceiling = cfg.ceiling.clamp(0.1, 1.0);
    if !cfg.enabled {
        return v.min(ceiling);
    }
    let knee_start = (ceiling * cfg.knee.clamp(0.05, 0.99)).max(0.01);
    if v <= knee_start {
        v
    } else {
        let excess = v - knee_start;
        let headroom = (ceiling - knee_start).max(1e-4);
        knee_start + headroom * (excess / headroom).tanh()
    }
}

#[inline]
fn db_to_lin(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
}

#[inline]
fn lin_to_db(lin: f32) -> f32 {
    20.0 * lin.max(1e-6).log10()
}

#[inline]
fn env_coeff(ms: f32, hop_sec: f32) -> f32 {
    if ms <= 0.1 {
        1.0
    } else {
        1.0 - (-hop_sec / (ms / 1000.0)).exp()
    }
}

#[inline]
fn hz_to_bin(hz: f32) -> usize {
    let bin = (hz / (SAMPLE_RATE / HOP_SIZE as f32)).round() as isize;
    bin.clamp(0, (FFT_BINS - 1) as isize) as usize
}

/// Real-time 48 kHz stereo audio-to-haptics DSP processor.
pub struct AudioHapticsProcessor {
    config: XHapticsGameConfig,
    auto_gain: AutoGainProfile,
    grip_dsp: GripDspProfile,
    trigger_dsp: TriggerDspProfile,
    grip_fusion: FusionDspProfile,
    trigger_fusion: FusionDspProfile,
    voice_vad: VoiceVadProfile,
    composer: ComposerProfile,

    hann: [f32; HOP_SIZE],
    harmonic_l: [f32; FFT_BINS],
    harmonic_r: [f32; FFT_BINS],
    prev_mag_l: [f32; FFT_BINS],
    prev_mag_r: [f32; FFT_BINS],

    grip_band_env_l: Vec<f32>,
    grip_band_env_r: Vec<f32>,
    trigger_band_env_l: Vec<f32>,
    trigger_band_env_r: Vec<f32>,
    fusion_band_env_l: Vec<f32>,
    fusion_band_env_r: Vec<f32>,

    auto_gain_db: f32,
    auto_gain_peak_db: f32,
    auto_gain_hold_sec: f32,

    vad_confirm_count: u32,
    vad_hold_count: u32,
    vad_grip_gain: f32,
    vad_trigger_gain: f32,

    phase_grip_l: f32,
    phase_grip_r: f32,
    phase_trigger: f32,

    wave_audio_in: Vec<f32>,
    wave_trigger_l: Vec<f32>,
    wave_trigger_r: Vec<f32>,
    wave_grip_l: Vec<f32>,
    wave_grip_r: Vec<f32>,
}

impl AudioHapticsProcessor {
    /// Constructs a new processor from the catalog and active game configuration.
    pub fn new(catalog: &DspCatalog, config: XHapticsGameConfig) -> Self {
        let mut hann = [0.0f32; HOP_SIZE];
        for (i, w) in hann.iter_mut().enumerate() {
            *w = 0.5 * (1.0 - (2.0 * PI * i as f32 / (HOP_SIZE - 1) as f32).cos());
        }

        let mut proc = Self {
            config: config.clone(),
            auto_gain: resolve_auto_gain(catalog, &config.auto_gain.profile),
            grip_dsp: resolve_grip_dsp(catalog, &config.grip.mix.grip.profile),
            trigger_dsp: resolve_trigger_dsp(catalog, &config.trigger.mix.trigger.profile),
            grip_fusion: resolve_fusion_dsp(catalog, &config.grip.mix.fusion.profile),
            trigger_fusion: resolve_fusion_dsp(catalog, &config.trigger.mix.fusion.profile),
            voice_vad: resolve_voice_vad(catalog, &config.voice_vad.profile),
            composer: resolve_composer(catalog),
            hann,
            harmonic_l: [0.0; FFT_BINS],
            harmonic_r: [0.0; FFT_BINS],
            prev_mag_l: [0.0; FFT_BINS],
            prev_mag_r: [0.0; FFT_BINS],
            grip_band_env_l: Vec::new(),
            grip_band_env_r: Vec::new(),
            trigger_band_env_l: Vec::new(),
            trigger_band_env_r: Vec::new(),
            fusion_band_env_l: Vec::new(),
            fusion_band_env_r: Vec::new(),
            auto_gain_db: 0.0,
            auto_gain_peak_db: -25.0,
            auto_gain_hold_sec: 0.0,
            vad_confirm_count: 0,
            vad_hold_count: 0,
            vad_grip_gain: 1.0,
            vad_trigger_gain: 1.0,
            phase_grip_l: 0.0,
            phase_grip_r: PI,
            phase_trigger: 0.0,
            wave_audio_in: vec![0.0; WAVE_POINTS],
            wave_trigger_l: vec![0.0; WAVE_POINTS],
            wave_trigger_r: vec![0.0; WAVE_POINTS],
            wave_grip_l: vec![0.0; WAVE_POINTS],
            wave_grip_r: vec![0.0; WAVE_POINTS],
        };
        proc.resize_band_states();
        proc
    }

    /// Updates the active configuration and re-resolves DSP presets without losing continuity.
    pub fn update_config(&mut self, catalog: &DspCatalog, config: XHapticsGameConfig) {
        self.auto_gain = resolve_auto_gain(catalog, &config.auto_gain.profile);
        self.grip_dsp = resolve_grip_dsp(catalog, &config.grip.mix.grip.profile);
        self.trigger_dsp = resolve_trigger_dsp(catalog, &config.trigger.mix.trigger.profile);
        self.grip_fusion = resolve_fusion_dsp(catalog, &config.grip.mix.fusion.profile);
        self.trigger_fusion = resolve_fusion_dsp(catalog, &config.trigger.mix.fusion.profile);
        self.voice_vad = resolve_voice_vad(catalog, &config.voice_vad.profile);
        self.composer = resolve_composer(catalog);
        self.config = config;
        self.resize_band_states();
    }

    pub fn config(&self) -> &XHapticsGameConfig {
        &self.config
    }

    fn resize_band_states(&mut self) {
        let grip_n = self.grip_dsp.effective_bands().len();
        let trig_n = self.trigger_dsp.effective_bands().len();
        let fus_n = self
            .grip_fusion
            .effective_bands()
            .len()
            .max(self.trigger_fusion.effective_bands().len());
        self.grip_band_env_l.resize(grip_n, 0.0);
        self.grip_band_env_r.resize(grip_n, 0.0);
        self.trigger_band_env_l.resize(trig_n, 0.0);
        self.trigger_band_env_r.resize(trig_n, 0.0);
        self.fusion_band_env_l.resize(fus_n, 0.0);
        self.fusion_band_env_r.resize(fus_n, 0.0);
    }

    /// Processes one 512-frame interleaved stereo `f32` hop (`1024` floats) and produces
    /// an 8-sample [`HapticFrame`] plus a 64-point [`WaveSnapshot`].
    pub fn process_hop(&mut self, stereo_interleaved: &[f32]) -> (HapticFrame, WaveSnapshot) {
        let hop_sec = HOP_SIZE as f32 / SAMPLE_RATE;

        // 1. De-interleave L/R and compute input RMS.
        let mut re_l = [0.0f32; HOP_SIZE];
        let mut im_l = [0.0f32; HOP_SIZE];
        let mut re_r = [0.0f32; HOP_SIZE];
        let mut im_r = [0.0f32; HOP_SIZE];

        let mut sum_sq = 0.0f32;
        let mut raw_mono = [0.0f32; HOP_SIZE];
        for i in 0..HOP_SIZE {
            let l = stereo_interleaved.get(i * 2).copied().unwrap_or(0.0);
            let r = stereo_interleaved.get(i * 2 + 1).copied().unwrap_or(l);
            let mono = 0.5 * (l + r);
            raw_mono[i] = mono;
            sum_sq += 0.5 * (l * l + r * r);
            re_l[i] = l * self.hann[i];
            re_r[i] = r * self.hann[i];
        }

        let rms = (sum_sq / HOP_SIZE as f32).sqrt();
        let rms_db = lin_to_db(rms);

        // Fast-path silence: emit exact neutral 128 frame and decay oscilloscope cleanly.
        if rms < 1e-4 {
            for e in self
                .grip_band_env_l
                .iter_mut()
                .chain(self.grip_band_env_r.iter_mut())
                .chain(self.trigger_band_env_l.iter_mut())
                .chain(self.trigger_band_env_r.iter_mut())
                .chain(self.fusion_band_env_l.iter_mut())
                .chain(self.fusion_band_env_r.iter_mut())
            {
                *e *= 0.6;
                if *e < 1e-4 {
                    *e = 0.0;
                }
            }
            self.push_wave_samples(&raw_mono, &[0.0; 8], &[0.0; 8], &[0.0; 8], &[0.0; 8]);
            return (
                HapticFrame::neutral(),
                self.build_snapshot(rms_db, "realtime-audio"),
            );
        }

        // 2. 512-point radix-2 FFT on L and R channels.
        fft_radix2(&mut re_l, &mut im_l);
        fft_radix2(&mut re_r, &mut im_r);

        let scale = 2.0 / HOP_SIZE as f32;
        let mut mag_l = [0.0f32; FFT_BINS];
        let mut mag_r = [0.0f32; FFT_BINS];
        for k in 0..FFT_BINS {
            mag_l[k] = (re_l[k] * re_l[k] + im_l[k] * im_l[k]).sqrt() * scale;
            mag_r[k] = (re_r[k] * re_r[k] + im_r[k] * im_r[k]).sqrt() * scale;
        }

        // 3. Adaptive AutoGain based on target band (50..300 Hz) + overall RMS.
        self.update_auto_gain(&mag_l, &mag_r, rms_db, hop_sec);
        let ag_lin = db_to_lin(self.auto_gain_db);
        for k in 0..FFT_BINS {
            mag_l[k] *= ag_lin;
            mag_r[k] *= ag_lin;
        }

        // 4. HPSS-style percussive mask + spectral-flux transient boost.
        let grip_hpss = self.grip_dsp.hpss.clone().unwrap_or_default();
        let trig_hpss = self.trigger_dsp.hpss.clone().unwrap_or_default();
        let harm_alpha = env_coeff(grip_hpss.harmonic_window_ms.max(40.0), hop_sec);

        let mut perc_l = [0.0f32; FFT_BINS];
        let mut perc_r = [0.0f32; FFT_BINS];
        let mut flux_sum = 0.0f32;
        let flux_lo = hz_to_bin(grip_hpss.flux_low_hz);
        let flux_hi = hz_to_bin(grip_hpss.flux_high_hz).max(flux_lo + 1);

        for k in 0..FFT_BINS {
            self.harmonic_l[k] += (mag_l[k] - self.harmonic_l[k]) * harm_alpha;
            self.harmonic_r[k] += (mag_r[k] - self.harmonic_r[k]) * harm_alpha;

            let diff_l = (mag_l[k] - self.prev_mag_l[k]).max(0.0);
            let diff_r = (mag_r[k] - self.prev_mag_r[k]).max(0.0);
            if k >= flux_lo && k <= flux_hi {
                flux_sum += 0.5 * (diff_l + diff_r);
            }

            let ratio_l = mag_l[k] / (self.harmonic_l[k] + 1e-5);
            let ratio_r = mag_r[k] / (self.harmonic_r[k] + 1e-5);
            let mask_l = (ratio_l / (ratio_l + 1.0))
                .powf(grip_hpss.mask_power.clamp(1.0, 4.0))
                .max(grip_hpss.mask_floor.clamp(0.1, 1.0));
            let mask_r = (ratio_r / (ratio_r + 1.0))
                .powf(grip_hpss.mask_power.clamp(1.0, 4.0))
                .max(grip_hpss.mask_floor.clamp(0.1, 1.0));

            perc_l[k] = mag_l[k] * mask_l + diff_l * 0.5;
            perc_r[k] = mag_r[k] * mask_r + diff_r * 0.5;

            self.prev_mag_l[k] = mag_l[k];
            self.prev_mag_r[k] = mag_r[k];
        }

        let transient_boost_grip = if flux_sum > db_to_lin(grip_hpss.flux_floor_db) {
            let excess = (flux_sum / db_to_lin(grip_hpss.flux_floor_db)).min(4.0);
            db_to_lin((excess - 1.0) * grip_hpss.enhance_max_db / 3.0)
        } else {
            1.0
        };
        let transient_boost_trig = if flux_sum > db_to_lin(trig_hpss.flux_floor_db) {
            let excess = (flux_sum / db_to_lin(trig_hpss.flux_floor_db)).min(4.0);
            db_to_lin((excess - 1.0) * trig_hpss.enhance_max_db / 3.0)
        } else {
            1.0
        };

        // 5. Optional Voice VAD mid-speech attenuation (300..3400 Hz speech-band energy ratio).
        self.update_voice_vad(&mag_l, &mag_r);

        // 6. Per-band envelope computation for grip, trigger, and fusion DSPs.
        let grip_bands = self.grip_dsp.effective_bands();
        let (grip_audio_l, grip_audio_r, grip_carrier_hz) = eval_bands(
            &perc_l,
            &perc_r,
            &grip_bands,
            &mut self.grip_band_env_l,
            &mut self.grip_band_env_r,
            hop_sec,
            transient_boost_grip,
        );

        let trig_bands = self.trigger_dsp.effective_bands();
        let (trig_audio_l, trig_audio_r, trig_carrier_hz) = eval_bands(
            &perc_l,
            &perc_r,
            &trig_bands,
            &mut self.trigger_band_env_l,
            &mut self.trigger_band_env_r,
            hop_sec,
            transient_boost_trig,
        );

        let fusion_bands = self.grip_fusion.effective_bands();
        let (fusion_l, fusion_r, _) = eval_bands(
            &mag_l,
            &mag_r,
            &fusion_bands,
            &mut self.fusion_band_env_l,
            &mut self.fusion_band_env_r,
            hop_sec,
            1.0,
        );

        // 7. Combine mix channels (fusion + audio DSP) and apply Voice VAD.
        let mut trig_l = 0.0f32;
        let mut trig_r = 0.0f32;
        if self.config.trigger.mix.trigger.enabled {
            let g = self.config.trigger.mix.trigger.gain;
            trig_l += trig_audio_l * g;
            trig_r += trig_audio_r * g;
        }
        if self.config.trigger.mix.fusion.enabled && self.trigger_fusion.enabled {
            let g = self.config.trigger.mix.fusion.gain * self.trigger_fusion.supplement_gain;
            trig_l += fusion_l * g * self.config.trigger.mix.fusion.left_weight;
            trig_r += fusion_r * g * self.config.trigger.mix.fusion.right_weight;
        }
        trig_l *= self.vad_trigger_gain;
        trig_r *= self.vad_trigger_gain;

        let mut grip_l = 0.0f32;
        let mut grip_r = 0.0f32;
        if self.config.grip.mix.grip.enabled {
            let g = self.config.grip.mix.grip.gain;
            grip_l += grip_audio_l * g;
            grip_r += grip_audio_r * g;
        }
        if self.config.grip.mix.fusion.enabled && self.grip_fusion.enabled {
            let g = self.config.grip.mix.fusion.gain * self.grip_fusion.supplement_gain;
            grip_l += fusion_l * g * self.grip_fusion.output_gain_left * 0.5;
            grip_r += fusion_r * g * self.grip_fusion.output_gain_right * 0.5;
        }
        grip_l *= self.vad_grip_gain;
        grip_r *= self.vad_grip_gain;

        // 8. Trigger-ducking grip attenuation.
        let trig_peak = trig_l.max(trig_r).clamp(0.0, 1.0);
        let duck_pct = (self.config.runtime.trigger_duck_grip_pct / 100.0).clamp(0.0, 0.95);
        let duck_factor = 1.0 - trig_peak * duck_pct;
        grip_l *= duck_factor;
        grip_r *= duck_factor;

        // 9. Composer soft-knee ceiling compression.
        let comp_trig_l = apply_composer(trig_l, &self.composer.trigger);
        let comp_trig_r = apply_composer(trig_r, &self.composer.trigger);
        let comp_trig_mono = (comp_trig_l.max(comp_trig_r)).clamp(0.0, 1.0);
        let comp_grip_l = apply_composer(grip_l, &self.composer.grip).clamp(0.0, 1.0);
        let comp_grip_r = apply_composer(grip_r, &self.composer.grip).clamp(0.0, 1.0);

        // 10. Synthesize 8 carrier-modulated sub-samples at ~750 Hz effective rate.
        let dt = hop_sec / HAPTIC_SUBSAMPLES as f32;
        let phase_offset_rad = self.grip_dsp.phase_offset_r_deg().to_radians();
        let mut samples = [[128u8; 3]; HAPTIC_SUBSAMPLES];
        let mut sub_tl = [0.0f32; HAPTIC_SUBSAMPLES];
        let mut sub_tr = [0.0f32; HAPTIC_SUBSAMPLES];
        let mut sub_gl = [0.0f32; HAPTIC_SUBSAMPLES];
        let mut sub_gr = [0.0f32; HAPTIC_SUBSAMPLES];

        for i in 0..HAPTIC_SUBSAMPLES {
            self.phase_trigger = (self.phase_trigger + 2.0 * PI * trig_carrier_hz * dt) % (2.0 * PI);
            self.phase_grip_l = (self.phase_grip_l + 2.0 * PI * grip_carrier_hz * dt) % (2.0 * PI);
            self.phase_grip_r = (self.phase_grip_l + phase_offset_rad) % (2.0 * PI);

            let trig_wave = self.phase_trigger.sin();
            let gl_wave = self.phase_grip_l.sin();
            let gr_wave = self.phase_grip_r.sin();

            let t_val = comp_trig_mono * trig_wave;
            let gl_val = comp_grip_l * gl_wave;
            let gr_val = comp_grip_r * gr_wave;

            sub_tl[i] = comp_trig_l * trig_wave;
            sub_tr[i] = comp_trig_r * trig_wave;
            sub_gl[i] = gl_val;
            sub_gr[i] = gr_val;

            samples[i] = [
                float_to_haptic_u8(t_val),
                float_to_haptic_u8(gl_val),
                float_to_haptic_u8(gr_val),
            ];
        }

        self.push_wave_samples(&raw_mono, &sub_tl, &sub_tr, &sub_gl, &sub_gr);

        (
            HapticFrame { samples },
            self.build_snapshot(rms_db, "realtime-audio"),
        )
    }

    fn update_auto_gain(&mut self, mag_l: &[f32], mag_r: &[f32], rms_db: f32, hop_sec: f32) {
        if rms_db < self.auto_gain.silence_freeze_below_db {
            return;
        }
        let lo = hz_to_bin(self.auto_gain.auto_gain_band_low_hz);
        let hi = hz_to_bin(self.auto_gain.auto_gain_band_high_hz).max(lo + 1);
        let mut band_energy = 0.0f32;
        for k in lo..=hi {
            band_energy += 0.5 * (mag_l[k] * mag_l[k] + mag_r[k] * mag_r[k]);
        }
        let band_db = lin_to_db(band_energy.sqrt()).max(rms_db);
        let clamped_peak = band_db.clamp(
            self.auto_gain.min_current_peak_db,
            self.auto_gain.max_current_peak_db,
        );

        if clamped_peak > self.auto_gain_peak_db + self.auto_gain.attack_deadband_db {
            self.auto_gain_peak_db = clamped_peak - self.auto_gain.attack_discount_db;
            self.auto_gain_hold_sec = self.auto_gain.attack_hold_seconds;
        } else if self.auto_gain_hold_sec > 0.0 {
            self.auto_gain_hold_sec = (self.auto_gain_hold_sec - hop_sec).max(0.0);
        } else if clamped_peak < self.auto_gain_peak_db - self.auto_gain.release_deadband_db {
            self.auto_gain_peak_db = (self.auto_gain_peak_db
                - self.auto_gain.release_max_db_per_sec * hop_sec)
                .max(clamped_peak);
        }

        let desired_gain = (self.auto_gain.target_level_db - self.auto_gain_peak_db).clamp(-12.0, 18.0);
        self.auto_gain_db += (desired_gain - self.auto_gain_db) * 0.15;
    }

    fn update_voice_vad(&mut self, mag_l: &[f32], mag_r: &[f32]) {
        if !self.config.voice_vad.enabled || !self.voice_vad.enabled {
            self.vad_grip_gain = 1.0;
            self.vad_trigger_gain = 1.0;
            return;
        }

        let voice_lo = hz_to_bin(300.0);
        let voice_hi = hz_to_bin(3400.0);
        let mut voice_energy = 0.0f32;
        let mut total_energy = 0.0f32;

        for k in 1..FFT_BINS {
            let e = 0.5 * (mag_l[k] * mag_l[k] + mag_r[k] * mag_r[k]);
            total_energy += e;
            if k >= voice_lo && k <= voice_hi {
                voice_energy += e;
            }
        }

        let p_voice = if total_energy > 1e-8 {
            (voice_energy / total_energy).clamp(0.0, 1.0)
        } else {
            0.0
        };

        let grip_cfg = &self.voice_vad.grip;
        let trig_cfg = &self.voice_vad.trigger;

        if p_voice >= grip_cfg.p_voice_start {
            self.vad_confirm_count = self.vad_confirm_count.saturating_add(1);
            self.vad_hold_count = grip_cfg.hold_windows;
        } else if self.vad_hold_count > 0 {
            self.vad_hold_count -= 1;
        } else {
            self.vad_confirm_count = 0;
        }

        let active = self.vad_confirm_count >= grip_cfg.confirm_windows;
        let compute_gain = |cfg: &VoiceVadChannelConfig| -> f32 {
            if !cfg.enabled || !active {
                return 1.0;
            }
            let span = (cfg.p_voice_full - cfg.p_voice_start).max(0.05);
            let t = ((p_voice - cfg.p_voice_start) / span).clamp(0.0, 1.0);
            1.0 - t * (1.0 - cfg.min_gain.clamp(0.0, 1.0))
        };

        let target_g = compute_gain(grip_cfg);
        let target_t = compute_gain(trig_cfg);
        self.vad_grip_gain += (target_g - self.vad_grip_gain) * 0.35;
        self.vad_trigger_gain += (target_t - self.vad_trigger_gain) * 0.35;
    }

    fn push_wave_samples(
        &mut self,
        raw_mono: &[f32; HOP_SIZE],
        tl: &[f32; HAPTIC_SUBSAMPLES],
        tr: &[f32; HAPTIC_SUBSAMPLES],
        gl: &[f32; HAPTIC_SUBSAMPLES],
        gr: &[f32; HAPTIC_SUBSAMPLES],
    ) {
        // Shift existing 64-point oscilloscope buffers left by 8 samples and append this hop.
        let keep = WAVE_POINTS - HAPTIC_SUBSAMPLES;
        self.wave_audio_in.copy_within(HAPTIC_SUBSAMPLES.., 0);
        self.wave_trigger_l.copy_within(HAPTIC_SUBSAMPLES.., 0);
        self.wave_trigger_r.copy_within(HAPTIC_SUBSAMPLES.., 0);
        self.wave_grip_l.copy_within(HAPTIC_SUBSAMPLES.., 0);
        self.wave_grip_r.copy_within(HAPTIC_SUBSAMPLES.., 0);

        let block = HOP_SIZE / HAPTIC_SUBSAMPLES;
        for i in 0..HAPTIC_SUBSAMPLES {
            let slice = &raw_mono[i * block..(i + 1) * block];
            let peak = slice
                .iter()
                .copied()
                .fold(0.0f32, |acc, s| if s.abs() > acc.abs() { s } else { acc });
            self.wave_audio_in[keep + i] = peak.clamp(-1.0, 1.0);
            self.wave_trigger_l[keep + i] = tl[i].clamp(-1.0, 1.0);
            self.wave_trigger_r[keep + i] = tr[i].clamp(-1.0, 1.0);
            self.wave_grip_l[keep + i] = gl[i].clamp(-1.0, 1.0);
            self.wave_grip_r[keep + i] = gr[i].clamp(-1.0, 1.0);
        }
    }

    fn build_snapshot(&self, rms_db: f32, backend: &str) -> WaveSnapshot {
        WaveSnapshot {
            ts_ms: now_ms(),
            audio_in: self.wave_audio_in.clone(),
            trigger_left_out: self.wave_trigger_l.clone(),
            trigger_right_out: self.wave_trigger_r.clone(),
            grip_left_out: self.wave_grip_l.clone(),
            grip_right_out: self.wave_grip_r.clone(),
            rms_db,
            auto_gain_db: self.auto_gain_db,
            active_backend: backend.to_string(),
        }
    }
}

/// Converts a bipolar normalized haptic sample `[-1.0, 1.0]` to GPA6 `0x57` centered `u8` (`128` = neutral).
#[inline]
pub fn float_to_haptic_u8(val: f32) -> u8 {
    let clamped = val.clamp(-1.0, 1.0);
    (128.0 + clamped * 127.0).round().clamp(0.0, 255.0) as u8
}

fn eval_bands(
    spec_l: &[f32; FFT_BINS],
    spec_r: &[f32; FFT_BINS],
    bands: &[MapperBand],
    env_l: &mut [f32],
    env_r: &mut [f32],
    hop_sec: f32,
    transient_boost: f32,
) -> (f32, f32, f32) {
    let mut sum_l = 0.0f32;
    let mut sum_r = 0.0f32;
    let mut weighted_carrier = 0.0f32;
    let mut weight_total = 0.0f32;

    for (idx, band) in bands.iter().enumerate() {
        let lo = hz_to_bin(band.low_hz);
        let hi = hz_to_bin(band.high_hz).max(lo);
        let mut energy_l = 0.0f32;
        let mut energy_r = 0.0f32;
        for k in lo..=hi {
            energy_l += spec_l[k] * spec_l[k];
            energy_r += spec_r[k] * spec_r[k];
        }
        let rms_l = energy_l.sqrt();
        let rms_r = energy_r.sqrt();

        let thresh = db_to_lin(band.threshold_db);
        let gain = db_to_lin(band.gain_db) * transient_boost;

        let raw_l = ((rms_l - thresh).max(0.0) * gain).min(2.0);
        let raw_r = ((rms_r - thresh).max(0.0) * gain).min(2.0);

        let att = env_coeff(band.attack_ms, hop_sec);
        let rel = env_coeff(band.release_ms, hop_sec);

        if let Some(el) = env_l.get_mut(idx) {
            let c = if raw_l > *el { att } else { rel };
            *el += (raw_l - *el) * c;
            sum_l += *el;
            let carrier = band.carrier_hz.unwrap_or(90.0);
            weighted_carrier += carrier * (*el + 1e-4);
            weight_total += *el + 1e-4;
        }
        if let Some(er) = env_r.get_mut(idx) {
            let c = if raw_r > *er { att } else { rel };
            *er += (raw_r - *er) * c;
            sum_r += *er;
        }
    }

    let carrier_hz = if weight_total > 0.0 {
        (weighted_carrier / weight_total).clamp(40.0, 240.0)
    } else {
        90.0
    };

    (sum_l, sum_r, carrier_hz)
}

fn resolve_auto_gain(catalog: &DspCatalog, key: &str) -> AutoGainProfile {
    catalog
        .get_auto_gain(key)
        .or_else(|| catalog.get_auto_gain("responsive"))
        .or_else(|| catalog.auto_gain.values().next())
        .cloned()
        .expect("embedded auto_gain catalog is non-empty")
}

fn resolve_grip_dsp(catalog: &DspCatalog, key: &str) -> GripDspProfile {
    catalog
        .get_grip_dsp(key)
        .or_else(|| catalog.get_grip_dsp("hpss-balanced"))
        .or_else(|| catalog.grip_dsp.values().next())
        .cloned()
        .expect("embedded grip_dsp catalog is non-empty")
}

fn resolve_trigger_dsp(catalog: &DspCatalog, key: &str) -> TriggerDspProfile {
    catalog
        .get_trigger_dsp(key)
        .or_else(|| catalog.get_trigger_dsp("hpss-punch"))
        .or_else(|| catalog.trigger_dsp.values().next())
        .cloned()
        .expect("embedded trigger_dsp catalog is non-empty")
}

fn resolve_fusion_dsp(catalog: &DspCatalog, key: &str) -> FusionDspProfile {
    catalog
        .get_fusion_dsp(key)
        .or_else(|| catalog.get_fusion_dsp("texture-high"))
        .or_else(|| catalog.fusion_dsp.values().next())
        .cloned()
        .expect("embedded fusion_dsp catalog is non-empty")
}

fn resolve_voice_vad(catalog: &DspCatalog, key: &str) -> VoiceVadProfile {
    catalog
        .get_voice_vad(key)
        .or_else(|| catalog.get_voice_vad("strict"))
        .or_else(|| catalog.voice_vad.values().next())
        .cloned()
        .expect("embedded voice_vad catalog is non-empty")
}

fn resolve_composer(catalog: &DspCatalog) -> ComposerProfile {
    catalog
        .get_composer("default")
        .or_else(|| catalog.composer.values().next())
        .cloned()
        .expect("embedded composer catalog is non-empty")
}
