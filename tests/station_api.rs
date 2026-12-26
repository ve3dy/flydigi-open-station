use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use flydigi_linux::daemon::station_api::StationServices;
use flydigi_linux::daemon::{EngineState, build_full_router};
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
        assert!(html.contains("Flydigi Linux Station"));
    }
}
