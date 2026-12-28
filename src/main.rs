use clap::{Parser, Subcommand, ValueEnum};
use flydigi_linux::daemon::{self, DaemonConfig, WEB_STUDIO_URL, open_url_in_browser};
use flydigi_linux::error::{FlydigiError, Result};
use flydigi_linux::flash::{self, FlashTarget};
use flydigi_linux::hid::DeviceSession;
use flydigi_linux::protocol::dock::{self, DockClient};
use flydigi_linux::protocol::screen;
use flydigi_linux::protocol::catalog::{ProtocolFamily, capabilities_for_device};
use flydigi_linux::protocol::classic_v1::ClassicV1Client;
use flydigi_linux::protocol::{
    CD2_DOCK_PID, DeviceInfo, FirmwareVersion, Gpa6Client, ProtocolVersions, SlotStatus, cloud,
};
use flydigi_linux::storage::StorageManager;
use std::path::PathBuf;

#[cfg(target_os = "linux")]
const EMBEDDED_UDEV_RULES: &str = include_str!("../udev/70-flydigi.rules");

#[derive(Parser)]
#[command(
    name = "flydigi",
    version,
    about = "Cross-platform (Linux, macOS, Windows) companion daemon, inspector, and verified firmware updater for Flydigi controllers and docks"
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Clone, Copy, ValueEnum)]
enum TargetArg {
    Main,
    Rf,
    Dongle,
    Si,
    Screen,
}

impl From<TargetArg> for FlashTarget {
    fn from(t: TargetArg) -> Self {
        match t {
            TargetArg::Main => FlashTarget::Main,
            TargetArg::Rf => FlashTarget::Rf,
            TargetArg::Dongle => FlashTarget::Dongle,
            TargetArg::Si => FlashTarget::Si,
            TargetArg::Screen => FlashTarget::Screen,
        }
    }
}

#[derive(Subcommand)]
enum Commands {
    /// Read-only inspection of connected Flydigi hardware, HID interfaces, and firmware versions
    Inspect {
        #[arg(long)]
        json: bool,
    },
    /// Query Flydigi's official firmware catalog against your connected controller (read-only)
    CheckUpdates {
        /// Optional dongle version (e.g. 0.4.9.8) when receiver is unplugged
        #[arg(long)]
        dongle_version: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Back up active controller RAM blocks (global, lighting, mapping, motors) via GPA6 0xA3
    Backup {
        /// Output JSON path
        out: PathBuf,
    },
    /// Download, verify, and archive official stock LCD (.bin) and CD2 Dock (.dat) animations locally
    ArchiveStock {
        /// Controller device_id to archive (e.g. 153 for Apex 6 Pro ZZZ; defaults to connected controller)
        #[arg(long)]
        screen_id: Option<u8>,
        /// CD2 Dock device_type to archive (e.g. 7 for K6 ZZZ; defaults to connected dock)
        #[arg(long)]
        dock_type: Option<u8>,
        /// Archive all known Apex 6 and CD2 Dock stock assets
        #[arg(long)]
        all: bool,
        /// Re-download even if already archived locally
        #[arg(long)]
        force: bool,
    },
    /// Offline verification of a downloaded firmware .bin file without touching hardware
    VerifyImage {
        #[arg(value_enum)]
        target: TargetArg,
        path: PathBuf,
    },
    /// Flash Main, RF, Dongle, or SI firmware (defaults to --dry-run unless --apply --yes are passed)
    Flash {
        #[arg(value_enum)]
        target: TargetArg,
        /// Local .bin path or http(s) firmware URL (omit to fetch latest from catalog)
        #[arg(long)]
        image: Option<String>,
        /// Actually write to hardware (without this flag, only validates image & device readiness)
        #[arg(long)]
        apply: bool,
        /// Confirm hardware flash when --apply is set
        #[arg(long)]
        yes: bool,
        /// Skip automatic pre-flash configuration backup
        #[arg(long)]
        skip_backup: bool,
    },
    /// Start the Flydigi Open Station daemon & Space Station 5 localhost bridge (127.0.0.1:18757 / :18758)
    Daemon {
        #[arg(long, default_value_t = daemon::DEFAULT_HTTP_PORT)]
        http_port: u16,
        #[arg(long, default_value_t = daemon::DEFAULT_WS_PORT)]
        ws_port: u16,
        /// Enable live hardware flashing via web UI / Space Station 5 requests (defaults to safe dry-run)
        #[arg(long)]
        live: bool,
        /// Optional path to built `ui/dist` directory
        #[arg(long)]
        ui_dir: Option<PathBuf>,
        /// Disable automatic background companion updates
        #[arg(long)]
        no_auto_update: bool,
    },
    /// Launch Flydigi Open Station (starts daemon and opens the native desktop/browser UI)
    #[command(alias = "station")]
    Ui {
        #[arg(long, default_value_t = daemon::DEFAULT_HTTP_PORT)]
        http_port: u16,
        #[arg(long, default_value_t = daemon::DEFAULT_WS_PORT)]
        ws_port: u16,
        /// Enable live hardware flashing via web UI
        #[arg(long)]
        live: bool,
        /// Optional path to built `ui/dist` directory
        #[arg(long)]
        ui_dir: Option<PathBuf>,
        /// Do not auto-open browser window
        #[arg(long)]
        no_open: bool,
        /// Disable automatic background companion updates
        #[arg(long)]
        no_auto_update: bool,
    },
    /// Check for and install the latest Flydigi Open Station companion release from GitHub
    #[command(alias = "self-update")]
    Update {
        /// Check for updates without installing
        #[arg(long)]
        check: bool,
        /// Reinstall the latest release even if already on the same version
        #[arg(long)]
        force: bool,
    },
    /// Install USB permissions (Linux udev) and optional background auto-start service
    Setup {
        /// Remove the installed background auto-start service
        #[arg(long)]
        uninstall: bool,
        /// Install files without starting the background daemon right away
        #[arg(long)]
        no_start: bool,
    },
}

#[tokio::main]
async fn main() {
    flydigi_linux::updater::cleanup_old_binaries();
    if let Err(err) = run().await {
        eprintln!("error: {err}");
        std::process::exit(1);
    }
}

async fn run() -> Result<()> {
    let cli = Cli::parse();
    let Some(command) = cli.command else {
        // Zero-argument / double-click companion launch: start the local hardware bridge
        // immediately in live mode so openflydigi.pages.dev connects automatically.
        println!("Starting Flydigi Open Station companion...");
        println!("Open {WEB_STUDIO_URL} in your browser (connects automatically).");
        println!("Keep this window open while configuring your hardware. Press Ctrl+C to stop.\n");
        let res = daemon::run_daemon(DaemonConfig {
            http_port: daemon::DEFAULT_HTTP_PORT,
            ws_port: daemon::DEFAULT_WS_PORT,
            dry_run: false,
            ui_dir: None,
            auto_update: true,
        })
        .await;
        if let Err(FlydigiError::Io(ref io_err)) = res
            && io_err.kind() == std::io::ErrorKind::AddrInUse
        {
            println!(
                "Flydigi Open Station is already running on http://127.0.0.1:{}",
                daemon::DEFAULT_HTTP_PORT
            );
            println!("Switch back to {WEB_STUDIO_URL} in your browser.");
            wait_for_enter_on_windows();
            return Ok(());
        }
        return res;
    };

    match command {
        Commands::Inspect { json } => cmd_inspect(json),
        Commands::CheckUpdates {
            dongle_version,
            json,
        } => cmd_check_updates(dongle_version, json).await,
        Commands::Backup { out } => cmd_backup(out),
        Commands::ArchiveStock {
            screen_id,
            dock_type,
            all,
            force,
        } => cmd_archive_stock(screen_id, dock_type, all, force).await,
        Commands::VerifyImage { target, path } => cmd_verify_image(target.into(), path),
        Commands::Flash {
            target,
            image,
            apply,
            yes,
            skip_backup,
        } => cmd_flash(target.into(), image, apply, yes, skip_backup).await,
        Commands::Daemon {
            http_port,
            ws_port,
            live,
            ui_dir,
            no_auto_update,
        } => {
            daemon::run_daemon(DaemonConfig {
                http_port,
                ws_port,
                dry_run: !live,
                ui_dir,
                auto_update: !no_auto_update,
            })
            .await
        }
        Commands::Ui {
            http_port,
            ws_port,
            live,
            ui_dir,
            no_open,
            no_auto_update,
        } => {
            let has_local_ui = daemon::resolve_ui_dist_dir(ui_dir.clone()).is_some();
            let url = if has_local_ui {
                format!("http://127.0.0.1:{http_port}/")
            } else {
                WEB_STUDIO_URL.to_string()
            };
            daemon::run_daemon_with_ready(
                DaemonConfig {
                    http_port,
                    ws_port,
                    dry_run: !live,
                    ui_dir,
                    auto_update: !no_auto_update,
                },
                move || {
                    if !no_open {
                        let launched = ["brave", "chromium", "google-chrome", "chromium-browser"]
                            .iter()
                            .any(|bin| {
                                std::process::Command::new(bin)
                                    .arg(format!("--app={url}"))
                                    .stdin(std::process::Stdio::null())
                                    .stdout(std::process::Stdio::null())
                                    .stderr(std::process::Stdio::null())
                                    .spawn()
                                    .is_ok()
                            });
                        if !launched {
                            open_url_in_browser(&url);
                        }
                    }
                },
            )
            .await
        }
        Commands::Update { check, force } => cmd_update(check, force).await,
        Commands::Setup {
            uninstall,
            no_start,
        } => cmd_setup(uninstall, no_start),
    }
}

async fn cmd_update(check_only: bool, force: bool) -> Result<()> {
    let updater = flydigi_linux::updater::CompanionUpdater::new(
        flydigi_linux::storage::default_storage_dir(),
        true,
    );
    let status = updater.check_now().await;
    if let Some(err) = status.error {
        return Err(FlydigiError::Protocol(format!(
            "Could not check for companion updates: {err}"
        )));
    }
    let latest = status
        .latest_version
        .as_deref()
        .unwrap_or(&status.current_version);
    if !status.update_available && !force {
        println!(
            "Flydigi Open Station v{} is already up to date (latest: v{latest}).",
            status.current_version
        );
        return Ok(());
    }
    if check_only {
        println!(
            "Companion update available: v{} -> v{latest}",
            status.current_version
        );
        if let Some(url) = &status.release_url {
            println!("Release: {url}");
        }
        if !status.can_self_update {
            println!(
                "Installed via {}; download the updated package from the release page above.",
                status.install_method
            );
        }
        return Ok(());
    }
    if !status.can_self_update {
        let url = status
            .download_url
            .as_deref()
            .or(status.release_url.as_deref())
            .unwrap_or(flydigi_linux::updater::RELEASES_LATEST_WEB_URL);
        return Err(FlydigiError::Safety(format!(
            "Automatic replacement is unavailable for this installation ({}). Download the update at {url}",
            status.install_method
        )));
    }

    println!(
        "Updating Flydigi Open Station companion: v{} -> v{latest} (verifying SHA-256)...",
        status.current_version
    );
    updater
        .apply_update(force, false, || false)
        .await
        .map_err(|e| FlydigiError::Protocol(e.to_string()))?;
    println!("Updated to v{latest}. Restart the companion service if it is running in the background.");
    Ok(())
}

fn wait_for_enter_on_windows() {
    #[cfg(target_os = "windows")]
    {
        use std::io::Read;
        println!("\nPress Enter to close this window...");
        let _ = std::io::stdin().read(&mut [0u8; 1]);
    }
}

fn cmd_setup(uninstall: bool, no_start: bool) -> Result<()> {
    let exe = std::env::current_exe()?;
    #[cfg(target_os = "linux")]
    {
        let service_dir = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("systemd/user");
        let service_path = service_dir.join("flydigi-daemon.service");

        if uninstall {
            let _ = std::process::Command::new("systemctl")
                .args(["--user", "disable", "--now", "flydigi-daemon.service"])
                .status();
            if service_path.exists() {
                std::fs::remove_file(&service_path)?;
                println!("Removed {}", service_path.display());
            }
            let _ = std::process::Command::new("systemctl")
                .args(["--user", "daemon-reload"])
                .status();
            println!("Flydigi Open Station background service removed.");
            return Ok(());
        }

        // 1. Install udev rules if missing or outdated
        let udev_dest = PathBuf::from("/etc/udev/rules.d/70-flydigi.rules");
        let needs_udev = std::fs::read_to_string(&udev_dest)
            .map(|existing| existing != EMBEDDED_UDEV_RULES)
            .unwrap_or(true);
        if needs_udev {
            let tmp_rules = std::env::temp_dir().join(format!(
                "flydigi-70-rules-{}.tmp",
                std::process::id()
            ));
            std::fs::write(&tmp_rules, EMBEDDED_UDEV_RULES)?;
            println!(
                "Installing USB udev rules to {} (may ask for password)...",
                udev_dest.display()
            );
            let installed = std::process::Command::new("sudo")
                .args(["install", "-m", "644"])
                .arg(&tmp_rules)
                .arg(&udev_dest)
                .status()
                .is_ok_and(|s| s.success())
                && std::process::Command::new("sudo")
                    .args(["udevadm", "control", "--reload-rules"])
                    .status()
                    .is_ok_and(|s| s.success())
                && std::process::Command::new("sudo")
                    .args(["udevadm", "trigger"])
                    .status()
                    .is_ok_and(|s| s.success());
            let _ = std::fs::remove_file(&tmp_rules);
            if installed {
                println!(
                    "USB udev rules installed. Replug your controller or dock if already connected."
                );
            } else {
                eprintln!(
                    "Warning: could not install /etc/udev/rules.d/70-flydigi.rules automatically."
                );
            }
        } else {
            println!("USB udev rules already up to date at {}", udev_dest.display());
        }

        // 2. Install systemd user service
        std::fs::create_dir_all(&service_dir)?;
        let unit = format!(
            "[Unit]\nDescription=Flydigi Open Station local hardware companion daemon\nAfter=graphical-session.target\n\n[Service]\nType=simple\nExecStart={} daemon --live\nRestart=on-failure\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n",
            exe.display()
        );
        std::fs::write(&service_path, unit)?;
        println!("Installed systemd user service at {}", service_path.display());

        let _ = std::process::Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .status();
        if !no_start {
            let st = std::process::Command::new("systemctl")
                .args(["--user", "enable", "--now", "flydigi-daemon.service"])
                .status();
            match st {
                Ok(s) if s.success() => {
                    println!("Flydigi Open Station daemon is running! Open {WEB_STUDIO_URL}");
                }
                _ => {
                    println!("Run `{} daemon --live` to start the companion daemon.", exe.display());
                }
            }
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let agents_dir = dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("Library/LaunchAgents");
        let plist_path = agents_dir.join("dev.openflydigi.daemon.plist");

        if uninstall {
            let _ = std::process::Command::new("launchctl")
                .args(["unload", "-w", &plist_path.to_string_lossy()])
                .status();
            if plist_path.exists() {
                std::fs::remove_file(&plist_path)?;
                println!("Removed {}", plist_path.display());
            }
            println!("Flydigi Open Station background service removed.");
            return Ok(());
        }

        std::fs::create_dir_all(&agents_dir)?;
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>dev.openflydigi.daemon</string>
    <key>ProgramArguments</key>
    <array>
        <string>{}</string>
        <string>daemon</string>
        <string>--live</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
</dict>
</plist>
"#,
            exe.display()
        );
        std::fs::write(&plist_path, plist)?;
        println!("Installed macOS LaunchAgent at {}", plist_path.display());
        if !no_start {
            let _ = std::process::Command::new("launchctl")
                .args(["unload", &plist_path.to_string_lossy()])
                .status();
            let _ = std::process::Command::new("launchctl")
                .args(["load", "-w", &plist_path.to_string_lossy()])
                .status();
            println!("Flydigi Open Station daemon is running! Open {WEB_STUDIO_URL}");
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        if uninstall {
            let _ = std::process::Command::new("reg")
                .args(["delete", RUN_KEY, "/v", "FlydigiOpenStation", "/f"])
                .status();
            println!("Removed Flydigi Open Station from Windows startup.");
            return Ok(());
        }

        let cmd_val = format!("\"{}\" daemon --live", exe.display());
        let st = std::process::Command::new("reg")
            .args([
                "add",
                RUN_KEY,
                "/v",
                "FlydigiOpenStation",
                "/t",
                "REG_SZ",
                "/d",
                &cmd_val,
                "/f",
            ])
            .status();
        if st.is_ok_and(|s| s.success()) {
            println!("Registered Flydigi Open Station to start automatically with Windows.");
        }
        if !no_start {
            let _ = std::process::Command::new(&exe)
                .args(["daemon", "--live"])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn();
            println!("Flydigi Open Station daemon started! Open {WEB_STUDIO_URL}");
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = (exe, uninstall, no_start);
        println!("Run `flydigi daemon --live` to start the companion daemon.");
        Ok(())
    }
}

fn cmd_inspect(as_json: bool) -> Result<()> {
    let devs = DeviceSession::global().enumerate_flydigi()?;

    let matched_ctrl = flash::find_any_controller_hid().ok();
    let mut ctrl_summary = None;
    if let Some(matched) = &matched_ctrl {
        let mut tr = DeviceSession::global().open(matched.info.clone())?;
        match matched.protocol {
            ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
                let mut client = Gpa6Client::new(&mut tr);
                let mut info = client.get_device_info()?;
                if matched.protocol == ProtocolFamily::V2Numbered {
                    info.connection_mode = if info.connection_mode == 1 { 0 } else { 1 };
                }
                let uuid = client.get_uuid().unwrap_or_default();
                let proto = client.get_protocol_versions().unwrap_or(ProtocolVersions {
                    global: 1,
                    mapping: 1,
                    led: 1,
                });
                let slots = client.get_slot_status().unwrap_or(SlotStatus {
                    active_slot: 0,
                    slot_crc16: [0; 4],
                    global_crc16: 0,
                });
                let caps = capabilities_for_device(
                    info.device_id,
                    matched.protocol,
                    Some(info.features),
                );
                ctrl_summary = Some((matched.protocol, info, uuid, proto, slots, caps));
            }
            ProtocolFamily::ClassicV1 => {
                let mut client = ClassicV1Client::new(&mut tr);
                let (info, active_slot) = client.get_device_info()?;
                let uuid = format!("v1-{:02x}-{:04x}", info.device_id, info.fw_main.0);
                let proto = ProtocolVersions {
                    global: 1,
                    mapping: 30,
                    led: 1,
                };
                let slots = SlotStatus {
                    active_slot,
                    slot_crc16: [0; 4],
                    global_crc16: 0,
                };
                let caps = capabilities_for_device(info.device_id, matched.protocol, None);
                ctrl_summary = Some((matched.protocol, info, uuid, proto, slots, caps));
            }
        }
    }

    let dock_present = devs.iter().any(|d| d.pid == CD2_DOCK_PID);

    if as_json {
        let payload = serde_json::json!({
            "hid_interfaces": devs.iter().map(|d| serde_json::json!({
                "path": d.path,
                "vid": format!("{:04x}", d.vid),
                "pid": format!("{:04x}", d.pid),
                "name": d.name,
                "phys": d.phys,
                "usages": d.descriptor.usages.iter().map(|(p, u)| format!("0x{p:04x}:0x{u:04x}")).collect::<Vec<_>>(),
                "uses_report_ids": d.descriptor.uses_report_ids,
                "max_in": d.descriptor.max_input_len,
                "max_out": d.descriptor.max_output_len,
            })).collect::<Vec<_>>(),
            "cd2_dock_present": dock_present,
            "controller": ctrl_summary.as_ref().map(|(protocol, info, uuid, proto, slots, caps)| serde_json::json!({
                "protocol": protocol.as_str(),
                "uuid": uuid,
                "info": info,
                "protocol_versions": proto,
                "slot_status": slots,
                "features": info.feature_names(),
                "capabilities": caps,
            })),
        });
        println!("{}", serde_json::to_string_pretty(&payload)?);
        return Ok(());
    }

    println!("HID interfaces ({}):", devs.len());
    for d in &devs {
        let pages: Vec<String> = d
            .descriptor
            .usages
            .iter()
            .map(|(p, u)| format!("0x{p:04x}:0x{u:04x}"))
            .collect();
        println!(
            "  {}  {:04x}:{:04x}  {:<22}  phys={}  usages=[{}]  in={}B out={}B",
            d.path.display(),
            d.vid,
            d.pid,
            d.name,
            d.phys,
            pages.join(", "),
            d.descriptor.max_input_len,
            d.descriptor.max_output_len,
        );
    }

    if let Some((protocol, info, uuid, proto, slots, caps)) = ctrl_summary {
        let batt_str = info
            .battery_percent()
            .map(|p| format!("{p}%"))
            .unwrap_or_else(|| "N/A".into());
        println!("\nController:");
        println!(
            "  Model:      {} (device_id={}, code={}, family={})",
            info.model_name, info.device_id, info.device_code, caps.family
        );
        println!("  Transport:  {}", protocol.display_name());
        println!("  UUID:       {uuid}");
        println!(
            "  Connection: {}  Battery: {} (raw={}, charge_state={})",
            if info.connection_mode == 0 {
                "USB Wired"
            } else {
                "2.4 GHz Receiver"
            },
            batt_str,
            info.battery_level,
            info.charge_state
        );
        println!(
            "  Features:   0x{:02X} [{}]",
            info.features,
            info.feature_names().join(", ")
        );
        println!(
            "  Capabilities: screen={} vcm={} force_triggers={} rgb={} xhaptics={} gyro={} cz={} paddles={}",
            caps.has_screen,
            caps.has_vcm_triggers,
            caps.has_force_triggers,
            caps.has_rgb,
            caps.has_xhaptics,
            caps.has_gyro,
            caps.has_cz_buttons,
            caps.paddle_count,
        );
        println!(
            "  Protocol:   global={} mapping={} led={}  active_slot={}",
            proto.global, proto.mapping, proto.led, slots.active_slot
        );
        println!("  Firmware:");
        println!("    Main:              {}", info.fw_main);
        if info.fw_rf.is_present() {
            println!("    RF (TLSR8208):     {}", info.fw_rf);
        }
        if info.fw_si.is_present() {
            println!("    SI (AC6951D8):     {}", info.fw_si);
        }
        if info.fw_screen.is_present() {
            println!("    Screen (FRK):      {}", info.fw_screen);
        }
        if info.fw_recv.is_present() {
            println!("    Receiver Dongle:   {}", info.fw_recv);
        }
    } else {
        println!("\nNo supported Flydigi controller found.");
    }
    if dock_present {
        println!("\nCD2 Charging Dock (37d7:6001): connected");
    }
    Ok(())
}

async fn cmd_check_updates(dongle_ver: Option<String>, as_json: bool) -> Result<()> {
    let matched = flash::find_any_controller_hid()?;
    let mut tr = DeviceSession::global().open(matched.info)?;
    let info = match matched.protocol {
        ProtocolFamily::ClassicV1 => ClassicV1Client::new(&mut tr).get_device_info()?.0,
        ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
            Gpa6Client::new(&mut tr).get_device_info()?
        }
    };
    drop(tr);

    let dongle_override = match dongle_ver {
        Some(s) => Some(FirmwareVersion::parse_dotted(&s).ok_or_else(|| {
            FlydigiError::Protocol(format!("invalid dotted version '{s}' (expected a.b.c.d)"))
        })?),
        None => None,
    };

    let updates = cloud::check_updates(&info, dongle_override).await?;
    if as_json {
        println!("{}", serde_json::to_string_pretty(&updates)?);
        return Ok(());
    }
    if updates.is_empty() {
        println!("{} is up to date.", info.model_name);
        return Ok(());
    }
    println!("Available updates for {} (device_id={}):", info.model_name, info.device_id);
    for u in &updates {
        println!(
            "  - {:<12} {} -> {}  (module={:?}, type={:?})\n    URL: {}",
            u.key, u.current_version, u.target_version, u.chip_module, u.chip_type, u.url
        );
    }
    Ok(())
}

fn cmd_backup(out: PathBuf) -> Result<()> {
    let matched = flash::find_any_controller_hid()?;
    let mut tr = DeviceSession::global().open(matched.info)?;
    let backup = match matched.protocol {
        ProtocolFamily::ClassicV1 => ClassicV1Client::new(&mut tr).capture_backup()?,
        ProtocolFamily::Gpa6 | ProtocolFamily::V2Numbered => {
            Gpa6Client::new(&mut tr).capture_backup()?
        }
    };
    let json = serde_json::to_string_pretty(&backup)?;
    if let Some(parent) = out.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&out, json)?;
    println!(
        "Backed up {} (UUID {}, slot {}, global={}B lighting={}B mapping={}B) -> {}",
        backup.device_info.model_name,
        backup.uuid,
        backup.slot_status.active_slot,
        backup.ram_global_hex.len() / 2,
        backup.ram_lighting_hex.len() / 2,
        backup.ram_mapping_hex.len() / 2,
        out.display()
    );
    Ok(())
}

async fn cmd_archive_stock(
    screen_id: Option<u8>,
    dock_type: Option<u8>,
    all: bool,
    force: bool,
) -> Result<()> {
    let storage = StorageManager::open_default()?;
    let mut screen_ids: Vec<u8> = Vec::new();
    let mut dock_types: Vec<u8> = Vec::new();

    if all {
        screen_ids.extend_from_slice(screen::STOCK_SCREEN_DEVICE_IDS);
        dock_types.extend_from_slice(dock::STOCK_DOCK_DEVICE_TYPES);
    } else {
        if let Some(id) = screen_id {
            screen_ids.push(id);
        } else if dock_type.is_none()
            && let Ok(hid) = flash::find_normal_controller_hid()
            && let Ok(mut tr) = DeviceSession::global().open(hid)
        {
            let mut client = Gpa6Client::new(&mut tr);
            if let Ok(info) = client.get_device_info() {
                screen_ids.push(info.device_id);
            }
        }

        if let Some(dt) = dock_type {
            dock_types.push(dt);
        } else if screen_id.is_none()
            && let Ok(hid) = dock::find_dock_hid()
            && let Ok(mut tr) = DeviceSession::global().open(hid)
        {
            let mut client = DockClient::new(&mut tr);
            if let Ok(detail) = client.get_detail() {
                dock_types.push(detail.device_type);
            }
        }
    }

    if screen_ids.is_empty() && dock_types.is_empty() {
        return Err(FlydigiError::DeviceNotFound(
            "no connected Apex 6 or CD2 Dock found; pass --screen-id <id>, --dock-type <type>, or --all".into(),
        ));
    }

    for id in screen_ids {
        let (model, _) = DeviceInfo::model_for_device_id(id);
        let (frames, path) = storage.ensure_stock_screen(id, force).await?;
        let bytes = frames.len() * screen::SCREEN_FRAME_BYTES;
        println!(
            "Archived LCD stock [{id}] {model}: {} frames ({bytes} B, 25 FPS) -> {}",
            frames.len(),
            path.display()
        );
    }

    for dt in dock_types {
        let variant = dock::dock_variant_name(dt);
        let (decoded, path) = storage.ensure_stock_dock(dt, force).await?;
        let blob_len = decoded.to_upload_blob()?.len();
        println!(
            "Archived CD2 Dock stock [{dt}] {variant}: {} frames ({} ms/f, {blob_len} B blob) -> {}",
            decoded.frames.len(),
            decoded.frame_interval_ms(),
            path.display()
        );
    }

    Ok(())
}

fn cmd_verify_image(target: FlashTarget, path: PathBuf) -> Result<()> {
    let raw = std::fs::read(&path)?;
    let file_name = path.file_name().and_then(|s| s.to_str());
    let summary = flash::verify_image_for_target(target, &raw, file_name)?;
    println!("OK: {}", summary.detail);
    Ok(())
}

async fn cmd_flash(
    target: FlashTarget,
    image_arg: Option<String>,
    apply: bool,
    yes: bool,
    skip_backup: bool,
) -> Result<()> {
    let (raw, file_name) = match &image_arg {
        Some(s) if s.starts_with("http://") || s.starts_with("https://") => {
            println!("Downloading {s}...");
            let bytes = cloud::download_firmware(s).await?;
            let fname = s.rsplit('/').next().map(str::to_string);
            (bytes, fname)
        }
        Some(path_str) => {
            let p = PathBuf::from(path_str);
            let bytes = std::fs::read(&p)?;
            let fname = p.file_name().and_then(|n| n.to_str()).map(str::to_string);
            (bytes, fname)
        }
        None => {
            let hid = flash::find_normal_controller_hid()?;
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            let info = client.get_device_info()?;
            drop(tr);
            let updates = cloud::check_updates(&info, None).await?;
            let wanted_mod = target.chip_module();
            let u = updates
                .into_iter()
                .find(|x| x.chip_module == wanted_mod)
                .ok_or_else(|| {
                    FlydigiError::DeviceNotFound(format!(
                        "no cloud update available for {target:?} (pass --image to specify a file/URL)"
                    ))
                })?;
            println!(
                "Resolved cloud firmware for {target:?}: {} -> {} ({})",
                u.current_version, u.target_version, u.url
            );
            let bytes = cloud::download_firmware(&u.url).await?;
            let fname = u.url.rsplit('/').next().map(str::to_string);
            (bytes, fname)
        }
    };

    let summary = flash::verify_image_for_target(target, &raw, file_name.as_deref())?;
    println!("Image check passed: {}", summary.detail);

    if !apply {
        println!(
            "\n[DRY-RUN] No commands were sent to hardware.\nTo perform the live flash, re-run with `--apply --yes`."
        );
        return Ok(());
    }

    if !yes {
        return Err(FlydigiError::Safety(
            "refusing live flash without explicit `--yes` confirmation".into(),
        ));
    }

    if let Ok(matched) = flash::find_any_controller_hid()
        && matched.protocol == ProtocolFamily::ClassicV1
    {
        return Err(FlydigiError::Safety(
            "OTA firmware flashing is disabled for Classic V1 controllers (Apex 2/3/4, Vader 2/3/4, Direwolf 1/2/3) to prevent bricking; only GPA6 controllers support live OTA flash".into(),
        ));
    }

    if !skip_backup && target != FlashTarget::Dongle {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let backup_path = PathBuf::from(format!("backup-before-{target:?}-{ts}.json").to_lowercase());
        if let Ok(hid) = flash::find_normal_controller_hid() {
            let mut tr = DeviceSession::global().open(hid)?;
            let mut client = Gpa6Client::new(&mut tr);
            let backup = client.capture_backup()?;
            std::fs::write(&backup_path, serde_json::to_string_pretty(&backup)?)?;
            println!("Saved pre-flash backup to {}", backup_path.display());
        }
    }

    let result = flash::execute_live_flash(target, &raw, file_name.as_deref(), |pct, msg| {
        println!("[{pct:5.1}%] {msg}");
    })?;
    println!("\nDONE: {result}");
    Ok(())
}
