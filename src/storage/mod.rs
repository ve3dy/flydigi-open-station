use crate::error::{FlydigiError, Result};
use crate::protocol::dock::{
    self, DecodedDockStockMapping, decode_dock_mapping_dat, dock_variant_name,
    stock_dock_asset_url,
};
use crate::protocol::screen::{
    SCREEN_DEFAULT_FRAME_INTERVAL_MS, decode_stock_screen_bin, stock_screen_asset_url,
};
use crate::protocol::{ControllerBackup, DeviceInfo, cloud};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

pub const SS5_EXPORT_FORMAT: &str = "gpa6-pc-local-export";
pub const SS5_EXPORT_VERSION: u32 = 1;

pub const PROFILE_KIND_USER: &str = "user";
pub const PROFILE_KIND_APPLY_BACKUP: &str = "apply-backup";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LocalProfile {
    pub id: String,
    pub name: String,
    pub device_code: String,
    #[serde(default)]
    pub device_id: Option<u8>,
    #[serde(default)]
    pub device_uuid: Option<String>,
    #[serde(default = "default_profile_kind")]
    pub profile_kind: String,
    pub created_at: String,
    pub updated_at: String,
    pub mapping: Value,
    #[serde(default)]
    pub lighting: Option<Value>,
    #[serde(default)]
    pub motors: Option<Value>,
    #[serde(default)]
    pub notes: String,
}

fn default_profile_kind() -> String {
    PROFILE_KIND_USER.to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CreateProfileRequest {
    pub name: String,
    #[serde(default = "default_device_code")]
    pub device_code: String,
    #[serde(default)]
    pub device_id: Option<u8>,
    #[serde(default)]
    pub device_uuid: Option<String>,
    #[serde(default = "default_profile_kind")]
    pub profile_kind: String,
    #[serde(default = "default_empty_object")]
    pub mapping: Value,
    #[serde(default)]
    pub lighting: Option<Value>,
    #[serde(default)]
    pub motors: Option<Value>,
    #[serde(default)]
    pub notes: String,
}

fn default_device_code() -> String {
    "k6".to_string()
}

fn default_empty_object() -> Value {
    Value::Object(Map::new())
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> std::result::Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Ok(Some(Option::<T>::deserialize(deserializer)?))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProfileUpdate {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub device_code: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub device_id: Option<Option<u8>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub device_uuid: Option<Option<String>>,
    #[serde(default)]
    pub profile_kind: Option<String>,
    #[serde(default)]
    pub mapping: Option<Value>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub lighting: Option<Option<Value>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub motors: Option<Option<Value>>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Ss5ProfileExport {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub profiles: Vec<LocalProfile>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportMode {
    #[default]
    Merge,
    Replace,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportResult {
    pub mode: ImportMode,
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
    pub total: usize,
    pub profile_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupSummary {
    pub id: String,
    pub filename: String,
    pub captured_unix_secs: u64,
    pub uuid: String,
    pub device_code: String,
    pub model_name: String,
    pub fw_main: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StockScreenAssetStatus {
    pub device_id: u8,
    pub model_name: String,
    pub archived: bool,
    pub path: String,
    pub size_bytes: u64,
    pub frame_count: usize,
    pub fps: u16,
    pub available_online: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StockDockAssetStatus {
    pub device_type: u8,
    pub variant_name: String,
    pub archived: bool,
    pub path: String,
    pub size_bytes: u64,
    pub frame_count: usize,
    pub frame_interval_ms: u16,
    pub available_online: bool,
}

/// Default persistent storage directory for local profiles and hardware backups.
pub fn default_storage_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("flydigi-linux")
}

pub struct StorageManager {
    root_dir: PathBuf,
    profiles_path: PathBuf,
    backups_dir: PathBuf,
    stock_assets_dir: PathBuf,
    profiles: Mutex<Vec<LocalProfile>>,
}

impl StorageManager {
    /// Open the default local storage directory (`$XDG_DATA_HOME/flydigi-linux`).
    pub fn open_default() -> Result<Self> {
        Self::open(default_storage_dir())
    }

    /// Open (or initialize) a storage directory at `dir`.
    pub fn open(dir: PathBuf) -> Result<Self> {
        let backups_dir = dir.join("backups");
        let stock_assets_dir = dir.join("stock-assets");
        fs::create_dir_all(&backups_dir)?;

        let profiles_path = dir.join("profiles.json");
        let profiles = if profiles_path.exists() {
            let raw = fs::read_to_string(&profiles_path)?;
            if raw.trim().is_empty() {
                Vec::new()
            } else {
                serde_json::from_str::<Vec<LocalProfile>>(&raw)?
            }
        } else {
            Vec::new()
        };

        Ok(Self {
            root_dir: dir,
            profiles_path,
            backups_dir,
            stock_assets_dir,
            profiles: Mutex::new(profiles),
        })
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub fn profiles_path(&self) -> &Path {
        &self.profiles_path
    }

    pub fn backups_dir(&self) -> &Path {
        &self.backups_dir
    }

    pub fn stock_assets_dir(&self) -> &Path {
        &self.stock_assets_dir
    }

    pub fn stock_screen_path(&self, device_id: u8) -> PathBuf {
        self.stock_assets_dir
            .join("screen")
            .join(format!("default_screen_image_{device_id}.bin"))
    }

    pub fn stock_dock_path(&self, device_type: u8) -> PathBuf {
        self.stock_assets_dir
            .join("dock")
            .join(format!("default_mapping_{device_type}.dat"))
    }

    pub fn load_stock_screen(&self, device_id: u8) -> Result<Option<Vec<Vec<u8>>>> {
        let path = self.stock_screen_path(device_id);
        if !path.exists() {
            return Ok(None);
        }
        let raw = fs::read(&path)?;
        Ok(Some(decode_stock_screen_bin(&raw)?))
    }

    pub fn save_stock_screen(&self, device_id: u8, raw: &[u8]) -> Result<PathBuf> {
        let _ = decode_stock_screen_bin(raw)?;
        let path = self.stock_screen_path(device_id);
        write_bytes_atomic(&path, raw)?;
        Ok(path)
    }

    pub fn stock_screen_status(&self, device_id: u8) -> StockScreenAssetStatus {
        let (model_name, _) = DeviceInfo::model_for_device_id(device_id);
        let path = self.stock_screen_path(device_id);
        let available_online = stock_screen_asset_url(device_id).is_some();
        let fps = (1000u16 / SCREEN_DEFAULT_FRAME_INTERVAL_MS.max(1)).max(1);
        if let Ok(raw) = fs::read(&path)
            && let Ok(frames) = decode_stock_screen_bin(&raw)
        {
            return StockScreenAssetStatus {
                device_id,
                model_name: model_name.to_string(),
                archived: true,
                path: path.display().to_string(),
                size_bytes: raw.len() as u64,
                frame_count: frames.len(),
                fps,
                available_online,
            };
        }
        StockScreenAssetStatus {
            device_id,
            model_name: model_name.to_string(),
            archived: false,
            path: path.display().to_string(),
            size_bytes: 0,
            frame_count: 0,
            fps,
            available_online,
        }
    }

    pub fn first_archived_stock_screen_id(&self) -> Option<u8> {
        let dir = self.stock_assets_dir.join("screen");
        let entries = fs::read_dir(dir).ok()?;
        let mut ids = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let s = name.to_string_lossy();
            if let Some(id_str) = s
                .strip_prefix("default_screen_image_")
                .and_then(|rest| rest.strip_suffix(".bin"))
                && let Ok(id) = id_str.parse::<u8>()
            {
                ids.push(id);
            }
        }
        ids.sort_unstable();
        if ids.contains(&153) {
            Some(153)
        } else {
            ids.first().copied()
        }
    }

    pub async fn ensure_stock_screen(
        &self,
        device_id: u8,
        force_refresh: bool,
    ) -> Result<(Vec<Vec<u8>>, PathBuf)> {
        let path = self.stock_screen_path(device_id);
        if !force_refresh && let Some(frames) = self.load_stock_screen(device_id)? {
            return Ok((frames, path));
        }
        let url = stock_screen_asset_url(device_id).ok_or_else(|| {
            FlydigiError::DeviceNotFound(format!(
                "no official stock LCD animation asset known for device_id={device_id}"
            ))
        })?;
        let raw = cloud::download_firmware(url).await?;
        let frames = decode_stock_screen_bin(&raw)?;
        let saved = self.save_stock_screen(device_id, &raw)?;
        Ok((frames, saved))
    }

    pub fn load_stock_dock(&self, device_type: u8) -> Result<Option<DecodedDockStockMapping>> {
        let path = self.stock_dock_path(device_type);
        if !path.exists() {
            return Ok(None);
        }
        let raw = fs::read(&path)?;
        Ok(Some(decode_dock_mapping_dat(&raw)?))
    }

    pub fn save_stock_dock(&self, device_type: u8, raw: &[u8]) -> Result<PathBuf> {
        let _ = decode_dock_mapping_dat(raw)?;
        let path = self.stock_dock_path(device_type);
        write_bytes_atomic(&path, raw)?;
        Ok(path)
    }

    pub fn stock_dock_status(&self, device_type: u8) -> StockDockAssetStatus {
        let variant_name = dock_variant_name(device_type).to_string();
        let path = self.stock_dock_path(device_type);
        let available_online = stock_dock_asset_url(device_type).is_some();
        if let Ok(raw) = fs::read(&path)
            && let Ok(decoded) = decode_dock_mapping_dat(&raw)
        {
            return StockDockAssetStatus {
                device_type,
                variant_name,
                archived: true,
                path: path.display().to_string(),
                size_bytes: raw.len() as u64,
                frame_count: decoded.frames.len(),
                frame_interval_ms: decoded.frame_interval_ms(),
                available_online,
            };
        }
        StockDockAssetStatus {
            device_type,
            variant_name,
            archived: false,
            path: path.display().to_string(),
            size_bytes: 0,
            frame_count: 0,
            frame_interval_ms: 20,
            available_online,
        }
    }

    pub fn first_archived_stock_dock_type(&self) -> Option<u8> {
        let dir = self.stock_assets_dir.join("dock");
        let entries = fs::read_dir(dir).ok()?;
        let mut types = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let s = name.to_string_lossy();
            if let Some(id_str) = s
                .strip_prefix("default_mapping_")
                .and_then(|rest| rest.strip_suffix(".dat"))
                && let Ok(dt) = id_str.parse::<u8>()
                && dock::STOCK_DOCK_DEVICE_TYPES.contains(&dt)
            {
                types.push(dt);
            }
        }
        types.sort_unstable();
        if types.contains(&7) {
            Some(7)
        } else {
            types.first().copied()
        }
    }

    pub async fn ensure_stock_dock(
        &self,
        device_type: u8,
        force_refresh: bool,
    ) -> Result<(DecodedDockStockMapping, PathBuf)> {
        let path = self.stock_dock_path(device_type);
        if !force_refresh && let Some(decoded) = self.load_stock_dock(device_type)? {
            return Ok((decoded, path));
        }
        let url = stock_dock_asset_url(device_type).ok_or_else(|| {
            FlydigiError::DeviceNotFound(format!(
                "no official stock CD2 dock lighting asset known for device_type={device_type}"
            ))
        })?;
        let raw = cloud::download_firmware(url).await?;
        let decoded = decode_dock_mapping_dat(&raw)?;
        let saved = self.save_stock_dock(device_type, &raw)?;
        Ok((decoded, saved))
    }

    pub fn list_profiles(&self, device_code: Option<&str>) -> Vec<LocalProfile> {
        let guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let filter = device_code.map(|c| c.trim().to_ascii_lowercase());
        guard
            .iter()
            .filter(|p| match &filter {
                Some(code) if !code.is_empty() => p.device_code.to_ascii_lowercase() == *code,
                _ => true,
            })
            .cloned()
            .collect()
    }

    pub fn get_profile(&self, id: &str) -> Option<LocalProfile> {
        let guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        guard.iter().find(|p| p.id == id).cloned()
    }

    pub fn create_profile(&self, req: CreateProfileRequest) -> Result<LocalProfile> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err(FlydigiError::Protocol(
                "profile name must not be empty".to_string(),
            ));
        }
        let now = Utc::now().to_rfc3339();
        let profile = LocalProfile {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            device_code: if req.device_code.trim().is_empty() {
                default_device_code()
            } else {
                req.device_code.trim().to_string()
            },
            device_id: req.device_id,
            device_uuid: req.device_uuid,
            profile_kind: if req.profile_kind.trim().is_empty() {
                default_profile_kind()
            } else {
                req.profile_kind.trim().to_string()
            },
            created_at: now.clone(),
            updated_at: now,
            mapping: req.mapping,
            lighting: req.lighting,
            motors: req.motors,
            notes: req.notes,
        };

        let mut guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        guard.push(profile.clone());
        write_json_atomic(&self.profiles_path, &*guard)?;
        Ok(profile)
    }

    pub fn update_profile(&self, id: &str, patch: ProfileUpdate) -> Result<LocalProfile> {
        let mut guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let Some(existing) = guard.iter_mut().find(|p| p.id == id) else {
            return Err(FlydigiError::DeviceNotFound(format!(
                "profile '{id}' not found"
            )));
        };

        if let Some(name) = patch.name {
            let trimmed = name.trim();
            if trimmed.is_empty() {
                return Err(FlydigiError::Protocol(
                    "profile name must not be empty".to_string(),
                ));
            }
            existing.name = trimmed.to_string();
        }
        if let Some(device_code) = patch.device_code {
            let trimmed = device_code.trim();
            if !trimmed.is_empty() {
                existing.device_code = trimmed.to_string();
            }
        }
        if let Some(device_id) = patch.device_id {
            existing.device_id = device_id;
        }
        if let Some(device_uuid) = patch.device_uuid {
            existing.device_uuid = device_uuid;
        }
        if let Some(profile_kind) = patch.profile_kind {
            let trimmed = profile_kind.trim();
            if !trimmed.is_empty() {
                existing.profile_kind = trimmed.to_string();
            }
        }
        if let Some(mapping) = patch.mapping {
            existing.mapping = mapping;
        }
        if let Some(lighting) = patch.lighting {
            existing.lighting = lighting;
        }
        if let Some(motors) = patch.motors {
            existing.motors = motors;
        }
        if let Some(notes) = patch.notes {
            existing.notes = notes;
        }

        existing.updated_at = Utc::now().to_rfc3339();
        let updated = existing.clone();
        write_json_atomic(&self.profiles_path, &*guard)?;
        Ok(updated)
    }

    pub fn duplicate_profile(
        &self,
        id: &str,
        new_name: Option<String>,
    ) -> Result<LocalProfile> {
        let mut guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let Some(source) = guard.iter().find(|p| p.id == id).cloned() else {
            return Err(FlydigiError::DeviceNotFound(format!(
                "profile '{id}' not found"
            )));
        };

        let name = match new_name {
            Some(n) if !n.trim().is_empty() => n.trim().to_string(),
            _ => format!("{} (Copy)", source.name),
        };
        let now = Utc::now().to_rfc3339();
        let copy = LocalProfile {
            id: Uuid::new_v4().to_string(),
            name,
            device_code: source.device_code,
            device_id: source.device_id,
            device_uuid: source.device_uuid,
            profile_kind: PROFILE_KIND_USER.to_string(),
            created_at: now.clone(),
            updated_at: now,
            mapping: source.mapping,
            lighting: source.lighting,
            motors: source.motors,
            notes: source.notes,
        };

        guard.push(copy.clone());
        write_json_atomic(&self.profiles_path, &*guard)?;
        Ok(copy)
    }

    pub fn delete_profile(&self, id: &str) -> Result<bool> {
        let mut guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let before = guard.len();
        guard.retain(|p| p.id != id);
        if guard.len() == before {
            return Ok(false);
        }
        write_json_atomic(&self.profiles_path, &*guard)?;
        Ok(true)
    }

    pub fn create_apply_backup(
        &self,
        slot_id: u8,
        device_code: &str,
        device_id: Option<u8>,
        device_uuid: Option<String>,
        mapping: Value,
        lighting: Option<Value>,
    ) -> Result<LocalProfile> {
        let now = Utc::now();
        let label = format!(
            "Slot {} Backup ({})",
            slot_id.saturating_add(1),
            now.format("%Y-%m-%d %H:%M:%S UTC")
        );
        self.create_profile(CreateProfileRequest {
            name: label,
            device_code: device_code.to_string(),
            device_id,
            device_uuid,
            profile_kind: PROFILE_KIND_APPLY_BACKUP.to_string(),
            mapping,
            lighting,
            motors: None,
            notes: format!("Automatic pre-apply snapshot for slot {}", slot_id.saturating_add(1)),
        })
    }

    pub fn export_profiles(&self, ids: Option<&[String]>) -> Ss5ProfileExport {
        let guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let profiles = match ids {
            Some(wanted) => {
                let wanted_set: HashSet<&str> = wanted.iter().map(String::as_str).collect();
                guard
                    .iter()
                    .filter(|p| wanted_set.contains(p.id.as_str()))
                    .cloned()
                    .collect()
            }
            None => guard.clone(),
        };

        Ss5ProfileExport {
            format: SS5_EXPORT_FORMAT.to_string(),
            version: SS5_EXPORT_VERSION,
            exported_at: Utc::now().to_rfc3339(),
            profiles,
        }
    }

    pub fn import_profiles(&self, payload: Value, mode: ImportMode) -> Result<ImportResult> {
        let incoming = extract_profiles_from_payload(payload)?;

        let mut guard = self.profiles.lock().unwrap_or_else(|e| e.into_inner());
        let mut imported = 0usize;
        let mut updated = 0usize;
        let skipped = 0usize;
        let mut profile_ids = Vec::with_capacity(incoming.len());

        match mode {
            ImportMode::Replace => {
                let mut deduped: Vec<LocalProfile> = Vec::with_capacity(incoming.len());
                let mut index_by_id: HashMap<String, usize> = HashMap::new();
                for profile in incoming {
                    if let Some(&idx) = index_by_id.get(&profile.id) {
                        deduped[idx] = profile;
                    } else {
                        let idx = deduped.len();
                        index_by_id.insert(profile.id.clone(), idx);
                        profile_ids.push(profile.id.clone());
                        deduped.push(profile);
                    }
                }
                imported = deduped.len();
                *guard = deduped;
            }
            ImportMode::Merge => {
                for profile in incoming {
                    let id = profile.id.clone();
                    if let Some(existing) = guard.iter_mut().find(|p| p.id == id) {
                        *existing = profile;
                        updated += 1;
                    } else {
                        guard.push(profile);
                        imported += 1;
                    }
                    profile_ids.push(id);
                }
            }
        }

        let total = guard.len();
        write_json_atomic(&self.profiles_path, &*guard)?;

        Ok(ImportResult {
            mode,
            imported,
            updated,
            skipped,
            total,
            profile_ids,
        })
    }

    pub fn save_backup(
        &self,
        backup: &ControllerBackup,
        label: Option<&str>,
    ) -> Result<BackupSummary> {
        fs::create_dir_all(&self.backups_dir)?;

        let ts = DateTime::from_timestamp(backup.captured_unix_secs as i64, 0)
            .unwrap_or_else(Utc::now)
            .format("%Y%m%dT%H%M%SZ");
        let short_id = Uuid::new_v4().simple().to_string();
        let short_id = &short_id[..8];
        let safe_code = sanitize_filename_component(&backup.device_info.device_code);
        let id = match label.map(sanitize_filename_component).filter(|s| !s.is_empty()) {
            Some(tag) => format!("{ts}-{safe_code}-{tag}-{short_id}"),
            None => format!("{ts}-{safe_code}-{short_id}"),
        };
        let filename = format!("{id}.json");
        let path = self.backups_dir.join(&filename);
        write_json_atomic(&path, backup)?;
        let size_bytes = fs::metadata(&path)?.len();

        Ok(BackupSummary {
            id,
            filename,
            captured_unix_secs: backup.captured_unix_secs,
            uuid: backup.uuid.clone(),
            device_code: backup.device_info.device_code.clone(),
            model_name: backup.device_info.model_name.clone(),
            fw_main: backup.device_info.fw_main.to_dotted(),
            size_bytes,
        })
    }

    pub fn list_backups(&self) -> Result<Vec<BackupSummary>> {
        if !self.backups_dir.exists() {
            return Ok(Vec::new());
        }

        let mut summaries = Vec::new();
        for entry in fs::read_dir(&self.backups_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let Ok(backup) = serde_json::from_str::<ControllerBackup>(&raw) else {
                continue;
            };
            let filename = entry.file_name().to_string_lossy().to_string();
            let id = filename.strip_suffix(".json").unwrap_or(&filename).to_string();
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            summaries.push(BackupSummary {
                id,
                filename,
                captured_unix_secs: backup.captured_unix_secs,
                uuid: backup.uuid,
                device_code: backup.device_info.device_code,
                model_name: backup.device_info.model_name,
                fw_main: backup.device_info.fw_main.to_dotted(),
                size_bytes,
            });
        }

        summaries.sort_by(|a, b| {
            b.captured_unix_secs
                .cmp(&a.captured_unix_secs)
                .then_with(|| b.filename.cmp(&a.filename))
        });
        Ok(summaries)
    }

    pub fn load_backup(&self, id: &str) -> Result<ControllerBackup> {
        let path = self.resolve_backup_path(id)?;
        if !path.exists() {
            return Err(FlydigiError::DeviceNotFound(format!(
                "backup '{id}' not found"
            )));
        }
        let raw = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn delete_backup(&self, id: &str) -> Result<bool> {
        let path = self.resolve_backup_path(id)?;
        if !path.exists() {
            return Ok(false);
        }
        fs::remove_file(&path)?;
        Ok(true)
    }

    fn resolve_backup_path(&self, id: &str) -> Result<PathBuf> {
        let trimmed = id.trim();
        let stem = trimmed.strip_suffix(".json").unwrap_or(trimmed);
        if stem.is_empty()
            || stem.contains('/')
            || stem.contains('\\')
            || stem.contains("..")
            || stem.starts_with('.')
        {
            return Err(FlydigiError::Safety(format!(
                "invalid backup identifier '{id}'"
            )));
        }
        Ok(self.backups_dir.join(format!("{stem}.json")))
    }
}

fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    let tmp_name = format!(
        ".{}.tmp.{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("data"),
        Uuid::new_v4().simple()
    );
    let tmp_path = parent.join(tmp_name);
    fs::write(&tmp_path, bytes)?;
    fs::rename(&tmp_path, path)?;
    Ok(())
}

fn write_json_atomic<T: Serialize + ?Sized>(path: &Path, value: &T) -> Result<()> {
    let serialized = serde_json::to_vec_pretty(value)?;
    write_bytes_atomic(path, &serialized)
}

fn sanitize_filename_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(32));
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_ascii_lowercase());
        } else if ch.is_whitespace() {
            out.push('-');
        }
        if out.len() >= 32 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn extract_profiles_from_payload(payload: Value) -> Result<Vec<LocalProfile>> {
    match payload {
        Value::Array(items) => parse_profile_array(items),
        Value::Object(mut obj) => {
            if let Some(format) = obj.get("format").and_then(Value::as_str)
                && format != SS5_EXPORT_FORMAT
            {
                return Err(FlydigiError::Protocol(format!(
                    "unsupported profile export format '{format}' (expected '{SS5_EXPORT_FORMAT}')"
                )));
            }
            if let Some(version) = obj.get("version").and_then(Value::as_u64)
                && version != SS5_EXPORT_VERSION as u64
            {
                return Err(FlydigiError::Protocol(format!(
                    "unsupported profile export version {version} (expected {SS5_EXPORT_VERSION})"
                )));
            }

            for array_key in ["profiles", "items", "data", "configs", "list"] {
                if let Some(Value::Array(items)) = obj.remove(array_key) {
                    return parse_profile_array(items);
                }
            }

            // Single profile object fallback
            if obj.contains_key("mapping")
                || obj.contains_key("mappingConfig")
                || obj.contains_key("config")
                || obj.contains_key("name")
                || obj.contains_key("configName")
            {
                return Ok(vec![parse_single_profile(Value::Object(obj))?]);
            }

            Err(FlydigiError::Protocol(
                "import payload does not contain a profiles array or profile object".to_string(),
            ))
        }
        _ => Err(FlydigiError::Protocol(
            "import payload must be a JSON object or array".to_string(),
        )),
    }
}

fn parse_profile_array(items: Vec<Value>) -> Result<Vec<LocalProfile>> {
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        out.push(parse_single_profile(item)?);
    }
    Ok(out)
}

fn parse_single_profile(value: Value) -> Result<LocalProfile> {
    let Value::Object(mut map) = value else {
        return Err(FlydigiError::Protocol(
            "each imported profile entry must be a JSON object".to_string(),
        ));
    };

    let now = Utc::now().to_rfc3339();

    let id = take_string(&mut map, &["id", "profileId", "profile_id", "uuid"])
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let name = take_string(&mut map, &["name", "configName", "config_name", "title"])
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Imported Profile".to_string());

    let device_code = take_string(&mut map, &["device_code", "deviceCode", "modelCode", "model_code"])
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(default_device_code);

    let device_id = take_u8(&mut map, &["device_id", "deviceId"]);

    let device_uuid = take_string(&mut map, &["device_uuid", "deviceUuid", "mac", "deviceMac"])
        .filter(|s| !s.trim().is_empty());

    let profile_kind = take_string(&mut map, &["profile_kind", "profileKind", "kind", "type"])
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(default_profile_kind);

    let created_at = take_timestamp(&mut map, &["created_at", "createdAt", "createTime", "create_time"])
        .unwrap_or_else(|| now.clone());

    let updated_at = take_timestamp(&mut map, &["updated_at", "updatedAt", "updateTime", "update_time"])
        .unwrap_or_else(|| created_at.clone());

    let mapping = take_value(&mut map, &["mapping", "mappingConfig", "mapping_config", "config"])
        .unwrap_or_else(default_empty_object);

    let lighting = take_value(&mut map, &["lighting", "lightingConfig", "lighting_config", "led", "ledConfig"])
        .filter(|v| !v.is_null());

    let motors = take_value(&mut map, &["motors", "motorConfig", "motor_config", "trigger", "triggerConfig"])
        .filter(|v| !v.is_null());

    let notes = take_string(&mut map, &["notes", "note", "description", "remark"]).unwrap_or_default();

    Ok(LocalProfile {
        id,
        name,
        device_code,
        device_id,
        device_uuid,
        profile_kind,
        created_at,
        updated_at,
        mapping,
        lighting,
        motors,
        notes,
    })
}

fn take_value(map: &mut Map<String, Value>, keys: &[&str]) -> Option<Value> {
    for &key in keys {
        if let Some(val) = map.remove(key) {
            return Some(val);
        }
    }
    None
}

fn take_string(map: &mut Map<String, Value>, keys: &[&str]) -> Option<String> {
    for &key in keys {
        if let Some(val) = map.remove(key) {
            match val {
                Value::String(s) => return Some(s),
                Value::Number(n) => return Some(n.to_string()),
                _ => {}
            }
        }
    }
    None
}

fn take_u8(map: &mut Map<String, Value>, keys: &[&str]) -> Option<u8> {
    for &key in keys {
        if let Some(val) = map.remove(key) {
            if let Some(n) = val.as_u64()
                && let Ok(v) = u8::try_from(n)
            {
                return Some(v);
            }
            if let Some(s) = val.as_str()
                && let Ok(v) = s.trim().parse::<u8>()
            {
                return Some(v);
            }
        }
    }
    None
}

fn take_timestamp(map: &mut Map<String, Value>, keys: &[&str]) -> Option<String> {
    for &key in keys {
        if let Some(val) = map.remove(key) {
            match val {
                Value::String(s) if !s.trim().is_empty() => return Some(s),
                Value::Number(n) => {
                    if let Some(raw) = n.as_i64() {
                        // Treat values >= 10^12 as milliseconds, smaller as seconds.
                        let dt = if raw.abs() >= 1_000_000_000_000 {
                            DateTime::from_timestamp_millis(raw)
                        } else {
                            DateTime::from_timestamp(raw, 0)
                        };
                        if let Some(dt) = dt {
                            return Some(dt.to_rfc3339());
                        }
                    }
                }
                _ => {}
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{DeviceInfo, FirmwareVersion, ProtocolVersions, SlotStatus};
    use serde_json::json;

    fn temp_storage() -> (PathBuf, StorageManager) {
        let dir = std::env::temp_dir().join(format!("flydigi-storage-test-{}", Uuid::new_v4()));
        let mgr = StorageManager::open(dir.clone()).expect("open temp storage");
        (dir, mgr)
    }

    fn sample_backup() -> ControllerBackup {
        ControllerBackup {
            captured_unix_secs: 1_766_700_000,
            uuid: "AABBCCDDEEFF".to_string(),
            device_info: DeviceInfo {
                device_id: 150,
                model_name: "Flydigi Apex 6 Pro".to_string(),
                device_code: "k6".to_string(),
                connection_mode: 1,
                mac_addr: "AA:BB:CC:DD:EE:FF".to_string(),
                battery_level: 85,
                charge_state: 0,
                chip_type_main: 1,
                chip_type_recv: 1,
                gyro_type: 1,
                fw_main: FirmwareVersion(0x9051),
                fw_recv: FirmwareVersion(0x1020),
                fw_si: FirmwareVersion(0x0100),
                fw_trigger: FirmwareVersion(0x0200),
                fw_screen: FirmwareVersion(0x0300),
                fw_adc: FirmwareVersion(0x0400),
                fw_rf: FirmwareVersion(0x0500),
                features: 0xFF,
            },
            protocol_versions: ProtocolVersions {
                global: 1,
                mapping: 1,
                led: 1,
            },
            slot_status: SlotStatus {
                active_slot: 0,
                slot_crc16: [0x1111, 0x2222, 0x3333, 0x4444],
                global_crc16: 0x5555,
            },
            ram_global_hex: "001122".to_string(),
            ram_lighting_hex: "334455".to_string(),
            ram_mapping_hex: "667788".to_string(),
            ram_motors_hex: Some("99AABB".to_string()),
        }
    }

    #[test]
    fn profile_crud_duplicate_and_apply_backup() {
        let (dir, mgr) = temp_storage();

        let created = mgr
            .create_profile(CreateProfileRequest {
                name: "Apex FPS".to_string(),
                device_code: "k6".to_string(),
                device_id: Some(150),
                device_uuid: Some("AA:BB".to_string()),
                profile_kind: PROFILE_KIND_USER.to_string(),
                mapping: json!({ "deadzone": 5 }),
                lighting: Some(json!({ "brightness": 80 })),
                motors: None,
                notes: "Low deadzone".to_string(),
            })
            .expect("create");

        assert_eq!(mgr.list_profiles(None).len(), 1);
        assert_eq!(mgr.list_profiles(Some("k6")).len(), 1);
        assert_eq!(mgr.list_profiles(Some("f5")).len(), 0);
        assert_eq!(mgr.get_profile(&created.id).unwrap().name, "Apex FPS");

        let updated = mgr
            .update_profile(
                &created.id,
                ProfileUpdate {
                    name: Some("Apex Ranked".to_string()),
                    lighting: Some(None),
                    notes: Some("Updated notes".to_string()),
                    ..Default::default()
                },
            )
            .expect("update");
        assert_eq!(updated.name, "Apex Ranked");
        assert!(updated.lighting.is_none());
        assert_eq!(updated.notes, "Updated notes");

        let dup = mgr
            .duplicate_profile(&created.id, None)
            .expect("duplicate");
        assert_ne!(dup.id, created.id);
        assert_eq!(dup.name, "Apex Ranked (Copy)");
        assert_eq!(mgr.list_profiles(None).len(), 2);

        let apply_bk = mgr
            .create_apply_backup(
                2,
                "k6",
                Some(150),
                None,
                json!({ "slot": 2 }),
                Some(json!({ "mode": "static" })),
            )
            .expect("apply backup");
        assert_eq!(apply_bk.profile_kind, PROFILE_KIND_APPLY_BACKUP);
        assert!(apply_bk.name.contains("Slot 3 Backup"));

        // Reopen from disk and verify persistence.
        let reloaded = StorageManager::open(dir.clone()).expect("reopen");
        assert_eq!(reloaded.list_profiles(None).len(), 3);
        assert!(reloaded.delete_profile(&dup.id).expect("delete"));
        assert!(!reloaded.delete_profile(&dup.id).expect("delete missing"));
        assert_eq!(reloaded.list_profiles(None).len(), 2);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn import_export_merge_replace_and_ss5_camelcase() {
        let (dir, mgr) = temp_storage();

        let p1 = mgr
            .create_profile(CreateProfileRequest {
                name: "Local One".to_string(),
                device_code: "k6".to_string(),
                mapping: json!({ "a": 1 }),
                ..Default::default()
            })
            .expect("create p1");

        let exported = mgr.export_profiles(Some(std::slice::from_ref(&p1.id)));
        assert_eq!(exported.format, SS5_EXPORT_FORMAT);
        assert_eq!(exported.version, SS5_EXPORT_VERSION);
        assert_eq!(exported.profiles.len(), 1);

        // Merge a raw SS5 IndexedDB camelCase payload + update p1.
        let ss5_payload = json!({
            "format": "gpa6-pc-local-export",
            "version": 1,
            "exportedAt": "2026-12-26T00:00:00Z",
            "profiles": [
                {
                    "id": p1.id,
                    "configName": "Local One Updated",
                    "deviceCode": "k6",
                    "deviceId": 150,
                    "profileKind": "user",
                    "createdAt": 1766700000000i64,
                    "updatedAt": 1766700100000i64,
                    "mappingConfig": { "a": 2 },
                    "ledConfig": { "mode": "breathing" },
                    "description": "from ss5"
                },
                {
                    "configName": "SS5 Imported",
                    "deviceCode": "k6",
                    "mapping": { "b": 9 },
                    "notes": "new"
                }
            ]
        });

        let merge_res = mgr
            .import_profiles(ss5_payload, ImportMode::Merge)
            .expect("merge import");
        assert_eq!(merge_res.imported, 1);
        assert_eq!(merge_res.updated, 1);
        assert_eq!(merge_res.total, 2);
        assert_eq!(mgr.get_profile(&p1.id).unwrap().name, "Local One Updated");
        assert_eq!(mgr.get_profile(&p1.id).unwrap().notes, "from ss5");

        // Replace mode with our exported bundle restores only p1.
        let export_val = serde_json::to_value(&exported).unwrap();
        let replace_res = mgr
            .import_profiles(export_val, ImportMode::Replace)
            .expect("replace import");
        assert_eq!(replace_res.imported, 1);
        assert_eq!(replace_res.updated, 0);
        assert_eq!(replace_res.total, 1);
        assert_eq!(mgr.list_profiles(None)[0].name, "Local One");

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn backup_save_list_load_delete_and_traversal_guard() {
        let (dir, mgr) = temp_storage();
        let bk = sample_backup();

        let summary = mgr.save_backup(&bk, Some("Pre OTA")).expect("save backup");
        assert!(summary.id.contains("pre-ota"));
        assert_eq!(summary.fw_main, "9.0.5.1");
        assert!(summary.size_bytes > 0);

        let list = mgr.list_backups().expect("list backups");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, summary.id);

        let loaded = mgr.load_backup(&summary.id).expect("load backup");
        assert_eq!(loaded.uuid, bk.uuid);
        assert_eq!(loaded.ram_mapping_hex, bk.ram_mapping_hex);

        assert!(mgr.load_backup("../profiles").is_err());
        assert!(mgr.delete_backup("../profiles").is_err());

        assert!(mgr.delete_backup(&summary.id).expect("delete backup"));
        assert!(!mgr.delete_backup(&summary.id).expect("delete again"));
        assert!(mgr.list_backups().expect("list empty").is_empty());

        let _ = fs::remove_dir_all(dir);
    }
}
