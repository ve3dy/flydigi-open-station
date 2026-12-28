//! Thin, typed, cross-platform Axum HTTP & WebSocket adapter for `/api/station/*`.
//!
//! All hardware orchestration, HID session locking, caching, and DTO assembly live in
//! `crate::daemon::session::StationServices`.

pub use crate::daemon::session::{DAEMON_CRATE_VERSION, StationServices};
pub use crate::flash::screen_job::ScreenJobState;

use crate::daemon::dto::ApiErrorDto;
use crate::daemon::session::{StationError, StationResult, live_snapshot_to_dto};
use crate::flash::screen_job::ScreenPreviewParams;
use crate::protocol::station_codec::{UiGlobalConfig, UiLightingConfig, UiMappingConfig};
use crate::xhaptics::XHapticsState;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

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
        // Companion Auto-Update
        .route(
            "/api/station/companion/update",
            get(handle_companion_update_status),
        )
        .route(
            "/api/station/companion/update/check",
            post(handle_companion_update_check),
        )
        .route(
            "/api/station/companion/update/apply",
            post(handle_companion_update_apply),
        )
        .route(
            "/api/station/companion/update/settings",
            put(handle_companion_update_settings),
        )
        .with_state(svc)
}

fn err_resp(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiErrorDto::new(msg))).into_response()
}

fn into_http<T: Serialize>(res: StationResult<T>) -> Response {
    match res {
        Ok(val) => Json(val).into_response(),
        Err(StationError::BadRequest(m)) => err_resp(StatusCode::BAD_REQUEST, m),
        Err(StationError::Conflict(m)) => err_resp(StatusCode::CONFLICT, m),
        Err(StationError::Forbidden(m)) => err_resp(StatusCode::FORBIDDEN, m),
        Err(StationError::NotFound(m)) => err_resp(StatusCode::NOT_FOUND, m),
        Err(StationError::BadGateway(m)) => err_resp(StatusCode::BAD_GATEWAY, m),
        Err(StationError::Internal(m)) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, m),
    }
}

// ============================================================================
// Handlers: Overview & Controller Config
// ============================================================================

async fn handle_overview(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_overview(false).await)
}

async fn handle_refresh(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_overview(true).await)
}

async fn handle_get_global(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_global().await)
}

async fn handle_put_global(
    State(svc): State<Arc<StationServices>>,
    Json(cfg): Json<UiGlobalConfig>,
) -> Response {
    into_http(svc.put_global(cfg).await)
}

#[derive(Deserialize)]
struct SwitchSlotReq {
    slot: u8,
}

async fn handle_switch_slot(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<SwitchSlotReq>,
) -> Response {
    into_http(svc.switch_slot(req.slot).await)
}

async fn handle_save_flash(State(svc): State<Arc<StationServices>>) -> Response {
    into_http(svc.save_flash().await)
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
    into_http(svc.reset_controller(req.scope, req.confirm).await)
}

#[derive(Deserialize)]
struct TakeoverReq {
    enabled: bool,
}

async fn handle_takeover(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<TakeoverReq>,
) -> Response {
    into_http(svc.set_takeover(req.enabled).await)
}

async fn handle_get_mapping(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_mapping().await)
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
    into_http(svc.put_mapping(req.mapping, req.save_to_flash).await)
}

async fn handle_macro_record_start(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.macro_record_start().await)
}

async fn handle_macro_record_stop(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.macro_record_stop().await)
}

async fn handle_get_lighting(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_lighting().await)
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
    into_http(svc.put_lighting(req.lighting, req.save_to_flash).await)
}

async fn handle_get_motors(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.get_motors().await)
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
    into_http(
        svc.set_motor(req.area, req.target, req.mode, req.params, req.scene_id)
            .await,
    )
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
    into_http(
        svc.rumble(
            req.left_grip,
            req.right_grip,
            req.left_trigger,
            req.right_trigger,
            req.duration_ms,
        )
        .await,
    )
}

// ============================================================================
// Handlers: Profiles & Backups
// ============================================================================

async fn handle_list_profiles(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.list_profiles())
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
    into_http(
        svc.create_profile(req.name, req.notes, req.capture_from_device)
            .await,
    )
}

async fn handle_delete_profile(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    into_http(svc.delete_profile(&id))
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
    into_http(svc.apply_profile(&id, body.save_to_flash).await)
}

async fn handle_import_profile(
    State(svc): State<Arc<StationServices>>,
    Json(payload): Json<Value>,
) -> Response {
    into_http(svc.import_profile(payload))
}

async fn handle_export_profile(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    Json(svc.export_profile(id)).into_response()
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
    into_http(svc.capture_backup(req.label).await)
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
    into_http(svc.restore_backup(&id, req.save_to_flash).await)
}

// ============================================================================
// Handlers: Apex 6 160x80 LCD Screen Studio
// ============================================================================

async fn handle_screen_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.screen_status().await)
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

async fn handle_screen_stock_archive(
    State(svc): State<Arc<StationServices>>,
    body: Option<Json<StockScreenArchiveReq>>,
) -> Response {
    let req = body.map(|Json(v)| v).unwrap_or(StockScreenArchiveReq {
        device_id: None,
        force: false,
    });
    into_http(svc.screen_stock_archive(req.device_id, req.force).await)
}

async fn handle_screen_stock_preview(
    State(svc): State<Arc<StationServices>>,
    Query(q): Query<StockScreenPreviewQuery>,
) -> Response {
    into_http(svc.screen_stock_preview(q.device_id).await)
}

#[derive(Deserialize)]
struct ScreenToggleReq {
    enabled: bool,
}

async fn handle_screen_toggle(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<ScreenToggleReq>,
) -> Response {
    into_http(svc.screen_toggle(req.enabled).await)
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

async fn handle_screen_preview(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<ScreenPreviewReq>,
) -> Response {
    let params = ScreenPreviewParams {
        image_base64: req.image_base64,
        crop_x: req.crop_x,
        crop_y: req.crop_y,
        zoom: req.zoom,
        fps: req.fps,
        max_frames: req.max_frames.unwrap_or(0),
    };
    into_http(svc.screen_preview(&params))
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
    into_http(
        svc.screen_upload(
            req.image_base64,
            req.catalog_id,
            req.crop_x,
            req.crop_y,
            req.zoom,
            req.fps,
            req.max_frames,
            req.restore_default,
            req.device_id,
        )
        .await,
    )
}

async fn handle_screen_cancel(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.screen_cancel())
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
    into_http(
        svc.engine_screen_upload(req.frames, req.frame_interval, req.is_restore_default)
            .await,
    )
}

// ============================================================================
// Handlers: CD2 Charging Dock (37d7:6001)
// ============================================================================

async fn handle_dock_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.dock_status().await)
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
    into_http(
        svc.dock_settings(
            req.smart_start_stop,
            req.lighting_sync,
            req.lights_off_with_system,
            req.battery_animation,
            req.brightness,
        )
        .await,
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StockDockArchiveReq {
    #[serde(default)]
    device_type: Option<u8>,
    #[serde(default)]
    force: bool,
}

async fn handle_dock_stock_archive(
    State(svc): State<Arc<StationServices>>,
    body: Option<Json<StockDockArchiveReq>>,
) -> Response {
    let req = body.map(|Json(v)| v).unwrap_or(StockDockArchiveReq {
        device_type: None,
        force: false,
    });
    into_http(svc.dock_stock_archive(req.device_type, req.force).await)
}

async fn handle_dock_presets(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.dock_presets().await)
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
    into_http(
        svc.dock_matrix_upload(
            req.preset_id,
            req.frames,
            req.frame_interval_ms,
            req.image_base64,
            req.fps,
            req.restore_default,
            req.device_type,
        )
        .await,
    )
}

// ============================================================================
// Handlers: X-Haptics Studio (Audio DSP & UDP Racing Telemetry)
// ============================================================================

async fn handle_xhaptics_status(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.build_xhaptics_status_dto())
}

async fn handle_xhaptics_profiles(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(svc.xhaptics_profiles())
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
    Json(svc.patch_xhaptics_config(
        patch.mode,
        patch.audio_source,
        patch.game_profile,
        patch.auto_gain_preset,
        patch.fusion_preset,
        patch.grip_preset,
        patch.trigger_preset,
        patch.voice_vad_preset,
        patch.grip_gain,
        patch.trigger_gain,
        patch.udp_port,
        patch.racing_style,
    ))
    .into_response()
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
    into_http(svc.xhaptics_control(&req.action, req.mode.as_deref()).await)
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
    into_http(svc.xhaptics_upsert_game(
        req.id,
        req.name,
        req.executable,
        req.grip_preset,
        req.trigger_preset,
        req.fusion_preset,
        req.auto_gain_preset,
        req.favorite,
    ))
}

async fn handle_xhaptics_delete_game(
    State(svc): State<Arc<StationServices>>,
    Path(id): Path<String>,
) -> Response {
    into_http(svc.xhaptics_delete_game(&id))
}

async fn handle_engine_xhaptics_readiness(
    State(svc): State<Arc<StationServices>>,
) -> impl IntoResponse {
    Json(svc.engine_xhaptics_readiness())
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
    into_http(svc.calibration_start(req.kind).await)
}

async fn handle_calibration_stop(State(svc): State<Arc<StationServices>>) -> Response {
    into_http(svc.calibration_stop().await)
}

async fn handle_raw_ram(State(svc): State<Arc<StationServices>>) -> impl IntoResponse {
    Json(json!({ "blocks": svc.raw_ram().await }))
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
    into_http(
        svc.raw_command(&req.cmd_hex, &req.payload_hex, req.allow_write)
            .await,
    )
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
                let frame = live_snapshot_to_dto(&snap);
                if let Ok(text) = serde_json::to_string(&frame)
                    && socket.send(Message::Text(text.into())).await.is_err()
                {
                    break;
                }
            }
            _ = tick.tick() => {
                let snap = svc.input.snapshot();
                let frame = live_snapshot_to_dto(&snap);
                if let Ok(text) = serde_json::to_string(&frame)
                    && socket.send(Message::Text(text.into())).await.is_err()
                {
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
    into_http(svc.firmware_check(q.dongle_version).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyFirmwareReq {
    target: String,
    #[serde(default)]
    bin_url: Option<String>,
}

async fn handle_firmware_verify(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<VerifyFirmwareReq>,
) -> Response {
    into_http(svc.firmware_verify(&req.target, req.bin_url).await)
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
    into_http(
        svc.firmware_flash(req.targets, req.apply, req.confirm, req.skip_backup)
            .await,
    )
}

// ============================================================================
// Handlers: Companion Auto-Update
// ============================================================================

async fn handle_companion_update_status(
    State(svc): State<Arc<StationServices>>,
) -> impl IntoResponse {
    Json(svc.companion_update_status())
}

async fn handle_companion_update_check(
    State(svc): State<Arc<StationServices>>,
) -> impl IntoResponse {
    Json(svc.check_companion_update().await)
}

async fn handle_companion_update_apply(
    State(svc): State<Arc<StationServices>>,
) -> Response {
    into_http(svc.apply_companion_update().await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompanionUpdateSettingsReq {
    auto_update_enabled: bool,
}

async fn handle_companion_update_settings(
    State(svc): State<Arc<StationServices>>,
    Json(req): Json<CompanionUpdateSettingsReq>,
) -> Response {
    into_http(svc.set_companion_auto_update(req.auto_update_enabled))
}
