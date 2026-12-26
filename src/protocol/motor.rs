use crate::error::{FlydigiError, Result};
use crate::protocol::build_gpa6_body;
use serde::{Deserialize, Serialize};

pub const TRIGGER_MODE_OFF: u8 = 0;
pub const TRIGGER_MODE_SCENE: u8 = 1;
pub const TRIGGER_MODE_BIND_GRIP: u8 = 2;

/// Parameters for `mode = 2` (BindGrip) trigger haptics.
pub const BIND_GRIP_PARAMS: [u8; 3] = [0, 64, 6];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum MotorArea {
    Persist = 0,
    Runtime = 1,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum MotorTarget {
    Lt = 0,
    Rt = 1,
    BothTrigger = 2,
    Lg = 16,
    Rg = 17,
    BothGrip = 18,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TriggerMotorState {
    pub mode: u8,
    pub params: [u8; 10],
}

impl TriggerMotorState {
    pub fn is_bind_grip(&self) -> bool {
        self.mode == TRIGGER_MODE_BIND_GRIP && self.params[..3] == BIND_GRIP_PARAMS
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MotorRamState {
    pub left_trigger: TriggerMotorState,
    pub right_trigger: TriggerMotorState,
    pub left_grip_mode: u8,
    pub left_grip_gain: u8,
    pub right_grip_mode: u8,
    pub right_grip_gain: u8,
    pub raw_blob: Vec<u8>,
}

impl MotorRamState {
    /// Decode the 64-byte `ramId = 6` motor RAM state.
    pub fn decode_ram(raw: &[u8]) -> Result<Self> {
        if raw.len() < 27 {
            return Err(FlydigiError::Protocol(format!(
                "motor RAM block too short: {} bytes (expected >= 27)",
                raw.len()
            )));
        }
        let mut left_params = [0u8; 10];
        left_params.copy_from_slice(&raw[2..12]);
        let mut right_params = [0u8; 10];
        right_params.copy_from_slice(&raw[13..23]);
        Ok(Self {
            left_trigger: TriggerMotorState {
                mode: raw[1],
                params: left_params,
            },
            right_trigger: TriggerMotorState {
                mode: raw[12],
                params: right_params,
            },
            left_grip_mode: raw[23],
            left_grip_gain: raw[24],
            right_grip_mode: raw[25],
            right_grip_gain: raw[26],
            raw_blob: raw.to_vec(),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TriggerHapticScene {
    pub id: u8,
    pub name: &'static str,
    pub start_travel: u8,
    pub end_travel: u8,
    pub is_loop: bool,
    pub global_gain: u8,
    pub wave_id: u8,
    pub default_travel_level: u8,
    pub default_frequency_level: Option<u8>,
    pub frequency_intervals: Option<[u8; 3]>,
}

pub const TRIGGER_HAPTIC_SCENES: [TriggerHapticScene; 12] = [
    TriggerHapticScene {
        id: 0,
        name: "Machine Gun",
        start_travel: 80,
        end_travel: 255,
        is_loop: true,
        global_gain: 29,
        wave_id: 0,
        default_travel_level: 2,
        default_frequency_level: Some(3),
        frequency_intervals: Some([80, 45, 0]),
    },
    TriggerHapticScene {
        id: 1,
        name: "Rifle",
        start_travel: 80,
        end_travel: 255,
        is_loop: true,
        global_gain: 32,
        wave_id: 1,
        default_travel_level: 2,
        default_frequency_level: Some(3),
        frequency_intervals: Some([102, 58, 0]),
    },
    TriggerHapticScene {
        id: 2,
        name: "Submachine Gun",
        start_travel: 80,
        end_travel: 255,
        is_loop: true,
        global_gain: 40,
        wave_id: 2,
        default_travel_level: 2,
        default_frequency_level: Some(3),
        frequency_intervals: Some([66, 37, 0]),
    },
    TriggerHapticScene {
        id: 3,
        name: "Light Machine Gun",
        start_travel: 80,
        end_travel: 255,
        is_loop: true,
        global_gain: 27,
        wave_id: 3,
        default_travel_level: 2,
        default_frequency_level: Some(3),
        frequency_intervals: Some([43, 7, 0]),
    },
    TriggerHapticScene {
        id: 4,
        name: "Pistol",
        start_travel: 50,
        end_travel: 60,
        is_loop: false,
        global_gain: 28,
        wave_id: 4,
        default_travel_level: 1,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 5,
        name: "Shotgun",
        start_travel: 50,
        end_travel: 60,
        is_loop: false,
        global_gain: 28,
        wave_id: 5,
        default_travel_level: 1,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 6,
        name: "Sniper Rifle",
        start_travel: 178,
        end_travel: 188,
        is_loop: false,
        global_gain: 32,
        wave_id: 6,
        default_travel_level: 3,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 7,
        name: "Sword",
        start_travel: 80,
        end_travel: 90,
        is_loop: false,
        global_gain: 36,
        wave_id: 7,
        default_travel_level: 2,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 8,
        name: "Blade",
        start_travel: 80,
        end_travel: 90,
        is_loop: false,
        global_gain: 40,
        wave_id: 8,
        default_travel_level: 2,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 9,
        name: "Dagger",
        start_travel: 50,
        end_travel: 60,
        is_loop: false,
        global_gain: 40,
        wave_id: 9,
        default_travel_level: 1,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 10,
        name: "Axe",
        start_travel: 80,
        end_travel: 90,
        is_loop: false,
        global_gain: 40,
        wave_id: 10,
        default_travel_level: 2,
        default_frequency_level: None,
        frequency_intervals: None,
    },
    TriggerHapticScene {
        id: 11,
        name: "Club",
        start_travel: 80,
        end_travel: 90,
        is_loop: false,
        global_gain: 36,
        wave_id: 11,
        default_travel_level: 2,
        default_frequency_level: None,
        frequency_intervals: None,
    },
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct MatchedTriggerScene {
    pub scene: &'static TriggerHapticScene,
    pub travel_level: u8,
    pub frequency_level: Option<u8>,
}

pub fn travel_level_to_range(is_loop: bool, travel_level: u8) -> Result<(u8, u8)> {
    let start: u8 = match travel_level {
        1 => 50,
        2 => 80,
        3 => 178,
        _ => {
            return Err(FlydigiError::Protocol(format!(
                "invalid travel_level {travel_level} (expected 1..=3)"
            )));
        }
    };
    let end = if is_loop {
        255
    } else {
        start.saturating_add(10)
    };
    Ok((start, end))
}

/// Build the 10-byte `mode = 1` parameter array for one of the 12 built-in VCM trigger scenes.
pub fn build_scene_params(
    scene_id: u8,
    travel_level: Option<u8>,
    frequency_level: Option<u8>,
) -> Result<[u8; 10]> {
    let scene = TRIGGER_HAPTIC_SCENES
        .get(scene_id as usize)
        .ok_or_else(|| {
            FlydigiError::Protocol(format!("invalid trigger haptic scene_id {scene_id} (0..=11)"))
        })?;

    let tl = travel_level.unwrap_or(scene.default_travel_level);
    let (start_travel, end_travel) = travel_level_to_range(scene.is_loop, tl)?;

    let freq_interval = match (scene.frequency_intervals, frequency_level.or(scene.default_frequency_level)) {
        (Some(intervals), Some(fl)) => {
            if !(1..=3).contains(&fl) {
                return Err(FlydigiError::Protocol(format!(
                    "invalid frequency_level {fl} (expected 1..=3)"
                )));
            }
            intervals[(fl - 1) as usize]
        }
        (None, Some(_)) => {
            return Err(FlydigiError::Protocol(format!(
                "scene '{}' ({}) does not support frequency_level",
                scene.name, scene.id
            )));
        }
        _ => 0,
    };

    Ok([
        scene.id,
        start_travel,
        end_travel,
        u8::from(scene.is_loop),
        freq_interval,
        scene.global_gain,
        64,
        64,
        scene.wave_id,
        255,
    ])
}

/// Match a `TriggerMotorState` against the 12 built-in VCM trigger haptic scenes.
pub fn match_scene(state: &TriggerMotorState) -> Option<MatchedTriggerScene> {
    if state.mode != TRIGGER_MODE_SCENE {
        return None;
    }
    let scene = TRIGGER_HAPTIC_SCENES.iter().find(|s| {
        state.params[0] == s.id
            && state.params[3] == u8::from(s.is_loop)
            && state.params[8] == s.wave_id
    })?;

    let travel_level = (1u8..=3).find(|&lvl| {
        travel_level_to_range(scene.is_loop, lvl)
            .is_ok_and(|(s, e)| state.params[1] == s && state.params[2] == e)
    })?;

    if !scene.is_loop {
        return Some(MatchedTriggerScene {
            scene,
            travel_level,
            frequency_level: None,
        });
    }

    let intervals = scene.frequency_intervals?;
    let frequency_level = (1u8..=3).find(|&lvl| state.params[4] == intervals[(lvl - 1) as usize])?;
    Some(MatchedTriggerScene {
        scene,
        travel_level,
        frequency_level: Some(frequency_level),
    })
}

/// Single realtime haptic audio sample for GPA6 command `0x57`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct K6RealtimeSample {
    pub trigger: u8,
    pub left_grip: u8,
    pub right_grip: u8,
}

impl K6RealtimeSample {
    pub const NEUTRAL: Self = Self {
        trigger: 128,
        left_grip: 128,
        right_grip: 128,
    };
}

/// Build the 32-byte GPA6 command `0x57` realtime haptics body (channel = 2, 8 samples × 3 bytes).
pub fn build_realtime_haptics_body(samples: &[K6RealtimeSample; 8]) -> [u8; 32] {
    let mut payload = [0u8; 25];
    payload[0] = 2; // channel = 2
    for (i, sample) in samples.iter().enumerate() {
        let base = 1 + i * 3;
        payload[base] = sample.trigger;
        payload[base + 1] = sample.left_grip;
        payload[base + 2] = sample.right_grip;
    }
    build_gpa6_body(0x57, &payload).expect("25-byte payload always fits in GPA6 body")
}
