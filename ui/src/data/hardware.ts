import type {
  ActivatorType,
  CurvePoint,
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  NavSection,
  StickConfig,
  TargetType,
  TriggerConfig,
} from '../types/api';

export interface NavEntry {
  id: NavSection;
  label: string;
  subsystem: string;
  group: 'CONTROLLER' | 'DISPLAY & DOCK' | 'AUDIO & SYSTEM';
}

export const NAV_ITEMS: NavEntry[] = [
  { id: 'overview', label: 'Overview', subsystem: 'GPA6', group: 'CONTROLLER' },
  { id: 'profiles', label: 'Profiles & Slots', subsystem: 'SLOT', group: 'CONTROLLER' },
  { id: 'buttons', label: 'Buttons & Layers', subsystem: 'XMUL', group: 'CONTROLLER' },
  { id: 'macros', label: 'Macros', subsystem: 'XMUL', group: 'CONTROLLER' },
  { id: 'sticks', label: 'Sticks & Curves', subsystem: 'HALL', group: 'CONTROLLER' },
  { id: 'triggers', label: 'Triggers & VCM', subsystem: 'VCM', group: 'CONTROLLER' },
  { id: 'gyro', label: 'Gyro & Motion', subsystem: 'IMU', group: 'CONTROLLER' },
  { id: 'lighting', label: 'RGB & Vibration', subsystem: 'LGHT', group: 'CONTROLLER' },
  { id: 'screen', label: 'LCD Screen', subsystem: 'LCD', group: 'DISPLAY & DOCK' },
  { id: 'dock', label: 'CD2 Dock (162 LED)', subsystem: 'CD2', group: 'DISPLAY & DOCK' },
  { id: 'xhaptics', label: 'X-Haptics Studio', subsystem: 'DSP', group: 'AUDIO & SYSTEM' },
  { id: 'live', label: 'Live Input & Cal', subsystem: '0xEF', group: 'AUDIO & SYSTEM' },
  { id: 'firmware', label: 'Firmware & System', subsystem: 'OTA', group: 'AUDIO & SYSTEM' },
];

export const LAYER_META = [
  { index: 0, short: 'L0 Base', label: 'Base Layer (L0)', color: 'var(--layer-0)', bg: 'var(--cyan-soft)' },
  { index: 1, short: 'L1', label: 'Shift Layer 1 (L1)', color: 'var(--layer-1)', bg: 'var(--accent-soft)' },
  { index: 2, short: 'L2', label: 'Shift Layer 2 (L2)', color: 'var(--layer-2)', bg: 'var(--ok-soft)' },
  { index: 3, short: 'L3', label: 'Shift Layer 3 (L3)', color: 'var(--layer-3)', bg: 'rgba(192, 132, 252, 0.14)' },
] as const;

export interface HardwareButtonSpec {
  id: string;
  label: string;
  group: 'face' | 'shoulder' | 'dpad' | 'stick' | 'system' | 'paddle';
  side: 'front' | 'back';
  x: number;
  y: number;
}

export const APEX6_BUTTONS: HardwareButtonSpec[] = [
  { id: 'A', label: 'A', group: 'face', side: 'front', x: 416, y: 158 },
  { id: 'B', label: 'B', group: 'face', side: 'front', x: 446, y: 130 },
  { id: 'X', label: 'X', group: 'face', side: 'front', x: 386, y: 130 },
  { id: 'Y', label: 'Y', group: 'face', side: 'front', x: 416, y: 102 },
  { id: 'LB', label: 'LB', group: 'shoulder', side: 'front', x: 148, y: 54 },
  { id: 'RB', label: 'RB', group: 'shoulder', side: 'front', x: 412, y: 54 },
  { id: 'LT', label: 'LT', group: 'shoulder', side: 'front', x: 148, y: 26 },
  { id: 'RT', label: 'RT', group: 'shoulder', side: 'front', x: 412, y: 26 },
  { id: 'LS', label: 'LS', group: 'stick', side: 'front', x: 144, y: 130 },
  { id: 'RS', label: 'RS', group: 'stick', side: 'front', x: 344, y: 194 },
  { id: 'UP', label: 'D-Up', group: 'dpad', side: 'front', x: 214, y: 165 },
  { id: 'DOWN', label: 'D-Dn', group: 'dpad', side: 'front', x: 214, y: 221 },
  { id: 'LEFT', label: 'D-Lt', group: 'dpad', side: 'front', x: 179, y: 193 },
  { id: 'RIGHT', label: 'D-Rt', group: 'dpad', side: 'front', x: 249, y: 193 },
  { id: 'BACK', label: 'View', group: 'system', side: 'front', x: 238, y: 108 },
  { id: 'HOME', label: 'Home', group: 'system', side: 'front', x: 280, y: 84 },
  { id: 'START', label: 'Menu', group: 'system', side: 'front', x: 322, y: 108 },
  { id: 'C', label: 'C', group: 'face', side: 'front', x: 386, y: 214 },
  { id: 'Z', label: 'Z', group: 'face', side: 'front', x: 422, y: 214 },
  { id: 'M1', label: 'M1', group: 'paddle', side: 'back', x: 162, y: 256 },
  { id: 'M2', label: 'M2', group: 'paddle', side: 'back', x: 398, y: 256 },
  { id: 'M3', label: 'M3', group: 'paddle', side: 'back', x: 214, y: 268 },
  { id: 'M4', label: 'M4', group: 'paddle', side: 'back', x: 346, y: 268 },
  { id: 'M5', label: 'M5', group: 'paddle', side: 'back', x: 108, y: 74 },
  { id: 'M6', label: 'M6', group: 'paddle', side: 'back', x: 452, y: 74 },
];

export const ACTIVATOR_OPTIONS: { value: ActivatorType; label: string; desc: string }[] = [
  { value: 'press', label: 'Standard Press', desc: 'Fires immediately on press' },
  { value: 'hold', label: 'Long Press (Hold)', desc: 'Fires after hold threshold ms' },
  { value: 'double_tap', label: 'Double Tap', desc: 'Fires on rapid second press' },
  { value: 'release', label: 'On Release', desc: 'Fires when button is released' },
  { value: 'turbo', label: 'Turbo Repeat', desc: 'Rapid pulses while held' },
  { value: 'toggle', label: 'Latched Toggle', desc: 'Alternates held/released state' },
  { value: 'combo', label: 'Chord Combo', desc: 'Fires when paired button held' },
];

export const TARGET_OPTIONS: { value: TargetType; label: string; sampleValues: string[] }[] = [
  { value: 'default', label: 'Native Hardware Default', sampleValues: ['DEFAULT'] },
  { value: 'disabled', label: 'Disabled (No-Op)', sampleValues: ['NONE'] },
  {
    value: 'gamepad_button',
    label: 'Gamepad Button',
    sampleValues: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'LS', 'RS', 'START', 'BACK', 'UP', 'DOWN', 'LEFT', 'RIGHT'],
  },
  {
    value: 'keyboard_key',
    label: 'Keyboard Key (HID)',
    sampleValues: ['KEY_SPACE', 'KEY_E', 'KEY_R', 'KEY_F', 'KEY_SHIFT', 'KEY_CTRL', 'KEY_TAB', 'KEY_ESC', 'KEY_1', 'KEY_2', 'KEY_3', 'KEY_F12'],
  },
  {
    value: 'mouse_button',
    label: 'Mouse Button',
    sampleValues: ['MOUSE_LEFT', 'MOUSE_RIGHT', 'MOUSE_MIDDLE', 'MOUSE_WHEEL_UP', 'MOUSE_WHEEL_DOWN'],
  },
  { value: 'mouse_move', label: 'Mouse Cursor Axis', sampleValues: ['MOUSE_X+', 'MOUSE_X-', 'MOUSE_Y+', 'MOUSE_Y-'] },
  { value: 'macro', label: 'Execute Macro Slot', sampleValues: ['MACRO_0', 'MACRO_1', 'MACRO_2', 'MACRO_3', 'MACRO_4'] },
  { value: 'layer_shift', label: 'Hold Shift Layer', sampleValues: ['LAYER_1', 'LAYER_2', 'LAYER_3'] },
  { value: 'layer_toggle', label: 'Toggle Shift Layer', sampleValues: ['LAYER_1', 'LAYER_2', 'LAYER_3'] },
  { value: 'gyro_enable', label: 'Enable Gyro Aim', sampleValues: ['GYRO_HOLD', 'GYRO_TOGGLE'] },
  { value: 'stick_precision', label: 'Stick Sniper Precision', sampleValues: ['PRECISION_50', 'PRECISION_35'] },
  { value: 'media_key', label: 'Media Control', sampleValues: ['MEDIA_PLAY_PAUSE', 'MEDIA_VOL_UP', 'MEDIA_VOL_DOWN', 'MEDIA_MUTE', 'MEDIA_NEXT'] },
  { value: 'system_shortcut', label: 'System / Screenshot', sampleValues: ['SYS_SCREENSHOT', 'SYS_OVERLAY', 'SYS_RECORD'] },
  { value: 'profile_cycle', label: 'Cycle Onboard Slot', sampleValues: ['SLOT_NEXT', 'SLOT_1', 'SLOT_2', 'SLOT_3', 'SLOT_4'] },
  { value: 'combo_keys', label: 'Key Chord', sampleValues: ['CTRL+SHIFT+S', 'ALT+TAB', 'ALT+F10'] },
];

export interface VcmSceneSpec {
  id: number;
  name: string;
  category: 'Firearm' | 'Melee';
  hint: string;
  mode: number;
  strength: number;
  frequencyHz: number;
  startPoint: number;
  endPoint: number;
  params: number[];
}

export const VCM_SCENES: VcmSceneSpec[] = [
  { id: 0, name: 'Machine Gun', category: 'Firearm', hint: 'Sustained heavy cyclic recoil', mode: 3, strength: 88, frequencyHz: 14, startPoint: 20, endPoint: 95, params: [20, 88, 14, 95, 40, 0] },
  { id: 1, name: 'Assault Rifle', category: 'Firearm', hint: 'Crisp break wall + rhythmic kick', mode: 3, strength: 76, frequencyHz: 11, startPoint: 24, endPoint: 88, params: [24, 76, 11, 88, 35, 0] },
  { id: 2, name: 'Submachine Gun', category: 'Firearm', hint: 'High-RPM light pulse vibration', mode: 3, strength: 62, frequencyHz: 22, startPoint: 18, endPoint: 85, params: [18, 62, 22, 85, 25, 0] },
  { id: 3, name: 'Light Machine Gun', category: 'Firearm', hint: 'Deep low-frequency belt rattle', mode: 3, strength: 92, frequencyHz: 10, startPoint: 22, endPoint: 98, params: [22, 92, 10, 98, 55, 0] },
  { id: 4, name: 'Pistol', category: 'Firearm', hint: 'Short crisp single-stage break', mode: 2, strength: 68, frequencyHz: 1, startPoint: 28, endPoint: 56, params: [28, 68, 56, 20, 0, 0] },
  { id: 5, name: 'Shotgun', category: 'Firearm', hint: 'Heavy resistance wall + hard snap', mode: 2, strength: 96, frequencyHz: 1, startPoint: 32, endPoint: 68, params: [32, 96, 68, 80, 0, 0] },
  { id: 6, name: 'Sniper Rifle', category: 'Firearm', hint: 'Two-stage precision detent break', mode: 4, strength: 90, frequencyHz: 1, startPoint: 45, endPoint: 72, params: [45, 90, 72, 95, 10, 0] },
  { id: 7, name: 'Sword', category: 'Melee', hint: 'Elastic draw tension + parry stop', mode: 1, strength: 70, frequencyHz: 1, startPoint: 15, endPoint: 90, params: [15, 70, 90, 30, 0, 0] },
  { id: 8, name: 'Blade / Katana', category: 'Melee', hint: 'Progressive edge bite across travel', mode: 1, strength: 64, frequencyHz: 1, startPoint: 12, endPoint: 86, params: [12, 64, 86, 20, 0, 0] },
  { id: 9, name: 'Dagger', category: 'Melee', hint: 'Fast shallow snap threshold', mode: 2, strength: 48, frequencyHz: 1, startPoint: 14, endPoint: 38, params: [14, 48, 38, 12, 0, 0] },
  { id: 10, name: 'Battle Axe', category: 'Melee', hint: 'Maximum swing weight resistance', mode: 1, strength: 95, frequencyHz: 1, startPoint: 20, endPoint: 98, params: [20, 95, 98, 70, 0, 0] },
  { id: 11, name: 'Club / Mace', category: 'Melee', hint: 'Dull impact thud at bottom-out', mode: 5, strength: 84, frequencyHz: 6, startPoint: 30, endPoint: 94, params: [30, 84, 6, 94, 50, 0] },
];

export const STICK_CURVE_PRESETS: Record<StickConfig['preset'], CurvePoint[]> = {
  default: [
    { x: 0, y: 0 },
    { x: 33, y: 33 },
    { x: 66, y: 66 },
    { x: 100, y: 100 },
  ],
  fast: [
    { x: 0, y: 0 },
    { x: 24, y: 42 },
    { x: 58, y: 78 },
    { x: 100, y: 100 },
  ],
  precise: [
    { x: 0, y: 0 },
    { x: 38, y: 20 },
    { x: 72, y: 54 },
    { x: 100, y: 100 },
  ],
  delayed: [
    { x: 0, y: 0 },
    { x: 45, y: 15 },
    { x: 78, y: 46 },
    { x: 100, y: 100 },
  ],
  custom: [
    { x: 0, y: 0 },
    { x: 30, y: 28 },
    { x: 68, y: 72 },
    { x: 100, y: 100 },
  ],
};

export const TRIGGER_CURVE_PRESETS: Record<TriggerConfig['preset'], CurvePoint[]> = {
  linear: [
    { x: 0, y: 0 },
    { x: 33, y: 33 },
    { x: 66, y: 66 },
    { x: 100, y: 100 },
  ],
  hair: [
    { x: 0, y: 0 },
    { x: 12, y: 82 },
    { x: 25, y: 100 },
    { x: 100, y: 100 },
  ],
  progressive: [
    { x: 0, y: 0 },
    { x: 38, y: 18 },
    { x: 74, y: 58 },
    { x: 100, y: 100 },
  ],
  custom: [
    { x: 0, y: 0 },
    { x: 28, y: 40 },
    { x: 66, y: 80 },
    { x: 100, y: 100 },
  ],
};

export const DEFAULT_GLOBAL: GlobalConfig = {
  deviceName: 'Flydigi Apex 6 Pro',
  sleepMinutes: 15,
  quickSlotSwitch: true,
  localTurboEnabled: true,
  localPaddleBindEnabled: true,
  stickAutoCalibration: true,
  stickResolutionBits: 12,
  usbPollingRateHz: 1000,
  homeMapsToXbox: true,
  rgbGlobalBrightness: 80,
  vibrationGlobalStrength: 100,
  languageCode: 1,
};

export const DEFAULT_LIGHTING: LightingConfig = {
  effect: 'solid',
  brightness: 80,
  speed: 50,
  vibrationSync: false,
  colors: [
    { r: 29, g: 78, b: 216 },
    { r: 200, g: 75, b: 31 },
  ],
};

export const DEFAULT_MAPPING: MappingConfig = {
  name: 'Slot 1 Default',
  version: '1.10',
  layerCount: 4,
  layers: LAYER_META.map((l) => ({
    layerIndex: l.index,
    name: l.short,
    bindings: APEX6_BUTTONS.map((b) => ({
      buttonId: b.id,
      activator: 'press',
      targetType: 'default',
      targetValue: 'DEFAULT',
    })),
    macros: [],
  })),
  leftStick: {
    preset: 'default',
    points: [...STICK_CURVE_PRESETS.default],
    innerDeadzone: 4,
    outerDeadzone: 98,
    invertX: false,
    invertY: false,
    boundaryMode: 'circle',
    outerRingThreshold: 90,
    outerRingKey: '',
    directionalMode: 'analog',
    mouseSensitivity: 40,
  },
  rightStick: {
    preset: 'default',
    points: [...STICK_CURVE_PRESETS.default],
    innerDeadzone: 4,
    outerDeadzone: 98,
    invertX: false,
    invertY: false,
    boundaryMode: 'circle',
    outerRingThreshold: 90,
    outerRingKey: '',
    directionalMode: 'analog',
    mouseSensitivity: 45,
  },
  leftTrigger: {
    preset: 'linear',
    points: [...TRIGGER_CURVE_PRESETS.linear],
    minTravel: 3,
    maxTravel: 96,
    rapidTrigger: false,
    vcmEnabled: false,
    vcmSceneId: 1,
    vcmMode: 0,
    vcmStrength: 75,
    vcmFrequencyHz: 11,
    vcmStartPoint: 20,
    vcmEndPoint: 88,
  },
  rightTrigger: {
    preset: 'linear',
    points: [...TRIGGER_CURVE_PRESETS.linear],
    minTravel: 3,
    maxTravel: 96,
    rapidTrigger: false,
    vcmEnabled: false,
    vcmSceneId: 1,
    vcmMode: 0,
    vcmStrength: 75,
    vcmFrequencyHz: 11,
    vcmStartPoint: 20,
    vcmEndPoint: 88,
  },
  gyro: {
    enabled: false,
    outputMode: 'right_stick',
    activationMode: 'hold_button',
    activationButton: 'LT',
    sensitivityX: 45,
    sensitivityY: 45,
    deadzone: 2,
    smoothing: 20,
    invertX: false,
    invertY: false,
    tiltStickEnabled: false,
    tiltThresholdDeg: 25,
  },
  vibration: {
    gripLeftStrength: 80,
    gripRightStrength: 80,
    triggerLeftStrength: 60,
    triggerRightStrength: 60,
    triggerBindMode: 'native',
    syncWithRgb: false,
  },
};
