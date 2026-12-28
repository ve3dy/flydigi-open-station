//! Native Linux drop-in Flydigi-Engine localhost bridge (`127.0.0.1:18757` HTTP + `127.0.0.1:18758` WebSocket).
//! Speaks the exact protocol consumed by `https://space_station.flydigi.com`.

pub mod dto;
pub mod session;
pub mod station_api;

use crate::error::Result;
use crate::flash::{self, FlashTarget};
use crate::protocol::{ChipModule, cloud};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::json;
use station_api::StationServices;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use uuid::Uuid;

pub const ENGINE_VERSION: &str = "5.0.2.12";
pub const DEFAULT_HTTP_PORT: u16 = 18757;
pub const DEFAULT_WS_PORT: u16 = 18758;
pub const WEB_STUDIO_URL: &str = "https://openflydigi.pages.dev";

pub fn open_url_in_browser(url: &str) {
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open")
            .arg(url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .arg(url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = url;
    }
}

#[derive(Debug, Clone)]
pub struct DaemonConfig {
    pub http_port: u16,
    pub ws_port: u16,
    /// When `true`, firmware upgrade stages download & verify images without flashing live hardware.
    pub dry_run: bool,
    /// Optional explicit path to the built `ui/dist` static bundle.
    pub ui_dir: Option<PathBuf>,
    /// When `true`, periodically checks GitHub Releases and auto-updates writable companion installs.
    pub auto_update: bool,
}

impl Default for DaemonConfig {
    fn default() -> Self {
        Self {
            http_port: DEFAULT_HTTP_PORT,
            ws_port: DEFAULT_WS_PORT,
            dry_run: true,
            ui_dir: None,
            auto_update: true,
        }
    }
}

pub fn resolve_ui_dist_dir(override_dir: Option<PathBuf>) -> Option<PathBuf> {
    if let Some(dir) = override_dir
        && dir.join("index.html").is_file()
    {
        return Some(dir);
    }
    let mut candidates = vec![
        PathBuf::from("ui/dist"),
        PathBuf::from("/usr/share/flydigi-linux/ui"),
    ];
    if let Ok(exe) = std::env::current_exe()
        && let Some(parent) = exe.parent()
    {
        candidates.push(parent.join("ui/dist"));
        candidates.push(parent.join("../ui/dist"));
        candidates.push(parent.join("../../ui/dist"));
    }
    candidates.into_iter().find(|p| p.join("index.html").is_file())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareTargetSpec {
    pub device_code: String,
    pub chip_module: u8,
    pub chip_type: serde_json::Value,
    pub bin_url: String,
    #[serde(default)]
    pub vendor_id: Option<String>,
    #[serde(default)]
    pub product_id: Option<String>,
    #[serde(default)]
    pub timeout_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchStageSpec {
    pub id: serde_json::Value,
    pub kind: String,
    pub firmware: FirmwareTargetSpec,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchChildState {
    pub stage_id: String,
    pub job_id: String,
    pub status: String,
    pub progress: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareBatch {
    pub id: String,
    pub state: String,
    pub revision: u64,
    pub uid: String,
    pub next_stage: usize,
    pub stages: Vec<BatchStageSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub child: Option<BatchChildState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SingleJob {
    pub id: String,
    pub uid: String,
    pub stream_url: String,
    pub status: String,
    pub progress: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<serde_json::Value>,
}

pub struct EngineState {
    pub instance_id: String,
    pub access_token: String,
    pub dry_run: bool,
    pub tickets: Mutex<HashMap<String, String>>,
    pub leases: Mutex<HashMap<String, String>>, // uid -> leaseId
    pub batches: Mutex<HashMap<String, FirmwareBatch>>,
    pub jobs: Mutex<HashMap<String, SingleJob>>,
    pub batch_tx: broadcast::Sender<serde_json::Value>,
    pub job_tx: broadcast::Sender<(String, serde_json::Value)>,
    pub status_tx: broadcast::Sender<serde_json::Value>,
}

impl EngineState {
    pub fn new(dry_run: bool) -> Arc<Self> {
        let (batch_tx, _) = broadcast::channel(128);
        let (job_tx, _) = broadcast::channel(128);
        let (status_tx, _) = broadcast::channel(64);
        Arc::new(Self {
            instance_id: Uuid::new_v4().to_string(),
            access_token: Uuid::new_v4().to_string(),
            dry_run,
            tickets: Mutex::new(HashMap::new()),
            leases: Mutex::new(HashMap::new()),
            batches: Mutex::new(HashMap::new()),
            jobs: Mutex::new(HashMap::new()),
            batch_tx,
            job_tx,
            status_tx,
        })
    }

    fn verify_bearer(&self, headers: &HeaderMap) -> bool {
        let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) else {
            return false;
        };
        auth.strip_prefix("Bearer ")
            .is_some_and(|tok| tok == self.access_token)
    }
}

pub fn build_http_router(state: Arc<EngineState>) -> Router {
    let station = Arc::new(StationServices::new(Arc::clone(&state)));
    build_full_router(state, station, resolve_ui_dist_dir(None))
}

pub fn build_full_router(
    state: Arc<EngineState>,
    station: Arc<StationServices>,
    ui_dir: Option<PathBuf>,
) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(Any)
        .allow_private_network(true);

    let engine_router = Router::new()
        .route("/health", get(handle_health))
        .route("/api/engine/version", get(handle_version))
        .route("/api/engine/ws-ticket", post(handle_ws_ticket))
        .route(
            "/api/device/controller/owner/acquire",
            post(handle_owner_acquire),
        )
        .route(
            "/api/device/controller/owner/renew",
            post(handle_owner_renew),
        )
        .route(
            "/api/device/controller/owner/release",
            post(handle_owner_release),
        )
        .route(
            "/api/firmware/batches",
            post(handle_create_batch).get(handle_list_batches),
        )
        .route("/api/firmware/batches/{id}", get(handle_get_batch))
        .route(
            "/api/firmware/batches/{id}/start",
            post(handle_start_batch),
        )
        .route(
            "/api/firmware/batches/{id}/cancel",
            post(handle_cancel_batch),
        )
        .route("/api/firmware/upgrade", post(handle_single_upgrade))
        // Also expose WS routes here for tests / single-port clients
        .route("/api/engine/status/stream", get(handle_ws_status))
        .route("/api/firmware/batches/{id}/stream", get(handle_ws_batch))
        .route("/api/firmware/upgrade/{id}/stream", get(handle_ws_job))
        .with_state(state);

    let mut router = engine_router
        .merge(station_api::build_station_router(station))
        .route(
            "/api/{*rest}",
            axum::routing::any(|| async {
                (
                    axum::http::StatusCode::NOT_FOUND,
                    axum::Json(serde_json::json!({ "error": "API endpoint not found" })),
                )
            }),
        )
        .layer(cors);

    if let Some(dir) = ui_dir {
        let index = dir.join("index.html");
        let serve = ServeDir::new(dir).fallback(ServeFile::new(index));
        router = router.fallback_service(serve);
    }

    router
}

pub fn build_ws_router(state: Arc<EngineState>) -> Router {
    Router::new()
        .route("/api/engine/status/stream", get(handle_ws_status))
        .route("/api/firmware/batches/{id}/stream", get(handle_ws_batch))
        .route("/api/firmware/upgrade/{id}/stream", get(handle_ws_job))
        .with_state(state)
}

pub async fn run_daemon(cfg: DaemonConfig) -> Result<()> {
    run_daemon_with_ready(cfg, || {}).await
}

async fn bind_listener(addr: SocketAddr, retry_after_update: bool) -> std::io::Result<tokio::net::TcpListener> {
    let attempts = if retry_after_update { 30 } else { 1 };
    let mut last_err = None;
    for i in 0..attempts {
        match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => return Ok(l),
            Err(err)
                if retry_after_update
                    && err.kind() == std::io::ErrorKind::AddrInUse
                    && i + 1 < attempts =>
            {
                last_err = Some(err);
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            Err(err) => return Err(err),
        }
    }
    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::AddrInUse, "address already in use")
    }))
}

pub async fn run_daemon_with_ready<F>(cfg: DaemonConfig, on_ready: F) -> Result<()>
where
    F: FnOnce(),
{
    let retry_bind = crate::updater::is_after_update_restart();
    let http_addr = SocketAddr::from(([127, 0, 0, 1], cfg.http_port));
    let ws_addr = SocketAddr::from(([127, 0, 0, 1], cfg.ws_port));

    let http_listener = bind_listener(http_addr, retry_bind).await?;
    let ws_listener = bind_listener(ws_addr, retry_bind).await?;

    let state = EngineState::new(cfg.dry_run);
    let station = Arc::new(StationServices::with_auto_update(
        Arc::clone(&state),
        cfg.auto_update,
    ));
    let mut restart_rx = station.updater.subscribe_restart();

    // Pre-warm live HID hardware snapshot in the background once listeners are bound
    // so AddrInUse fails immediately and HTTP/WS serving starts without delay.
    let warm = Arc::clone(&station);
    tokio::task::spawn_blocking(move || warm.warm_cache());

    if cfg.auto_update {
        let station_for_busy = Arc::clone(&station);
        Arc::clone(&station.updater).spawn_background_loop(Arc::new(move || {
            station_for_busy.is_hardware_write_active()
        }));
    }

    let ui_dir = resolve_ui_dist_dir(cfg.ui_dir.clone());

    println!(
        "Flydigi Open Station v{} (Engine bridge v{}) listening on http://{http_addr} and ws://{ws_addr} (dry_run={}, auto_update={})",
        station_api::DAEMON_CRATE_VERSION,
        ENGINE_VERSION,
        cfg.dry_run,
        cfg.auto_update
    );
    if let Some(dir) = &ui_dir {
        println!(
            "Web UI active at http://{http_addr}/ (serving {})",
            dir.display()
        );
    } else {
        println!(
            "Web studio ready at {WEB_STUDIO_URL} (connects automatically to http://{http_addr})"
        );
    }
    println!("Space Station 5 compatibility bridge ready.");

    let http_app = build_full_router(Arc::clone(&state), Arc::clone(&station), ui_dir);
    let ws_app = build_ws_router(state);

    on_ready();

    let mut restart_version: Option<String> = None;
    {
        let http_server = axum::serve(http_listener, http_app);
        let ws_server = axum::serve(ws_listener, ws_app);
        tokio::select! {
            res = http_server => { res?; }
            res = ws_server => { res?; }
            _ = tokio::signal::ctrl_c() => {
                println!("Shutting down Flydigi Open Station daemon.");
            }
            changed = restart_rx.changed() => {
                if changed.is_ok() {
                    restart_version = restart_rx.borrow().clone();
                }
            }
        }
    }

    if let Some(ver) = restart_version {
        println!("Restarting Flydigi Open Station companion into v{ver}...");
        station.updater.restart_current_process()?;
    }
    Ok(())
}

async fn handle_health() -> impl IntoResponse {
    Json(json!({ "status": "ok" }))
}

async fn handle_version(State(st): State<Arc<EngineState>>) -> impl IntoResponse {
    Json(json!({
        "protocolVersion": 1,
        "version": ENGINE_VERSION,
        "engineProductVersion": ENGINE_VERSION,
        "state": "running",
        "accessToken": st.access_token,
        "capabilities": [
            "firmware.upgrade",
            "firmware.batch",
            "controller.owner",
            "screen.upload",
            "xhaptics.status",
            "xhaptics.session",
            "xhaptics.game-list",
            "xhaptics.ui",
            "realtime-audio-single-config-v1",
            "realtime-audio-game-session-v1"
        ],
        "engine": {
            "version": ENGINE_VERSION,
            "instanceId": st.instance_id
        },
        "session": {
            "id": st.instance_id
        }
    }))
}

#[derive(Deserialize)]
struct WsTicketReq {
    path: String,
}

async fn handle_ws_ticket(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<WsTicketReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let ticket = Uuid::new_v4().to_string();
    st.tickets.lock().unwrap().insert(ticket.clone(), req.path);
    Json(json!({ "ticket": ticket, "expiresInSeconds": 60 })).into_response()
}

#[derive(Deserialize)]
struct OwnerAcquireReq {
    uid: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OwnerLeaseReq {
    uid: String,
    lease_id: String,
}

async fn handle_owner_acquire(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<OwnerAcquireReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let lease_id = Uuid::new_v4().to_string();
    st.leases
        .lock()
        .unwrap()
        .insert(req.uid, lease_id.clone());
    Json(json!({ "leaseId": lease_id })).into_response()
}

async fn handle_owner_renew(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<OwnerLeaseReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let ok = st
        .leases
        .lock()
        .unwrap()
        .get(&req.uid)
        .is_some_and(|cur| cur == &req.lease_id);
    if ok {
        Json(json!({ "uid": req.uid, "leaseId": req.lease_id })).into_response()
    } else {
        (
            StatusCode::CONFLICT,
            Json(json!({ "code": "controller.owner.lease-expired", "message": "Lease not held" })),
        )
            .into_response()
    }
}

async fn handle_owner_release(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<OwnerLeaseReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let mut leases = st.leases.lock().unwrap();
    if leases.get(&req.uid).is_some_and(|cur| cur == &req.lease_id) {
        leases.remove(&req.uid);
    }
    Json(json!({ "released": true })).into_response()
}

#[derive(Deserialize)]
struct CreateBatchReq {
    uid: String,
    stages: Vec<BatchStageSpec>,
}

async fn handle_create_batch(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<CreateBatchReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    if req.uid.is_empty() || req.stages.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "code": "firmware.batch.invalid-request", "message": "uid and stages required" })),
        )
            .into_response();
    }
    let batch = FirmwareBatch {
        id: format!("firmware-batch-{}", Uuid::new_v4()),
        state: "ready".into(),
        revision: 1,
        uid: req.uid,
        next_stage: 0,
        stages: req.stages,
        progress: Some(0.0),
        child: None,
        error: None,
    };
    st.batches
        .lock()
        .unwrap()
        .insert(batch.id.clone(), batch.clone());
    Json(json!({ "batch": batch })).into_response()
}

#[derive(Deserialize)]
struct ListBatchesQuery {
    uid: Option<String>,
}

async fn handle_list_batches(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Query(q): Query<ListBatchesQuery>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let batches: Vec<FirmwareBatch> = st
        .batches
        .lock()
        .unwrap()
        .values()
        .filter(|b| q.uid.as_ref().is_none_or(|u| &b.uid == u))
        .cloned()
        .collect();
    Json(json!({ "batches": batches })).into_response()
}

async fn handle_get_batch(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    match st.batches.lock().unwrap().get(&id).cloned() {
        Some(batch) => Json(json!({ "batch": batch })).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(json!({ "code": "firmware.batch.not-found", "message": "Batch not found" })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartBatchReq {
    revision: u64,
    lease_id: String,
}

async fn handle_start_batch(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<StartBatchReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let batch = {
        let mut guard = st.batches.lock().unwrap();
        let Some(b) = guard.get_mut(&id) else {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({ "code": "firmware.batch.not-found", "message": "Batch not found" })),
            )
                .into_response();
        };
        if b.revision != req.revision {
            return (
                StatusCode::CONFLICT,
                Json(json!({ "code": "firmware.batch.stale-revision", "message": "Stale revision" })),
            )
                .into_response();
        }
        if b.state != "ready" {
            return (
                StatusCode::CONFLICT,
                Json(json!({ "code": "firmware.batch.not-startable", "message": "Not ready" })),
            )
                .into_response();
        }
        let _ = &req.lease_id;
        b.state = "running".into();
        b.revision += 1;
        b.clone()
    };

    let _ = st.batch_tx.send(json!({
        "id": batch.id,
        "state": batch.state,
        "revision": batch.revision,
        "uid": batch.uid,
        "nextStage": batch.next_stage,
        "stages": batch.stages,
        "progress": 0.0,
        "snapshot": false
    }));

    let st_bg = Arc::clone(&st);
    let batch_id = batch.id.clone();
    tokio::spawn(async move {
        run_batch_stages(st_bg, batch_id).await;
    });

    Json(json!({ "batch": batch })).into_response()
}

#[derive(Deserialize)]
struct CancelBatchReq {
    revision: u64,
}

async fn handle_cancel_batch(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<CancelBatchReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let mut guard = st.batches.lock().unwrap();
    let Some(b) = guard.get_mut(&id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "code": "firmware.batch.not-found", "message": "Batch not found" })),
        )
            .into_response();
    };
    let _ = req.revision;
    b.state = "cancelled".into();
    b.revision += 1;
    let snap = b.clone();
    drop(guard);
    let _ = st.batch_tx.send(serde_json::to_value(&snap).unwrap());
    Json(json!({ "batch": snap })).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SingleUpgradeReq {
    uid: String,
    device_code: String,
    chip_module: u8,
    chip_type: serde_json::Value,
    bin_url: String,
    lease_id: String,
}

async fn handle_single_upgrade(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Json(req): Json<SingleUpgradeReq>,
) -> Response {
    if !st.verify_bearer(&headers) {
        return unauthorized();
    }
    let _ = (&req.device_code, &req.chip_type, &req.lease_id);
    let id = format!("fw-job-{}", Uuid::new_v4());
    let job = SingleJob {
        id: id.clone(),
        uid: req.uid,
        stream_url: format!("/api/firmware/upgrade/{id}/stream"),
        status: "running".into(),
        progress: 0.0,
        error: None,
    };
    st.jobs.lock().unwrap().insert(id.clone(), job.clone());

    let st_bg = Arc::clone(&st);
    let chip_module = req.chip_module;
    let bin_url = req.bin_url;
    tokio::spawn(async move {
        let st_cb = Arc::clone(&st_bg);
        let id_cb = id.clone();
        let outcome = run_single_stage(&st_bg, chip_module, &bin_url, false, move |pct| {
            let _ = st_cb
                .job_tx
                .send((id_cb.clone(), json!({ "status": "running", "progress": pct })));
        })
        .await;
        let frame = match outcome {
            Ok(_) => json!({ "status": "completed", "progress": 100.0 }),
            Err(e) => json!({
                "status": "failed",
                "progress": 0.0,
                "error": { "code": "firmware.upgrade.failed", "message": e }
            }),
        };
        let _ = st_bg.job_tx.send((id, frame));
    });

    Json(json!({ "job": job })).into_response()
}

pub(crate) async fn run_batch_stages(st: Arc<EngineState>, batch_id: String) {
    run_batch_stages_with_dry_run(st, batch_id, false).await;
}

pub(crate) async fn run_batch_stages_with_dry_run(
    st: Arc<EngineState>,
    batch_id: String,
    force_dry_run: bool,
) {
    let stages = {
        let guard = st.batches.lock().unwrap();
        match guard.get(&batch_id) {
            Some(b) => b.stages.clone(),
            None => return,
        }
    };

    for (idx, stage) in stages.iter().enumerate() {
        let stage_id = match &stage.id {
            serde_json::Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        let job_id = format!("stage-job-{}", Uuid::new_v4());
        let st_cb = Arc::clone(&st);
        let b_id = batch_id.clone();
        let s_id = stage_id.clone();
        let j_id = job_id.clone();

        let res = run_single_stage(&st, stage.firmware.chip_module, &stage.firmware.bin_url, force_dry_run, move |pct| {
            let mut guard = st_cb.batches.lock().unwrap();
            if let Some(b) = guard.get_mut(&b_id) {
                b.next_stage = idx;
                b.revision += 1;
                b.progress = Some(pct);
                b.child = Some(BatchChildState {
                    stage_id: s_id.clone(),
                    job_id: j_id.clone(),
                    status: "running".into(),
                    progress: pct,
                });
                let _ = st_cb.batch_tx.send(serde_json::to_value(&*b).unwrap());
            }
        })
        .await;

        if let Err(err_msg) = res {
            let mut guard = st.batches.lock().unwrap();
            if let Some(b) = guard.get_mut(&batch_id) {
                b.state = "failed".into();
                b.revision += 1;
                b.error = Some(json!({ "code": "firmware.batch.child-failed", "message": err_msg }));
                let _ = st.batch_tx.send(serde_json::to_value(&*b).unwrap());
            }
            return;
        }
    }

    let mut guard = st.batches.lock().unwrap();
    if let Some(b) = guard.get_mut(&batch_id) {
        b.state = "completed".into();
        b.next_stage = stages.len();
        b.progress = Some(100.0);
        b.revision += 1;
        let _ = st.batch_tx.send(serde_json::to_value(&*b).unwrap());
    }
}

async fn run_single_stage<F: Fn(f64) + Send + 'static>(
    st: &Arc<EngineState>,
    chip_module: u8,
    bin_url: &str,
    force_dry_run: bool,
    on_progress: F,
) -> std::result::Result<String, String> {
    let module = ChipModule::from_u8(chip_module)
        .ok_or_else(|| format!("unsupported chipModule {chip_module}"))?;
    let target = FlashTarget::from_module(module)
        .ok_or_else(|| format!("chipModule {module:?} is not yet supported by daemon flasher"))?;

    let image = cloud::download_firmware(bin_url)
        .await
        .map_err(|e| format!("download failed: {e}"))?;
    let file_name = bin_url.rsplit('/').next().map(|s| s.to_string());

    if st.dry_run || force_dry_run {
        let summary = flash::verify_image_for_target(target, &image, file_name.as_deref())
            .map_err(|e| e.to_string())?;
        on_progress(50.0);
        on_progress(100.0);
        return Ok(format!("[dry-run] {}", summary.detail));
    }

    tokio::task::spawn_blocking(move || {
        flash::execute_live_flash(target, &image, file_name.as_deref(), |pct, _msg| {
            on_progress(pct);
        })
    })
    .await
    .map_err(|e| format!("flash task panicked: {e}"))?
    .map_err(|e| e.to_string())
}

fn validate_ws_protocol(headers: &HeaderMap, st: &EngineState) -> bool {
    let Some(proto) = headers
        .get("sec-websocket-protocol")
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    for token in proto.split(',').map(str::trim) {
        if let Some(ticket) = token.strip_prefix("gpa6.ticket.")
            && st.tickets.lock().unwrap().remove(ticket).is_some()
        {
            return true;
        }
    }
    false
}

async fn handle_ws_status(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    if !validate_ws_protocol(&headers, &st) {
        return unauthorized();
    }
    ws.protocols(["gpa6.v1"])
        .on_upgrade(move |socket| serve_status_ws(socket, st))
}

async fn serve_status_ws(mut socket: WebSocket, st: Arc<EngineState>) {
    let snapshot = json!({
        "type": "engine.status.snapshot",
        "event_id": Uuid::new_v4().to_string(),
        "payload": {
            "status": "running",
            "engine": {
                "version": ENGINE_VERSION,
                "instanceId": st.instance_id
            }
        }
    });
    let _ = socket.send(Message::Text(snapshot.to_string().into())).await;
    let mut rx = st.status_tx.subscribe();
    loop {
        tokio::select! {
            Ok(ev) = rx.recv() => {
                if socket.send(Message::Text(ev.to_string().into())).await.is_err() {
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

async fn handle_ws_batch(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    ws: WebSocketUpgrade,
) -> Response {
    if !validate_ws_protocol(&headers, &st) {
        return unauthorized();
    }
    ws.protocols(["gpa6.v1"])
        .on_upgrade(move |socket| serve_batch_ws(socket, st, id))
}

async fn serve_batch_ws(mut socket: WebSocket, st: Arc<EngineState>, id: String) {
    let initial = st.batches.lock().unwrap().get(&id).cloned();
    if let Some(batch) = initial {
        let mut v = serde_json::to_value(&batch).unwrap();
        if let Some(obj) = v.as_object_mut() {
            obj.insert("snapshot".into(), json!(true));
        }
        let _ = socket.send(Message::Text(v.to_string().into())).await;
    }
    let mut rx = st.batch_tx.subscribe();
    loop {
        tokio::select! {
            Ok(ev) = rx.recv() => {
                if ev.get("id").and_then(|v| v.as_str()) == Some(id.as_str())
                    && socket.send(Message::Text(ev.to_string().into())).await.is_err()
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

async fn handle_ws_job(
    State(st): State<Arc<EngineState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    ws: WebSocketUpgrade,
) -> Response {
    if !validate_ws_protocol(&headers, &st) {
        return unauthorized();
    }
    ws.protocols(["gpa6.v1"])
        .on_upgrade(move |socket| serve_job_ws(socket, st, id))
}

async fn serve_job_ws(mut socket: WebSocket, st: Arc<EngineState>, id: String) {
    let mut rx = st.job_tx.subscribe();
    loop {
        tokio::select! {
            Ok((job_id, ev)) = rx.recv() => {
                if job_id == id && socket.send(Message::Text(ev.to_string().into())).await.is_err() {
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

fn unauthorized() -> Response {
    let mut resp = (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "code": "engine.auth.token-invalid", "message": "Invalid or missing token" })),
    )
        .into_response();
    resp.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    resp
}
