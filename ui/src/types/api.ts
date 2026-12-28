export type NavSection =
  | 'overview'
  | 'profiles'
  | 'buttons'
  | 'macros'
  | 'sticks'
  | 'triggers'
  | 'gyro'
  | 'lighting'
  | 'screen'
  | 'dock'
  | 'xhaptics'
  | 'live'
  | 'firmware';

export interface HidInterfaceSummary {
  path: string;
  vid: string;
  pid: string;
  name: string;
  phys: string;
  usages: string[];
  usesReportIds: boolean;
  maxIn: number;
  maxOut: number;
}

export interface ProtocolVersions {
  global: string;
  lighting: string;
  mapping: string;
  macro: string;
}

export interface SlotStatus {
  activeSlot: number;
  slotCount: number;
  activeLayer: number;
  slotNames: string[];
}

export interface CrcSummary {
  global?: string;
  lighting?: string;
  mapping?: string;
  motors?: string;
}

export type ControllerProtocolFamily = 'gpa6' | 'v2' | 'classic_v1';

export interface ControllerCapabilities {
  protocol: ControllerProtocolFamily | string;
  family: string;
  hasScreen: boolean;
  hasVcmTriggers: boolean;
  hasForceTriggers: boolean;
  hasTriggerRumble: boolean;
  hasRgb: boolean;
  hasXhaptics: boolean;
  hasGyro: boolean;
  hasCzButtons: boolean;
  hasLmrmBumpers: boolean;
  paddleCount: number;
  slotCount: number;
  layerCount: number;
  supportsTakeover: boolean;
  supportsOtaFlash: boolean;
  batteryStepPercent: number;
}

export interface ControllerSummary {
  connected: boolean;
  hidPath: string;
  vid: string;
  pid: string;
  name: string;
  deviceId: number;
  modelName: string;
  deviceCode: string;
  uuid: string;
  connectionMode: 'usb' | 'dongle' | 'bluetooth';
  batteryPercent: number | null;
  charging: boolean;
  chargingStatus?: 'discharging' | 'charging' | 'charged' | 'unknown';
  batteryLevel: number;
  mainVersion: string;
  rfVersion: string;
  siVersion: string;
  screenVersion: string;
  dongleVersion?: string;
  protocolVersions: ProtocolVersions;
  slotStatus: SlotStatus;
  features: string[];
  crc16: CrcSummary;
  screenAnimationEnabled: boolean;
  takeoverActive: boolean;
  protocol?: ControllerProtocolFamily;
  capabilities?: ControllerCapabilities;
}

export interface DockSettings {
  smartStartStop: boolean;
  lightingSync: boolean;
  lightsOffWithSystem: boolean;
  batteryAnimation: boolean;
  brightness: number;
}

export interface StockDockAssetStatus {
  deviceType: number;
  variantName: string;
  archived: boolean;
  path: string;
  sizeBytes: number;
  frameCount: number;
  frameIntervalMs: number;
  availableOnline: boolean;
}

export interface DockSummary {
  connected: boolean;
  hidPath: string | null;
  deviceType?: number | null;
  variantName?: string | null;
  firmwareVersion: string | null;
  settings: DockSettings;
  activePreset: string;
  ledCount: number;
  stockAsset?: StockDockAssetStatus | null;
}

export interface XHapticsStatusSummary {
  running: boolean;
  paused: boolean;
  mode: 'realtime-audio' | 'racing-telemetry';
  activeGame: string | null;
  audioSource: string;
  udpPort: number;
  packetsPerSec: number;
  rmsDb: number;
}

export interface StationOverview {
  daemonVersion: string;
  engineVersion: string;
  dryRun: boolean;
  hidInterfaces: HidInterfaceSummary[];
  controller: ControllerSummary | null;
  dock: DockSummary | null;
  xhaptics: XHapticsStatusSummary;
  liveInputActive: boolean;
}

export interface GlobalConfig {
  deviceName: string;
  sleepMinutes: number;
  quickSlotSwitch: boolean;
  localTurboEnabled: boolean;
  localPaddleBindEnabled: boolean;
  stickAutoCalibration: boolean;
  stickResolutionBits: number; // 8..12
  usbPollingRateHz: number; // 125, 250, 500, 1000
  homeMapsToXbox: boolean;
  rgbGlobalBrightness: number; // 0..100
  vibrationGlobalStrength: number; // 0..100
  languageCode: number;
}

export interface GlobalConfigResponse {
  config: GlobalConfig;
  crc16: string;
  rawHex: string;
  verified?: boolean;
}

// XMUL Mapping Model (GPA6 v1.8 - v1.10)
export type ActivatorType =
  | 'press'
  | 'hold'
  | 'double_tap'
  | 'release'
  | 'turbo'
  | 'toggle'
  | 'combo';

export type TargetType =
  | 'default'
  | 'disabled'
  | 'gamepad_button'
  | 'keyboard_key'
  | 'mouse_button'
  | 'mouse_move'
  | 'macro'
  | 'layer_shift'
  | 'layer_toggle'
  | 'gyro_enable'
  | 'stick_precision'
  | 'media_key'
  | 'system_shortcut'
  | 'profile_cycle'
  | 'combo_keys';

export interface ButtonBinding {
  buttonId: string; // e.g. 'A','B','X','Y','LB','RB','LT','RT','LS','RS','UP','DOWN','LEFT','RIGHT','START','BACK','HOME','M1','M2','M3','M4','M5','M6'
  activator: ActivatorType;
  targetType: TargetType;
  targetValue: string; // human/canonical code e.g. 'KEY_SPACE', 'BTN_A', 'MACRO_0', 'LAYER_1'
  turboRateHz?: number;
  holdTimeMs?: number;
  comboPartner?: string;
}

export interface MacroAction {
  kind: 'key_down' | 'key_up' | 'button_down' | 'button_up' | 'delay' | 'mouse_click' | 'stick_pos';
  code: string;
  durationMs: number;
  x?: number;
  y?: number;
}

export interface MacroDefinition {
  id: number; // 0..9
  name: string;
  triggerMode: 'once' | 'hold_loop' | 'toggle_loop' | 'release_stop';
  actions: MacroAction[];
}

export interface CurvePoint {
  x: number; // 0..100
  y: number; // 0..100
}

export interface StickConfig {
  preset: 'default' | 'fast' | 'precise' | 'delayed' | 'custom';
  points: CurvePoint[]; // 4 control points
  innerDeadzone: number; // 0..40
  outerDeadzone: number; // 60..100
  invertX: boolean;
  invertY: boolean;
  boundaryMode: 'circle' | 'square';
  outerRingThreshold: number; // 0..100
  outerRingKey: string;
  directionalMode: 'analog' | '4way' | '8way' | 'mouse';
  mouseSensitivity: number; // 1..100
}

export interface TriggerConfig {
  preset: 'linear' | 'hair' | 'progressive' | 'custom';
  points: CurvePoint[];
  minTravel: number; // 0..40
  maxTravel: number; // 60..100
  rapidTrigger: boolean;
  vcmEnabled: boolean;
  vcmSceneId: number; // 0..11 weapon/melee scenes
  vcmMode: number; // 0..7
  vcmStrength: number; // 0..100
  vcmFrequencyHz: number; // 1..60
  vcmStartPoint: number; // 0..100
  vcmEndPoint: number; // 0..100
}

export interface GyroConfig {
  enabled: boolean;
  outputMode: 'right_stick' | 'left_stick' | 'mouse';
  activationMode: 'always' | 'hold_button' | 'toggle_button';
  activationButton: string;
  sensitivityX: number; // 1..100
  sensitivityY: number; // 1..100
  deadzone: number; // 0..30
  smoothing: number; // 0..100
  invertX: boolean;
  invertY: boolean;
  tiltStickEnabled: boolean;
  tiltThresholdDeg: number;
}

export interface VibrationConfig {
  gripLeftStrength: number; // 0..100
  gripRightStrength: number; // 0..100
  triggerLeftStrength: number; // 0..100
  triggerRightStrength: number; // 0..100
  triggerBindMode: 'none' | 'native' | 'follow_grip' | 'follow_trigger_press';
  syncWithRgb: boolean;
}

export interface LayerMapping {
  layerIndex: number; // 0=Base, 1=Shift1, 2=Shift2, 3=Shift3
  name: string;
  bindings: ButtonBinding[];
  macros: MacroDefinition[];
}

export interface MappingConfig {
  name: string;
  version: string;
  layerCount: number;
  layers: LayerMapping[];
  leftStick: StickConfig;
  rightStick: StickConfig;
  leftTrigger: TriggerConfig;
  rightTrigger: TriggerConfig;
  gyro: GyroConfig;
  vibration: VibrationConfig;
}

export interface MappingResponse {
  mapping: MappingConfig;
  crc16: string;
  rawHex: string;
  version: string;
  byteLen: number;
  verified?: boolean;
}

// Lighting (LGHT ramId=4)
export type LightingEffect = 'off' | 'solid' | 'breathing' | 'gradient' | 'streaming' | 'default';

export interface RgbStop {
  r: number;
  g: number;
  b: number;
}

export interface LightingConfig {
  effect: LightingEffect;
  brightness: number; // 0..100
  speed: number; // 0..100
  vibrationSync: boolean;
  colors: RgbStop[];
}

export interface LightingResponse {
  lighting: LightingConfig;
  crc16: string;
  rawHex: string;
  verified?: boolean;
}

// Motors (ramId=6 + 0x53)
export interface MotorChannelState {
  target: string;
  mode: number;
  params: number[];
}

export interface MotorRamSnapshot {
  leftTrigger: MotorChannelState;
  rightTrigger: MotorChannelState;
  leftGrip: MotorChannelState;
  rightGrip: MotorChannelState;
  crc16: string;
  rawHex: string;
}

// Profiles & Backups
export interface LocalProfileMeta {
  id: string;
  name: string;
  notes: string;
  tags: string[];
  updatedAt: string;
  source: 'local' | 'ss5-import' | 'device-capture';
  hasLighting: boolean;
  hasMotors: boolean;
}

export interface BackupMeta {
  id: string;
  label: string;
  createdAt: string;
  deviceModel: string;
  crcSummary: CrcSummary;
}

export interface ProfilesListResponse {
  profiles: LocalProfileMeta[];
  backups: BackupMeta[];
}

// LCD Screen Studio
export interface ScreenCatalogEntry {
  id: string;
  name: string;
  category: string;
  frames: number;
  fps: number;
  previewDataUrl: string;
}

export interface ScreenUploadJob {
  jobId: string;
  status: 'idle' | 'encoding' | 'waiting_cdc' | 'uploading' | 'verifying' | 'done' | 'error' | 'cancelled';
  progress: number;
  message: string;
}

export interface StockScreenAssetStatus {
  deviceId: number;
  modelName: string;
  archived: boolean;
  path: string;
  sizeBytes: number;
  frameCount: number;
  fps: number;
  availableOnline: boolean;
}

export interface ScreenStatusResponse {
  animationEnabled: boolean;
  cdcDevicePath: string | null;
  catalog: ScreenCatalogEntry[];
  uploadJob: ScreenUploadJob | null;
  stockAsset?: StockScreenAssetStatus | null;
}

export interface ScreenPreviewResponse {
  width: number;
  height: number;
  frameCount: number;
  totalBytes: number;
  fps: number;
  previewFramesDataUrl: string[];
  deviceId?: number;
  modelName?: string;
  path?: string;
  stockAsset?: StockScreenAssetStatus | null;
}

// CD2 Dock Studio
export interface DockLedCoord {
  index: number;
  row: number;
  col: number;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface DockPresetItem {
  id: string;
  name: string;
  description: string;
  frameCount: number;
  frameIntervalMs: number;
  previewColors: [number, number, number][]; // 162 RGB triples for representative frame
  previewFrames?: [number, number, number][][]; // optional sampled animation frames
  isAuthenticStock?: boolean;
}

export interface DockPresetsResponse {
  coords: DockLedCoord[];
  presets: DockPresetItem[];
  stockAsset?: StockDockAssetStatus | null;
}

// X-Haptics Studio
export interface AudioSourceInfo {
  name: string;
  description: string;
  isDefault: boolean;
  state: string;
}

export interface XHapticsGameRule {
  id: string;
  name: string;
  executable: string;
  gameProfile: string;
  gripPreset: string;
  triggerPreset: string;
  fusionPreset: string;
  autoGainPreset: string;
  favorite: boolean;
}

export interface XHapticsConfig {
  mode: 'realtime-audio' | 'racing-telemetry';
  audioSource: string;
  gameProfile: string;
  autoGainPreset: string;
  fusionPreset: string;
  gripPreset: string;
  triggerPreset: string;
  voiceVadPreset: string;
  masterGain: number; // 0..200
  gripGain: number; // 0..200
  triggerGain: number; // 0..200
  udpPort: number;
  racingStyle: string;
  autoSwitchGame: boolean;
}

export interface XHapticsStatusResponse {
  running: boolean;
  paused: boolean;
  backendAvailable: boolean;
  backendTool: string;
  activeGame: string | null;
  detectedProcesses: string[];
  audioSources: AudioSourceInfo[];
  config: XHapticsConfig;
  packetsSent: number;
  packetsPerSec: number;
  rmsDb: number;
  telemetryConnected: boolean;
  telemetrySpeedKmh: number;
  telemetryRpm: number;
  telemetryGear: number;
  lastError: string | null;
}

export interface XHapticsProfilesResponse {
  autoGain: string[];
  fusionDsp: string[];
  gripDsp: string[];
  triggerDsp: string[];
  voiceVad: string[];
  gameProfiles: string[];
  racingStyles: string[];
  games: XHapticsGameRule[];
}

export interface XHapticsWaveFrame {
  ts: number;
  rmsDb: number;
  audioIn: number[];
  gripLeftOut: number[];
  gripRightOut: number[];
  triggerLeftOut: number[];
  triggerRightOut: number[];
  telemetry?: {
    speedKmh: number;
    rpm: number;
    maxRpm: number;
    gear: number;
    slip: number;
    surface: number;
  };
}

// Live Input & Calibration
export interface LiveInputFrame {
  ts: number;
  source: 'hid_ef' | 'evdev' | 'gamepad' | 'simulated';
  pollingHz: number;
  lx: number; // -1..1
  ly: number; // -1..1
  rx: number; // -1..1
  ry: number; // -1..1
  lt: number; // 0..1
  rt: number; // 0..1
  dpad: number; // 0..8
  buttons: Record<string, boolean>;
  gyro: [number, number, number];
  accel: [number, number, number];
  comboHistory: { combo: string; holdMs: number; at: string }[];
}

export interface RawRamDump {
  ramId: number;
  name: string;
  byteLen: number;
  crc16: string;
  hex: string;
}

// Firmware Manager
export interface FirmwareChipCheck {
  target: 'main' | 'rf' | 'si' | 'screen' | 'dongle';
  label: string;
  chipModule: number;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  binUrl: string | null;
  changelog: string;
  transportRequired: 'wired' | 'wireless';
  stageOrder: number;
}

export interface FirmwareCheckResponse {
  deviceModel: string;
  deviceCode: string;
  checkedAt: string;
  chips: FirmwareChipCheck[];
  dryRun: boolean;
}

// Companion Auto-Update
export interface CompanionUpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  autoUpdateEnabled: boolean;
  canSelfUpdate: boolean;
  installMethod: 'user-install' | 'macos-app' | 'system-package' | string;
  state:
    | 'idle'
    | 'checking'
    | 'up_to_date'
    | 'available'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'restarting'
    | 'error'
    | string;
  releaseUrl: string | null;
  downloadUrl: string | null;
  releaseNotes: string | null;
  checkedAt: string | null;
  error: string | null;
}
