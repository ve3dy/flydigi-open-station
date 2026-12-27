/**
 * Byte-verified Flydigi hardware codecs for in-browser WebHID mode.
 * Mirrors src/protocol/{catalog,global_config,lighting,motor,mapping,station_codec,classic_v1}.rs.
 */
import type {
  ActivatorType,
  ButtonBinding,
  ControllerCapabilities,
  ControllerProtocolFamily,
  CurvePoint,
  GlobalConfig,
  GyroConfig,
  LayerMapping,
  LightingConfig,
  MacroAction,
  MacroDefinition,
  MappingConfig,
  MotorRamSnapshot,
  StickConfig,
  TriggerConfig,
  VibrationConfig,
} from '../types/api';
import { DEFAULT_GLOBAL, DEFAULT_LIGHTING, DEFAULT_MAPPING } from '../data/hardware';
import { sum16, unwrapRamEnvelope, wrapRamEnvelope } from './crc';

// ============================================================================
// Device Catalog & Protocol Classification (mirrors src/protocol/catalog.rs)
// ============================================================================

export const FLYDIGI_VID = 0x37d7;
export const CLASSIC_V1_VID_PRIMARY = 0x04b4;
export const CLASSIC_V1_VID_ALT = 0x04b5;
export const CD2_DOCK_PID = 0x6001;

export interface CatalogEntry {
  id: number;
  code: string;
  name: string;
  protocol: ControllerProtocolFamily;
  batteryStep: number;
  capabilities: ControllerCapabilities;
}

function makeCaps(
  protocol: ControllerProtocolFamily,
  family: string,
  overrides: Partial<ControllerCapabilities> = {},
): ControllerCapabilities {
  return {
    protocol,
    family,
    hasScreen: false,
    hasVcmTriggers: false,
    hasForceTriggers: false,
    hasTriggerRumble: false,
    hasRgb: true,
    hasXhaptics: false,
    hasGyro: true,
    hasCzButtons: false,
    hasLmrmBumpers: false,
    paddleCount: 4,
    slotCount: 4,
    layerCount: protocol === 'gpa6' ? 4 : 1,
    supportsTakeover: protocol !== 'classic_v1',
    supportsOtaFlash: false,
    batteryStepPercent: protocol === 'classic_v1' ? 1 : protocol === 'v2' ? 20 : 10,
    ...overrides,
  };
}

const CATALOG_MAP: Record<number, CatalogEntry> = {
  // Apex 6 / 6 Pro (GPA6)
  149: {
    id: 149, code: 'k6', name: 'Flydigi Apex 6', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  150: {
    id: 150, code: 'k6', name: 'Flydigi Apex 6 Pro', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  152: {
    id: 152, code: 'k6', name: 'Flydigi Apex 6 Pro (Phantom Blade Zero)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  153: {
    id: 153, code: 'k6', name: 'Flydigi Apex 6 Pro (Zenless Zone Zero)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  154: {
    id: 154, code: 'k6', name: 'Flydigi Apex 6 Pro (Honkai: Star Rail Phainon)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  155: {
    id: 155, code: 'k6', name: 'Flydigi Apex 6 Pro (Arknights: Endfield)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  156: {
    id: 156, code: 'k6', name: 'Flydigi Apex 6 Pro (Arknights: Endfield Special)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  157: {
    id: 157, code: 'k6', name: 'Flydigi Apex 6 Pro (EVA Ayanami Rei)', protocol: 'gpa6', batteryStep: 10,
    capabilities: makeCaps('gpa6', 'apex6', { hasScreen: true, hasVcmTriggers: true, hasTriggerRumble: true, hasXhaptics: true, hasLmrmBumpers: true, supportsOtaFlash: true }),
  },
  // Vader 5 / 5 Pro (GPA6)
  130: {
    id: 130, code: 'f5', name: 'Flydigi Vader 5 Pro', protocol: 'gpa6', batteryStep: 20,
    capabilities: makeCaps('gpa6', 'vader5', { hasTriggerRumble: true, hasCzButtons: true, hasLmrmBumpers: true, supportsOtaFlash: true, batteryStepPercent: 20 }),
  },
  131: {
    id: 131, code: 'f5', name: 'Flydigi Vader 5S', protocol: 'gpa6', batteryStep: 20,
    capabilities: makeCaps('gpa6', 'vader5', { hasTriggerRumble: true, hasCzButtons: true, hasLmrmBumpers: true, supportsOtaFlash: true, batteryStepPercent: 20 }),
  },
  144: {
    id: 144, code: 'f5', name: 'Flydigi Vader 5 Pro (Dragon Ball)', protocol: 'gpa6', batteryStep: 20,
    capabilities: makeCaps('gpa6', 'vader5', { hasTriggerRumble: true, hasCzButtons: true, hasLmrmBumpers: true, supportsOtaFlash: true, batteryStepPercent: 20 }),
  },
  145: {
    id: 145, code: 'f5', name: 'Flydigi Vader 5 Pro (EVA Asuka)', protocol: 'gpa6', batteryStep: 20,
    capabilities: makeCaps('gpa6', 'vader5', { hasTriggerRumble: true, hasCzButtons: true, hasLmrmBumpers: true, supportsOtaFlash: true, batteryStepPercent: 20 }),
  },
  // Apex 5 & Direwolf 4 (V2 Report ID 0x03)
  128: {
    id: 128, code: 'k5', name: 'Flydigi Apex 5', protocol: 'v2', batteryStep: 20,
    capabilities: makeCaps('v2', 'apex5', { hasScreen: true, hasForceTriggers: true, hasTriggerRumble: true, hasLmrmBumpers: true, layerCount: 4 }),
  },
  132: {
    id: 132, code: 'fp4', name: 'Flydigi Direwolf 4', protocol: 'v2', batteryStep: 20,
    capabilities: makeCaps('v2', 'direwolf4', { hasRgb: false, paddleCount: 2, layerCount: 4 }),
  },
  // Classic V1 (0x05 DInput)
  84: {
    id: 84, code: 'k2', name: 'Flydigi Apex 4', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'apex4', { hasScreen: true, hasForceTriggers: true }),
  },
  24: {
    id: 24, code: 'k1', name: 'Flydigi Apex 3', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'apex3', { hasScreen: true, hasForceTriggers: true }),
  },
  85: {
    id: 85, code: 'f4', name: 'Flydigi Vader 4 Pro', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'vader4', { hasTriggerRumble: true, hasCzButtons: true }),
  },
  80: {
    id: 80, code: 'f3p', name: 'Flydigi Vader 3 Pro', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'vader3', { hasTriggerRumble: true, hasCzButtons: true }),
  },
  95: {
    id: 95, code: 'fp3', name: 'Flydigi Direwolf 3', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'direwolf', { hasRgb: false, paddleCount: 2 }),
  },
  98: {
    id: 98, code: 'df1', name: 'Flydigi Dune Fox', protocol: 'classic_v1', batteryStep: 1,
    capabilities: makeCaps('classic_v1', 'dunefox', { hasRgb: false, hasGyro: false, paddleCount: 0 }),
  },
};

export function classifyProtocolByVidPid(
  vid: number,
  pid: number,
): ControllerProtocolFamily | 'dock' | null {
  if (vid === FLYDIGI_VID) {
    if (pid === CD2_DOCK_PID) return 'dock';
    if (pid === 0x2501) return 'v2';
    if (pid === 0x2502 || pid === 0x2401 || pid === 0x2503) return 'gpa6';
    return 'gpa6';
  }
  if (vid === CLASSIC_V1_VID_PRIMARY || vid === CLASSIC_V1_VID_ALT) {
    return 'classic_v1';
  }
  return null;
}

export function lookupCatalogEntry(
  deviceId: number,
  protocol: ControllerProtocolFamily,
  featuresByte?: number,
): CatalogEntry {
  const exact = CATALOG_MAP[deviceId];
  if (exact) {
    const caps = { ...exact.capabilities, protocol };
    if (featuresByte && protocol === 'gpa6') {
      caps.hasGyro = (featuresByte & (1 << 0)) !== 0;
      caps.hasRgb = (featuresByte & (1 << 1)) !== 0;
      caps.hasScreen = (featuresByte & (1 << 3)) !== 0;
      caps.hasVcmTriggers = (featuresByte & (1 << 4)) !== 0;
    }
    return { ...exact, protocol, capabilities: caps };
  }
  const fallbackFamily =
    protocol === 'classic_v1' ? 'vader4' : protocol === 'v2' ? 'apex5' : 'apex6';
  return {
    id: deviceId,
    code: protocol === 'classic_v1' ? 'f4' : protocol === 'v2' ? 'k5' : 'k6',
    name: `Flydigi Controller (#${deviceId})`,
    protocol,
    batteryStep: protocol === 'classic_v1' ? 1 : protocol === 'v2' ? 20 : 10,
    capabilities: makeCaps(protocol, fallbackFamily),
  };
}

export function computeBatteryPercent(
  batteryLevel: number,
  chargeState: number,
  batteryStep: number,
): number | null {
  if (batteryStep === 1) return batteryLevel <= 100 ? batteryLevel : null;
  if (batteryStep === 20) {
    if (chargeState === 2) return 100;
    return batteryLevel <= 5 ? batteryLevel * 20 : null;
  }
  return batteryLevel <= 10 ? batteryLevel * 10 : null;
}

export function chargingStatusLabel(
  chargeState: number,
): 'discharging' | 'charging' | 'charged' | 'unknown' {
  if (chargeState === 0) return 'discharging';
  if (chargeState === 1) return 'charging';
  if (chargeState === 2) return 'charged';
  return 'unknown';
}

// ============================================================================
// GPA6 Global Config (ramId = 1, 80B or 82B)
// ============================================================================

export function decodeGlobalRam(raw: Uint8Array): GlobalConfig {
  const blob = raw.length >= 82 ? raw.subarray(2, 82) : raw.subarray(0, 80);
  if (blob.length < 80) return { ...DEFAULT_GLOBAL };

  let nameEnd = 32;
  for (let i = 0; i < 32; i++) {
    if (blob[7 + i] === 0) {
      nameEnd = i;
      break;
    }
  }
  const displayName = new TextDecoder().decode(blob.subarray(7, 7 + nameEnd)).trim();
  const rateRaw = blob[41] | (blob[42] << 8);
  const usbPollingRateHz =
    rateRaw === 125 || rateRaw === 250 || rateRaw === 500 || rateRaw === 1000 ? rateRaw : 1000;
  const resRaw = blob[43];
  const stickResolutionBits = resRaw >= 8 && resRaw <= 12 ? resRaw : 12;

  return {
    deviceName: displayName || DEFAULT_GLOBAL.deviceName,
    sleepMinutes: blob[3],
    quickSlotSwitch: blob[4] === 1,
    localTurboEnabled: blob[40] === 1,
    localPaddleBindEnabled: blob[40] === 1,
    stickAutoCalibration: blob[39] === 1,
    stickResolutionBits,
    usbPollingRateHz,
    homeMapsToXbox: blob[52] === 1,
    rgbGlobalBrightness: 80,
    vibrationGlobalStrength: 100,
    languageCode: 1,
  };
}

export function buildGlobalFieldPayloads(cfg: GlobalConfig): Uint8Array[] {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(cfg.deviceName).subarray(0, 26);
  const rate =
    cfg.usbPollingRateHz === 125 ||
    cfg.usbPollingRateHz === 250 ||
    cfg.usbPollingRateHz === 500 ||
    cfg.usbPollingRateHz === 1000
      ? cfg.usbPollingRateHz
      : 1000;
  const res = Math.max(8, Math.min(12, Math.round(cfg.stickResolutionBits)));

  return [
    new Uint8Array([1, ...nameBytes]),
    new Uint8Array([20, cfg.quickSlotSwitch ? 1 : 0]),
    new Uint8Array([23, cfg.localTurboEnabled || cfg.localPaddleBindEnabled ? 1 : 0]),
    new Uint8Array([25, cfg.stickAutoCalibration ? 1 : 0]),
    new Uint8Array([32, cfg.sleepMinutes & 0xff]),
    new Uint8Array([33, rate & 0xff, (rate >>> 8) & 0xff]),
    new Uint8Array([34, res]),
    new Uint8Array([38, cfg.homeMapsToXbox ? 1 : 0]),
  ];
}

// ============================================================================
// GPA6 Lighting Config (ramId = 4, LGHT v2 / RGBD)
// ============================================================================

const MODE_TO_BYTE: Record<LightingConfig['effect'], number> = {
  off: 0,
  solid: 1,
  breathing: 2,
  gradient: 3,
  streaming: 4,
  default: 5,
};

const BYTE_TO_MODE: Record<number, LightingConfig['effect']> = {
  0: 'off',
  1: 'solid',
  2: 'breathing',
  3: 'gradient',
  4: 'streaming',
  5: 'default',
};

export function decodeLightingRam(raw: Uint8Array): LightingConfig {
  if (raw.length === 0) return { ...DEFAULT_LIGHTING };
  // Check 8-byte "RGBD" empty marker
  if (raw.length >= 4 && raw[0] === 0x52 && raw[1] === 0x47 && raw[2] === 0x42 && raw[3] === 0x44) {
    return { ...DEFAULT_LIGHTING, effect: 'default' };
  }
  let bin = raw;
  if (!(raw[0] === 0x4c && raw[1] === 0x47 && raw[2] === 0x48 && raw[3] === 0x54)) {
    bin = unwrapRamEnvelope(raw);
  }
  if (bin.length < 14 || bin[0] !== 0x4c || bin[1] !== 0x47 || bin[2] !== 0x48 || bin[3] !== 0x54) {
    return { ...DEFAULT_LIGHTING };
  }
  const payloadLen =
    (bin[6] | (bin[7] << 8) | (bin[8] << 16) | (bin[9] << 24)) >>> 0;
  const payload = bin.subarray(12, 12 + payloadLen);
  if (payload.length === 0) return { ...DEFAULT_LIGHTING };

  const effect = BYTE_TO_MODE[payload[0]] ?? 'default';
  let off = 1;
  let brightness = 80;
  let speed = 50;
  let colors = [...DEFAULT_LIGHTING.colors];

  if (effect === 'off') {
    brightness = 0;
  } else if (effect === 'solid' && off + 4 <= payload.length) {
    colors = [{ r: payload[off], g: payload[off + 1], b: payload[off + 2] }];
    brightness = payload[off + 3];
    off += 4;
  } else if ((effect === 'breathing' || effect === 'gradient') && off + 3 <= payload.length) {
    brightness = payload[off];
    speed = payload[off + 1];
    const count = Math.min(8, payload[off + 2]);
    off += 3;
    colors = [];
    for (let i = 0; i < count && off + i * 3 + 2 < payload.length; i++) {
      colors.push({
        r: payload[off + i * 3],
        g: payload[off + i * 3 + 1],
        b: payload[off + i * 3 + 2],
      });
    }
    off += payload[off - 1] * 3;
  } else if ((effect === 'streaming' || effect === 'default') && off + 2 <= payload.length) {
    brightness = payload[off];
    speed = payload[off + 1];
    off += 2;
  }

  const vibrationSync = off < payload.length ? payload[off] !== 0 : false;
  return {
    effect,
    brightness,
    speed: speed || 50,
    vibrationSync,
    colors: colors.length > 0 ? colors : [...DEFAULT_LIGHTING.colors],
  };
}

export function encodeLightingRam(cfg: LightingConfig): Uint8Array {
  const modeByte = MODE_TO_BYTE[cfg.effect] ?? 5;
  const brightness = Math.max(0, Math.min(100, Math.round(cfg.brightness)));
  const speed = Math.max(10, Math.min(100, Math.round(cfg.speed)));
  const palette = cfg.colors.length > 0 ? cfg.colors.slice(0, 8) : DEFAULT_LIGHTING.colors;

  const payload: number[] = [modeByte];
  if (cfg.effect === 'solid') {
    const c = palette[0];
    payload.push(c.r & 0xff, c.g & 0xff, c.b & 0xff, brightness);
  } else if (cfg.effect === 'breathing' || cfg.effect === 'gradient') {
    payload.push(brightness, speed, palette.length);
    for (const c of palette) {
      payload.push(c.r & 0xff, c.g & 0xff, c.b & 0xff);
    }
  } else if (cfg.effect === 'streaming' || cfg.effect === 'default') {
    payload.push(brightness, speed);
  }
  payload.push(cfg.vibrationSync ? 1 : 0);

  const payloadBytes = new Uint8Array(payload);
  const out = new Uint8Array(12 + payloadBytes.length + 2);
  // Magic "LGHT"
  out[0] = 0x4c;
  out[1] = 0x47;
  out[2] = 0x48;
  out[3] = 0x54;
  // Version = 2 (u16_le)
  out[4] = 2;
  out[5] = 0;
  // Payload len (u32_le)
  const plen = payloadBytes.length;
  out[6] = plen & 0xff;
  out[7] = (plen >>> 8) & 0xff;
  out[8] = (plen >>> 16) & 0xff;
  out[9] = (plen >>> 24) & 0xff;
  const hSum = sum16(out, 0, 10);
  out[10] = hSum & 0xff;
  out[11] = (hSum >>> 8) & 0xff;
  out.set(payloadBytes, 12);
  const dSum = sum16(payloadBytes);
  out[12 + plen] = dSum & 0xff;
  out[12 + plen + 1] = (dSum >>> 8) & 0xff;

  return wrapRamEnvelope(out);
}

// ============================================================================
// GPA6 Motor RAM (ramId = 6) & 12 VCM Trigger Scenes
// ============================================================================

export function decodeMotorRam(raw: Uint8Array, crcHexStr: string, rawHex: string): MotorRamSnapshot {
  if (raw.length < 27) {
    return {
      leftTrigger: { target: 'lt', mode: 0, params: new Array(10).fill(0) },
      rightTrigger: { target: 'rt', mode: 0, params: new Array(10).fill(0) },
      leftGrip: { target: 'lg', mode: 1, params: [64] },
      rightGrip: { target: 'rg', mode: 1, params: [64] },
      crc16: crcHexStr,
      rawHex,
    };
  }
  return {
    leftTrigger: {
      target: 'lt',
      mode: raw[1],
      params: Array.from(raw.subarray(2, 12)),
    },
    rightTrigger: {
      target: 'rt',
      mode: raw[12],
      params: Array.from(raw.subarray(13, 23)),
    },
    leftGrip: { target: 'lg', mode: raw[23], params: [raw[24]] },
    rightGrip: { target: 'rg', mode: raw[25], params: [raw[26]] },
    crc16: crcHexStr,
    rawHex,
  };
}

// ============================================================================
// GPA6 XMUL Mapping Codec (ramId = 5, XMUL v1.8 / v1.9 / v1.10)
// ============================================================================

const BTN_TO_ID: Record<string, number> = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, BACK: 6, START: 7,
  LS: 8, RS: 9, UP: 10, DOWN: 11, LEFT: 12, RIGHT: 13,
  C: 14, Z: 15, M1: 16, M2: 17, M3: 18, M4: 19, M5: 20, M6: 21,
  LT: 22, RT: 23, NONE: 255,
};

const ID_TO_BTN: Record<number, string> = Object.fromEntries(
  Object.entries(BTN_TO_ID).map(([k, v]) => [v, k]),
);

const ACT_TO_BYTE: Record<ActivatorType, number> = {
  press: 0,
  hold: 2,
  double_tap: 3,
  release: 4,
  turbo: 0,
  toggle: 0,
  combo: 0,
};

const BYTE_TO_ACT: Record<number, ActivatorType> = {
  0: 'press',
  1: 'press',
  2: 'hold',
  3: 'double_tap',
  4: 'release',
};

function uiBtnToId(name: string): number {
  const key = name.trim().toUpperCase().replace(/^BUTTON_/, '').replace(/^DPAD_/, '');
  return BTN_TO_ID[key] ?? 255;
}

function idToUiBtn(id: number): string {
  return ID_TO_BTN[id] ?? 'NONE';
}

function decodeCurve11(bytes: Uint8Array): {
  inner: number;
  outer: number;
  points: CurvePoint[];
} {
  const startX = bytes[0];
  const startY = bytes[1];
  const endX = bytes[2];
  const endY = bytes[3];
  const count = Math.min(2, bytes[4]);
  const pts: CurvePoint[] = [{ x: startX, y: startY }];
  for (let i = 0; i < count; i++) {
    pts.push({ x: bytes[5 + i * 2], y: bytes[6 + i * 2] });
  }
  pts.push({ x: endX, y: endY });
  return { inner: startX, outer: endX || 100, points: pts };
}

function encodeCurve11(inner: number, outer: number, points: CurvePoint[]): Uint8Array {
  const out = new Uint8Array(11);
  const sx = Math.max(0, Math.min(99, Math.round(inner)));
  const ex = Math.max(sx + 1, Math.min(100, Math.round(outer || 100)));
  const mid = points
    .filter((p) => p.x > sx && p.x < ex)
    .slice(0, 2);
  out[0] = sx;
  out[1] = points[0]?.y ?? 0;
  out[2] = ex;
  out[3] = points[points.length - 1]?.y ?? 100;
  out[4] = mid.length;
  for (let i = 0; i < mid.length; i++) {
    out[5 + i * 2] = Math.max(0, Math.min(100, Math.round(mid[i].x)));
    out[6 + i * 2] = Math.max(0, Math.min(100, Math.round(mid[i].y)));
  }
  return out;
}

function encodeTarget4(
  b: Pick<ButtonBinding, 'activator' | 'targetType' | 'targetValue' | 'turboRateHz'>,
): [number, number, number, number] {
  const val = (b.targetValue ?? '').trim();
  const cleanBtn = val.replace(/^BTN_/i, '');
  if (b.activator === 'turbo') {
    const interval10ms = Math.max(1, Math.round(100 / Math.max(1, b.turboRateHz ?? 10)));
    return [10, uiBtnToId(cleanBtn), interval10ms & 0xff, (interval10ms >>> 8) & 0xff];
  }
  switch (b.targetType) {
    case 'gamepad_button':
      return [0, uiBtnToId(cleanBtn), 0, 0];
    case 'keyboard_key': {
      const code = Number(val);
      return [1, Number.isFinite(code) ? code & 0xff : 0x04, 0, 0];
    }
    case 'mouse_button': {
      const m = val.toLowerCase();
      const id = m.includes('right') ? 1 : m.includes('mid') ? 2 : m.includes('4') ? 3 : m.includes('5') ? 4 : 0;
      return [2, id, 0, 0];
    }
    case 'layer_shift':
      return [20, Math.max(0, Math.min(3, Number(val.replace(/\D/g, '')) || 1)), 0, 0];
    case 'layer_toggle':
      return [21, Math.max(0, Math.min(3, Number(val.replace(/\D/g, '')) || 1)), 0, 0];
    case 'macro':
      return [30, Math.max(0, Math.min(15, Number(val.replace(/\D/g, '')) || 0)), 0, 0];
    case 'disabled':
    default:
      return [0, 255, 0, 0];
  }
}

function decodeTarget4(
  tag: number,
  b1: number,
  b2: number,
  b3: number,
): {
  targetType: ButtonBinding['targetType'];
  targetValue: string;
  turboRateHz?: number;
  isTurbo?: boolean;
} {
  switch (tag) {
    case 0:
      if (b1 === 255) return { targetType: 'disabled', targetValue: '' };
      return { targetType: 'gamepad_button', targetValue: idToUiBtn(b1) };
    case 1:
      return { targetType: 'keyboard_key', targetValue: String(b1) };
    case 2:
      return {
        targetType: 'mouse_button',
        targetValue: ['Left Click', 'Right Click', 'Middle Click', 'Mouse 4', 'Mouse 5'][b1] ?? 'Left Click',
      };
    case 10: {
      const iv = Math.max(1, b2 | (b3 << 8));
      return {
        targetType: 'gamepad_button',
        targetValue: idToUiBtn(b1),
        turboRateHz: Math.max(1, Math.round(100 / iv)),
        isTurbo: true,
      };
    }
    case 20:
      return { targetType: 'layer_shift', targetValue: `LAYER_${b1}` };
    case 21:
      return { targetType: 'layer_toggle', targetValue: `LAYER_${b1}` };
    case 30:
      return { targetType: 'macro', targetValue: `MACRO_${b1}` };
    default:
      return { targetType: 'disabled', targetValue: '' };
  }
}

export function decodeMappingRam(raw: Uint8Array): MappingConfig {
  const base: MappingConfig = structuredClone(DEFAULT_MAPPING);
  if (raw.length < 16) return base;

  let bin = raw;
  if (!(raw[0] === 0x58 && raw[1] === 0x4d && raw[2] === 0x55 && raw[3] === 0x4c)) {
    bin = unwrapRamEnvelope(raw);
  }
  if (bin.length < 28 || bin[0] !== 0x58 || bin[1] !== 0x4d || bin[2] !== 0x55 || bin[3] !== 0x4c) {
    return base;
  }

  let pos = 4;
  const readU8 = () => bin[pos++];
  const readU16 = () => {
    const v = bin[pos] | (bin[pos + 1] << 8);
    pos += 2;
    return v;
  };
  const readU32 = () => {
    const v = (bin[pos] | (bin[pos + 1] << 8) | (bin[pos + 2] << 16) | (bin[pos + 3] << 24)) >>> 0;
    pos += 4;
    return v;
  };

  const verNum = readU32();
  base.version = verNum === 10 ? '1.10' : verNum === 9 ? '1.9' : '1.8';
  pos += 4; // slot_count + 3 reserved
  pos += 8; // runtime policies (long_ms, double_ms, reserved)
  pos += 4; // slot_id + 3 reserved
  const layerCount = Math.max(1, Math.min(4, readU8()));
  pos += 3; // reserved

  const layers: LayerMapping[] = [];
  for (let li = 0; li < layerCount && pos + 8 <= bin.length; li++) {
    const layerId = readU8();
    readU8();
    const actCount = readU16();
    const macroCount = readU16();
    readU16();

    const bindings: ButtonBinding[] = [];
    for (let ai = 0; ai < actCount && pos + 4 <= bin.length; ai++) {
      const srcBtn = idToUiBtn(readU8());
      const subCount = readU8();
      readU16();
      for (let si = 0; si < subCount && pos + 5 <= bin.length; si++) {
        const actKind = BYTE_TO_ACT[readU8()] ?? 'press';
        const decoded = decodeTarget4(readU8(), readU8(), readU8(), readU8());
        bindings.push({
          buttonId: srcBtn,
          activator: decoded.isTurbo ? 'turbo' : actKind,
          targetType: decoded.targetType,
          targetValue: decoded.targetValue,
          turboRateHz: decoded.turboRateHz,
        });
      }
    }

    const macros: MacroDefinition[] = [];
    for (let mi = 0; mi < macroCount && pos + 6 <= bin.length; mi++) {
      const macroId = readU8();
      const trigModeByte = readU8();
      readU16(); // loopIntervalMs
      const actionLen = readU8();
      readU8();
      const actions: MacroAction[] = [];
      let prevTs = 0;
      for (let ki = 0; ki < actionLen && pos + 7 <= bin.length; ki++) {
        const aType = readU8();
        const t = decodeTarget4(readU8(), readU8(), readU8(), readU8());
        const ts = readU16();
        const durationMs = Math.max(0, ts - prevTs);
        prevTs = ts;
        actions.push({
          kind: aType === 0 ? 'button_down' : aType === 1 ? 'button_up' : 'delay',
          code: t.targetValue,
          durationMs,
        });
      }
      macros.push({
        id: macroId,
        name: `Macro ${macroId + 1}`,
        triggerMode: trigModeByte === 1 ? 'hold_loop' : trigModeByte === 2 ? 'toggle_loop' : 'once',
        actions,
      });
    }

    // Skip trigger zones (L, R)
    for (let t = 0; t < 2 && pos < bin.length; t++) {
      const present = readU8();
      if (present !== 0 && pos < bin.length) {
        const zc = readU8();
        pos += zc * 6;
      }
    }
    // Skip stick zones (L, R)
    for (let s = 0; s < 2 && pos < bin.length; s++) {
      const present = readU8();
      if (present !== 0 && pos + 2 <= bin.length) {
        pos += 2 + 8 * 7;
      }
    }

    layers.push({
      layerIndex: layerId,
      name: layerId === 0 ? 'Base Layer (L0)' : `Shift Layer ${layerId} (L${layerId})`,
      bindings,
      macros,
    });
  }

  if (layers.length > 0) {
    base.layers = layers;
    base.layerCount = layers.length;
  }

  // Parse trailing TLVs
  while (pos + 2 <= bin.length) {
    const tag = readU8();
    const len = readU8();
    if (tag === 0xff || pos + len > bin.length) break;
    const body = bin.subarray(pos, pos + len);
    pos += len;

    if ((tag === 1 || tag === 2) && body.length >= 12) {
      const c = decodeCurve11(body.subarray(0, 11));
      const flags = body[11];
      const stick: StickConfig = tag === 1 ? { ...base.leftStick } : { ...base.rightStick };
      stick.innerDeadzone = c.inner;
      stick.outerDeadzone = c.outer;
      stick.points = c.points;
      stick.invertX = (flags & 1) !== 0;
      stick.invertY = (flags & 2) !== 0;
      stick.boundaryMode = (flags & 4) !== 0 ? 'circle' : 'square';
      if (tag === 1) base.leftStick = stick;
      else base.rightStick = stick;
    } else if ((tag === 3 || tag === 4) && body.length >= 11) {
      const c = decodeCurve11(body.subarray(0, 11));
      const trig: TriggerConfig = tag === 3 ? { ...base.leftTrigger } : { ...base.rightTrigger };
      trig.minTravel = c.inner;
      trig.maxTravel = c.outer;
      trig.points = c.points;
      if (tag === 3) base.leftTrigger = trig;
      else base.rightTrigger = trig;
    } else if (tag === 5 && body.length >= 24) {
      const inv = body[11];
      const mode = body[12];
      const actMode = body[13];
      const actBtn = idToUiBtn(body[14]);
      const gyro: GyroConfig = {
        ...base.gyro,
        enabled: mode !== 0,
        outputMode: mode === 1 ? 'left_stick' : mode === 3 ? 'mouse' : 'right_stick',
        invertX: (inv & 1) !== 0,
        invertY: (inv & 2) !== 0,
        activationMode:
          actMode === 2 ? 'toggle_button' : actMode === 0 ? 'always' : 'hold_button',
        activationButton: actBtn === 'NONE' ? 'LT' : actBtn,
        deadzone: body[0],
        sensitivityX: Math.max(1, Math.min(100, body[3] || 50)),
        sensitivityY: Math.max(1, Math.min(100, body[3] || 50)),
      };
      base.gyro = gyro;
    } else if ((tag === 6 || tag === 7 || tag === 8 || tag === 9) && body.length >= 12) {
      const strength = body[4]; // curve end_y
      const vib: VibrationConfig = { ...base.vibration };
      if (tag === 6) vib.triggerLeftStrength = strength;
      if (tag === 7) vib.triggerRightStrength = strength;
      if (tag === 8) vib.gripLeftStrength = body[0] ? strength : 0;
      if (tag === 9) vib.gripRightStrength = body[0] ? strength : 0;
      base.vibration = vib;
    }
  }

  return base;
}

export function encodeMappingRam(cfg: MappingConfig): Uint8Array {
  const bytes: number[] = [];
  const pushU16 = (v: number) => bytes.push(v & 0xff, (v >>> 8) & 0xff);
  const pushU32 = (v: number) =>
    bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const pushTlv = (tag: number, body: Uint8Array) => {
    bytes.push(tag, body.length, ...body);
  };

  // Header (12B)
  bytes.push(0x58, 0x4d, 0x55, 0x4c); // "XMUL"
  const ver = cfg.version === '1.10' ? 10 : cfg.version === '1.9' ? 9 : 8;
  pushU32(ver);
  bytes.push(1, 0, 0, 0);

  // Runtime policies (8B)
  pushU16(300); // long_ms
  pushU16(400); // double_ms
  pushU32(0);

  // Slot header (8B)
  const layers = cfg.layers.length > 0 ? cfg.layers.slice(0, 4) : DEFAULT_MAPPING.layers;
  bytes.push(0, 0, 0, 0, layers.length, 0, 0, 0);

  // Layers
  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    const grouped = new Map<number, ButtonBinding[]>();
    for (const b of layer.bindings) {
      const srcId = uiBtnToId(b.buttonId);
      if (srcId > 21) continue;
      const list = grouped.get(srcId) ?? [];
      if (list.length < 4) list.push(b);
      grouped.set(srcId, list);
    }
    const macros = (layer.macros ?? []).slice(0, 16);

    bytes.push(layer.layerIndex ?? li, 0);
    pushU16(grouped.size);
    pushU16(macros.length);
    pushU16(0);

    for (const [srcId, list] of grouped.entries()) {
      bytes.push(srcId, list.length, 0, 0);
      for (const b of list) {
        bytes.push(ACT_TO_BYTE[b.activator] ?? 0, ...encodeTarget4(b));
      }
    }

    for (const m of macros) {
      const modeByte = m.triggerMode === 'hold_loop' ? 1 : m.triggerMode === 'toggle_loop' ? 2 : 0;
      const actions = m.actions.slice(0, 32);
      bytes.push(m.id & 0xff, modeByte);
      pushU16(100);
      bytes.push(actions.length, 0);
      let ts = 0;
      for (const a of actions) {
        ts = Math.min(0xffff, ts + Math.max(0, Math.round(a.durationMs || 0)));
        const aType = a.kind === 'key_down' || a.kind === 'button_down' ? 0 : 1;
        const target =
          a.kind === 'delay'
            ? ([0, 255, 0, 0] as [number, number, number, number])
            : encodeTarget4({ activator: 'press', targetType: 'gamepad_button', targetValue: a.code });
        bytes.push(aType, ...target);
        pushU16(ts);
      }
    }

    // No trigger/stick zones (4 zero presence bytes)
    bytes.push(0, 0, 0, 0);
  }

  // Stick TLVs
  for (const [tag, stick] of [
    [1, cfg.leftStick] as const,
    [2, cfg.rightStick] as const,
  ]) {
    const body = new Uint8Array(12);
    body.set(encodeCurve11(stick.innerDeadzone, stick.outerDeadzone, stick.points), 0);
    body[11] =
      (stick.invertX ? 1 : 0) |
      (stick.invertY ? 2 : 0) |
      (stick.boundaryMode === 'circle' ? 4 : 0);
    pushTlv(tag, body);
  }

  // Trigger TLVs
  pushTlv(
    3,
    encodeCurve11(cfg.leftTrigger.minTravel, cfg.leftTrigger.maxTravel, cfg.leftTrigger.points),
  );
  pushTlv(
    4,
    encodeCurve11(cfg.rightTrigger.minTravel, cfg.rightTrigger.maxTravel, cfg.rightTrigger.points),
  );

  // Gyro TLV (24B)
  const gyroBody = new Uint8Array(24);
  const gCurve = encodeCurve11(cfg.gyro.deadzone, 100, [
    { x: cfg.gyro.deadzone, y: 0 },
    { x: 100, y: Math.max(1, Math.min(100, cfg.gyro.sensitivityX)) },
  ]);
  gyroBody.set(gCurve, 0);
  gyroBody[11] = (cfg.gyro.invertX ? 1 : 0) | (cfg.gyro.invertY ? 2 : 0);
  gyroBody[12] = !cfg.gyro.enabled
    ? 0
    : cfg.gyro.outputMode === 'left_stick'
      ? 1
      : cfg.gyro.outputMode === 'mouse'
        ? 3
        : 2;
  gyroBody[13] =
    cfg.gyro.activationMode === 'always'
      ? 0
      : cfg.gyro.activationMode === 'toggle_button'
        ? 2
        : 1;
  gyroBody[14] =
    cfg.gyro.activationMode === 'always' ? 255 : uiBtnToId(cfg.gyro.activationButton);
  for (let i = 1; i < 4; i++) {
    gyroBody[13 + i * 2] = 1;
    gyroBody[14 + i * 2] = 255;
  }
  gyroBody[21] = 0; // yaw
  gyroBody[22] = 1; // pitch
  gyroBody[23] = 50;
  pushTlv(5, gyroBody);

  // Vibration TLVs (6,7 triggers; 8,9 grips)
  const vibPairs: Array<[number, number]> = [
    [6, cfg.vibration.triggerLeftStrength],
    [7, cfg.vibration.triggerRightStrength],
    [8, cfg.vibration.gripLeftStrength],
    [9, cfg.vibration.gripRightStrength],
  ];
  for (const [tag, strength] of vibPairs) {
    const vb = new Uint8Array(12);
    const s = Math.max(0, Math.min(100, Math.round(strength)));
    vb[0] = tag >= 8 ? (s > 0 ? 1 : 0) : 0;
    vb.set(encodeCurve11(0, 100, [{ x: 0, y: 0 }, { x: 100, y: s }]), 1);
    pushTlv(tag, vb);
  }

  // TLV end marker
  bytes.push(0xff, 0);

  return wrapRamEnvelope(new Uint8Array(bytes));
}
