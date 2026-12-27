#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use flydigi_linux::daemon::{self, DaemonConfig};
use flydigi_linux::error::FlydigiError;

const WEB_STUDIO_URL: &str = "https://openflydigi.pages.dev";

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let no_open = args.iter().any(|a| a == "--no-open" || a == "--background");

    let has_local_ui = daemon::resolve_ui_dist_dir(None).is_some();
    let url = if has_local_ui {
        format!("http://127.0.0.1:{}/", daemon::DEFAULT_HTTP_PORT)
    } else {
        WEB_STUDIO_URL.to_string()
    };

    if !no_open {
        let open_url = url.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(450)).await;
            open_url_in_browser(&open_url);
        });
    }

    let res = daemon::run_daemon(DaemonConfig {
        http_port: daemon::DEFAULT_HTTP_PORT,
        ws_port: daemon::DEFAULT_WS_PORT,
        dry_run: false,
        ui_dir: None,
    })
    .await;

    if let Err(FlydigiError::Io(ref io_err)) = res
        && io_err.kind() == std::io::ErrorKind::AddrInUse
    {
        // Companion daemon is already active on this machine.
        // If launched manually by the user, bring them straight to the studio.
        if !no_open {
            open_url_in_browser(&url);
        }
    }
}

fn open_url_in_browser(url: &str) {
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
