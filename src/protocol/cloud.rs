//! Flydigi Space Station 5 cloud firmware catalog client (`/api/Update/firmware`).

use crate::error::{FlydigiError, Result};
use crate::protocol::{ChipModule, ChipType, DeviceInfo, FirmwareVersion};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const FIRMWARE_API_URL: &str = "https://space_station.flydigi.com/api/Update/firmware";
pub const SPACE_STATION_APP_VERSION: &str = "5.0.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirmwareCatalogEntry {
    pub version: String,
    pub url: String,
    #[serde(default)]
    pub info: String,
    #[serde(default)]
    pub min_app_version: String,
    #[serde(default)]
    pub is_push: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiResponse {
    code: i32,
    #[serde(default)]
    message: String,
    data: Option<ApiData>,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiData {
    #[serde(default)]
    device_code: String,
    #[serde(default)]
    chip_list: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AvailableUpdate {
    pub key: String,
    pub chip_module: ChipModule,
    pub chip_type: ChipType,
    pub current_version: String,
    pub target_version: String,
    pub url: String,
    pub release_notes: String,
}

pub fn k6_chip_type(module: ChipModule) -> ChipType {
    match module {
        ChipModule::Main => ChipType::Megahunt,
        ChipModule::Rf | ChipModule::Dongle => ChipType::Telink,
        ChipModule::Si => ChipType::Jieli,
        ChipModule::Screen => ChipType::Freq,
        _ => ChipType::Unknown,
    }
}

pub async fn check_updates(
    info: &DeviceInfo,
    dongle_override: Option<FirmwareVersion>,
) -> Result<Vec<AvailableUpdate>> {
    let mut body = serde_json::Map::new();
    body.insert("device_code".into(), serde_json::json!(info.device_code));
    body.insert("device_id".into(), serde_json::json!(info.device_id));
    body.insert(
        "app_version".into(),
        serde_json::json!(SPACE_STATION_APP_VERSION),
    );

    let components = [
        (ChipModule::Main, info.fw_main),
        (ChipModule::Rf, info.fw_rf),
        (ChipModule::Si, info.fw_si),
        (ChipModule::Screen, info.fw_screen),
        (ChipModule::Dongle, dongle_override.unwrap_or(info.fw_recv)),
    ];

    for (module, ver) in components {
        if ver.is_present()
            && let Some(key) = module.catalog_key()
        {
            body.insert(key.into(), serde_json::json!(ver.to_dotted()));
        }
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()?;

    let resp: ApiResponse = client
        .post(FIRMWARE_API_URL)
        .json(&serde_json::Value::Object(body))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    if resp.code != 0 {
        return Err(FlydigiError::Protocol(format!(
            "firmware catalog returned code {}: {}",
            resp.code, resp.message
        )));
    }

    let Some(data) = resp.data else {
        return Ok(Vec::new());
    };
    if !data.device_code.is_empty() && data.device_code != info.device_code {
        return Ok(Vec::new());
    }

    let map = parse_chip_list(data.chip_list)?;

    let mut updates = Vec::new();
    for (module, current) in components {
        let Some(key) = module.catalog_key() else {
            continue;
        };
        if !current.is_present() {
            continue;
        }
        let Some(entry) = map.get(key) else {
            continue;
        };
        if let Some(target) = FirmwareVersion::parse_dotted(&entry.version)
            && target <= current
        {
            continue;
        }
        updates.push(AvailableUpdate {
            key: key.to_string(),
            chip_module: module,
            chip_type: k6_chip_type(module),
            current_version: current.to_dotted(),
            target_version: entry.version.clone(),
            url: entry.url.clone(),
            release_notes: entry.info.clone(),
        });
    }

    Ok(updates)
}

pub async fn download_firmware(url: &str) -> Result<Vec<u8>> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()?;
    let bytes = client
        .get(url)
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (X11; Linux x86_64) flydigi-linux/0.1",
        )
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    if bytes.is_empty() {
        return Err(FlydigiError::InvalidImage(
            "downloaded firmware image is empty".into(),
        ));
    }
    Ok(bytes.to_vec())
}

fn parse_chip_list(value: serde_json::Value) -> Result<BTreeMap<String, FirmwareCatalogEntry>> {
    let serde_json::Value::Object(obj) = value else {
        return Ok(BTreeMap::new());
    };
    let raw: BTreeMap<String, Option<FirmwareCatalogEntry>> =
        serde_json::from_value(serde_json::Value::Object(obj))?;
    Ok(raw
        .into_iter()
        .filter_map(|(k, v)| {
            let entry = v?;
            if entry.version.is_empty() || entry.url.is_empty() {
                None
            } else {
                Some((k, entry))
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_chip_list_skips_null_entries_and_empty_array() {
        let all_null = serde_json::json!({
            "main_chip": null,
            "si_chip": null,
            "rf_chip": null
        });
        assert!(parse_chip_list(all_null).unwrap().is_empty());

        let empty_arr = serde_json::json!([]);
        assert!(parse_chip_list(empty_arr).unwrap().is_empty());

        let mixed = serde_json::json!({
            "main_chip": null,
            "si_chip": {
                "version": "0.1.1.3",
                "url": "https://example.invalid/si.bin",
                "info": "fix"
            }
        });
        let parsed = parse_chip_list(mixed).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed["si_chip"].version, "0.1.1.3");
    }
}
