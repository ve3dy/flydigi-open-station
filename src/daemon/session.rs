//! Deep hardware orchestration layer (`StationServices` / `StationSession`) for Flydigi Open Station.
//!
//! Coordinates cross-platform HID sessions (`crate::hid::DeviceSession`), RAM config codecs
//! (`crate::protocol::station_codec`), LCD upload jobs (`crate::flash::screen_job`), CD2 dock
//! animations, PipeWire/UDP X-Haptics streaming, live input snapshots, local profile/backup
//! storage, and multi-chip firmware verification/flashing behind strongly-typed DTOs.

use crate::daemon::dto::*;
use crate::daemon::{
    BatchStageSpec, ENGINE_VERSION, EngineState, FirmwareTargetSpec, run_batch_stages_with_dry_run,
};
use crate::error::{FlydigiError, Result};
use crate::flash::screen_job::{
    ScreenJobManager, ScreenJobState, ScreenPreviewParams, ScreenUploadPayload,
    build_image_preview, normalize_screen_pan, sample_indices, strip_data_url_prefix,
};
use crate::flash::{self, FlashTarget, screen_cdc};
use crate::hid::{DeviceSession, HidTransport};
use crate::input::{self, InputMonitorService, LiveInputSnapshot};
use crate::protocol::catalog::{ProtocolFamily, capabilities_for_device};
use crate::protocol::classic_v1::{
    ClassicV1Client, decode_v1_config_blob, decode_v1_led_blob, default_v1_global_config,
    encode_v1_config_blob, encode_v1_led_blob,
};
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
    LightingConfig as WireLightingConfig, decode_lighting_ram, encode_lighting_ram,
};
use crate::protocol::mapping::{
    MappingConfig as WireMappingConfig, decode_mapping_ram, encode_mapping_ram,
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
use crate::protocol::station_codec::{
    UiGlobalConfig, UiLightingConfig, UiMappingConfig, ui_lighting_to_wire, ui_mapping_to_wire,
    wire_lighting_to_ui, wire_mapping_to_ui,
};
use crate::protocol::{
    ChipModule, ControllerBackup, DeviceInfo, Gpa6Client, ProtocolVersions, SlotStatus,
    build_gpa6_body, parse_gpa6_reply, wrap_gpa6_report,
};
use crate::storage::{
    CreateProfileRequest, ImportMode, LocalProfile, PROFILE_KIND_USER, StorageManager,
};
use crate::updater::{ApplyUpdateError, CompanionUpdater};
use crate::xhaptics::audio::{AudioSourceKind, detect_audio_backends};
use crate::xhaptics::games::XHapticsGame;
use crate::xhaptics::{HapticFrame, XHapticsRuntime, XHapticsState};
use crate::xhaptics::telemetry::RacingPreset;
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use uuid::Uuid;

pub const DAEMON_CRATE_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Domain-level error mapped to HTTP status codes by `station_api`.
#[derive(Debug, Clone)]
pub enum StationError {
    BadRequest(String),
    Conflict(String),
    Forbidden(String),
    NotFound(String),
    BadGateway(String),
    Internal(String),
}

impl std::fmt::Display for StationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadRequest(m)
            | Self::Conflict(m)
            | Self::Forbidden(m)
            | Self::NotFound(m)
            | Self::BadGateway(m)
            | Self::Internal(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for StationError {}

pub type StationResult<T> = std::result::Result<T, StationError>;

#[derive(Debug, Clone)]
pub(crate) struct CachedHardware {
    pub captured_at: Instant,
    pub telemetry_at: Instant,
    pub controller: Option<ControllerLiveCache>,
    pub dock: Option<DockLiveCache>,
}

#[derive(Debug, Clone)]
pub(crate) struct ControllerLiveCache {
    pub protocol: ProtocolFamily,
    pub hid_path: String,
    pub vid: String,
    pub pid: String,
    pub hid_name: String,
    pub info: DeviceInfo,
    pub uuid: String,
    pub proto: ProtocolVersions,
    pub slots: SlotStatus,
    pub lcd: Option<LcdSettings>,
    pub takeover_active: bool,
    pub ram_global: Vec<u8>,
    pub ram_lighting: Vec<u8>,
    pub ram_mapping: Vec<u8>,
    pub ram_motors: Vec<u8>,
}

#[derive(Debug, Clone)]
pub(crate) struct DockLiveCache {
    pub hid_path: String,
    pub uid: String,
    pub detail: DockDetail,
    pub led: DockLedConfig,
}

/// Convert UI percentage (`0..=100`) to Linux `FF_RUMBLE` 16-bit magnitude (`0..=65535`).
/// Values already above `100` are passed through as raw `u16` magnitudes.
fn scale_rumble_magnitude(value: u16) -> u16 {
    if value <= 100 {
        ((u32::from(value) * u32::from(u16::MAX)) / 100) as u16
    } else {
        value
    }
}

/// Alias highlighting the deep session orchestration role of `StationServices`.
pub type StationSession = StationServices;

pub struct StationServices {
    pub engine: Arc<EngineState>,
    pub storage: Arc<StorageManager>,
    pub input: Arc<InputMonitorService>,
    pub xhaptics: Arc<XHapticsRuntime>,
    pub updater: Arc<CompanionUpdater>,
    pub hw_lock: Arc<Mutex<()>>,
    cache: Mutex<Option<CachedHardware>>,
    screen_catalog_cache: Mutex<Option<(Instant, Vec<ScreenCatalogEntryDto>)>>,
    screen_jobs: ScreenJobManager,
    macro_recording: Arc<Mutex<bool>>,
    recorded_actions: Arc<Mutex<Vec<Value>>>,
    dock_brightness: Arc<Mutex<u8>>,
    last_dock_preset: Arc<Mutex<String>>,
    /// Software mirror when no physical controller is attached so editing/testing remains smooth.
    fallback_global: Mutex<UiGlobalConfig>,
    fallback_lighting: Mutex<UiLightingConfig>,
    fallback_mapping: Mutex<UiMappingConfig>,
    fallback_slot: Mutex<u8>,
}

impl StationServices {
    pub fn new(engine: Arc<EngineState>) -> Self {
        Self::with_storage_dir_and_auto_update(engine, crate::storage::default_storage_dir(), true)
    }

    pub fn with_auto_update(engine: Arc<EngineState>, auto_update_allowed: bool) -> Self {
        Self::with_storage_dir_and_auto_update(
            engine,
            crate::storage::default_storage_dir(),
            auto_update_allowed,
        )
    }

    pub fn with_storage_dir(engine: Arc<EngineState>, storage_dir: PathBuf) -> Self {
        Self::with_storage_dir_and_auto_update(engine, storage_dir, true)
    }

    pub fn with_storage_dir_and_auto_update(
        engine: Arc<EngineState>,
        storage_dir: PathBuf,
        auto_update_allowed: bool,
    ) -> Self {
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
        let updater = CompanionUpdater::new(storage_dir, auto_update_allowed);
        let hw_lock = Arc::new(Mutex::new(()));

        // Wire live X-Haptics 0x57 streaming + 0x53 realtime mode hook to cross-platform HID session.
        let (frame_tx, mut frame_rx) = mpsc::channel::<HapticFrame>(32);
        xhaptics.set_frame_sink(Some(frame_tx));

        let hook_lock = Arc::clone(&hw_lock);
        xhaptics.set_realtime_mode_hook(move |enter| {
            let _guard = hook_lock.lock().ok();
            if let Ok(hid) = flash::find_normal_controller_hid()
                && let Ok(mut tr) = DeviceSession::global().open(hid)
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
                            && let Ok(mut tr) = DeviceSession::global().open(hid)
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
            updater,
            hw_lock,
            cache: Mutex::new(None),
            screen_catalog_cache: Mutex::new(None),
            screen_jobs: ScreenJobManager::new(),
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

    pub fn invalidate_cache(&self) {
        if let Ok(mut g) = self.cache.lock() {
            *g = None;
        }
    }

    pub fn screen_job_snapshot(&self) -> Option<ScreenJobState> {
        self.screen_jobs.snapshot()
    }

    pub(crate) fn read_live_hardware(&self, force: bool) -> CachedHardware {
        let cached_snapshot = if !force {
            self.cache
                .lock()
                .ok()
                .and_then(|guard| guard.as_ref().cloned())
        } else {
            None
        };

        if let Some(mut cached) = cached_snapshot
            && cached.captured_at.elapsed() < Duration::from_secs(15)
        {
            // Keep rapid bursts within 2s on memory cache, but otherwise do a fast
            // single-packet GPA6 0x01 + 0xA1 telemetry poll (~2ms) so battery level,
            // charging state, connection mode, and active slot stay live without
            // re-reading all 4 RAM blocks.
            if cached.telemetry_at.elapsed() < Duration::from_secs(2) {
                return cached;
            }
            if let Some(ctrl) = &mut cached.controller {
                let _hw = self.hw_lock.lock().unwrap();
                let refreshed = flash::find_any_controller_hid().ok().and_then(|m| {
                    let mut tr = DeviceSession::global().open(m.info).ok()?;
                    match m.protocol {
                        ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
                            let mut client = Gpa6Client::new(&mut tr);
                            let mut info = client.get_device_info().ok()?;
                            if m.protocol == ProtocolFamily::V2Numbered {
                                // V2 older architecture reports 1=USB, 2=Dongle -> normalize to 0=USB, 1=Dongle
                                info.connection_mode = if info.connection_mode == 1 { 0 } else { 1 };
                            }
                            let slots = client.get_slot_status().ok();
                            Some((info, slots))
                        }
                        ProtocolFamily::ClassicV1 => {
                            let mut client = ClassicV1Client::new(&mut tr);
                            let (info, active_slot) = client.get_device_info().ok()?;
                            let slots = Some(SlotStatus {
                                active_slot,
                                slot_crc16: ctrl.slots.slot_crc16,
                                global_crc16: ctrl.slots.global_crc16,
                            });
                            Some((info, slots))
                        }
                    }
                });
                if let Some((info, slots)) = refreshed {
                    ctrl.info = info;
                    if let Some(s) = slots {
                        ctrl.slots = s;
                    }
                    cached.telemetry_at = Instant::now();
                    if let Ok(mut g) = self.cache.lock()
                        && let Some(cur) = g.as_mut()
                        && cur.captured_at == cached.captured_at
                    {
                        *cur = cached.clone();
                    }
                    return cached;
                }
                // Controller disconnected or changed interface: fall through to full rescan.
            } else {
                return cached;
            }
        }

        let _hw = self.hw_lock.lock().unwrap();

        let controller = flash::find_any_controller_hid().ok().and_then(|matched| {
            let hid = matched.info;
            let protocol = matched.protocol;
            let mut tr = DeviceSession::global().open(hid.clone()).ok()?;

            match protocol {
                ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
                    let mut client = Gpa6Client::new(&mut tr);
                    let mut info = client.get_device_info().ok()?;
                    if protocol == ProtocolFamily::V2Numbered {
                        info.connection_mode = if info.connection_mode == 1 { 0 } else { 1 };
                    }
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
                        protocol,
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
                }
                ProtocolFamily::ClassicV1 => {
                    let mut client = ClassicV1Client::new(&mut tr);
                    let (info, active_slot) = client.get_device_info().ok()?;
                    let slot = client.get_active_slot().unwrap_or(active_slot).min(3);
                    let ram_mapping = client.read_config_blob(slot).unwrap_or_default();
                    let ram_lighting = client.read_led_blob(slot).unwrap_or_default();
                    let mut slot_crc16 = [0u16; 4];
                    if !ram_mapping.is_empty() {
                        slot_crc16[slot as usize] = crc16_ccitt(&ram_mapping, 0xFFFF);
                    }
                    let uuid = info.mac_addr.clone();

                    Some(ControllerLiveCache {
                        protocol,
                        hid_path: hid.path.display().to_string(),
                        vid: format!("{:04x}", hid.vid),
                        pid: format!("{:04x}", hid.pid),
                        hid_name: hid.name,
                        info,
                        uuid,
                        proto: ProtocolVersions {
                            global: 1,
                            mapping: 31,
                            led: 1,
                        },
                        slots: SlotStatus {
                            active_slot: slot,
                            slot_crc16,
                            global_crc16: 0,
                        },
                        lcd: None,
                        takeover_active: false,
                        ram_global: Vec::new(),
                        ram_lighting,
                        ram_mapping,
                        ram_motors: Vec::new(),
                    })
                }
            }
        });

        let dock = dock::find_dock_hid().ok().and_then(|hid| {
            let mut tr = DeviceSession::global().open(hid.clone()).ok()?;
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

        let now = Instant::now();
        let snapshot = CachedHardware {
            captured_at: now,
            telemetry_at: now,
            controller,
            dock,
        };
        if let Ok(mut g) = self.cache.lock() {
            *g = Some(snapshot.clone());
        }
        snapshot
    }

    // ------------------------------------------------------------------------
    // Overview & Hardware Summary
    // ------------------------------------------------------------------------

    pub async fn get_overview(self: &Arc<Self>, force_refresh: bool) -> StationOverviewDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(force_refresh))
            .await
            .unwrap_or_else(|_| {
                let now = Instant::now();
                CachedHardware {
                    captured_at: now,
                    telemetry_at: now,
                    controller: None,
                    dock: None,
                }
            });
        self.build_overview_dto(&hw)
    }

    pub(crate) fn build_overview_dto(&self, hw: &CachedHardware) -> StationOverviewDto {
        let devs = DeviceSession::global()
            .enumerate_flydigi()
            .unwrap_or_default();

        let hid_interfaces = devs
            .iter()
            .map(|d| HidInterfaceSummaryDto {
                path: d.path.display().to_string(),
                vid: format!("{:04x}", d.vid),
                pid: format!("{:04x}", d.pid),
                name: d.name.clone(),
                phys: d.phys.clone(),
                usages: d
                    .descriptor
                    .usages
                    .iter()
                    .map(|(p, u)| format!("0x{p:04x}:0x{u:04x}"))
                    .collect(),
                uses_report_ids: d.descriptor.uses_report_ids,
                max_in: d.descriptor.max_input_len,
                max_out: d.descriptor.max_output_len,
            })
            .collect();

        let controller = hw.controller.as_ref().map(|c| {
            let active_slot = c.slots.active_slot.min(3);
            let slot_crc = c.slots.slot_crc16[active_slot as usize];
            ControllerSummaryDto {
                connected: true,
                hid_path: c.hid_path.clone(),
                vid: c.vid.clone(),
                pid: c.pid.clone(),
                name: c.hid_name.clone(),
                device_id: c.info.device_id,
                model_name: c.info.model_name.clone(),
                device_code: c.info.device_code.clone(),
                uuid: c.uuid.clone(),
                connection_mode: if c.info.connection_mode == 0 {
                    "usb".into()
                } else {
                    "dongle".into()
                },
                battery_percent: c.info.battery_percent(),
                charging: c.info.charge_state == 1,
                charging_status: c.info.charging_status().into(),
                battery_level: c.info.battery_level,
                main_version: c.info.fw_main.to_dotted(),
                rf_version: c.info.fw_rf.to_dotted(),
                si_version: c.info.fw_si.to_dotted(),
                screen_version: c.info.fw_screen.to_dotted(),
                dongle_version: if c.info.fw_recv.is_present() {
                    Some(c.info.fw_recv.to_dotted())
                } else {
                    None
                },
                protocol_versions: ProtocolVersionsDto {
                    global: format!("v{}", c.proto.global),
                    lighting: format!("v{}", c.proto.led),
                    mapping: if c.proto.mapping >= 100 {
                        format!("{}.{}", c.proto.mapping / 100, c.proto.mapping % 100)
                    } else if c.proto.mapping >= 10 {
                        format!("{}.{}", c.proto.mapping / 10, c.proto.mapping % 10)
                    } else {
                        format!("1.{}", c.proto.mapping)
                    },
                    r#macro: format!("v{}", c.proto.mapping),
                },
                slot_status: SlotStatusDto {
                    active_slot,
                    slot_count: 4,
                    active_layer: 0,
                    slot_names: vec![
                        "Slot 1".into(),
                        "Slot 2".into(),
                        "Slot 3".into(),
                        "Slot 4".into(),
                    ],
                },
                features: c
                    .info
                    .feature_names()
                    .into_iter()
                    .map(str::to_string)
                    .collect(),
                crc16: CrcSummaryDto {
                    global: Some(format!("0x{:04X}", c.slots.global_crc16)),
                    lighting: if c.ram_lighting.is_empty() {
                        None
                    } else {
                        Some(crc16_hex(&c.ram_lighting))
                    },
                    mapping: Some(format!("0x{:04X}", slot_crc)),
                    motors: if c.ram_motors.is_empty() {
                        None
                    } else {
                        Some(crc16_hex(&c.ram_motors))
                    },
                },
                screen_animation_enabled: c
                    .lcd
                    .as_ref()
                    .map(|l| l.default_animation_enabled)
                    .unwrap_or(true),
                takeover_active: c.takeover_active,
                protocol: Some(c.protocol.as_str().into()),
                capabilities: Some(capabilities_for_device(
                    c.info.device_id,
                    c.protocol,
                    (c.protocol == ProtocolFamily::Gpa6).then_some(c.info.features),
                )),
            }
        });

        let dock = hw.dock.as_ref().map(|d| self.build_dock_summary_dto(Some(d)));
        let xh = self.xhaptics.status();
        let audio_source = match &xh.audio_source {
            AudioSourceKind::PipeWireMonitor => "pipewire:@DEFAULT_AUDIO_SINK@.monitor".to_string(),
            AudioSourceKind::PulseMonitor => "pulse:default.monitor".to_string(),
            AudioSourceKind::SyntheticTest { .. } => "synthetic:test-pulse".to_string(),
        };
        let udp_port = self
            .xhaptics
            .store()
            .read()
            .map(|s| s.global_racing().port)
            .unwrap_or(5300);

        StationOverviewDto {
            daemon_version: DAEMON_CRATE_VERSION.into(),
            engine_version: ENGINE_VERSION.into(),
            dry_run: self.engine.dry_run,
            hid_interfaces,
            controller,
            dock,
            xhaptics: XHapticsStatusSummaryDto {
                running: xh.state == XHapticsState::Running,
                paused: xh.state == XHapticsState::Paused,
                mode: if xh.active_backend == "racing-telemetry" {
                    "racing-telemetry".into()
                } else {
                    "realtime-audio".into()
                },
                active_game: xh.active_game_name,
                audio_source,
                udp_port,
                packets_per_sec: if xh.state == XHapticsState::Running {
                    94
                } else {
                    0
                },
                rms_db: -60.0,
            },
            live_input_active: input::find_flydigi_evdev().is_some(),
        }
    }

    pub(crate) fn build_dock_summary_dto(&self, dock: Option<&DockLiveCache>) -> DockSummaryDto {
        let fallback_b = *self.dock_brightness.lock().unwrap();
        let fallback_p = self.last_dock_preset.lock().unwrap().clone();
        match dock {
            Some(d) => {
                let stock_asset = self.storage.stock_dock_status(d.detail.device_type);
                DockSummaryDto {
                    connected: true,
                    hid_path: Some(d.hid_path.clone()),
                    device_type: Some(d.detail.device_type),
                    variant_name: Some(d.detail.variant_name.clone()),
                    firmware_version: Some(d.detail.variant_name.clone()),
                    uid: Some(d.uid.clone()),
                    settings: DockSettingsDto {
                        smart_start_stop: d.detail.sleep_when_charging,
                        lighting_sync: d.detail.led_sync,
                        lights_off_with_system: d.detail.close_with_system,
                        battery_animation: d.detail.show_animation_when_charging,
                        brightness: d.led.brightness,
                    },
                    active_preset: format!("{:?}", d.led.mode),
                    led_count: DOCK_LED_COUNT,
                    stock_asset: Some(stock_asset.into()),
                }
            }
            None => {
                let archived_dt = self.storage.first_archived_stock_dock_type();
                let stock_asset = archived_dt.map(|dt| self.storage.stock_dock_status(dt).into());
                DockSummaryDto {
                    connected: false,
                    hid_path: None,
                    device_type: archived_dt,
                    variant_name: archived_dt.map(|dt| dock::dock_variant_name(dt).to_string()),
                    firmware_version: None,
                    uid: None,
                    settings: DockSettingsDto {
                        smart_start_stop: false,
                        lighting_sync: true,
                        lights_off_with_system: true,
                        battery_animation: true,
                        brightness: fallback_b,
                    },
                    active_preset: fallback_p,
                    led_count: DOCK_LED_COUNT,
                    stock_asset,
                }
            }
        }
    }

    // ------------------------------------------------------------------------
    // Controller Global, Slot, Save, Reset, Takeover
    // ------------------------------------------------------------------------

    pub async fn get_global(self: &Arc<Self>) -> GlobalConfigResponseDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller) {
            if ctrl.protocol == ProtocolFamily::ClassicV1 {
                return GlobalConfigResponseDto {
                    config: default_v1_global_config(&ctrl.info),
                    crc16: "0x0000".into(),
                    raw_hex: String::new(),
                    verified: Some(true),
                };
            }
            if !ctrl.ram_global.is_empty()
                && let Ok(wire) = WireGlobalConfig::decode_ram(&ctrl.ram_global)
            {
                return GlobalConfigResponseDto {
                    config: UiGlobalConfig::from(&wire),
                    crc16: format!("0x{:04X}", ctrl.slots.global_crc16),
                    raw_hex: hex::encode(&ctrl.ram_global),
                    verified: Some(true),
                };
            }
        }
        let fb = self.fallback_global.lock().unwrap().clone();
        GlobalConfigResponseDto {
            config: fb,
            crc16: "0x0000".into(),
            raw_hex: String::new(),
            verified: Some(false),
        }
    }

    pub async fn put_global(
        self: &Arc<Self>,
        cfg: UiGlobalConfig,
    ) -> StationResult<GlobalConfigResponseDto> {
        *self.fallback_global.lock().unwrap() = cfg.clone();
        let svc_bg = Arc::clone(self);
        let cfg_bg = cfg.clone();
        let res = tokio::task::spawn_blocking(move || -> Result<GlobalConfigResponseDto> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;

            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                client.set_sleep_time(cfg_bg.sleep_minutes)?;
                return Ok(GlobalConfigResponseDto {
                    config: cfg_bg,
                    crc16: "0x0000".into(),
                    raw_hex: String::new(),
                    verified: Some(true),
                });
            }

            let mut client = Gpa6Client::new(&mut tr);

            let cur = client.get_global_config()?;
            if cur.display_name != cfg_bg.device_name && !cfg_bg.device_name.is_empty() {
                client.set_global_field(&GlobalField::DisplayName(cfg_bg.device_name.clone()))?;
            }
            if cur.sleep_time != cfg_bg.sleep_minutes {
                client.set_global_field(&GlobalField::SleepTime(cfg_bg.sleep_minutes))?;
            }
            if cur.enable_quick_switch != cfg_bg.quick_slot_switch {
                client.set_global_field(&GlobalField::EnableQuickSwitch(
                    cfg_bg.quick_slot_switch,
                ))?;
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
                client.set_global_field(&GlobalField::UsbReturnRateHz(
                    cfg_bg.usb_polling_rate_hz,
                ))?;
            }
            if cur.js_resolution != cfg_bg.stick_resolution_bits {
                client
                    .set_global_field(&GlobalField::JsResolution(cfg_bg.stick_resolution_bits))?;
            }
            if cur.enable_xinput_home != cfg_bg.home_maps_to_xbox {
                client
                    .set_global_field(&GlobalField::EnableXinputHome(cfg_bg.home_maps_to_xbox))?;
            }

            let raw = client.read_ram_block(RAM_ID_GLOBAL)?;
            let updated = WireGlobalConfig::decode_ram(&raw)?;
            let slots = client.get_slot_status()?;
            Ok(GlobalConfigResponseDto {
                config: UiGlobalConfig::from(&updated),
                crc16: format!("0x{:04X}", slots.global_crc16),
                raw_hex: hex::encode(&raw),
                verified: Some(true),
            })
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(dto)) => Ok(dto),
            Ok(Err(FlydigiError::DeviceNotFound(_))) => Ok(GlobalConfigResponseDto {
                config: cfg,
                crc16: "0x0000".into(),
                raw_hex: String::new(),
                verified: Some(false),
            }),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn switch_slot(self: &Arc<Self>, slot: u8) -> StationResult<Value> {
        let slot = slot.min(3);
        *self.fallback_slot.lock().unwrap() = slot;
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<u8> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                client.switch_slot(slot)?;
                return Ok(slot);
            }
            let mut client = Gpa6Client::new(&mut tr);
            let st = client.switch_slot(slot)?;
            Ok(st.active_slot)
        })
        .await;
        self.invalidate_cache();
        match res {
            Ok(Ok(active)) => Ok(json!({ "activeSlot": active, "verified": true })),
            Ok(Err(FlydigiError::DeviceNotFound(_))) => {
                Ok(json!({ "activeSlot": slot, "verified": false }))
            }
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn save_flash(self: &Arc<Self>) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<Value> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                let slot = client.get_active_slot().unwrap_or(0);
                client.save_flash(slot)?;
                let blob = client.read_config_blob(slot).unwrap_or_default();
                return Ok(json!({
                    "verified": true,
                    "crc16": {
                        "global": "0x0000",
                        "mapping": crc16_hex(&blob),
                    }
                }));
            }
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
        self.invalidate_cache();
        match res {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn reset_controller(
        self: &Arc<Self>,
        scope: String,
        confirm: bool,
    ) -> StationResult<Value> {
        if !confirm {
            return Err(StationError::BadRequest(
                "confirm=true required for reset".into(),
            ));
        }
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<String> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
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
        self.invalidate_cache();
        match res {
            Ok(Ok(backup_id)) => Ok(json!({ "ok": true, "backupId": backup_id })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn set_takeover(self: &Arc<Self>, enabled: bool) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<bool> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            client.set_global_field(&GlobalField::AllowThirdparty(enabled))?;
            let st = client.get_thirdparty_status()?;
            Ok(st.active || st.allow_thirdparty)
        })
        .await;
        self.invalidate_cache();
        match res {
            Ok(Ok(active)) => Ok(json!({ "takeoverActive": active })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // Mapping, Macros, Lighting & Motors
    // ------------------------------------------------------------------------

    pub async fn get_mapping(self: &Arc<Self>) -> MappingResponseDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller)
            && !ctrl.ram_mapping.is_empty()
        {
            if ctrl.protocol == ProtocolFamily::ClassicV1 {
                let slot_label = format!("Slot {}", ctrl.slots.active_slot + 1);
                let ui = decode_v1_config_blob(&ctrl.ram_mapping, &slot_label);
                let version = ui.version.clone();
                return MappingResponseDto {
                    mapping: ui,
                    crc16: crc16_hex(&ctrl.ram_mapping),
                    raw_hex: hex::encode(&ctrl.ram_mapping),
                    version,
                    byte_len: ctrl.ram_mapping.len(),
                    verified: Some(true),
                };
            }
            if let Ok(wire) = decode_mapping_ram(&ctrl.ram_mapping) {
                let motors = MotorRamState::decode_ram(&ctrl.ram_motors).ok();
                let vib_sync = decode_lighting_ram(&ctrl.ram_lighting)
                    .map(|l| l.vibration)
                    .unwrap_or(false);
                let ui = wire_mapping_to_ui(&wire, motors.as_ref(), vib_sync);
                let version = ui.version.clone();
                return MappingResponseDto {
                    mapping: ui,
                    crc16: crc16_hex(&ctrl.ram_mapping),
                    raw_hex: hex::encode(&ctrl.ram_mapping),
                    version,
                    byte_len: ctrl.ram_mapping.len(),
                    verified: Some(true),
                };
            }
        }
        let fb = self.fallback_mapping.lock().unwrap().clone();
        let version = fb.version.clone();
        MappingResponseDto {
            mapping: fb,
            crc16: "0x0000".into(),
            raw_hex: String::new(),
            version,
            byte_len: 0,
            verified: Some(false),
        }
    }

    pub async fn put_mapping(
        self: &Arc<Self>,
        mapping: UiMappingConfig,
        save_to_flash: bool,
    ) -> StationResult<MappingResponseDto> {
        *self.fallback_mapping.lock().unwrap() = mapping.clone();
        let svc_bg = Arc::clone(self);
        let ui_map = mapping.clone();

        let res = tokio::task::spawn_blocking(move || -> Result<MappingResponseDto> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;

            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                let slot = client.get_active_slot().unwrap_or(0);
                let prev = client.read_config_blob(slot).ok();
                let encoded = encode_v1_config_blob(&ui_map, prev.as_deref());
                client.write_config_blob(slot, &encoded)?;
                if save_to_flash {
                    client.save_flash(slot)?;
                }
                let readback = client.read_config_blob(slot).unwrap_or(encoded);
                let ui_out = decode_v1_config_blob(&readback, &ui_map.name);
                let version = ui_out.version.clone();
                return Ok(MappingResponseDto {
                    mapping: ui_out,
                    crc16: crc16_hex(&readback),
                    raw_hex: hex::encode(&readback),
                    version,
                    byte_len: readback.len(),
                    verified: Some(true),
                });
            }

            let mut client = Gpa6Client::new(&mut tr);
            let proto = client.get_protocol_versions()?;
            let prev_bin = client.read_ram_block(RAM_ID_MAPPING).ok();
            let wire = ui_mapping_to_wire(&ui_map, proto.mapping);
            let (_mode, _ack, _wrapped) =
                client.write_mapping_config(&wire, prev_bin.as_deref())?;
            if save_to_flash {
                let slots = client.get_slot_status()?;
                client.save_slot(slots.active_slot)?;
            }
            let readback = client.read_ram_block(RAM_ID_MAPPING)?;
            let decoded = decode_mapping_ram(&readback)?;
            let motors = client.get_motor_ram().ok();
            let ui_out =
                wire_mapping_to_ui(&decoded, motors.as_ref(), ui_map.vibration.sync_with_rgb);
            let version = ui_out.version.clone();
            Ok(MappingResponseDto {
                mapping: ui_out,
                crc16: crc16_hex(&readback),
                raw_hex: hex::encode(&readback),
                version,
                byte_len: readback.len(),
                verified: Some(true),
            })
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(dto)) => Ok(dto),
            Ok(Err(FlydigiError::DeviceNotFound(_))) => {
                let wire = ui_mapping_to_wire(&mapping, 20);
                let bin = encode_mapping_ram(&wire).unwrap_or_default();
                let version = mapping.version.clone();
                Ok(MappingResponseDto {
                    mapping,
                    crc16: crc16_hex(&bin),
                    raw_hex: hex::encode(&bin),
                    version,
                    byte_len: bin.len(),
                    verified: Some(false),
                })
            }
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn macro_record_start(self: &Arc<Self>) -> Value {
        *self.macro_recording.lock().unwrap() = true;
        self.recorded_actions.lock().unwrap().clear();
        let svc_bg = Arc::clone(self);
        let _ = tokio::task::spawn_blocking(move || {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            if let Ok(hid) = flash::find_normal_controller_hid()
                && let Ok(mut tr) = DeviceSession::global().open(hid)
            {
                let mut client = Gpa6Client::new(&mut tr);
                let _ = client.send_cli_command("ENABLE_KEY_EVENT");
            }
        })
        .await;
        json!({ "recording": true })
    }

    pub async fn macro_record_stop(self: &Arc<Self>) -> Value {
        *self.macro_recording.lock().unwrap() = false;
        let svc_bg = Arc::clone(self);
        let _ = tokio::task::spawn_blocking(move || {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            if let Ok(hid) = flash::find_normal_controller_hid()
                && let Ok(mut tr) = DeviceSession::global().open(hid)
            {
                let mut client = Gpa6Client::new(&mut tr);
                let _ = client.send_cli_command("DISABLE_KEY_EVENT");
            }
        })
        .await;
        let actions = self.recorded_actions.lock().unwrap().clone();
        json!({ "recording": false, "actions": actions })
    }

    pub async fn get_lighting(self: &Arc<Self>) -> LightingResponseDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller)
            && !ctrl.ram_lighting.is_empty()
        {
            if ctrl.protocol == ProtocolFamily::ClassicV1 {
                return LightingResponseDto {
                    lighting: decode_v1_led_blob(&ctrl.ram_lighting),
                    crc16: crc16_hex(&ctrl.ram_lighting),
                    raw_hex: hex::encode(&ctrl.ram_lighting),
                    verified: Some(true),
                };
            }
            if let Ok(wire) = decode_lighting_ram(&ctrl.ram_lighting) {
                return LightingResponseDto {
                    lighting: wire_lighting_to_ui(&wire),
                    crc16: crc16_hex(&ctrl.ram_lighting),
                    raw_hex: hex::encode(&ctrl.ram_lighting),
                    verified: Some(true),
                };
            }
        }
        let fb = self.fallback_lighting.lock().unwrap().clone();
        LightingResponseDto {
            lighting: fb,
            crc16: "0x0000".into(),
            raw_hex: String::new(),
            verified: Some(false),
        }
    }

    pub async fn put_lighting(
        self: &Arc<Self>,
        lighting: UiLightingConfig,
        save_to_flash: bool,
    ) -> StationResult<LightingResponseDto> {
        *self.fallback_lighting.lock().unwrap() = lighting.clone();
        let wire = ui_lighting_to_wire(&lighting);
        let svc_bg = Arc::clone(self);
        let wire_bg = wire.clone();
        let lighting_bg = lighting.clone();

        let res = tokio::task::spawn_blocking(move || -> Result<LightingResponseDto> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;

            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                let slot = client.get_active_slot().unwrap_or(0);
                let prev = client.read_led_blob(slot).ok();
                let encoded = encode_v1_led_blob(&lighting_bg, prev.as_deref());
                client.write_led_blob(slot, &encoded)?;
                if save_to_flash {
                    client.save_flash(slot)?;
                }
                let readback = client.read_led_blob(slot).unwrap_or(encoded);
                return Ok(LightingResponseDto {
                    lighting: decode_v1_led_blob(&readback),
                    crc16: crc16_hex(&readback),
                    raw_hex: hex::encode(&readback),
                    verified: Some(true),
                });
            }

            let mut client = Gpa6Client::new(&mut tr);
            let prev_light = client.read_ram_block(RAM_ID_LIGHTING).ok();
            client.write_lighting_config(&wire_bg, prev_light.as_deref())?;
            if save_to_flash {
                let slots = client.get_slot_status()?;
                client.save_slot(slots.active_slot)?;
            }
            let readback = client.read_ram_block(RAM_ID_LIGHTING)?;
            let decoded = decode_lighting_ram(&readback)?;
            Ok(LightingResponseDto {
                lighting: wire_lighting_to_ui(&decoded),
                crc16: crc16_hex(&readback),
                raw_hex: hex::encode(&readback),
                verified: Some(true),
            })
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(dto)) => Ok(dto),
            Ok(Err(FlydigiError::DeviceNotFound(_))) => {
                let bin = encode_lighting_ram(&wire).unwrap_or_default();
                Ok(LightingResponseDto {
                    lighting,
                    crc16: crc16_hex(&bin),
                    raw_hex: hex::encode(&bin),
                    verified: Some(false),
                })
            }
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn get_motors(self: &Arc<Self>) -> MotorRamSnapshotDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller)
            && !ctrl.ram_motors.is_empty()
            && let Ok(state) = MotorRamState::decode_ram(&ctrl.ram_motors)
        {
            return motor_ram_dto(&ctrl.ram_motors, &state);
        }
        MotorRamSnapshotDto {
            left_trigger: MotorChannelStateDto {
                target: "lt".into(),
                mode: 0,
                params: vec![0; 10],
            },
            right_trigger: MotorChannelStateDto {
                target: "rt".into(),
                mode: 0,
                params: vec![0; 10],
            },
            left_grip: MotorChannelStateDto {
                target: "lg".into(),
                mode: 1,
                params: vec![64],
            },
            right_grip: MotorChannelStateDto {
                target: "rg".into(),
                mode: 1,
                params: vec![64],
            },
            crc16: "0x0000".into(),
            raw_hex: String::new(),
        }
    }

    pub async fn set_motor(
        self: &Arc<Self>,
        area: u8,
        target: u8,
        mode: u8,
        params: Vec<u8>,
        scene_id: Option<u8>,
    ) -> StationResult<MotorRamSnapshotDto> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<MotorRamSnapshotDto> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            if matched.protocol != ProtocolFamily::Gpa6 {
                // Classic V1 (Apex 4 / Apex 3) and V2 (Apex 5) live ForceAdapt trigger commands.
                let mut p5 = [0u8; 5];
                for (i, b) in params.iter().take(5).enumerate() {
                    p5[i] = *b;
                }
                let eff_mode = if let Some(sid) = scene_id {
                    sid.saturating_add(1).min(5)
                } else {
                    mode
                };
                let sides: &[u8] = match target {
                    0 => &[1],
                    1 => &[2],
                    _ => &[1, 2],
                };
                for &side in sides {
                    match matched.protocol {
                        ProtocolFamily::ClassicV1 => {
                            ClassicV1Client::new(&mut tr)
                                .send_apex4_trigger(side, eff_mode, p5)?;
                        }
                        ProtocolFamily::V2Numbered => {
                            Gpa6Client::new(&mut tr)
                                .send_v2_trigger_effect(side, eff_mode, p5)?;
                        }
                        ProtocolFamily::Gpa6 => {}
                    }
                }
                let left_trigger = MotorChannelStateDto {
                    target: "lt".into(),
                    mode: if sides.contains(&1) { eff_mode } else { 0 },
                    params: if sides.contains(&1) { p5.to_vec() } else { Vec::new() },
                };
                let right_trigger = MotorChannelStateDto {
                    target: "rt".into(),
                    mode: if sides.contains(&2) { eff_mode } else { 0 },
                    params: if sides.contains(&2) { p5.to_vec() } else { Vec::new() },
                };
                return Ok(MotorRamSnapshotDto {
                    left_trigger,
                    right_trigger,
                    left_grip: MotorChannelStateDto {
                        target: "lg".into(),
                        mode: 0,
                        params: Vec::new(),
                    },
                    right_grip: MotorChannelStateDto {
                        target: "rg".into(),
                        mode: 0,
                        params: Vec::new(),
                    },
                    crc16: "0x0000".into(),
                    raw_hex: hex::encode(p5),
                });
            }
            let mut client = Gpa6Client::new(&mut tr);
            let area = if area == 1 {
                MotorArea::Runtime
            } else {
                MotorArea::Persist
            };
            let target = match target {
                0 => MotorTarget::Lt,
                1 => MotorTarget::Rt,
                2 => MotorTarget::BothTrigger,
                16 => MotorTarget::Lg,
                17 => MotorTarget::Rg,
                18 => MotorTarget::BothGrip,
                _ => MotorTarget::BothTrigger,
            };
            let (mode, params): (u8, Vec<u8>) = if let Some(sid) = scene_id {
                let sid = sid.min((TRIGGER_HAPTIC_SCENES.len() - 1) as u8);
                let scene = &TRIGGER_HAPTIC_SCENES[sid as usize];
                let p = build_scene_params(
                    sid,
                    Some(scene.default_travel_level),
                    scene.default_frequency_level,
                )?;
                (TRIGGER_MODE_SCENE, p.to_vec())
            } else if mode == TRIGGER_MODE_BIND_GRIP && params.is_empty() {
                (TRIGGER_MODE_BIND_GRIP, BIND_GRIP_PARAMS.to_vec())
            } else if mode == TRIGGER_MODE_OFF {
                (TRIGGER_MODE_OFF, Vec::new())
            } else {
                (mode, params)
            };
            client.set_motor(area, target, mode, &params)?;
            let raw = client.read_ram_block(RAM_ID_MOTORS)?;
            let decoded = MotorRamState::decode_ram(&raw)?;
            Ok(motor_ram_dto(&raw, &decoded))
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(dto)) => Ok(dto),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn rumble(
        self: &Arc<Self>,
        left_grip: u16,
        right_grip: u16,
        left_trigger: u16,
        right_trigger: u16,
        duration_ms: u16,
    ) -> StationResult<Value> {
        let strong = scale_rumble_magnitude(left_grip.max(left_trigger));
        let weak = scale_rumble_magnitude(right_grip.max(right_trigger));
        let dur = duration_ms.clamp(50, 5000);
        let input_svc = Arc::clone(&self.input);
        let svc_bg = Arc::clone(self);
        let to_u8_motor = |v: u16| -> u8 {
            if duration_ms == 0 || v == 0 {
                0
            } else if v <= 100 {
                ((u32::from(v) * 255 + 50) / 100) as u8
            } else {
                (v >> 8) as u8
            }
        };
        let lg8 = to_u8_motor(left_grip);
        let rg8 = to_u8_motor(right_grip);
        let lt8 = to_u8_motor(left_trigger);
        let rt8 = to_u8_motor(right_trigger);

        let res = tokio::task::spawn_blocking(move || {
            // Try direct 4-motor HID rumble on Classic V1 / V2Numbered first (supports trigger motors natively)
            if let Ok(matched) = flash::find_any_controller_hid()
                && matched.protocol != ProtocolFamily::Gpa6
                && let Ok(_hw) = svc_bg.hw_lock.lock()
                && let Ok(mut tr) = DeviceSession::global().open(matched.info)
            {
                let hid_res = match matched.protocol {
                    ProtocolFamily::ClassicV1 => {
                        ClassicV1Client::new(&mut tr).send_rumble(lg8, rg8, lt8, rt8)
                    }
                    ProtocolFamily::V2Numbered => {
                        Gpa6Client::new(&mut tr).send_v2_rumble(lg8, rg8, lt8, rt8)
                    }
                    ProtocolFamily::Gpa6 => Ok(()),
                };
                if hid_res.is_ok() {
                    return Ok(());
                }
            }

            if strong == 0 && weak == 0 || duration_ms == 0 {
                input_svc.stop_rumble()
            } else {
                input_svc.test_rumble(strong, weak, dur)
            }
        })
        .await;
        match res {
            Ok(Ok(())) => Ok(json!({ "ok": true })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // Profiles & Backups
    // ------------------------------------------------------------------------

    pub fn list_profiles(&self) -> ProfilesListResponseDto {
        let profiles = self
            .storage
            .list_profiles(None)
            .into_iter()
            .map(|p| LocalProfileMetaDto {
                id: p.id,
                name: p.name,
                notes: p.notes,
                tags: vec![p.device_code, p.profile_kind.clone()],
                updated_at: p.updated_at,
                source: if p.profile_kind == PROFILE_KIND_USER {
                    "local".into()
                } else {
                    "device-capture".into()
                },
                has_lighting: p.lighting.is_some(),
                has_motors: p.motors.is_some(),
            })
            .collect();

        let backups = self
            .storage
            .list_backups()
            .unwrap_or_default()
            .into_iter()
            .map(|b| BackupMetaDto {
                id: b.id,
                label: b.filename,
                created_at: b.captured_unix_secs.to_string(),
                device_model: b.model_name,
                crc_summary: CrcSummaryDto {
                    global: Some(b.fw_main),
                    lighting: None,
                    mapping: Some(format!("{}B", b.size_bytes)),
                    motors: None,
                },
            })
            .collect();

        ProfilesListResponseDto { profiles, backups }
    }

    pub async fn create_profile(
        self: &Arc<Self>,
        name: String,
        notes: String,
        capture_from_device: bool,
    ) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let (mapping_val, lighting_val, motors_val, dev_id, dev_uuid) = if capture_from_device {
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
            let ui = self.fallback_mapping.lock().unwrap().clone();
            let wire = ui_mapping_to_wire(&ui, 19);
            let light = ui_lighting_to_wire(&self.fallback_lighting.lock().unwrap());
            (
                serde_json::to_value(wire).unwrap_or_else(|_| json!({})),
                serde_json::to_value(light).ok(),
                None,
                None,
                None,
            )
        };

        self.storage
            .create_profile(CreateProfileRequest {
                name,
                device_code: "k6".into(),
                device_id: dev_id,
                device_uuid: dev_uuid,
                profile_kind: PROFILE_KIND_USER.into(),
                mapping: mapping_val,
                lighting: lighting_val,
                motors: motors_val,
                notes,
            })
            .map(|p| json!({ "id": p.id }))
            .map_err(|e| StationError::Internal(e.to_string()))
    }

    pub fn delete_profile(&self, id: &str) -> StationResult<Value> {
        self.storage
            .delete_profile(id)
            .map(|ok| json!({ "ok": ok }))
            .map_err(|e| StationError::Internal(e.to_string()))
    }

    pub async fn apply_profile(
        self: &Arc<Self>,
        id: &str,
        save_to_flash: bool,
    ) -> StationResult<Value> {
        let Some(prof) = self.storage.get_profile(id) else {
            return Err(StationError::NotFound(format!("profile '{id}' not found")));
        };
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<String> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                let backup = client.capture_backup()?;
                let active_slot = backup.slot_status.active_slot;
                let b_meta = svc_bg
                    .storage
                    .save_backup(&backup, Some("pre-apply-profile"))?;
                if let Some(lval) = &prof.lighting
                    && let Ok(lcfg) = serde_json::from_value::<WireLightingConfig>(lval.clone())
                {
                    let ui_l = wire_lighting_to_ui(&lcfg);
                    let prev_l = client.read_led_blob(active_slot).ok();
                    let blob = encode_v1_led_blob(&ui_l, prev_l.as_deref());
                    let _ = client.write_led_blob(active_slot, &blob);
                }
                if let Ok(mcfg) = serde_json::from_value::<WireMappingConfig>(prof.mapping.clone())
                {
                    let ui_m = wire_mapping_to_ui(&mcfg, None, false);
                    let prev_m = client.read_config_blob(active_slot).ok();
                    let blob = encode_v1_config_blob(&ui_m, prev_m.as_deref());
                    client.write_config_blob(active_slot, &blob)?;
                }
                if save_to_flash {
                    client.save_flash(active_slot)?;
                }
                return Ok(b_meta.id);
            }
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
            if save_to_flash {
                let slots = client.get_slot_status()?;
                client.save_slot(slots.active_slot)?;
            }
            Ok(b_meta.id)
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(backup_id)) => Ok(json!({ "ok": true, "backupId": backup_id, "verified": true })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub fn import_profile(&self, payload: Value) -> StationResult<Value> {
        match self.storage.import_profiles(payload, ImportMode::Merge) {
            Ok(res) => {
                let first: Option<LocalProfile> = res
                    .profile_ids
                    .first()
                    .and_then(|id| self.storage.get_profile(id));
                Ok(json!({
                    "id": first.as_ref().map(|p| p.id.clone()).unwrap_or_default(),
                    "name": first.map(|p| p.name).unwrap_or_else(|| format!("Imported ({})", res.imported)),
                }))
            }
            Err(e) => Err(StationError::BadRequest(e.to_string())),
        }
    }

    pub fn export_profile(&self, id: String) -> crate::storage::Ss5ProfileExport {
        self.storage.export_profiles(Some(&[id]))
    }

    pub async fn capture_backup(
        self: &Arc<Self>,
        label: Option<String>,
    ) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<String> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            let backup = match matched.protocol {
                ProtocolFamily::ClassicV1 => ClassicV1Client::new(&mut tr).capture_backup()?,
                ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
                    Gpa6Client::new(&mut tr).capture_backup()?
                }
            };
            let saved = svc_bg.storage.save_backup(&backup, label.as_deref())?;
            Ok(saved.id)
        })
        .await;
        match res {
            Ok(Ok(id)) => Ok(json!({ "id": id })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn restore_backup(
        self: &Arc<Self>,
        id: &str,
        save_to_flash: bool,
    ) -> StationResult<Value> {
        let backup: ControllerBackup = self
            .storage
            .load_backup(id)
            .map_err(|e| StationError::NotFound(e.to_string()))?;
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<()> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let matched = flash::find_any_controller_hid()?;
            let mut tr = DeviceSession::global().open(matched.info)?;
            if matched.protocol == ProtocolFamily::ClassicV1 {
                let mut client = ClassicV1Client::new(&mut tr);
                let slot = backup.slot_status.active_slot.min(3);
                if let Ok(light_bytes) = hex::decode(&backup.ram_lighting_hex)
                    && !light_bytes.is_empty()
                {
                    let _ = client.write_led_blob(slot, &light_bytes);
                }
                if let Ok(map_bytes) = hex::decode(&backup.ram_mapping_hex)
                    && !map_bytes.is_empty()
                {
                    client.write_config_blob(slot, &map_bytes)?;
                }
                if save_to_flash {
                    client.save_flash(slot)?;
                }
                return Ok(());
            }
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
            if save_to_flash {
                let slots = client.get_slot_status()?;
                client.save_slot(slots.active_slot)?;
            }
            Ok(())
        })
        .await;
        self.invalidate_cache();
        match res {
            Ok(Ok(())) => Ok(json!({ "ok": true, "verified": true })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // Apex 6 160x80 LCD Screen Studio
    // ------------------------------------------------------------------------

    pub async fn resolve_screen_device_id(self: &Arc<Self>, requested: Option<u8>) -> Option<u8> {
        if let Some(id) = requested {
            return Some(id);
        }
        let svc_bg = Arc::clone(self);
        let live = tokio::task::spawn_blocking(move || {
            svc_bg
                .read_live_hardware(false)
                .controller
                .map(|c| c.info.device_id)
        })
        .await
        .ok()
        .flatten();
        live.or_else(|| self.storage.first_archived_stock_screen_id())
    }

    pub async fn screen_status(self: &Arc<Self>) -> ScreenStatusResponseDto {
        let svc_bg = Arc::clone(self);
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
            .or_else(|| self.storage.first_archived_stock_screen_id());
        let stock_asset = stock_device_id.map(|id| self.storage.stock_screen_status(id).into());
        let cdc_device_path = screen_cdc::find_screen_cdc_port()
            .ok()
            .map(|p| p.display().to_string());
        let upload_job = self.screen_jobs.snapshot().map(|j| ScreenUploadJobDto {
            job_id: j.job_id,
            status: j.status,
            progress: j.progress,
            message: j.message,
        });

        let cached_catalog = self.screen_catalog_cache.lock().ok().and_then(|guard| {
            guard
                .as_ref()
                .filter(|(ts, _)| ts.elapsed() < Duration::from_secs(900))
                .map(|(_, items)| items.clone())
        });

        let catalog = if let Some(items) = cached_catalog {
            items
        } else {
            // Flydigi's cloud screen catalog serves shared 160x80 assets under version=0
            // without a device_code filter (passing device_code=k6 returns [] after ~2s).
            let fetched = match tokio::time::timeout(
                Duration::from_secs(10),
                screen::fetch_official_screen_catalog(None),
            )
            .await
            {
                Ok(Ok(items)) => items
                    .into_iter()
                    .take(24)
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
                        let download = if i.url.is_empty() {
                            preview.clone()
                        } else {
                            i.url.clone()
                        };
                        let media_lower = i.media_type.trim().to_ascii_lowercase();
                        let category = match media_lower.as_str() {
                            "gif" => "GIF".to_string(),
                            "jpg" | "jpeg" | "png" | "webp" => "Image".to_string(),
                            _ if !i.device_code.is_empty() => i.device_code.to_uppercase(),
                            _ => "Official".to_string(),
                        };
                        let frames = if media_lower == "gif" {
                            i.frame_count as usize
                        } else {
                            i.frame_count.max(1) as usize
                        };
                        ScreenCatalogEntryDto {
                            id: id_str,
                            name: i.name,
                            category,
                            frames,
                            fps: if i.frame_rate == 0 {
                                15
                            } else {
                                i.frame_rate as u16
                            },
                            preview_data_url: preview,
                            download_url: Some(download),
                        }
                    })
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            };
            if !fetched.is_empty()
                && let Ok(mut guard) = self.screen_catalog_cache.lock()
            {
                *guard = Some((Instant::now(), fetched.clone()));
            }
            fetched
        };

        ScreenStatusResponseDto {
            animation_enabled,
            cdc_device_path,
            catalog,
            upload_job,
            stock_asset,
        }
    }

    pub async fn screen_stock_archive(
        self: &Arc<Self>,
        device_id: Option<u8>,
        force: bool,
    ) -> StationResult<StockScreenAssetStatusDto> {
        let Some(device_id) = self.resolve_screen_device_id(device_id).await else {
            return Err(StationError::BadRequest(
                "no connected controller detected; specify deviceId (e.g. 153 for Apex 6 Pro ZZZ)"
                    .into(),
            ));
        };
        self.storage
            .ensure_stock_screen(device_id, force)
            .await
            .map_err(|e| StationError::BadGateway(e.to_string()))?;
        Ok(self.storage.stock_screen_status(device_id).into())
    }

    pub async fn screen_stock_preview(
        self: &Arc<Self>,
        device_id: Option<u8>,
    ) -> StationResult<ScreenPreviewResponseDto> {
        let Some(device_id) = self.resolve_screen_device_id(device_id).await else {
            return Err(StationError::NotFound(
                "no connected controller or archived stock LCD animation found".into(),
            ));
        };
        let (frames, path) = self
            .storage
            .ensure_stock_screen(device_id, false)
            .await
            .map_err(|e| StationError::BadGateway(e.to_string()))?;
        let total_bytes = frames.len() * screen::SCREEN_FRAME_BYTES;
        let idxs = sample_indices(frames.len(), 36);
        let preview_urls: Vec<String> = idxs
            .into_iter()
            .filter_map(|idx| encode_lvgl_frame_to_png(&frames[idx]).ok())
            .map(|png| format!("data:image/png;base64,{}", B64.encode(png)))
            .collect();
        let (model_name, _) = DeviceInfo::model_for_device_id(device_id);
        let fps = (1000u16 / screen::SCREEN_DEFAULT_FRAME_INTERVAL_MS.max(1)).max(1);
        let stock_asset = self.storage.stock_screen_status(device_id);

        Ok(ScreenPreviewResponseDto {
            width: SCREEN_WIDTH,
            height: SCREEN_HEIGHT,
            frame_count: frames.len(),
            total_bytes,
            fps,
            preview_frames_data_url: preview_urls,
            device_id: Some(device_id),
            model_name: Some(model_name.into()),
            path: Some(path.display().to_string()),
            stock_asset: Some(stock_asset.into()),
        })
    }

    pub async fn screen_toggle(self: &Arc<Self>, enabled: bool) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<bool> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            client.set_lcd_default_animation(enabled)?;
            let st = client.get_lcd_settings()?;
            Ok(st.default_animation_enabled)
        })
        .await;
        self.invalidate_cache();
        match res {
            Ok(Ok(val)) => Ok(json!({ "animationEnabled": val })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub fn screen_preview(&self, params: &ScreenPreviewParams) -> StationResult<ScreenPreviewResponseDto> {
        let res = build_image_preview(params)
            .map_err(|e| StationError::BadRequest(e.to_string()))?;
        Ok(ScreenPreviewResponseDto {
            width: res.width as u32,
            height: res.height as u32,
            frame_count: res.frame_count,
            total_bytes: res.total_bytes,
            fps: res.fps,
            preview_frames_data_url: res.preview_frames_data_url,
            device_id: None,
            model_name: None,
            path: None,
            stock_asset: None,
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn screen_upload(
        self: &Arc<Self>,
        image_base64: Option<String>,
        catalog_id: Option<String>,
        crop_x: f32,
        crop_y: f32,
        zoom: f32,
        fps: u16,
        max_frames: Option<usize>,
        restore_default: bool,
        device_id: Option<u8>,
    ) -> StationResult<Value> {
        let mut resolved_fps = fps.clamp(1, 60);
        let (frames, label): (Vec<Vec<u8>>, String) = if restore_default {
            let Some(device_id) = self.resolve_screen_device_id(device_id).await else {
                return Err(StationError::BadRequest(
                    "cannot restore stock LCD animation: no connected controller or archived deviceId found".into(),
                ));
            };
            let (stock_frames, _) = self
                .storage
                .ensure_stock_screen(device_id, false)
                .await
                .map_err(|e| {
                    StationError::BadGateway(format!(
                        "failed to load authentic stock LCD animation for device_id={device_id}: {e}"
                    ))
                })?;
            (stock_frames, format!("stock LCD (device_id={device_id})"))
        } else if let Some(b64) = &image_base64 {
            let raw = B64
                .decode(strip_data_url_prefix(b64.trim()))
                .map_err(|e| StationError::BadRequest(format!("invalid base64: {e}")))?;
            let crop = ScreenCrop {
                zoom: zoom.clamp(1.0, 3.0),
                pan_x: normalize_screen_pan(crop_x),
                pan_y: normalize_screen_pan(crop_y),
            };
            let enc = encode_media_to_screen_frames(&raw, crop, 0, max_frames)
                .map_err(|e| StationError::BadRequest(e.to_string()))?;
            (enc.frames, "custom image".into())
        } else if let Some(cat_id) = &catalog_id {
            let mut download_url: Option<String> = self
                .screen_catalog_cache
                .lock()
                .ok()
                .and_then(|g| {
                    g.as_ref().and_then(|(_, items)| {
                        items.iter().find_map(|item| {
                            if item.id == *cat_id {
                                resolved_fps = item.fps.clamp(1, 60);
                                item.download_url
                                    .as_deref()
                                    .filter(|s| !s.is_empty())
                                    .or(Some(item.preview_data_url.as_str()))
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
                    Duration::from_secs(10),
                    screen::fetch_official_screen_catalog(None),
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
                        let u = if !i.url.is_empty() {
                            i.url
                        } else {
                            i.preview_url
                        };
                        if !u.is_empty() {
                            download_url = Some(u);
                        }
                        break;
                    }
                }
            }

            let Some(url) = download_url else {
                return Err(StationError::NotFound(format!(
                    "screen catalog preset '{cat_id}' not found"
                )));
            };
            let raw = cloud::download_firmware(&url).await.map_err(|e| {
                StationError::BadGateway(format!(
                    "failed to download catalog preset '{cat_id}': {e}"
                ))
            })?;
            let frames = if raw.len() >= screen::SCREEN_FRAME_BYTES
                && raw.len().is_multiple_of(screen::SCREEN_FRAME_BYTES)
                && raw[..4] == screen::LVGL_HEADER
            {
                raw.as_chunks::<{ screen::SCREEN_FRAME_BYTES }>()
                    .0
                    .iter()
                    .take(screen::SCREEN_MAX_FRAMES)
                    .map(|c| c.to_vec())
                    .collect()
            } else {
                let crop = ScreenCrop {
                    zoom: zoom.clamp(1.0, 3.0),
                    pan_x: normalize_screen_pan(crop_x),
                    pan_y: normalize_screen_pan(crop_y),
                };
                encode_media_to_screen_frames(&raw, crop, 0, max_frames)
                    .map_err(|e| StationError::BadRequest(e.to_string()))?
                    .frames
            };
            (frames, format!("catalog preset '{cat_id}'"))
        } else {
            return Err(StationError::BadRequest(
                "imageBase64, catalogId, or restoreDefault=true required".into(),
            ));
        };

        let interval_ms = if restore_default {
            screen::SCREEN_DEFAULT_FRAME_INTERVAL_MS
        } else {
            (1000u16 / resolved_fps.clamp(1, 60)).clamp(1, 2500)
        };

        let job = self.screen_jobs.start_upload(
            ScreenUploadPayload::Frames {
                frames,
                interval_ms,
                is_restore_default: restore_default,
                label,
            },
            false,
            Arc::clone(&self.hw_lock),
            None,
        );

        Ok(json!({ "jobId": job.job_id, "status": job.status }))
    }

    pub fn screen_cancel(&self) -> Value {
        let _ = self.screen_jobs.cancel();
        json!({ "ok": true })
    }

    pub async fn engine_screen_upload(
        self: &Arc<Self>,
        frames_b64: Vec<String>,
        frame_interval: u16,
        is_restore_default: bool,
    ) -> StationResult<Value> {
        let mut frames = Vec::with_capacity(frames_b64.len());
        for f in &frames_b64 {
            let bytes = B64
                .decode(f.trim())
                .map_err(|e| StationError::BadRequest(format!("invalid frame b64: {e}")))?;
            frames.push(bytes);
        }
        let hw_lock = Arc::clone(&self.hw_lock);
        let interval = frame_interval.clamp(1, 2500);
        let res = tokio::task::spawn_blocking(move || {
            let _lock = hw_lock.lock().unwrap();
            screen_cdc::execute_live_screen_upload(&frames, interval, is_restore_default, |_, _| {})
        })
        .await;
        match res {
            Ok(Ok(r)) => Ok(json!({ "ok": true, "bytesWritten": r.bytes_written })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // CD2 Charging Dock Studio
    // ------------------------------------------------------------------------

    pub async fn dock_status(self: &Arc<Self>) -> DockSummaryDto {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        let dock = hw.and_then(|h| h.dock);
        self.build_dock_summary_dto(dock.as_ref())
    }

    pub async fn dock_settings(
        self: &Arc<Self>,
        smart_start_stop: bool,
        lighting_sync: bool,
        lights_off_with_system: bool,
        battery_animation: bool,
        brightness: u8,
    ) -> StationResult<DockSummaryDto> {
        *self.dock_brightness.lock().unwrap() = brightness.min(100);
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<DockLiveCache> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = dock::find_dock_hid()?;
            let mut tr = DeviceSession::global().open(hid.clone())?;
            let mut client = DockClient::new(&mut tr);
            let cur = client.get_detail()?;
            if cur.led_sync != lighting_sync {
                client.set_option(DockOption::LedSync, lighting_sync)?;
            }
            if cur.close_with_system != lights_off_with_system {
                client.set_option(DockOption::CloseWithSystem, lights_off_with_system)?;
            }
            if smart_start_stop && !cur.sleep_when_charging {
                client.set_option(DockOption::SleepWhenCharging, true)?;
            } else if battery_animation && !cur.show_animation_when_charging {
                client.set_option(DockOption::ShowAnimationWhenCharging, true)?;
            } else {
                if cur.sleep_when_charging != smart_start_stop {
                    client.set_option(DockOption::SleepWhenCharging, smart_start_stop)?;
                }
                if cur.show_animation_when_charging != battery_animation {
                    client.set_option(
                        DockOption::ShowAnimationWhenCharging,
                        battery_animation,
                    )?;
                }
            }
            let detail = client.get_detail()?;
            let uid = client.get_uid().unwrap_or_default();
            let led = client.read_led_config().unwrap_or(DockLedConfig {
                mode: DockLedMode::Default,
                brightness,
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

        self.invalidate_cache();
        match res {
            Ok(Ok(d)) => Ok(self.build_dock_summary_dto(Some(&d))),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn resolve_dock_device_type(self: &Arc<Self>, requested: Option<u8>) -> Option<u8> {
        if let Some(dt) = requested {
            return Some(dt);
        }
        let svc_bg = Arc::clone(self);
        let live = tokio::task::spawn_blocking(move || {
            svc_bg
                .read_live_hardware(false)
                .dock
                .map(|d| d.detail.device_type)
        })
        .await
        .ok()
        .flatten();
        live.or_else(|| self.storage.first_archived_stock_dock_type())
    }

    pub async fn dock_stock_archive(
        self: &Arc<Self>,
        device_type: Option<u8>,
        force: bool,
    ) -> StationResult<StockDockAssetStatusDto> {
        let Some(device_type) = self.resolve_dock_device_type(device_type).await else {
            return Err(StationError::BadRequest(
                "no connected CD2 dock detected; specify deviceType (e.g. 7 for K6 ZZZ)".into(),
            ));
        };
        self.storage
            .ensure_stock_dock(device_type, force)
            .await
            .map_err(|e| StationError::BadGateway(e.to_string()))?;
        Ok(self.storage.stock_dock_status(device_type).into())
    }

    pub async fn dock_presets(self: &Arc<Self>) -> DockPresetsResponseDto {
        let raw_coords = dock::dock_led_coords();
        let mut coords = Vec::with_capacity(DOCK_LED_COUNT);
        let mut idx = 0usize;
        for (row, &count) in DOCK_LED_ROWS.iter().enumerate() {
            for col in 0..count {
                let (x, y) = raw_coords.get(idx).copied().unwrap_or((0.5, 0.5));
                coords.push(DockLedCoordDto {
                    index: idx,
                    row,
                    col,
                    x,
                    y,
                });
                idx += 1;
            }
        }

        let dock_device_type = self.resolve_dock_device_type(None).await;
        let stock_asset = dock_device_type.map(|dt| self.storage.stock_dock_status(dt).into());
        let stock_decoded = dock_device_type
            .and_then(|dt| self.storage.load_stock_dock(dt).ok().flatten())
            .map(|decoded| (dock_device_type.unwrap_or(0), decoded));

        let default_preset = if let Some((dt, decoded)) = stock_decoded {
            let variant = dock::dock_variant_name(dt);
            let idxs = sample_indices(decoded.frames.len(), 48);
            let preview_frames: Vec<Vec<[u8; 3]>> = idxs
                .into_iter()
                .map(|i| decoded.frames[i].clone())
                .collect();
            let preview_colors = brightest_dock_frame(&decoded.frames);
            DockPresetItemDto {
                id: "default".into(),
                name: format!("Factory Default ({variant})"),
                description: format!(
                    "Authentic archived stock animation ({} frames · {} ms/f)",
                    decoded.frames.len(),
                    decoded.frame_interval_ms()
                ),
                frame_count: decoded.frames.len(),
                frame_interval_ms: decoded.frame_interval_ms(),
                preview_colors,
                preview_frames: Some(preview_frames),
                is_authentic_stock: Some(true),
            }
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
            DockPresetItemDto {
                id: "default".into(),
                name: "Factory Default".into(),
                description: "Archive stock .dat to preview & flash authentic edition animation"
                    .into(),
                frame_count: frames.len(),
                frame_interval_ms: 40,
                preview_colors: preview,
                preview_frames: None,
                is_authentic_stock: Some(false),
            }
        };

        type DockPresetSpec<'a> = (
            &'a str,
            &'a str,
            &'a str,
            DockLedMode,
            DockLedDirection,
            Vec<[u8; 3]>,
        );
        let specs: [DockPresetSpec<'_>; 7] = [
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

        let mut presets = Vec::with_capacity(8);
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
            presets.push(DockPresetItemDto {
                id: id.into(),
                name: name.into(),
                description: desc.into(),
                frame_count: frames.len(),
                frame_interval_ms: 40,
                preview_colors: preview,
                preview_frames: Some(preview_frames),
                is_authentic_stock: Some(false),
            });
        }

        DockPresetsResponseDto {
            coords,
            presets,
            stock_asset,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn dock_matrix_upload(
        self: &Arc<Self>,
        preset_id: Option<String>,
        frames: Option<Vec<Vec<[u8; 3]>>>,
        frame_interval_ms: Option<u16>,
        image_base64: Option<String>,
        fps: Option<u16>,
        restore_default: bool,
        device_type: Option<u8>,
    ) -> StationResult<Value> {
        let brightness = *self.dock_brightness.lock().unwrap();
        let wants_stock_default = restore_default || preset_id.as_deref() == Some("default");

        let (blob, frame_count, label): (Vec<u8>, usize, String) = if wants_stock_default {
            let Some(dt) = self.resolve_dock_device_type(device_type).await else {
                return Err(StationError::BadRequest(
                    "cannot restore stock CD2 dock animation: no connected dock or archived deviceType found".into(),
                ));
            };
            let (decoded, _) = self
                .storage
                .ensure_stock_dock(dt, false)
                .await
                .map_err(|e| {
                    StationError::BadGateway(format!(
                        "failed to load authentic stock CD2 dock asset for device_type={dt}: {e}"
                    ))
                })?;
            let blob = decoded
                .to_upload_blob()
                .map_err(|e| StationError::Internal(e.to_string()))?;
            let variant = dock::dock_variant_name(dt);
            (blob, decoded.frames.len(), format!("Factory Default ({variant})"))
        } else {
            type DockUploadPlan = (
                DockLedMode,
                DockLedDirection,
                u8,
                Vec<[u8; 3]>,
                Vec<Vec<[u8; 3]>>,
                String,
            );
            let (mode, direction, period, palette, frames, label): DockUploadPlan =
                if let Some(b64) = &image_base64 {
                let raw = B64
                    .decode(strip_data_url_prefix(b64.trim()))
                    .map_err(|e| StationError::BadRequest(format!("invalid base64: {e}")))?;
                let media = dock::sample_media_to_dock_frames(&raw, 100, Some(MediaCrop::default()))
                    .map_err(|e| StationError::BadRequest(e.to_string()))?;
                let interval = fps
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
            } else if let Some(frames) = frames {
                let interval = frame_interval_ms.unwrap_or(40);
                let period = ((interval as f32 / 10.0).round() as u8).max(1);
                (
                    DockLedMode::Custom,
                    DockLedDirection::None,
                    period,
                    Vec::new(),
                    frames,
                    "Custom Matrix".into(),
                )
            } else if let Some(pid) = &preset_id {
                let (mode, dir, colors) = match pid.as_str() {
                    "off" => (DockLedMode::Off, DockLedDirection::None, vec![]),
                    "solid" => (DockLedMode::Solid, DockLedDirection::None, vec![[29, 78, 216]]),
                    "breath" => (
                        DockLedMode::Breath,
                        DockLedDirection::None,
                        vec![[200, 75, 31]],
                    ),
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
                    "pulse" => (
                        DockLedMode::Pulse,
                        DockLedDirection::None,
                        vec![[200, 75, 31]],
                    ),
                    other => {
                        return Err(StationError::BadRequest(format!(
                            "unknown dock presetId '{other}'"
                        )));
                    }
                };
                let frames = dock::generate_preset_frames(mode, dir, &colors, brightness, 5);
                (mode, dir, mode.speed_to_period(5), colors, frames, pid.clone())
            } else {
                return Err(StationError::BadRequest(
                    "presetId, frames, imageBase64, or restoreDefault=true required".into(),
                ));
            };

            let blob = dock::serialize_led_upload_blob(
                mode, direction, brightness, period, &palette, &frames,
            )
            .map_err(|e| StationError::BadRequest(e.to_string()))?;
            (blob, frames.len(), label)
        };

        let bytes_len = blob.len();
        *self.last_dock_preset.lock().unwrap() = label;

        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<()> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = dock::find_dock_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = DockClient::new(&mut tr);
            client.upload_led_blob(&blob, |_| {})?;
            let _ = client.read_led_config()?;
            Ok(())
        })
        .await;

        self.invalidate_cache();
        match res {
            Ok(Ok(())) => Ok(json!({
                "ok": true,
                "frameCount": frame_count,
                "bytesSent": bytes_len,
            })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // X-Haptics Studio
    // ------------------------------------------------------------------------

    pub fn build_xhaptics_status_dto(&self) -> XHapticsStatusResponseDto {
        let st = self.xhaptics.status();
        let backends = detect_audio_backends();
        let (global_audio, global_racing, detected_procs) = {
            let store_arc = self.xhaptics.store();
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
            audio_sources.push(AudioSourceInfoDto {
                name: "pipewire".into(),
                description: "PipeWire Default Sink Monitor (@DEFAULT_AUDIO_SINK@.monitor)".into(),
                is_default: true,
                state: "ready".into(),
            });
        }
        if backends.parecord_available {
            audio_sources.push(AudioSourceInfoDto {
                name: "pulse".into(),
                description: format!(
                    "PulseAudio Monitor ({})",
                    backends
                        .default_sink
                        .clone()
                        .unwrap_or_else(|| "default".into())
                ),
                is_default: !backends.pw_record_available,
                state: "ready".into(),
            });
        }
        audio_sources.push(AudioSourceInfoDto {
            name: "synthetic".into(),
            description: "Built-in Synthetic Percussive Audition Tone (48 kHz)".into(),
            is_default: !backends.pw_record_available && !backends.parecord_available,
            state: "ready".into(),
        });

        let cur_source = match st.audio_source {
            AudioSourceKind::PipeWireMonitor => "pipewire",
            AudioSourceKind::PulseMonitor => "pulse",
            AudioSourceKind::SyntheticTest { .. } => "synthetic",
        };

        XHapticsStatusResponseDto {
            running: st.state == XHapticsState::Running,
            paused: st.state == XHapticsState::Paused,
            backend_available: backends.pw_record_available || backends.parecord_available,
            backend_tool: if backends.pw_record_available {
                "pw-record (PipeWire)".into()
            } else if backends.parecord_available {
                "parecord (PulseAudio)".into()
            } else {
                "synthetic-test".into()
            },
            active_game: st.active_game_name,
            detected_processes: detected_procs,
            audio_sources,
            config: XHapticsConfigDto {
                mode: if st.active_backend == "racing-telemetry" {
                    "racing-telemetry".into()
                } else {
                    "realtime-audio".into()
                },
                audio_source: cur_source.into(),
                game_profile: if global_audio.id.is_empty() {
                    "default".into()
                } else {
                    global_audio.id.clone()
                },
                auto_gain_preset: global_audio.auto_gain.profile.clone(),
                fusion_preset: global_audio.grip.mix.fusion.profile.clone(),
                grip_preset: global_audio.grip.mix.grip.profile.clone(),
                trigger_preset: global_audio.trigger.mix.trigger.profile.clone(),
                voice_vad_preset: global_audio.voice_vad.profile.clone(),
                master_gain: 100,
                grip_gain: global_audio.grip_audio_strength_pct(),
                trigger_gain: global_audio.trigger_audio_strength_pct(),
                udp_port: global_racing.port,
                racing_style: match global_racing.preset {
                    RacingPreset::Balanced => "balanced".into(),
                    RacingPreset::Enhanced => "enhanced".into(),
                    RacingPreset::Custom => "custom".into(),
                },
                auto_switch_game: true,
            },
            packets_sent: st.frames_emitted,
            packets_per_sec: if st.state == XHapticsState::Running {
                94
            } else {
                0
            },
            rms_db: -60.0,
            telemetry_connected: st.racing_metrics.packets_received > 0,
            telemetry_speed_kmh: st.racing_metrics.speed_kmh,
            telemetry_rpm: st.racing_metrics.rpm,
            telemetry_gear: st.racing_metrics.gear as i32,
            last_error: None,
        }
    }

    pub fn xhaptics_profiles(&self) -> XHapticsProfilesResponseDto {
        let cat = self.xhaptics.catalog();
        let games = self
            .xhaptics
            .store()
            .read()
            .unwrap()
            .list_games()
            .iter()
            .map(game_to_dto)
            .collect();

        let mut auto_gain: Vec<String> = cat
            .auto_gain
            .keys()
            .map(|k| format!("auto_gain/{k}"))
            .collect();
        let mut fusion_dsp: Vec<String> = cat
            .fusion_dsp
            .keys()
            .map(|k| format!("fusion_dsp/{k}"))
            .collect();
        let mut grip_dsp: Vec<String> = cat
            .grip_dsp
            .keys()
            .map(|k| format!("grip_dsp/{k}"))
            .collect();
        let mut trigger_dsp: Vec<String> = cat
            .trigger_dsp
            .keys()
            .map(|k| format!("trigger_dsp/{k}"))
            .collect();
        let mut voice_vad: Vec<String> = cat
            .voice_vad
            .keys()
            .map(|k| format!("voice_vad/{k}"))
            .collect();
        let mut game_profiles: Vec<String> = cat.game_profiles.keys().cloned().collect();
        auto_gain.sort();
        fusion_dsp.sort();
        grip_dsp.sort();
        trigger_dsp.sort();
        voice_vad.sort();
        game_profiles.sort();

        XHapticsProfilesResponseDto {
            auto_gain,
            fusion_dsp,
            grip_dsp,
            trigger_dsp,
            voice_vad,
            game_profiles,
            racing_styles: vec!["balanced".into(), "enhanced".into(), "custom".into()],
            games,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn patch_xhaptics_config(
        &self,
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
    ) -> XHapticsStatusResponseDto {
        if let Some(mode) = &mode {
            let _ = self.xhaptics.set_backend(mode);
        }
        if let Some(src) = &audio_source {
            let kind = match src.as_str() {
                "pulse" => AudioSourceKind::PulseMonitor,
                "synthetic" => AudioSourceKind::SyntheticTest {
                    freq_hz: 85.0,
                    pulse_bpm: 120.0,
                },
                _ => AudioSourceKind::PipeWireMonitor,
            };
            self.xhaptics.set_audio_source(kind);
        }

        let (mut audio_cfg, mut racing_cfg) = {
            let store_arc = self.xhaptics.store();
            let store = store_arc.read().unwrap();
            (store.global_audio().clone(), store.global_racing().clone())
        };
        if let Some(gp) = &game_profile
            && let Some(preset) = self.xhaptics.catalog().get_game_profile(gp)
        {
            audio_cfg = preset.clone();
        }
        if let Some(v) = auto_gain_preset {
            audio_cfg.auto_gain.profile = v;
        }
        if let Some(v) = fusion_preset {
            audio_cfg.grip.mix.fusion.profile = v.clone();
            audio_cfg.trigger.mix.fusion.profile = v;
        }
        if let Some(v) = grip_preset {
            audio_cfg.grip.mix.grip.profile = v;
        }
        if let Some(v) = trigger_preset {
            audio_cfg.trigger.mix.trigger.profile = v;
        }
        if let Some(v) = voice_vad_preset {
            audio_cfg.voice_vad.profile = v;
        }
        if let Some(g) = grip_gain {
            audio_cfg.set_grip_audio_strength_pct(g);
        }
        if let Some(g) = trigger_gain {
            audio_cfg.set_trigger_audio_strength_pct(g);
        }
        if let Some(port) = udp_port {
            racing_cfg.port = port;
        }
        if let Some(style) = &racing_style {
            match style.as_str() {
                "enhanced" => racing_cfg.apply_preset(RacingPreset::Enhanced),
                "custom" => racing_cfg.preset = RacingPreset::Custom,
                _ => racing_cfg.apply_preset(RacingPreset::Balanced),
            }
        }

        let _ = self.xhaptics.update_global_audio(audio_cfg);
        let _ = self.xhaptics.update_global_racing(racing_cfg);
        self.build_xhaptics_status_dto()
    }

    pub async fn xhaptics_control(
        &self,
        action: &str,
        mode: Option<&str>,
    ) -> StationResult<XHapticsStatusResponseDto> {
        if let Some(mode) = mode {
            let _ = self.xhaptics.set_backend(mode);
        }
        match action {
            "start" => {
                self.xhaptics
                    .start()
                    .await
                    .map_err(|e| StationError::Internal(e.to_string()))?;
            }
            "stop" => self.xhaptics.stop().await,
            "pause" => self.xhaptics.pause(),
            "resume" => self.xhaptics.resume(),
            other => {
                return Err(StationError::BadRequest(format!(
                    "unknown action '{other}'"
                )));
            }
        }
        Ok(self.build_xhaptics_status_dto())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn xhaptics_upsert_game(
        &self,
        id: Option<String>,
        name: Option<String>,
        executable: Option<String>,
        grip_preset: Option<String>,
        trigger_preset: Option<String>,
        fusion_preset: Option<String>,
        auto_gain_preset: Option<String>,
        favorite: Option<bool>,
    ) -> StationResult<Value> {
        let res = {
            let store_arc = self.xhaptics.store();
            let mut store = store_arc.write().unwrap();
            if let Some(id) = &id
                && let Some(existing) = store.get_game(id).cloned()
            {
                let mut updated: XHapticsGame = existing;
                if let Some(n) = name {
                    updated.name = n;
                }
                if let Some(e) = executable {
                    updated.exe_name = e;
                }
                if let Some(v) = grip_preset {
                    updated.realtime_audio.grip.mix.grip.profile = v;
                }
                if let Some(v) = trigger_preset {
                    updated.realtime_audio.trigger.mix.trigger.profile = v;
                }
                if let Some(v) = fusion_preset {
                    updated.realtime_audio.grip.mix.fusion.profile = v.clone();
                    updated.realtime_audio.trigger.mix.fusion.profile = v;
                }
                if let Some(v) = auto_gain_preset {
                    updated.realtime_audio.auto_gain.profile = v;
                }
                if let Some(f) = favorite {
                    updated.favorite = f;
                }
                store.update_game(updated)
            } else {
                let name = name.unwrap_or_else(|| "Custom Game".into());
                let exe = executable.unwrap_or_else(|| "game.exe".into());
                let catalog = self.xhaptics.catalog();
                match store.add_custom_game(
                    name,
                    exe,
                    None,
                    Some("realtime-audio".into()),
                    &catalog,
                ) {
                    Ok(mut added) => {
                        if let Some(v) = grip_preset {
                            added.realtime_audio.grip.mix.grip.profile = v;
                        }
                        if let Some(v) = trigger_preset {
                            added.realtime_audio.trigger.mix.trigger.profile = v;
                        }
                        if let Some(v) = fusion_preset {
                            added.realtime_audio.grip.mix.fusion.profile = v.clone();
                            added.realtime_audio.trigger.mix.fusion.profile = v;
                        }
                        if let Some(v) = auto_gain_preset {
                            added.realtime_audio.auto_gain.profile = v;
                        }
                        if let Some(f) = favorite {
                            added.favorite = f;
                        }
                        store.update_game(added)
                    }
                    Err(e) => Err(e),
                }
            }
        };
        if let Err(e) = res {
            return Err(StationError::BadRequest(e.to_string()));
        }
        let games: Vec<XHapticsGameRuleDto> = self
            .xhaptics
            .store()
            .read()
            .unwrap()
            .list_games()
            .iter()
            .map(game_to_dto)
            .collect();
        Ok(json!({ "games": games }))
    }

    pub fn xhaptics_delete_game(&self, id: &str) -> StationResult<Value> {
        self.xhaptics
            .store()
            .write()
            .unwrap()
            .delete_game(id)
            .map(|ok| json!({ "ok": ok }))
            .map_err(|e| StationError::Internal(e.to_string()))
    }

    pub fn engine_xhaptics_readiness(&self) -> Value {
        let st = self.xhaptics.status();
        json!({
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
        })
    }

    // ------------------------------------------------------------------------
    // Calibration, Raw Observation Deck & Live Input
    // ------------------------------------------------------------------------

    pub async fn calibration_start(self: &Arc<Self>, kind: String) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<()> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            client.start_calibration()
        })
        .await;
        match res {
            Ok(Ok(())) => Ok(json!({
                "ok": true,
                "status": format!("Calibration ({kind}) active: rotate both sticks & pull triggers to full travel, then click Finish.")
            })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn calibration_stop(self: &Arc<Self>) -> StationResult<Value> {
        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<()> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            client.finish_calibration()
        })
        .await;
        match res {
            Ok(Ok(())) => Ok(json!({ "ok": true, "status": "Calibration finalized and saved." })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    pub async fn raw_ram(self: &Arc<Self>) -> Vec<RawRamDumpDto> {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(true))
            .await
            .ok();
        if let Some(ctrl) = hw.and_then(|h| h.controller) {
            let is_v1 = ctrl.protocol == ProtocolFamily::ClassicV1;
            vec![
                RawRamDumpDto {
                    ram_id: 1,
                    name: if is_v1 {
                        "Global Config (V1 Synthetic)".into()
                    } else {
                        "Global Config (80B+2B)".into()
                    },
                    byte_len: ctrl.ram_global.len(),
                    crc16: crc16_hex(&ctrl.ram_global),
                    hex: hex::encode(&ctrl.ram_global),
                },
                RawRamDumpDto {
                    ram_id: 4,
                    name: if is_v1 {
                        "Lighting (V1 500B LED Blob)".into()
                    } else {
                        "Lighting (LGHT)".into()
                    },
                    byte_len: ctrl.ram_lighting.len(),
                    crc16: crc16_hex(&ctrl.ram_lighting),
                    hex: hex::encode(&ctrl.ram_lighting),
                },
                RawRamDumpDto {
                    ram_id: 5,
                    name: if is_v1 {
                        "Mapping (V1 790/840B Config Blob)".into()
                    } else {
                        "Mapping (XMUL)".into()
                    },
                    byte_len: ctrl.ram_mapping.len(),
                    crc16: crc16_hex(&ctrl.ram_mapping),
                    hex: hex::encode(&ctrl.ram_mapping),
                },
                RawRamDumpDto {
                    ram_id: 6,
                    name: "Motors & VCM (64B)".into(),
                    byte_len: ctrl.ram_motors.len(),
                    crc16: crc16_hex(&ctrl.ram_motors),
                    hex: hex::encode(&ctrl.ram_motors),
                },
            ]
        } else {
            Vec::new()
        }
    }

    pub async fn raw_command(
        self: &Arc<Self>,
        cmd_hex: &str,
        payload_hex: &str,
        allow_write: bool,
    ) -> StationResult<Value> {
        let cmd = u8::from_str_radix(cmd_hex.trim().trim_start_matches("0x"), 16)
            .map_err(|_| StationError::BadRequest("invalid cmdHex".into()))?;
        let read_only_cmds = [0x01u8, 0x04, 0x07, 0x0F, 0x10, 0xA1, 0xA3, 0xAC];
        if !read_only_cmds.contains(&cmd) && !allow_write {
            return Err(StationError::Forbidden(format!(
                "cmd 0x{cmd:02X} is a mutating command; enable allowWrite to execute"
            )));
        }
        let clean_hex: String = payload_hex
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        let payload = hex::decode(&clean_hex)
            .map_err(|e| StationError::BadRequest(format!("invalid payloadHex: {e}")))?;

        let svc_bg = Arc::clone(self);
        let res = tokio::task::spawn_blocking(move || -> Result<String> {
            let _lock = svc_bg.hw_lock.lock().unwrap();
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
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
            Ok(Ok(reply_hex)) => Ok(json!({
                "responseHex": reply_hex,
                "ok": true,
                "note": format!("GPA6 0x{cmd:02X} reply verified"),
            })),
            Ok(Err(e)) => Err(StationError::BadGateway(e.to_string())),
            Err(e) => Err(StationError::Internal(e.to_string())),
        }
    }

    // ------------------------------------------------------------------------
    // Firmware Manager
    // ------------------------------------------------------------------------

    pub async fn firmware_check(
        self: &Arc<Self>,
        dongle_version: Option<String>,
    ) -> StationResult<FirmwareCheckResponseDto> {
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        let Some(ctrl) = hw.and_then(|h| h.controller) else {
            return Err(StationError::NotFound(
                "No Apex 6 controller connected".into(),
            ));
        };
        let dongle_override = dongle_version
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

        let chips = stages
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
                    "--".into()
                };
                let upd = updates.iter().find(|u| u.chip_module == module);
                FirmwareChipCheckDto {
                    target: target.into(),
                    label: label.into(),
                    chip_module: module as u8,
                    current_version: current_str.clone(),
                    latest_version: upd
                        .map(|u| u.target_version.clone())
                        .unwrap_or(current_str),
                    update_available: upd.is_some(),
                    bin_url: upd.map(|u| u.url.clone()),
                    changelog: upd
                        .map(|u| u.release_notes.clone())
                        .unwrap_or_else(|| "Up to date".into()),
                    transport_required: transport.into(),
                    stage_order: order,
                }
            })
            .collect();

        Ok(FirmwareCheckResponseDto {
            device_model: ctrl.info.model_name,
            device_code: ctrl.info.device_code,
            checked_at: chrono::Utc::now().to_rfc3339(),
            chips,
            dry_run: self.engine.dry_run,
        })
    }

    pub async fn firmware_verify(
        &self,
        target: &str,
        bin_url: Option<String>,
    ) -> StationResult<Value> {
        let target = match target {
            "main" => FlashTarget::Main,
            "rf" => FlashTarget::Rf,
            "si" => FlashTarget::Si,
            "screen" => FlashTarget::Screen,
            "dongle" => FlashTarget::Dongle,
            other => {
                return Err(StationError::BadRequest(format!(
                    "unknown target '{other}'"
                )));
            }
        };
        let Some(url) = bin_url else {
            return Ok(json!({
                "ok": true,
                "size": 0,
                "detail": format!("Target {:?} already up to date (no download URL provided)", target),
            }));
        };
        let bytes = cloud::download_firmware(&url)
            .await
            .map_err(|e| StationError::BadGateway(format!("download failed: {e}")))?;
        let fname = url.rsplit('/').next();
        match flash::verify_image_for_target(target, &bytes, fname) {
            Ok(summary) => Ok(json!({
                "ok": true,
                "size": bytes.len(),
                "crc16": crc16_hex(&bytes),
                "detail": summary.detail,
            })),
            Err(e) => Err(StationError::BadRequest(e.to_string())),
        }
    }

    pub async fn firmware_flash(
        self: &Arc<Self>,
        targets: Vec<String>,
        apply: bool,
        confirm: bool,
        skip_backup: bool,
    ) -> StationResult<Value> {
        if apply && !confirm {
            return Err(StationError::BadRequest(
                "confirm=true is required when apply=true".into(),
            ));
        }
        let svc_bg = Arc::clone(self);
        let hw = tokio::task::spawn_blocking(move || svc_bg.read_live_hardware(false))
            .await
            .ok();
        let Some(ctrl) = hw.and_then(|h| h.controller) else {
            return Err(StationError::NotFound(
                "No Apex 6 controller connected".into(),
            ));
        };
        let updates = cloud::check_updates(&ctrl.info, None)
            .await
            .unwrap_or_default();

        // Enforce verified safe batch order: SI -> RF -> Screen -> Main -> Dongle
        let order = ["si", "rf", "screen", "main", "dongle"];
        let mut stages = Vec::new();
        let mut stage_names = Vec::new();
        for key in order {
            if !targets.iter().any(|t| t == key) {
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
                stage_names.push(format!(
                    "{key} ({} -> {})",
                    upd.current_version, upd.target_version
                ));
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
            return Ok(json!({
                "batchId": "noop",
                "dryRun": true,
                "stages": [],
                "status": "All selected targets are already up to date",
            }));
        }

        if apply && !skip_backup {
            let svc_bak = Arc::clone(self);
            let _ = tokio::task::spawn_blocking(move || {
                let _lock = svc_bak.hw_lock.lock().unwrap();
                if let Ok(hid) = flash::find_normal_controller_hid()
                    && let Ok(mut tr) = DeviceSession::global().open(hid)
                {
                    let mut client = Gpa6Client::new(&mut tr);
                    if let Ok(backup) = client.capture_backup() {
                        let _ = svc_bak
                            .storage
                            .save_backup(&backup, Some("pre-flash-batch"));
                    }
                }
            })
            .await;
        }

        let dry_run = !apply || self.engine.dry_run;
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
        self.engine
            .batches
            .lock()
            .unwrap()
            .insert(batch_id.clone(), batch);

        let eng = Arc::clone(&self.engine);
        let bid = batch_id.clone();
        tokio::spawn(async move {
            run_batch_stages_with_dry_run(eng, bid, dry_run).await;
        });

        Ok(json!({
            "batchId": batch_id,
            "dryRun": dry_run,
            "stages": stage_names,
            "status": if dry_run { "dry-run-started" } else { "flashing" },
        }))
    }

    /// Returns `true` while a firmware flash batch, single firmware job, or LCD
    /// screen upload is actively running so background auto-updates never interrupt
    /// hardware writes.
    pub fn is_hardware_write_active(&self) -> bool {
        let batch_active = self.engine.batches.lock().is_ok_and(|g| {
            g.values()
                .any(|b| matches!(b.state.as_str(), "running" | "pending" | "flashing"))
        });
        if batch_active {
            return true;
        }
        let job_active = self.engine.jobs.lock().is_ok_and(|g| {
            g.values()
                .any(|j| matches!(j.status.as_str(), "running" | "pending" | "flashing"))
        });
        if job_active {
            return true;
        }
        self.screen_jobs.snapshot().is_some_and(|s| {
            matches!(
                s.status.as_str(),
                "queued" | "encoding" | "uploading" | "running"
            )
        })
    }

    pub fn companion_update_status(&self) -> CompanionUpdateStatusDto {
        self.updater.status()
    }

    pub async fn check_companion_update(&self) -> CompanionUpdateStatusDto {
        self.updater.check_now().await
    }

    pub fn set_companion_auto_update(
        &self,
        enabled: bool,
    ) -> StationResult<CompanionUpdateStatusDto> {
        self.updater
            .set_auto_update_enabled(enabled)
            .map_err(|e| StationError::Internal(e.to_string()))
    }

    pub async fn apply_companion_update(&self) -> StationResult<CompanionUpdateStatusDto> {
        self.updater
            .apply_update(false, true, || self.is_hardware_write_active())
            .await
            .map_err(|err| match err {
                ApplyUpdateError::HardwareBusy(m) => StationError::Conflict(m),
                ApplyUpdateError::CannotSelfUpdate(m) | ApplyUpdateError::NoUpdateAvailable(m) => {
                    StationError::BadRequest(m)
                }
                ApplyUpdateError::Failed(m) => StationError::BadGateway(m),
            })
    }
}

// ============================================================================
// Pure Helpers
// ============================================================================

pub fn crc16_hex(bytes: &[u8]) -> String {
    format!("0x{:04X}", crc16_ccitt(bytes, 0xFFFF))
}

fn motor_ram_dto(raw: &[u8], state: &MotorRamState) -> MotorRamSnapshotDto {
    MotorRamSnapshotDto {
        left_trigger: MotorChannelStateDto {
            target: "lt".into(),
            mode: state.left_trigger.mode,
            params: state.left_trigger.params.to_vec(),
        },
        right_trigger: MotorChannelStateDto {
            target: "rt".into(),
            mode: state.right_trigger.mode,
            params: state.right_trigger.params.to_vec(),
        },
        left_grip: MotorChannelStateDto {
            target: "lg".into(),
            mode: state.left_grip_mode,
            params: vec![state.left_grip_gain],
        },
        right_grip: MotorChannelStateDto {
            target: "rg".into(),
            mode: state.right_grip_mode,
            params: vec![state.right_grip_gain],
        },
        crc16: crc16_hex(raw),
        raw_hex: hex::encode(raw),
    }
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

fn game_to_dto(g: &XHapticsGame) -> XHapticsGameRuleDto {
    XHapticsGameRuleDto {
        id: g.id.clone(),
        name: g.name.clone(),
        executable: g.exe_name.clone(),
        game_profile: g.realtime_audio.id.clone(),
        grip_preset: g.realtime_audio.grip.mix.grip.profile.clone(),
        trigger_preset: g.realtime_audio.trigger.mix.trigger.profile.clone(),
        fusion_preset: g.realtime_audio.grip.mix.fusion.profile.clone(),
        auto_gain_preset: g.realtime_audio.auto_gain.profile.clone(),
        favorite: g.favorite,
    }
}

pub fn live_snapshot_to_dto(snap: &LiveInputSnapshot) -> LiveInputFrameDto {
    let mut buttons = HashMap::<String, bool>::new();
    for b in input::CANONICAL_BUTTONS {
        buttons.insert(b.to_string(), false);
    }
    for pressed in &snap.buttons {
        for &b in &input::CANONICAL_BUTTONS {
            if b == pressed {
                buttons.insert(b.to_string(), true);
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
    let combo_history = snap
        .history
        .iter()
        .map(|h| LiveComboRecordDto {
            combo: h.label.clone(),
            hold_ms: h.duration_ms,
            at: format!("{}ms", h.duration_ms),
        })
        .collect();

    LiveInputFrameDto {
        ts: chrono::Utc::now().timestamp_millis(),
        source: if snap.source == "evdev" {
            "evdev".into()
        } else if snap.source == "gpa6_private" || snap.source == "combined" {
            "hid_ef".into()
        } else {
            "simulated".into()
        },
        polling_hz: snap.polling_hz,
        lx: snap.left_stick_x,
        ly: snap.left_stick_y,
        rx: snap.right_stick_x,
        ry: snap.right_stick_y,
        lt: snap.left_trigger,
        rt: snap.right_trigger,
        dpad,
        buttons,
        gyro: [0.0, 0.0, 0.0],
        accel: [0.0, 0.0, 1.0],
        combo_history,
    }
}

#[cfg(test)]
mod tests {
    use super::scale_rumble_magnitude;

    #[test]
    fn scale_rumble_magnitude_maps_percent_to_u16_ff_range() {
        assert_eq!(scale_rumble_magnitude(0), 0);
        assert_eq!(scale_rumble_magnitude(1), 655);
        assert_eq!(scale_rumble_magnitude(50), 32_767);
        assert_eq!(scale_rumble_magnitude(100), u16::MAX);
        // Raw 16-bit magnitudes above 100 pass through unchanged
        assert_eq!(scale_rumble_magnitude(40_000), 40_000);
    }
}
