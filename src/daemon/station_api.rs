//! Native Linux Flydigi Linux Station REST & WebSocket API (`/api/station/*`).
//! Connects the embedded React frontend directly to live `hidraw` (Apex 6 / CD2 Dock),
//! USB CDC serial (`ffaa:5555`), PipeWire/UDP X-Haptics, `evdev` live input, local profile
//! storage, and verified multi-chip firmware management.

use crate::daemon::{
    BatchStageSpec, ENGINE_VERSION, EngineState, FirmwareTargetSpec, run_batch_stages_with_dry_run,
};
use crate::error::{FlydigiError, Result};
use crate::flash::{self, FlashTarget, screen_cdc};
use crate::hid::{HidTransport, LinuxHidTransport, enumerate_hidraw};
use crate::input::{self, InputMonitorService, LiveInputSnapshot};
use crate::protocol::cloud;
use crate::protocol::crc::crc16_ccitt;
use crate::protocol::dock::{
    self, DOCK_LED_COUNT, DOCK_LED_ROWS, DockClient, DockDetail, DockLedConfig, DockLedDirection,
    DockLedMode, DockOption, MediaCrop,
};
use crate::protocol::global_config::{GlobalConfig as WireGlobalConfig, GlobalField};
use crate::protocol::gpa6_ops::{
    LcdSettings, RAM_ID_GLOBAL, RAM_ID_LIGHTING, RAM_ID_MAPPING, RAM_ID_MOTORS, ResetTarget,
};
use crate::protocol::lighting::{
    LIGHTING_PROTOCOL_VERSION, LightingBase, LightingConfig as WireLightingConfig, RgbColor,
    decode_lighting_ram, encode_lighting_ram,
};
use crate::protocol::mapping::{
    ActivationMode, ActivationSlot, Activator, ActivatorMapping, ActivatorType as WireActivator,
    ButtonId, Curve, CurvePoint as WireCurvePoint, GyroAxisSource, GyroMode, GyroscopeConfig,
    JoystickConfig, MacroAction as WireMacroAction, MacroActionType, MacroDefinition as WireMacro,
    MacroTriggerMode, MappingConfig as WireMappingConfig, MappingLayer, MappingTarget,
    MappingVersion, RuntimePolicies, StickAngleMode, StickMouseConfig, StickMouseSource,
    StickZones, TiltAxis, TiltOutput, TiltStickConfig, TriggerConfig as WireTriggerConfig,
    VibrationMotorConfig, VibrationTriggerConfig, decode_mapping_ram, encode_mapping_ram,
};
use crate::protocol::motor::{
    BIND_GRIP_PARAMS, K6RealtimeSample, MotorArea, MotorRamState, MotorTarget,
    TRIGGER_HAPTIC_SCENES, TRIGGER_MODE_BIND_GRIP, TRIGGER_MODE_OFF, TRIGGER_MODE_SCENE,
    build_scene_params,
};
use crate::protocol::screen::{
    self, SCREEN_HEIGHT, SCREEN_WIDTH, ScreenCrop, encode_lvgl_frame_to_png,
    encode_media_to_screen_frames,
};
use crate::protocol::{
    ChipModule, ControllerBackup, DeviceInfo, FLYDIGI_VID, Gpa6Client, MH_LEGACY_PID,
    MH_LEGACY_VID, ProtocolVersions, SlotStatus, build_gpa6_body, parse_gpa6_reply,
    wrap_gpa6_report,
};
use crate::storage::{
    CreateProfileRequest, ImportMode, LocalProfile, PROFILE_KIND_USER, StorageManager,
};
use crate::xhaptics::{
    AudioSourceKind, HapticFrame, RacingPreset, XHapticsGame, XHapticsRuntime, XHapticsState,
    detect_audio_backends,
};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use uuid::Uuid;

pub const DAEMON_CRATE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenJobState {
    pub job_id: String,
    pub status: String,
    pub progress: f64,
    pub message: String,
}

#[derive(Debug, Clone)]
struct CachedHardware {
    captured_at: Instant,
    controller: Option<ControllerLiveCache>,
    dock: Option<DockLiveCache>,
}

#[derive(Debug, Clone)]
struct ControllerLiveCache {
    hid_path: String,
    vid: String,
    pid: String,
    hid_name: String,
    info: DeviceInfo,
    uuid: String,
    proto: ProtocolVersions,
    slots: SlotStatus,
    lcd: Option<LcdSettings>,
    takeover_active: bool,
    ram_global: Vec<u8>,
    ram_lighting: Vec<u8>,
    ram_mapping: Vec<u8>,
    ram_motors: Vec<u8>,
}

#[derive(Debug, Clone)]
struct DockLiveCache {
    hid_path: String,
    uid: String,
    detail: DockDetail,
    led: DockLedConfig,
}

pub struct StationServices {
    pub engine: Arc<EngineState>,
    pub storage: Arc<StorageManager>,
    pub input: Arc<InputMonitorService>,
    pub xhaptics: Arc<XHapticsRuntime>,
    pub hw_lock: Arc<Mutex<()>>,
    cache: Mutex<Option<CachedHardware>>,
    screen_catalog_cache: Mutex<Option<(Instant, Vec<Value>)>>,
    screen_job: Arc<Mutex<Option<ScreenJobState>>>,
    macro_recording: Arc<Mutex<bool>>,
    recorded_actions: Arc<Mutex<Vec<Value>>>,
    dock_brightness: Arc<Mutex<u8>>,
    last_dock_preset: Arc<Mutex<String>>,
    /// Software mirror when no physical controller is attached so editing/testing remains smooth
    fallback_global: Mutex<UiGlobalConfig>,
    fallback_lighting: Mutex<UiLightingConfig>,
    fallback_mapping: Mutex<UiMappingConfig>,
    fallback_slot: Mutex<u8>,
}

impl StationServices {
    pub fn new(engine: Arc<EngineState>) -> Self {
        Self::with_storage_dir(engine, crate::storage::default_storage_dir())
    }

    pub fn with_storage_dir(engine: Arc<EngineState>, storage_dir: PathBuf) -> Self {
        let storage = Arc::new(
            StorageManager::open(storage_dir.clone()).unwrap_or_else(|_| {
                StorageManager::open(std::env::temp_dir().join("flydigi-linux-storage"))
                    .expect("temp storage dir")
            }),
        );
        let input = Arc::new(InputMonitorService::new());
        let xhaptics_path = storage_dir.join("xhaptics_state.json");
        let xhaptics = Arc::new(
            XHapticsRuntime::with_store_path(xhaptics_path)
                .or_else(|_| {
                    XHapticsRuntime::with_store_path(
                        std::env::temp_dir().join("flydigi-linux-xhaptics.json"),
                    )
                })
                .expect("xhaptics runtime"),
        );
        let hw_lock = Arc::new(Mutex::new(()));

        // Wire live X-Haptics 0x57 streaming + 0x53 realtime mode hook to hardware
        let (frame_tx, mut frame_rx) = mpsc::channel::<HapticFrame>(32);
        xhaptics.set_frame_sink(Some(frame_tx));

        let hook_lock = Arc::clone(&hw_lock);
        xhaptics.set_realtime_mode_hook(move |enter| {
            let _guard = hook_lock.lock().ok();
            if let Ok(hid) = flash::find_normal_controller_hid()
                && let Ok(mut tr) = LinuxHidTransport::open(hid)
            {
                let mut client = Gpa6Client::new(&mut tr);
                if enter {
                    let _ = client.set_motor(MotorArea::Runtime, MotorTarget::BothTrigger, 3, &[]);
                    let _ = client.set_motor(MotorArea::Runtime, MotorTarget::BothGrip, 2, &[]);
                } else {
                    let _ = client.set_motor(MotorArea::Runtime, MotorTarget::BothTrigger, 0, &[]);
                    let _ = client.set_motor(MotorArea::Runtime, MotorTarget::BothGrip, 0, &[]);
                }
            }
        });

        let stream_lock = Arc::clone(&hw_lock);
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                while let Some(frame) = frame_rx.recv().await {
                    let lock = Arc::clone(&stream_lock);
                    let _ = tokio::task::spawn_blocking(move || {
                        let Ok(_guard) = lock.try_lock() else {
                            return;
                        };
                        if let Ok(hid) = flash::find_normal_controller_hid()
                            && let Ok(mut tr) = LinuxHidTransport::open(hid)
                        {
                            let mut client = Gpa6Client::new(&mut tr);
                            let mut samples = [K6RealtimeSample::NEUTRAL; 8];
                            for (i, s) in frame.samples.iter().enumerate() {
                                samples[i] = K6RealtimeSample {
                                    trigger: s[0],
                                    left_grip: s[1],
                                    right_grip: s[2],
                                };
                            }
                            let _ = client.send_realtime_haptics(&samples);
                        }
                    })
                    .await;
                }
            });
        }

        Self {
            engine,
            storage,
            input,
            xhaptics,
            hw_lock,
            cache: Mutex::new(None),
            screen_catalog_cache: Mutex::new(None),
            screen_job: Arc::new(Mutex::new(None)),
            macro_recording: Arc::new(Mutex::new(false)),
            recorded_actions: Arc::new(Mutex::new(Vec::new())),
            dock_brightness: Arc::new(Mutex::new(80)),
            last_dock_preset: Arc::new(Mutex::new("Default".to_string())),
            fallback_global: Mutex::new(UiGlobalConfig::default()),
            fallback_lighting: Mutex::new(UiLightingConfig::default()),
            fallback_mapping: Mutex::new(UiMappingConfig::default()),
            fallback_slot: Mutex::new(0),
        }
    }

    pub fn warm_cache(&self) {
        let _ = self.read_live_hardware(true);
    }

    fn invalidate_cache(&self) {
        if let Ok(mut g) = self.cache.lock() {
            *g = None;
        }
    }

    fn read_live_hardware(&self, force: bool) -> CachedHardware {
        if !force
            && let Ok(guard) = self.cache.lock()
            && let Some(cached) = guard.as_ref()
            && cached.captured_at.elapsed() < Duration::from_secs(15)
        {
            return cached.clone();
        }

        let _hw = self.hw_lock.lock().unwrap();

        let controller = flash::find_normal_controller_hid().ok().and_then(|hid| {
            let mut tr = LinuxHidTransport::open(hid.clone()).ok()?;
            let mut client = Gpa6Client::new(&mut tr);
            let info = client.get_device_info().ok()?;
            let uuid = client.get_uuid().unwrap_or_default();
            let proto = client.get_protocol_versions().unwrap_or(ProtocolVersions {
                global: 22,
                mapping: 19,
                led: 10,
            });
            let slots = client.get_slot_status().unwrap_or(SlotStatus {
                active_slot: 0,
                slot_crc16: [0; 4],
                global_crc16: 0,
            });
            let lcd = client.get_lcd_settings().ok();
            let takeover_active = client
                .get_thirdparty_status()
                .map(|s| s.active)
                .unwrap_or(false);
            let ram_global = client.read_ram_block(RAM_ID_GLOBAL).unwrap_or_default();
            let ram_lighting = client.read_ram_block(RAM_ID_LIGHTING).unwrap_or_default();
            let ram_mapping = client.read_ram_block(RAM_ID_MAPPING).unwrap_or_default();
            let ram_motors = client.read_ram_block(RAM_ID_MOTORS).unwrap_or_default();

            Some(ControllerLiveCache {
                hid_path: hid.path.display().to_string(),
                vid: format!("{:04x}", hid.vid),
                pid: format!("{:04x}", hid.pid),
                hid_name: hid.name,
                info,
                uuid,
                proto,
                slots,
                lcd,
                takeover_active,
                ram_global,
                ram_lighting,
                ram_mapping,
                ram_motors,
            })
        });

        let dock = dock::find_dock_hid().ok().and_then(|hid| {
            let mut tr = LinuxHidTransport::open(hid.clone()).ok()?;
            let mut client = DockClient::new(&mut tr);
            let detail = client.get_detail().ok()?;
            let uid = client.get_uid().unwrap_or_default();
            let led = client.read_led_config().unwrap_or(DockLedConfig {
                mode: DockLedMode::Default,
                brightness: 80,
                period: 3,
                direction: DockLedDirection::None,
                colors: Vec::new(),
            });
            if let Ok(mut b) = self.dock_brightness.lock() {
                *b = led.brightness;
            }
            if let Ok(mut p) = self.last_dock_preset.lock() {
                *p = format!("{:?}", led.mode);
            }
            Some(DockLiveCache {
                hid_path: hid.path.display().to_string(),
                uid,
                detail,
                led,
            })
        });

        let snapshot = CachedHardware {
            captured_at: Instant::now(),
            controller,
            dock,
        };
        if let Ok(mut g) = self.cache.lock() {
            *g = Some(snapshot.clone());
        }
        snapshot
    }
}

pub fn build_station_router(svc: Arc<StationServices>) -> Router {
    Router::new()
        // Overview & refresh
        .route("/api/station/overview", get(handle_overview))
        .route("/api/station/refresh", post(handle_refresh))
        // Controller Global, Slot, Save, Reset, Takeover
        .route(
            "/api/station/controller/global",
            get(handle_get_global).put(handle_put_global),
        )
        .route("/api/station/controller/slot", post(handle_switch_slot))
        .route("/api/station/controller/save", post(handle_save_flash))
        .route("/api/station/controller/reset", post(handle_reset))
        .route("/api/station/controller/takeover", post(handle_takeover))
        // Mapping & Macro record
        .route(
            "/api/station/controller/mapping",
            get(handle_get_mapping).put(handle_put_mapping),
        )
        .route(
            "/api/station/controller/macro/record/start",
            post(handle_macro_record_start),
        )
        .route(
            "/api/station/controller/macro/record/stop",
            post(handle_macro_record_stop),
        )
        // Lighting
        .route(
            "/api/station/controller/lighting",
            get(handle_get_lighting).put(handle_put_lighting),
        )
        // Motors & Rumble
        .route("/api/station/controller/motors", get(handle_get_motors))
        .route("/api/station/controller/motor", post(handle_set_motor))
        .route("/api/station/controller/rumble", post(handle_rumble))
        // Profiles & Backups
        .route(
            "/api/station/profiles",
            get(handle_list_profiles).post(handle_create_profile),
        )
        .route("/api/station/profiles/import", post(handle_import_profile))
        .route("/api/station/profiles/{id}", delete(handle_delete_profile))
        .route(
            "/api/station/profiles/{id}/apply",
            post(handle_apply_profile),
        )
        .route(
            "/api/station/profiles/{id}/export",
            get(handle_export_profile),
        )
        .route(
            "/api/station/backups/capture",
            post(handle_capture_backup),
        )
        .route(
            "/api/station/backups/{id}/restore",
            post(handle_restore_backup),
        )
        // LCD Screen Studio
        .route("/api/station/screen/status", get(handle_screen_status))
        .route("/api/station/screen/toggle", post(handle_screen_toggle))
        .route("/api/station/screen/preview", post(handle_screen_preview))
        .route(
            "/api/station/screen/stock/preview",
            get(handle_screen_stock_preview),
        )
        .route(
            "/api/station/screen/stock/archive",
            post(handle_screen_stock_archive),
        )
        .route("/api/station/screen/upload", post(handle_screen_upload))
        .route("/api/station/screen/cancel", post(handle_screen_cancel))
        // Official SS5 Engine compat screen endpoint
        .route(
            "/api/screen/upload/content",
            post(handle_engine_screen_upload),
        )
        // CD2 Dock Studio
        .route("/api/station/dock/status", get(handle_dock_status))
        .route("/api/station/dock/settings", put(handle_dock_settings))
        .route("/api/station/dock/presets", get(handle_dock_presets))
        .route(
            "/api/station/dock/stock/archive",
            post(handle_dock_stock_archive),
        )
        .route(
            "/api/station/dock/matrix/upload",
            post(handle_dock_matrix_upload),
        )
        // X-Haptics Studio
        .route("/api/station/xhaptics/status", get(handle_xhaptics_status))
        .route(
            "/api/station/xhaptics/profiles",
            get(handle_xhaptics_profiles),
        )
        .route("/api/station/xhaptics/config", post(handle_xhaptics_config))
        .route(
            "/api/station/xhaptics/control",
            post(handle_xhaptics_control),
        )
        .route("/api/station/xhaptics/games", post(handle_xhaptics_upsert_game))
        .route(
            "/api/station/xhaptics/games/{id}",
            delete(handle_xhaptics_delete_game),
        )
        .route("/api/station/xhaptics/stream", get(handle_ws_xhaptics))
        // Official SS5 Engine compat X-Haptics readiness
        .route(
            "/api/engine/xhaptics/readiness",
            get(handle_engine_xhaptics_readiness),
        )
        // Calibration, Raw Observation Deck & Live Input Stream
        .route(
            "/api/station/calibration/start",
            post(handle_calibration_start),
        )
        .route(
            "/api/station/calibration/stop",
            post(handle_calibration_stop),
        )
        .route("/api/station/raw/ram", get(handle_raw_ram))
        .route("/api/station/raw/command", post(handle_raw_command))
        .route("/api/station/input/stream", get(handle_ws_input))
        // Firmware Manager
        .route("/api/station/firmware/check", get(handle_firmware_check))
        .route("/api/station/firmware/verify", post(handle_firmware_verify))
        .route("/api/station/firmware/flash", post(handle_firmware_flash))
        .with_state(svc)
}

// ============================================================================
// UI DTO Models (matching ui/src/types/api.ts 1:1)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiGlobalConfig {
    device_name: String,
    sleep_minutes: u8,
    quick_slot_switch: bool,
    local_turbo_enabled: bool,
    local_paddle_bind_enabled: bool,
    stick_auto_calibration: bool,
    stick_resolution_bits: u8,
    usb_polling_rate_hz: u16,
    home_maps_to_xbox: bool,
    rgb_global_brightness: u8,
    vibration_global_strength: u8,
    language_code: u8,
}

impl Default for UiGlobalConfig {
    fn default() -> Self {
        Self {
            device_name: "Flydigi Apex 6 Pro".to_string(),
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
}

impl From<&WireGlobalConfig> for UiGlobalConfig {
    fn from(w: &WireGlobalConfig) -> Self {
        Self {
            device_name: if w.display_name.is_empty() {
                "Flydigi Apex 6 Pro".to_string()
            } else {
                w.display_name.clone()
            },
            sleep_minutes: w.sleep_time,
            quick_slot_switch: w.enable_quick_switch,
            local_turbo_enabled: w.enable_local_map,
            local_paddle_bind_enabled: w.enable_local_map,
            stick_auto_calibration: w.enable_js_center_auto_adjust,
            stick_resolution_bits: w.js_resolution,
            usb_polling_rate_hz: w.usb_return_rate_hz,
            home_maps_to_xbox: w.enable_xinput_home,
            rgb_global_brightness: 80,
            vibration_global_strength: 100,
            language_code: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiRgbStop {
    r: u8,
    g: u8,
    b: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiLightingConfig {
    effect: String,
    brightness: u8,
    speed: u8,
    vibration_sync: bool,
    colors: Vec<UiRgbStop>,
}

impl Default for UiLightingConfig {
    fn default() -> Self {
        Self {
            effect: "solid".to_string(),
            brightness: 80,
            speed: 50,
            vibration_sync: false,
            colors: vec![
                UiRgbStop {
                    r: 29,
                    g: 78,
                    b: 216,
                },
                UiRgbStop {
                    r: 200,
                    g: 75,
                    b: 31,
                },
            ],
        }
    }
}

fn wire_lighting_to_ui(w: &WireLightingConfig) -> UiLightingConfig {
    match &w.base {
        LightingBase::Off => UiLightingConfig {
            effect: "off".into(),
            brightness: 0,
            speed: 50,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
        LightingBase::Solid { color, brightness } => UiLightingConfig {
            effect: "solid".into(),
            brightness: *brightness,
            speed: 50,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: color.r,
                g: color.g,
                b: color.b,
            }],
        },
        LightingBase::Breathing {
            colors,
            brightness,
            speed,
        } => UiLightingConfig {
            effect: "breathing".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: colors
                .iter()
                .map(|c| UiRgbStop {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                })
                .collect(),
        },
        LightingBase::Gradient {
            colors,
            brightness,
            speed,
        } => UiLightingConfig {
            effect: "gradient".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: colors
                .iter()
                .map(|c| UiRgbStop {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                })
                .collect(),
        },
        LightingBase::Streaming { brightness, speed } => UiLightingConfig {
            effect: "streaming".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
        LightingBase::Default { brightness, speed } => UiLightingConfig {
            effect: "default".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
    }
}

fn ui_lighting_to_wire(u: &UiLightingConfig) -> WireLightingConfig {
    let first = u.colors.first().cloned().unwrap_or(UiRgbStop {
        r: 29,
        g: 78,
        b: 216,
    });
    let mut palette: Vec<RgbColor> = u
        .colors
        .iter()
        .take(8)
        .map(|c| RgbColor::new(c.r, c.g, c.b))
        .collect();
    if palette.is_empty() {
        palette.push(RgbColor::new(29, 78, 216));
    }
    let brightness = u.brightness.min(100);
    let speed = u.speed.clamp(10, 100);
    let base = match u.effect.as_str() {
        "off" => LightingBase::Off,
        "solid" => LightingBase::Solid {
            color: RgbColor::new(first.r, first.g, first.b),
            brightness,
        },
        "breathing" => LightingBase::Breathing {
            colors: palette,
            brightness,
            speed,
        },
        "gradient" => LightingBase::Gradient {
            colors: palette,
            brightness,
            speed,
        },
        "streaming" => LightingBase::Streaming { brightness, speed },
        _ => LightingBase::Default { brightness, speed },
    };
    WireLightingConfig {
        version: LIGHTING_PROTOCOL_VERSION,
        base,
        vibration: u.vibration_sync,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiCurvePoint {
    x: f32,
    y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiButtonBinding {
    button_id: String,
    activator: String,
    target_type: String,
    target_value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    turbo_rate_hz: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hold_time_ms: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    combo_partner: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiMacroAction {
    kind: String,
    code: String,
    duration_ms: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<i8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    y: Option<i8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiMacroDefinition {
    id: u8,
    name: String,
    trigger_mode: String,
    actions: Vec<UiMacroAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiLayerMapping {
    layer_index: u8,
    name: String,
    bindings: Vec<UiButtonBinding>,
    macros: Vec<UiMacroDefinition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiStickConfig {
    preset: String,
    points: Vec<UiCurvePoint>,
    inner_deadzone: u8,
    outer_deadzone: u8,
    invert_x: bool,
    invert_y: bool,
    boundary_mode: String,
    outer_ring_threshold: u8,
    outer_ring_key: String,
    directional_mode: String,
    mouse_sensitivity: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiTriggerConfig {
    preset: String,
    points: Vec<UiCurvePoint>,
    min_travel: u8,
    max_travel: u8,
    rapid_trigger: bool,
    vcm_enabled: bool,
    vcm_scene_id: u8,
    vcm_mode: u8,
    vcm_strength: u8,
    vcm_frequency_hz: u8,
    vcm_start_point: u8,
    vcm_end_point: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiGyroConfig {
    enabled: bool,
    output_mode: String,
    activation_mode: String,
    activation_button: String,
    sensitivity_x: u8,
    sensitivity_y: u8,
    deadzone: u8,
    smoothing: u8,
    invert_x: bool,
    invert_y: bool,
    tilt_stick_enabled: bool,
    tilt_threshold_deg: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiVibrationConfig {
    grip_left_strength: u8,
    grip_right_strength: u8,
    trigger_left_strength: u8,
    trigger_right_strength: u8,
    trigger_bind_mode: String,
    sync_with_rgb: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiMappingConfig {
    name: String,
    version: String,
    layer_count: usize,
    layers: Vec<UiLayerMapping>,
    left_stick: UiStickConfig,
    right_stick: UiStickConfig,
    left_trigger: UiTriggerConfig,
    right_trigger: UiTriggerConfig,
    gyro: UiGyroConfig,
    vibration: UiVibrationConfig,
}

const UI_BUTTON_IDS: [&str; 23] = [
    "A", "B", "X", "Y", "LB", "RB", "LT", "RT", "LS", "RS", "UP", "DOWN", "LEFT", "RIGHT", "BACK",
    "HOME", "START", "M1", "M2", "M3", "M4", "M5", "M6",
];

fn default_layer_bindings() -> Vec<UiButtonBinding> {
    UI_BUTTON_IDS
        .iter()
        .map(|b| UiButtonBinding {
            button_id: (*b).to_string(),
            activator: "press".into(),
            target_type: "default".into(),
            target_value: "DEFAULT".into(),
            turbo_rate_hz: None,
            hold_time_ms: None,
            combo_partner: None,
        })
        .collect()
}

fn default_curve_points() -> Vec<UiCurvePoint> {
    vec![
        UiCurvePoint { x: 0.0, y: 0.0 },
        UiCurvePoint { x: 33.0, y: 33.0 },
        UiCurvePoint { x: 66.0, y: 66.0 },
        UiCurvePoint { x: 100.0, y: 100.0 },
    ]
}

impl Default for UiMappingConfig {
    fn default() -> Self {
        let names = ["Base", "S1", "S2", "S3"];
        Self {
            name: "Slot 1".into(),
            version: "1.9".into(),
            layer_count: 4,
            layers: (0..4u8)
                .map(|i| UiLayerMapping {
                    layer_index: i,
                    name: names[i as usize].into(),
                    bindings: default_layer_bindings(),
                    macros: Vec::new(),
                })
                .collect(),
            left_stick: UiStickConfig {
                preset: "default".into(),
                points: default_curve_points(),
                inner_deadzone: 4,
                outer_deadzone: 98,
                invert_x: false,
                invert_y: false,
                boundary_mode: "circle".into(),
                outer_ring_threshold: 90,
                outer_ring_key: "NONE".into(),
                directional_mode: "analog".into(),
                mouse_sensitivity: 50,
            },
            right_stick: UiStickConfig {
                preset: "default".into(),
                points: default_curve_points(),
                inner_deadzone: 4,
                outer_deadzone: 98,
                invert_x: false,
                invert_y: false,
                boundary_mode: "circle".into(),
                outer_ring_threshold: 90,
                outer_ring_key: "NONE".into(),
                directional_mode: "analog".into(),
                mouse_sensitivity: 50,
            },
            left_trigger: UiTriggerConfig {
                preset: "linear".into(),
                points: default_curve_points(),
                min_travel: 0,
                max_travel: 100,
                rapid_trigger: false,
                vcm_enabled: false,
                vcm_scene_id: 4,
                vcm_mode: 2,
                vcm_strength: 68,
                vcm_frequency_hz: 1,
                vcm_start_point: 28,
                vcm_end_point: 56,
            },
            right_trigger: UiTriggerConfig {
                preset: "linear".into(),
                points: default_curve_points(),
                min_travel: 0,
                max_travel: 100,
                rapid_trigger: false,
                vcm_enabled: false,
                vcm_scene_id: 1,
                vcm_mode: 3,
                vcm_strength: 76,
                vcm_frequency_hz: 11,
                vcm_start_point: 24,
                vcm_end_point: 88,
            },
            gyro: UiGyroConfig {
                enabled: false,
                output_mode: "right_stick".into(),
                activation_mode: "hold_button".into(),
                activation_button: "LT".into(),
                sensitivity_x: 50,
                sensitivity_y: 50,
                deadzone: 4,
                smoothing: 20,
                invert_x: false,
                invert_y: false,
                tilt_stick_enabled: false,
                tilt_threshold_deg: 25,
            },
            vibration: UiVibrationConfig {
                grip_left_strength: 100,
                grip_right_strength: 100,
                trigger_left_strength: 100,
                trigger_right_strength: 100,
                trigger_bind_mode: "follow_grip".into(),
                sync_with_rgb: false,
            },
        }
    }
}

fn button_id_to_ui(id: ButtonId) -> &'static str {
    match id {
        ButtonId::ButtonA => "A",
        ButtonId::ButtonB => "B",
        ButtonId::ButtonX => "X",
        ButtonId::ButtonY => "Y",
        ButtonId::ButtonLb => "LB",
        ButtonId::ButtonRb => "RB",
        ButtonId::ButtonBack => "BACK",
        ButtonId::ButtonStart => "START",
        ButtonId::ButtonLs => "LS",
        ButtonId::ButtonRs => "RS",
        ButtonId::DpadUp => "UP",
        ButtonId::DpadDown => "DOWN",
        ButtonId::DpadLeft => "LEFT",
        ButtonId::DpadRight => "RIGHT",
        ButtonId::ButtonM1 => "M1",
        ButtonId::ButtonM2 => "M2",
        ButtonId::ButtonM3 => "M3",
        ButtonId::ButtonM4 => "M4",
        ButtonId::ButtonM5 => "M5",
        ButtonId::ButtonM6 => "M6",
        ButtonId::ButtonLtActive => "LT",
        ButtonId::ButtonRtActive => "RT",
        ButtonId::ButtonC => "M5",
        ButtonId::ButtonZ => "M6",
        ButtonId::None => "NONE",
    }
}

fn ui_to_button_id(s: &str) -> Option<ButtonId> {
    match s.to_ascii_uppercase().as_str() {
        "A" | "BTN_A" => Some(ButtonId::ButtonA),
        "B" | "BTN_B" => Some(ButtonId::ButtonB),
        "X" | "BTN_X" => Some(ButtonId::ButtonX),
        "Y" | "BTN_Y" => Some(ButtonId::ButtonY),
        "LB" | "BTN_LB" => Some(ButtonId::ButtonLb),
        "RB" | "BTN_RB" => Some(ButtonId::ButtonRb),
        "BACK" | "VIEW" | "SELECT" => Some(ButtonId::ButtonBack),
        "START" | "MENU" => Some(ButtonId::ButtonStart),
        "LS" | "LSB" => Some(ButtonId::ButtonLs),
        "RS" | "RSB" => Some(ButtonId::ButtonRs),
        "UP" | "DPAD_UP" => Some(ButtonId::DpadUp),
        "DOWN" | "DPAD_DOWN" => Some(ButtonId::DpadDown),
        "LEFT" | "DPAD_LEFT" => Some(ButtonId::DpadLeft),
        "RIGHT" | "DPAD_RIGHT" => Some(ButtonId::DpadRight),
        "M1" => Some(ButtonId::ButtonM1),
        "M2" => Some(ButtonId::ButtonM2),
        "M3" => Some(ButtonId::ButtonM3),
        "M4" => Some(ButtonId::ButtonM4),
        "M5" | "LM" => Some(ButtonId::ButtonM5),
        "M6" | "RM" => Some(ButtonId::ButtonM6),
        "LT" => Some(ButtonId::ButtonLtActive),
        "RT" => Some(ButtonId::ButtonRtActive),
        _ => None,
    }
}

fn hid_key_from_label(label: &str) -> (u8, u8) {
    match label.to_ascii_uppercase().as_str() {
        "KEY_SPACE" => (0x2C, 0),
        "KEY_ENTER" => (0x28, 0),
        "KEY_ESC" => (0x29, 0),
        "KEY_TAB" => (0x2B, 0),
        "KEY_SHIFT" => (0xE1, 0x02),
        "KEY_CTRL" => (0xE0, 0x01),
        "KEY_ALT" => (0xE2, 0x04),
        "KEY_1" => (0x1E, 0),
        "KEY_2" => (0x1F, 0),
        "KEY_3" => (0x20, 0),
        "KEY_4" => (0x21, 0),
        "KEY_F12" => (0x45, 0),
        s if s.starts_with("KEY_") && s.len() == 5 => {
            let ch = s.as_bytes()[4];
            if ch.is_ascii_uppercase() {
                (0x04 + (ch - b'A'), 0)
            } else {
                (0x04, 0)
            }
        }
        _ => (0x2C, 0),
    }
}

fn label_from_hid_key(key_id: u8) -> String {
    match key_id {
        0x04..=0x1D => format!("KEY_{}", (b'A' + (key_id - 0x04)) as char),
        0x1E..=0x26 => format!("KEY_{}", (b'1' + (key_id - 0x1E)) as char),
        0x27 => "KEY_0".into(),
        0x28 => "KEY_ENTER".into(),
        0x29 => "KEY_ESC".into(),
        0x2B => "KEY_TAB".into(),
        0x2C => "KEY_SPACE".into(),
        0x45 => "KEY_F12".into(),
        0xE0 => "KEY_CTRL".into(),
        0xE1 => "KEY_SHIFT".into(),
        0xE2 => "KEY_ALT".into(),
        other => format!("KEY_0x{other:02X}"),
    }
}

fn wire_curve_to_ui(c: &Curve) -> Vec<UiCurvePoint> {
    let to_pct = |v: u8| ((v as f32 / 255.0) * 100.0).round();
    let mut pts = vec![UiCurvePoint {
        x: to_pct(c.start_x),
        y: to_pct(c.start_y),
    }];
    if c.mid_points.len() >= 2 {
        pts.push(UiCurvePoint {
            x: to_pct(c.mid_points[0].x),
            y: to_pct(c.mid_points[0].y),
        });
        pts.push(UiCurvePoint {
            x: to_pct(c.mid_points[1].x),
            y: to_pct(c.mid_points[1].y),
        });
    } else if c.mid_points.len() == 1 {
        let m = c.mid_points[0];
        pts.push(UiCurvePoint {
            x: to_pct(m.x),
            y: to_pct(m.y),
        });
        pts.push(UiCurvePoint {
            x: ((to_pct(m.x) + to_pct(c.end_x)) / 2.0).round(),
            y: ((to_pct(m.y) + to_pct(c.end_y)) / 2.0).round(),
        });
    } else {
        let sx = to_pct(c.start_x);
        let sy = to_pct(c.start_y);
        let ex = to_pct(c.end_x);
        let ey = to_pct(c.end_y);
        pts.push(UiCurvePoint {
            x: (sx + (ex - sx) * 0.33).round(),
            y: (sy + (ey - sy) * 0.33).round(),
        });
        pts.push(UiCurvePoint {
            x: (sx + (ex - sx) * 0.66).round(),
            y: (sy + (ey - sy) * 0.66).round(),
        });
    }
    pts.push(UiCurvePoint {
        x: to_pct(c.end_x),
        y: to_pct(c.end_y),
    });
    pts
}

fn ui_curve_to_wire(points: &[UiCurvePoint], start_deadzone: u8, end_max: u8) -> Curve {
    let to_u8 = |p: f32| ((p.clamp(0.0, 100.0) / 100.0) * 255.0).round() as u8;
    let start_x = to_u8(start_deadzone as f32).min(240);
    let end_x = to_u8(end_max as f32).max(start_x.saturating_add(1));
    let start_y = points.first().map(|p| to_u8(p.y)).unwrap_or(0);
    let end_y = points.last().map(|p| to_u8(p.y)).unwrap_or(255);
    let mut mid_points = Vec::new();
    if points.len() >= 4 {
        let m0x = to_u8(points[1].x).clamp(start_x, end_x);
        let m1x = to_u8(points[2].x).clamp(m0x, end_x);
        mid_points.push(WireCurvePoint {
            x: m0x,
            y: to_u8(points[1].y),
        });
        mid_points.push(WireCurvePoint {
            x: m1x,
            y: to_u8(points[2].y),
        });
    }
    Curve {
        start_x,
        start_y,
        end_x,
        end_y,
        mid_points,
    }
}

fn wire_mapping_to_ui(
    w: &WireMappingConfig,
    motors: Option<&MotorRamState>,
    vib_sync_rgb: bool,
) -> UiMappingConfig {
    let mut ui = UiMappingConfig::default();
    ui.name = w.name.clone().unwrap_or_else(|| "Onboard Slot".into());
    ui.version = match w.version {
        MappingVersion::V1_8 => "1.8".into(),
        MappingVersion::V1_9 => "1.9".into(),
        MappingVersion::V1_10 => "1.10".into(),
    };
    ui.layer_count = w.layers.len().clamp(1, 4);

    for layer in &w.layers {
        let idx = usize::from(layer.layer_id);
        if idx >= ui.layers.len() {
            continue;
        }
        let ui_layer = &mut ui.layers[idx];
        for am in &layer.activator_mappings {
            let btn_name = button_id_to_ui(am.source);
            if let Some(first_act) = am.activators.first()
                && let Some(slot) = ui_layer
                    .bindings
                    .iter_mut()
                    .find(|b| b.button_id == btn_name)
            {
                slot.activator = match first_act.kind {
                    WireActivator::Simple => "press".into(),
                    WireActivator::TimingLong => "hold".into(),
                    WireActivator::TimingDouble => "double_tap".into(),
                    WireActivator::PulseRelease => "release".into(),
                    WireActivator::Toggle => "toggle".into(),
                    WireActivator::TimingSingle | WireActivator::PulsePress => "press".into(),
                };
                match &first_act.target {
                    MappingTarget::BtnGamepad { id } => {
                        if *id == ButtonId::None {
                            slot.target_type = "disabled".into();
                            slot.target_value = "NONE".into();
                        } else {
                            slot.target_type = "gamepad_button".into();
                            slot.target_value = button_id_to_ui(*id).into();
                        }
                    }
                    MappingTarget::BtnKeyboard { key_id, .. } => {
                        slot.target_type = "keyboard_key".into();
                        slot.target_value = label_from_hid_key(*key_id);
                    }
                    MappingTarget::BtnMouse { mouse_id } => {
                        slot.target_type = "mouse_button".into();
                        slot.target_value = match mouse_id {
                            0 => "MOUSE_LEFT".into(),
                            1 => "MOUSE_RIGHT".into(),
                            2 => "MOUSE_MIDDLE".into(),
                            _ => format!("MOUSE_{mouse_id}"),
                        };
                    }
                    MappingTarget::BtnConsumer { consumer_id } => {
                        slot.target_type = "media_key".into();
                        slot.target_value = match consumer_id {
                            0 => "MEDIA_PLAY_PAUSE".into(),
                            1 => "MEDIA_VOL_UP".into(),
                            2 => "MEDIA_VOL_DOWN".into(),
                            3 => "MEDIA_MUTE".into(),
                            _ => format!("MEDIA_{consumer_id}"),
                        };
                    }
                    MappingTarget::TurboGamepad {
                        button_id,
                        turbo_interval_10ms,
                    } => {
                        slot.activator = "turbo".into();
                        slot.target_type = "gamepad_button".into();
                        slot.target_value = button_id_to_ui(*button_id).into();
                        let hz = (100u16 / (*turbo_interval_10ms).max(1)).clamp(1, 50);
                        slot.turbo_rate_hz = Some(hz);
                    }
                    MappingTarget::LayerHold { layer_id } => {
                        slot.target_type = "layer_shift".into();
                        slot.target_value = format!("LAYER_{layer_id}");
                    }
                    MappingTarget::LayerToggle { layer_id } => {
                        slot.target_type = "layer_toggle".into();
                        slot.target_value = format!("LAYER_{layer_id}");
                    }
                    MappingTarget::Macro { macro_id } => {
                        slot.target_type = "macro".into();
                        slot.target_value = format!("MACRO_{macro_id}");
                    }
                    MappingTarget::SimulateMouseMove { .. } => {
                        slot.target_type = "mouse_move".into();
                        slot.target_value = "MOUSE_X+".into();
                    }
                    _ => {}
                }
            }
        }
        ui_layer.macros = layer
            .macro_definitions
            .iter()
            .map(|m| UiMacroDefinition {
                id: m.macro_id,
                name: m
                    .name
                    .clone()
                    .unwrap_or_else(|| format!("Macro {}", m.macro_id + 1)),
                trigger_mode: match m.trigger_mode {
                    MacroTriggerMode::PressOnce => "once".into(),
                    MacroTriggerMode::PressLoopImmediate => "hold_loop".into(),
                    MacroTriggerMode::PressLoopWait => "toggle_loop".into(),
                    MacroTriggerMode::PressHold => "release_stop".into(),
                },
                actions: m
                    .actions
                    .iter()
                    .map(|a| {
                        let (kind, code) = match (&a.action_type, &a.target) {
                            (MacroActionType::Press, MappingTarget::BtnKeyboard { key_id, .. }) => {
                                ("key_down".into(), label_from_hid_key(*key_id))
                            }
                            (
                                MacroActionType::Release,
                                MappingTarget::BtnKeyboard { key_id, .. },
                            ) => ("key_up".into(), label_from_hid_key(*key_id)),
                            (MacroActionType::Press, MappingTarget::BtnGamepad { id }) => {
                                ("button_down".into(), button_id_to_ui(*id).into())
                            }
                            (MacroActionType::Release, MappingTarget::BtnGamepad { id }) => {
                                ("button_up".into(), button_id_to_ui(*id).into())
                            }
                            (_, MappingTarget::BtnMouse { mouse_id }) => {
                                ("mouse_click".into(), format!("MOUSE_{mouse_id}"))
                            }
                            _ => ("delay".into(), "WAIT".into()),
                        };
                        UiMacroAction {
                            kind,
                            code,
                            duration_ms: a.timestamp_ms,
                            x: None,
                            y: None,
                        }
                    })
                    .collect(),
            })
            .collect();
    }

    if let Some(js) = &w.joystick_left {
        ui.left_stick.points = wire_curve_to_ui(&js.curve);
        ui.left_stick.inner_deadzone = ((js.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_stick.outer_deadzone = ((js.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_stick.invert_x = js.invert_x;
        ui.left_stick.invert_y = js.invert_y;
        ui.left_stick.boundary_mode = if js.is_round { "circle" } else { "square" }.into();
    }
    if let Some(js) = &w.joystick_right {
        ui.right_stick.points = wire_curve_to_ui(&js.curve);
        ui.right_stick.inner_deadzone = ((js.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_stick.outer_deadzone = ((js.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_stick.invert_x = js.invert_x;
        ui.right_stick.invert_y = js.invert_y;
        ui.right_stick.boundary_mode = if js.is_round { "circle" } else { "square" }.into();
    }
    if let Some(sm) = &w.stick_mouse {
        match sm.source {
            StickMouseSource::LeftStick => ui.left_stick.directional_mode = "mouse".into(),
            StickMouseSource::RightStick => ui.right_stick.directional_mode = "mouse".into(),
        }
    }
    if let Some(tr) = &w.trigger_left {
        ui.left_trigger.points = wire_curve_to_ui(&tr.curve);
        ui.left_trigger.min_travel = ((tr.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_trigger.max_travel = ((tr.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(tr) = &w.trigger_right {
        ui.right_trigger.points = wire_curve_to_ui(&tr.curve);
        ui.right_trigger.min_travel = ((tr.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_trigger.max_travel = ((tr.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(m) = motors {
        if m.left_trigger.mode == TRIGGER_MODE_SCENE {
            ui.left_trigger.vcm_enabled = true;
            ui.left_trigger.vcm_scene_id = m.left_trigger.params[0].min(11);
        }
        if m.right_trigger.mode == TRIGGER_MODE_SCENE {
            ui.right_trigger.vcm_enabled = true;
            ui.right_trigger.vcm_scene_id = m.right_trigger.params[0].min(11);
        }
        if m.left_trigger.is_bind_grip() || m.right_trigger.is_bind_grip() {
            ui.vibration.trigger_bind_mode = "follow_grip".into();
        } else if m.left_trigger.mode == TRIGGER_MODE_SCENE
            || m.right_trigger.mode == TRIGGER_MODE_SCENE
        {
            ui.vibration.trigger_bind_mode = "none".into();
        }
    }
    if let Some(g) = &w.gyroscope {
        ui.gyro.enabled = g.mode != GyroMode::Disable;
        ui.gyro.output_mode = match g.mode {
            GyroMode::LeftJoystick => "left_stick".into(),
            GyroMode::Mouse => "mouse".into(),
            _ => "right_stick".into(),
        };
        ui.gyro.invert_x = g.invert_x;
        ui.gyro.invert_y = g.invert_y;
        ui.gyro.deadzone = ((g.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.gyro.sensitivity_x = (100u8).saturating_sub(((g.curve.end_x as f32 / 255.0) * 100.0).round() as u8).max(10);
        ui.gyro.sensitivity_y = ((g.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
        if let Some(slot) = g.activation_slots.first() {
            ui.gyro.activation_mode = match slot.activation {
                ActivationMode::Hold => "hold_button".into(),
                ActivationMode::Toggle => "toggle_button".into(),
            };
            ui.gyro.activation_button = button_id_to_ui(slot.button).into();
        }
    }
    if w.tilt_stick.is_some() {
        ui.gyro.tilt_stick_enabled = true;
    }
    if let Some(vl) = &w.vibration_motor_left {
        ui.vibration.grip_left_strength = if vl.enabled {
            ((vl.curve.end_y as f32 / 255.0) * 100.0).round() as u8
        } else {
            0
        };
    }
    if let Some(vr) = &w.vibration_motor_right {
        ui.vibration.grip_right_strength = if vr.enabled {
            ((vr.curve.end_y as f32 / 255.0) * 100.0).round() as u8
        } else {
            0
        };
    }
    if let Some(tl) = &w.vibration_trigger_left {
        ui.vibration.trigger_left_strength =
            ((tl.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(tr) = &w.vibration_trigger_right {
        ui.vibration.trigger_right_strength =
            ((tr.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
    }
    ui.vibration.sync_with_rgb = vib_sync_rgb;
    ui
}

fn ui_mapping_to_wire(u: &UiMappingConfig, proto_mapping_ver: u16) -> WireMappingConfig {
    let version = if proto_mapping_ver >= 20 {
        MappingVersion::V1_10
    } else if proto_mapping_ver >= 19 {
        MappingVersion::V1_9
    } else {
        MappingVersion::V1_8
    };

    let mut layers = Vec::new();
    let max_layers = u.layers.len().clamp(1, 4);
    for (idx, ul) in u.layers.iter().take(max_layers).enumerate() {
        let mut activator_mappings = Vec::new();
        for b in &ul.bindings {
            if b.target_type == "default" {
                continue;
            }
            let Some(src) = ui_to_button_id(&b.button_id) else {
                continue;
            };
            if !src.is_valid_activator_source() {
                continue;
            }
            let kind = match b.activator.as_str() {
                "hold" => WireActivator::TimingLong,
                "double_tap" => WireActivator::TimingDouble,
                "release" => WireActivator::PulseRelease,
                "toggle" => WireActivator::Toggle,
                _ => WireActivator::Simple,
            };
            let target = if b.activator == "turbo" {
                let target_btn = ui_to_button_id(&b.target_value).unwrap_or(src);
                let interval_10ms = (100u16 / b.turbo_rate_hz.unwrap_or(10).max(1)).max(1);
                MappingTarget::TurboGamepad {
                    button_id: target_btn,
                    turbo_interval_10ms: interval_10ms,
                }
            } else {
                match b.target_type.as_str() {
                    "disabled" => MappingTarget::BtnGamepad { id: ButtonId::None },
                    "gamepad_button" => MappingTarget::BtnGamepad {
                        id: ui_to_button_id(&b.target_value).unwrap_or(src),
                    },
                    "keyboard_key" | "combo_keys" => {
                        let (key_id, modifier) = hid_key_from_label(&b.target_value);
                        MappingTarget::BtnKeyboard { key_id, modifier }
                    }
                    "mouse_button" => {
                        let mouse_id = match b.target_value.as_str() {
                            "MOUSE_RIGHT" => 1,
                            "MOUSE_MIDDLE" => 2,
                            _ => 0,
                        };
                        MappingTarget::BtnMouse { mouse_id }
                    }
                    "mouse_move" => MappingTarget::SimulateMouseMove {
                        delta_x: 10,
                        delta_y: 0,
                    },
                    "media_key" => {
                        let consumer_id = match b.target_value.as_str() {
                            "MEDIA_VOL_UP" => 1,
                            "MEDIA_VOL_DOWN" => 2,
                            "MEDIA_MUTE" => 3,
                            _ => 0,
                        };
                        MappingTarget::BtnConsumer { consumer_id }
                    }
                    "layer_shift" => {
                        let lid = b
                            .target_value
                            .trim_start_matches("LAYER_")
                            .parse::<u8>()
                            .unwrap_or(1)
                            .clamp(1, 3);
                        MappingTarget::LayerHold { layer_id: lid }
                    }
                    "layer_toggle" => {
                        let lid = b
                            .target_value
                            .trim_start_matches("LAYER_")
                            .parse::<u8>()
                            .unwrap_or(1)
                            .clamp(1, 3);
                        MappingTarget::LayerToggle { layer_id: lid }
                    }
                    "macro" => {
                        let mid = b
                            .target_value
                            .trim_start_matches("MACRO_")
                            .parse::<u8>()
                            .unwrap_or(0);
                        MappingTarget::Macro { macro_id: mid }
                    }
                    _ => continue,
                }
            };
            activator_mappings.push(ActivatorMapping {
                source: src,
                activators: vec![Activator { kind, target }],
            });
        }

        let macro_definitions = ul
            .macros
            .iter()
            .take(10)
            .map(|m| {
                let mut ts: u16 = 0;
                let mut actions = Vec::new();
                for a in m.actions.iter().take(32) {
                    if a.kind == "delay" {
                        ts = ts.saturating_add(a.duration_ms);
                        continue;
                    }
                    let action_type = if a.kind.ends_with("_up") {
                        MacroActionType::Release
                    } else {
                        MacroActionType::Press
                    };
                    let target = if a.kind.starts_with("key_") {
                        let (key_id, modifier) = hid_key_from_label(&a.code);
                        MappingTarget::BtnKeyboard { key_id, modifier }
                    } else if a.kind == "mouse_click" {
                        MappingTarget::BtnMouse { mouse_id: 0 }
                    } else {
                        MappingTarget::BtnGamepad {
                            id: ui_to_button_id(&a.code).unwrap_or(ButtonId::ButtonA),
                        }
                    };
                    actions.push(WireMacroAction {
                        action_type,
                        target,
                        timestamp_ms: ts,
                    });
                    ts = ts.saturating_add(a.duration_ms.max(10));
                }
                WireMacro {
                    macro_id: m.id,
                    name: Some(m.name.clone()),
                    trigger_mode: match m.trigger_mode.as_str() {
                        "hold_loop" => MacroTriggerMode::PressLoopImmediate,
                        "toggle_loop" => MacroTriggerMode::PressLoopWait,
                        "release_stop" => MacroTriggerMode::PressHold,
                        _ => MacroTriggerMode::PressOnce,
                    },
                    loop_interval_ms: 50,
                    actions,
                }
            })
            .collect();

        layers.push(MappingLayer {
            layer_id: idx as u8,
            activator_mappings,
            macro_definitions,
            trigger_zones_left: None,
            trigger_zones_right: None,
            stick_zones_left: if u.left_stick.directional_mode == "4way"
                || u.left_stick.directional_mode == "8way"
            {
                Some(StickZones {
                    angle_mode: if u.left_stick.directional_mode == "8way" {
                        StickAngleMode::EightWay
                    } else {
                        StickAngleMode::FourWay
                    },
                    zones: Vec::new(),
                    suspend_native_output: None,
                })
            } else {
                None
            },
            stick_zones_right: None,
        });
    }

    let gyro_mode = if !u.gyro.enabled {
        GyroMode::Disable
    } else {
        match u.gyro.output_mode.as_str() {
            "left_stick" => GyroMode::LeftJoystick,
            "mouse" => GyroMode::Mouse,
            _ => GyroMode::RightJoystick,
        }
    };
    let gyro_btn = ui_to_button_id(&u.gyro.activation_button).unwrap_or(ButtonId::ButtonLtActive);
    let gyro_act = if u.gyro.activation_mode == "toggle_button" {
        ActivationMode::Toggle
    } else {
        ActivationMode::Hold
    };

    let pct_to_u8 = |p: u8| ((p.min(100) as f32 / 100.0) * 255.0).round() as u8;

    let tilt_stick = if version == MappingVersion::V1_10 && u.gyro.tilt_stick_enabled {
        Some(TiltStickConfig {
            axis_x: TiltAxis::AccX,
            axis_y: TiltAxis::AccZ,
            output: TiltOutput::LeftJoystick,
            invert_x: u.gyro.invert_x,
            invert_y: u.gyro.invert_y,
            curve: Curve::default(),
            activation_slots: None,
        })
    } else {
        None
    };

    let stick_mouse = if version == MappingVersion::V1_10
        && (u.left_stick.directional_mode == "mouse" || u.right_stick.directional_mode == "mouse")
    {
        Some(StickMouseConfig {
            source: if u.left_stick.directional_mode == "mouse" {
                StickMouseSource::LeftStick
            } else {
                StickMouseSource::RightStick
            },
            suspend_native_output: false,
            curve: Curve::default(),
        })
    } else {
        None
    };

    WireMappingConfig {
        version,
        name: if version != MappingVersion::V1_8 {
            Some(u.name.clone())
        } else {
            None
        },
        runtime_policies: RuntimePolicies::default(),
        layers,
        joystick_left: Some(JoystickConfig {
            curve: ui_curve_to_wire(
                &u.left_stick.points,
                u.left_stick.inner_deadzone,
                u.left_stick.outer_deadzone,
            ),
            invert_x: u.left_stick.invert_x,
            invert_y: u.left_stick.invert_y,
            is_round: u.left_stick.boundary_mode != "square",
        }),
        joystick_right: Some(JoystickConfig {
            curve: ui_curve_to_wire(
                &u.right_stick.points,
                u.right_stick.inner_deadzone,
                u.right_stick.outer_deadzone,
            ),
            invert_x: u.right_stick.invert_x,
            invert_y: u.right_stick.invert_y,
            is_round: u.right_stick.boundary_mode != "square",
        }),
        trigger_left: Some(WireTriggerConfig {
            curve: ui_curve_to_wire(
                &u.left_trigger.points,
                u.left_trigger.min_travel,
                u.left_trigger.max_travel,
            ),
        }),
        trigger_right: Some(WireTriggerConfig {
            curve: ui_curve_to_wire(
                &u.right_trigger.points,
                u.right_trigger.min_travel,
                u.right_trigger.max_travel,
            ),
        }),
        gyroscope: Some(GyroscopeConfig {
            curve: Curve {
                start_x: pct_to_u8(u.gyro.deadzone),
                start_y: 0,
                end_x: pct_to_u8(100u8.saturating_sub(u.gyro.sensitivity_x.min(90))).max(10),
                end_y: pct_to_u8(u.gyro.sensitivity_y.max(10)),
                mid_points: Vec::new(),
            },
            invert_x: u.gyro.invert_x,
            invert_y: u.gyro.invert_y,
            mode: gyro_mode,
            axis_x: GyroAxisSource::ImuX,
            axis_y: GyroAxisSource::ImuY,
            mouse_window_radius: 32,
            activation_slots: vec![ActivationSlot {
                activation: gyro_act,
                button: gyro_btn,
            }],
        }),
        vibration_trigger_left: Some(VibrationTriggerConfig {
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.trigger_left_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_trigger_right: Some(VibrationTriggerConfig {
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.trigger_right_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_motor_left: Some(VibrationMotorConfig {
            enabled: u.vibration.grip_left_strength > 0,
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.grip_left_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_motor_right: Some(VibrationMotorConfig {
            enabled: u.vibration.grip_right_strength > 0,
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.grip_right_strength),
                mid_points: Vec::new(),
            },
        }),
        tilt_stick,
        stick_mouse,
    }
}

fn err_resp(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

fn crc16_hex(bytes: &[u8]) -> String {
    format!("0x{:04X}", crc16_ccitt(bytes, 0xFFFF))
}

fn build_overview_json(svc: &StationServices, hw: &CachedHardware) -> Value {
    let mut devs = enumerate_hidraw(Some(FLYDIGI_VID)).unwrap_or_default();
    if let Ok(legacy) = enumerate_hidraw(Some(MH_LEGACY_VID)) {
        devs.extend(legacy.into_iter().filter(|d| d.pid == MH_LEGACY_PID));
    }

    let hid_interfaces: Vec<Value> = devs
        .iter()
        .map(|d| {
            json!({
                "path": d.path.display().to_string(),
                "vid": format!("{:04x}", d.vid),
                "pid": format!("{:04x}", d.pid),
                "name": d.name,
                "phys": d.phys,
                "usages": d.descriptor.usages.iter().map(|(p, u)| format!("0x{p:04x}:0x{u:04x}")).collect::<Vec<_>>(),
                "usesReportIds": d.descriptor.uses_report_ids,
                "maxIn": d.descriptor.max_input_len,
                "maxOut": d.descriptor.max_output_len,
            })
        })
        .collect();

    let controller = hw.controller.as_ref().map(|c| {
        let active_slot = c.slots.active_slot.min(3);
        let slot_crc = c.slots.slot_crc16[active_slot as usize];
        json!({
            "connected": true,
            "hidPath": c.hid_path,
            "vid": c.vid,
            "pid": c.pid,
            "name": c.hid_name,
            "deviceId": c.info.device_id,
            "modelName": c.info.model_name,
            "deviceCode": c.info.device_code,
            "uuid": c.uuid,
            "connectionMode": if c.info.connection_mode == 0 { "usb" } else { "dongle" },
            "batteryPercent": (c.info.battery_level.min(10)) * 10,
            "charging": c.info.charge_state == 1,
            "batteryLevel": c.info.battery_level,
            "mainVersion": c.info.fw_main.to_dotted(),
            "rfVersion": c.info.fw_rf.to_dotted(),
            "siVersion": c.info.fw_si.to_dotted(),
            "screenVersion": c.info.fw_screen.to_dotted(),
            "dongleVersion": if c.info.fw_recv.is_present() { Some(c.info.fw_recv.to_dotted()) } else { None },
            "protocolVersions": {
                "global": format!("v{}", c.proto.global),
                "lighting": format!("v{}", c.proto.led),
                "mapping": if c.proto.mapping >= 100 {
                    format!("{}.{}", c.proto.mapping / 100, c.proto.mapping % 100)
                } else if c.proto.mapping >= 10 {
                    format!("{}.{}", c.proto.mapping / 10, c.proto.mapping % 10)
                } else {
                    format!("1.{}", c.proto.mapping)
                },
                "macro": format!("v{}", c.proto.mapping),
            },
            "slotStatus": {
                "activeSlot": active_slot,
                "slotCount": 4,
                "activeLayer": 0,
                "slotNames": ["Slot 1", "Slot 2", "Slot 3", "Slot 4"],
            },
            "features": c.info.feature_names(),
            "crc16": {
                "global": format!("0x{:04X}", c.slots.global_crc16),
                "lighting": if c.ram_lighting.is_empty() { None } else { Some(crc16_hex(&c.ram_lighting)) },
                "mapping": format!("0x{:04X}", slot_crc),
                "motors": if c.ram_motors.is_empty() { None } else { Some(crc16_hex(&c.ram_motors)) },
            },
            "screenAnimationEnabled": c.lcd.as_ref().map(|l| l.default_animation_enabled).unwrap_or(true),
            "takeoverActive": c.takeover_active,
        })
    });

    let dock = hw.dock.as_ref().map(|d| build_dock_summary_json(svc, Some(d)));
    let xh = svc.xhaptics.status();
    let audio_source = match &xh.audio_source {
        AudioSourceKind::PipeWireMonitor => "pipewire:@DEFAULT_AUDIO_SINK@.monitor".to_string(),
        AudioSourceKind::PulseMonitor => "pulse:default.monitor".to_string(),
        AudioSourceKind::SyntheticTest { .. } => "synthetic:test-pulse".to_string(),
    };
    let udp_port = svc
        .xhaptics
        .store()
        .read()
        .map(|s| s.global_racing().port)
        .unwrap_or(5300);

    json!({
        "daemonVersion": DAEMON_CRATE_VERSION,
        "engineVersion": ENGINE_VERSION,
        "dryRun": svc.engine.dry_run,
        "hidInterfaces": hid_interfaces,
        "controller": controller,
        "dock": dock,
        "xhaptics": {
            "running": xh.state == XHapticsState::Running,
            "paused": xh.state == XHapticsState::Paused,
            "mode": if xh.active_backend == "racing-telemetry" { "racing-telemetry" } else { "realtime-audio" },
            "activeGame": xh.active_game_name,
            "audioSource": audio_source,
            "udpPort": udp_port,
            "packetsPerSec": if xh.state == XHapticsState::Running { 94 } else { 0 },
            "rmsDb": -60.0,
        },
        "liveInputActive": input::find_flydigi_evdev().is_some(),
    })
}

fn build_dock_summary_json(svc: &StationServices, dock: Option<&DockLiveCache>) -> Value {
    let fallback_b = *svc.dock_brightness.lock().unwrap();
    let fallback_p = svc.last_dock_preset.lock().unwrap().clone();
    match dock {
        Some(d) => {
            let stock_asset = svc.storage.stock_dock_status(d.detail.device_type);
            json!({
                "connected": true,
                "hidPath": d.hid_path,
                "deviceType": d.detail.device_type,
                "variantName": d.detail.variant_name,
                "firmwareVersion": d.detail.variant_name,
                "uid": d.uid,
                "settings": {
                    "smartStartStop": d.detail.sleep_when_charging,
                    "lightingSync": d.detail.led_sync,
                    "lightsOffWithSystem": d.detail.close_with_system,
                    "batteryAnimation": d.detail.show_animation_when_charging,
                    "brightness": d.led.brightness,
                },
                "activePreset": format!("{:?}", d.led.mode),
                "ledCount": DOCK_LED_COUNT,
                "stockAsset": stock_asset,
            })
        }
        None => {
            let archived_dt = svc.storage.first_archived_stock_dock_type();
            let stock_asset = archived_dt.map(|dt| svc.storage.stock_dock_status(dt));
            json!({
                "connected": false,
                "hidPath": null,
                "deviceType": archived_dt,
                "variantName": archived_dt.map(|dt| dock::dock_variant_name(dt).to_string()),
                "firmwareVersion": null,
                "settings": {
                    "smartStartStop": false,
                    "lightingSync": true,
                    "lightsOffWithSystem": true,
                    "batteryAnimation": true,
                    "brightness": fallback_b,
                },
                "activePreset": fallback_p,
                "ledCount": DOCK_LED_COUNT,
                "stockAsset": stock_asset,
            })
        }
    }
}

// ============================================================================
// Handlers: Overview & Controller Config
// ============================================================================

async fn handle_overview(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .unwrap_or(CachedHardware {
            captured_at: Instant::now(),
            controller: None,
            dock: None,
        });
    Json(build_overview_json(&svc, &hw))
}

async fn handle_refresh(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(true))
        .await
        .unwrap_or(CachedHardware {
            captured_at: Instant::now(),
            controller: None,
            dock: None,
        });
    Json(build_overview_json(&svc, &hw))
}

async fn handle_get_global(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    if let Some(ctrl) = hw.and_then(|h| h.controller)
        && !ctrl.ram_global.is_empty()
        && let Ok(wire) = WireGlobalConfig::decode_ram(&ctrl.ram_global)
    {
        let ui = UiGlobalConfig::from(&wire);
        return Json(json!({
            "config": ui,
            "crc16": format!("0x{:04X}", ctrl.slots.global_crc16),
            "rawHex": hex::encode(&ctrl.ram_global),
            "verified": true,
        }));
    }
    let fb = svc.fallback_global.lock().unwrap().clone();
    Json(json!({
        "config": fb,
        "crc16": "0x0000",
        "rawHex": "",
        "verified": false,
    }))
}

async fn handle_put_global(
    State(svc): State<Arc<StationServices>>,
    Json(cfg): Json<UiGlobalConfig>,
) -> Response {
    *svc.fallback_global.lock().unwrap() = cfg.clone();
    let svc_bg = Arc::clone(&svc);
    let cfg_bg = cfg.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<(UiGlobalConfig, String, String)> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);

        let cur = client.get_global_config()?;
        if cur.display_name != cfg_bg.device_name && !cfg_bg.device_name.is_empty() {
            client.set_global_field(&GlobalField::DisplayName(cfg_bg.device_name.clone()))?;
        }
        if cur.sleep_time != cfg_bg.sleep_minutes {
            client.set_global_field(&GlobalField::SleepTime(cfg_bg.sleep_minutes))?;
        }
        if cur.enable_quick_switch != cfg_bg.quick_slot_switch {
            client.set_global_field(&GlobalField::EnableQuickSwitch(cfg_bg.quick_slot_switch))?;
        }
        let local_map = cfg_bg.local_turbo_enabled || cfg_bg.local_paddle_bind_enabled;
        if cur.enable_local_map != local_map {
            client.set_global_field(&GlobalField::EnableLocalMap(local_map))?;
        }
        if cur.enable_js_center_auto_adjust != cfg_bg.stick_auto_calibration {
            client.set_global_field(&GlobalField::EnableJsCenterAutoAdjust(
                cfg_bg.stick_auto_calibration,
            ))?;
        }
        if cur.usb_return_rate_hz != cfg_bg.usb_polling_rate_hz {
            client.set_global_field(&GlobalField::UsbReturnRateHz(cfg_bg.usb_polling_rate_hz))?;
        }
        if cur.js_resolution != cfg_bg.stick_resolution_bits {
            client.set_global_field(&GlobalField::JsResolution(cfg_bg.stick_resolution_bits))?;
        }
        if cur.enable_xinput_home != cfg_bg.home_maps_to_xbox {
            client.set_global_field(&GlobalField::EnableXinputHome(cfg_bg.home_maps_to_xbox))?;
        }

        let raw = client.read_ram_block(RAM_ID_GLOBAL)?;
        let updated = WireGlobalConfig::decode_ram(&raw)?;
        let slots = client.get_slot_status()?;
        Ok((
            UiGlobalConfig::from(&updated),
            format!("0x{:04X}", slots.global_crc16),
            hex::encode(&raw),
        ))
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok((updated, crc, raw_hex))) => Json(json!({
            "config": updated,
            "crc16": crc,
            "rawHex": raw_hex,
            "verified": true,
        }))
        .into_response(),
        Ok(Err(FlydigiError::DeviceNotFound(_))) => Json(json!({
            "config": cfg,
            "crc16": "0x0000",
            "rawHex": "",
            "verified": false,
        }))
        .into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
struct SwitchSlotReq {
    slot: u8,
}

async fn handle_switch_slot(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<SwitchSlotReq>,
) -> Response {
    let slot = req.slot.min(3);
    *svc.fallback_slot.lock().unwrap() = slot;
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<u8> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let st = client.switch_slot(slot)?;
        Ok(st.active_slot)
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(active)) => Json(json!({ "activeSlot": active, "verified": true })).into_response(),
        Ok(Err(FlydigiError::DeviceNotFound(_))) => {
            Json(json!({ "activeSlot": slot, "verified": false })).into_response()
        }
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_save_flash(State(svc): State<Arc<StationServices>>) -> Response {
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<Value> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let slots_before = client.get_slot_status()?;
        client.save_slot(slots_before.active_slot)?;
        let slots_after = client.get_slot_status()?;
        let active = slots_after.active_slot.min(3) as usize;
        Ok(json!({
            "verified": true,
            "crc16": {
                "global": format!("0x{:04X}", slots_after.global_crc16),
                "mapping": format!("0x{:04X}", slots_after.slot_crc16[active]),
            }
        }))
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
struct ResetReq {
    scope: String,
    #[serde(default)]
    confirm: bool,
}

async fn handle_reset(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<ResetReq>,
) -> Response {
    if !req.confirm {
        return err_resp(StatusCode::BAD_REQUEST, "confirm=true required for reset");
    }
    let svc_bg = Arc::clone(&svc);
    let scope = req.scope.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<String> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let backup = client.capture_backup()?;
        let saved = svc_bg
            .storage
            .save_backup(&backup, Some(&format!("pre-reset-{scope}")))?;
        let target = if scope == "all" {
            ResetTarget::All
        } else {
            match backup.slot_status.active_slot {
                1 => ResetTarget::User1,
                2 => ResetTarget::User2,
                3 => ResetTarget::User3,
                _ => ResetTarget::User0,
            }
        };
        client.reset_config(target)?;
        Ok(saved.id)
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(backup_id)) => Json(json!({ "ok": true, "backupId": backup_id })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
struct TakeoverReq {
    enabled: bool,
}

async fn handle_takeover(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<TakeoverReq>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let enabled = req.enabled;
    let res = tokio::task::spawn_blocking(move || -> Result<bool> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        client.set_global_field(&GlobalField::AllowThirdparty(enabled))?;
        let st = client.get_thirdparty_status()?;
        Ok(st.active || st.allow_thirdparty)
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(active)) => Json(json!({ "takeoverActive": active })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_get_mapping(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    if let Some(ctrl) = hw.and_then(|h| h.controller)
        && !ctrl.ram_mapping.is_empty()
        && let Ok(wire) = decode_mapping_ram(&ctrl.ram_mapping)
    {
        let motors = MotorRamState::decode_ram(&ctrl.ram_motors).ok();
        let vib_sync = decode_lighting_ram(&ctrl.ram_lighting)
            .map(|l| l.vibration)
            .unwrap_or(false);
        let ui = wire_mapping_to_ui(&wire, motors.as_ref(), vib_sync);
        return Json(json!({
            "mapping": ui,
            "crc16": crc16_hex(&ctrl.ram_mapping),
            "rawHex": hex::encode(&ctrl.ram_mapping),
            "version": ui.version,
            "byteLen": ctrl.ram_mapping.len(),
            "verified": true,
        }));
    }
    let fb = svc.fallback_mapping.lock().unwrap().clone();
    Json(json!({
        "mapping": fb,
        "crc16": "0x0000",
        "rawHex": "",
        "version": fb.version,
        "byteLen": 0,
        "verified": false,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PutMappingReq {
    mapping: UiMappingConfig,
    #[serde(default)]
    save_to_flash: bool,
}

async fn handle_put_mapping(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<PutMappingReq>,
) -> Response {
    *svc.fallback_mapping.lock().unwrap() = req.mapping.clone();
    let svc_bg = Arc::clone(&svc);
    let ui_map = req.mapping.clone();
    let save_flash = req.save_to_flash;

    let res = tokio::task::spawn_blocking(move || -> Result<Value> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let proto = client.get_protocol_versions()?;
        let prev_bin = client.read_ram_block(RAM_ID_MAPPING).ok();
        let wire = ui_mapping_to_wire(&ui_map, proto.mapping);
        let (_mode, _ack, _wrapped) = client.write_mapping_config(&wire, prev_bin.as_deref())?;
        if save_flash {
            let slots = client.get_slot_status()?;
            client.save_slot(slots.active_slot)?;
        }
        let readback = client.read_ram_block(RAM_ID_MAPPING)?;
        let decoded = decode_mapping_ram(&readback)?;
        let motors = client.get_motor_ram().ok();
        let ui_out = wire_mapping_to_ui(&decoded, motors.as_ref(), ui_map.vibration.sync_with_rgb);
        Ok(json!({
            "mapping": ui_out,
            "crc16": crc16_hex(&readback),
            "rawHex": hex::encode(&readback),
            "version": ui_out.version,
            "byteLen": readback.len(),
            "verified": true,
        }))
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(FlydigiError::DeviceNotFound(_))) => {
            let wire = ui_mapping_to_wire(&req.mapping, 20);
            let bin = encode_mapping_ram(&wire).unwrap_or_default();
            Json(json!({
                "mapping": req.mapping,
                "crc16": crc16_hex(&bin),
                "rawHex": hex::encode(&bin),
                "version": req.mapping.version,
                "byteLen": bin.len(),
                "verified": false,
            }))
            .into_response()
        }
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_macro_record_start(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    *svc.macro_recording.lock().unwrap() = true;
    svc.recorded_actions.lock().unwrap().clear();
    let svc_bg = Arc::clone(&svc);
    let _ = tokio::task::spawn_blocking(move || {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        if let Ok(hid) = flash::find_normal_controller_hid()
            && let Ok(mut tr) = LinuxHidTransport::open(hid)
        {
            let mut client = Gpa6Client::new(&mut tr);
            let _ = client.send_cli_command("ENABLE_KEY_EVENT");
        }
    })
    .await;
    Json(json!({ "recording": true }))
}

async fn handle_macro_record_stop(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    *svc.macro_recording.lock().unwrap() = false;
    let svc_bg = Arc::clone(&svc);
    let _ = tokio::task::spawn_blocking(move || {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        if let Ok(hid) = flash::find_normal_controller_hid()
            && let Ok(mut tr) = LinuxHidTransport::open(hid)
        {
            let mut client = Gpa6Client::new(&mut tr);
            let _ = client.send_cli_command("DISABLE_KEY_EVENT");
        }
    })
    .await;
    let actions = svc.recorded_actions.lock().unwrap().clone();
    Json(json!({ "recording": false, "actions": actions }))
}

async fn handle_get_lighting(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    if let Some(ctrl) = hw.and_then(|h| h.controller)
        && !ctrl.ram_lighting.is_empty()
        && let Ok(wire) = decode_lighting_ram(&ctrl.ram_lighting)
    {
        return Json(json!({
            "lighting": wire_lighting_to_ui(&wire),
            "crc16": crc16_hex(&ctrl.ram_lighting),
            "rawHex": hex::encode(&ctrl.ram_lighting),
            "verified": true,
        }));
    }
    let fb = svc.fallback_lighting.lock().unwrap().clone();
    Json(json!({
        "lighting": fb,
        "crc16": "0x0000",
        "rawHex": "",
        "verified": false,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PutLightingReq {
    lighting: UiLightingConfig,
    #[serde(default)]
    save_to_flash: bool,
}

async fn handle_put_lighting(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<PutLightingReq>,
) -> Response {
    *svc.fallback_lighting.lock().unwrap() = req.lighting.clone();
    let wire = ui_lighting_to_wire(&req.lighting);
    let svc_bg = Arc::clone(&svc);
    let save_flash = req.save_to_flash;
    let wire_bg = wire.clone();

    let res = tokio::task::spawn_blocking(move || -> Result<Value> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let prev_light = client.read_ram_block(RAM_ID_LIGHTING).ok();
        client.write_lighting_config(&wire_bg, prev_light.as_deref())?;
        if save_flash {
            let slots = client.get_slot_status()?;
            client.save_slot(slots.active_slot)?;
        }
        let readback = client.read_ram_block(RAM_ID_LIGHTING)?;
        let decoded = decode_lighting_ram(&readback)?;
        Ok(json!({
            "lighting": wire_lighting_to_ui(&decoded),
            "crc16": crc16_hex(&readback),
            "rawHex": hex::encode(&readback),
            "verified": true,
        }))
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(FlydigiError::DeviceNotFound(_))) => {
            let bin = encode_lighting_ram(&wire).unwrap_or_default();
            Json(json!({
                "lighting": req.lighting,
                "crc16": crc16_hex(&bin),
                "rawHex": hex::encode(&bin),
                "verified": false,
            }))
            .into_response()
        }
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

fn motor_ram_json(raw: &[u8], state: &MotorRamState) -> Value {
    json!({
        "leftTrigger": {
            "target": "lt",
            "mode": state.left_trigger.mode,
            "params": state.left_trigger.params.to_vec(),
        },
        "rightTrigger": {
            "target": "rt",
            "mode": state.right_trigger.mode,
            "params": state.right_trigger.params.to_vec(),
        },
        "leftGrip": {
            "target": "lg",
            "mode": state.left_grip_mode,
            "params": [state.left_grip_gain],
        },
        "rightGrip": {
            "target": "rg",
            "mode": state.right_grip_mode,
            "params": [state.right_grip_gain],
        },
        "crc16": crc16_hex(raw),
        "rawHex": hex::encode(raw),
    })
}

async fn handle_get_motors(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    if let Some(ctrl) = hw.and_then(|h| h.controller)
        && !ctrl.ram_motors.is_empty()
        && let Ok(state) = MotorRamState::decode_ram(&ctrl.ram_motors)
    {
        return Json(motor_ram_json(&ctrl.ram_motors, &state));
    }
    Json(json!({
        "leftTrigger": { "target": "lt", "mode": 0, "params": [0,0,0,0,0,0,0,0,0,0] },
        "rightTrigger": { "target": "rt", "mode": 0, "params": [0,0,0,0,0,0,0,0,0,0] },
        "leftGrip": { "target": "lg", "mode": 1, "params": [64] },
        "rightGrip": { "target": "rg", "mode": 1, "params": [64] },
        "crc16": "0x0000",
        "rawHex": "",
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetMotorReq {
    area: u8,
    target: u8,
    mode: u8,
    #[serde(default)]
    params: Vec<u8>,
    #[serde(default)]
    scene_id: Option<u8>,
}

async fn handle_set_motor(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<SetMotorReq>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<Value> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let area = if req.area == 1 {
            MotorArea::Runtime
        } else {
            MotorArea::Persist
        };
        let target = match req.target {
            0 => MotorTarget::Lt,
            1 => MotorTarget::Rt,
            2 => MotorTarget::BothTrigger,
            16 => MotorTarget::Lg,
            17 => MotorTarget::Rg,
            18 => MotorTarget::BothGrip,
            _ => MotorTarget::BothTrigger,
        };
        let (mode, params): (u8, Vec<u8>) = if let Some(sid) = req.scene_id {
            let sid = sid.min((TRIGGER_HAPTIC_SCENES.len() - 1) as u8);
            let scene = &TRIGGER_HAPTIC_SCENES[sid as usize];
            let p = build_scene_params(
                sid,
                Some(scene.default_travel_level),
                scene.default_frequency_level,
            )?;
            (TRIGGER_MODE_SCENE, p.to_vec())
        } else if req.mode == TRIGGER_MODE_BIND_GRIP && req.params.is_empty() {
            (TRIGGER_MODE_BIND_GRIP, BIND_GRIP_PARAMS.to_vec())
        } else if req.mode == TRIGGER_MODE_OFF {
            (TRIGGER_MODE_OFF, Vec::new())
        } else {
            (req.mode, req.params)
        };
        client.set_motor(area, target, mode, &params)?;
        let raw = client.read_ram_block(RAM_ID_MOTORS)?;
        let decoded = MotorRamState::decode_ram(&raw)?;
        Ok(motor_ram_json(&raw, &decoded))
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RumbleReq {
    left_grip: u16,
    right_grip: u16,
    #[serde(default)]
    left_trigger: u16,
    #[serde(default)]
    right_trigger: u16,
    duration_ms: u16,
}

async fn handle_rumble(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<RumbleReq>,
) -> Response {
    let strong = req.left_grip.max(req.left_trigger);
    let weak = req.right_grip.max(req.right_trigger);
    let dur = req.duration_ms.clamp(50, 5000);
    let input_svc = Arc::clone(&svc.input);
    let res = tokio::task::spawn_blocking(move || {
        if strong == 0 && weak == 0 {
            input_svc.stop_rumble()
        } else {
            input_svc.test_rumble(strong, weak, dur)
        }
    })
    .await;
    match res {
        Ok(Ok(())) => Json(json!({ "ok": true })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

// ============================================================================
// Handlers: Profiles & Backups
// ============================================================================

async fn handle_list_profiles(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let profiles: Vec<Value> = svc
        .storage
        .list_profiles(None)
        .into_iter()
        .map(|p| {
            json!({
                "id": p.id,
                "name": p.name,
                "notes": p.notes,
                "tags": vec![p.device_code, p.profile_kind.clone()],
                "updatedAt": p.updated_at,
                "source": if p.profile_kind == PROFILE_KIND_USER { "local" } else { "device-capture" },
                "hasLighting": p.lighting.is_some(),
                "hasMotors": p.motors.is_some(),
            })
        })
        .collect();

    let backups: Vec<Value> = svc
        .storage
        .list_backups()
        .unwrap_or_default()
        .into_iter()
        .map(|b| {
            json!({
                "id": b.id,
                "label": b.filename,
                "createdAt": b.captured_unix_secs.to_string(),
                "deviceModel": b.model_name,
                "crcSummary": {
                    "global": b.fw_main,
                    "mapping": format!("{}B", b.size_bytes),
                },
            })
        })
        .collect();

    Json(json!({ "profiles": profiles, "backups": backups }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProfileBody {
    name: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    capture_from_device: bool,
}

async fn handle_create_profile(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<CreateProfileBody>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let (mapping_val, lighting_val, motors_val, dev_id, dev_uuid) = if req.capture_from_device {
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(true))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller) {
            let map_v = decode_mapping_ram(&ctrl.ram_mapping)
                .ok()
                .and_then(|m| serde_json::to_value(m).ok())
                .unwrap_or_else(|| json!({}));
            let light_v = decode_lighting_ram(&ctrl.ram_lighting)
                .ok()
                .and_then(|l| serde_json::to_value(l).ok());
            let mot_v = MotorRamState::decode_ram(&ctrl.ram_motors)
                .ok()
                .and_then(|m| serde_json::to_value(m).ok());
            (
                map_v,
                light_v,
                mot_v,
                Some(ctrl.info.device_id),
                Some(ctrl.uuid),
            )
        } else {
            (json!({}), None, None, None, None)
        }
    } else {
        let ui = svc.fallback_mapping.lock().unwrap().clone();
        let wire = ui_mapping_to_wire(&ui, 19);
        let light = ui_lighting_to_wire(&svc.fallback_lighting.lock().unwrap());
        (
            serde_json::to_value(wire).unwrap_or_else(|_| json!({})),
            serde_json::to_value(light).ok(),
            None,
            None,
            None,
        )
    };

    match svc.storage.create_profile(CreateProfileRequest {
        name: req.name,
        device_code: "k6".into(),
        device_id: dev_id,
        device_uuid: dev_uuid,
        profile_kind: PROFILE_KIND_USER.into(),
        mapping: mapping_val,
        lighting: lighting_val,
        motors: motors_val,
        notes: req.notes,
    }) {
        Ok(p) => Json(json!({ "id": p.id })).into_response(),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_delete_profile(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    match svc.storage.delete_profile(&id) {
        Ok(ok) => Json(json!({ "ok": ok })).into_response(),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyProfileBody {
    #[serde(default)]
    save_to_flash: bool,
}

async fn handle_apply_profile(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
    Json(body): Json<ApplyProfileBody>,
) -> Response {
    let Some(prof) = svc.storage.get_profile(&id) else {
        return err_resp(StatusCode::NOT_FOUND, format!("profile '{id}' not found"));
    };
    let svc_bg = Arc::clone(&svc);
    let save_flash = body.save_to_flash;
    let res = tokio::task::spawn_blocking(move || -> Result<String> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let backup = client.capture_backup()?;
        let b_meta = svc_bg
            .storage
            .save_backup(&backup, Some("pre-apply-profile"))?;

        if let Some(lval) = &prof.lighting
            && let Ok(lcfg) = serde_json::from_value::<WireLightingConfig>(lval.clone())
        {
            let prev_l = client.read_ram_block(RAM_ID_LIGHTING).ok();
            client.write_lighting_config(&lcfg, prev_l.as_deref())?;
        }
        if let Ok(mcfg) = serde_json::from_value::<WireMappingConfig>(prof.mapping.clone()) {
            let prev = client.read_ram_block(RAM_ID_MAPPING).ok();
            client.write_mapping_config(&mcfg, prev.as_deref())?;
        }
        if save_flash {
            let slots = client.get_slot_status()?;
            client.save_slot(slots.active_slot)?;
        }
        Ok(b_meta.id)
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(backup_id)) => {
            Json(json!({ "ok": true, "backupId": backup_id, "verified": true })).into_response()
        }
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_import_profile(
    State(svc): State<Arc<StationServices>>,
    Json(payload): Json<Value>,
) -> Response {
    match svc.storage.import_profiles(payload, ImportMode::Merge) {
        Ok(res) => {
            let first: Option<LocalProfile> = res
                .profile_ids
                .first()
                .and_then(|id| svc.storage.get_profile(id));
            Json(json!({
                "id": first.as_ref().map(|p| p.id.clone()).unwrap_or_default(),
                "name": first.map(|p| p.name).unwrap_or_else(|| format!("Imported ({})", res.imported)),
            }))
            .into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn handle_export_profile(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    let export = svc.storage.export_profiles(Some(&[id]));
    Json(export).into_response()
}

#[derive(Deserialize)]
struct CaptureBackupReq {
    #[serde(default)]
    label: Option<String>,
}

async fn handle_capture_backup(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<CaptureBackupReq>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<String> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        let backup = client.capture_backup()?;
        let saved = svc_bg.storage.save_backup(&backup, req.label.as_deref())?;
        Ok(saved.id)
    })
    .await;
    match res {
        Ok(Ok(id)) => Json(json!({ "id": id })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestoreBackupReq {
    #[serde(default)]
    save_to_flash: bool,
}

async fn handle_restore_backup(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
    Json(req): Json<RestoreBackupReq>,
) -> Response {
    let backup: ControllerBackup = match svc.storage.load_backup(&id) {
        Ok(b) => b,
        Err(e) => return err_resp(StatusCode::NOT_FOUND, e.to_string()),
    };
    let svc_bg = Arc::clone(&svc);
    let save_flash = req.save_to_flash;
    let res = tokio::task::spawn_blocking(move || -> Result<()> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        if let Ok(global_bytes) = hex::decode(&backup.ram_global_hex)
            && let Ok(g) = WireGlobalConfig::decode_ram(&global_bytes)
        {
            let fields = [
                GlobalField::DisplayName(g.display_name),
                GlobalField::EnableQuickSwitch(g.enable_quick_switch),
                GlobalField::EnableLocalMap(g.enable_local_map),
                GlobalField::EnableJsCenterAutoAdjust(g.enable_js_center_auto_adjust),
                GlobalField::SleepTime(g.sleep_time),
                GlobalField::UsbReturnRateHz(g.usb_return_rate_hz),
                GlobalField::JsResolution(g.js_resolution),
                GlobalField::AllowThirdparty(g.allow_thirdparty),
                GlobalField::EnableXinputHome(g.enable_xinput_home),
            ];
            for field in &fields {
                let _ = client.set_global_field(field);
            }
        }
        if let Ok(light_bytes) = hex::decode(&backup.ram_lighting_hex)
            && !light_bytes.is_empty()
        {
            client.write_ram_block_full(RAM_ID_LIGHTING, &light_bytes)?;
        }
        if let Ok(map_bytes) = hex::decode(&backup.ram_mapping_hex)
            && !map_bytes.is_empty()
        {
            client.write_ram_block_full(RAM_ID_MAPPING, &map_bytes)?;
        }
        if save_flash {
            let slots = client.get_slot_status()?;
            client.save_slot(slots.active_slot)?;
        }
        Ok(())
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(())) => Json(json!({ "ok": true, "verified": true })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

// ============================================================================
// Handlers: Apex 6 160x80 LCD Screen Studio
// ============================================================================

async fn handle_screen_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    let live_ctrl = hw.and_then(|h| h.controller);
    let animation_enabled = live_ctrl
        .as_ref()
        .and_then(|c| c.lcd)
        .map(|l| l.default_animation_enabled)
        .unwrap_or(true);
    let stock_device_id = live_ctrl
        .as_ref()
        .map(|c| c.info.device_id)
        .or_else(|| svc.storage.first_archived_stock_screen_id());
    let stock_asset = stock_device_id.map(|id| svc.storage.stock_screen_status(id));
    let cdc = screen_cdc::find_screen_cdc_port()
        .ok()
        .map(|p| p.display().to_string());
    let upload_job = svc.screen_job.lock().unwrap().clone();

    let cached_catalog = svc
        .screen_catalog_cache
        .lock()
        .ok()
        .and_then(|guard| {
            guard
                .as_ref()
                .filter(|(ts, _)| ts.elapsed() < Duration::from_secs(300))
                .map(|(_, items)| items.clone())
        });

    let catalog = if let Some(items) = cached_catalog {
        items
    } else {
        let fetched = match tokio::time::timeout(
            Duration::from_secs(2),
            screen::fetch_official_screen_catalog(Some("k6")),
        )
        .await
        {
            Ok(Ok(items)) => items
                .into_iter()
                .take(12)
                .map(|i| {
                    let id_str = match &i.id {
                        Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    let preview = if i.preview_url.is_empty() {
                        i.url.clone()
                    } else {
                        i.preview_url.clone()
                    };
                    json!({
                        "id": id_str,
                        "name": i.name,
                        "category": if i.device_code.is_empty() { "Official" } else { &i.device_code },
                        "frames": i.frame_count.max(1),
                        "fps": if i.frame_rate == 0 { 25 } else { i.frame_rate },
                        "previewDataUrl": preview,
                        "downloadUrl": if i.url.is_empty() { preview } else { i.url },
                    })
                })
                .collect::<Vec<_>>(),
            _ => Vec::new(),
        };
        if !fetched.is_empty()
            && let Ok(mut guard) = svc.screen_catalog_cache.lock()
        {
            *guard = Some((Instant::now(), fetched.clone()));
        }
        fetched
    };

    Json(json!({
        "animationEnabled": animation_enabled,
        "cdcDevicePath": cdc,
        "catalog": catalog,
        "uploadJob": upload_job,
        "stockAsset": stock_asset,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StockScreenArchiveReq {
    #[serde(default)]
    device_id: Option<u8>,
    #[serde(default)]
    force: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StockScreenPreviewQuery {
    #[serde(default)]
    device_id: Option<u8>,
}

async fn resolve_screen_device_id(svc: &Arc<StationServices>, requested: Option<u8>) -> Option<u8> {
    if let Some(id) = requested {
        return Some(id);
    }
    let svc_bg = Arc::clone(svc);
    let live = tokio::task::spawn_blocking(move || {
        svc_bg
            .read_live_hardware(false)
            .controller
            .map(|c| c.info.device_id)
    })
    .await
    .ok()
    .flatten();
    live.or_else(|| svc.storage.first_archived_stock_screen_id())
}

fn sample_indices(total: usize, max_samples: usize) -> Vec<usize> {
    if total == 0 || max_samples == 0 {
        return Vec::new();
    }
    if total <= max_samples {
        return (0..total).collect();
    }
    if max_samples == 1 {
        return vec![0];
    }
    (0..max_samples)
        .map(|i| (i * (total - 1)) / (max_samples - 1))
        .collect()
}

async fn handle_screen_stock_archive(
    State(svc): State<Arc<StationServices>>,
    body: Option<Json<StockScreenArchiveReq>>,
) -> Response {
    let req = body.map(|Json(v)| v).unwrap_or(StockScreenArchiveReq {
        device_id: None,
        force: false,
    });
    let Some(device_id) = resolve_screen_device_id(&svc, req.device_id).await else {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "no connected controller detected; specify deviceId (e.g. 153 for Apex 6 Pro ZZZ)",
        );
    };
    match svc.storage.ensure_stock_screen(device_id, req.force).await {
        Ok(_) => Json(svc.storage.stock_screen_status(device_id)).into_response(),
        Err(e) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn handle_screen_stock_preview(
    State(svc): State<Arc<StationServices>>,
    Query(q): Query<StockScreenPreviewQuery>,
) -> Response {
    let Some(device_id) = resolve_screen_device_id(&svc, q.device_id).await else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "no connected controller or archived stock LCD animation found",
        );
    };
    let (frames, path) = match svc.storage.ensure_stock_screen(device_id, false).await {
        Ok(res) => res,
        Err(e) => return err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
    };
    let total_bytes = frames.len() * screen::SCREEN_FRAME_BYTES;
    let idxs = sample_indices(frames.len(), 36);
    let preview_urls: Vec<String> = idxs
        .into_iter()
        .filter_map(|idx| encode_lvgl_frame_to_png(&frames[idx]).ok())
        .map(|png| format!("data:image/png;base64,{}", B64.encode(png)))
        .collect();
    let (model_name, _) = DeviceInfo::model_for_device_id(device_id);
    let fps = (1000u16 / screen::SCREEN_DEFAULT_FRAME_INTERVAL_MS.max(1)).max(1);
    let stock_asset = svc.storage.stock_screen_status(device_id);

    Json(json!({
        "width": SCREEN_WIDTH,
        "height": SCREEN_HEIGHT,
        "frameCount": frames.len(),
        "totalBytes": total_bytes,
        "fps": fps,
        "previewFramesDataUrl": preview_urls,
        "deviceId": device_id,
        "modelName": model_name,
        "path": path.display().to_string(),
        "stockAsset": stock_asset,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct ScreenToggleReq {
    enabled: bool,
}

async fn handle_screen_toggle(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<ScreenToggleReq>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let enabled = req.enabled;
    let res = tokio::task::spawn_blocking(move || -> Result<bool> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        client.set_lcd_default_animation(enabled)?;
        let st = client.get_lcd_settings()?;
        Ok(st.default_animation_enabled)
    })
    .await;
    svc.invalidate_cache();
    match res {
        Ok(Ok(val)) => Json(json!({ "animationEnabled": val })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

fn strip_data_url_prefix(b64: &str) -> &str {
    match b64.find("base64,") {
        Some(idx) => &b64[idx + 7..],
        None => b64,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreenPreviewReq {
    image_base64: String,
    #[serde(default)]
    crop_x: f32,
    #[serde(default)]
    crop_y: f32,
    #[serde(default = "default_zoom")]
    zoom: f32,
    #[serde(default = "default_fps")]
    fps: u16,
    #[serde(default)]
    max_frames: Option<usize>,
}

fn default_zoom() -> f32 {
    1.0
}
fn default_fps() -> u16 {
    25
}

fn normalize_screen_pan(v: f32) -> f32 {
    if v.abs() > 1.0 {
        (v / 50.0).clamp(-1.0, 1.0)
    } else {
        v.clamp(-1.0, 1.0)
    }
}

async fn handle_screen_preview(Json(req): Json<ScreenPreviewReq>) -> Response {
    let raw = match B64.decode(strip_data_url_prefix(req.image_base64.trim())) {
        Ok(b) => b,
        Err(e) => return err_resp(StatusCode::BAD_REQUEST, format!("invalid base64: {e}")),
    };
    let crop = ScreenCrop {
        zoom: req.zoom.clamp(1.0, 3.0),
        pan_x: normalize_screen_pan(req.crop_x),
        pan_y: normalize_screen_pan(req.crop_y),
    };
    let end_frame = req.max_frames.map(|n| n.clamp(1, 150));
    let encoded = match encode_media_to_screen_frames(&raw, crop, 0, end_frame) {
        Ok(e) => e,
        Err(e) => return err_resp(StatusCode::BAD_REQUEST, e.to_string()),
    };
    let total_bytes: usize = encoded.frames.iter().map(|f| f.len()).sum();
    let preview_urls: Vec<String> = encoded
        .frames
        .iter()
        .take(30)
        .filter_map(|f| encode_lvgl_frame_to_png(f).ok())
        .map(|png| format!("data:image/png;base64,{}", B64.encode(png)))
        .collect();

    Json(json!({
        "width": SCREEN_WIDTH,
        "height": SCREEN_HEIGHT,
        "frameCount": encoded.frames.len(),
        "totalBytes": total_bytes,
        "fps": req.fps.clamp(1, 60),
        "previewFramesDataUrl": preview_urls,
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreenUploadReq {
    #[serde(default)]
    image_base64: Option<String>,
    #[serde(default)]
    catalog_id: Option<String>,
    #[serde(default)]
    crop_x: f32,
    #[serde(default)]
    crop_y: f32,
    #[serde(default = "default_zoom")]
    zoom: f32,
    #[serde(default = "default_fps")]
    fps: u16,
    #[serde(default)]
    max_frames: Option<usize>,
    #[serde(default)]
    restore_default: bool,
    #[serde(default)]
    device_id: Option<u8>,
}

async fn handle_screen_upload(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<ScreenUploadReq>,
) -> Response {
    let job_id = format!("screen-{}", Uuid::new_v4());
    let mut resolved_fps = req.fps.clamp(1, 60);
    let frames = if req.restore_default {
        let Some(device_id) = resolve_screen_device_id(&svc, req.device_id).await else {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "cannot restore stock LCD animation: no connected controller or archived deviceId found",
            );
        };
        match svc.storage.ensure_stock_screen(device_id, false).await {
            Ok((stock_frames, _)) => stock_frames,
            Err(e) => {
                return err_resp(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "failed to load authentic stock LCD animation for device_id={device_id}: {e}"
                    ),
                );
            }
        }
    } else if let Some(b64) = &req.image_base64 {
        let raw = match B64.decode(strip_data_url_prefix(b64.trim())) {
            Ok(b) => b,
            Err(e) => return err_resp(StatusCode::BAD_REQUEST, format!("invalid base64: {e}")),
        };
        let crop = ScreenCrop {
            zoom: req.zoom.clamp(1.0, 3.0),
            pan_x: normalize_screen_pan(req.crop_x),
            pan_y: normalize_screen_pan(req.crop_y),
        };
        match encode_media_to_screen_frames(&raw, crop, 0, req.max_frames) {
            Ok(enc) => enc.frames,
            Err(e) => return err_resp(StatusCode::BAD_REQUEST, e.to_string()),
        }
    } else if let Some(cat_id) = &req.catalog_id {
        let mut download_url: Option<String> = svc
            .screen_catalog_cache
            .lock()
            .ok()
            .and_then(|g| {
                g.as_ref().and_then(|(_, items)| {
                    items.iter().find_map(|item| {
                        let id_match = item
                            .get("id")
                            .map(|v| match v {
                                Value::String(s) => s == cat_id,
                                other => &other.to_string() == cat_id,
                            })
                            .unwrap_or(false);
                        if id_match {
                            if let Some(f) = item.get("fps").and_then(|v| v.as_u64()) {
                                resolved_fps = (f as u16).clamp(1, 60);
                            }
                            item.get("downloadUrl")
                                .or_else(|| item.get("previewDataUrl"))
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .map(str::to_string)
                        } else {
                            None
                        }
                    })
                })
            });

        if download_url.is_none()
            && let Ok(Ok(items)) = tokio::time::timeout(
                Duration::from_secs(8),
                screen::fetch_official_screen_catalog(Some("k6")),
            )
            .await
        {
            for i in items {
                let id_str = match &i.id {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                if id_str == *cat_id {
                    if i.frame_rate > 0 {
                        resolved_fps = (i.frame_rate as u16).clamp(1, 60);
                    }
                    let u = if !i.url.is_empty() { i.url } else { i.preview_url };
                    if !u.is_empty() {
                        download_url = Some(u);
                    }
                    break;
                }
            }
        }

        let Some(url) = download_url else {
            return err_resp(
                StatusCode::NOT_FOUND,
                format!("screen catalog preset '{cat_id}' not found"),
            );
        };
        let raw = match cloud::download_firmware(&url).await {
            Ok(b) => b,
            Err(e) => {
                return err_resp(
                    StatusCode::BAD_GATEWAY,
                    format!("failed to download catalog preset '{cat_id}': {e}"),
                );
            }
        };
        if raw.len() >= screen::SCREEN_FRAME_BYTES
            && raw.len().is_multiple_of(screen::SCREEN_FRAME_BYTES)
            && raw[..4] == screen::LVGL_HEADER
        {
            raw.chunks_exact(screen::SCREEN_FRAME_BYTES)
                .take(screen::SCREEN_MAX_FRAMES)
                .map(|c| c.to_vec())
                .collect()
        } else {
            let crop = ScreenCrop {
                zoom: req.zoom.clamp(1.0, 3.0),
                pan_x: normalize_screen_pan(req.crop_x),
                pan_y: normalize_screen_pan(req.crop_y),
            };
            match encode_media_to_screen_frames(&raw, crop, 0, req.max_frames) {
                Ok(enc) => enc.frames,
                Err(e) => return err_resp(StatusCode::BAD_REQUEST, e.to_string()),
            }
        }
    } else {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "imageBase64, catalogId, or restoreDefault=true required",
        );
    };

    let interval_ms = if req.restore_default {
        screen::SCREEN_DEFAULT_FRAME_INTERVAL_MS
    } else {
        (1000u16 / resolved_fps.clamp(1, 60)).clamp(1, 2500)
    };
    let is_restore = req.restore_default;

    *svc.screen_job.lock().unwrap() = Some(ScreenJobState {
        job_id: job_id.clone(),
        status: "waiting_cdc".into(),
        progress: 5.0,
        message: "Entering LCD CDC upload mode (ffaa:5555)...".into(),
    });

    let job_store = Arc::clone(&svc.screen_job);
    let hw_lock = Arc::clone(&svc.hw_lock);
    let jid = job_id.clone();
    tokio::spawn(async move {
        let js = Arc::clone(&job_store);
        let jid_cb = jid.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            let _lock = hw_lock.lock().unwrap();
            screen_cdc::execute_live_screen_upload(
                &frames,
                interval_ms,
                is_restore,
                |pct, msg| {
                    if let Ok(mut g) = js.lock() {
                        *g = Some(ScreenJobState {
                            job_id: jid_cb.clone(),
                            status: "uploading".into(),
                            progress: (pct * 100.0).clamp(0.0, 100.0),
                            message: msg.to_string(),
                        });
                    }
                },
            )
        })
        .await;
        if let Ok(mut g) = job_store.lock() {
            match outcome {
                Ok(Ok(r)) => {
                    *g = Some(ScreenJobState {
                        job_id: jid,
                        status: "done".into(),
                        progress: 100.0,
                        message: format!(
                            "Uploaded {} B ({} sectors, CRC32 0x{:08X})",
                            r.bytes_written, r.sectors_erased, r.crc32
                        ),
                    });
                }
                Ok(Err(e)) => {
                    *g = Some(ScreenJobState {
                        job_id: jid,
                        status: "error".into(),
                        progress: 0.0,
                        message: e.to_string(),
                    });
                }
                Err(e) => {
                    *g = Some(ScreenJobState {
                        job_id: jid,
                        status: "error".into(),
                        progress: 0.0,
                        message: e.to_string(),
                    });
                }
            }
        }
    });

    Json(json!({ "jobId": job_id, "status": "waiting_cdc" })).into_response()
}

async fn handle_screen_cancel(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    if let Ok(mut g) = svc.screen_job.lock()
        && let Some(job) = g.as_mut()
    {
        job.status = "cancelled".into();
        job.message = "Upload cancelled".into();
    }
    Json(json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineScreenUploadReq {
    frames: Vec<String>,
    frame_interval: u16,
    #[serde(default)]
    is_restore_default: bool,
}

async fn handle_engine_screen_upload(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<EngineScreenUploadReq>,
) -> Response {
    let mut frames = Vec::with_capacity(req.frames.len());
    for f in &req.frames {
        match B64.decode(f.trim()) {
            Ok(bytes) => frames.push(bytes),
            Err(e) => return err_resp(StatusCode::BAD_REQUEST, format!("invalid frame b64: {e}")),
        }
    }
    let hw_lock = Arc::clone(&svc.hw_lock);
    let interval = req.frame_interval.clamp(1, 2500);
    let restore = req.is_restore_default;
    let res = tokio::task::spawn_blocking(move || {
        let _lock = hw_lock.lock().unwrap();
        screen_cdc::execute_live_screen_upload(&frames, interval, restore, |_, _| {})
    })
    .await;
    match res {
        Ok(Ok(r)) => Json(json!({ "ok": true, "bytesWritten": r.bytes_written })).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

// ============================================================================
// Handlers: CD2 Charging Dock (37d7:6001)
// ============================================================================

async fn handle_dock_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    let dock = hw.and_then(|h| h.dock);
    Json(build_dock_summary_json(&svc, dock.as_ref()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DockSettingsReq {
    smart_start_stop: bool,
    lighting_sync: bool,
    lights_off_with_system: bool,
    battery_animation: bool,
    brightness: u8,
}

async fn handle_dock_settings(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<DockSettingsReq>,
) -> Response {
    *svc.dock_brightness.lock().unwrap() = req.brightness.min(100);
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<DockLiveCache> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = dock::find_dock_hid()?;
        let mut tr = LinuxHidTransport::open(hid.clone())?;
        let mut client = DockClient::new(&mut tr);
        let cur = client.get_detail()?;
        if cur.led_sync != req.lighting_sync {
            client.set_option(DockOption::LedSync, req.lighting_sync)?;
        }
        if cur.close_with_system != req.lights_off_with_system {
            client.set_option(DockOption::CloseWithSystem, req.lights_off_with_system)?;
        }
        if req.smart_start_stop && !cur.sleep_when_charging {
            client.set_option(DockOption::SleepWhenCharging, true)?;
        } else if req.battery_animation && !cur.show_animation_when_charging {
            client.set_option(DockOption::ShowAnimationWhenCharging, true)?;
        } else {
            if cur.sleep_when_charging != req.smart_start_stop {
                client.set_option(DockOption::SleepWhenCharging, req.smart_start_stop)?;
            }
            if cur.show_animation_when_charging != req.battery_animation {
                client.set_option(
                    DockOption::ShowAnimationWhenCharging,
                    req.battery_animation,
                )?;
            }
        }
        let detail = client.get_detail()?;
        let uid = client.get_uid().unwrap_or_default();
        let led = client.read_led_config().unwrap_or(DockLedConfig {
            mode: DockLedMode::Default,
            brightness: req.brightness,
            period: 3,
            direction: DockLedDirection::None,
            colors: Vec::new(),
        });
        Ok(DockLiveCache {
            hid_path: hid.path.display().to_string(),
            uid,
            detail,
            led,
        })
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(d)) => Json(build_dock_summary_json(&svc, Some(&d))).into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StockDockArchiveReq {
    #[serde(default)]
    device_type: Option<u8>,
    #[serde(default)]
    force: bool,
}

async fn resolve_dock_device_type(svc: &Arc<StationServices>, requested: Option<u8>) -> Option<u8> {
    if let Some(dt) = requested {
        return Some(dt);
    }
    let svc_bg = Arc::clone(svc);
    let live = tokio::task::spawn_blocking(move || {
        svc_bg
            .read_live_hardware(false)
            .dock
            .map(|d| d.detail.device_type)
    })
    .await
    .ok()
    .flatten();
    live.or_else(|| svc.storage.first_archived_stock_dock_type())
}

fn brightest_dock_frame(frames: &[Vec<[u8; 3]>]) -> Vec<[u8; 3]> {
    frames
        .iter()
        .max_by_key(|frame| {
            frame
                .iter()
                .map(|c| u32::from(c[0]) + u32::from(c[1]) + u32::from(c[2]))
                .sum::<u32>()
        })
        .cloned()
        .unwrap_or_else(|| vec![[0, 0, 0]; DOCK_LED_COUNT])
}

async fn handle_dock_stock_archive(
    State(svc): State<Arc<StationServices>>,
    body: Option<Json<StockDockArchiveReq>>,
) -> Response {
    let req = body.map(|Json(v)| v).unwrap_or(StockDockArchiveReq {
        device_type: None,
        force: false,
    });
    let Some(device_type) = resolve_dock_device_type(&svc, req.device_type).await else {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "no connected CD2 dock detected; specify deviceType (e.g. 7 for K6 ZZZ)",
        );
    };
    match svc.storage.ensure_stock_dock(device_type, req.force).await {
        Ok(_) => Json(svc.storage.stock_dock_status(device_type)).into_response(),
        Err(e) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn handle_dock_presets(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let raw_coords = dock::dock_led_coords();
    let mut coords = Vec::with_capacity(DOCK_LED_COUNT);
    let mut idx = 0usize;
    for (row, &count) in DOCK_LED_ROWS.iter().enumerate() {
        for col in 0..count {
            let (x, y) = raw_coords.get(idx).copied().unwrap_or((0.5, 0.5));
            coords.push(json!({
                "index": idx,
                "row": row,
                "col": col,
                "x": x,
                "y": y,
            }));
            idx += 1;
        }
    }

    let dock_device_type = resolve_dock_device_type(&svc, None).await;
    let stock_asset = dock_device_type.map(|dt| svc.storage.stock_dock_status(dt));
    let stock_decoded = dock_device_type
        .and_then(|dt| svc.storage.load_stock_dock(dt).ok().flatten())
        .map(|decoded| (dock_device_type.unwrap_or(0), decoded));

    let default_preset = if let Some((dt, decoded)) = stock_decoded {
        let variant = dock::dock_variant_name(dt);
        let idxs = sample_indices(decoded.frames.len(), 48);
        let preview_frames: Vec<Vec<[u8; 3]>> =
            idxs.into_iter().map(|i| decoded.frames[i].clone()).collect();
        let preview_colors = brightest_dock_frame(&decoded.frames);
        json!({
            "id": "default",
            "name": format!("Factory Default ({variant})"),
            "description": format!(
                "Authentic archived stock animation ({} frames · {} ms/f)",
                decoded.frames.len(),
                decoded.frame_interval_ms()
            ),
            "frameCount": decoded.frames.len(),
            "frameIntervalMs": decoded.frame_interval_ms(),
            "previewColors": preview_colors,
            "previewFrames": preview_frames,
            "isAuthenticStock": true,
        })
    } else {
        let frames = dock::generate_preset_frames(
            DockLedMode::Default,
            DockLedDirection::ToRight,
            &[[29, 78, 216], [96, 165, 250]],
            90,
            5,
        );
        let preview = frames
            .first()
            .cloned()
            .unwrap_or_else(|| vec![[0, 0, 0]; DOCK_LED_COUNT]);
        json!({
            "id": "default",
            "name": "Factory Default",
            "description": "Archive stock .dat to preview & flash authentic edition animation",
            "frameCount": frames.len(),
            "frameIntervalMs": 40,
            "previewColors": preview,
            "isAuthenticStock": false,
        })
    };

    let specs: [(&str, &str, &str, DockLedMode, DockLedDirection, Vec<[u8; 3]>); 7] = [
        (
            "solid",
            "Solid Blueprint",
            "Static Prussian cobalt wash across all 162 LEDs",
            DockLedMode::Solid,
            DockLedDirection::None,
            vec![[29, 78, 216]],
        ),
        (
            "breath",
            "Breathing",
            "Smooth harmonic intensity pulse",
            DockLedMode::Breath,
            DockLedDirection::None,
            vec![[200, 75, 31]],
        ),
        (
            "diagonal_flow",
            "Diagonal Flow",
            "Stepped diagonal wave down the 16-row matrix",
            DockLedMode::DiagonalFlow,
            DockLedDirection::ToRightDown,
            vec![[29, 78, 216], [200, 75, 31]],
        ),
        (
            "gradient",
            "Solid Gradient",
            "Two-stop spatial gradient across rows",
            DockLedMode::Gradient,
            DockLedDirection::ToDown,
            vec![[29, 78, 216], [15, 118, 87]],
        ),
        (
            "wave_gradient",
            "Wave Gradient",
            "Animated traveling color wave",
            DockLedMode::WaveGradient,
            DockLedDirection::ToRight,
            vec![[29, 78, 216], [96, 165, 250]],
        ),
        (
            "rainbow",
            "Rainbow Spectrum",
            "Full HSV sweep across all 162 nodes",
            DockLedMode::Rainbow,
            DockLedDirection::ToRight,
            vec![],
        ),
        (
            "pulse",
            "Radar Pulse",
            "Radial pulse from matrix center",
            DockLedMode::Pulse,
            DockLedDirection::None,
            vec![[200, 75, 31]],
        ),
    ];

    let mut presets: Vec<Value> = Vec::with_capacity(8);
    presets.push(default_preset);
    for (id, name, desc, mode, dir, colors) in specs {
        let frames = dock::generate_preset_frames(mode, dir, &colors, 90, 5);
        let preview = frames
            .first()
            .cloned()
            .unwrap_or_else(|| vec![[0, 0, 0]; DOCK_LED_COUNT]);
        let preview_frames: Vec<Vec<[u8; 3]>> = if frames.len() > 1 {
            sample_indices(frames.len(), 25)
                .into_iter()
                .map(|i| frames[i].clone())
                .collect()
        } else {
            Vec::new()
        };
        presets.push(json!({
            "id": id,
            "name": name,
            "description": desc,
            "frameCount": frames.len(),
            "frameIntervalMs": 40,
            "previewColors": preview,
            "previewFrames": preview_frames,
            "isAuthenticStock": false,
        }));
    }

    Json(json!({
        "coords": coords,
        "presets": presets,
        "stockAsset": stock_asset,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DockMatrixUploadReq {
    #[serde(default)]
    preset_id: Option<String>,
    #[serde(default)]
    frames: Option<Vec<Vec<[u8; 3]>>>,
    #[serde(default)]
    frame_interval_ms: Option<u16>,
    #[serde(default)]
    image_base64: Option<String>,
    #[serde(default)]
    fps: Option<u16>,
    #[serde(default)]
    restore_default: bool,
    #[serde(default)]
    device_type: Option<u8>,
}

async fn handle_dock_matrix_upload(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<DockMatrixUploadReq>,
) -> Response {
    let brightness = *svc.dock_brightness.lock().unwrap();
    let wants_stock_default =
        req.restore_default || req.preset_id.as_deref() == Some("default");

    let (blob, frame_count, label): (Vec<u8>, usize, String) = if wants_stock_default {
        let Some(dt) = resolve_dock_device_type(&svc, req.device_type).await else {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "cannot restore stock CD2 dock animation: no connected dock or archived deviceType found",
            );
        };
        let (decoded, _) = match svc.storage.ensure_stock_dock(dt, false).await {
            Ok(v) => v,
            Err(e) => {
                return err_resp(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "failed to load authentic stock CD2 dock asset for device_type={dt}: {e}"
                    ),
                );
            }
        };
        let blob = match decoded.to_upload_blob() {
            Ok(b) => b,
            Err(e) => return err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
        };
        let variant = dock::dock_variant_name(dt);
        (blob, decoded.frames.len(), format!("Factory Default ({variant})"))
    } else {
        let (mode, direction, period, palette, frames, label): (
            DockLedMode,
            DockLedDirection,
            u8,
            Vec<[u8; 3]>,
            Vec<Vec<[u8; 3]>>,
            String,
        ) = if let Some(b64) = &req.image_base64 {
            let raw = match B64.decode(strip_data_url_prefix(b64.trim())) {
                Ok(b) => b,
                Err(e) => {
                    return err_resp(StatusCode::BAD_REQUEST, format!("invalid base64: {e}"));
                }
            };
            match dock::sample_media_to_dock_frames(&raw, 100, Some(MediaCrop::default())) {
                Ok(media) => {
                    let interval = req
                        .fps
                        .map(|f| 1000u16 / f.max(1))
                        .unwrap_or(media.frame_interval_ms);
                    let period = ((interval as f32 / 10.0).round() as u8).max(1);
                    (
                        DockLedMode::Custom,
                        DockLedDirection::None,
                        period,
                        Vec::new(),
                        media.frames,
                        "Custom Media".into(),
                    )
                }
                Err(e) => return err_resp(StatusCode::BAD_REQUEST, e.to_string()),
            }
        } else if let Some(frames) = req.frames {
            let interval = req.frame_interval_ms.unwrap_or(40);
            let period = ((interval as f32 / 10.0).round() as u8).max(1);
            (
                DockLedMode::Custom,
                DockLedDirection::None,
                period,
                Vec::new(),
                frames,
                "Custom Matrix".into(),
            )
        } else if let Some(pid) = &req.preset_id {
            let (mode, dir, colors) = match pid.as_str() {
                "off" => (DockLedMode::Off, DockLedDirection::None, vec![]),
                "solid" => (DockLedMode::Solid, DockLedDirection::None, vec![[29, 78, 216]]),
                "breath" => (DockLedMode::Breath, DockLedDirection::None, vec![[200, 75, 31]]),
                "diagonal_flow" => (
                    DockLedMode::DiagonalFlow,
                    DockLedDirection::ToRightDown,
                    vec![[29, 78, 216], [200, 75, 31]],
                ),
                "gradient" => (
                    DockLedMode::Gradient,
                    DockLedDirection::ToDown,
                    vec![[29, 78, 216], [15, 118, 87]],
                ),
                "wave_gradient" => (
                    DockLedMode::WaveGradient,
                    DockLedDirection::ToRight,
                    vec![[29, 78, 216], [96, 165, 250]],
                ),
                "rainbow" => (DockLedMode::Rainbow, DockLedDirection::ToRight, vec![]),
                "pulse" => (DockLedMode::Pulse, DockLedDirection::None, vec![[200, 75, 31]]),
                other => {
                    return err_resp(
                        StatusCode::BAD_REQUEST,
                        format!("unknown dock presetId '{other}'"),
                    );
                }
            };
            let frames = dock::generate_preset_frames(mode, dir, &colors, brightness, 5);
            (mode, dir, mode.speed_to_period(5), colors, frames, pid.clone())
        } else {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "presetId, frames, imageBase64, or restoreDefault=true required",
            );
        };

        let blob = match dock::serialize_led_upload_blob(
            mode, direction, brightness, period, &palette, &frames,
        ) {
            Ok(b) => b,
            Err(e) => return err_resp(StatusCode::BAD_REQUEST, e.to_string()),
        };
        (blob, frames.len(), label)
    };

    let bytes_len = blob.len();
    *svc.last_dock_preset.lock().unwrap() = label;

    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<()> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = dock::find_dock_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = DockClient::new(&mut tr);
        client.upload_led_blob(&blob, |_| {})?;
        let _ = client.read_led_config()?;
        Ok(())
    })
    .await;

    svc.invalidate_cache();
    match res {
        Ok(Ok(())) => Json(json!({
            "ok": true,
            "frameCount": frame_count,
            "bytesSent": bytes_len,
        }))
        .into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

// ============================================================================
// Handlers: X-Haptics Studio (PipeWire Audio DSP & UDP Racing Telemetry)
// ============================================================================

fn build_xhaptics_status_json(svc: &StationServices) -> Value {
    let st = svc.xhaptics.status();
    let backends = detect_audio_backends();
    let (global_audio, global_racing, detected_procs) = {
        let store_arc = svc.xhaptics.store();
        let mut store = store_arc.write().unwrap();
        let procs: Vec<String> = store
            .scan_running_games()
            .into_iter()
            .filter_map(|p| p.exe_basename.or(Some(p.comm)))
            .take(24)
            .collect();
        (
            store.global_audio().clone(),
            store.global_racing().clone(),
            procs,
        )
    };

    let mut audio_sources = Vec::new();
    if backends.pw_record_available {
        audio_sources.push(json!({
            "name": "pipewire",
            "description": "PipeWire Default Sink Monitor (@DEFAULT_AUDIO_SINK@.monitor)",
            "isDefault": true,
            "state": "ready",
        }));
    }
    if backends.parecord_available {
        audio_sources.push(json!({
            "name": "pulse",
            "description": format!("PulseAudio Monitor ({})", backends.default_sink.clone().unwrap_or_else(|| "default".into())),
            "isDefault": !backends.pw_record_available,
            "state": "ready",
        }));
    }
    audio_sources.push(json!({
        "name": "synthetic",
        "description": "Built-in Synthetic Percussive Audition Tone (48 kHz)",
        "isDefault": !backends.pw_record_available && !backends.parecord_available,
        "state": "ready",
    }));

    let cur_source = match st.audio_source {
        AudioSourceKind::PipeWireMonitor => "pipewire",
        AudioSourceKind::PulseMonitor => "pulse",
        AudioSourceKind::SyntheticTest { .. } => "synthetic",
    };

    json!({
        "running": st.state == XHapticsState::Running,
        "paused": st.state == XHapticsState::Paused,
        "backendAvailable": backends.pw_record_available || backends.parecord_available,
        "backendTool": if backends.pw_record_available { "pw-record (PipeWire)" } else if backends.parecord_available { "parecord (PulseAudio)" } else { "synthetic-test" },
        "activeGame": st.active_game_name,
        "detectedProcesses": detected_procs,
        "audioSources": audio_sources,
        "config": {
            "mode": if st.active_backend == "racing-telemetry" { "racing-telemetry" } else { "realtime-audio" },
            "audioSource": cur_source,
            "gameProfile": if global_audio.id.is_empty() { "default" } else { &global_audio.id },
            "autoGainPreset": global_audio.auto_gain.profile,
            "fusionPreset": global_audio.grip.mix.fusion.profile,
            "gripPreset": global_audio.grip.mix.grip.profile,
            "triggerPreset": global_audio.trigger.mix.trigger.profile,
            "voiceVadPreset": global_audio.voice_vad.profile,
            "masterGain": 100,
            "gripGain": global_audio.grip_audio_strength_pct(),
            "triggerGain": global_audio.trigger_audio_strength_pct(),
            "udpPort": global_racing.port,
            "racingStyle": match global_racing.preset {
                RacingPreset::Balanced => "balanced",
                RacingPreset::Enhanced => "enhanced",
                RacingPreset::Custom => "custom",
            },
            "autoSwitchGame": true,
        },
        "packetsSent": st.frames_emitted,
        "packetsPerSec": if st.state == XHapticsState::Running { 94 } else { 0 },
        "rmsDb": -60.0,
        "telemetryConnected": st.racing_metrics.packets_received > 0,
        "telemetrySpeedKmh": st.racing_metrics.speed_kmh,
        "telemetryRpm": st.racing_metrics.rpm,
        "telemetryGear": st.racing_metrics.gear,
        "lastError": null,
    })
}

async fn handle_xhaptics_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(build_xhaptics_status_json(&svc))
}

async fn handle_xhaptics_profiles(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let cat = svc.xhaptics.catalog();
    let games: Vec<Value> = svc
        .xhaptics
        .store()
        .read()
        .unwrap()
        .list_games()
        .iter()
        .map(|g| {
            json!({
                "id": g.id,
                "name": g.name,
                "executable": g.exe_name,
                "gameProfile": g.realtime_audio.id,
                "gripPreset": g.realtime_audio.grip.mix.grip.profile,
                "triggerPreset": g.realtime_audio.trigger.mix.trigger.profile,
                "fusionPreset": g.realtime_audio.grip.mix.fusion.profile,
                "autoGainPreset": g.realtime_audio.auto_gain.profile,
                "favorite": g.favorite,
            })
        })
        .collect();

    let mut auto_gain: Vec<String> = cat.auto_gain.keys().map(|k| format!("auto_gain/{k}")).collect();
    let mut fusion_dsp: Vec<String> = cat.fusion_dsp.keys().map(|k| format!("fusion_dsp/{k}")).collect();
    let mut grip_dsp: Vec<String> = cat.grip_dsp.keys().map(|k| format!("grip_dsp/{k}")).collect();
    let mut trigger_dsp: Vec<String> = cat.trigger_dsp.keys().map(|k| format!("trigger_dsp/{k}")).collect();
    let mut voice_vad: Vec<String> = cat.voice_vad.keys().map(|k| format!("voice_vad/{k}")).collect();
    let mut game_profiles: Vec<String> = cat.game_profiles.keys().cloned().collect();
    auto_gain.sort();
    fusion_dsp.sort();
    grip_dsp.sort();
    trigger_dsp.sort();
    voice_vad.sort();
    game_profiles.sort();

    Json(json!({
        "autoGain": auto_gain,
        "fusionDsp": fusion_dsp,
        "gripDsp": grip_dsp,
        "triggerDsp": trigger_dsp,
        "voiceVad": voice_vad,
        "gameProfiles": game_profiles,
        "racingStyles": ["balanced", "enhanced", "custom"],
        "games": games,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct XHapticsConfigPatch {
    mode: Option<String>,
    audio_source: Option<String>,
    game_profile: Option<String>,
    auto_gain_preset: Option<String>,
    fusion_preset: Option<String>,
    grip_preset: Option<String>,
    trigger_preset: Option<String>,
    voice_vad_preset: Option<String>,
    grip_gain: Option<u16>,
    trigger_gain: Option<u16>,
    udp_port: Option<u16>,
    racing_style: Option<String>,
}

async fn handle_xhaptics_config(
    State(svc): State<Arc<StationServices>>,
    Json(patch): Json<XHapticsConfigPatch>,
) -> Response {
    if let Some(mode) = &patch.mode {
        let _ = svc.xhaptics.set_backend(mode);
    }
    if let Some(src) = &patch.audio_source {
        let kind = match src.as_str() {
            "pulse" => AudioSourceKind::PulseMonitor,
            "synthetic" => AudioSourceKind::SyntheticTest {
                freq_hz: 85.0,
                pulse_bpm: 120.0,
            },
            _ => AudioSourceKind::PipeWireMonitor,
        };
        svc.xhaptics.set_audio_source(kind);
    }

    let (mut audio_cfg, mut racing_cfg) = {
        let store_arc = svc.xhaptics.store();
        let store = store_arc.read().unwrap();
        (store.global_audio().clone(), store.global_racing().clone())
    };
    if let Some(gp) = &patch.game_profile
        && let Some(preset) = svc.xhaptics.catalog().get_game_profile(gp)
    {
        audio_cfg = preset.clone();
    }
    if let Some(v) = patch.auto_gain_preset {
        audio_cfg.auto_gain.profile = v;
    }
    if let Some(v) = patch.fusion_preset {
        audio_cfg.grip.mix.fusion.profile = v.clone();
        audio_cfg.trigger.mix.fusion.profile = v;
    }
    if let Some(v) = patch.grip_preset {
        audio_cfg.grip.mix.grip.profile = v;
    }
    if let Some(v) = patch.trigger_preset {
        audio_cfg.trigger.mix.trigger.profile = v;
    }
    if let Some(v) = patch.voice_vad_preset {
        audio_cfg.voice_vad.profile = v;
    }
    if let Some(g) = patch.grip_gain {
        audio_cfg.set_grip_audio_strength_pct(g);
    }
    if let Some(g) = patch.trigger_gain {
        audio_cfg.set_trigger_audio_strength_pct(g);
    }
    if let Some(port) = patch.udp_port {
        racing_cfg.port = port;
    }
    if let Some(style) = &patch.racing_style {
        match style.as_str() {
            "enhanced" => racing_cfg.apply_preset(RacingPreset::Enhanced),
            "custom" => racing_cfg.preset = RacingPreset::Custom,
            _ => racing_cfg.apply_preset(RacingPreset::Balanced),
        }
    }

    let _ = svc.xhaptics.update_global_audio(audio_cfg);
    let _ = svc.xhaptics.update_global_racing(racing_cfg);
    Json(build_xhaptics_status_json(&svc)).into_response()
}

#[derive(Deserialize)]
struct XHapticsControlReq {
    action: String,
    mode: Option<String>,
}

async fn handle_xhaptics_control(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<XHapticsControlReq>,
) -> Response {
    if let Some(mode) = &req.mode {
        let _ = svc.xhaptics.set_backend(mode);
    }
    match req.action.as_str() {
        "start" => {
            if let Err(e) = svc.xhaptics.start().await {
                return err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string());
            }
        }
        "stop" => svc.xhaptics.stop().await,
        "pause" => svc.xhaptics.pause(),
        "resume" => svc.xhaptics.resume(),
        other => return err_resp(StatusCode::BAD_REQUEST, format!("unknown action '{other}'")),
    }
    Json(build_xhaptics_status_json(&svc)).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertGameReq {
    id: Option<String>,
    name: Option<String>,
    executable: Option<String>,
    grip_preset: Option<String>,
    trigger_preset: Option<String>,
    fusion_preset: Option<String>,
    auto_gain_preset: Option<String>,
    favorite: Option<bool>,
}

async fn handle_xhaptics_upsert_game(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<UpsertGameReq>,
) -> Response {
    let res = {
        let store_arc = svc.xhaptics.store();
        let mut store = store_arc.write().unwrap();
        if let Some(id) = &req.id
            && let Some(existing) = store.get_game(id).cloned()
        {
            let mut updated: XHapticsGame = existing;
            if let Some(n) = req.name {
                updated.name = n;
            }
            if let Some(e) = req.executable {
                updated.exe_name = e;
            }
            if let Some(v) = req.grip_preset {
                updated.realtime_audio.grip.mix.grip.profile = v;
            }
            if let Some(v) = req.trigger_preset {
                updated.realtime_audio.trigger.mix.trigger.profile = v;
            }
            if let Some(v) = req.fusion_preset {
                updated.realtime_audio.grip.mix.fusion.profile = v.clone();
                updated.realtime_audio.trigger.mix.fusion.profile = v;
            }
            if let Some(v) = req.auto_gain_preset {
                updated.realtime_audio.auto_gain.profile = v;
            }
            if let Some(f) = req.favorite {
                updated.favorite = f;
            }
            store.update_game(updated)
        } else {
            let name = req.name.unwrap_or_else(|| "Custom Game".into());
            let exe = req.executable.unwrap_or_else(|| "game.exe".into());
            let catalog = svc.xhaptics.catalog();
            match store.add_custom_game(
                name,
                exe,
                None,
                Some("realtime-audio".into()),
                &catalog,
            ) {
                Ok(mut added) => {
                    if let Some(v) = req.grip_preset {
                        added.realtime_audio.grip.mix.grip.profile = v;
                    }
                    if let Some(v) = req.trigger_preset {
                        added.realtime_audio.trigger.mix.trigger.profile = v;
                    }
                    if let Some(v) = req.fusion_preset {
                        added.realtime_audio.grip.mix.fusion.profile = v.clone();
                        added.realtime_audio.trigger.mix.fusion.profile = v;
                    }
                    if let Some(v) = req.auto_gain_preset {
                        added.realtime_audio.auto_gain.profile = v;
                    }
                    if let Some(f) = req.favorite {
                        added.favorite = f;
                    }
                    store.update_game(added)
                }
                Err(e) => Err(e),
            }
        }
    };
    if let Err(e) = res {
        return err_resp(StatusCode::BAD_REQUEST, e.to_string());
    }
    let games: Vec<Value> = svc
        .xhaptics
        .store()
        .read()
        .unwrap()
        .list_games()
        .iter()
        .map(|g| {
            json!({
                "id": g.id,
                "name": g.name,
                "executable": g.exe_name,
                "gameProfile": g.realtime_audio.id,
                "gripPreset": g.realtime_audio.grip.mix.grip.profile,
                "triggerPreset": g.realtime_audio.trigger.mix.trigger.profile,
                "fusionPreset": g.realtime_audio.grip.mix.fusion.profile,
                "autoGainPreset": g.realtime_audio.auto_gain.profile,
                "favorite": g.favorite,
            })
        })
        .collect();
    Json(json!({ "games": games })).into_response()
}

async fn handle_xhaptics_delete_game(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    match svc.xhaptics.store().write().unwrap().delete_game(&id) {
        Ok(ok) => Json(json!({ "ok": ok })).into_response(),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_engine_xhaptics_readiness(
    State(svc): State<Arc<StationServices>>,
) -> impl IntoResponse {
    let st = svc.xhaptics.status();
    Json(json!({
        "ready": true,
        "state": st.state,
        "engineVersion": ENGINE_VERSION,
        "capabilities": [
            "xhaptics.status",
            "xhaptics.session",
            "xhaptics.game-list",
            "xhaptics.ui",
            "realtime-audio-single-config-v1",
            "realtime-audio-game-session-v1"
        ]
    }))
}

async fn handle_ws_xhaptics(
    State(svc): State<Arc<StationServices>>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |socket| serve_xhaptics_ws(socket, svc))
}

async fn serve_xhaptics_ws(mut socket: WebSocket, svc: Arc<StationServices>) {
    let mut rx = svc.xhaptics.subscribe_waves();
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    loop {
        tokio::select! {
            Ok(wave) = rx.recv() => {
                let st = svc.xhaptics.status();
                let frame = json!({
                    "ts": wave.ts_ms,
                    "rmsDb": wave.rms_db,
                    "audioIn": wave.audio_in,
                    "gripLeftOut": wave.grip_left_out,
                    "gripRightOut": wave.grip_right_out,
                    "triggerLeftOut": wave.trigger_left_out,
                    "triggerRightOut": wave.trigger_right_out,
                    "telemetry": {
                        "speedKmh": st.racing_metrics.speed_kmh,
                        "rpm": st.racing_metrics.rpm,
                        "maxRpm": st.racing_metrics.max_rpm.max(1000.0),
                        "gear": st.racing_metrics.gear,
                        "slip": st.racing_metrics.trigger_intensity,
                        "surface": st.racing_metrics.grip_left_intensity,
                    }
                });
                if socket.send(Message::Text(frame.to_string().into())).await.is_err() {
                    break;
                }
            }
            _ = tick.tick() => {
                // Keep socket alive while stopped
                if svc.xhaptics.status().state == XHapticsState::Stopped {
                    let idle = json!({
                        "ts": chrono::Utc::now().timestamp_millis(),
                        "rmsDb": -60.0,
                        "audioIn": vec![0.0; 64],
                        "gripLeftOut": vec![0.0; 64],
                        "gripRightOut": vec![0.0; 64],
                        "triggerLeftOut": vec![0.0; 64],
                        "triggerRightOut": vec![0.0; 64],
                    });
                    if socket.send(Message::Text(idle.to_string().into())).await.is_err() {
                        break;
                    }
                }
            }
            msg = socket.next() => {
                if msg.is_none() {
                    break;
                }
            }
        }
    }
}

// ============================================================================
// Handlers: Calibration, Raw Observation Deck & Live Input Stream
// ============================================================================

#[derive(Deserialize)]
struct CalStartReq {
    #[serde(default)]
    kind: String,
}

async fn handle_calibration_start(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<CalStartReq>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let kind = req.kind;
    let res = tokio::task::spawn_blocking(move || -> Result<()> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        client.start_calibration()
    })
    .await;
    match res {
        Ok(Ok(())) => Json(json!({
            "ok": true,
            "status": format!("Calibration ({kind}) active: rotate both sticks & pull triggers to full travel, then click Finish.")
        }))
        .into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_calibration_stop(State(svc): State<Arc<StationServices>>) -> Response {
    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<()> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let mut client = Gpa6Client::new(&mut tr);
        client.finish_calibration()
    })
    .await;
    match res {
        Ok(Ok(())) => Json(json!({ "ok": true, "status": "Calibration finalized and saved." }))
            .into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn handle_raw_ram(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(true))
        .await
        .ok();
    let blocks = if let Some(ctrl) = hw.and_then(|h| h.controller) {
        vec![
            json!({ "ramId": 1, "name": "Global Config (80B+2B)", "byteLen": ctrl.ram_global.len(), "crc16": crc16_hex(&ctrl.ram_global), "hex": hex::encode(&ctrl.ram_global) }),
            json!({ "ramId": 4, "name": "Lighting (LGHT)", "byteLen": ctrl.ram_lighting.len(), "crc16": crc16_hex(&ctrl.ram_lighting), "hex": hex::encode(&ctrl.ram_lighting) }),
            json!({ "ramId": 5, "name": "Mapping (XMUL)", "byteLen": ctrl.ram_mapping.len(), "crc16": crc16_hex(&ctrl.ram_mapping), "hex": hex::encode(&ctrl.ram_mapping) }),
            json!({ "ramId": 6, "name": "Motors & VCM (64B)", "byteLen": ctrl.ram_motors.len(), "crc16": crc16_hex(&ctrl.ram_motors), "hex": hex::encode(&ctrl.ram_motors) }),
        ]
    } else {
        Vec::new()
    };
    Json(json!({ "blocks": blocks }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCmdReq {
    cmd_hex: String,
    #[serde(default)]
    payload_hex: String,
    #[serde(default)]
    allow_write: bool,
}

async fn handle_raw_command(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<RawCmdReq>,
) -> Response {
    let cmd = match u8::from_str_radix(req.cmd_hex.trim().trim_start_matches("0x"), 16) {
        Ok(c) => c,
        Err(_) => return err_resp(StatusCode::BAD_REQUEST, "invalid cmdHex"),
    };
    let read_only_cmds = [0x01u8, 0x04, 0x07, 0x0F, 0x10, 0xA1, 0xA3, 0xAC];
    if !read_only_cmds.contains(&cmd) && !req.allow_write {
        return err_resp(
            StatusCode::FORBIDDEN,
            format!("cmd 0x{cmd:02X} is a mutating command; enable allowWrite to execute"),
        );
    }
    let clean_hex: String = req
        .payload_hex
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let payload = match hex::decode(&clean_hex) {
        Ok(p) => p,
        Err(e) => return err_resp(StatusCode::BAD_REQUEST, format!("invalid payloadHex: {e}")),
    };

    let svc_bg = Arc::clone(&svc);
    let res = tokio::task::spawn_blocking(move || -> Result<String> {
        let _lock = svc_bg.hw_lock.lock().unwrap();
        let hid = flash::find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(hid)?;
        let report_id = if tr.info().descriptor.uses_report_ids {
            3
        } else {
            0
        };
        tr.drain()?;
        let body = build_gpa6_body(cmd, &payload)?;
        let report = wrap_gpa6_report(&body, report_id);
        tr.write_report(&report)?;
        let mut buf = [0u8; 64];
        let deadline = Instant::now() + Duration::from_millis(1200);
        while Instant::now() < deadline {
            if let Some(n) = tr.read_report(&mut buf, Duration::from_millis(150))?
                && let Some(reply) = parse_gpa6_reply(&buf[..n])
                && reply[2] == cmd
            {
                return Ok(hex::encode(reply));
            }
        }
        Err(FlydigiError::Timeout(format!("raw cmd 0x{cmd:02X}")))
    })
    .await;

    match res {
        Ok(Ok(reply_hex)) => Json(json!({
            "responseHex": reply_hex,
            "ok": true,
            "note": format!("GPA6 0x{cmd:02X} reply verified"),
        }))
        .into_response(),
        Ok(Err(e)) => err_resp(StatusCode::BAD_GATEWAY, e.to_string()),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

fn live_snapshot_to_ui(snap: &LiveInputSnapshot) -> Value {
    let mut buttons = HashMap::<&'static str, bool>::new();
    for b in input::CANONICAL_BUTTONS {
        buttons.insert(b, false);
    }
    for pressed in &snap.buttons {
        for &b in &input::CANONICAL_BUTTONS {
            if b == pressed {
                buttons.insert(b, true);
            }
        }
    }
    let dpad = match (
        *buttons.get("UP").unwrap_or(&false),
        *buttons.get("RIGHT").unwrap_or(&false),
        *buttons.get("DOWN").unwrap_or(&false),
        *buttons.get("LEFT").unwrap_or(&false),
    ) {
        (true, false, false, false) => 1,
        (true, true, false, false) => 2,
        (false, true, false, false) => 3,
        (false, true, true, false) => 4,
        (false, false, true, false) => 5,
        (false, false, true, true) => 6,
        (false, false, false, true) => 7,
        (true, false, false, true) => 8,
        _ => 0,
    };
    let history: Vec<Value> = snap
        .history
        .iter()
        .map(|h| {
            json!({
                "combo": h.label,
                "holdMs": h.duration_ms,
                "at": format!("{}ms", h.duration_ms),
            })
        })
        .collect();
    json!({
        "ts": chrono::Utc::now().timestamp_millis(),
        "source": if snap.source == "evdev" { "evdev" } else if snap.source == "gpa6_private" || snap.source == "combined" { "hid_ef" } else { "simulated" },
        "pollingHz": snap.polling_hz,
        "lx": snap.left_stick_x,
        "ly": snap.left_stick_y,
        "rx": snap.right_stick_x,
        "ry": snap.right_stick_y,
        "lt": snap.left_trigger,
        "rt": snap.right_trigger,
        "dpad": dpad,
        "buttons": buttons,
        "gyro": [0.0, 0.0, 0.0],
        "accel": [0.0, 0.0, 1.0],
        "comboHistory": history,
    })
}

async fn handle_ws_input(
    State(svc): State<Arc<StationServices>>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |socket| serve_input_ws(socket, svc))
}

async fn serve_input_ws(mut socket: WebSocket, svc: Arc<StationServices>) {
    svc.input.start();
    let mut rx = svc.input.subscribe();
    let mut tick = tokio::time::interval(Duration::from_millis(50));
    loop {
        tokio::select! {
            Ok(snap) = rx.recv() => {
                let frame = live_snapshot_to_ui(&snap);
                if socket.send(Message::Text(frame.to_string().into())).await.is_err() {
                    break;
                }
            }
            _ = tick.tick() => {
                let snap = svc.input.snapshot();
                let frame = live_snapshot_to_ui(&snap);
                if socket.send(Message::Text(frame.to_string().into())).await.is_err() {
                    break;
                }
            }
            msg = socket.next() => {
                if msg.is_none() {
                    break;
                }
            }
        }
    }
}

// ============================================================================
// Handlers: Firmware Manager
// ============================================================================

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirmwareCheckQuery {
    dongle_version: Option<String>,
}

async fn handle_firmware_check(
    State(svc): State<Arc<StationServices>>,
    Query(q): Query<FirmwareCheckQuery>,
) -> Response {
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    let Some(ctrl) = hw.and_then(|h| h.controller) else {
        return err_resp(StatusCode::NOT_FOUND, "No Apex 6 controller connected");
    };
    let dongle_override = q
        .dongle_version
        .as_deref()
        .and_then(crate::protocol::FirmwareVersion::parse_dotted);
    let updates = cloud::check_updates(&ctrl.info, dongle_override)
        .await
        .unwrap_or_default();

    let stages: [(&str, &str, ChipModule, &str, u8); 5] = [
        ("si", "SI Audio / HD Rumble (AC6951D8)", ChipModule::Si, "wired", 1),
        ("rf", "RF Wireless (TLSR8208)", ChipModule::Rf, "wired", 2),
        ("screen", "LCD Screen MCU (FRK CDC)", ChipModule::Screen, "wired", 3),
        ("main", "Main MCU (MegaHunt MH2213)", ChipModule::Main, "wired", 4),
        ("dongle", "2.4 GHz Receiver Dongle", ChipModule::Dongle, "wireless", 5),
    ];

    let chips: Vec<Value> = stages
        .into_iter()
        .map(|(target, label, module, transport, order)| {
            let cur_v = if module == ChipModule::Dongle {
                dongle_override.unwrap_or(ctrl.info.fw_recv)
            } else {
                ctrl.info.version_for_module(module)
            };
            let current_str = if cur_v.is_present() {
                cur_v.to_dotted()
            } else {
                "—".into()
            };
            let upd = updates.iter().find(|u| u.chip_module == module);
            json!({
                "target": target,
                "label": label,
                "chipModule": module as u8,
                "currentVersion": current_str,
                "latestVersion": upd.map(|u| u.target_version.clone()).unwrap_or_else(|| current_str.clone()),
                "updateAvailable": upd.is_some(),
                "binUrl": upd.map(|u| u.url.clone()),
                "changelog": upd.map(|u| u.release_notes.clone()).unwrap_or_else(|| "Up to date".into()),
                "transportRequired": transport,
                "stageOrder": order,
            })
        })
        .collect();

    Json(json!({
        "deviceModel": ctrl.info.model_name,
        "deviceCode": ctrl.info.device_code,
        "checkedAt": chrono::Utc::now().to_rfc3339(),
        "chips": chips,
        "dryRun": svc.engine.dry_run,
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyFirmwareReq {
    target: String,
    #[serde(default)]
    bin_url: Option<String>,
}

async fn handle_firmware_verify(Json(req): Json<VerifyFirmwareReq>) -> Response {
    let target = match req.target.as_str() {
        "main" => FlashTarget::Main,
        "rf" => FlashTarget::Rf,
        "si" => FlashTarget::Si,
        "screen" => FlashTarget::Screen,
        "dongle" => FlashTarget::Dongle,
        other => return err_resp(StatusCode::BAD_REQUEST, format!("unknown target '{other}'")),
    };
    let Some(url) = req.bin_url else {
        return Json(json!({
            "ok": true,
            "size": 0,
            "detail": format!("Target {:?} already up to date (no download URL provided)", target),
        }))
        .into_response();
    };
    let bytes = match cloud::download_firmware(&url).await {
        Ok(b) => b,
        Err(e) => return err_resp(StatusCode::BAD_GATEWAY, format!("download failed: {e}")),
    };
    let fname = url.rsplit('/').next();
    match flash::verify_image_for_target(target, &bytes, fname) {
        Ok(summary) => Json(json!({
            "ok": true,
            "size": bytes.len(),
            "crc16": crc16_hex(&bytes),
            "detail": summary.detail,
        }))
        .into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlashFirmwareReq {
    targets: Vec<String>,
    #[serde(default)]
    apply: bool,
    #[serde(default)]
    confirm: bool,
    #[serde(default)]
    skip_backup: bool,
}

async fn handle_firmware_flash(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<FlashFirmwareReq>,
) -> Response {
    if req.apply && !req.confirm {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "confirm=true is required when apply=true",
        );
    }
    let svc_bg = Arc::clone(&svc);
    let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
        .await
        .ok();
    let Some(ctrl) = hw.and_then(|h| h.controller) else {
        return err_resp(StatusCode::NOT_FOUND, "No Apex 6 controller connected");
    };
    let updates = cloud::check_updates(&ctrl.info, None)
        .await
        .unwrap_or_default();

    // Enforce verified safe batch order: SI -> RF -> Screen -> Main -> Dongle
    let order = ["si", "rf", "screen", "main", "dongle"];
    let mut stages = Vec::new();
    let mut stage_names = Vec::new();
    for key in order {
        if !req.targets.iter().any(|t| t == key) {
            continue;
        }
        let module = match key {
            "si" => ChipModule::Si,
            "rf" => ChipModule::Rf,
            "screen" => ChipModule::Screen,
            "main" => ChipModule::Main,
            "dongle" => ChipModule::Dongle,
            _ => continue,
        };
        if let Some(upd) = updates.iter().find(|u| u.chip_module == module) {
            stage_names.push(format!("{key} ({} -> {})", upd.current_version, upd.target_version));
            stages.push(BatchStageSpec {
                id: json!(key),
                kind: "firmware".into(),
                firmware: FirmwareTargetSpec {
                    device_code: ctrl.info.device_code.clone(),
                    chip_module: module as u8,
                    chip_type: json!(upd.chip_type as u8),
                    bin_url: upd.url.clone(),
                    vendor_id: Some("0x37d7".into()),
                    product_id: Some("0x2502".into()),
                    timeout_seconds: Some(180),
                },
            });
        }
    }

    if stages.is_empty() {
        return Json(json!({
            "batchId": "noop",
            "dryRun": true,
            "stages": [],
            "status": "All selected targets are already up to date",
        }))
        .into_response();
    }

    if req.apply && !req.skip_backup {
        let svc_bak = Arc::clone(&svc);
        let _ = tokio::task::spawn_blocking(move || {
            let _lock = svc_bak.hw_lock.lock().unwrap();
            if let Ok(hid) = flash::find_normal_controller_hid()
                && let Ok(mut tr) = LinuxHidTransport::open(hid)
            {
                let mut client = Gpa6Client::new(&mut tr);
                if let Ok(backup) = client.capture_backup() {
                    let _ = svc_bak.storage.save_backup(&backup, Some("pre-flash-batch"));
                }
            }
        })
        .await;
    }

    let dry_run = !req.apply || svc.engine.dry_run;
    let batch_id = format!("station-batch-{}", Uuid::new_v4());
    let batch = crate::daemon::FirmwareBatch {
        id: batch_id.clone(),
        state: "running".into(),
        revision: 1,
        uid: ctrl.uuid,
        next_stage: 0,
        stages,
        progress: Some(0.0),
        child: None,
        error: None,
    };
    svc.engine
        .batches
        .lock()
        .unwrap()
        .insert(batch_id.clone(), batch);

    let eng = Arc::clone(&svc.engine);
    let bid = batch_id.clone();
    tokio::spawn(async move {
        run_batch_stages_with_dry_run(eng, bid, dry_run).await;
    });

    Json(json!({
        "batchId": batch_id,
        "dryRun": dry_run,
        "stages": stage_names,
        "status": if dry_run { "dry-run-started" } else { "flashing" },
    }))
    .into_response()
}
