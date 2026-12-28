//! Strongly-typed JSON DTO contract for the `/api/station/*` REST and WebSocket API.
//!
//! Every struct uses `#[serde(rename_all = "camelCase")]` and mirrors the exact
//! TypeScript interfaces in `ui/src/types/api.ts` and the wire payloads verified
//! by `tests/station_api.rs`.

use crate::flash::screen_job::ScreenJobState;
use crate::protocol::catalog::ControllerCapabilities;
use crate::protocol::station_codec::{UiGlobalConfig, UiLightingConfig, UiMappingConfig};
use crate::storage::{StockDockAssetStatus, StockScreenAssetStatus};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ============================================================================
// Common Error Envelope
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorDto {
    pub error: String,
}

impl ApiErrorDto {
    pub fn new(msg: impl Into<String>) -> Self {
        Self { error: msg.into() }
    }
}

// ============================================================================
// Overview & Hardware
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HidInterfaceSummaryDto {
    pub path: String,
    pub vid: String,
    pub pid: String,
    pub name: String,
    pub phys: String,
    pub usages: Vec<String>,
    pub uses_report_ids: bool,
    pub max_in: usize,
    pub max_out: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolVersionsDto {
    pub global: String,
    pub lighting: String,
    pub mapping: String,
    #[serde(rename = "macro")]
    pub r#macro: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlotStatusDto {
    pub active_slot: u8,
    pub slot_count: u8,
    pub active_layer: u8,
    pub slot_names: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrcSummaryDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub global: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lighting: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mapping: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motors: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ControllerSummaryDto {
    pub connected: bool,
    pub hid_path: String,
    pub vid: String,
    pub pid: String,
    pub name: String,
    pub device_id: u8,
    pub model_name: String,
    pub device_code: String,
    pub uuid: String,
    pub connection_mode: String,
    pub battery_percent: Option<u8>,
    pub charging: bool,
    pub charging_status: String,
    pub battery_level: u8,
    pub main_version: String,
    pub rf_version: String,
    pub si_version: String,
    pub screen_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dongle_version: Option<String>,
    pub protocol_versions: ProtocolVersionsDto,
    pub slot_status: SlotStatusDto,
    pub features: Vec<String>,
    pub crc16: CrcSummaryDto,
    pub screen_animation_enabled: bool,
    pub takeover_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<ControllerCapabilities>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DockSettingsDto {
    pub smart_start_stop: bool,
    pub lighting_sync: bool,
    pub lights_off_with_system: bool,
    pub battery_animation: bool,
    pub brightness: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StockDockAssetStatusDto {
    pub device_type: u8,
    pub variant_name: String,
    pub archived: bool,
    pub path: String,
    pub size_bytes: u64,
    pub frame_count: usize,
    pub frame_interval_ms: u16,
    pub available_online: bool,
}

impl From<StockDockAssetStatus> for StockDockAssetStatusDto {
    fn from(s: StockDockAssetStatus) -> Self {
        Self {
            device_type: s.device_type,
            variant_name: s.variant_name,
            archived: s.archived,
            path: s.path,
            size_bytes: s.size_bytes,
            frame_count: s.frame_count,
            frame_interval_ms: s.frame_interval_ms,
            available_online: s.available_online,
        }
    }
}

impl From<&StockDockAssetStatus> for StockDockAssetStatusDto {
    fn from(s: &StockDockAssetStatus) -> Self {
        Self {
            device_type: s.device_type,
            variant_name: s.variant_name.clone(),
            archived: s.archived,
            path: s.path.clone(),
            size_bytes: s.size_bytes,
            frame_count: s.frame_count,
            frame_interval_ms: s.frame_interval_ms,
            available_online: s.available_online,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DockSummaryDto {
    pub connected: bool,
    pub hid_path: Option<String>,
    #[serde(default)]
    pub device_type: Option<u8>,
    #[serde(default)]
    pub variant_name: Option<String>,
    pub firmware_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uid: Option<String>,
    pub settings: DockSettingsDto,
    pub active_preset: String,
    pub led_count: usize,
    #[serde(default)]
    pub stock_asset: Option<StockDockAssetStatusDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsStatusSummaryDto {
    pub running: bool,
    pub paused: bool,
    pub mode: String,
    pub active_game: Option<String>,
    pub audio_source: String,
    pub udp_port: u16,
    pub packets_per_sec: u32,
    pub rms_db: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StationOverviewDto {
    pub daemon_version: String,
    pub engine_version: String,
    pub dry_run: bool,
    pub hid_interfaces: Vec<HidInterfaceSummaryDto>,
    pub controller: Option<ControllerSummaryDto>,
    pub dock: Option<DockSummaryDto>,
    pub xhaptics: XHapticsStatusSummaryDto,
    pub live_input_active: bool,
}

// ============================================================================
// Controller Config & Motors
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalConfigResponseDto {
    pub config: UiGlobalConfig,
    pub crc16: String,
    pub raw_hex: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MappingResponseDto {
    pub mapping: UiMappingConfig,
    pub crc16: String,
    pub raw_hex: String,
    pub version: String,
    pub byte_len: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LightingResponseDto {
    pub lighting: UiLightingConfig,
    pub crc16: String,
    pub raw_hex: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MotorChannelStateDto {
    pub target: String,
    pub mode: u8,
    pub params: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MotorRamSnapshotDto {
    pub left_trigger: MotorChannelStateDto,
    pub right_trigger: MotorChannelStateDto,
    pub left_grip: MotorChannelStateDto,
    pub right_grip: MotorChannelStateDto,
    pub crc16: String,
    pub raw_hex: String,
}

// ============================================================================
// Profiles & Backups
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalProfileMetaDto {
    pub id: String,
    pub name: String,
    pub notes: String,
    pub tags: Vec<String>,
    pub updated_at: String,
    pub source: String,
    pub has_lighting: bool,
    pub has_motors: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupMetaDto {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub device_model: String,
    pub crc_summary: CrcSummaryDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfilesListResponseDto {
    pub profiles: Vec<LocalProfileMetaDto>,
    pub backups: Vec<BackupMetaDto>,
}

// ============================================================================
// LCD Screen Studio
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCatalogEntryDto {
    pub id: String,
    pub name: String,
    pub category: String,
    pub frames: usize,
    pub fps: u16,
    pub preview_data_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenUploadJobDto {
    pub job_id: String,
    pub status: String,
    pub progress: f64,
    pub message: String,
}

impl From<ScreenJobState> for ScreenUploadJobDto {
    fn from(s: ScreenJobState) -> Self {
        Self {
            job_id: s.job_id,
            status: s.status,
            progress: s.progress,
            message: s.message,
        }
    }
}

impl From<&ScreenJobState> for ScreenUploadJobDto {
    fn from(s: &ScreenJobState) -> Self {
        Self {
            job_id: s.job_id.clone(),
            status: s.status.clone(),
            progress: s.progress,
            message: s.message.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StockScreenAssetStatusDto {
    pub device_id: u8,
    pub model_name: String,
    pub archived: bool,
    pub path: String,
    pub size_bytes: u64,
    pub frame_count: usize,
    pub fps: u16,
    pub available_online: bool,
}

impl From<StockScreenAssetStatus> for StockScreenAssetStatusDto {
    fn from(s: StockScreenAssetStatus) -> Self {
        Self {
            device_id: s.device_id,
            model_name: s.model_name,
            archived: s.archived,
            path: s.path,
            size_bytes: s.size_bytes,
            frame_count: s.frame_count,
            fps: s.fps,
            available_online: s.available_online,
        }
    }
}

impl From<&StockScreenAssetStatus> for StockScreenAssetStatusDto {
    fn from(s: &StockScreenAssetStatus) -> Self {
        Self {
            device_id: s.device_id,
            model_name: s.model_name.clone(),
            archived: s.archived,
            path: s.path.clone(),
            size_bytes: s.size_bytes,
            frame_count: s.frame_count,
            fps: s.fps,
            available_online: s.available_online,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenStatusResponseDto {
    pub animation_enabled: bool,
    pub cdc_device_path: Option<String>,
    pub catalog: Vec<ScreenCatalogEntryDto>,
    pub upload_job: Option<ScreenUploadJobDto>,
    #[serde(default)]
    pub stock_asset: Option<StockScreenAssetStatusDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPreviewResponseDto {
    pub width: u32,
    pub height: u32,
    pub frame_count: usize,
    pub total_bytes: usize,
    pub fps: u16,
    pub preview_frames_data_url: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stock_asset: Option<StockScreenAssetStatusDto>,
}

// ============================================================================
// CD2 Dock Studio
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockLedCoordDto {
    pub index: usize,
    pub row: usize,
    pub col: usize,
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DockPresetItemDto {
    pub id: String,
    pub name: String,
    pub description: String,
    pub frame_count: usize,
    pub frame_interval_ms: u16,
    pub preview_colors: Vec<[u8; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_frames: Option<Vec<Vec<[u8; 3]>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_authentic_stock: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockPresetsResponseDto {
    pub coords: Vec<DockLedCoordDto>,
    pub presets: Vec<DockPresetItemDto>,
    #[serde(default)]
    pub stock_asset: Option<StockDockAssetStatusDto>,
}

// ============================================================================
// X-Haptics Studio
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AudioSourceInfoDto {
    pub name: String,
    pub description: String,
    pub is_default: bool,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsGameRuleDto {
    pub id: String,
    pub name: String,
    pub executable: String,
    pub game_profile: String,
    pub grip_preset: String,
    pub trigger_preset: String,
    pub fusion_preset: String,
    pub auto_gain_preset: String,
    pub favorite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsConfigDto {
    pub mode: String,
    pub audio_source: String,
    pub game_profile: String,
    pub auto_gain_preset: String,
    pub fusion_preset: String,
    pub grip_preset: String,
    pub trigger_preset: String,
    pub voice_vad_preset: String,
    pub master_gain: u16,
    pub grip_gain: u16,
    pub trigger_gain: u16,
    pub udp_port: u16,
    pub racing_style: String,
    pub auto_switch_game: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsStatusResponseDto {
    pub running: bool,
    pub paused: bool,
    pub backend_available: bool,
    pub backend_tool: String,
    pub active_game: Option<String>,
    pub detected_processes: Vec<String>,
    pub audio_sources: Vec<AudioSourceInfoDto>,
    pub config: XHapticsConfigDto,
    pub packets_sent: u64,
    pub packets_per_sec: u32,
    pub rms_db: f64,
    pub telemetry_connected: bool,
    pub telemetry_speed_kmh: f32,
    pub telemetry_rpm: f32,
    pub telemetry_gear: i32,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsProfilesResponseDto {
    pub auto_gain: Vec<String>,
    pub fusion_dsp: Vec<String>,
    pub grip_dsp: Vec<String>,
    pub trigger_dsp: Vec<String>,
    pub voice_vad: Vec<String>,
    pub game_profiles: Vec<String>,
    pub racing_styles: Vec<String>,
    pub games: Vec<XHapticsGameRuleDto>,
}

// ============================================================================
// Live Input & Diagnostics
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveComboRecordDto {
    pub combo: String,
    pub hold_ms: u64,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveInputFrameDto {
    pub ts: i64,
    pub source: String,
    pub polling_hz: u32,
    pub lx: f32,
    pub ly: f32,
    pub rx: f32,
    pub ry: f32,
    pub lt: f32,
    pub rt: f32,
    pub dpad: u8,
    pub buttons: HashMap<String, bool>,
    pub gyro: [f32; 3],
    pub accel: [f32; 3],
    pub combo_history: Vec<LiveComboRecordDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RawRamDumpDto {
    pub ram_id: u8,
    pub name: String,
    pub byte_len: usize,
    pub crc16: String,
    pub hex: String,
}

// ============================================================================
// Firmware Manager
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareChipCheckDto {
    pub target: String,
    pub label: String,
    pub chip_module: u8,
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub bin_url: Option<String>,
    pub changelog: String,
    pub transport_required: String,
    pub stage_order: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareCheckResponseDto {
    pub device_model: String,
    pub device_code: String,
    pub checked_at: String,
    pub chips: Vec<FirmwareChipCheckDto>,
    pub dry_run: bool,
}

// ============================================================================
// Companion Auto-Update
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionUpdateStatusDto {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub auto_update_enabled: bool,
    pub can_self_update: bool,
    pub install_method: String,
    pub state: String,
    pub release_url: Option<String>,
    pub download_url: Option<String>,
    pub release_notes: Option<String>,
    pub checked_at: Option<String>,
    pub error: Option<String>,
}

// ============================================================================
// Unit Tests: Wire Contract Parity
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn assert_keys(val: &Value, expected: &[&str]) {
        let obj = val.as_object().expect("expected JSON object");
        for &key in expected {
            assert!(
                obj.contains_key(key),
                "missing expected camelCase JSON key '{key}' in {val}"
            );
        }
    }

    #[test]
    fn station_overview_dto_serializes_expected_camel_case_keys() {
        let dto = StationOverviewDto {
            daemon_version: "0.1.0".into(),
            engine_version: "1.0.0".into(),
            dry_run: true,
            hid_interfaces: vec![HidInterfaceSummaryDto {
                path: "/dev/hidraw0".into(),
                vid: "37d7".into(),
                pid: "2502".into(),
                name: "Flydigi Apex 6 Pro".into(),
                phys: "usb-0000:00:14.0-1/input0".into(),
                usages: vec!["0xffa0:0x0001".into()],
                uses_report_ids: true,
                max_in: 64,
                max_out: 64,
            }],
            controller: Some(ControllerSummaryDto {
                connected: true,
                hid_path: "/dev/hidraw0".into(),
                vid: "37d7".into(),
                pid: "2502".into(),
                name: "Flydigi Apex 6 Pro".into(),
                device_id: 153,
                model_name: "Apex 6 Pro ZZZ".into(),
                device_code: "k6".into(),
                uuid: "uuid-123".into(),
                connection_mode: "usb".into(),
                battery_percent: Some(90),
                charging: false,
                charging_status: "discharging".into(),
                battery_level: 9,
                main_version: "1.2.3.4".into(),
                rf_version: "1.0.0.1".into(),
                si_version: "2.0.0.0".into(),
                screen_version: "1.1.0.0".into(),
                dongle_version: Some("1.0.0.2".into()),
                protocol_versions: ProtocolVersionsDto {
                    global: "v1".into(),
                    lighting: "v2".into(),
                    mapping: "1.10".into(),
                    r#macro: "v10".into(),
                },
                slot_status: SlotStatusDto {
                    active_slot: 0,
                    slot_count: 4,
                    active_layer: 0,
                    slot_names: vec![
                        "Slot 1".into(),
                        "Slot 2".into(),
                        "Slot 3".into(),
                        "Slot 4".into(),
                    ],
                },
                features: vec!["lcd".into(), "xhaptics".into()],
                crc16: CrcSummaryDto {
                    global: Some("0x1234".into()),
                    lighting: Some("0x5678".into()),
                    mapping: Some("0x9ABC".into()),
                    motors: None,
                },
                screen_animation_enabled: true,
                takeover_active: false,
                protocol: Some("gpa6".into()),
                capabilities: None,
            }),
            dock: Some(DockSummaryDto {
                connected: true,
                hid_path: Some("/dev/hidraw1".into()),
                device_type: Some(7),
                variant_name: Some("CD2 ZZZ".into()),
                firmware_version: Some("CD2 ZZZ".into()),
                uid: Some("dock-uid".into()),
                settings: DockSettingsDto {
                    smart_start_stop: true,
                    lighting_sync: true,
                    lights_off_with_system: true,
                    battery_animation: true,
                    brightness: 80,
                },
                active_preset: "Default".into(),
                led_count: 162,
                stock_asset: Some(StockDockAssetStatusDto {
                    device_type: 7,
                    variant_name: "CD2 ZZZ".into(),
                    archived: true,
                    path: "/tmp/dock.dat".into(),
                    size_bytes: 1024,
                    frame_count: 3,
                    frame_interval_ms: 20,
                    available_online: true,
                }),
            }),
            xhaptics: XHapticsStatusSummaryDto {
                running: false,
                paused: false,
                mode: "realtime-audio".into(),
                active_game: None,
                audio_source: "pipewire:@DEFAULT_AUDIO_SINK@.monitor".into(),
                udp_port: 5300,
                packets_per_sec: 0,
                rms_db: -60.0,
            },
            live_input_active: false,
        };

        let val = serde_json::to_value(&dto).unwrap();
        assert_keys(
            &val,
            &[
                "daemonVersion",
                "engineVersion",
                "dryRun",
                "hidInterfaces",
                "controller",
                "dock",
                "xhaptics",
                "liveInputActive",
            ],
        );
        assert_keys(
            &val["hidInterfaces"][0],
            &[
                "path",
                "vid",
                "pid",
                "name",
                "phys",
                "usages",
                "usesReportIds",
                "maxIn",
                "maxOut",
            ],
        );
        assert_keys(
            &val["controller"],
            &[
                "connected",
                "hidPath",
                "vid",
                "pid",
                "name",
                "deviceId",
                "modelName",
                "deviceCode",
                "uuid",
                "connectionMode",
                "batteryPercent",
                "charging",
                "chargingStatus",
                "batteryLevel",
                "mainVersion",
                "rfVersion",
                "siVersion",
                "screenVersion",
                "dongleVersion",
                "protocolVersions",
                "slotStatus",
                "features",
                "crc16",
                "screenAnimationEnabled",
                "takeoverActive",
            ],
        );
        assert_keys(
            &val["controller"]["protocolVersions"],
            &["global", "lighting", "mapping", "macro"],
        );
        assert_keys(
            &val["controller"]["slotStatus"],
            &["activeSlot", "slotCount", "activeLayer", "slotNames"],
        );
        assert!(val["controller"]["crc16"].get("motors").is_none());
        assert_keys(
            &val["dock"],
            &[
                "connected",
                "hidPath",
                "deviceType",
                "variantName",
                "firmwareVersion",
                "uid",
                "settings",
                "activePreset",
                "ledCount",
                "stockAsset",
            ],
        );
        assert_keys(
            &val["dock"]["settings"],
            &[
                "smartStartStop",
                "lightingSync",
                "lightsOffWithSystem",
                "batteryAnimation",
                "brightness",
            ],
        );
        assert_keys(
            &val["xhaptics"],
            &[
                "running",
                "paused",
                "mode",
                "activeGame",
                "audioSource",
                "udpPort",
                "packetsPerSec",
                "rmsDb",
            ],
        );

        let roundtrip: StationOverviewDto = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip, dto);
    }

    #[test]
    fn screen_status_and_preview_dtos_serialize_expected_camel_case_keys() {
        let status = ScreenStatusResponseDto {
            animation_enabled: true,
            cdc_device_path: Some("/dev/ttyACM0".into()),
            catalog: vec![ScreenCatalogEntryDto {
                id: "cat-1".into(),
                name: "Stock".into(),
                category: "k6".into(),
                frames: 30,
                fps: 25,
                preview_data_url: "https://example.invalid/preview.gif".into(),
                download_url: Some("https://example.invalid/asset.bin".into()),
            }],
            upload_job: Some(ScreenUploadJobDto {
                job_id: "screen-1".into(),
                status: "uploading".into(),
                progress: 0.5,
                message: "Flashing frame 15/30".into(),
            }),
            stock_asset: Some(StockScreenAssetStatusDto {
                device_id: 153,
                model_name: "Apex 6 Pro ZZZ".into(),
                archived: true,
                path: "/tmp/stock_153.bin".into(),
                size_bytes: 51_208,
                frame_count: 2,
                fps: 25,
                available_online: true,
            }),
        };

        let val = serde_json::to_value(&status).unwrap();
        assert_keys(
            &val,
            &[
                "animationEnabled",
                "cdcDevicePath",
                "catalog",
                "uploadJob",
                "stockAsset",
            ],
        );
        assert_keys(
            &val["catalog"][0],
            &[
                "id",
                "name",
                "category",
                "frames",
                "fps",
                "previewDataUrl",
                "downloadUrl",
            ],
        );
        assert_keys(
            &val["uploadJob"],
            &["jobId", "status", "progress", "message"],
        );
        assert_keys(
            &val["stockAsset"],
            &[
                "deviceId",
                "modelName",
                "archived",
                "path",
                "sizeBytes",
                "frameCount",
                "fps",
                "availableOnline",
            ],
        );

        let preview = ScreenPreviewResponseDto {
            width: 160,
            height: 80,
            frame_count: 1,
            total_bytes: 25_604,
            fps: 25,
            preview_frames_data_url: vec!["data:image/png;base64,AAAA".into()],
            device_id: Some(153),
            model_name: Some("Apex 6 Pro ZZZ".into()),
            path: None,
            stock_asset: None,
        };
        let pval = serde_json::to_value(&preview).unwrap();
        assert_keys(
            &pval,
            &[
                "width",
                "height",
                "frameCount",
                "totalBytes",
                "fps",
                "previewFramesDataUrl",
                "deviceId",
                "modelName",
            ],
        );
        assert!(pval.get("path").is_none());
    }

    #[test]
    fn dock_presets_dto_serializes_expected_camel_case_keys() {
        let dto = DockPresetsResponseDto {
            coords: vec![DockLedCoordDto {
                index: 0,
                row: 0,
                col: 0,
                x: 0.25,
                y: 0.1,
            }],
            presets: vec![DockPresetItemDto {
                id: "default".into(),
                name: "Factory Default (CD2 ZZZ)".into(),
                description: "Authentic archived stock animation".into(),
                frame_count: 3,
                frame_interval_ms: 20,
                preview_colors: vec![[29, 78, 216]],
                preview_frames: Some(vec![vec![[29, 78, 216]]]),
                is_authentic_stock: Some(true),
            }],
            stock_asset: Some(StockDockAssetStatusDto {
                device_type: 7,
                variant_name: "CD2 ZZZ".into(),
                archived: true,
                path: "/tmp/dock_7.dat".into(),
                size_bytes: 2048,
                frame_count: 3,
                frame_interval_ms: 20,
                available_online: true,
            }),
        };

        let val = serde_json::to_value(&dto).unwrap();
        assert_keys(&val, &["coords", "presets", "stockAsset"]);
        assert_keys(&val["coords"][0], &["index", "row", "col", "x", "y"]);
        assert_keys(
            &val["presets"][0],
            &[
                "id",
                "name",
                "description",
                "frameCount",
                "frameIntervalMs",
                "previewColors",
                "previewFrames",
                "isAuthenticStock",
            ],
        );
        assert_keys(
            &val["stockAsset"],
            &[
                "deviceType",
                "variantName",
                "archived",
                "path",
                "sizeBytes",
                "frameCount",
                "frameIntervalMs",
                "availableOnline",
            ],
        );
    }

    #[test]
    fn xhaptics_status_and_profiles_dtos_serialize_expected_camel_case_keys() {
        let status = XHapticsStatusResponseDto {
            running: true,
            paused: false,
            backend_available: true,
            backend_tool: "pw-record (PipeWire)".into(),
            active_game: Some("Forza".into()),
            detected_processes: vec!["forza.exe".into()],
            audio_sources: vec![AudioSourceInfoDto {
                name: "pipewire".into(),
                description: "PipeWire Default Sink Monitor".into(),
                is_default: true,
                state: "ready".into(),
            }],
            config: XHapticsConfigDto {
                mode: "realtime-audio".into(),
                audio_source: "pipewire".into(),
                game_profile: "default".into(),
                auto_gain_preset: "auto_gain/default".into(),
                fusion_preset: "fusion_dsp/default".into(),
                grip_preset: "grip_dsp/default".into(),
                trigger_preset: "trigger_dsp/default".into(),
                voice_vad_preset: "voice_vad/default".into(),
                master_gain: 100,
                grip_gain: 80,
                trigger_gain: 75,
                udp_port: 5300,
                racing_style: "balanced".into(),
                auto_switch_game: true,
            },
            packets_sent: 4200,
            packets_per_sec: 94,
            rms_db: -24.5,
            telemetry_connected: false,
            telemetry_speed_kmh: 0.0,
            telemetry_rpm: 0.0,
            telemetry_gear: 0,
            last_error: None,
        };

        let val = serde_json::to_value(&status).unwrap();
        assert_keys(
            &val,
            &[
                "running",
                "paused",
                "backendAvailable",
                "backendTool",
                "activeGame",
                "detectedProcesses",
                "audioSources",
                "config",
                "packetsSent",
                "packetsPerSec",
                "rmsDb",
                "telemetryConnected",
                "telemetrySpeedKmh",
                "telemetryRpm",
                "telemetryGear",
                "lastError",
            ],
        );
        assert_keys(
            &val["audioSources"][0],
            &["name", "description", "isDefault", "state"],
        );
        assert_keys(
            &val["config"],
            &[
                "mode",
                "audioSource",
                "gameProfile",
                "autoGainPreset",
                "fusionPreset",
                "gripPreset",
                "triggerPreset",
                "voiceVadPreset",
                "masterGain",
                "gripGain",
                "triggerGain",
                "udpPort",
                "racingStyle",
                "autoSwitchGame",
            ],
        );

        let profiles = XHapticsProfilesResponseDto {
            auto_gain: vec!["auto_gain/default".into()],
            fusion_dsp: vec!["fusion_dsp/default".into()],
            grip_dsp: vec!["grip_dsp/default".into()],
            trigger_dsp: vec!["trigger_dsp/default".into()],
            voice_vad: vec!["voice_vad/default".into()],
            game_profiles: vec!["default".into()],
            racing_styles: vec!["balanced".into(), "enhanced".into(), "custom".into()],
            games: vec![XHapticsGameRuleDto {
                id: "game-1".into(),
                name: "Forza".into(),
                executable: "forza.exe".into(),
                game_profile: "default".into(),
                grip_preset: "grip_dsp/default".into(),
                trigger_preset: "trigger_dsp/default".into(),
                fusion_preset: "fusion_dsp/default".into(),
                auto_gain_preset: "auto_gain/default".into(),
                favorite: true,
            }],
        };
        let pval = serde_json::to_value(&profiles).unwrap();
        assert_keys(
            &pval,
            &[
                "autoGain",
                "fusionDsp",
                "gripDsp",
                "triggerDsp",
                "voiceVad",
                "gameProfiles",
                "racingStyles",
                "games",
            ],
        );
        assert_keys(
            &pval["games"][0],
            &[
                "id",
                "name",
                "executable",
                "gameProfile",
                "gripPreset",
                "triggerPreset",
                "fusionPreset",
                "autoGainPreset",
                "favorite",
            ],
        );
    }

    #[test]
    fn live_input_frame_dto_serializes_expected_camel_case_keys() {
        let mut buttons = HashMap::new();
        buttons.insert("A".to_string(), true);
        buttons.insert("B".to_string(), false);

        let dto = LiveInputFrameDto {
            ts: 1_700_000_000_000,
            source: "hid_ef".into(),
            polling_hz: 1000,
            lx: 0.25,
            ly: -0.5,
            rx: 0.0,
            ry: 0.0,
            lt: 0.75,
            rt: 0.0,
            dpad: 1,
            buttons,
            gyro: [0.0, 0.0, 0.0],
            accel: [0.0, 0.0, 1.0],
            combo_history: vec![LiveComboRecordDto {
                combo: "A+B".into(),
                hold_ms: 120,
                at: "120ms".into(),
            }],
        };

        let val = serde_json::to_value(&dto).unwrap();
        assert_keys(
            &val,
            &[
                "ts",
                "source",
                "pollingHz",
                "lx",
                "ly",
                "rx",
                "ry",
                "lt",
                "rt",
                "dpad",
                "buttons",
                "gyro",
                "accel",
                "comboHistory",
            ],
        );
        assert_keys(&val["comboHistory"][0], &["combo", "holdMs", "at"]);

        let roundtrip: LiveInputFrameDto = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip, dto);
    }

    #[test]
    fn firmware_check_dto_serializes_expected_camel_case_keys() {
        let dto = FirmwareCheckResponseDto {
            device_model: "Apex 6 Pro ZZZ".into(),
            device_code: "k6".into(),
            checked_at: "2026-12-27T00:00:00Z".into(),
            chips: vec![FirmwareChipCheckDto {
                target: "main".into(),
                label: "Main MCU (MegaHunt MH2213)".into(),
                chip_module: 0,
                current_version: "1.2.3.4".into(),
                latest_version: "1.2.3.5".into(),
                update_available: true,
                bin_url: Some("https://example.invalid/main.bin".into()),
                changelog: "Bug fixes".into(),
                transport_required: "wired".into(),
                stage_order: 4,
            }],
            dry_run: true,
        };

        let val = serde_json::to_value(&dto).unwrap();
        assert_keys(
            &val,
            &["deviceModel", "deviceCode", "checkedAt", "chips", "dryRun"],
        );
        assert_keys(
            &val["chips"][0],
            &[
                "target",
                "label",
                "chipModule",
                "currentVersion",
                "latestVersion",
                "updateAvailable",
                "binUrl",
                "changelog",
                "transportRequired",
                "stageOrder",
            ],
        );

        let roundtrip: FirmwareCheckResponseDto = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip, dto);
    }

    #[test]
    fn companion_update_status_dto_serializes_expected_camel_case_keys() {
        let dto = CompanionUpdateStatusDto {
            current_version: "0.1.0".into(),
            latest_version: Some("0.2.0".into()),
            update_available: true,
            auto_update_enabled: true,
            can_self_update: true,
            install_method: "user-install".into(),
            state: "available".into(),
            release_url: Some("https://github.com/ve3dy/flydigi-open-station/releases/tag/v0.2.0".into()),
            download_url: Some("https://github.com/ve3dy/flydigi-open-station/releases/download/v0.2.0/flydigi-linux-x64.tar.gz".into()),
            release_notes: Some("Release notes".into()),
            checked_at: Some("2026-12-28T00:00:00Z".into()),
            error: None,
        };

        let val = serde_json::to_value(&dto).unwrap();
        assert_keys(
            &val,
            &[
                "currentVersion",
                "latestVersion",
                "updateAvailable",
                "autoUpdateEnabled",
                "canSelfUpdate",
                "installMethod",
                "state",
                "releaseUrl",
                "downloadUrl",
                "releaseNotes",
                "checkedAt",
                "error",
            ],
        );
        let roundtrip: CompanionUpdateStatusDto = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip, dto);
    }
}
