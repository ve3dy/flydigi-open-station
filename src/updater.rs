//! Cross-platform self-updater and background auto-update manager for the
//! Flydigi Open Station companion (`flydigi` and `flydigi-companion`).
//!
//! Safety & integrity guarantees:
//! - Always verifies downloaded release assets against the release's `SHA256SUMS.txt`
//!   before extracting or replacing any binary on disk.
//! - Refuses to auto-apply or restart while a hardware firmware flash or LCD screen
//!   upload job is active.
//! - Uses atomic same-directory staging + rename on Unix (updating both `flydigi` and
//!   `flydigi-companion` when installed side by side, plus `Info.plist` inside macOS `.app`
//!   bundles) and rename-running-to-`.old` swap with rollback on Windows.
//! - Restarts seamlessly after HTTP/WS listeners are dropped (`exec` on Unix so
//!   systemd/launchd keep tracking the same PID; detached spawn on Windows).

use crate::daemon::dto::CompanionUpdateStatusDto;
use crate::error::{FlydigiError, Result};
use chrono::Utc;
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tar::Archive;
use tokio::sync::watch;

pub const GITHUB_REPO: &str = "ve3dy/flydigi-open-station";
pub const RELEASES_API_URL: &str =
    "https://api.github.com/repos/ve3dy/flydigi-open-station/releases/latest";
pub const RELEASES_LATEST_WEB_URL: &str =
    "https://github.com/ve3dy/flydigi-open-station/releases/latest";
pub const SHA256SUMS_ASSET: &str = "SHA256SUMS.txt";

pub const UPDATE_API_URL_ENV: &str = "FLYDIGI_UPDATE_API_URL";
pub const NO_AUTO_UPDATE_ENV: &str = "FLYDIGI_NO_AUTO_UPDATE";
pub const AFTER_UPDATE_ENV: &str = "FLYDIGI_AFTER_UPDATE";

pub const AUTO_UPDATE_INITIAL_DELAY: Duration = Duration::from_secs(15);
pub const AUTO_UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
pub const AUTO_UPDATE_BUSY_RETRY: Duration = Duration::from_secs(60);

const SETTINGS_FILE: &str = "companion_update.json";

/// Check if the current process was started via an in-place auto-update handoff.
pub fn is_after_update_restart() -> bool {
    std::env::var(AFTER_UPDATE_ENV).is_ok_and(|v| v == "1")
}

/// Check if auto-update is explicitly disabled via environment variable.
pub fn auto_update_disabled_by_env() -> bool {
    std::env::var(NO_AUTO_UPDATE_ENV)
        .is_ok_and(|v| matches!(v.trim(), "1" | "true" | "TRUE" | "yes" | "YES"))
}

// ============================================================================
// Semantic Version Parsing & Comparison
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Option<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim().trim_start_matches(['v', 'V']);
        let without_build = trimmed.split('+').next()?;
        let (core, pre) = match without_build.split_once('-') {
            Some((c, p)) if !p.is_empty() => (c, Some(p.to_string())),
            _ => (without_build, None),
        };
        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u64>().ok()?;
        let minor = parts.next()?.parse::<u64>().ok()?;
        let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            major,
            minor,
            patch,
            pre,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.pre, &other.pre) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => compare_prerelease(a, b),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
    let mut a_it = a.split('.');
    let mut b_it = b.split('.');
    loop {
        match (a_it.next(), b_it.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ai), Some(bi)) => {
                let ord = match (ai.parse::<u64>(), bi.parse::<u64>()) {
                    (Ok(an), Ok(bn)) => an.cmp(&bn),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => ai.cmp(bi),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

pub fn normalize_version(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).to_string()
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (SemVer::parse(current), SemVer::parse(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

// ============================================================================
// Platform Asset Mapping & Install Layout Detection
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlatformAssetPlan {
    UnixTarball {
        asset_name: &'static str,
        download_fallback_asset: &'static str,
    },
    WindowsExecutables {
        companion_asset: &'static str,
        cli_asset: &'static str,
        installer_asset: &'static str,
    },
    Unsupported,
}

impl PlatformAssetPlan {
    pub fn current() -> Self {
        Self::for_target(std::env::consts::OS, std::env::consts::ARCH)
    }

    pub fn for_target(os: &str, arch: &str) -> Self {
        match (os, arch) {
            ("linux", "x86_64") => Self::UnixTarball {
                asset_name: "flydigi-linux-x64.tar.gz",
                download_fallback_asset: "flydigi-open-station-linux-x64.deb",
            },
            ("macos", "aarch64") => Self::UnixTarball {
                asset_name: "flydigi-macos-arm64.tar.gz",
                download_fallback_asset: "Flydigi-Open-Station-macOS-arm64.dmg",
            },
            ("macos", "x86_64") => Self::UnixTarball {
                asset_name: "flydigi-macos-x64.tar.gz",
                download_fallback_asset: "Flydigi-Open-Station-macOS-x64.dmg",
            },
            ("windows", "x86_64") => Self::WindowsExecutables {
                companion_asset: "flydigi-companion-windows-x64.exe",
                cli_asset: "flydigi-windows-x64.exe",
                installer_asset: "Flydigi-Open-Station-Setup-x64.exe",
            },
            _ => Self::Unsupported,
        }
    }

    pub fn is_supported(&self) -> bool {
        !matches!(self, Self::Unsupported)
    }

    pub fn preferred_manual_asset(&self, install_method: &str) -> Option<&'static str> {
        match self {
            Self::UnixTarball {
                asset_name,
                download_fallback_asset,
            } => {
                if install_method == "system-package" || install_method == "macos-app" {
                    Some(download_fallback_asset)
                } else {
                    Some(asset_name)
                }
            }
            Self::WindowsExecutables {
                installer_asset, ..
            } => Some(installer_asset),
            Self::Unsupported => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct InstallLayout {
    pub exe_path: PathBuf,
    pub exe_dir: PathBuf,
    pub exe_name: String,
    pub is_companion: bool,
    pub install_method: String,
    pub can_self_update: bool,
    pub plan: PlatformAssetPlan,
}

impl InstallLayout {
    pub fn detect() -> Self {
        let exe_path = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("flydigi"));
        Self::detect_for(&exe_path, PlatformAssetPlan::current())
    }

    pub fn detect_for(exe_path: &Path, plan: PlatformAssetPlan) -> Self {
        let resolved = fs::canonicalize(exe_path).unwrap_or_else(|_| exe_path.to_path_buf());
        let exe_dir = resolved
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        let exe_name = resolved
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("flydigi")
            .to_string();
        let stem = resolved
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("flydigi")
            .to_ascii_lowercase();
        let is_companion = stem.contains("companion");

        let is_macos_app = is_inside_macos_app_bundle(&resolved);
        let writable = probe_dir_writable(&exe_dir);

        let install_method = if is_macos_app {
            "macos-app".to_string()
        } else if writable {
            "user-install".to_string()
        } else {
            "system-package".to_string()
        };

        let can_self_update = writable && plan.is_supported();

        Self {
            exe_path: resolved,
            exe_dir,
            exe_name,
            is_companion,
            install_method,
            can_self_update,
            plan,
        }
    }
}

fn is_inside_macos_app_bundle(exe_path: &Path) -> bool {
    let Some(macos_dir) = exe_path.parent() else {
        return false;
    };
    let Some(contents_dir) = macos_dir.parent() else {
        return false;
    };
    let Some(app_dir) = contents_dir.parent() else {
        return false;
    };
    macos_dir.file_name().and_then(|s| s.to_str()) == Some("MacOS")
        && contents_dir.file_name().and_then(|s| s.to_str()) == Some("Contents")
        && app_dir
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|n| n.ends_with(".app"))
}

pub fn is_dev_build_path(exe_path: &Path) -> bool {
    let norm = exe_path.to_string_lossy().replace('\\', "/");
    norm.contains("/target/debug/") || norm.contains("/target/release/deps/")
}

fn probe_dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(
        ".flydigi-write-probe-{}-{}.tmp",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

// ============================================================================
// GitHub Release Discovery & Checksum Verification
// ============================================================================

#[derive(Debug, Clone)]
pub struct ReleaseInfo {
    pub version: String,
    pub tag: String,
    pub html_url: String,
    pub release_notes: String,
    pub assets: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseResponse {
    tag_name: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

fn build_http_client() -> Result<reqwest::Client> {
    let ua = format!("flydigi-open-station/{}", env!("CARGO_PKG_VERSION"));
    reqwest::Client::builder()
        .user_agent(ua)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(FlydigiError::Http)
}

fn build_download_client() -> Result<reqwest::Client> {
    let ua = format!("flydigi-open-station/{}", env!("CARGO_PKG_VERSION"));
    reqwest::Client::builder()
        .user_agent(ua)
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(FlydigiError::Http)
}

pub async fn fetch_latest_release(api_url_override: Option<&str>) -> Result<ReleaseInfo> {
    let client = build_http_client()?;
    let env_override = std::env::var(UPDATE_API_URL_ENV)
        .ok()
        .filter(|s| !s.trim().is_empty());
    let effective_override = api_url_override.or(env_override.as_deref());
    let api_url = effective_override.unwrap_or(RELEASES_API_URL);

    let api_attempt = client
        .get(api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;

    match api_attempt {
        Ok(resp) if resp.status().is_success() => {
            let parsed: GithubReleaseResponse = resp.json().await?;
            let version = normalize_version(&parsed.tag_name);
            let mut assets = HashMap::new();
            for a in parsed.assets {
                assets.insert(a.name, a.browser_download_url);
            }
            let html_url = if parsed.html_url.is_empty() {
                format!(
                    "https://github.com/{GITHUB_REPO}/releases/tag/{}",
                    parsed.tag_name
                )
            } else {
                parsed.html_url
            };
            Ok(ReleaseInfo {
                version,
                tag: parsed.tag_name,
                html_url,
                release_notes: parsed.body.unwrap_or_default(),
                assets,
            })
        }
        Ok(resp) if effective_override.is_none() => {
            let status = resp.status();
            // Fallback to unauthenticated web redirect (immune to GitHub 60/hr API rate limits).
            fetch_latest_release_via_redirect(&client).await.map_err(|_| {
                FlydigiError::Protocol(format!(
                    "GitHub release check returned HTTP {status} and redirect fallback failed"
                ))
            })
        }
        Ok(resp) => Err(FlydigiError::Protocol(format!(
            "Update endpoint {api_url} returned HTTP {}",
            resp.status()
        ))),
        Err(err) if effective_override.is_none() => {
            fetch_latest_release_via_redirect(&client)
                .await
                .map_err(|_| FlydigiError::Http(err))
        }
        Err(err) => Err(FlydigiError::Http(err)),
    }
}

async fn fetch_latest_release_via_redirect(client: &reqwest::Client) -> Result<ReleaseInfo> {
    let resp = client.get(RELEASES_LATEST_WEB_URL).send().await?;
    if !resp.status().is_success() {
        return Err(FlydigiError::Protocol(format!(
            "GitHub latest release redirect returned HTTP {}",
            resp.status()
        )));
    }
    let final_url = resp.url().as_str().to_string();
    let tag = final_url
        .rsplit("/releases/tag/")
        .next()
        .filter(|s| *s != final_url && !s.is_empty())
        .map(|s| s.split(['?', '#']).next().unwrap_or(s).to_string())
        .ok_or_else(|| {
            FlydigiError::Protocol(format!(
                "Could not extract release tag from redirect URL '{final_url}'"
            ))
        })?;

    let base = format!("https://github.com/{GITHUB_REPO}/releases/download/{tag}");
    let known_assets = [
        SHA256SUMS_ASSET,
        "flydigi-linux-x64.tar.gz",
        "flydigi-open-station-linux-x64.deb",
        "flydigi-macos-arm64.tar.gz",
        "Flydigi-Open-Station-macOS-arm64.dmg",
        "flydigi-macos-x64.tar.gz",
        "Flydigi-Open-Station-macOS-x64.dmg",
        "flydigi-companion-windows-x64.exe",
        "flydigi-windows-x64.exe",
        "Flydigi-Open-Station-Setup-x64.exe",
    ];
    let mut assets = HashMap::new();
    for name in known_assets {
        assets.insert(name.to_string(), format!("{base}/{name}"));
    }

    Ok(ReleaseInfo {
        version: normalize_version(&tag),
        tag,
        html_url: final_url,
        release_notes: String::new(),
        assets,
    })
}

pub fn parse_sha256sums(contents: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in contents.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(raw_name) = parts.next() else {
            continue;
        };
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let name = raw_name
            .trim_start_matches('*')
            .trim_start_matches("./")
            .rsplit('/')
            .next()
            .unwrap_or(raw_name);
        map.insert(name.to_string(), hash.to_ascii_lowercase());
    }
    map
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn verify_sha256(bytes: &[u8], expected_hex: &str, asset_name: &str) -> Result<()> {
    let actual = sha256_hex(bytes);
    let expected = expected_hex.trim().to_ascii_lowercase();
    if actual != expected {
        return Err(FlydigiError::Safety(format!(
            "SHA-256 checksum mismatch for {asset_name}: expected {expected}, got {actual}"
        )));
    }
    Ok(())
}

async fn download_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>> {
    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        return Err(FlydigiError::Protocol(format!(
            "Failed to download {url}: HTTP {}",
            resp.status()
        )));
    }
    Ok(resp.bytes().await?.to_vec())
}

// ============================================================================
// Atomic Binary Installation & Cleanup
// ============================================================================

/// Extract `flydigi` and `flydigi-companion` from a verified `.tar.gz` and atomically
/// swap them into `exe_dir`.
pub fn install_unix_tarball_into_dir(
    tarball_bytes: &[u8],
    exe_dir: &Path,
    primary_exe_name: &str,
    new_version: &str,
) -> Result<Vec<PathBuf>> {
    let gz = GzDecoder::new(tarball_bytes);
    let mut archive = Archive::new(gz);
    let mut extracted: HashMap<String, Vec<u8>> = HashMap::new();

    for entry in archive.entries()? {
        let mut entry = entry?;
        let fname = {
            let path = entry.path()?;
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if name != "flydigi" && name != "flydigi-companion" {
                continue;
            }
            name.to_string()
        };
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf)?;
        if !buf.is_empty() {
            extracted.insert(fname, buf);
        }
    }

    let primary_key = if primary_exe_name.contains("companion") {
        "flydigi-companion"
    } else {
        "flydigi"
    };
    if !extracted.contains_key(primary_key) {
        return Err(FlydigiError::InvalidImage(format!(
            "Release archive is missing expected binary '{primary_key}'"
        )));
    }

    let sibling_key = if primary_key == "flydigi-companion" {
        "flydigi"
    } else {
        "flydigi-companion"
    };

    let mut targets: Vec<(String, PathBuf)> = vec![(primary_key.to_string(), exe_dir.join(primary_exe_name))];
    let sibling_path = exe_dir.join(sibling_key);
    if sibling_path.exists() && extracted.contains_key(sibling_key) {
        targets.push((sibling_key.to_string(), sibling_path));
    }

    let pid = std::process::id();
    let mut updated_paths = Vec::new();

    for (key, dest_path) in targets {
        let bytes = extracted.get(&key).expect("checked present");
        let stage_path = exe_dir.join(format!(".{key}.update.{pid}.tmp"));
        fs::write(&stage_path, bytes)?;
        set_executable_permissions(&stage_path)?;
        strip_macos_quarantine(&stage_path);
        if let Err(err) = fs::rename(&stage_path, &dest_path) {
            let _ = fs::remove_file(&stage_path);
            return Err(FlydigiError::Io(err));
        }
        updated_paths.push(dest_path);
    }

    // If installed inside a macOS .app bundle, keep Info.plist version metadata in sync.
    if is_inside_macos_app_bundle(&exe_dir.join(primary_exe_name))
        && let Some(contents_dir) = exe_dir.parent()
    {
        let plist_path = contents_dir.join("Info.plist");
        if plist_path.is_file() {
            let _ = update_macos_info_plist(&plist_path, new_version);
        }
    }

    Ok(updated_paths)
}

/// Atomically replace a Windows `.exe` using the safe rename-running-to-`.old` swap pattern.
pub fn swap_windows_executable(dest_path: &Path, new_bytes: &[u8]) -> Result<()> {
    let Some(parent) = dest_path.parent() else {
        return Err(FlydigiError::Protocol(format!(
            "Invalid executable path: {}",
            dest_path.display()
        )));
    };
    let Some(fname) = dest_path.file_name().and_then(|s| s.to_str()) else {
        return Err(FlydigiError::Protocol(format!(
            "Invalid executable filename: {}",
            dest_path.display()
        )));
    };

    let stage_path = parent.join(format!("{fname}.new"));
    let backup_path = parent.join(format!("{fname}.old"));

    let _ = fs::remove_file(&stage_path);
    let _ = fs::remove_file(&backup_path);

    fs::write(&stage_path, new_bytes)?;

    let had_existing = dest_path.exists();
    if had_existing && let Err(err) = fs::rename(dest_path, &backup_path) {
        let _ = fs::remove_file(&stage_path);
        return Err(FlydigiError::Io(err));
    }

    if let Err(err) = fs::rename(&stage_path, dest_path) {
        // Attempt rollback so the installation is never left broken.
        if had_existing {
            let _ = fs::rename(&backup_path, dest_path);
        }
        let _ = fs::remove_file(&stage_path);
        return Err(FlydigiError::Io(err));
    }

    Ok(())
}

/// Update `CFBundleVersion` and `CFBundleShortVersionString` in a macOS `Info.plist`.
pub fn update_macos_info_plist(plist_path: &Path, new_version: &str) -> Result<()> {
    let text = fs::read_to_string(plist_path)?;
    let updated = replace_plist_string_value(&text, "CFBundleVersion", new_version);
    let updated = replace_plist_string_value(&updated, "CFBundleShortVersionString", new_version);
    if updated != text {
        fs::write(plist_path, updated)?;
    }
    Ok(())
}

fn replace_plist_string_value(plist: &str, key: &str, new_val: &str) -> String {
    let needle = format!("<key>{key}</key>");
    let Some(key_pos) = plist.find(&needle) else {
        return plist.to_string();
    };
    let after_key = &plist[key_pos + needle.len()..];
    let Some(str_start_rel) = after_key.find("<string>") else {
        return plist.to_string();
    };
    let val_start = key_pos + needle.len() + str_start_rel + "<string>".len();
    let Some(str_end_rel) = plist[val_start..].find("</string>") else {
        return plist.to_string();
    };
    let val_end = val_start + str_end_rel;
    let mut out = String::with_capacity(plist.len() + new_val.len());
    out.push_str(&plist[..val_start]);
    out.push_str(new_val);
    out.push_str(&plist[val_end..]);
    out
}

fn set_executable_permissions(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(path, perms)?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

fn strip_macos_quarantine(path: &Path) {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("xattr")
            .args(["-d", "com.apple.quarantine"])
            .arg(path)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
    }
}

/// Remove leftover `.old` / `.tmp` artifacts left behind by a previous self-update.
pub fn cleanup_old_binaries() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    for name in [
        "flydigi.exe.old",
        "flydigi-companion.exe.old",
        "flydigi.exe.new",
        "flydigi-companion.exe.new",
    ] {
        let p = dir.join(name);
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
}

// ============================================================================
// Graceful In-Place Process Restart
// ============================================================================

pub fn build_restart_args(raw_args: &[OsString], is_companion: bool) -> Vec<OsString> {
    let mut args: Vec<OsString> = raw_args.to_vec();
    let has_no_open = args
        .iter()
        .any(|a| a == "--no-open" || a == "--background");
    let is_ui_subcmd = args
        .first()
        .is_some_and(|a| a == "ui" || a == "station");
    if (is_companion || is_ui_subcmd) && !has_no_open {
        args.push(OsString::from("--no-open"));
    }
    args
}

/// Replace or relaunch the executable described by `layout` after TCP listeners have been dropped.
///
/// Uses the pre-swap `InstallLayout` captured at startup so Linux `/proc/self/exe`
/// (`<path> (deleted)` after atomic rename) and Windows `.old` renames never resolve
/// to the stale unlinked/renamed binary.
///
/// On Unix, replaces the process in-place via `exec` (preserving PID for systemd / launchd).
/// On Windows, spawns the updated binary detached and returns `Ok(())` so the old process exits.
pub fn restart_current_process(layout: &InstallLayout) -> Result<()> {
    let raw_args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let args = build_restart_args(&raw_args, layout.is_companion);

    let mut cmd = std::process::Command::new(&layout.exe_path);
    cmd.args(&args).env(AFTER_UPDATE_ENV, "1");

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let err = cmd.exec();
        Err(FlydigiError::Io(err))
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        if layout.is_companion {
            cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
        }
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        cmd.spawn()?;
        Ok(())
    }

    #[cfg(not(any(unix, target_os = "windows")))]
    {
        cmd.spawn()?;
        Ok(())
    }
}

// ============================================================================
// Persistent Settings & Runtime State Manager
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedUpdateSettings {
    auto_update_enabled: bool,
}

impl Default for PersistedUpdateSettings {
    fn default() -> Self {
        Self {
            auto_update_enabled: true,
        }
    }
}

#[derive(Debug, Clone)]
struct UpdaterRuntimeState {
    auto_update_enabled: bool,
    state: String,
    latest_version: Option<String>,
    update_available: bool,
    release_url: Option<String>,
    download_url: Option<String>,
    release_notes: Option<String>,
    checked_at: Option<String>,
    error: Option<String>,
    latest_release: Option<ReleaseInfo>,
}

#[derive(Debug, Clone)]
pub enum ApplyUpdateError {
    HardwareBusy(String),
    CannotSelfUpdate(String),
    NoUpdateAvailable(String),
    Failed(String),
}

impl std::fmt::Display for ApplyUpdateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::HardwareBusy(m)
            | Self::CannotSelfUpdate(m)
            | Self::NoUpdateAvailable(m)
            | Self::Failed(m) => f.write_str(m),
        }
    }
}

pub struct CompanionUpdater {
    storage_dir: PathBuf,
    current_version: String,
    layout: InstallLayout,
    api_url_override: Option<String>,
    state: Mutex<UpdaterRuntimeState>,
    op_lock: tokio::sync::Mutex<()>,
    restart_tx: watch::Sender<Option<String>>,
}

impl CompanionUpdater {
    pub fn new(storage_dir: PathBuf, session_auto_update_allowed: bool) -> Arc<Self> {
        Self::with_options(
            storage_dir,
            env!("CARGO_PKG_VERSION").to_string(),
            InstallLayout::detect(),
            None,
            session_auto_update_allowed,
        )
    }

    pub fn with_options(
        storage_dir: PathBuf,
        current_version: String,
        layout: InstallLayout,
        api_url_override: Option<String>,
        session_auto_update_allowed: bool,
    ) -> Arc<Self> {
        let persisted = load_settings(&storage_dir);
        let auto_enabled =
            session_auto_update_allowed && !auto_update_disabled_by_env() && persisted.auto_update_enabled;
        let (restart_tx, _) = watch::channel(None);

        Arc::new(Self {
            storage_dir,
            current_version,
            layout,
            api_url_override,
            state: Mutex::new(UpdaterRuntimeState {
                auto_update_enabled: auto_enabled,
                state: "idle".to_string(),
                latest_version: None,
                update_available: false,
                release_url: Some(RELEASES_LATEST_WEB_URL.to_string()),
                download_url: None,
                release_notes: None,
                checked_at: None,
                error: None,
                latest_release: None,
            }),
            op_lock: tokio::sync::Mutex::new(()),
            restart_tx,
        })
    }

    pub fn subscribe_restart(&self) -> watch::Receiver<Option<String>> {
        self.restart_tx.subscribe()
    }

    pub fn install_layout(&self) -> &InstallLayout {
        &self.layout
    }

    pub fn restart_current_process(&self) -> Result<()> {
        restart_current_process(&self.layout)
    }

    pub fn status(&self) -> CompanionUpdateStatusDto {
        let g = self.state.lock().unwrap();
        CompanionUpdateStatusDto {
            current_version: self.current_version.clone(),
            latest_version: g.latest_version.clone(),
            update_available: g.update_available,
            auto_update_enabled: g.auto_update_enabled,
            can_self_update: self.layout.can_self_update,
            install_method: self.layout.install_method.clone(),
            state: g.state.clone(),
            release_url: g.release_url.clone(),
            download_url: g.download_url.clone(),
            release_notes: g.release_notes.clone(),
            checked_at: g.checked_at.clone(),
            error: g.error.clone(),
        }
    }

    pub fn set_auto_update_enabled(&self, enabled: bool) -> Result<CompanionUpdateStatusDto> {
        save_settings(
            &self.storage_dir,
            &PersistedUpdateSettings {
                auto_update_enabled: enabled,
            },
        )?;
        {
            let mut g = self.state.lock().unwrap();
            g.auto_update_enabled = enabled;
        }
        Ok(self.status())
    }

    pub async fn check_now(&self) -> CompanionUpdateStatusDto {
        let _guard = self.op_lock.lock().await;
        self.check_locked().await
    }

    async fn check_locked(&self) -> CompanionUpdateStatusDto {
        {
            let mut g = self.state.lock().unwrap();
            if g.state == "restarting" {
                return self.status_from_guard(&g);
            }
            g.state = "checking".to_string();
            g.error = None;
        }

        let res = fetch_latest_release(self.api_url_override.as_deref()).await;
        let now = Utc::now().to_rfc3339();
        let mut g = self.state.lock().unwrap();
        g.checked_at = Some(now);

        match res {
            Ok(release) => {
                let newer = is_newer_version(&self.current_version, &release.version);
                let manual_url = self
                    .layout
                    .plan
                    .preferred_manual_asset(&self.layout.install_method)
                    .and_then(|asset| release.assets.get(asset).cloned())
                    .or_else(|| Some(release.html_url.clone()));
                g.latest_version = Some(release.version.clone());
                g.update_available = newer;
                g.release_url = Some(release.html_url.clone());
                g.download_url = manual_url;
                g.release_notes = if release.release_notes.trim().is_empty() {
                    None
                } else {
                    Some(release.release_notes.clone())
                };
                g.state = if newer {
                    "available".to_string()
                } else {
                    "up_to_date".to_string()
                };
                g.error = None;
                g.latest_release = Some(release);
            }
            Err(err) => {
                g.state = "error".to_string();
                g.error = Some(err.to_string());
            }
        }
        self.status_from_guard(&g)
    }

    /// Download, verify SHA-256, atomically replace the companion binary(ies), and
    /// optionally schedule an in-place daemon restart.
    pub async fn apply_update(
        &self,
        force: bool,
        schedule_restart: bool,
        is_hw_busy: impl Fn() -> bool,
    ) -> std::result::Result<CompanionUpdateStatusDto, ApplyUpdateError> {
        let _guard = self.op_lock.lock().await;

        if is_hw_busy() {
            return Err(ApplyUpdateError::HardwareBusy(
                "A firmware update or screen upload is in progress. Wait for it to finish before updating the companion."
                    .into(),
            ));
        }

        if !self.layout.can_self_update {
            return Err(ApplyUpdateError::CannotSelfUpdate(format!(
                "Automatic replacement is unavailable for this installation ({}). Download the latest installer from GitHub Releases.",
                self.layout.install_method
            )));
        }

        // Refresh release metadata if not yet checked or if no update was cached.
        let cached_release = { self.state.lock().unwrap().latest_release.clone() };
        let release = match cached_release {
            Some(rel) if force || is_newer_version(&self.current_version, &rel.version) => rel,
            _ => {
                self.check_locked().await;
                let g = self.state.lock().unwrap();
                if let Some(err) = &g.error {
                    return Err(ApplyUpdateError::Failed(err.clone()));
                }
                match g.latest_release.clone() {
                    Some(rel) => rel,
                    None => {
                        return Err(ApplyUpdateError::Failed(
                            "Could not resolve latest release metadata".into(),
                        ));
                    }
                }
            }
        };

        if !force && !is_newer_version(&self.current_version, &release.version) {
            return Err(ApplyUpdateError::NoUpdateAvailable(format!(
                "Companion v{} is already up to date (latest v{}).",
                self.current_version, release.version
            )));
        }

        if is_hw_busy() {
            return Err(ApplyUpdateError::HardwareBusy(
                "Hardware write started before companion update could install.".into(),
            ));
        }

        self.set_state("downloading", None);

        let dl_client = build_download_client()
            .map_err(|e| self.fail_apply(format!("HTTP client init failed: {e}")))?;

        let sums_url = release
            .assets
            .get(SHA256SUMS_ASSET)
            .ok_or_else(|| {
                self.fail_apply(format!(
                    "Release {} is missing {SHA256SUMS_ASSET}; refusing unverified update.",
                    release.tag
                ))
            })?;
        let sums_bytes = download_bytes(&dl_client, sums_url)
            .await
            .map_err(|e| self.fail_apply(format!("Failed to fetch {SHA256SUMS_ASSET}: {e}")))?;
        let sums_text = String::from_utf8_lossy(&sums_bytes);
        let checksums = parse_sha256sums(&sums_text);

        match &self.layout.plan {
            PlatformAssetPlan::UnixTarball { asset_name, .. } => {
                let asset_url = release.assets.get(*asset_name).ok_or_else(|| {
                    self.fail_apply(format!(
                        "Release {} does not contain asset '{asset_name}'.",
                        release.tag
                    ))
                })?;
                let expected_hash = checksums.get(*asset_name).ok_or_else(|| {
                    self.fail_apply(format!(
                        "{SHA256SUMS_ASSET} is missing checksum for '{asset_name}'."
                    ))
                })?;

                let archive_bytes = download_bytes(&dl_client, asset_url)
                    .await
                    .map_err(|e| self.fail_apply(format!("Failed to download {asset_name}: {e}")))?;

                self.set_state("verifying", None);
                verify_sha256(&archive_bytes, expected_hash, asset_name)
                    .map_err(|e| self.fail_apply(e.to_string()))?;

                if is_hw_busy() {
                    self.set_state("available", None);
                    return Err(ApplyUpdateError::HardwareBusy(
                        "Hardware write started during download; deferring companion update."
                            .into(),
                    ));
                }

                self.set_state("installing", None);
                let exe_dir = self.layout.exe_dir.clone();
                let exe_name = self.layout.exe_name.clone();
                let new_ver = release.version.clone();
                tokio::task::spawn_blocking(move || {
                    install_unix_tarball_into_dir(&archive_bytes, &exe_dir, &exe_name, &new_ver)
                })
                .await
                .map_err(|e| self.fail_apply(format!("Install worker panicked: {e}")))?
                .map_err(|e| self.fail_apply(format!("Failed to replace binaries: {e}")))?;
            }
            PlatformAssetPlan::WindowsExecutables {
                companion_asset,
                cli_asset,
                ..
            } => {
                let (primary_asset, sibling_asset, sibling_dest_name) = if self.layout.is_companion
                {
                    (*companion_asset, *cli_asset, "flydigi.exe")
                } else {
                    (*cli_asset, *companion_asset, "flydigi-companion.exe")
                };

                let primary_url = release.assets.get(primary_asset).ok_or_else(|| {
                    self.fail_apply(format!(
                        "Release {} does not contain asset '{primary_asset}'.",
                        release.tag
                    ))
                })?;
                let primary_hash = checksums.get(primary_asset).ok_or_else(|| {
                    self.fail_apply(format!(
                        "{SHA256SUMS_ASSET} is missing checksum for '{primary_asset}'."
                    ))
                })?;

                let primary_bytes = download_bytes(&dl_client, primary_url)
                    .await
                    .map_err(|e| {
                        self.fail_apply(format!("Failed to download {primary_asset}: {e}"))
                    })?;

                // Optionally download sibling binary if it exists beside the running exe.
                let sibling_dest = self.layout.exe_dir.join(sibling_dest_name);
                let sibling_payload = if sibling_dest.exists()
                    && let (Some(s_url), Some(s_hash)) =
                        (release.assets.get(sibling_asset), checksums.get(sibling_asset))
                {
                    match download_bytes(&dl_client, s_url).await {
                        Ok(bytes) => Some((bytes, s_hash.clone(), sibling_dest)),
                        Err(_) => None,
                    }
                } else {
                    None
                };

                self.set_state("verifying", None);
                verify_sha256(&primary_bytes, primary_hash, primary_asset)
                    .map_err(|e| self.fail_apply(e.to_string()))?;
                if let Some((ref s_bytes, ref s_hash, _)) = sibling_payload {
                    verify_sha256(s_bytes, s_hash, sibling_asset)
                        .map_err(|e| self.fail_apply(e.to_string()))?;
                }

                if is_hw_busy() {
                    self.set_state("available", None);
                    return Err(ApplyUpdateError::HardwareBusy(
                        "Hardware write started during download; deferring companion update."
                            .into(),
                    ));
                }

                self.set_state("installing", None);
                let primary_dest = self.layout.exe_path.clone();
                tokio::task::spawn_blocking(move || -> Result<()> {
                    swap_windows_executable(&primary_dest, &primary_bytes)?;
                    if let Some((s_bytes, _, s_dest)) = sibling_payload {
                        // Best-effort sibling update; don't abort if another CLI session holds a lock.
                        let _ = swap_windows_executable(&s_dest, &s_bytes);
                    }
                    Ok(())
                })
                .await
                .map_err(|e| self.fail_apply(format!("Install worker panicked: {e}")))?
                .map_err(|e| self.fail_apply(format!("Failed to replace executable: {e}")))?;
            }
            PlatformAssetPlan::Unsupported => {
                return Err(ApplyUpdateError::CannotSelfUpdate(
                    "Automatic updates are not available for this OS/architecture.".into(),
                ));
            }
        }

        if schedule_restart {
            self.set_state("restarting", None);
            let tx = self.restart_tx.clone();
            let ver = release.version.clone();
            tokio::spawn(async move {
                // Allow any in-flight HTTP response to flush cleanly before shutting down listeners.
                tokio::time::sleep(Duration::from_millis(250)).await;
                let _ = tx.send(Some(ver));
            });
        } else {
            let mut g = self.state.lock().unwrap();
            g.state = "up_to_date".to_string();
            g.update_available = false;
            g.error = None;
        }

        Ok(self.status())
    }

    /// Spawn the background auto-update supervisor task for a running daemon.
    pub fn spawn_background_loop(
        self: Arc<Self>,
        is_hw_busy: Arc<dyn Fn() -> bool + Send + Sync>,
    ) {
        tokio::spawn(async move {
            tokio::time::sleep(AUTO_UPDATE_INITIAL_DELAY).await;
            loop {
                let status = self.check_now().await;
                let auto_apply_allowed = status.update_available
                    && status.auto_update_enabled
                    && status.can_self_update
                    && !cfg!(debug_assertions)
                    && !is_dev_build_path(&self.layout.exe_path);

                if auto_apply_allowed {
                    let latest = status.latest_version.as_deref().unwrap_or("latest");
                    println!(
                        "Companion update available: v{} -> v{latest}. Installing automatically...",
                        status.current_version
                    );
                    match self
                        .apply_update(false, true, || is_hw_busy())
                        .await
                    {
                        Ok(_) => {
                            println!(
                                "Companion updated to v{latest}; restarting seamlessly..."
                            );
                            return;
                        }
                        Err(ApplyUpdateError::HardwareBusy(msg)) => {
                            eprintln!("Auto-update deferred: {msg}");
                            tokio::time::sleep(AUTO_UPDATE_BUSY_RETRY).await;
                            continue;
                        }
                        Err(err) => {
                            eprintln!("Auto-update failed: {err}");
                        }
                    }
                } else if status.update_available && !status.can_self_update {
                    let latest = status.latest_version.as_deref().unwrap_or("latest");
                    println!(
                        "Companion v{latest} is available (installed via {}). Download at {}",
                        status.install_method,
                        status
                            .release_url
                            .as_deref()
                            .unwrap_or(RELEASES_LATEST_WEB_URL)
                    );
                }

                tokio::time::sleep(AUTO_UPDATE_CHECK_INTERVAL).await;
            }
        });
    }

    fn set_state(&self, state: &str, err: Option<String>) {
        let mut g = self.state.lock().unwrap();
        g.state = state.to_string();
        g.error = err;
    }

    fn fail_apply(&self, msg: String) -> ApplyUpdateError {
        self.set_state("error", Some(msg.clone()));
        ApplyUpdateError::Failed(msg)
    }

    fn status_from_guard(&self, g: &UpdaterRuntimeState) -> CompanionUpdateStatusDto {
        CompanionUpdateStatusDto {
            current_version: self.current_version.clone(),
            latest_version: g.latest_version.clone(),
            update_available: g.update_available,
            auto_update_enabled: g.auto_update_enabled,
            can_self_update: self.layout.can_self_update,
            install_method: self.layout.install_method.clone(),
            state: g.state.clone(),
            release_url: g.release_url.clone(),
            download_url: g.download_url.clone(),
            release_notes: g.release_notes.clone(),
            checked_at: g.checked_at.clone(),
            error: g.error.clone(),
        }
    }
}

fn load_settings(storage_dir: &Path) -> PersistedUpdateSettings {
    let path = storage_dir.join(SETTINGS_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings(storage_dir: &Path, settings: &PersistedUpdateSettings) -> Result<()> {
    fs::create_dir_all(storage_dir)?;
    let path = storage_dir.join(SETTINGS_FILE);
    let json = serde_json::to_string_pretty(settings)?;
    fs::write(path, json)?;
    Ok(())
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::Compression;
    use flate2::write::GzEncoder;

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("{prefix}_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn build_test_tarball(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        {
            let mut tar = tar::Builder::new(&mut gz);
            for (name, data) in entries {
                let mut header = tar::Header::new_gnu();
                header.set_size(data.len() as u64);
                header.set_mode(0o755);
                header.set_cksum();
                tar.append_data(&mut header, *name, *data).unwrap();
            }
            tar.finish().unwrap();
        }
        gz.finish().unwrap()
    }

    #[test]
    fn semver_comparison_handles_tags_and_prereleases() {
        assert!(is_newer_version("0.1.0", "0.1.1"));
        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.1.0-rc.1", "0.1.0"));
        assert!(is_newer_version("0.1.0-rc.1", "0.1.0-rc.2"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.1.0", "v0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0-rc.1"));
        assert!(!is_newer_version("0.1.0", "not-a-version"));
    }

    #[test]
    fn sha256sums_parser_and_verifier_work_and_reject_mismatches() {
        let payload = b"flydigi-binary-payload-v0.2.0";
        let digest = sha256_hex(payload);
        let sums_txt = format!(
            "# comment\n{digest}  flydigi-linux-x64.tar.gz\n{digest} *./flydigi-windows-x64.exe\nshort bad.bin\n"
        );
        let parsed = parse_sha256sums(&sums_txt);
        assert_eq!(parsed.get("flydigi-linux-x64.tar.gz"), Some(&digest));
        assert_eq!(parsed.get("flydigi-windows-x64.exe"), Some(&digest));
        assert!(!parsed.contains_key("bad.bin"));

        verify_sha256(payload, &digest, "flydigi-linux-x64.tar.gz").unwrap();
        let err = verify_sha256(b"tampered", &digest, "flydigi-linux-x64.tar.gz").unwrap_err();
        assert!(err.to_string().contains("checksum mismatch"));
    }

    #[test]
    fn unix_tarball_install_atomically_replaces_primary_and_sibling() {
        let dir = make_temp_dir("flydigi_unix_swap");
        fs::write(dir.join("flydigi"), b"old-cli").unwrap();
        fs::write(dir.join("flydigi-companion"), b"old-companion").unwrap();

        let tarball = build_test_tarball(&[
            ("flydigi", b"new-cli-0.2.0"),
            ("flydigi-companion", b"new-companion-0.2.0"),
            ("LICENSE", b"MIT"),
        ]);

        let updated =
            install_unix_tarball_into_dir(&tarball, &dir, "flydigi-companion", "0.2.0").unwrap();
        assert_eq!(updated.len(), 2);
        assert_eq!(fs::read(dir.join("flydigi-companion")).unwrap(), b"new-companion-0.2.0");
        assert_eq!(fs::read(dir.join("flydigi")).unwrap(), b"new-cli-0.2.0");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_executable_swap_creates_old_backup_and_replaces_binary() {
        let dir = make_temp_dir("flydigi_win_swap");
        let exe = dir.join("flydigi-companion.exe");
        fs::write(&exe, b"old-exe-v0.1.0").unwrap();

        swap_windows_executable(&exe, b"new-exe-v0.2.0").unwrap();
        assert_eq!(fs::read(&exe).unwrap(), b"new-exe-v0.2.0");
        assert_eq!(
            fs::read(dir.join("flydigi-companion.exe.old")).unwrap(),
            b"old-exe-v0.1.0"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn macos_info_plist_version_patching_updates_both_keys() {
        let dir = make_temp_dir("flydigi_plist");
        let plist = dir.join("Info.plist");
        fs::write(
            &plist,
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
</dict></plist>"#,
        )
        .unwrap();

        update_macos_info_plist(&plist, "0.2.3").unwrap();
        let after = fs::read_to_string(&plist).unwrap();
        assert!(after.contains("<key>CFBundleVersion</key><string>0.2.3</string>"));
        assert!(after.contains("<key>CFBundleShortVersionString</key><string>0.2.3</string>"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn restart_args_add_no_open_for_companion_and_ui() {
        let args = build_restart_args(&[], true);
        assert_eq!(args, vec![OsString::from("--no-open")]);

        let args2 = build_restart_args(&[OsString::from("ui"), OsString::from("--live")], false);
        assert_eq!(
            args2,
            vec![
                OsString::from("ui"),
                OsString::from("--live"),
                OsString::from("--no-open"),
            ]
        );

        let args3 = build_restart_args(&[OsString::from("daemon"), OsString::from("--live")], false);
        assert_eq!(
            args3,
            vec![OsString::from("daemon"), OsString::from("--live")]
        );
    }

    #[tokio::test]
    async fn end_to_end_mock_release_check_verify_and_install() {
        let dir = make_temp_dir("flydigi_e2e_update");
        let storage_dir = dir.join("storage");
        let bin_dir = dir.join("bin");
        fs::create_dir_all(&bin_dir).unwrap();
        let primary_exe = bin_dir.join("flydigi-companion");
        let sibling_exe = bin_dir.join("flydigi");
        fs::write(&primary_exe, b"old-companion-0.1.0").unwrap();
        fs::write(&sibling_exe, b"old-cli-0.1.0").unwrap();

        let tarball = build_test_tarball(&[
            ("flydigi", b"verified-cli-0.2.0"),
            ("flydigi-companion", b"verified-companion-0.2.0"),
        ]);
        let tarball_hash = sha256_hex(&tarball);
        let sums = format!("{tarball_hash}  flydigi-linux-x64.tar.gz\n");

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let base = format!("http://{addr}");

        let tarball_bytes = Arc::new(tarball);
        let sums_str = Arc::new(sums);
        let base_for_json = base.clone();
        let app = axum::Router::new()
            .route(
                "/latest",
                axum::routing::get(move || {
                    let b = base_for_json.clone();
                    async move {
                        axum::Json(serde_json::json!({
                            "tag_name": "v0.2.0",
                            "html_url": format!("{b}/releases/v0.2.0"),
                            "body": "Bug fixes and improvements",
                            "assets": [
                                { "name": "flydigi-linux-x64.tar.gz", "browser_download_url": format!("{b}/dl/tarball") },
                                { "name": "SHA256SUMS.txt", "browser_download_url": format!("{b}/dl/sums") }
                            ]
                        }))
                    }
                }),
            )
            .route(
                "/dl/tarball",
                axum::routing::get({
                    let bytes = Arc::clone(&tarball_bytes);
                    move || async move { bytes.as_ref().clone() }
                }),
            )
            .route(
                "/dl/sums",
                axum::routing::get({
                    let s = Arc::clone(&sums_str);
                    move || async move { s.as_ref().clone() }
                }),
            );

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let layout = InstallLayout::detect_for(
            &primary_exe,
            PlatformAssetPlan::for_target("linux", "x86_64"),
        );
        assert!(layout.can_self_update);

        let updater = CompanionUpdater::with_options(
            storage_dir,
            "0.1.0".into(),
            layout,
            Some(format!("{base}/latest")),
            true,
        );

        let checked = updater.check_now().await;
        assert!(checked.update_available);
        assert_eq!(checked.latest_version.as_deref(), Some("0.2.0"));
        assert_eq!(checked.state, "available");

        // Refuses while hardware write is active
        let busy_err = updater
            .apply_update(false, false, || true)
            .await
            .unwrap_err();
        assert!(matches!(busy_err, ApplyUpdateError::HardwareBusy(_)));

        // Succeeds when hardware is idle
        let applied = updater
            .apply_update(false, false, || false)
            .await
            .unwrap();
        assert_eq!(applied.state, "up_to_date");
        assert_eq!(fs::read(&primary_exe).unwrap(), b"verified-companion-0.2.0");
        assert_eq!(fs::read(&sibling_exe).unwrap(), b"verified-cli-0.2.0");

        let _ = fs::remove_dir_all(&dir);
    }
}
