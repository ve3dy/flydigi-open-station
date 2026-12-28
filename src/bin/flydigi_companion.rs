#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use flydigi_linux::daemon::{self, DaemonConfig, WEB_STUDIO_URL, open_url_in_browser};
use flydigi_linux::error::FlydigiError;
use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    flydigi_linux::updater::cleanup_old_binaries();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let no_open = args.iter().any(|a| a == "--no-open" || a == "--background");
    let no_auto_update = args.iter().any(|a| a == "--no-auto-update");

    let has_local_ui = daemon::resolve_ui_dist_dir(None).is_some();
    let url = if has_local_ui {
        format!("http://127.0.0.1:{}/", daemon::DEFAULT_HTTP_PORT)
    } else {
        WEB_STUDIO_URL.to_string()
    };

    let open_url = url.clone();
    let res = daemon::run_daemon_with_ready(
        DaemonConfig {
            http_port: daemon::DEFAULT_HTTP_PORT,
            ws_port: daemon::DEFAULT_WS_PORT,
            dry_run: false,
            ui_dir: None,
            auto_update: !no_auto_update,
        },
        move || {
            if !no_open {
                open_url_in_browser(&open_url);
            }
        },
    )
    .await;

    match res {
        Ok(()) => ExitCode::SUCCESS,
        Err(FlydigiError::Io(io_err)) if io_err.kind() == std::io::ErrorKind::AddrInUse => {
            // Companion daemon is already active on this machine.
            // If launched manually by the user, bring them straight to the studio.
            if !no_open {
                open_url_in_browser(&url);
            }
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
