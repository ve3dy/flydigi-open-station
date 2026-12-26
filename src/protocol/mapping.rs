use crate::error::{FlydigiError, Result};
use crate::protocol::lighting::{unwrap_ram_envelope, wrap_ram_envelope};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const XMUL_MAGIC: &[u8; 4] = b"XMUL";
pub const MAX_ACTIVATORS_PER_BUTTON: usize = 4;
pub const MAX_TRIGGER_ZONES: usize = 4;
pub const MAX_STICK_ZONES: usize = 8;
pub const MAX_MACROS_PER_LAYER: usize = 16;
pub const MAX_ACTIONS_PER_MACRO: usize = 32;
pub const MAX_CURVE_MID_POINTS: usize = 2;

const TARGET_BYTES: usize = 4;
const CURVE11_LEN: usize = 11;
const CURVE9_LEN: usize = 9;

// Mapping target type discriminants
const TGT_BTN_GAMEPAD: u8 = 0;
const TGT_BTN_KEYBOARD: u8 = 1;
const TGT_BTN_MOUSE: u8 = 2;
const TGT_BTN_CONSUMER: u8 = 3;
const TGT_TURBO_GAMEPAD: u8 = 10;
const TGT_LAYER_HOLD: u8 = 20;
const TGT_LAYER_TOGGLE: u8 = 21;
const TGT_MACRO: u8 = 30;
const TGT_SIMULATE_MOUSE_MOVE: u8 = 40;
const TGT_SIMULATE_MOUSE_WHEEL: u8 = 41;
const TGT_SIMULATE_JOYSTICK_LEFT: u8 = 42;
const TGT_SIMULATE_JOYSTICK_RIGHT: u8 = 43;
const TGT_SIMULATE_LINEAR_LEFT: u8 = 44;
const TGT_SIMULATE_LINEAR_RIGHT: u8 = 45;
const TGT_SIMULATE_MOTO: u8 = 46;

// TLV tags
const TLV_JOYSTICK_LEFT: u8 = 1;
const TLV_JOYSTICK_RIGHT: u8 = 2;
const TLV_TRIGGER_LEFT: u8 = 3;
const TLV_TRIGGER_RIGHT: u8 = 4;
const TLV_GYROSCOPE: u8 = 5;
const TLV_VIBRATION_TRIGGER_LEFT: u8 = 6;
const TLV_VIBRATION_TRIGGER_RIGHT: u8 = 7;
const TLV_VIBRATION_MOTOR_LEFT: u8 = 8;
const TLV_VIBRATION_MOTOR_RIGHT: u8 = 9;
const TLV_METADATA: u8 = 32; // 0x20
const TLV_TILT_STICK: u8 = 33; // 0x21
const TLV_STICK_MOUSE: u8 = 34; // 0x22
const TLV_ZONE_SUSPEND: u8 = 35; // 0x23
const TLV_END: u8 = 255; // 0xFF

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum ButtonId {
    #[serde(rename = "button_a")]
    ButtonA = 0,
    #[serde(rename = "button_b")]
    ButtonB = 1,
    #[serde(rename = "button_x")]
    ButtonX = 2,
    #[serde(rename = "button_y")]
    ButtonY = 3,
    #[serde(rename = "button_lb")]
    ButtonLb = 4,
    #[serde(rename = "button_rb")]
    ButtonRb = 5,
    #[serde(rename = "button_back", alias = "button_select")]
    ButtonBack = 6,
    #[serde(rename = "button_start")]
    ButtonStart = 7,
    #[serde(rename = "button_ls", alias = "button_lsb")]
    ButtonLs = 8,
    #[serde(rename = "button_rs", alias = "button_rsb")]
    ButtonRs = 9,
    #[serde(rename = "dpad_up", alias = "button_up")]
    DpadUp = 10,
    #[serde(rename = "dpad_down", alias = "button_down")]
    DpadDown = 11,
    #[serde(rename = "dpad_left", alias = "button_left")]
    DpadLeft = 12,
    #[serde(rename = "dpad_right", alias = "button_right")]
    DpadRight = 13,
    #[serde(rename = "button_c")]
    ButtonC = 14,
    #[serde(rename = "button_z")]
    ButtonZ = 15,
    #[serde(rename = "button_m1")]
    ButtonM1 = 16,
    #[serde(rename = "button_m2")]
    ButtonM2 = 17,
    #[serde(rename = "button_m3")]
    ButtonM3 = 18,
    #[serde(rename = "button_m4")]
    ButtonM4 = 19,
    #[serde(rename = "button_m5")]
    ButtonM5 = 20,
    #[serde(rename = "button_m6")]
    ButtonM6 = 21,
    #[serde(rename = "button_lt_active")]
    ButtonLtActive = 22,
    #[serde(rename = "button_rt_active")]
    ButtonRtActive = 23,
    #[serde(rename = "button_none", alias = "none")]
    None = 255,
}

impl ButtonId {
    pub const fn as_u8(self) -> u8 {
        self as u8
    }

    pub fn from_u8(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::ButtonA),
            1 => Ok(Self::ButtonB),
            2 => Ok(Self::ButtonX),
            3 => Ok(Self::ButtonY),
            4 => Ok(Self::ButtonLb),
            5 => Ok(Self::ButtonRb),
            6 => Ok(Self::ButtonBack),
            7 => Ok(Self::ButtonStart),
            8 => Ok(Self::ButtonLs),
            9 => Ok(Self::ButtonRs),
            10 => Ok(Self::DpadUp),
            11 => Ok(Self::DpadDown),
            12 => Ok(Self::DpadLeft),
            13 => Ok(Self::DpadRight),
            14 => Ok(Self::ButtonC),
            15 => Ok(Self::ButtonZ),
            16 => Ok(Self::ButtonM1),
            17 => Ok(Self::ButtonM2),
            18 => Ok(Self::ButtonM3),
            19 => Ok(Self::ButtonM4),
            20 => Ok(Self::ButtonM5),
            21 => Ok(Self::ButtonM6),
            22 => Ok(Self::ButtonLtActive),
            23 => Ok(Self::ButtonRtActive),
            255 => Ok(Self::None),
            _ => Err(FlydigiError::Protocol(format!("unknown ButtonId value: {v}"))),
        }
    }

    pub const fn is_valid_activator_source(self) -> bool {
        (self as u8) <= 21
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MappingVersion {
    #[serde(rename = "1.8")]
    V1_8,
    #[serde(rename = "1.9")]
    V1_9,
    #[serde(rename = "1.10")]
    V1_10,
}

impl MappingVersion {
    pub const fn bin_version(self) -> u32 {
        match self {
            Self::V1_8 => 8,
            Self::V1_9 => 9,
            Self::V1_10 => 10,
        }
    }

    pub fn from_bin(v: u32) -> Result<Self> {
        match v {
            8 => Ok(Self::V1_8),
            9 => Ok(Self::V1_9),
            10 => Ok(Self::V1_10),
            _ => Err(FlydigiError::Protocol(format!(
                "unsupported XMUL binary version: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimePolicies {
    pub long_ms: u16,
    pub double_ms: u16,
    #[serde(default = "default_turbo_interval_ms")]
    pub turbo_default_interval_ms: u16,
}

const fn default_turbo_interval_ms() -> u16 {
    100
}

impl Default for RuntimePolicies {
    fn default() -> Self {
        Self {
            long_ms: 300,
            double_ms: 400,
            turbo_default_interval_ms: 100,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MappingTarget {
    BtnGamepad {
        id: ButtonId,
    },
    BtnKeyboard {
        key_id: u8,
        #[serde(default)]
        modifier: u8,
    },
    BtnMouse {
        mouse_id: u8,
    },
    BtnConsumer {
        consumer_id: u8,
    },
    TurboGamepad {
        button_id: ButtonId,
        turbo_interval_10ms: u16,
    },
    LayerHold {
        layer_id: u8,
    },
    LayerToggle {
        layer_id: u8,
    },
    Macro {
        macro_id: u8,
    },
    SimulateMouseMove {
        delta_x: i8,
        delta_y: i8,
    },
    SimulateMouseWheel {
        delta_wheel: i8,
    },
    SimulateJoystickLeft {
        axis_x: i8,
        axis_y: i8,
    },
    SimulateJoystickRight {
        axis_x: i8,
        axis_y: i8,
    },
    SimulateLinearLeft {
        linear_value: u8,
    },
    SimulateLinearRight {
        linear_value: u8,
    },
    SimulateMoto {
        motor_value_left: u8,
        motor_value_right: u8,
    },
}

impl MappingTarget {
    pub fn encode(&self) -> Result<[u8; TARGET_BYTES]> {
        let mut out = [0u8; TARGET_BYTES];
        match *self {
            Self::BtnGamepad { id } => {
                out[0] = TGT_BTN_GAMEPAD;
                out[1] = id.as_u8();
            }
            Self::BtnKeyboard { key_id, modifier } => {
                out[0] = TGT_BTN_KEYBOARD;
                out[1] = key_id;
                out[2] = modifier;
            }
            Self::BtnMouse { mouse_id } => {
                if mouse_id > 4 {
                    return Err(FlydigiError::Protocol(format!(
                        "btn_mouse.mouse_id {mouse_id} out of range 0..=4"
                    )));
                }
                out[0] = TGT_BTN_MOUSE;
                out[1] = mouse_id;
            }
            Self::BtnConsumer { consumer_id } => {
                out[0] = TGT_BTN_CONSUMER;
                out[1] = consumer_id;
            }
            Self::TurboGamepad {
                button_id,
                turbo_interval_10ms,
            } => {
                if turbo_interval_10ms < 1 {
                    return Err(FlydigiError::Protocol(
                        "turbo_gamepad.turbo_interval_10ms must be >= 1".into(),
                    ));
                }
                let [lo, hi] = turbo_interval_10ms.to_le_bytes();
                out[0] = TGT_TURBO_GAMEPAD;
                out[1] = button_id.as_u8();
                out[2] = lo;
                out[3] = hi;
            }
            Self::LayerHold { layer_id } => {
                out[0] = TGT_LAYER_HOLD;
                out[1] = layer_id;
            }
            Self::LayerToggle { layer_id } => {
                out[0] = TGT_LAYER_TOGGLE;
                out[1] = layer_id;
            }
            Self::Macro { macro_id } => {
                out[0] = TGT_MACRO;
                out[1] = macro_id;
            }
            Self::SimulateMouseMove { delta_x, delta_y } => {
                out[0] = TGT_SIMULATE_MOUSE_MOVE;
                out[1] = delta_x as u8;
                out[2] = delta_y as u8;
            }
            Self::SimulateMouseWheel { delta_wheel } => {
                out[0] = TGT_SIMULATE_MOUSE_WHEEL;
                out[1] = delta_wheel as u8;
            }
            Self::SimulateJoystickLeft { axis_x, axis_y } => {
                out[0] = TGT_SIMULATE_JOYSTICK_LEFT;
                out[1] = axis_x as u8;
                out[2] = axis_y as u8;
            }
            Self::SimulateJoystickRight { axis_x, axis_y } => {
                out[0] = TGT_SIMULATE_JOYSTICK_RIGHT;
                out[1] = axis_x as u8;
                out[2] = axis_y as u8;
            }
            Self::SimulateLinearLeft { linear_value } => {
                out[0] = TGT_SIMULATE_LINEAR_LEFT;
                out[1] = linear_value;
            }
            Self::SimulateLinearRight { linear_value } => {
                out[0] = TGT_SIMULATE_LINEAR_RIGHT;
                out[1] = linear_value;
            }
            Self::SimulateMoto {
                motor_value_left,
                motor_value_right,
            } => {
                out[0] = TGT_SIMULATE_MOTO;
                out[1] = motor_value_left;
                out[2] = motor_value_right;
            }
        }
        Ok(out)
    }

    pub fn decode(bytes: [u8; TARGET_BYTES]) -> Result<Self> {
        let [tag, b1, b2, b3] = bytes;
        match tag {
            TGT_BTN_GAMEPAD => Ok(Self::BtnGamepad {
                id: ButtonId::from_u8(b1)?,
            }),
            TGT_BTN_KEYBOARD => Ok(Self::BtnKeyboard {
                key_id: b1,
                modifier: b2,
            }),
            TGT_BTN_MOUSE => Ok(Self::BtnMouse { mouse_id: b1 }),
            TGT_BTN_CONSUMER => Ok(Self::BtnConsumer { consumer_id: b1 }),
            TGT_TURBO_GAMEPAD => Ok(Self::TurboGamepad {
                button_id: ButtonId::from_u8(b1)?,
                turbo_interval_10ms: u16::from_le_bytes([b2, b3]),
            }),
            TGT_LAYER_HOLD => Ok(Self::LayerHold { layer_id: b1 }),
            TGT_LAYER_TOGGLE => Ok(Self::LayerToggle { layer_id: b1 }),
            TGT_MACRO => Ok(Self::Macro { macro_id: b1 }),
            TGT_SIMULATE_MOUSE_MOVE => Ok(Self::SimulateMouseMove {
                delta_x: b1 as i8,
                delta_y: b2 as i8,
            }),
            TGT_SIMULATE_MOUSE_WHEEL => Ok(Self::SimulateMouseWheel {
                delta_wheel: b1 as i8,
            }),
            TGT_SIMULATE_JOYSTICK_LEFT => Ok(Self::SimulateJoystickLeft {
                axis_x: b1 as i8,
                axis_y: b2 as i8,
            }),
            TGT_SIMULATE_JOYSTICK_RIGHT => Ok(Self::SimulateJoystickRight {
                axis_x: b1 as i8,
                axis_y: b2 as i8,
            }),
            TGT_SIMULATE_LINEAR_LEFT => Ok(Self::SimulateLinearLeft { linear_value: b1 }),
            TGT_SIMULATE_LINEAR_RIGHT => Ok(Self::SimulateLinearRight { linear_value: b1 }),
            TGT_SIMULATE_MOTO => Ok(Self::SimulateMoto {
                motor_value_left: b1,
                motor_value_right: b2,
            }),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown MappingTarget type: {tag}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum ActivatorType {
    Simple = 0,
    TimingSingle = 1,
    TimingLong = 2,
    TimingDouble = 3,
    PulsePress = 4,
    PulseRelease = 5,
    Toggle = 6,
}

impl TryFrom<u8> for ActivatorType {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::Simple),
            1 => Ok(Self::TimingSingle),
            2 => Ok(Self::TimingLong),
            3 => Ok(Self::TimingDouble),
            4 => Ok(Self::PulsePress),
            5 => Ok(Self::PulseRelease),
            6 => Ok(Self::Toggle),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown ActivatorType value: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Activator {
    #[serde(rename = "type")]
    pub kind: ActivatorType,
    pub target: MappingTarget,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivatorMapping {
    pub source: ButtonId,
    pub activators: Vec<Activator>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum MacroTriggerMode {
    PressOnce = 0,
    PressLoopImmediate = 1,
    PressLoopWait = 2,
    PressHold = 3,
}

impl TryFrom<u8> for MacroTriggerMode {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::PressOnce),
            1 => Ok(Self::PressLoopImmediate),
            2 => Ok(Self::PressLoopWait),
            3 => Ok(Self::PressHold),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown MacroTriggerMode value: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum MacroActionType {
    Press = 0,
    Release = 1,
}

impl TryFrom<u8> for MacroActionType {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::Press),
            1 => Ok(Self::Release),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown MacroActionType value: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MacroAction {
    pub action_type: MacroActionType,
    pub target: MappingTarget,
    pub timestamp_ms: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MacroDefinition {
    pub macro_id: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub trigger_mode: MacroTriggerMode,
    pub loop_interval_ms: u16,
    pub actions: Vec<MacroAction>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TriggerZone {
    pub start: u8,
    pub stop: u8,
    pub target: MappingTarget,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TriggerZones {
    pub zones: Vec<TriggerZone>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suspend_native_output: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[repr(u8)]
pub enum StickAngleMode {
    #[default]
    #[serde(rename = "4way")]
    FourWay = 0,
    #[serde(rename = "8way")]
    EightWay = 1,
    #[serde(rename = "4way_overlap")]
    FourWayOverlap = 2,
}

impl From<u8> for StickAngleMode {
    fn from(v: u8) -> Self {
        match v {
            1 => Self::EightWay,
            2 => Self::FourWayOverlap,
            _ => Self::FourWay,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum StickDirection {
    Up = 0,
    Down = 1,
    Left = 2,
    Right = 3,
    UpLeft = 4,
    UpRight = 5,
    DownLeft = 6,
    DownRight = 7,
}

impl From<u8> for StickDirection {
    fn from(v: u8) -> Self {
        match v {
            1 => Self::Down,
            2 => Self::Left,
            3 => Self::Right,
            4 => Self::UpLeft,
            5 => Self::UpRight,
            6 => Self::DownLeft,
            7 => Self::DownRight,
            _ => Self::Up,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StickZone {
    pub start: u8,
    pub stop: u8,
    pub dir: StickDirection,
    pub target: MappingTarget,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct StickZones {
    #[serde(default)]
    pub angle_mode: StickAngleMode,
    pub zones: Vec<StickZone>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suspend_native_output: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct MappingLayer {
    pub layer_id: u8,
    #[serde(default)]
    pub activator_mappings: Vec<ActivatorMapping>,
    #[serde(default)]
    pub macro_definitions: Vec<MacroDefinition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_zones_left: Option<TriggerZones>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_zones_right: Option<TriggerZones>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stick_zones_left: Option<StickZones>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stick_zones_right: Option<StickZones>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurvePoint {
    pub x: u8,
    pub y: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Curve {
    pub start_x: u8,
    pub start_y: u8,
    pub end_x: u8,
    pub end_y: u8,
    #[serde(default)]
    pub mid_points: Vec<CurvePoint>,
}

impl Default for Curve {
    fn default() -> Self {
        Self {
            start_x: 0,
            start_y: 0,
            end_x: 255,
            end_y: 255,
            mid_points: Vec::new(),
        }
    }
}

impl Curve {
    fn encode_compact9(&self) -> Result<[u8; CURVE9_LEN]> {
        if self.mid_points.len() > MAX_CURVE_MID_POINTS {
            return Err(FlydigiError::Protocol(format!(
                "curve mid_points count {} exceeds max {}",
                self.mid_points.len(),
                MAX_CURVE_MID_POINTS
            )));
        }
        let mut out = [0u8; CURVE9_LEN];
        out[0] = self.start_x;
        out[1] = self.start_y;
        out[2] = self.end_x;
        out[3] = self.end_y;
        out[4] = self.mid_points.len() as u8;
        for (i, pt) in self.mid_points.iter().enumerate() {
            out[5 + i * 2] = pt.x;
            out[6 + i * 2] = pt.y;
        }
        Ok(out)
    }

    fn encode_curve11(&self) -> Result<[u8; CURVE11_LEN]> {
        let c9 = self.encode_compact9()?;
        let mut out = [0u8; CURVE11_LEN];
        out[..CURVE9_LEN].copy_from_slice(&c9);
        Ok(out)
    }

    fn decode_compact9(bytes: &[u8]) -> Result<Self> {
        if bytes.len() != CURVE9_LEN {
            return Err(FlydigiError::Protocol(format!(
                "compact9 curve length {} != {}",
                bytes.len(),
                CURVE9_LEN
            )));
        }
        let count = bytes[4] as usize;
        if count > MAX_CURVE_MID_POINTS {
            return Err(FlydigiError::Protocol(format!(
                "compact9 curve mid_point count {count} > {MAX_CURVE_MID_POINTS}"
            )));
        }
        let mut mid_points = Vec::with_capacity(count);
        for i in 0..count {
            mid_points.push(CurvePoint {
                x: bytes[5 + i * 2],
                y: bytes[6 + i * 2],
            });
        }
        Ok(Self {
            start_x: bytes[0],
            start_y: bytes[1],
            end_x: bytes[2],
            end_y: bytes[3],
            mid_points,
        })
    }

    fn decode_curve11(bytes: &[u8]) -> Result<Self> {
        if bytes.len() < 7 || (bytes.len() - 7) % 2 != 0 {
            return Err(FlydigiError::Protocol(format!(
                "invalid curve11 byte length: {}",
                bytes.len()
            )));
        }
        let slots = (bytes.len() - 7) / 2;
        let count = (bytes[4] as usize).min(slots);
        let mut mid_points = Vec::with_capacity(count);
        for i in 0..count {
            mid_points.push(CurvePoint {
                x: bytes[5 + i * 2],
                y: bytes[6 + i * 2],
            });
        }
        Ok(Self {
            start_x: bytes[0],
            start_y: bytes[1],
            end_x: bytes[2],
            end_y: bytes[3],
            mid_points,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct JoystickConfig {
    pub curve: Curve,
    pub invert_x: bool,
    pub invert_y: bool,
    pub is_round: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TriggerConfig {
    pub curve: Curve,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum GyroMode {
    #[default]
    Disable = 0,
    LeftJoystick = 1,
    RightJoystick = 2,
    Mouse = 3,
}

impl TryFrom<u8> for GyroMode {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::Disable),
            1 => Ok(Self::LeftJoystick),
            2 => Ok(Self::RightJoystick),
            3 => Ok(Self::Mouse),
            _ => Err(FlydigiError::Protocol(format!("unknown GyroMode: {v}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum ActivationMode {
    #[default]
    Hold = 0,
    Toggle = 1,
}

impl TryFrom<u8> for ActivationMode {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::Hold),
            1 => Ok(Self::Toggle),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown ActivationMode: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum GyroAxisSource {
    #[default]
    None = 0,
    ImuX = 1,
    ImuY = 2,
    ImuZ = 3,
}

impl TryFrom<u8> for GyroAxisSource {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::None),
            1 => Ok(Self::ImuX),
            2 => Ok(Self::ImuY),
            3 => Ok(Self::ImuZ),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown GyroAxisSource: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivationSlot {
    pub activation: ActivationMode,
    pub button: ButtonId,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GyroscopeConfig {
    pub curve: Curve,
    pub invert_x: bool,
    pub invert_y: bool,
    pub mode: GyroMode,
    pub axis_x: GyroAxisSource,
    pub axis_y: GyroAxisSource,
    pub mouse_window_radius: u8,
    pub activation_slots: Vec<ActivationSlot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct VibrationTriggerConfig {
    pub curve: Curve,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct VibrationMotorConfig {
    pub enabled: bool,
    pub curve: Curve,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum TiltAxis {
    AccX = 0,
    AccY = 1,
    AccZ = 2,
}

impl TryFrom<u8> for TiltAxis {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::AccX),
            1 => Ok(Self::AccY),
            2 => Ok(Self::AccZ),
            _ => Err(FlydigiError::Protocol(format!("unknown TiltAxis: {v}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum TiltOutput {
    LeftJoystick = 0,
    RightJoystick = 1,
}

impl TryFrom<u8> for TiltOutput {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::LeftJoystick),
            1 => Ok(Self::RightJoystick),
            _ => Err(FlydigiError::Protocol(format!("unknown TiltOutput: {v}"))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TiltStickConfig {
    pub axis_x: TiltAxis,
    pub axis_y: TiltAxis,
    pub output: TiltOutput,
    pub invert_x: bool,
    pub invert_y: bool,
    pub curve: Curve,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activation_slots: Option<Vec<ActivationSlot>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum StickMouseSource {
    LeftStick = 0,
    RightStick = 1,
}

impl TryFrom<u8> for StickMouseSource {
    type Error = FlydigiError;

    fn try_from(v: u8) -> Result<Self> {
        match v {
            0 => Ok(Self::LeftStick),
            1 => Ok(Self::RightStick),
            _ => Err(FlydigiError::Protocol(format!(
                "unknown StickMouseSource: {v}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StickMouseConfig {
    pub source: StickMouseSource,
    pub suspend_native_output: bool,
    pub curve: Curve,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MappingConfig {
    pub version: MappingVersion,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub runtime_policies: RuntimePolicies,
    pub layers: Vec<MappingLayer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joystick_left: Option<JoystickConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joystick_right: Option<JoystickConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_left: Option<TriggerConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_right: Option<TriggerConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gyroscope: Option<GyroscopeConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibration_trigger_left: Option<VibrationTriggerConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibration_trigger_right: Option<VibrationTriggerConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibration_motor_left: Option<VibrationMotorConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibration_motor_right: Option<VibrationMotorConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tilt_stick: Option<TiltStickConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stick_mouse: Option<StickMouseConfig>,
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    fn read_u8(&mut self) -> Result<u8> {
        if self.pos >= self.buf.len() {
            return Err(FlydigiError::Protocol("XMUL truncated reading u8".into()));
        }
        let v = self.buf[self.pos];
        self.pos += 1;
        Ok(v)
    }

    fn read_u16_le(&mut self) -> Result<u16> {
        let bytes = self.read_bytes(2)?;
        Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
    }

    fn read_u32_le(&mut self) -> Result<u32> {
        let bytes = self.read_bytes(4)?;
        Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }

    fn read_bytes(&mut self, n: usize) -> Result<&'a [u8]> {
        if self.pos + n > self.buf.len() {
            return Err(FlydigiError::Protocol(format!(
                "XMUL truncated reading {n} bytes at offset {}",
                self.pos
            )));
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    fn skip(&mut self, n: usize) -> Result<()> {
        let _ = self.read_bytes(n)?;
        Ok(())
    }

    fn read_target(&mut self) -> Result<MappingTarget> {
        let b = self.read_bytes(TARGET_BYTES)?;
        MappingTarget::decode([b[0], b[1], b[2], b[3]])
    }
}

fn push_tlv(out: &mut Vec<u8>, tag: u8, body: &[u8]) -> Result<()> {
    let len = u8::try_from(body.len()).map_err(|_| {
        FlydigiError::Protocol(format!(
            "XMUL TLV 0x{tag:02X} payload length {} exceeds 255",
            body.len()
        ))
    })?;
    out.push(tag);
    out.push(len);
    out.extend_from_slice(body);
    Ok(())
}

fn group_activators(mappings: &[ActivatorMapping]) -> Result<Vec<(ButtonId, Vec<&Activator>)>> {
    let mut order: Vec<ButtonId> = Vec::new();
    let mut grouped: HashMap<ButtonId, Vec<&Activator>> = HashMap::new();
    for m in mappings {
        if !m.source.is_valid_activator_source() {
            return Err(FlydigiError::Protocol(format!(
                "activator source {:?} ({}) out of range 0..=21",
                m.source,
                m.source.as_u8()
            )));
        }
        let entry = grouped.entry(m.source).or_insert_with(|| {
            order.push(m.source);
            Vec::new()
        });
        for act in &m.activators {
            entry.push(act);
        }
    }
    let mut out = Vec::with_capacity(order.len());
    for src in order {
        let acts = grouped.remove(&src).unwrap_or_default();
        if acts.len() > MAX_ACTIVATORS_PER_BUTTON {
            return Err(FlydigiError::Protocol(format!(
                "button {:?} has {} activators (max {MAX_ACTIVATORS_PER_BUTTON})",
                src,
                acts.len()
            )));
        }
        out.push((src, acts));
    }
    Ok(out)
}

fn encode_trigger_zones(out: &mut Vec<u8>, zones: Option<&TriggerZones>) -> Result<()> {
    let Some(tz) = zones else {
        out.push(0);
        return Ok(());
    };
    if tz.zones.is_empty() {
        out.push(0);
        return Ok(());
    }
    if tz.zones.len() > MAX_TRIGGER_ZONES {
        return Err(FlydigiError::Protocol(format!(
            "trigger_zones length {} exceeds max {MAX_TRIGGER_ZONES}",
            tz.zones.len()
        )));
    }
    out.push(1);
    out.push(tz.zones.len() as u8);
    for z in &tz.zones {
        out.push(z.start);
        out.push(z.stop);
        out.extend_from_slice(&z.target.encode()?);
    }
    Ok(())
}

fn encode_stick_zones(out: &mut Vec<u8>, zones: Option<&StickZones>) -> Result<()> {
    let Some(sz) = zones else {
        out.push(0);
        return Ok(());
    };
    if sz.zones.is_empty() {
        out.push(0);
        return Ok(());
    }
    if sz.zones.len() > MAX_STICK_ZONES {
        return Err(FlydigiError::Protocol(format!(
            "stick_zones length {} exceeds max {MAX_STICK_ZONES}",
            sz.zones.len()
        )));
    }
    out.push(1);
    out.push(sz.angle_mode as u8);
    out.push(sz.zones.len() as u8);
    for slot in 0..MAX_STICK_ZONES {
        if let Some(z) = sz.zones.get(slot) {
            out.push(z.start);
            out.push(z.stop);
            out.push(z.dir as u8);
            out.extend_from_slice(&z.target.encode()?);
        } else {
            out.extend_from_slice(&[0u8; 3 + TARGET_BYTES]);
        }
    }
    Ok(())
}

fn encode_metadata_tlv(cfg: &MappingConfig) -> Result<Option<Vec<u8>>> {
    if cfg.version == MappingVersion::V1_8 {
        return Ok(None);
    }
    let mut body = Vec::new();
    let name_bytes = cfg.name.as_deref().unwrap_or("").as_bytes();
    let name_len = name_bytes.len().min(255);
    body.push(name_len as u8);
    body.extend_from_slice(&name_bytes[..name_len]);

    let mut macro_names: Vec<(u8, u8, &[u8])> = Vec::new();
    for layer in &cfg.layers {
        for m in &layer.macro_definitions {
            if let Some(name) = &m.name
                && !name.is_empty()
            {
                let b = name.as_bytes();
                macro_names.push((layer.layer_id, m.macro_id, &b[..b.len().min(255)]));
            }
        }
    }
    let mcount = macro_names.len().min(255);
    body.push(mcount as u8);
    for &(lid, mid, bytes) in &macro_names[..mcount] {
        body.push(lid);
        body.push(mid);
        body.push(bytes.len() as u8);
        body.extend_from_slice(bytes);
    }
    if body.len() > 255 {
        return Err(FlydigiError::Protocol(format!(
            "XMUL metadata TLV exceeds 255 bytes ({}B)",
            body.len()
        )));
    }
    Ok(Some(body))
}

fn validate_v110(cfg: &MappingConfig) -> Result<()> {
    if cfg.layers.is_empty() || cfg.layers.len() > 4 {
        return Err(FlydigiError::Protocol(format!(
            "XMUL v1.10 layer count {} out of range 1..=4",
            cfg.layers.len()
        )));
    }
    for (idx, layer) in cfg.layers.iter().enumerate() {
        if layer.layer_id as usize != idx {
            return Err(FlydigiError::Protocol(format!(
                "XMUL v1.10 layer_ids must be consecutive from 0 (got {} at index {idx})",
                layer.layer_id
            )));
        }
        if layer.macro_definitions.len() > MAX_MACROS_PER_LAYER {
            return Err(FlydigiError::Protocol(format!(
                "layer {} has {} macros (max {MAX_MACROS_PER_LAYER})",
                layer.layer_id,
                layer.macro_definitions.len()
            )));
        }
        let mut seen_macros = HashSet::new();
        for m in &layer.macro_definitions {
            if !seen_macros.insert(m.macro_id) {
                return Err(FlydigiError::Protocol(format!(
                    "duplicate macro_id {} in layer {}",
                    m.macro_id, layer.layer_id
                )));
            }
            if m.actions.len() > MAX_ACTIONS_PER_MACRO {
                return Err(FlydigiError::Protocol(format!(
                    "macro {} has {} actions (max {MAX_ACTIONS_PER_MACRO})",
                    m.macro_id,
                    m.actions.len()
                )));
            }
            for win in m.actions.windows(2) {
                if win[1].timestamp_ms < win[0].timestamp_ms {
                    return Err(FlydigiError::Protocol(format!(
                        "macro {} timestamps must be non-decreasing",
                        m.macro_id
                    )));
                }
            }
        }
    }
    Ok(())
}

/// Serialize a `MappingConfig` into an unwrapped `XMUL` binary buffer.
pub fn encode_mapping_bin(cfg: &MappingConfig) -> Result<Vec<u8>> {
    if cfg.layers.is_empty() || cfg.layers.len() > 4 {
        return Err(FlydigiError::Protocol(format!(
            "layer count {} out of range 1..=4",
            cfg.layers.len()
        )));
    }
    if cfg.version == MappingVersion::V1_10 {
        validate_v110(cfg)?;
    }

    let mut out = Vec::with_capacity(256);
    // Header (12 bytes): "XMUL", version u32_le, slot_count=1, 3 reserved bytes
    out.extend_from_slice(XMUL_MAGIC);
    out.extend_from_slice(&cfg.version.bin_version().to_le_bytes());
    out.push(1);
    out.extend_from_slice(&[0, 0, 0]);

    // Runtime policies (8 bytes)
    out.extend_from_slice(&cfg.runtime_policies.long_ms.to_le_bytes());
    out.extend_from_slice(&cfg.runtime_policies.double_ms.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());

    // Slot header (8 bytes): slot_id=0, 3 reserved, layer_count, 3 reserved
    out.push(0);
    out.extend_from_slice(&[0, 0, 0]);
    out.push(cfg.layers.len() as u8);
    out.extend_from_slice(&[0, 0, 0]);

    // Layers
    for layer in &cfg.layers {
        let grouped = group_activators(&layer.activator_mappings)?;
        let act_count = u16::try_from(grouped.len())
            .map_err(|_| FlydigiError::Protocol("activator_map_count overflow".into()))?;
        let macro_count = u16::try_from(layer.macro_definitions.len())
            .map_err(|_| FlydigiError::Protocol("macro_count overflow".into()))?;

        // Layer header (8 bytes)
        out.push(layer.layer_id);
        out.push(0);
        out.extend_from_slice(&act_count.to_le_bytes());
        out.extend_from_slice(&macro_count.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());

        // Activator mappings
        for (src, acts) in grouped {
            out.push(src.as_u8());
            out.push(acts.len() as u8);
            out.extend_from_slice(&0u16.to_le_bytes());
            for act in acts {
                out.push(act.kind as u8);
                out.extend_from_slice(&act.target.encode()?);
            }
        }

        // Macro definitions
        for m in &layer.macro_definitions {
            let action_len = u8::try_from(m.actions.len())
                .map_err(|_| FlydigiError::Protocol("macro actions length overflow".into()))?;
            out.push(m.macro_id);
            out.push(m.trigger_mode as u8);
            out.extend_from_slice(&m.loop_interval_ms.to_le_bytes());
            out.push(action_len);
            out.push(0);
            for a in &m.actions {
                out.push(a.action_type as u8);
                out.extend_from_slice(&a.target.encode()?);
                out.extend_from_slice(&a.timestamp_ms.to_le_bytes());
            }
        }

        // Zones
        encode_trigger_zones(&mut out, layer.trigger_zones_left.as_ref())?;
        encode_trigger_zones(&mut out, layer.trigger_zones_right.as_ref())?;
        encode_stick_zones(&mut out, layer.stick_zones_left.as_ref())?;
        encode_stick_zones(&mut out, layer.stick_zones_right.as_ref())?;
    }

    // Curve / module TLVs
    let mut wrote_any_tlv = false;

    if let Some(js) = &cfg.joystick_left {
        let mut body = [0u8; 12];
        body[..CURVE11_LEN].copy_from_slice(&js.curve.encode_curve11()?);
        body[11] = u8::from(js.invert_x)
            | (u8::from(js.invert_y) << 1)
            | (u8::from(js.is_round) << 2);
        push_tlv(&mut out, TLV_JOYSTICK_LEFT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(js) = &cfg.joystick_right {
        let mut body = [0u8; 12];
        body[..CURVE11_LEN].copy_from_slice(&js.curve.encode_curve11()?);
        body[11] = u8::from(js.invert_x)
            | (u8::from(js.invert_y) << 1)
            | (u8::from(js.is_round) << 2);
        push_tlv(&mut out, TLV_JOYSTICK_RIGHT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(tr) = &cfg.trigger_left {
        let body = tr.curve.encode_curve11()?;
        push_tlv(&mut out, TLV_TRIGGER_LEFT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(tr) = &cfg.trigger_right {
        let body = tr.curve.encode_curve11()?;
        push_tlv(&mut out, TLV_TRIGGER_RIGHT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(gyro) = &cfg.gyroscope {
        if gyro.activation_slots.is_empty() || gyro.activation_slots.len() > 4 {
            return Err(FlydigiError::Protocol(format!(
                "gyroscope.activation_slots length {} must be 1..=4",
                gyro.activation_slots.len()
            )));
        }
        let mut body = [0u8; 24];
        body[..CURVE11_LEN].copy_from_slice(&gyro.curve.encode_curve11()?);
        body[11] = u8::from(gyro.invert_x) | (u8::from(gyro.invert_y) << 1);
        body[12] = gyro.mode as u8;
        for i in 0..4 {
            let off = 13 + i * 2;
            if let Some(slot) = gyro.activation_slots.get(i) {
                body[off] = slot.activation as u8;
                body[off + 1] = slot.button.as_u8();
            } else {
                body[off] = ActivationMode::Hold as u8;
                body[off + 1] = ButtonId::None.as_u8();
            }
        }
        body[21] = gyro.axis_x as u8;
        body[22] = gyro.axis_y as u8;
        body[23] = gyro.mouse_window_radius;
        push_tlv(&mut out, TLV_GYROSCOPE, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(vt) = &cfg.vibration_trigger_left {
        let mut body = [0u8; 12];
        body[1..].copy_from_slice(&vt.curve.encode_curve11()?);
        push_tlv(&mut out, TLV_VIBRATION_TRIGGER_LEFT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(vt) = &cfg.vibration_trigger_right {
        let mut body = [0u8; 12];
        body[1..].copy_from_slice(&vt.curve.encode_curve11()?);
        push_tlv(&mut out, TLV_VIBRATION_TRIGGER_RIGHT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(vm) = &cfg.vibration_motor_left {
        let mut body = [0u8; 12];
        body[0] = u8::from(vm.enabled);
        body[1..].copy_from_slice(&vm.curve.encode_curve11()?);
        push_tlv(&mut out, TLV_VIBRATION_MOTOR_LEFT, &body)?;
        wrote_any_tlv = true;
    }
    if let Some(vm) = &cfg.vibration_motor_right {
        let mut body = [0u8; 12];
        body[0] = u8::from(vm.enabled);
        body[1..].copy_from_slice(&vm.curve.encode_curve11()?);
        push_tlv(&mut out, TLV_VIBRATION_MOTOR_RIGHT, &body)?;
        wrote_any_tlv = true;
    }

    if let Some(meta) = encode_metadata_tlv(cfg)? {
        push_tlv(&mut out, TLV_METADATA, &meta)?;
        wrote_any_tlv = true;
    }

    if cfg.version == MappingVersion::V1_10 {
        if let Some(tilt) = &cfg.tilt_stick {
            let mut body = [0u8; 18];
            body[0] = tilt.axis_x as u8;
            body[1] = tilt.axis_y as u8;
            body[2] = tilt.output as u8;
            body[3] = u8::from(tilt.invert_x) | (u8::from(tilt.invert_y) << 1);
            body[4..13].copy_from_slice(&tilt.curve.encode_compact9()?);
            match &tilt.activation_slots {
                None => {
                    body[13] = 255;
                    body[14] = 0;
                    body[15] = 255;
                    body[16] = 0;
                    body[17] = 255;
                }
                Some(slots) => {
                    if slots.len() > 2 {
                        return Err(FlydigiError::Protocol(format!(
                            "tilt_stick.activation_slots length {} > 2",
                            slots.len()
                        )));
                    }
                    body[13] = slots.len() as u8;
                    for i in 0..2 {
                        let off = 14 + i * 2;
                        if let Some(s) = slots.get(i) {
                            body[off] = s.activation as u8;
                            body[off + 1] = s.button.as_u8();
                        } else {
                            body[off] = 0;
                            body[off + 1] = 255;
                        }
                    }
                }
            }
            push_tlv(&mut out, TLV_TILT_STICK, &body)?;
            wrote_any_tlv = true;
        }

        if let Some(sm) = &cfg.stick_mouse {
            let mut body = [0u8; 11];
            body[0] = sm.source as u8;
            body[1] = u8::from(sm.suspend_native_output);
            body[2..11].copy_from_slice(&sm.curve.encode_compact9()?);
            push_tlv(&mut out, TLV_STICK_MOUSE, &body)?;
            wrote_any_tlv = true;
        }

        for layer in &cfg.layers {
            let mut present = 0u8;
            let mut suspend = 0u8;
            let flags = [
                layer
                    .trigger_zones_left
                    .as_ref()
                    .and_then(|z| z.suspend_native_output),
                layer
                    .trigger_zones_right
                    .as_ref()
                    .and_then(|z| z.suspend_native_output),
                layer
                    .stick_zones_left
                    .as_ref()
                    .and_then(|z| z.suspend_native_output),
                layer
                    .stick_zones_right
                    .as_ref()
                    .and_then(|z| z.suspend_native_output),
            ];
            for (bit, opt) in flags.into_iter().enumerate() {
                if let Some(v) = opt {
                    present |= 1 << bit;
                    if v {
                        suspend |= 1 << bit;
                    }
                }
            }
            if present != 0 {
                push_tlv(&mut out, TLV_ZONE_SUSPEND, &[layer.layer_id, present, suspend])?;
                wrote_any_tlv = true;
            }
        }
    }

    if wrote_any_tlv || cfg.version != MappingVersion::V1_8 {
        out.push(TLV_END);
        out.push(0);
    }

    Ok(out)
}

fn decode_trigger_zones(r: &mut Reader<'_>) -> Result<Option<TriggerZones>> {
    if r.read_u8()? == 0 {
        return Ok(None);
    }
    let count = r.read_u8()? as usize;
    if count == 0 {
        return Ok(None);
    }
    let mut zones = Vec::with_capacity(count);
    for _ in 0..count {
        let start = r.read_u8()?;
        let stop = r.read_u8()?;
        let target = r.read_target()?;
        zones.push(TriggerZone {
            start,
            stop,
            target,
        });
    }
    Ok(Some(TriggerZones {
        zones,
        suspend_native_output: None,
    }))
}

fn decode_stick_zones(r: &mut Reader<'_>) -> Result<Option<StickZones>> {
    if r.read_u8()? == 0 {
        return Ok(None);
    }
    let angle_mode = StickAngleMode::from(r.read_u8()?);
    let count = r.read_u8()? as usize;
    let mut zones = Vec::with_capacity(count.min(MAX_STICK_ZONES));
    for slot in 0..MAX_STICK_ZONES {
        if slot < count {
            let start = r.read_u8()?;
            let stop = r.read_u8()?;
            let dir = StickDirection::from(r.read_u8()?);
            let target = r.read_target()?;
            zones.push(StickZone {
                start,
                stop,
                dir,
                target,
            });
        } else {
            r.skip(3 + TARGET_BYTES)?;
        }
    }
    if zones.is_empty() {
        Ok(None)
    } else {
        Ok(Some(StickZones {
            angle_mode,
            zones,
            suspend_native_output: None,
        }))
    }
}

fn decode_gyroscope_tlv(payload: &[u8]) -> Result<GyroscopeConfig> {
    if payload.len() != 24 {
        return Err(FlydigiError::Protocol(format!(
            "gyroscope TLV length {} != 24",
            payload.len()
        )));
    }
    // Primary layout: curve11[0..11], invert[11], mode[12], slots[13..21], axis_x[21], axis_y[22], radius[23]
    let try_primary = || -> Result<GyroscopeConfig> {
        let curve = Curve::decode_curve11(&payload[0..11])?;
        let inv = payload[11];
        let mode = GyroMode::try_from(payload[12])?;
        let mut slots = Vec::with_capacity(4);
        for i in 0..4 {
            let off = 13 + i * 2;
            let activation = ActivationMode::try_from(payload[off]).unwrap_or(ActivationMode::Hold);
            let button = ButtonId::from_u8(payload[off + 1])?;
            slots.push(ActivationSlot { activation, button });
        }
        let axis_x = GyroAxisSource::try_from(payload[21])?;
        let axis_y = GyroAxisSource::try_from(payload[22])?;
        let mouse_window_radius = payload[23];
        Ok(GyroscopeConfig {
            curve,
            invert_x: (inv & 1) != 0,
            invert_y: (inv & 2) != 0,
            mode,
            axis_x,
            axis_y,
            mouse_window_radius,
            activation_slots: slots,
        })
    };

    // Fallback legacy layout: invert[0], mode[1], slots[2..10], axis_x[10], axis_y[11], radius[12], curve11[13..24]
    let try_legacy = || -> Result<GyroscopeConfig> {
        let inv = payload[0];
        let mode = GyroMode::try_from(payload[1])?;
        let mut slots = Vec::with_capacity(4);
        for i in 0..4 {
            let off = 2 + i * 2;
            let activation = ActivationMode::try_from(payload[off]).unwrap_or(ActivationMode::Hold);
            let button = ButtonId::from_u8(payload[off + 1])?;
            slots.push(ActivationSlot { activation, button });
        }
        let axis_x = GyroAxisSource::try_from(payload[10])?;
        let axis_y = GyroAxisSource::try_from(payload[11])?;
        let mouse_window_radius = payload[12];
        let curve = Curve::decode_curve11(&payload[13..24])?;
        Ok(GyroscopeConfig {
            curve,
            invert_x: (inv & 1) != 0,
            invert_y: (inv & 2) != 0,
            mode,
            axis_x,
            axis_y,
            mouse_window_radius,
            activation_slots: slots,
        })
    };

    try_primary().or_else(|e| try_legacy().map_err(|_| e))
}

fn apply_metadata_tlv(payload: &[u8], cfg: &mut MappingConfig) {
    let mut off = 0usize;
    if off >= payload.len() {
        return;
    }
    let name_len = payload[off] as usize;
    off += 1;
    let name_end = (off + name_len).min(payload.len());
    let name = String::from_utf8_lossy(&payload[off..name_end]).into_owned();
    if !name.is_empty() {
        cfg.name = Some(name);
    }
    off = name_end;
    if off >= payload.len() {
        return;
    }
    let macro_count = payload[off] as usize;
    off += 1;
    let mut macro_map: HashMap<(u8, u8), String> = HashMap::new();
    for _ in 0..macro_count {
        if off + 3 > payload.len() {
            break;
        }
        let lid = payload[off];
        let mid = payload[off + 1];
        let mlen = payload[off + 2] as usize;
        off += 3;
        if off + mlen > payload.len() {
            break;
        }
        let mname = String::from_utf8_lossy(&payload[off..off + mlen]).into_owned();
        off += mlen;
        macro_map.insert((lid, mid), mname);
    }
    for layer in &mut cfg.layers {
        for m in &mut layer.macro_definitions {
            if let Some(mname) = macro_map.get(&(layer.layer_id, m.macro_id))
                && !mname.is_empty()
            {
                m.name = Some(mname.clone());
            }
        }
    }
}

/// Deserialize an unwrapped `XMUL` v1.8/v1.9/v1.10 binary buffer into `MappingConfig`.
pub fn decode_mapping_bin(raw: &[u8]) -> Result<MappingConfig> {
    let mut r = Reader::new(raw);
    let magic = r.read_bytes(4)?;
    if magic != XMUL_MAGIC {
        return Err(FlydigiError::Protocol(format!(
            "XMUL magic mismatch: {:02x?}",
            magic
        )));
    }
    let version = MappingVersion::from_bin(r.read_u32_le()?)?;
    let slot_count = r.read_u8()?;
    if slot_count != 1 {
        return Err(FlydigiError::Protocol(format!(
            "XMUL slot_count must be 1 (got {slot_count})"
        )));
    }
    r.skip(3)?;

    let long_ms = r.read_u16_le()?;
    let double_ms = r.read_u16_le()?;
    r.skip(4)?;
    let runtime_policies = RuntimePolicies {
        long_ms,
        double_ms,
        turbo_default_interval_ms: 100,
    };

    // Slot header
    r.skip(4)?;
    let layer_count = r.read_u8()? as usize;
    r.skip(3)?;
    if !(1..=4).contains(&layer_count) {
        return Err(FlydigiError::Protocol(format!(
            "XMUL layer_count {layer_count} out of range 1..=4"
        )));
    }

    let mut layers = Vec::with_capacity(layer_count);
    for _ in 0..layer_count {
        let layer_id = r.read_u8()?;
        r.skip(1)?;
        let act_map_count = r.read_u16_le()? as usize;
        let macro_count = r.read_u16_le()? as usize;
        r.skip(2)?;
        if layer_id > 3 {
            return Err(FlydigiError::Protocol(format!(
                "XMUL layer_id {layer_id} out of range 0..=3"
            )));
        }

        let mut activator_mappings = Vec::with_capacity(act_map_count);
        for _ in 0..act_map_count {
            let src = ButtonId::from_u8(r.read_u8()?)?;
            let act_count = r.read_u8()? as usize;
            r.skip(2)?;
            if act_count > MAX_ACTIVATORS_PER_BUTTON {
                return Err(FlydigiError::Protocol(format!(
                    "activator count {act_count} exceeds max {MAX_ACTIVATORS_PER_BUTTON}"
                )));
            }
            let mut activators = Vec::with_capacity(act_count);
            for _ in 0..act_count {
                let kind = ActivatorType::try_from(r.read_u8()?)?;
                let target = r.read_target()?;
                activators.push(Activator { kind, target });
            }
            let is_identity = activators.len() == 1
                && activators[0].kind == ActivatorType::Simple
                && matches!(
                    activators[0].target,
                    MappingTarget::BtnGamepad { id } if id == src
                );
            if !is_identity {
                activator_mappings.push(ActivatorMapping {
                    source: src,
                    activators,
                });
            }
        }

        let mut macro_definitions = Vec::with_capacity(macro_count);
        for _ in 0..macro_count {
            let macro_id = r.read_u8()?;
            let trigger_mode = MacroTriggerMode::try_from(r.read_u8()?)?;
            let loop_interval_ms = r.read_u16_le()?;
            let action_count = r.read_u8()? as usize;
            r.skip(1)?;
            let mut actions = Vec::with_capacity(action_count);
            for _ in 0..action_count {
                let action_type = MacroActionType::try_from(r.read_u8()?)?;
                let target = r.read_target()?;
                let timestamp_ms = r.read_u16_le()?;
                actions.push(MacroAction {
                    action_type,
                    target,
                    timestamp_ms,
                });
            }
            macro_definitions.push(MacroDefinition {
                macro_id,
                name: None,
                trigger_mode,
                loop_interval_ms,
                actions,
            });
        }

        let trigger_zones_left = decode_trigger_zones(&mut r)?;
        let trigger_zones_right = decode_trigger_zones(&mut r)?;
        let stick_zones_left = decode_stick_zones(&mut r)?;
        let stick_zones_right = decode_stick_zones(&mut r)?;

        layers.push(MappingLayer {
            layer_id,
            activator_mappings,
            macro_definitions,
            trigger_zones_left,
            trigger_zones_right,
            stick_zones_left,
            stick_zones_right,
        });
    }

    let mut cfg = MappingConfig {
        version,
        name: None,
        runtime_policies,
        layers,
        joystick_left: None,
        joystick_right: None,
        trigger_left: None,
        trigger_right: None,
        gyroscope: None,
        vibration_trigger_left: None,
        vibration_trigger_right: None,
        vibration_motor_left: None,
        vibration_motor_right: None,
        tilt_stick: None,
        stick_mouse: None,
    };

    let strict_tail = version == MappingVersion::V1_10;
    if r.remaining() == 0 {
        if strict_tail {
            return Err(FlydigiError::Protocol(
                "XMUL v1.10 missing TLV END (0xFF 0x00)".into(),
            ));
        }
        return Ok(cfg);
    }

    let mut seen_dups: HashSet<(u8, u8)> = HashSet::new();
    let mut saw_any_tlv = false;
    let mut saw_end = false;

    while r.remaining() > 0 {
        if r.remaining() < 2 {
            if strict_tail {
                return Err(FlydigiError::Protocol("XMUL truncated TLV header".into()));
            }
            break;
        }
        let tag = r.read_u8()?;
        let len = r.read_u8()? as usize;
        if tag == TLV_END {
            if len != 0 {
                if strict_tail {
                    return Err(FlydigiError::Protocol(format!(
                        "XMUL END TLV length must be 0 (got {len})"
                    )));
                }
                if r.remaining() < len {
                    break;
                }
                r.skip(len)?;
                continue;
            }
            saw_end = true;
            break;
        }
        saw_any_tlv = true;
        if r.remaining() < len {
            if strict_tail {
                return Err(FlydigiError::Protocol(format!(
                    "XMUL TLV 0x{tag:02X} truncated (need {len}B, remaining {}B)",
                    r.remaining()
                )));
            }
            break;
        }
        let payload = r.read_bytes(len)?;

        match tag {
            TLV_JOYSTICK_LEFT if len == 12 => {
                let flags = payload[11];
                cfg.joystick_left = Some(JoystickConfig {
                    curve: Curve::decode_curve11(&payload[..11])?,
                    invert_x: (flags & 1) != 0,
                    invert_y: (flags & 2) != 0,
                    is_round: (flags & 4) != 0,
                });
            }
            TLV_JOYSTICK_RIGHT if len == 12 => {
                let flags = payload[11];
                cfg.joystick_right = Some(JoystickConfig {
                    curve: Curve::decode_curve11(&payload[..11])?,
                    invert_x: (flags & 1) != 0,
                    invert_y: (flags & 2) != 0,
                    is_round: (flags & 4) != 0,
                });
            }
            TLV_TRIGGER_LEFT if len == 11 => {
                cfg.trigger_left = Some(TriggerConfig {
                    curve: Curve::decode_curve11(payload)?,
                });
            }
            TLV_TRIGGER_RIGHT if len == 11 => {
                cfg.trigger_right = Some(TriggerConfig {
                    curve: Curve::decode_curve11(payload)?,
                });
            }
            TLV_GYROSCOPE if len == 24 => {
                cfg.gyroscope = Some(decode_gyroscope_tlv(payload)?);
            }
            TLV_VIBRATION_TRIGGER_LEFT if len == 12 => {
                cfg.vibration_trigger_left = Some(VibrationTriggerConfig {
                    curve: Curve::decode_curve11(&payload[1..])?,
                });
            }
            TLV_VIBRATION_TRIGGER_RIGHT if len == 12 => {
                cfg.vibration_trigger_right = Some(VibrationTriggerConfig {
                    curve: Curve::decode_curve11(&payload[1..])?,
                });
            }
            TLV_VIBRATION_MOTOR_LEFT if len == 12 => {
                cfg.vibration_motor_left = Some(VibrationMotorConfig {
                    enabled: (payload[0] & 1) != 0,
                    curve: Curve::decode_curve11(&payload[1..])?,
                });
            }
            TLV_VIBRATION_MOTOR_RIGHT if len == 12 => {
                cfg.vibration_motor_right = Some(VibrationMotorConfig {
                    enabled: (payload[0] & 1) != 0,
                    curve: Curve::decode_curve11(&payload[1..])?,
                });
            }
            TLV_METADATA => {
                if !seen_dups.insert((TLV_METADATA, 0)) {
                    if strict_tail {
                        return Err(FlydigiError::Protocol("duplicate metadata TLV".into()));
                    }
                    continue;
                }
                apply_metadata_tlv(payload, &mut cfg);
            }
            TLV_TILT_STICK if version == MappingVersion::V1_10 => {
                if !seen_dups.insert((TLV_TILT_STICK, 0)) {
                    return Err(FlydigiError::Protocol("duplicate tilt_stick TLV".into()));
                }
                if len != 18 || payload[3] > 3 {
                    return Err(FlydigiError::Protocol(format!(
                        "invalid tilt_stick TLV (len={len})"
                    )));
                }
                let axis_x = TiltAxis::try_from(payload[0])?;
                let axis_y = TiltAxis::try_from(payload[1])?;
                let output = TiltOutput::try_from(payload[2])?;
                let inv = payload[3];
                let curve = Curve::decode_compact9(&payload[4..13])?;
                let slot_count = payload[13];
                let activation_slots = if slot_count == 255 {
                    None
                } else {
                    if slot_count > 2 {
                        return Err(FlydigiError::Protocol(format!(
                            "invalid tilt_stick activation count {slot_count}"
                        )));
                    }
                    let mut slots = Vec::with_capacity(slot_count as usize);
                    for i in 0..(slot_count as usize) {
                        let mode = ActivationMode::try_from(payload[14 + i * 2])?;
                        let btn_raw = payload[15 + i * 2];
                        if btn_raw == 255 {
                            return Err(FlydigiError::Protocol(
                                "invalid tilt_stick activation button 255".into(),
                            ));
                        }
                        slots.push(ActivationSlot {
                            activation: mode,
                            button: ButtonId::from_u8(btn_raw)?,
                        });
                    }
                    Some(slots)
                };
                cfg.tilt_stick = Some(TiltStickConfig {
                    axis_x,
                    axis_y,
                    output,
                    invert_x: (inv & 1) != 0,
                    invert_y: (inv & 2) != 0,
                    curve,
                    activation_slots,
                });
            }
            TLV_STICK_MOUSE if version == MappingVersion::V1_10 => {
                if !seen_dups.insert((TLV_STICK_MOUSE, 0)) {
                    return Err(FlydigiError::Protocol("duplicate stick_mouse TLV".into()));
                }
                if len != 11 || payload[1] > 1 {
                    return Err(FlydigiError::Protocol(format!(
                        "invalid stick_mouse TLV (len={len})"
                    )));
                }
                cfg.stick_mouse = Some(StickMouseConfig {
                    source: StickMouseSource::try_from(payload[0])?,
                    suspend_native_output: payload[1] == 1,
                    curve: Curve::decode_compact9(&payload[2..11])?,
                });
            }
            TLV_ZONE_SUSPEND if version == MappingVersion::V1_10 => {
                if len != 3 || (payload[1] & 0xF0) != 0 || (payload[2] & !payload[1]) != 0 {
                    return Err(FlydigiError::Protocol(format!(
                        "invalid zone_suspend TLV: {:02x?}",
                        payload
                    )));
                }
                let lid = payload[0];
                if !seen_dups.insert((TLV_ZONE_SUSPEND, lid)) {
                    return Err(FlydigiError::Protocol(format!(
                        "duplicate zone_suspend TLV for layer {lid}"
                    )));
                }
                let present = payload[1];
                let suspend = payload[2];
                let layer = cfg
                    .layers
                    .iter_mut()
                    .find(|l| l.layer_id == lid)
                    .ok_or_else(|| {
                        FlydigiError::Protocol(format!("zone_suspend references missing layer {lid}"))
                    })?;
                if (present & 1) != 0 {
                    layer
                        .trigger_zones_left
                        .get_or_insert_with(TriggerZones::default)
                        .suspend_native_output = Some((suspend & 1) != 0);
                }
                if (present & 2) != 0 {
                    layer
                        .trigger_zones_right
                        .get_or_insert_with(TriggerZones::default)
                        .suspend_native_output = Some((suspend & 2) != 0);
                }
                if (present & 4) != 0 {
                    layer
                        .stick_zones_left
                        .get_or_insert_with(StickZones::default)
                        .suspend_native_output = Some((suspend & 4) != 0);
                }
                if (present & 8) != 0 {
                    layer
                        .stick_zones_right
                        .get_or_insert_with(StickZones::default)
                        .suspend_native_output = Some((suspend & 8) != 0);
                }
            }
            _ => {}
        }
    }

    if !saw_end && (strict_tail || saw_any_tlv) {
        return Err(FlydigiError::Protocol(
            "XMUL TLV stream missing END (0xFF 0x00)".into(),
        ));
    }
    if version == MappingVersion::V1_10 {
        validate_v110(&cfg)?;
    }

    Ok(cfg)
}

/// Encode `MappingConfig` wrapped in the 4-byte GPA6 RAM envelope ready for `0xA4` (`ramId = 5`).
pub fn encode_mapping_ram(cfg: &MappingConfig) -> Result<Vec<u8>> {
    let bin = encode_mapping_bin(cfg)?;
    wrap_ram_envelope(&bin)
}

/// Decode `ramId = 5` mapping RAM block (supports 4-byte wrapped `XMUL` or bare `XMUL`).
pub fn decode_mapping_ram(raw: &[u8]) -> Result<MappingConfig> {
    if raw.len() >= 8 && &raw[4..8] == XMUL_MAGIC {
        let inner = unwrap_ram_envelope(raw)?;
        return decode_mapping_bin(inner);
    }
    if raw.len() >= 4 && &raw[0..4] == XMUL_MAGIC {
        return decode_mapping_bin(raw);
    }
    Err(FlydigiError::Protocol(format!(
        "unrecognized mapping RAM header: {:02x?}",
        &raw[..raw.len().min(8)]
    )))
}
