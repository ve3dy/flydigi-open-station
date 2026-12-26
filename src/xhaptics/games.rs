//! X-Haptics game catalog, Linux `/proc` running-game scanner (including Proton/Wine `.exe`),
//! and persistent JSON store (`~/.local/share/flydigi-linux/xhaptics_state.json`).

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{FlydigiError, Result};
use crate::xhaptics::dsp::{DspCatalog, XHapticsGameConfig};
use crate::xhaptics::telemetry::RacingTelemetryConfig;

/// Per-game X-Haptics profile entry (built-in or user-custom).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsGame {
    pub id: String,
    pub name: String,
    pub exe_name: String,
    #[serde(default)]
    pub process_path: Option<String>,
    /// `"builtin"` or `"user-custom"`.
    pub catalog_source: String,
    pub supported_backends: Vec<String>,
    pub selected_backend: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub installed: bool,
    #[serde(default)]
    pub running_pid: Option<u32>,
    pub realtime_audio: XHapticsGameConfig,
    pub racing_telemetry: RacingTelemetryConfig,
}

/// Information about a matched running Linux/Proton/Wine process from `/proc`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningProcessInfo {
    pub pid: u32,
    pub comm: String,
    pub cmdline: String,
    pub exe_basename: Option<String>,
    pub matched_game_id: Option<String>,
}

/// Serializable state persisted in `xhaptics_state.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsStoreState {
    pub global_audio: XHapticsGameConfig,
    pub global_racing: RacingTelemetryConfig,
    pub active_scope: String,
    pub games: Vec<XHapticsGame>,
}

/// Persistent JSON store managing global X-Haptics configs and per-game profiles.
#[derive(Debug, Clone)]
pub struct XHapticsStore {
    path: PathBuf,
    state: XHapticsStoreState,
}

impl XHapticsStore {
    /// Default Linux persistence path: `~/.local/share/flydigi-linux/xhaptics_state.json`.
    pub fn default_path() -> PathBuf {
        dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("flydigi-linux")
            .join("xhaptics_state.json")
    }

    /// Loads state from the default path, or initializes with pre-seeded Linux/Steam/Proton games.
    pub fn load_or_init(catalog: &DspCatalog) -> Result<Self> {
        Self::load_or_init_at(Self::default_path(), catalog)
    }

    /// Loads or initializes the store at a custom file path (useful for isolated tests).
    pub fn load_or_init_at(path: PathBuf, catalog: &DspCatalog) -> Result<Self> {
        if path.exists() {
            let raw = fs::read_to_string(&path)?;
            if let Ok(state) = serde_json::from_str::<XHapticsStoreState>(&raw) {
                return Ok(Self { path, state });
            }
        }

        let default_audio = catalog
            .get_game_profile("default")
            .cloned()
            .unwrap_or_default();
        let state = XHapticsStoreState {
            global_audio: default_audio,
            global_racing: RacingTelemetryConfig::default(),
            active_scope: "global".to_string(),
            games: preseeded_games(catalog),
        };
        let store = Self { path, state };
        store.save()?;
        Ok(store)
    }

    /// Persists the current state to disk as pretty-printed JSON.
    pub fn save(&self) -> Result<()> {
        if let Some(parent) = self.path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(&self.state)?;
        fs::write(&self.path, body)?;
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn state(&self) -> &XHapticsStoreState {
        &self.state
    }

    pub fn global_audio(&self) -> &XHapticsGameConfig {
        &self.state.global_audio
    }

    pub fn set_global_audio(&mut self, cfg: XHapticsGameConfig) -> Result<()> {
        self.state.global_audio = cfg;
        self.save()
    }

    pub fn global_racing(&self) -> &RacingTelemetryConfig {
        &self.state.global_racing
    }

    pub fn set_global_racing(&mut self, cfg: RacingTelemetryConfig) -> Result<()> {
        self.state.global_racing = cfg;
        self.save()
    }

    pub fn active_scope(&self) -> &str {
        &self.state.active_scope
    }

    pub fn set_active_scope(&mut self, scope: impl Into<String>) -> Result<()> {
        let scope = scope.into();
        if scope != "global" && !self.state.games.iter().any(|g| g.id == scope) {
            return Err(FlydigiError::Protocol(format!(
                "Unknown X-Haptics scope '{scope}'"
            )));
        }
        self.state.active_scope = scope;
        self.save()
    }

    pub fn list_games(&self) -> &[XHapticsGame] {
        &self.state.games
    }

    pub fn get_game(&self, id: &str) -> Option<&XHapticsGame> {
        self.state.games.iter().find(|g| g.id == id)
    }

    /// Adds a new user-custom game profile and persists it.
    pub fn add_custom_game(
        &mut self,
        name: impl Into<String>,
        exe_name: impl Into<String>,
        process_path: Option<String>,
        selected_backend: Option<String>,
        catalog: &DspCatalog,
    ) -> Result<XHapticsGame> {
        let id = format!("custom-{}", Uuid::new_v4().simple());
        let backend = selected_backend.unwrap_or_else(|| "realtime-audio".to_string());
        let mut audio = catalog
            .get_game_profile("default")
            .cloned()
            .unwrap_or_default();
        audio.enabled = true;
        audio.id = id.clone();

        let game = XHapticsGame {
            id,
            name: name.into(),
            exe_name: exe_name.into(),
            process_path,
            catalog_source: "user-custom".to_string(),
            supported_backends: vec![
                "realtime-audio".to_string(),
                "racing-telemetry".to_string(),
            ],
            selected_backend: backend,
            favorite: false,
            installed: true,
            running_pid: None,
            realtime_audio: audio,
            racing_telemetry: RacingTelemetryConfig::default(),
        };
        self.state.games.push(game.clone());
        self.save()?;
        Ok(game)
    }

    /// Updates an existing game entry in-place and persists the store.
    pub fn update_game(&mut self, updated: XHapticsGame) -> Result<()> {
        let Some(slot) = self.state.games.iter_mut().find(|g| g.id == updated.id) else {
            return Err(FlydigiError::Protocol(format!(
                "Game '{}' not found",
                updated.id
            )));
        };
        *slot = updated;
        self.save()
    }

    /// Deletes a game entry by ID (resets active scope to `"global"` if it was active).
    pub fn delete_game(&mut self, id: &str) -> Result<bool> {
        let before = self.state.games.len();
        self.state.games.retain(|g| g.id != id);
        let removed = self.state.games.len() != before;
        if removed {
            if self.state.active_scope == id {
                self.state.active_scope = "global".to_string();
            }
            self.save()?;
        }
        Ok(removed)
    }

    /// Toggles favorite status on a game entry.
    pub fn set_favorite(&mut self, id: &str, favorite: bool) -> Result<()> {
        let Some(game) = self.state.games.iter_mut().find(|g| g.id == id) else {
            return Err(FlydigiError::Protocol(format!("Game '{id}' not found")));
        };
        game.favorite = favorite;
        self.save()
    }

    /// Rebinds the executable name and optional process path for a game entry.
    pub fn rebind_exe(
        &mut self,
        id: &str,
        exe_name: impl Into<String>,
        process_path: Option<String>,
    ) -> Result<()> {
        let Some(game) = self.state.games.iter_mut().find(|g| g.id == id) else {
            return Err(FlydigiError::Protocol(format!("Game '{id}' not found")));
        };
        game.exe_name = exe_name.into();
        game.process_path = process_path;
        self.save()
    }

    /// Scans `/proc` for running games matching entries in this store.
    pub fn scan_running_games(&mut self) -> Vec<RunningProcessInfo> {
        scan_running_games(&mut self.state.games)
    }
}

/// Normalizes an executable name to lowercase basename without trailing `.exe`.
fn normalize_exe_token(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"').trim_matches('\'');
    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(trimmed)
        .to_ascii_lowercase();
    base.strip_suffix(".exe").unwrap_or(&base).to_string()
}

/// Extracts candidate executable basenames from a process `comm` and `cmdline` pair.
///
/// Handles native binaries as well as Proton/Wine command lines containing Windows
/// `.exe` paths such as `Z:\...\ForzaHorizon5.exe`.
#[cfg_attr(not(any(target_os = "linux", target_os = "macos")), allow(dead_code))]
fn extract_process_candidates(comm: &str, cmdline_args: &[String]) -> (Vec<String>, Option<String>) {
    let mut candidates = Vec::new();
    let mut primary_exe = None;

    if !comm.is_empty() {
        candidates.push(normalize_exe_token(comm));
    }

    for arg in cmdline_args {
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        let lower = arg.to_ascii_lowercase();
        let norm = normalize_exe_token(arg);
        if lower.ends_with(".exe") {
            let base = arg
                .rsplit(['/', '\\'])
                .next()
                .unwrap_or(arg)
                .to_string();
            primary_exe = Some(base);
            candidates.push(norm);
        } else if primary_exe.is_none() && !norm.is_empty() {
            primary_exe = Some(
                arg.rsplit(['/', '\\'])
                    .next()
                    .unwrap_or(arg)
                    .to_string(),
            );
            candidates.push(norm);
        }
    }

    (candidates, primary_exe)
}

/// Scans running OS processes matching `games`, updating `running_pid`.
pub fn scan_running_games(games: &mut [XHapticsGame]) -> Vec<RunningProcessInfo> {
    for g in games.iter_mut() {
        g.running_pid = None;
    }

    let targets: Vec<(usize, String)> = games
        .iter()
        .enumerate()
        .map(|(idx, g)| (idx, normalize_exe_token(&g.exe_name)))
        .filter(|(_, tok)| !tok.is_empty())
        .collect();

    #[cfg(target_os = "linux")]
    {
        let Ok(entries) = fs::read_dir("/proc") else {
            return Vec::new();
        };

        let mut matched = Vec::new();

        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(pid_str) = name.to_str() else {
                continue;
            };
            let Ok(pid) = pid_str.parse::<u32>() else {
                continue;
            };

            let proc_dir = entry.path();
            let comm = fs::read_to_string(proc_dir.join("comm"))
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            let raw_cmdline = fs::read(proc_dir.join("cmdline")).unwrap_or_default();
            let cmdline_args: Vec<String> = raw_cmdline
                .split(|&b| b == 0)
                .filter(|s| !s.is_empty())
                .map(|s| String::from_utf8_lossy(s).into_owned())
                .collect();

            if comm.is_empty() && cmdline_args.is_empty() {
                continue;
            }

            let (candidates, primary_exe) = extract_process_candidates(&comm, &cmdline_args);
            for (game_idx, target_exe) in &targets {
                if candidates.iter().any(|c| c == target_exe) {
                    let game = &mut games[*game_idx];
                    game.running_pid = Some(pid);
                    game.installed = true;
                    matched.push(RunningProcessInfo {
                        pid,
                        comm: comm.clone(),
                        cmdline: cmdline_args.join(" "),
                        exe_basename: primary_exe.clone(),
                        matched_game_id: Some(game.id.clone()),
                    });
                    break;
                }
            }
        }

        matched
    }

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        };

        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
            return Vec::new();
        }

        let mut matched = Vec::new();
        let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

        if unsafe { Process32FirstW(snapshot, &mut entry) } != 0 {
            loop {
                let nul_pos = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe_name = String::from_utf16_lossy(&entry.szExeFile[..nul_pos]);
                let pid = entry.th32ProcessID;
                let norm = normalize_exe_token(&exe_name);
                if !norm.is_empty() {
                    for (game_idx, target_exe) in &targets {
                        if norm == *target_exe {
                            let game = &mut games[*game_idx];
                            game.running_pid = Some(pid);
                            game.installed = true;
                            matched.push(RunningProcessInfo {
                                pid,
                                comm: exe_name.clone(),
                                cmdline: exe_name.clone(),
                                exe_basename: Some(exe_name.clone()),
                                matched_game_id: Some(game.id.clone()),
                            });
                            break;
                        }
                    }
                }
                if unsafe { Process32NextW(snapshot, &mut entry) } == 0 {
                    break;
                }
            }
        }

        unsafe {
            CloseHandle(snapshot);
        }

        matched
    }

    #[cfg(target_os = "macos")]
    {
        let Ok(output) = std::process::Command::new("ps")
            .args(["-ax", "-o", "pid=,comm=,args="])
            .output()
        else {
            return Vec::new();
        };
        if !output.status.success() {
            return Vec::new();
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut matched = Vec::new();

        for line in stdout.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let mut parts = trimmed.split_whitespace();
            let Some(pid_str) = parts.next() else {
                continue;
            };
            let Ok(pid) = pid_str.parse::<u32>() else {
                continue;
            };
            let Some(comm) = parts.next() else {
                continue;
            };
            let cmdline_args: Vec<String> = parts.map(|s| s.to_string()).collect();
            let (candidates, primary_exe) = extract_process_candidates(comm, &cmdline_args);

            for (game_idx, target_exe) in &targets {
                if candidates.iter().any(|c| c == target_exe) {
                    let game = &mut games[*game_idx];
                    game.running_pid = Some(pid);
                    game.installed = true;
                    matched.push(RunningProcessInfo {
                        pid,
                        comm: comm.to_string(),
                        cmdline: cmdline_args.join(" "),
                        exe_basename: primary_exe.clone(),
                        matched_game_id: Some(game.id.clone()),
                    });
                    break;
                }
            }
        }

        matched
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = targets;
        Vec::new()
    }
}

/// Pre-seeded popular Linux / Steam / Proton games with tuned X-Haptics profiles.
fn preseeded_games(catalog: &DspCatalog) -> Vec<XHapticsGame> {
    let default_cfg = catalog
        .get_game_profile("default")
        .cloned()
        .unwrap_or_default();
    let enhance_cfg = catalog
        .get_game_profile("enhance")
        .cloned()
        .unwrap_or_else(|| default_cfg.clone());

    let mk = |id: &str,
              name: &str,
              exe_name: &str,
              backends: &[&str],
              selected: &str,
              mut audio: XHapticsGameConfig,
              racing: RacingTelemetryConfig| {
        audio.id = id.to_string();
        audio.enabled = true;
        XHapticsGame {
            id: id.to_string(),
            name: name.to_string(),
            exe_name: exe_name.to_string(),
            process_path: None,
            catalog_source: "builtin".to_string(),
            supported_backends: backends.iter().map(|s| (*s).to_string()).collect(),
            selected_backend: selected.to_string(),
            favorite: false,
            installed: false,
            running_pid: None,
            realtime_audio: audio,
            racing_telemetry: racing,
        }
    };

    let forza_racing = RacingTelemetryConfig {
        port: 5300,
        ..Default::default()
    };

    let f1_racing = RacingTelemetryConfig {
        port: 20777,
        ..Default::default()
    };

    let acc_racing = RacingTelemetryConfig {
        port: 5300,
        ..Default::default()
    };

    vec![
        mk(
            "black-myth-wukong",
            "Black Myth: Wukong",
            "b1-Win64-Shipping.exe",
            &["realtime-audio"],
            "realtime-audio",
            enhance_cfg.clone(),
            RacingTelemetryConfig::default(),
        ),
        mk(
            "zenless-zone-zero",
            "Zenless Zone Zero",
            "ZenlessZoneZero.exe",
            &["realtime-audio"],
            "realtime-audio",
            enhance_cfg.clone(),
            RacingTelemetryConfig::default(),
        ),
        mk(
            "forza-horizon-5",
            "Forza Horizon 5",
            "ForzaHorizon5.exe",
            &["racing-telemetry", "realtime-audio"],
            "racing-telemetry",
            default_cfg.clone(),
            forza_racing,
        ),
        mk(
            "f1-24",
            "F1 24",
            "F1_24.exe",
            &["racing-telemetry", "realtime-audio"],
            "racing-telemetry",
            default_cfg.clone(),
            f1_racing,
        ),
        mk(
            "cyberpunk-2077",
            "Cyberpunk 2077",
            "Cyberpunk2077.exe",
            &["realtime-audio"],
            "realtime-audio",
            enhance_cfg.clone(),
            RacingTelemetryConfig::default(),
        ),
        mk(
            "elden-ring",
            "Elden Ring",
            "eldenring.exe",
            &["realtime-audio"],
            "realtime-audio",
            default_cfg.clone(),
            RacingTelemetryConfig::default(),
        ),
        mk(
            "assetto-corsa-competizione",
            "Assetto Corsa Competizione",
            "AC2-Win64-Shipping.exe",
            &["racing-telemetry", "realtime-audio"],
            "racing-telemetry",
            default_cfg.clone(),
            acc_racing,
        ),
        mk(
            "monster-hunter-wilds",
            "Monster Hunter Wilds",
            "MonsterHunterWilds.exe",
            &["realtime-audio"],
            "realtime-audio",
            enhance_cfg,
            RacingTelemetryConfig::default(),
        ),
    ]
}
