//! Bidirectional UI <-> HID wire configuration codec for Flydigi Open Station.
//!
//! Converts between frontend camelCase JSON models (`Ui*`) and low-level
//! protocol RAM structures (`GlobalConfig`, `LightingConfig`, `MappingConfig`, `MotorRamState`).

use crate::protocol::global_config::GlobalConfig as WireGlobalConfig;
use crate::protocol::lighting::{
    LIGHTING_PROTOCOL_VERSION, LightingBase, LightingConfig as WireLightingConfig, RgbColor,
};
use crate::protocol::mapping::{
    ActivationMode, ActivationSlot, Activator, ActivatorMapping, ActivatorType as WireActivator,
    ButtonId, Curve, CurvePoint as WireCurvePoint, GyroAxisSource, GyroMode, GyroscopeConfig,
    JoystickConfig, MacroAction as WireMacroAction, MacroActionType, MacroDefinition as WireMacro,
    MacroTriggerMode, MappingConfig as WireMappingConfig, MappingLayer, MappingTarget,
    MappingVersion, RuntimePolicies, StickAngleMode, StickMouseConfig, StickMouseSource,
    StickZones, TiltAxis, TiltOutput, TiltStickConfig, TriggerConfig as WireTriggerConfig,
    VibrationMotorConfig, VibrationTriggerConfig,
};
use crate::protocol::motor::{MotorRamState, TRIGGER_MODE_SCENE};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiGlobalConfig {
    pub device_name: String,
    pub sleep_minutes: u8,
    pub quick_slot_switch: bool,
    pub local_turbo_enabled: bool,
    pub local_paddle_bind_enabled: bool,
    pub stick_auto_calibration: bool,
    pub stick_resolution_bits: u8,
    pub usb_polling_rate_hz: u16,
    pub home_maps_to_xbox: bool,
    pub rgb_global_brightness: u8,
    pub vibration_global_strength: u8,
    pub language_code: u8,
}

impl Default for UiGlobalConfig {
    fn default() -> Self {
        Self {
            device_name: "Flydigi Apex 6 Pro".to_string(),
            sleep_minutes: 15,
            quick_slot_switch: true,
            local_turbo_enabled: true,
            local_paddle_bind_enabled: true,
            stick_auto_calibration: true,
            stick_resolution_bits: 12,
            usb_polling_rate_hz: 1000,
            home_maps_to_xbox: true,
            rgb_global_brightness: 80,
            vibration_global_strength: 100,
            language_code: 1,
        }
    }
}

impl From<&WireGlobalConfig> for UiGlobalConfig {
    fn from(w: &WireGlobalConfig) -> Self {
        Self {
            device_name: if w.display_name.is_empty() {
                "Flydigi Apex 6 Pro".to_string()
            } else {
                w.display_name.clone()
            },
            sleep_minutes: w.sleep_time,
            quick_slot_switch: w.enable_quick_switch,
            local_turbo_enabled: w.enable_local_map,
            local_paddle_bind_enabled: w.enable_local_map,
            stick_auto_calibration: w.enable_js_center_auto_adjust,
            stick_resolution_bits: w.js_resolution,
            usb_polling_rate_hz: w.usb_return_rate_hz,
            home_maps_to_xbox: w.enable_xinput_home,
            rgb_global_brightness: 80,
            vibration_global_strength: 100,
            language_code: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiRgbStop {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiLightingConfig {
    pub effect: String,
    pub brightness: u8,
    pub speed: u8,
    pub vibration_sync: bool,
    pub colors: Vec<UiRgbStop>,
}

impl Default for UiLightingConfig {
    fn default() -> Self {
        Self {
            effect: "solid".to_string(),
            brightness: 80,
            speed: 50,
            vibration_sync: false,
            colors: vec![
                UiRgbStop {
                    r: 29,
                    g: 78,
                    b: 216,
                },
                UiRgbStop {
                    r: 200,
                    g: 75,
                    b: 31,
                },
            ],
        }
    }
}

pub fn wire_lighting_to_ui(w: &WireLightingConfig) -> UiLightingConfig {
    match &w.base {
        LightingBase::Off => UiLightingConfig {
            effect: "off".into(),
            brightness: 0,
            speed: 50,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
        LightingBase::Solid { color, brightness } => UiLightingConfig {
            effect: "solid".into(),
            brightness: *brightness,
            speed: 50,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: color.r,
                g: color.g,
                b: color.b,
            }],
        },
        LightingBase::Breathing {
            colors,
            brightness,
            speed,
        } => UiLightingConfig {
            effect: "breathing".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: colors
                .iter()
                .map(|c| UiRgbStop {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                })
                .collect(),
        },
        LightingBase::Gradient {
            colors,
            brightness,
            speed,
        } => UiLightingConfig {
            effect: "gradient".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: colors
                .iter()
                .map(|c| UiRgbStop {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                })
                .collect(),
        },
        LightingBase::Streaming { brightness, speed } => UiLightingConfig {
            effect: "streaming".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
        LightingBase::Default { brightness, speed } => UiLightingConfig {
            effect: "default".into(),
            brightness: *brightness,
            speed: *speed,
            vibration_sync: w.vibration,
            colors: vec![UiRgbStop {
                r: 29,
                g: 78,
                b: 216,
            }],
        },
    }
}

pub fn ui_lighting_to_wire(u: &UiLightingConfig) -> WireLightingConfig {
    let first = u.colors.first().cloned().unwrap_or(UiRgbStop {
        r: 29,
        g: 78,
        b: 216,
    });
    let mut palette: Vec<RgbColor> = u
        .colors
        .iter()
        .take(8)
        .map(|c| RgbColor::new(c.r, c.g, c.b))
        .collect();
    if palette.is_empty() {
        palette.push(RgbColor::new(29, 78, 216));
    }
    let brightness = u.brightness.min(100);
    let speed = u.speed.clamp(10, 100);
    let base = match u.effect.as_str() {
        "off" => LightingBase::Off,
        "solid" => LightingBase::Solid {
            color: RgbColor::new(first.r, first.g, first.b),
            brightness,
        },
        "breathing" => LightingBase::Breathing {
            colors: palette,
            brightness,
            speed,
        },
        "gradient" => LightingBase::Gradient {
            colors: palette,
            brightness,
            speed,
        },
        "streaming" => LightingBase::Streaming { brightness, speed },
        _ => LightingBase::Default { brightness, speed },
    };
    WireLightingConfig {
        version: LIGHTING_PROTOCOL_VERSION,
        base,
        vibration: u.vibration_sync,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiCurvePoint {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiButtonBinding {
    pub button_id: String,
    pub activator: String,
    pub target_type: String,
    pub target_value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turbo_rate_hz: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hold_time_ms: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub combo_partner: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiMacroAction {
    pub kind: String,
    pub code: String,
    pub duration_ms: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<i8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<i8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiMacroDefinition {
    pub id: u8,
    pub name: String,
    pub trigger_mode: String,
    pub actions: Vec<UiMacroAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiLayerMapping {
    pub layer_index: u8,
    pub name: String,
    pub bindings: Vec<UiButtonBinding>,
    pub macros: Vec<UiMacroDefinition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiStickConfig {
    pub preset: String,
    pub points: Vec<UiCurvePoint>,
    pub inner_deadzone: u8,
    pub outer_deadzone: u8,
    pub invert_x: bool,
    pub invert_y: bool,
    pub boundary_mode: String,
    pub outer_ring_threshold: u8,
    pub outer_ring_key: String,
    pub directional_mode: String,
    pub mouse_sensitivity: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTriggerConfig {
    pub preset: String,
    pub points: Vec<UiCurvePoint>,
    pub min_travel: u8,
    pub max_travel: u8,
    pub rapid_trigger: bool,
    pub vcm_enabled: bool,
    pub vcm_scene_id: u8,
    pub vcm_mode: u8,
    pub vcm_strength: u8,
    pub vcm_frequency_hz: u8,
    pub vcm_start_point: u8,
    pub vcm_end_point: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiGyroConfig {
    pub enabled: bool,
    pub output_mode: String,
    pub activation_mode: String,
    pub activation_button: String,
    pub sensitivity_x: u8,
    pub sensitivity_y: u8,
    pub deadzone: u8,
    pub smoothing: u8,
    pub invert_x: bool,
    pub invert_y: bool,
    pub tilt_stick_enabled: bool,
    pub tilt_threshold_deg: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiVibrationConfig {
    pub grip_left_strength: u8,
    pub grip_right_strength: u8,
    pub trigger_left_strength: u8,
    pub trigger_right_strength: u8,
    pub trigger_bind_mode: String,
    pub sync_with_rgb: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiMappingConfig {
    pub name: String,
    pub version: String,
    pub layer_count: usize,
    pub layers: Vec<UiLayerMapping>,
    pub left_stick: UiStickConfig,
    pub right_stick: UiStickConfig,
    pub left_trigger: UiTriggerConfig,
    pub right_trigger: UiTriggerConfig,
    pub gyro: UiGyroConfig,
    pub vibration: UiVibrationConfig,
}

pub const UI_BUTTON_IDS: [&str; 23] = [
    "A", "B", "X", "Y", "LB", "RB", "LT", "RT", "LS", "RS", "UP", "DOWN", "LEFT", "RIGHT", "BACK",
    "HOME", "START", "M1", "M2", "M3", "M4", "M5", "M6",
];

pub fn default_layer_bindings() -> Vec<UiButtonBinding> {
    UI_BUTTON_IDS
        .iter()
        .map(|b| UiButtonBinding {
            button_id: (*b).to_string(),
            activator: "press".into(),
            target_type: "default".into(),
            target_value: "DEFAULT".into(),
            turbo_rate_hz: None,
            hold_time_ms: None,
            combo_partner: None,
        })
        .collect()
}

pub fn default_curve_points() -> Vec<UiCurvePoint> {
    vec![
        UiCurvePoint { x: 0.0, y: 0.0 },
        UiCurvePoint { x: 33.0, y: 33.0 },
        UiCurvePoint { x: 66.0, y: 66.0 },
        UiCurvePoint { x: 100.0, y: 100.0 },
    ]
}

impl Default for UiMappingConfig {
    fn default() -> Self {
        let names = ["Base", "S1", "S2", "S3"];
        Self {
            name: "Slot 1".into(),
            version: "1.9".into(),
            layer_count: 4,
            layers: (0..4u8)
                .map(|i| UiLayerMapping {
                    layer_index: i,
                    name: names[i as usize].into(),
                    bindings: default_layer_bindings(),
                    macros: Vec::new(),
                })
                .collect(),
            left_stick: UiStickConfig {
                preset: "default".into(),
                points: default_curve_points(),
                inner_deadzone: 4,
                outer_deadzone: 98,
                invert_x: false,
                invert_y: false,
                boundary_mode: "circle".into(),
                outer_ring_threshold: 90,
                outer_ring_key: "NONE".into(),
                directional_mode: "analog".into(),
                mouse_sensitivity: 50,
            },
            right_stick: UiStickConfig {
                preset: "default".into(),
                points: default_curve_points(),
                inner_deadzone: 4,
                outer_deadzone: 98,
                invert_x: false,
                invert_y: false,
                boundary_mode: "circle".into(),
                outer_ring_threshold: 90,
                outer_ring_key: "NONE".into(),
                directional_mode: "analog".into(),
                mouse_sensitivity: 50,
            },
            left_trigger: UiTriggerConfig {
                preset: "linear".into(),
                points: default_curve_points(),
                min_travel: 0,
                max_travel: 100,
                rapid_trigger: false,
                vcm_enabled: false,
                vcm_scene_id: 4,
                vcm_mode: 2,
                vcm_strength: 68,
                vcm_frequency_hz: 1,
                vcm_start_point: 28,
                vcm_end_point: 56,
            },
            right_trigger: UiTriggerConfig {
                preset: "linear".into(),
                points: default_curve_points(),
                min_travel: 0,
                max_travel: 100,
                rapid_trigger: false,
                vcm_enabled: false,
                vcm_scene_id: 1,
                vcm_mode: 3,
                vcm_strength: 76,
                vcm_frequency_hz: 11,
                vcm_start_point: 24,
                vcm_end_point: 88,
            },
            gyro: UiGyroConfig {
                enabled: false,
                output_mode: "right_stick".into(),
                activation_mode: "hold_button".into(),
                activation_button: "LT".into(),
                sensitivity_x: 50,
                sensitivity_y: 50,
                deadzone: 4,
                smoothing: 20,
                invert_x: false,
                invert_y: false,
                tilt_stick_enabled: false,
                tilt_threshold_deg: 25,
            },
            vibration: UiVibrationConfig {
                grip_left_strength: 100,
                grip_right_strength: 100,
                trigger_left_strength: 100,
                trigger_right_strength: 100,
                trigger_bind_mode: "follow_grip".into(),
                sync_with_rgb: false,
            },
        }
    }
}

pub fn button_id_to_ui(id: ButtonId) -> &'static str {
    match id {
        ButtonId::ButtonA => "A",
        ButtonId::ButtonB => "B",
        ButtonId::ButtonX => "X",
        ButtonId::ButtonY => "Y",
        ButtonId::ButtonLb => "LB",
        ButtonId::ButtonRb => "RB",
        ButtonId::ButtonBack => "BACK",
        ButtonId::ButtonStart => "START",
        ButtonId::ButtonLs => "LS",
        ButtonId::ButtonRs => "RS",
        ButtonId::DpadUp => "UP",
        ButtonId::DpadDown => "DOWN",
        ButtonId::DpadLeft => "LEFT",
        ButtonId::DpadRight => "RIGHT",
        ButtonId::ButtonM1 => "M1",
        ButtonId::ButtonM2 => "M2",
        ButtonId::ButtonM3 => "M3",
        ButtonId::ButtonM4 => "M4",
        ButtonId::ButtonM5 => "M5",
        ButtonId::ButtonM6 => "M6",
        ButtonId::ButtonLtActive => "LT",
        ButtonId::ButtonRtActive => "RT",
        ButtonId::ButtonC => "M5",
        ButtonId::ButtonZ => "M6",
        ButtonId::None => "NONE",
    }
}

pub fn ui_to_button_id(s: &str) -> Option<ButtonId> {
    match s.to_ascii_uppercase().as_str() {
        "A" | "BTN_A" => Some(ButtonId::ButtonA),
        "B" | "BTN_B" => Some(ButtonId::ButtonB),
        "X" | "BTN_X" => Some(ButtonId::ButtonX),
        "Y" | "BTN_Y" => Some(ButtonId::ButtonY),
        "LB" | "BTN_LB" => Some(ButtonId::ButtonLb),
        "RB" | "BTN_RB" => Some(ButtonId::ButtonRb),
        "BACK" | "VIEW" | "SELECT" => Some(ButtonId::ButtonBack),
        "START" | "MENU" => Some(ButtonId::ButtonStart),
        "LS" | "LSB" => Some(ButtonId::ButtonLs),
        "RS" | "RSB" => Some(ButtonId::ButtonRs),
        "UP" | "DPAD_UP" => Some(ButtonId::DpadUp),
        "DOWN" | "DPAD_DOWN" => Some(ButtonId::DpadDown),
        "LEFT" | "DPAD_LEFT" => Some(ButtonId::DpadLeft),
        "RIGHT" | "DPAD_RIGHT" => Some(ButtonId::DpadRight),
        "M1" => Some(ButtonId::ButtonM1),
        "M2" => Some(ButtonId::ButtonM2),
        "M3" => Some(ButtonId::ButtonM3),
        "M4" => Some(ButtonId::ButtonM4),
        "M5" | "LM" => Some(ButtonId::ButtonM5),
        "M6" | "RM" => Some(ButtonId::ButtonM6),
        "LT" => Some(ButtonId::ButtonLtActive),
        "RT" => Some(ButtonId::ButtonRtActive),
        _ => None,
    }
}

pub fn hid_key_from_label(label: &str) -> (u8, u8) {
    match label.to_ascii_uppercase().as_str() {
        "KEY_SPACE" => (0x2C, 0),
        "KEY_ENTER" => (0x28, 0),
        "KEY_ESC" => (0x29, 0),
        "KEY_TAB" => (0x2B, 0),
        "KEY_SHIFT" => (0xE1, 0x02),
        "KEY_CTRL" => (0xE0, 0x01),
        "KEY_ALT" => (0xE2, 0x04),
        "KEY_1" => (0x1E, 0),
        "KEY_2" => (0x1F, 0),
        "KEY_3" => (0x20, 0),
        "KEY_4" => (0x21, 0),
        "KEY_F12" => (0x45, 0),
        s if s.starts_with("KEY_") && s.len() == 5 => {
            let ch = s.as_bytes()[4];
            if ch.is_ascii_uppercase() {
                (0x04 + (ch - b'A'), 0)
            } else {
                (0x04, 0)
            }
        }
        _ => (0x2C, 0),
    }
}

pub fn label_from_hid_key(key_id: u8) -> String {
    match key_id {
        0x04..=0x1D => format!("KEY_{}", (b'A' + (key_id - 0x04)) as char),
        0x1E..=0x26 => format!("KEY_{}", (b'1' + (key_id - 0x1E)) as char),
        0x27 => "KEY_0".into(),
        0x28 => "KEY_ENTER".into(),
        0x29 => "KEY_ESC".into(),
        0x2B => "KEY_TAB".into(),
        0x2C => "KEY_SPACE".into(),
        0x45 => "KEY_F12".into(),
        0xE0 => "KEY_CTRL".into(),
        0xE1 => "KEY_SHIFT".into(),
        0xE2 => "KEY_ALT".into(),
        other => format!("KEY_0x{other:02X}"),
    }
}

pub fn wire_curve_to_ui(c: &Curve) -> Vec<UiCurvePoint> {
    let to_pct = |v: u8| ((v as f32 / 255.0) * 100.0).round();
    let mut pts = vec![UiCurvePoint {
        x: to_pct(c.start_x),
        y: to_pct(c.start_y),
    }];
    if c.mid_points.len() >= 2 {
        pts.push(UiCurvePoint {
            x: to_pct(c.mid_points[0].x),
            y: to_pct(c.mid_points[0].y),
        });
        pts.push(UiCurvePoint {
            x: to_pct(c.mid_points[1].x),
            y: to_pct(c.mid_points[1].y),
        });
    } else if c.mid_points.len() == 1 {
        let m = c.mid_points[0];
        pts.push(UiCurvePoint {
            x: to_pct(m.x),
            y: to_pct(m.y),
        });
        pts.push(UiCurvePoint {
            x: ((to_pct(m.x) + to_pct(c.end_x)) / 2.0).round(),
            y: ((to_pct(m.y) + to_pct(c.end_y)) / 2.0).round(),
        });
    } else {
        let sx = to_pct(c.start_x);
        let sy = to_pct(c.start_y);
        let ex = to_pct(c.end_x);
        let ey = to_pct(c.end_y);
        pts.push(UiCurvePoint {
            x: (sx + (ex - sx) * 0.33).round(),
            y: (sy + (ey - sy) * 0.33).round(),
        });
        pts.push(UiCurvePoint {
            x: (sx + (ex - sx) * 0.66).round(),
            y: (sy + (ey - sy) * 0.66).round(),
        });
    }
    pts.push(UiCurvePoint {
        x: to_pct(c.end_x),
        y: to_pct(c.end_y),
    });
    pts
}

pub fn ui_curve_to_wire(points: &[UiCurvePoint], start_deadzone: u8, end_max: u8) -> Curve {
    let to_u8 = |p: f32| ((p.clamp(0.0, 100.0) / 100.0) * 255.0).round() as u8;
    let start_x = to_u8(start_deadzone as f32).min(240);
    let end_x = to_u8(end_max as f32).max(start_x.saturating_add(1));
    let start_y = points.first().map(|p| to_u8(p.y)).unwrap_or(0);
    let end_y = points.last().map(|p| to_u8(p.y)).unwrap_or(255);
    let mut mid_points = Vec::new();
    if points.len() >= 4 {
        let m0x = to_u8(points[1].x).clamp(start_x, end_x);
        let m1x = to_u8(points[2].x).clamp(m0x, end_x);
        mid_points.push(WireCurvePoint {
            x: m0x,
            y: to_u8(points[1].y),
        });
        mid_points.push(WireCurvePoint {
            x: m1x,
            y: to_u8(points[2].y),
        });
    }
    Curve {
        start_x,
        start_y,
        end_x,
        end_y,
        mid_points,
    }
}

pub fn wire_mapping_to_ui(
    w: &WireMappingConfig,
    motors: Option<&MotorRamState>,
    vib_sync_rgb: bool,
) -> UiMappingConfig {
    let mut ui = UiMappingConfig {
        name: w.name.clone().unwrap_or_else(|| "Onboard Slot".into()),
        version: match w.version {
            MappingVersion::V1_8 => "1.8".into(),
            MappingVersion::V1_9 => "1.9".into(),
            MappingVersion::V1_10 => "1.10".into(),
        },
        layer_count: w.layers.len().clamp(1, 4),
        ..Default::default()
    };

    for layer in &w.layers {
        let idx = usize::from(layer.layer_id);
        if idx >= ui.layers.len() {
            continue;
        }
        let ui_layer = &mut ui.layers[idx];
        for am in &layer.activator_mappings {
            let btn_name = button_id_to_ui(am.source);
            if let Some(first_act) = am.activators.first()
                && let Some(slot) = ui_layer
                    .bindings
                    .iter_mut()
                    .find(|b| b.button_id == btn_name)
            {
                slot.activator = match first_act.kind {
                    WireActivator::Simple => "press".into(),
                    WireActivator::TimingLong => "hold".into(),
                    WireActivator::TimingDouble => "double_tap".into(),
                    WireActivator::PulseRelease => "release".into(),
                    WireActivator::Toggle => "toggle".into(),
                    WireActivator::TimingSingle | WireActivator::PulsePress => "press".into(),
                };
                match &first_act.target {
                    MappingTarget::BtnGamepad { id } => {
                        if *id == ButtonId::None {
                            slot.target_type = "disabled".into();
                            slot.target_value = "NONE".into();
                        } else {
                            slot.target_type = "gamepad_button".into();
                            slot.target_value = button_id_to_ui(*id).into();
                        }
                    }
                    MappingTarget::BtnKeyboard { key_id, .. } => {
                        slot.target_type = "keyboard_key".into();
                        slot.target_value = label_from_hid_key(*key_id);
                    }
                    MappingTarget::BtnMouse { mouse_id } => {
                        slot.target_type = "mouse_button".into();
                        slot.target_value = match mouse_id {
                            0 => "MOUSE_LEFT".into(),
                            1 => "MOUSE_RIGHT".into(),
                            2 => "MOUSE_MIDDLE".into(),
                            _ => format!("MOUSE_{mouse_id}"),
                        };
                    }
                    MappingTarget::BtnConsumer { consumer_id } => {
                        slot.target_type = "media_key".into();
                        slot.target_value = match consumer_id {
                            0 => "MEDIA_PLAY_PAUSE".into(),
                            1 => "MEDIA_VOL_UP".into(),
                            2 => "MEDIA_VOL_DOWN".into(),
                            3 => "MEDIA_MUTE".into(),
                            _ => format!("MEDIA_{consumer_id}"),
                        };
                    }
                    MappingTarget::TurboGamepad {
                        button_id,
                        turbo_interval_10ms,
                    } => {
                        slot.activator = "turbo".into();
                        slot.target_type = "gamepad_button".into();
                        slot.target_value = button_id_to_ui(*button_id).into();
                        let hz = (100u16 / (*turbo_interval_10ms).max(1)).clamp(1, 50);
                        slot.turbo_rate_hz = Some(hz);
                    }
                    MappingTarget::LayerHold { layer_id } => {
                        slot.target_type = "layer_shift".into();
                        slot.target_value = format!("LAYER_{layer_id}");
                    }
                    MappingTarget::LayerToggle { layer_id } => {
                        slot.target_type = "layer_toggle".into();
                        slot.target_value = format!("LAYER_{layer_id}");
                    }
                    MappingTarget::Macro { macro_id } => {
                        slot.target_type = "macro".into();
                        slot.target_value = format!("MACRO_{macro_id}");
                    }
                    MappingTarget::SimulateMouseMove { .. } => {
                        slot.target_type = "mouse_move".into();
                        slot.target_value = "MOUSE_X+".into();
                    }
                    _ => {}
                }
            }
        }
        ui_layer.macros = layer
            .macro_definitions
            .iter()
            .map(|m| UiMacroDefinition {
                id: m.macro_id,
                name: m
                    .name
                    .clone()
                    .unwrap_or_else(|| format!("Macro {}", m.macro_id + 1)),
                trigger_mode: match m.trigger_mode {
                    MacroTriggerMode::PressOnce => "once".into(),
                    MacroTriggerMode::PressLoopImmediate => "hold_loop".into(),
                    MacroTriggerMode::PressLoopWait => "toggle_loop".into(),
                    MacroTriggerMode::PressHold => "release_stop".into(),
                },
                actions: m
                    .actions
                    .iter()
                    .map(|a| {
                        let (kind, code) = match (&a.action_type, &a.target) {
                            (MacroActionType::Press, MappingTarget::BtnKeyboard { key_id, .. }) => {
                                ("key_down".into(), label_from_hid_key(*key_id))
                            }
                            (
                                MacroActionType::Release,
                                MappingTarget::BtnKeyboard { key_id, .. },
                            ) => ("key_up".into(), label_from_hid_key(*key_id)),
                            (MacroActionType::Press, MappingTarget::BtnGamepad { id }) => {
                                ("button_down".into(), button_id_to_ui(*id).into())
                            }
                            (MacroActionType::Release, MappingTarget::BtnGamepad { id }) => {
                                ("button_up".into(), button_id_to_ui(*id).into())
                            }
                            (_, MappingTarget::BtnMouse { mouse_id }) => {
                                ("mouse_click".into(), format!("MOUSE_{mouse_id}"))
                            }
                            _ => ("delay".into(), "WAIT".into()),
                        };
                        UiMacroAction {
                            kind,
                            code,
                            duration_ms: a.timestamp_ms,
                            x: None,
                            y: None,
                        }
                    })
                    .collect(),
            })
            .collect();
    }

    if let Some(js) = &w.joystick_left {
        ui.left_stick.points = wire_curve_to_ui(&js.curve);
        ui.left_stick.inner_deadzone = ((js.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_stick.outer_deadzone = ((js.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_stick.invert_x = js.invert_x;
        ui.left_stick.invert_y = js.invert_y;
        ui.left_stick.boundary_mode = if js.is_round { "circle" } else { "square" }.into();
    }
    if let Some(js) = &w.joystick_right {
        ui.right_stick.points = wire_curve_to_ui(&js.curve);
        ui.right_stick.inner_deadzone = ((js.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_stick.outer_deadzone = ((js.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_stick.invert_x = js.invert_x;
        ui.right_stick.invert_y = js.invert_y;
        ui.right_stick.boundary_mode = if js.is_round { "circle" } else { "square" }.into();
    }
    if let Some(sm) = &w.stick_mouse {
        match sm.source {
            StickMouseSource::LeftStick => ui.left_stick.directional_mode = "mouse".into(),
            StickMouseSource::RightStick => ui.right_stick.directional_mode = "mouse".into(),
        }
    }
    if let Some(tr) = &w.trigger_left {
        ui.left_trigger.points = wire_curve_to_ui(&tr.curve);
        ui.left_trigger.min_travel = ((tr.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.left_trigger.max_travel = ((tr.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(tr) = &w.trigger_right {
        ui.right_trigger.points = wire_curve_to_ui(&tr.curve);
        ui.right_trigger.min_travel = ((tr.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.right_trigger.max_travel = ((tr.curve.end_x as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(m) = motors {
        if m.left_trigger.mode == TRIGGER_MODE_SCENE {
            ui.left_trigger.vcm_enabled = true;
            ui.left_trigger.vcm_scene_id = m.left_trigger.params[0].min(11);
        }
        if m.right_trigger.mode == TRIGGER_MODE_SCENE {
            ui.right_trigger.vcm_enabled = true;
            ui.right_trigger.vcm_scene_id = m.right_trigger.params[0].min(11);
        }
        if m.left_trigger.is_bind_grip() || m.right_trigger.is_bind_grip() {
            ui.vibration.trigger_bind_mode = "follow_grip".into();
        } else if m.left_trigger.mode == TRIGGER_MODE_SCENE
            || m.right_trigger.mode == TRIGGER_MODE_SCENE
        {
            ui.vibration.trigger_bind_mode = "none".into();
        }
    }
    if let Some(g) = &w.gyroscope {
        ui.gyro.enabled = g.mode != GyroMode::Disable;
        ui.gyro.output_mode = match g.mode {
            GyroMode::LeftJoystick => "left_stick".into(),
            GyroMode::Mouse => "mouse".into(),
            _ => "right_stick".into(),
        };
        ui.gyro.invert_x = g.invert_x;
        ui.gyro.invert_y = g.invert_y;
        ui.gyro.deadzone = ((g.curve.start_x as f32 / 255.0) * 100.0).round() as u8;
        ui.gyro.sensitivity_x = (100u8)
            .saturating_sub(((g.curve.end_x as f32 / 255.0) * 100.0).round() as u8)
            .max(10);
        ui.gyro.sensitivity_y = ((g.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
        if let Some(slot) = g.activation_slots.first() {
            ui.gyro.activation_mode = match slot.activation {
                ActivationMode::Hold => "hold_button".into(),
                ActivationMode::Toggle => "toggle_button".into(),
            };
            ui.gyro.activation_button = button_id_to_ui(slot.button).into();
        }
    }
    if w.tilt_stick.is_some() {
        ui.gyro.tilt_stick_enabled = true;
    }
    if let Some(vl) = &w.vibration_motor_left {
        ui.vibration.grip_left_strength = if vl.enabled {
            ((vl.curve.end_y as f32 / 255.0) * 100.0).round() as u8
        } else {
            0
        };
    }
    if let Some(vr) = &w.vibration_motor_right {
        ui.vibration.grip_right_strength = if vr.enabled {
            ((vr.curve.end_y as f32 / 255.0) * 100.0).round() as u8
        } else {
            0
        };
    }
    if let Some(tl) = &w.vibration_trigger_left {
        ui.vibration.trigger_left_strength =
            ((tl.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
    }
    if let Some(tr) = &w.vibration_trigger_right {
        ui.vibration.trigger_right_strength =
            ((tr.curve.end_y as f32 / 255.0) * 100.0).round() as u8;
    }
    ui.vibration.sync_with_rgb = vib_sync_rgb;
    ui
}

pub fn ui_mapping_to_wire(u: &UiMappingConfig, proto_mapping_ver: u16) -> WireMappingConfig {
    let version = if proto_mapping_ver >= 20 {
        MappingVersion::V1_10
    } else if proto_mapping_ver >= 19 {
        MappingVersion::V1_9
    } else {
        MappingVersion::V1_8
    };

    let mut layers = Vec::new();
    let max_layers = u.layers.len().clamp(1, 4);
    for (idx, ul) in u.layers.iter().take(max_layers).enumerate() {
        let mut activator_mappings = Vec::new();
        for b in &ul.bindings {
            if b.target_type == "default" {
                continue;
            }
            let Some(src) = ui_to_button_id(&b.button_id) else {
                continue;
            };
            if !src.is_valid_activator_source() {
                continue;
            }
            let kind = match b.activator.as_str() {
                "hold" => WireActivator::TimingLong,
                "double_tap" => WireActivator::TimingDouble,
                "release" => WireActivator::PulseRelease,
                "toggle" => WireActivator::Toggle,
                _ => WireActivator::Simple,
            };
            let target = if b.activator == "turbo" {
                let target_btn = ui_to_button_id(&b.target_value).unwrap_or(src);
                let interval_10ms = (100u16 / b.turbo_rate_hz.unwrap_or(10).max(1)).max(1);
                MappingTarget::TurboGamepad {
                    button_id: target_btn,
                    turbo_interval_10ms: interval_10ms,
                }
            } else {
                match b.target_type.as_str() {
                    "disabled" => MappingTarget::BtnGamepad { id: ButtonId::None },
                    "gamepad_button" => MappingTarget::BtnGamepad {
                        id: ui_to_button_id(&b.target_value).unwrap_or(src),
                    },
                    "keyboard_key" | "combo_keys" => {
                        let (key_id, modifier) = hid_key_from_label(&b.target_value);
                        MappingTarget::BtnKeyboard { key_id, modifier }
                    }
                    "mouse_button" => {
                        let mouse_id = match b.target_value.as_str() {
                            "MOUSE_RIGHT" => 1,
                            "MOUSE_MIDDLE" => 2,
                            _ => 0,
                        };
                        MappingTarget::BtnMouse { mouse_id }
                    }
                    "mouse_move" => MappingTarget::SimulateMouseMove {
                        delta_x: 10,
                        delta_y: 0,
                    },
                    "media_key" => {
                        let consumer_id = match b.target_value.as_str() {
                            "MEDIA_VOL_UP" => 1,
                            "MEDIA_VOL_DOWN" => 2,
                            "MEDIA_MUTE" => 3,
                            _ => 0,
                        };
                        MappingTarget::BtnConsumer { consumer_id }
                    }
                    "layer_shift" => {
                        let lid = b
                            .target_value
                            .trim_start_matches("LAYER_")
                            .parse::<u8>()
                            .unwrap_or(1)
                            .clamp(1, 3);
                        MappingTarget::LayerHold { layer_id: lid }
                    }
                    "layer_toggle" => {
                        let lid = b
                            .target_value
                            .trim_start_matches("LAYER_")
                            .parse::<u8>()
                            .unwrap_or(1)
                            .clamp(1, 3);
                        MappingTarget::LayerToggle { layer_id: lid }
                    }
                    "macro" => {
                        let mid = b
                            .target_value
                            .trim_start_matches("MACRO_")
                            .parse::<u8>()
                            .unwrap_or(0);
                        MappingTarget::Macro { macro_id: mid }
                    }
                    _ => continue,
                }
            };
            activator_mappings.push(ActivatorMapping {
                source: src,
                activators: vec![Activator { kind, target }],
            });
        }

        let macro_definitions = ul
            .macros
            .iter()
            .take(10)
            .map(|m| {
                let mut ts: u16 = 0;
                let mut actions = Vec::new();
                for a in m.actions.iter().take(32) {
                    if a.kind == "delay" {
                        ts = ts.saturating_add(a.duration_ms);
                        continue;
                    }
                    let action_type = if a.kind.ends_with("_up") {
                        MacroActionType::Release
                    } else {
                        MacroActionType::Press
                    };
                    let target = if a.kind.starts_with("key_") {
                        let (key_id, modifier) = hid_key_from_label(&a.code);
                        MappingTarget::BtnKeyboard { key_id, modifier }
                    } else if a.kind == "mouse_click" {
                        MappingTarget::BtnMouse { mouse_id: 0 }
                    } else {
                        MappingTarget::BtnGamepad {
                            id: ui_to_button_id(&a.code).unwrap_or(ButtonId::ButtonA),
                        }
                    };
                    actions.push(WireMacroAction {
                        action_type,
                        target,
                        timestamp_ms: ts,
                    });
                    ts = ts.saturating_add(a.duration_ms.max(10));
                }
                WireMacro {
                    macro_id: m.id,
                    name: Some(m.name.clone()),
                    trigger_mode: match m.trigger_mode.as_str() {
                        "hold_loop" => MacroTriggerMode::PressLoopImmediate,
                        "toggle_loop" => MacroTriggerMode::PressLoopWait,
                        "release_stop" => MacroTriggerMode::PressHold,
                        _ => MacroTriggerMode::PressOnce,
                    },
                    loop_interval_ms: 50,
                    actions,
                }
            })
            .collect();

        layers.push(MappingLayer {
            layer_id: idx as u8,
            activator_mappings,
            macro_definitions,
            trigger_zones_left: None,
            trigger_zones_right: None,
            stick_zones_left: if u.left_stick.directional_mode == "4way"
                || u.left_stick.directional_mode == "8way"
            {
                Some(StickZones {
                    angle_mode: if u.left_stick.directional_mode == "8way" {
                        StickAngleMode::EightWay
                    } else {
                        StickAngleMode::FourWay
                    },
                    zones: Vec::new(),
                    suspend_native_output: None,
                })
            } else {
                None
            },
            stick_zones_right: None,
        });
    }

    let gyro_mode = if !u.gyro.enabled {
        GyroMode::Disable
    } else {
        match u.gyro.output_mode.as_str() {
            "left_stick" => GyroMode::LeftJoystick,
            "mouse" => GyroMode::Mouse,
            _ => GyroMode::RightJoystick,
        }
    };
    let gyro_btn = ui_to_button_id(&u.gyro.activation_button).unwrap_or(ButtonId::ButtonLtActive);
    let gyro_act = if u.gyro.activation_mode == "toggle_button" {
        ActivationMode::Toggle
    } else {
        ActivationMode::Hold
    };

    let pct_to_u8 = |p: u8| ((p.min(100) as f32 / 100.0) * 255.0).round() as u8;

    let tilt_stick = if version == MappingVersion::V1_10 && u.gyro.tilt_stick_enabled {
        Some(TiltStickConfig {
            axis_x: TiltAxis::AccX,
            axis_y: TiltAxis::AccZ,
            output: TiltOutput::LeftJoystick,
            invert_x: u.gyro.invert_x,
            invert_y: u.gyro.invert_y,
            curve: Curve::default(),
            activation_slots: None,
        })
    } else {
        None
    };

    let stick_mouse = if version == MappingVersion::V1_10
        && (u.left_stick.directional_mode == "mouse" || u.right_stick.directional_mode == "mouse")
    {
        Some(StickMouseConfig {
            source: if u.left_stick.directional_mode == "mouse" {
                StickMouseSource::LeftStick
            } else {
                StickMouseSource::RightStick
            },
            suspend_native_output: false,
            curve: Curve::default(),
        })
    } else {
        None
    };

    WireMappingConfig {
        version,
        name: if version != MappingVersion::V1_8 {
            Some(u.name.clone())
        } else {
            None
        },
        runtime_policies: RuntimePolicies::default(),
        layers,
        joystick_left: Some(JoystickConfig {
            curve: ui_curve_to_wire(
                &u.left_stick.points,
                u.left_stick.inner_deadzone,
                u.left_stick.outer_deadzone,
            ),
            invert_x: u.left_stick.invert_x,
            invert_y: u.left_stick.invert_y,
            is_round: u.left_stick.boundary_mode != "square",
        }),
        joystick_right: Some(JoystickConfig {
            curve: ui_curve_to_wire(
                &u.right_stick.points,
                u.right_stick.inner_deadzone,
                u.right_stick.outer_deadzone,
            ),
            invert_x: u.right_stick.invert_x,
            invert_y: u.right_stick.invert_y,
            is_round: u.right_stick.boundary_mode != "square",
        }),
        trigger_left: Some(WireTriggerConfig {
            curve: ui_curve_to_wire(
                &u.left_trigger.points,
                u.left_trigger.min_travel,
                u.left_trigger.max_travel,
            ),
        }),
        trigger_right: Some(WireTriggerConfig {
            curve: ui_curve_to_wire(
                &u.right_trigger.points,
                u.right_trigger.min_travel,
                u.right_trigger.max_travel,
            ),
        }),
        gyroscope: Some(GyroscopeConfig {
            curve: Curve {
                start_x: pct_to_u8(u.gyro.deadzone),
                start_y: 0,
                end_x: pct_to_u8(100u8.saturating_sub(u.gyro.sensitivity_x.min(90))).max(10),
                end_y: pct_to_u8(u.gyro.sensitivity_y.max(10)),
                mid_points: Vec::new(),
            },
            invert_x: u.gyro.invert_x,
            invert_y: u.gyro.invert_y,
            mode: gyro_mode,
            axis_x: GyroAxisSource::ImuX,
            axis_y: GyroAxisSource::ImuY,
            mouse_window_radius: 32,
            activation_slots: vec![ActivationSlot {
                activation: gyro_act,
                button: gyro_btn,
            }],
        }),
        vibration_trigger_left: Some(VibrationTriggerConfig {
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.trigger_left_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_trigger_right: Some(VibrationTriggerConfig {
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.trigger_right_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_motor_left: Some(VibrationMotorConfig {
            enabled: u.vibration.grip_left_strength > 0,
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.grip_left_strength),
                mid_points: Vec::new(),
            },
        }),
        vibration_motor_right: Some(VibrationMotorConfig {
            enabled: u.vibration.grip_right_strength > 0,
            curve: Curve {
                start_x: 0,
                start_y: 0,
                end_x: 255,
                end_y: pct_to_u8(u.vibration.grip_right_strength),
                mid_points: Vec::new(),
            },
        }),
        tilt_stick,
        stick_mouse,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::motor::{BIND_GRIP_PARAMS, TRIGGER_MODE_BIND_GRIP, TriggerMotorState};

    #[test]
    fn button_id_round_trip_covers_all_ui_button_ids() {
        for &label in &UI_BUTTON_IDS {
            if label == "HOME" {
                assert_eq!(ui_to_button_id(label), None);
                continue;
            }
            let bid = ui_to_button_id(label)
                .unwrap_or_else(|| panic!("expected ButtonId for UI button {label}"));
            assert_eq!(button_id_to_ui(bid), label);
        }

        // Common aliases and case-insensitivity
        assert_eq!(ui_to_button_id("btn_a"), Some(ButtonId::ButtonA));
        assert_eq!(ui_to_button_id("view"), Some(ButtonId::ButtonBack));
        assert_eq!(ui_to_button_id("menu"), Some(ButtonId::ButtonStart));
        assert_eq!(ui_to_button_id("dpad_up"), Some(ButtonId::DpadUp));
        assert_eq!(ui_to_button_id("lm"), Some(ButtonId::ButtonM5));
        assert_eq!(ui_to_button_id("rm"), Some(ButtonId::ButtonM6));
        assert_eq!(button_id_to_ui(ButtonId::ButtonC), "M5");
        assert_eq!(button_id_to_ui(ButtonId::ButtonZ), "M6");
        assert_eq!(button_id_to_ui(ButtonId::None), "NONE");
    }

    #[test]
    fn hid_key_label_round_trip() {
        let round_trip_labels = [
            "KEY_A",
            "KEY_M",
            "KEY_Z",
            "KEY_1",
            "KEY_2",
            "KEY_3",
            "KEY_4",
            "KEY_F12",
            "KEY_SPACE",
            "KEY_ENTER",
            "KEY_ESC",
            "KEY_TAB",
            "KEY_CTRL",
            "KEY_SHIFT",
            "KEY_ALT",
        ];
        for label in round_trip_labels {
            let (code, _modifier) = hid_key_from_label(label);
            assert_eq!(
                label_from_hid_key(code),
                label,
                "key label {label} (code 0x{code:02X}) failed round-trip"
            );
        }

        // Verify modifier masks on modifier keys
        assert_eq!(hid_key_from_label("KEY_CTRL"), (0xE0, 0x01));
        assert_eq!(hid_key_from_label("KEY_SHIFT"), (0xE1, 0x02));
        assert_eq!(hid_key_from_label("KEY_ALT"), (0xE2, 0x04));

        // Verify lowercase input normalization
        assert_eq!(hid_key_from_label("key_a"), (0x04, 0));
        assert_eq!(hid_key_from_label("key_space"), (0x2C, 0));

        // Verify decode-only numeric and hex fallback labels
        assert_eq!(label_from_hid_key(0x27), "KEY_0");
        assert_eq!(label_from_hid_key(0x26), "KEY_9");
        assert_eq!(label_from_hid_key(0xFF), "KEY_0xFF");
    }

    #[test]
    fn curve_round_trip_preserves_shape_and_handles_sparse_wire_curves() {
        let ui_points = vec![
            UiCurvePoint { x: 5.0, y: 0.0 },
            UiCurvePoint { x: 30.0, y: 20.0 },
            UiCurvePoint { x: 70.0, y: 80.0 },
            UiCurvePoint { x: 95.0, y: 100.0 },
        ];
        let wire = ui_curve_to_wire(&ui_points, 5, 95);
        assert_eq!(wire.mid_points.len(), 2);

        let rt = wire_curve_to_ui(&wire);
        assert_eq!(rt.len(), 4);
        assert_eq!((rt[0].x, rt[0].y), (5.0, 0.0));
        assert_eq!((rt[1].x, rt[1].y), (30.0, 20.0));
        assert_eq!((rt[2].x, rt[2].y), (70.0, 80.0));
        assert_eq!((rt[3].x, rt[3].y), (95.0, 100.0));

        // 0-midpoint wire curve interpolates 33% and 66%
        let linear_wire = Curve {
            start_x: 0,
            start_y: 0,
            end_x: 255,
            end_y: 255,
            mid_points: Vec::new(),
        };
        let linear_ui = wire_curve_to_ui(&linear_wire);
        assert_eq!(linear_ui.len(), 4);
        assert_eq!((linear_ui[1].x, linear_ui[1].y), (33.0, 33.0));
        assert_eq!((linear_ui[2].x, linear_ui[2].y), (66.0, 66.0));

        // 1-midpoint wire curve synthesizes the second midpoint halfway to end
        let one_mid = Curve {
            start_x: 0,
            start_y: 0,
            end_x: 255,
            end_y: 255,
            mid_points: vec![WireCurvePoint { x: 102, y: 51 }], // 40%, 20%
        };
        let one_mid_ui = wire_curve_to_ui(&one_mid);
        assert_eq!(one_mid_ui.len(), 4);
        assert_eq!((one_mid_ui[1].x, one_mid_ui[1].y), (40.0, 20.0));
        assert_eq!((one_mid_ui[2].x, one_mid_ui[2].y), (70.0, 60.0));
    }

    #[test]
    fn lighting_round_trip_covers_all_effects() {
        let cases = vec![
            UiLightingConfig {
                effect: "off".into(),
                brightness: 0,
                speed: 50,
                vibration_sync: false,
                colors: vec![UiRgbStop {
                    r: 29,
                    g: 78,
                    b: 216,
                }],
            },
            UiLightingConfig {
                effect: "solid".into(),
                brightness: 75,
                speed: 50,
                vibration_sync: true,
                colors: vec![UiRgbStop {
                    r: 255,
                    g: 128,
                    b: 16,
                }],
            },
            UiLightingConfig {
                effect: "breathing".into(),
                brightness: 90,
                speed: 40,
                vibration_sync: false,
                colors: vec![
                    UiRgbStop { r: 10, g: 20, b: 30 },
                    UiRgbStop {
                        r: 200,
                        g: 100,
                        b: 50,
                    },
                ],
            },
            UiLightingConfig {
                effect: "gradient".into(),
                brightness: 100,
                speed: 80,
                vibration_sync: true,
                colors: vec![
                    UiRgbStop { r: 255, g: 0, b: 0 },
                    UiRgbStop { r: 0, g: 255, b: 0 },
                    UiRgbStop { r: 0, g: 0, b: 255 },
                ],
            },
            UiLightingConfig {
                effect: "streaming".into(),
                brightness: 60,
                speed: 70,
                vibration_sync: false,
                colors: vec![UiRgbStop {
                    r: 29,
                    g: 78,
                    b: 216,
                }],
            },
            UiLightingConfig {
                effect: "default".into(),
                brightness: 85,
                speed: 55,
                vibration_sync: true,
                colors: vec![UiRgbStop {
                    r: 29,
                    g: 78,
                    b: 216,
                }],
            },
        ];

        for expected in cases {
            let wire = ui_lighting_to_wire(&expected);
            assert_eq!(wire.version, LIGHTING_PROTOCOL_VERSION);
            let actual = wire_lighting_to_ui(&wire);
            assert_eq!(actual.effect, expected.effect);
            assert_eq!(actual.brightness, expected.brightness);
            assert_eq!(actual.speed, expected.speed);
            assert_eq!(actual.vibration_sync, expected.vibration_sync);
            assert_eq!(actual.colors.len(), expected.colors.len());
            for (a, e) in actual.colors.iter().zip(expected.colors.iter()) {
                assert_eq!((a.r, a.g, a.b), (e.r, e.g, e.b));
            }
        }
    }

    #[test]
    fn mapping_default_round_trip() {
        let ui = UiMappingConfig::default();
        let wire = ui_mapping_to_wire(&ui, 19);
        assert_eq!(wire.version, MappingVersion::V1_9);
        assert_eq!(wire.name.as_deref(), Some("Slot 1"));
        assert_eq!(wire.layers.len(), 4);
        assert!(wire.layers.iter().all(|l| l.activator_mappings.is_empty()));

        let rt = wire_mapping_to_ui(&wire, None, false);
        assert_eq!(rt.name, "Slot 1");
        assert_eq!(rt.version, "1.9");
        assert_eq!(rt.layer_count, 4);
        assert_eq!(rt.left_stick.inner_deadzone, 4);
        assert_eq!(rt.left_stick.outer_deadzone, 98);
        assert_eq!(rt.left_stick.boundary_mode, "circle");
        assert_eq!(rt.left_trigger.min_travel, 0);
        assert_eq!(rt.left_trigger.max_travel, 100);
        assert!(!rt.gyro.enabled);
        assert_eq!(rt.vibration.grip_left_strength, 100);
        assert_eq!(rt.vibration.trigger_right_strength, 100);
        assert!(!rt.vibration.sync_with_rgb);
    }

    #[test]
    fn mapping_custom_bindings_macros_triggers_and_v1_10_round_trip() {
        let mut ui = UiMappingConfig {
            name: "Apex Competitive".into(),
            ..Default::default()
        };

        let set_binding = |layer: &mut UiLayerMapping,
                           btn: &str,
                           activator: &str,
                           target_type: &str,
                           target_value: &str,
                           turbo_rate_hz: Option<u16>| {
            let slot = layer
                .bindings
                .iter_mut()
                .find(|b| b.button_id == btn)
                .unwrap();
            slot.activator = activator.into();
            slot.target_type = target_type.into();
            slot.target_value = target_value.into();
            slot.turbo_rate_hz = turbo_rate_hz;
        };

        let l0 = &mut ui.layers[0];
        set_binding(l0, "M1", "press", "gamepad_button", "A", None);
        set_binding(l0, "M2", "hold", "keyboard_key", "KEY_SPACE", None);
        set_binding(l0, "M3", "double_tap", "mouse_button", "MOUSE_RIGHT", None);
        set_binding(l0, "M4", "toggle", "media_key", "MEDIA_MUTE", None);
        set_binding(l0, "M5", "turbo", "gamepad_button", "X", Some(20));
        set_binding(l0, "M6", "press", "layer_shift", "LAYER_1", None);
        set_binding(l0, "B", "release", "disabled", "NONE", None);
        set_binding(l0, "Y", "press", "macro", "MACRO_0", None);

        l0.macros.push(UiMacroDefinition {
            id: 0,
            name: "Jump Crouch".into(),
            trigger_mode: "hold_loop".into(),
            actions: vec![
                UiMacroAction {
                    kind: "button_down".into(),
                    code: "A".into(),
                    duration_ms: 25,
                    x: None,
                    y: None,
                },
                UiMacroAction {
                    kind: "delay".into(),
                    code: "WAIT".into(),
                    duration_ms: 40,
                    x: None,
                    y: None,
                },
                UiMacroAction {
                    kind: "key_down".into(),
                    code: "KEY_CTRL".into(),
                    duration_ms: 30,
                    x: None,
                    y: None,
                },
                UiMacroAction {
                    kind: "key_up".into(),
                    code: "KEY_CTRL".into(),
                    duration_ms: 10,
                    x: None,
                    y: None,
                },
            ],
        });

        ui.left_stick.inner_deadzone = 8;
        ui.left_stick.outer_deadzone = 92;
        ui.left_stick.invert_x = true;
        ui.left_stick.boundary_mode = "square".into();
        ui.right_stick.directional_mode = "mouse".into();

        ui.left_trigger.min_travel = 10;
        ui.left_trigger.max_travel = 85;
        ui.right_trigger.min_travel = 15;
        ui.right_trigger.max_travel = 90;

        ui.gyro.enabled = true;
        ui.gyro.output_mode = "mouse".into();
        ui.gyro.activation_mode = "toggle_button".into();
        ui.gyro.activation_button = "RB".into();
        ui.gyro.invert_y = true;
        ui.gyro.tilt_stick_enabled = true;

        ui.vibration.grip_left_strength = 0;
        ui.vibration.grip_right_strength = 60;
        ui.vibration.trigger_left_strength = 40;
        ui.vibration.trigger_right_strength = 80;

        let wire = ui_mapping_to_wire(&ui, 20);
        assert_eq!(wire.version, MappingVersion::V1_10);
        assert!(wire.tilt_stick.is_some());
        assert!(wire.stick_mouse.is_some());

        let mut left_params = [0u8; 10];
        left_params[0] = 6;
        let mut right_params = [0u8; 10];
        right_params[..3].copy_from_slice(&BIND_GRIP_PARAMS);
        let motors = MotorRamState {
            left_trigger: TriggerMotorState {
                mode: TRIGGER_MODE_SCENE,
                params: left_params,
            },
            right_trigger: TriggerMotorState {
                mode: TRIGGER_MODE_BIND_GRIP,
                params: right_params,
            },
            left_grip_mode: 0,
            left_grip_gain: 100,
            right_grip_mode: 0,
            right_grip_gain: 100,
            raw_blob: Vec::new(),
        };

        let rt = wire_mapping_to_ui(&wire, Some(&motors), true);
        assert_eq!(rt.name, "Apex Competitive");
        assert_eq!(rt.version, "1.10");

        let find_b = |btn: &str| {
            rt.layers[0]
                .bindings
                .iter()
                .find(|b| b.button_id == btn)
                .unwrap()
        };
        assert_eq!(
            (
                find_b("M1").activator.as_str(),
                find_b("M1").target_type.as_str(),
                find_b("M1").target_value.as_str()
            ),
            ("press", "gamepad_button", "A")
        );
        assert_eq!(
            (
                find_b("M2").activator.as_str(),
                find_b("M2").target_type.as_str(),
                find_b("M2").target_value.as_str()
            ),
            ("hold", "keyboard_key", "KEY_SPACE")
        );
        assert_eq!(
            (
                find_b("M3").activator.as_str(),
                find_b("M3").target_type.as_str(),
                find_b("M3").target_value.as_str()
            ),
            ("double_tap", "mouse_button", "MOUSE_RIGHT")
        );
        assert_eq!(
            (
                find_b("M4").activator.as_str(),
                find_b("M4").target_type.as_str(),
                find_b("M4").target_value.as_str()
            ),
            ("toggle", "media_key", "MEDIA_MUTE")
        );
        assert_eq!(
            (
                find_b("M5").activator.as_str(),
                find_b("M5").target_type.as_str(),
                find_b("M5").target_value.as_str(),
                find_b("M5").turbo_rate_hz
            ),
            ("turbo", "gamepad_button", "X", Some(20))
        );
        assert_eq!(
            (
                find_b("M6").target_type.as_str(),
                find_b("M6").target_value.as_str()
            ),
            ("layer_shift", "LAYER_1")
        );
        assert_eq!(
            (
                find_b("B").activator.as_str(),
                find_b("B").target_type.as_str(),
                find_b("B").target_value.as_str()
            ),
            ("release", "disabled", "NONE")
        );
        assert_eq!(
            (
                find_b("Y").target_type.as_str(),
                find_b("Y").target_value.as_str()
            ),
            ("macro", "MACRO_0")
        );

        assert_eq!(rt.layers[0].macros.len(), 1);
        let mac = &rt.layers[0].macros[0];
        assert_eq!(mac.name, "Jump Crouch");
        assert_eq!(mac.trigger_mode, "hold_loop");
        assert_eq!(mac.actions.len(), 3);
        assert_eq!(
            (mac.actions[0].kind.as_str(), mac.actions[0].code.as_str(), mac.actions[0].duration_ms),
            ("button_down", "A", 0)
        );
        assert_eq!(
            (mac.actions[1].kind.as_str(), mac.actions[1].code.as_str(), mac.actions[1].duration_ms),
            ("key_down", "KEY_CTRL", 65)
        );
        assert_eq!(
            (mac.actions[2].kind.as_str(), mac.actions[2].code.as_str(), mac.actions[2].duration_ms),
            ("key_up", "KEY_CTRL", 95)
        );

        assert_eq!(rt.left_stick.inner_deadzone, 8);
        assert_eq!(rt.left_stick.outer_deadzone, 92);
        assert!(rt.left_stick.invert_x);
        assert_eq!(rt.left_stick.boundary_mode, "square");
        assert_eq!(rt.right_stick.directional_mode, "mouse");

        assert_eq!(rt.left_trigger.min_travel, 10);
        assert_eq!(rt.left_trigger.max_travel, 85);
        assert!(rt.left_trigger.vcm_enabled);
        assert_eq!(rt.left_trigger.vcm_scene_id, 6);
        assert_eq!(rt.right_trigger.min_travel, 15);
        assert_eq!(rt.right_trigger.max_travel, 90);
        assert!(!rt.right_trigger.vcm_enabled);
        assert_eq!(rt.vibration.trigger_bind_mode, "follow_grip");

        assert!(rt.gyro.enabled);
        assert_eq!(rt.gyro.output_mode, "mouse");
        assert_eq!(rt.gyro.activation_mode, "toggle_button");
        assert_eq!(rt.gyro.activation_button, "RB");
        assert!(rt.gyro.invert_y);
        assert!(rt.gyro.tilt_stick_enabled);

        assert_eq!(rt.vibration.grip_left_strength, 0);
        assert_eq!(rt.vibration.grip_right_strength, 60);
        assert_eq!(rt.vibration.trigger_left_strength, 40);
        assert_eq!(rt.vibration.trigger_right_strength, 80);
        assert!(rt.vibration.sync_with_rgb);
    }
}
