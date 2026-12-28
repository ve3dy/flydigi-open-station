use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use flydigi_linux::daemon::station_api::StationServices;
use flydigi_linux::daemon::{EngineState, build_full_router};
use flydigi_linux::protocol::dock::{DOCK_LED_COUNT, DockLedMode};
use flydigi_linux::protocol::screen::{
    SCREEN_FRAME_BYTES, SCREEN_PIXEL_COUNT, encode_rgba_to_lvgl_rgb565,
};
use flydigi_linux::storage::StorageManager;
use image::{ImageBuffer, Rgba};
use std::io::Cursor;
use std::sync::Arc;

async fn spawn_station_server() -> (String, tempfile_dir::TempDirGuard) {
    let temp = tempfile_dir::TempDirGuard::new("flydigi_station_api_test");
    let engine = EngineState::new(true);
    let station = Arc::new(StationServices::with_storage_dir(
        Arc::clone(&engine),
        temp.path.clone(),
    ));
    let ui_dir = std::path::PathBuf::from("ui/dist");
    let ui_opt = if ui_dir.join("index.html").is_file() {
        Some(ui_dir)
    } else {
        None
    };
    let app = build_full_router(engine, station, ui_opt);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), temp)
}

mod tempfile_dir {
    use std::path::PathBuf;
    pub struct TempDirGuard {
        pub path: PathBuf,
    }
    impl TempDirGuard {
        pub fn new(prefix: &str) -> Self {
            let p = std::env::temp_dir().join(format!("{prefix}_{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&p).unwrap();
            Self { path: p }
        }
    }
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

#[tokio::test]
async fn station_api_core_endpoints_and_ui_serving() {
    let (base, _tmp) = spawn_station_server().await;
    let client = reqwest::Client::new();

    // 1. Overview & Engine health
    let health: serde_json::Value = client
        .get(format!("{base}/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health["status"], "ok");

    let ov: serde_json::Value = client
        .get(format!("{base}/api/station/overview"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ov["dryRun"], true);
    assert!(ov["hidInterfaces"].is_array());
    assert!(ov["xhaptics"].is_object());

    // 2. Profiles CRUD + SS5 Export
    let created: serde_json::Value = client
        .post(format!("{base}/api/station/profiles"))
        .json(&serde_json::json!({
            "name": "Apex Test Slot",
            "notes": "Integration smoke profile",
            "captureFromDevice": false
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let prof_id = created["id"].as_str().unwrap().to_string();
    assert!(!prof_id.is_empty());

    let listed: serde_json::Value = client
        .get(format!("{base}/api/station/profiles"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(listed["profiles"].as_array().unwrap().len(), 1);

    let exported: serde_json::Value = client
        .get(format!("{base}/api/station/profiles/{prof_id}/export"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(exported["format"], "gpa6-pc-local-export");

    // 3. Dock 162-LED Presets
    let dock_presets: serde_json::Value = client
        .get(format!("{base}/api/station/dock/presets"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(dock_presets["coords"].as_array().unwrap().len(), 162);
    assert!(dock_presets["presets"].as_array().unwrap().len() >= 8);

    // 4. X-Haptics Catalog & Status
    let xh_prof: serde_json::Value = client
        .get(format!("{base}/api/station/xhaptics/profiles"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(!xh_prof["gripDsp"].as_array().unwrap().is_empty());
    assert!(!xh_prof["triggerDsp"].as_array().unwrap().is_empty());
    assert!(!xh_prof["fusionDsp"].as_array().unwrap().is_empty());

    // 5. Screen 160x80 RGB565 Preview encoder
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_pixel(32, 16, Rgba([29, 78, 216, 255]));
    let mut png_bytes = Cursor::new(Vec::new());
    img.write_to(&mut png_bytes, image::ImageFormat::Png)
        .unwrap();
    let b64 = B64.encode(png_bytes.into_inner());
    let preview: serde_json::Value = client
        .post(format!("{base}/api/station/screen/preview"))
        .json(&serde_json::json!({
            "imageBase64": b64,
            "zoom": 1.0,
            "fps": 25
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(preview["width"], 160);
    assert_eq!(preview["height"], 80);
    assert_eq!(preview["frameCount"], 1);
    assert_eq!(preview["totalBytes"], 25_604);

    // 6. Static UI index.html serving (when ui/dist exists)
    if std::path::Path::new("ui/dist/index.html").is_file() {
        let html = client
            .get(format!("{base}/"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(html.contains("Flydigi Open Station"));
    }
}

fn pb_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let mut b = (v & 0x7F) as u8;
        v >>= 7;
        if v != 0 {
            b |= 0x80;
        }
        out.push(b);
        if v == 0 {
            break;
        }
    }
}

fn pb_bytes(out: &mut Vec<u8>, field: u64, data: &[u8]) {
    pb_varint(out, (field << 3) | 2);
    pb_varint(out, data.len() as u64);
    out.extend_from_slice(data);
}

fn pb_u32(out: &mut Vec<u8>, field: u64, v: u64) {
    pb_varint(out, field << 3);
    pb_varint(out, v);
}

fn sample_dock_dat(frames: usize) -> Vec<u8> {
    let mut cfg = Vec::new();
    pb_u32(&mut cfg, 1, DockLedMode::Default as u8 as u64);
    pb_u32(&mut cfg, 2, 1);
    pb_u32(&mut cfg, 3, 100);
    for f in 0..frames {
        let mut fr = Vec::new();
        pb_u32(&mut fr, 1, 100);
        for i in 0..DOCK_LED_COUNT {
            let mut c = Vec::new();
            pb_u32(&mut c, 1, ((f * 30 + i) & 0xFF) as u64);
            pb_u32(&mut c, 2, 16);
            pb_u32(&mut c, 3, 110);
            pb_bytes(&mut fr, 2, &c);
        }
        pb_bytes(&mut cfg, 7, &fr);
    }
    let mut bean = Vec::new();
    pb_u32(&mut bean, 1, 1);
    pb_bytes(&mut bean, 7, &cfg);
    bean
}

#[tokio::test]
async fn station_api_stock_asset_preview_presets_and_guard() {
    let (base, tmp) = spawn_station_server().await;
    let storage = StorageManager::open(tmp.path.clone()).unwrap();

    // Seed archived SKU #153 (ZZZ) screen .bin (2 frames) and Type #7 (ZZZ) dock .dat (3 frames).
    let f0 = encode_rgba_to_lvgl_rgb565(&vec![220u8; SCREEN_PIXEL_COUNT * 4]).unwrap();
    let f1 = encode_rgba_to_lvgl_rgb565(&vec![40u8; SCREEN_PIXEL_COUNT * 4]).unwrap();
    let mut screen_bin = Vec::with_capacity(SCREEN_FRAME_BYTES * 2);
    screen_bin.extend_from_slice(&f0);
    screen_bin.extend_from_slice(&f1);
    storage.save_stock_screen(153, &screen_bin).unwrap();
    storage.save_stock_dock(7, &sample_dock_dat(3)).unwrap();

    let client = reqwest::Client::new();

    // 1. Stock screen preview decodes archived frames into PNG data URLs.
    let preview: serde_json::Value = client
        .get(format!("{base}/api/station/screen/stock/preview?deviceId=153"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(preview["deviceId"], 153);
    assert_eq!(preview["frameCount"], 2);
    assert_eq!(preview["fps"], 25);
    assert_eq!(preview["totalBytes"], SCREEN_FRAME_BYTES * 2);
    let urls = preview["previewFramesDataUrl"].as_array().unwrap();
    assert_eq!(urls.len(), 2);
    assert!(urls[0].as_str().unwrap().starts_with("data:image/png;base64,"));

    // 2. Restore with an unknown deviceId MUST fail instead of flashing blank zeros.
    let bad_restore = client
        .post(format!("{base}/api/station/screen/upload"))
        .json(&serde_json::json!({ "restoreDefault": true, "deviceId": 250 }))
        .send()
        .await
        .unwrap();
    assert!(!bad_restore.status().is_success());

    // 3. Dock presets reflect the archived authentic stock .dat animation when dock type matches.
    let presets: serde_json::Value = client
        .get(format!("{base}/api/station/dock/presets"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let default_preset = presets["presets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "default")
        .unwrap();
    assert_eq!(default_preset["isAuthenticStock"], true);
    assert_eq!(default_preset["frameCount"], 3);
    assert_eq!(default_preset["frameIntervalMs"], 20);
    assert_eq!(default_preset["previewFrames"].as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn daemon_allows_private_network_access_preflight_from_hosted_origin() {
    let (base, _tmp) = spawn_station_server().await;
    let client = reqwest::Client::new();

    let resp = client
        .request(reqwest::Method::OPTIONS, format!("{base}/api/station/overview"))
        .header("Origin", "https://openflydigi.pages.dev")
        .header("Access-Control-Request-Method", "GET")
        .header("Access-Control-Request-Headers", "content-type")
        .header("Access-Control-Request-Private-Network", "true")
        .send()
        .await
        .unwrap();

    assert!(resp.status().is_success(), "preflight status: {}", resp.status());
    assert_eq!(
        resp.headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("*")
    );
    assert_eq!(
        resp.headers()
            .get("access-control-allow-private-network")
            .and_then(|v| v.to_str().ok()),
        Some("true")
    );
}

#[tokio::test]
async fn companion_update_status_and_settings_endpoints_roundtrip() {
    let (base, _tmp) = spawn_station_server().await;
    let client = reqwest::Client::new();

    let status: serde_json::Value = client
        .get(format!("{base}/api/station/companion/update"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(status["currentVersion"], env!("CARGO_PKG_VERSION"));
    assert_eq!(status["autoUpdateEnabled"], true);
    assert_eq!(status["state"], "idle");

    let disabled: serde_json::Value = client
        .put(format!("{base}/api/station/companion/update/settings"))
        .json(&serde_json::json!({ "autoUpdateEnabled": false }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(disabled["autoUpdateEnabled"], false);

    let reenabled: serde_json::Value = client
        .put(format!("{base}/api/station/companion/update/settings"))
        .json(&serde_json::json!({ "autoUpdateEnabled": true }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(reenabled["autoUpdateEnabled"], true);
}
