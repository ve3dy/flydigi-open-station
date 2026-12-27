//! Authoritative Flydigi hardware catalog, USB VID/PID tables, protocol classification,
//! and per-model capability descriptors spanning Space Station 3, 4, and 5 generations.

use serde::{Deserialize, Serialize};

// ============================================================================
// USB Vendor & Product IDs
// ============================================================================

/// Flydigi native USB Vendor ID (Space Station 4 / 5 — V2 & GPA6 controllers, CD2 Dock, OTA).
pub const FLYDIGI_VID: u16 = 0x37D7;
/// Apex 6 / Apex 6 Pro (GPA6 unnumbered `5A A5`, `k6`).
pub const APEX6_PID: u16 = 0x2502;
/// Vader 5 / Vader 5 Pro (GPA6 unnumbered `5A A5`, `f5`).
pub const VADER5_PID: u16 = 0x2401;
/// Apex 5 / Direwolf 4 (Flydigi V2 numbered report `0x03` `5A A5`, `k5` / `fp4`).
pub const APEX5_V2_PID: u16 = 0x2501;
/// CD2 162-LED Charging Dock (`5A A5`).
pub const CD2_DOCK_PID: u16 = 0x6001;
/// MegaHunt K6UP HID bootloader.
pub const MH_K6UP_OTA_PID: u16 = 0x2F05;
/// JieLi SI HID bootloader.
pub const JIELI_OTA_PID: u16 = 0x2F09;

/// Legacy ST/MegaHunt MH2213 HID bootloader.
pub const MH_LEGACY_VID: u16 = 0x0483;
pub const MH_LEGACY_PID: u16 = 0x5720;

/// Classic Flydigi V1 DInput Vendor IDs (Cypress-derived VIDs used by Apex 2/3/4,
/// Vader 2/3/4 Pro, Direwolf 1/2/3, Dune Fox).
pub const CLASSIC_V1_VID_PRIMARY: u16 = 0x04B4;
pub const CLASSIC_V1_VID_SECONDARY: u16 = 0x04B5;

/// Verified Classic V1 DInput (VID, PID) pairs exposing vendor HID usage page `0xFFA0`.
pub const CLASSIC_V1_VID_PIDS: &[(u16, u16)] = &[
    (0x04B4, 0x2410),
    (0x04B4, 0x2411),
    (0x04B4, 0x2412),
    (0x04B4, 0x2414),
    (0x04B5, 0x2413),
    (0x04B5, 0x2415),
];

/// Normal-mode Flydigi V2 / GPA6 controller PIDs under `FLYDIGI_VID (0x37D7)`.
pub const V2_GPA6_CONTROLLER_PIDS: &[u16] = &[APEX6_PID, VADER5_PID, APEX5_V2_PID];

pub fn is_classic_v1_vid_pid(vid: u16, pid: u16) -> bool {
    CLASSIC_V1_VID_PIDS.contains(&(vid, pid))
}

pub fn is_v2_or_gpa6_controller(vid: u16, pid: u16) -> bool {
    vid == FLYDIGI_VID && V2_GPA6_CONTROLLER_PIDS.contains(&pid)
}

// ============================================================================
// Protocol Generations & Controller Families
// ============================================================================

/// Wire protocol family spoken by a Flydigi controller over HID usage page `0xFFA0`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProtocolFamily {
    /// Space Station 5 GPA6 unnumbered 32-byte `5A A5` frames (`37d7:2502` Apex 6, `37d7:2401` Vader 5).
    Gpa6,
    /// Space Station 4 V2 numbered report `0x03` `5A A5` frames (`37d7:2501` Apex 5, Direwolf 4).
    V2Numbered,
    /// Space Station 3/4 Classic V1 report `0x05` DInput frames (`04b4:2412` Apex 2/3/4, Vader 2/3/4, Direwolf 1/2/3).
    ClassicV1,
}

impl ProtocolFamily {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gpa6 => "gpa6",
            Self::V2Numbered => "v2",
            Self::ClassicV1 => "classic_v1",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Gpa6 => "GPA6 (Space Station 5)",
            Self::V2Numbered => "Flydigi V2 (Space Station 4)",
            Self::ClassicV1 => "Classic V1 (Space Station 3/4)",
        }
    }

    pub fn for_vid_pid(vid: u16, pid: u16) -> Option<Self> {
        if vid == FLYDIGI_VID {
            match pid {
                APEX6_PID | VADER5_PID => Some(Self::Gpa6),
                APEX5_V2_PID => Some(Self::V2Numbered),
                _ => None,
            }
        } else if is_classic_v1_vid_pid(vid, pid) {
            Some(Self::ClassicV1)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ControllerFamily {
    Apex6,
    Apex5,
    Apex4,
    Apex3,
    Apex2,
    Vader5,
    Vader4,
    Vader3,
    Vader2,
    Direwolf4,
    Direwolf3,
    Direwolf,
    DuneFox,
    Legacy,
}

impl ControllerFamily {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Apex6 => "apex6",
            Self::Apex5 => "apex5",
            Self::Apex4 => "apex4",
            Self::Apex3 => "apex3",
            Self::Apex2 => "apex2",
            Self::Vader5 => "vader5",
            Self::Vader4 => "vader4",
            Self::Vader3 => "vader3",
            Self::Vader2 => "vader2",
            Self::Direwolf4 => "direwolf4",
            Self::Direwolf3 => "direwolf3",
            Self::Direwolf => "direwolf",
            Self::DuneFox => "dunefox",
            Self::Legacy => "legacy",
        }
    }
}

/// Hardware feature & studio capability flags sent to the UI so every studio adapts
/// cleanly to the connected controller model.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ControllerCapabilities {
    pub protocol: String,
    pub family: String,
    pub has_screen: bool,
    pub has_vcm_triggers: bool,
    pub has_force_triggers: bool,
    pub has_trigger_rumble: bool,
    pub has_rgb: bool,
    pub has_xhaptics: bool,
    pub has_gyro: bool,
    pub has_cz_buttons: bool,
    pub has_lmrm_bumpers: bool,
    pub paddle_count: u8,
    pub slot_count: u8,
    pub layer_count: u8,
    pub supports_takeover: bool,
    pub supports_ota_flash: bool,
    pub battery_step_percent: u8,
}

#[derive(Debug, Clone, Copy)]
pub struct DeviceCatalogEntry {
    pub id: u8,
    pub code: &'static str,
    pub name: &'static str,
    pub family: ControllerFamily,
    pub protocol: ProtocolFamily,
    pub has_screen: bool,
    pub has_vcm_triggers: bool,
    pub has_force_triggers: bool,
    pub has_trigger_rumble: bool,
    pub has_rgb: bool,
    pub has_xhaptics: bool,
    pub has_gyro: bool,
    pub has_cz_buttons: bool,
    pub has_lmrm_bumpers: bool,
    pub paddle_count: u8,
    pub slot_count: u8,
    pub layer_count: u8,
    pub supports_takeover: bool,
    pub supports_ota_flash: bool,
    pub battery_step_percent: u8,
}

impl DeviceCatalogEntry {
    pub fn capabilities(&self) -> ControllerCapabilities {
        ControllerCapabilities {
            protocol: self.protocol.as_str().to_string(),
            family: self.family.as_str().to_string(),
            has_screen: self.has_screen,
            has_vcm_triggers: self.has_vcm_triggers,
            has_force_triggers: self.has_force_triggers,
            has_trigger_rumble: self.has_trigger_rumble,
            has_rgb: self.has_rgb,
            has_xhaptics: self.has_xhaptics,
            has_gyro: self.has_gyro,
            has_cz_buttons: self.has_cz_buttons,
            has_lmrm_bumpers: self.has_lmrm_bumpers,
            paddle_count: self.paddle_count,
            slot_count: self.slot_count,
            layer_count: self.layer_count,
            supports_takeover: self.supports_takeover,
            supports_ota_flash: self.supports_ota_flash,
            battery_step_percent: self.battery_step_percent,
        }
    }
}

const fn apex6_entry(id: u8, name: &'static str, is_pro: bool) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "k6",
        name,
        family: ControllerFamily::Apex6,
        protocol: ProtocolFamily::Gpa6,
        has_screen: true,
        has_vcm_triggers: true,
        has_force_triggers: true,
        has_trigger_rumble: true,
        has_rgb: true,
        has_xhaptics: is_pro,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: true,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 4,
        supports_takeover: true,
        supports_ota_flash: true,
        battery_step_percent: 10,
    }
}

const fn vader5_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "f5",
        name,
        family: ControllerFamily::Vader5,
        protocol: ProtocolFamily::Gpa6,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: true,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: true,
        has_lmrm_bumpers: true,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 4,
        supports_takeover: true,
        supports_ota_flash: false,
        battery_step_percent: 20,
    }
}

const fn apex5_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "k5",
        name,
        family: ControllerFamily::Apex5,
        protocol: ProtocolFamily::V2Numbered,
        has_screen: true,
        has_vcm_triggers: false,
        has_force_triggers: true,
        has_trigger_rumble: true,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: true,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: true,
        supports_ota_flash: false,
        battery_step_percent: 20,
    }
}

const fn direwolf4_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "fp4",
        name,
        family: ControllerFamily::Direwolf4,
        protocol: ProtocolFamily::V2Numbered,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: false,
        has_rgb: false,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count: 2,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: true,
        supports_ota_flash: false,
        battery_step_percent: 20,
    }
}

const fn apex4_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "k2",
        name,
        family: ControllerFamily::Apex4,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: true,
        has_vcm_triggers: false,
        has_force_triggers: true,
        has_trigger_rumble: false,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn apex3_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "k1",
        name,
        family: ControllerFamily::Apex3,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: true,
        has_vcm_triggers: false,
        has_force_triggers: true,
        has_trigger_rumble: false,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn vader4_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "f4",
        name,
        family: ControllerFamily::Vader4,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: true,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: true,
        has_lmrm_bumpers: false,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn vader3_entry(id: u8, code: &'static str, name: &'static str, is_pro: bool) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code,
        name,
        family: ControllerFamily::Vader3,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: is_pro,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro: is_pro,
        has_cz_buttons: true,
        has_lmrm_bumpers: false,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn vader2_entry(id: u8, code: &'static str, name: &'static str, has_gyro: bool) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code,
        name,
        family: ControllerFamily::Vader2,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: false,
        has_rgb: true,
        has_xhaptics: false,
        has_gyro,
        has_cz_buttons: true,
        has_lmrm_bumpers: false,
        paddle_count: 4,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn direwolf2_entry(id: u8, code: &'static str, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code,
        name,
        family: ControllerFamily::Direwolf,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: false,
        has_rgb: false,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count: 2,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn direwolf3_entry(id: u8, name: &'static str) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code: "fp3",
        name,
        family: ControllerFamily::Direwolf3,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: false,
        has_rgb: false,
        has_xhaptics: false,
        has_gyro: true,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count: 2,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

const fn legacy_entry(
    id: u8,
    code: &'static str,
    name: &'static str,
    family: ControllerFamily,
    paddle_count: u8,
    has_rgb: bool,
) -> DeviceCatalogEntry {
    DeviceCatalogEntry {
        id,
        code,
        name,
        family,
        protocol: ProtocolFamily::ClassicV1,
        has_screen: false,
        has_vcm_triggers: false,
        has_force_triggers: false,
        has_trigger_rumble: false,
        has_rgb,
        has_xhaptics: false,
        has_gyro: false,
        has_cz_buttons: false,
        has_lmrm_bumpers: false,
        paddle_count,
        slot_count: 4,
        layer_count: 1,
        supports_takeover: false,
        supports_ota_flash: false,
        battery_step_percent: 1,
    }
}

/// Complete Flydigi controller catalog across Space Station 3, 4, and 5 generations.
pub const DEVICE_CATALOG: &[DeviceCatalogEntry] = &[
    // --- Gen 3: GPA6 (Space Station 5) ---
    apex6_entry(149, "Flydigi Apex 6", false),
    apex6_entry(150, "Flydigi Apex 6 Pro", true),
    apex6_entry(152, "Flydigi Apex 6 Pro (Phantom Blade Zero)", true),
    apex6_entry(153, "Flydigi Apex 6 Pro (Zenless Zone Zero)", true),
    apex6_entry(154, "Flydigi Apex 6 Pro (Honkai: Star Rail Phainon)", true),
    apex6_entry(155, "Flydigi Apex 6 (Arknights: Endfield Camille)", false),
    apex6_entry(156, "Flydigi Apex 6 (Arknights: Endfield Arcane)", false),
    apex6_entry(157, "Flydigi Apex 6 Pro (EVA Ayanami Rei)", true),
    vader5_entry(130, "Flydigi Vader 5 Pro"),
    vader5_entry(144, "Flydigi Vader 5 (Dragon Ball Z)"),
    vader5_entry(145, "Flydigi Vader 5 (Honkai: Elysia)"),

    // --- Gen 2: V2 Numbered Report 0x03 (Space Station 4) ---
    apex5_entry(128, "Flydigi Apex 5"),
    apex5_entry(129, "Flydigi Apex 5 (EVA Edition)"),
    apex5_entry(133, "Flydigi Apex 5 (MM Edition)"),
    apex5_entry(134, "Flydigi Apex 5 (SRS Edition)"),
    apex5_entry(135, "Flydigi Apex 5 (GS Edition)"),
    apex5_entry(136, "Flydigi Apex 5 (LZ Edition)"),
    direwolf4_entry(132, "Flydigi Direwolf 4"),
    direwolf4_entry(146, "Flydigi Direwolf 4 (GS Edition)"),
    direwolf4_entry(147, "Flydigi Direwolf 4 (JDB Edition)"),
    direwolf4_entry(148, "Flydigi Direwolf 4 (Endfield Edition)"),

    // --- Gen 1: Classic V1 0x05 DInput (Space Station 3 / 4) ---
    apex4_entry(84, "Flydigi Apex 4"),
    apex4_entry(86, "Flydigi Apex 4 (EVA Edition)"),
    apex4_entry(87, "Flydigi Apex 4 (STN Edition)"),
    apex4_entry(92, "Flydigi Apex 4 (Assassin's Creed)"),
    apex4_entry(93, "Flydigi Apex 4 (Collector Edition)"),
    apex4_entry(102, "Flydigi Apex 4 (Black Myth: Wukong)"),
    apex4_entry(103, "Flydigi Apex 4 (GS Edition)"),
    apex4_entry(104, "Flydigi Apex 4 (SRS Edition)"),

    apex3_entry(24, "Flydigi Apex 3"),
    apex3_entry(26, "Flydigi Apex 3 (AeroSpace)"),
    apex3_entry(29, "Flydigi Apex 3 (One Piece)"),

    vader4_entry(85, "Flydigi Vader 4 Pro"),
    vader4_entry(91, "Flydigi Vader 4 Pro (Assassin's Creed)"),
    vader4_entry(105, "Flydigi Vader 4 Pro (JL Edition)"),

    vader3_entry(28, "f3", "Flydigi Vader 3", false),
    vader3_entry(80, "f3p", "Flydigi Vader 3 Pro", true),
    vader3_entry(81, "f3p", "Flydigi Vader 3 Pro (One Piece)", true),
    vader3_entry(88, "f3p", "Flydigi Vader 3 Pro (EVA Edition)", true),

    vader2_entry(20, "f1", "Flydigi Vader 2", false),
    vader2_entry(21, "f1", "Flydigi Vader 2L", false),
    vader2_entry(22, "f1p", "Flydigi Vader 2 Pro", true),
    vader2_entry(23, "f1", "Flydigi Vader 2 (v2)", false),
    direwolf2_entry(25, "fp1", "Flydigi Direwolf 2"),
    direwolf2_entry(30, "fp1", "Flydigi Direwolf 2 (Fate)"),
    direwolf2_entry(31, "fp1", "Flydigi Direwolf 2S"),
    direwolf2_entry(82, "fp2", "Flydigi Direwolf 2 (v2)"),
    direwolf2_entry(83, "fp2", "Flydigi Direwolf 2 (Naruto)"),
    direwolf2_entry(89, "fp2", "Flydigi Direwolf 2 Wired"),
    direwolf2_entry(90, "fp2", "Flydigi Direwolf 2 Switch"),
    direwolf2_entry(94, "fp2", "Flydigi Direwolf 2M"),

    direwolf3_entry(95, "Flydigi Direwolf 3"),
    direwolf3_entry(97, "Flydigi Direwolf 3 (Naruto)"),

    legacy_entry(18, "apex", "Flydigi Apex", ControllerFamily::Legacy, 4, true),
    legacy_entry(19, "apex2", "Flydigi Apex 2", ControllerFamily::Apex2, 4, true),
    legacy_entry(49, "d1", "Flydigi Direwolf", ControllerFamily::Direwolf, 2, false),
    legacy_entry(98, "df1", "Flydigi Dune Fox", ControllerFamily::DuneFox, 0, false),
];

pub fn lookup_device(device_id: u8) -> Option<&'static DeviceCatalogEntry> {
    DEVICE_CATALOG.iter().find(|entry| entry.id == device_id)
}

/// Resolve capabilities for any Flydigi device ID + protocol, applying hardware feature-bit
/// overrides on GPA6 when the firmware reports explicit capability flags.
pub fn capabilities_for_device(
    device_id: u8,
    protocol: ProtocolFamily,
    gpa6_features: Option<u8>,
) -> ControllerCapabilities {
    if let Some(entry) = lookup_device(device_id) {
        let mut caps = entry.capabilities();
        caps.protocol = protocol.as_str().to_string();
        if let Some(bits) = gpa6_features
            && bits != 0
        {
            caps.has_gyro = (bits & (1 << 0)) != 0 || caps.has_gyro;
            caps.has_rgb = (bits & (1 << 1)) != 0 || caps.has_rgb;
            caps.has_screen = (bits & (1 << 3)) != 0;
            caps.has_vcm_triggers = (bits & (1 << 4)) != 0;
            caps.has_force_triggers = caps.has_vcm_triggers || caps.has_force_triggers;
            caps.has_trigger_rumble = (bits & (1 << 5)) != 0 || caps.has_vcm_triggers;
            caps.has_xhaptics = (bits & (1 << 7)) != 0 && (bits & (1 << 4)) != 0;
        }
        return caps;
    }

    // Safe fallback for unrecognized future or regional Flydigi IDs
    match protocol {
        ProtocolFamily::Gpa6 => ControllerCapabilities {
            protocol: "gpa6".into(),
            family: "apex6".into(),
            has_screen: gpa6_features.map(|b| (b & (1 << 3)) != 0).unwrap_or(false),
            has_vcm_triggers: gpa6_features.map(|b| (b & (1 << 4)) != 0).unwrap_or(false),
            has_force_triggers: gpa6_features.map(|b| (b & (1 << 4)) != 0).unwrap_or(false),
            has_trigger_rumble: gpa6_features.map(|b| (b & (1 << 5)) != 0).unwrap_or(true),
            has_rgb: gpa6_features.map(|b| (b & (1 << 1)) != 0).unwrap_or(true),
            has_xhaptics: gpa6_features.map(|b| (b & (1 << 7)) != 0).unwrap_or(false),
            has_gyro: true,
            has_cz_buttons: false,
            has_lmrm_bumpers: true,
            paddle_count: 4,
            slot_count: 4,
            layer_count: 4,
            supports_takeover: true,
            supports_ota_flash: false,
            battery_step_percent: 10,
        },
        ProtocolFamily::V2Numbered => ControllerCapabilities {
            protocol: "v2".into(),
            family: "apex5".into(),
            has_screen: false,
            has_vcm_triggers: false,
            has_force_triggers: false,
            has_trigger_rumble: true,
            has_rgb: true,
            has_xhaptics: false,
            has_gyro: true,
            has_cz_buttons: false,
            has_lmrm_bumpers: true,
            paddle_count: 4,
            slot_count: 4,
            layer_count: 1,
            supports_takeover: true,
            supports_ota_flash: false,
            battery_step_percent: 20,
        },
        ProtocolFamily::ClassicV1 => ControllerCapabilities {
            protocol: "classic_v1".into(),
            family: "vader4".into(),
            has_screen: false,
            has_vcm_triggers: false,
            has_force_triggers: false,
            has_trigger_rumble: true,
            has_rgb: true,
            has_xhaptics: false,
            has_gyro: true,
            has_cz_buttons: true,
            has_lmrm_bumpers: false,
            paddle_count: 4,
            slot_count: 4,
            layer_count: 1,
            supports_takeover: false,
            supports_ota_flash: false,
            battery_step_percent: 1,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_covers_all_three_generations_and_distinct_capabilities() {
        let apex6_pro = lookup_device(153).expect("Apex 6 Pro ZZZ");
        assert_eq!(apex6_pro.protocol, ProtocolFamily::Gpa6);
        assert!(apex6_pro.has_screen);
        assert!(apex6_pro.has_vcm_triggers);
        assert!(apex6_pro.has_xhaptics);
        assert_eq!(apex6_pro.battery_step_percent, 10);

        let vader5 = lookup_device(130).expect("Vader 5 Pro");
        assert_eq!(vader5.protocol, ProtocolFamily::Gpa6);
        assert!(!vader5.has_screen);
        assert!(vader5.has_cz_buttons);
        assert!(vader5.has_lmrm_bumpers);
        assert_eq!(vader5.battery_step_percent, 20);

        let apex5 = lookup_device(128).expect("Apex 5");
        assert_eq!(apex5.protocol, ProtocolFamily::V2Numbered);
        assert!(apex5.has_screen);
        assert!(apex5.has_force_triggers);
        assert!(!apex5.has_vcm_triggers);

        let apex4 = lookup_device(84).expect("Apex 4");
        assert_eq!(apex4.protocol, ProtocolFamily::ClassicV1);
        assert_eq!(apex4.code, "k2");
        assert!(apex4.has_screen);
        assert!(apex4.has_force_triggers);

        let vader4 = lookup_device(85).expect("Vader 4 Pro");
        assert_eq!(vader4.protocol, ProtocolFamily::ClassicV1);
        assert_eq!(vader4.code, "f4");
        assert!(vader4.has_cz_buttons);
        assert!(vader4.has_trigger_rumble);
        assert!(!vader4.has_screen);

        let dw3 = lookup_device(95).expect("Direwolf 3");
        assert_eq!(dw3.protocol, ProtocolFamily::ClassicV1);
        assert_eq!(dw3.paddle_count, 2);
        assert!(!dw3.has_rgb);

        let dw4 = lookup_device(132).expect("Direwolf 4");
        assert_eq!(dw4.protocol, ProtocolFamily::V2Numbered);
        assert_eq!(dw4.paddle_count, 2);
    }

    #[test]
    fn vid_pid_classification_matches_all_generations() {
        assert_eq!(
            ProtocolFamily::for_vid_pid(0x37D7, 0x2502),
            Some(ProtocolFamily::Gpa6)
        );
        assert_eq!(
            ProtocolFamily::for_vid_pid(0x37D7, 0x2401),
            Some(ProtocolFamily::Gpa6)
        );
        assert_eq!(
            ProtocolFamily::for_vid_pid(0x37D7, 0x2501),
            Some(ProtocolFamily::V2Numbered)
        );
        assert_eq!(
            ProtocolFamily::for_vid_pid(0x04B4, 0x2412),
            Some(ProtocolFamily::ClassicV1)
        );
        assert_eq!(
            ProtocolFamily::for_vid_pid(0x04B5, 0x2415),
            Some(ProtocolFamily::ClassicV1)
        );
        assert_eq!(ProtocolFamily::for_vid_pid(0x37D7, 0x6001), None);
    }
}
