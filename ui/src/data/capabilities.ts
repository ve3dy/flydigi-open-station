import type { ControllerCapabilities, ControllerProtocolFamily, ControllerSummary } from '../types/api';

export interface PreviewControllerModel {
  deviceId: number;
  deviceCode: string;
  modelName: string;
  shortName: string;
  watermark: string;
  protocol: ControllerProtocolFamily;
  protocolLabel: string;
  capabilities: ControllerCapabilities;
}

export interface DeviceCatalogEntry {
  id: number;
  code: string;
  name: string;
  protocol: ControllerProtocolFamily;
  batteryStep: number;
  capabilities: ControllerCapabilities;
}

// Canonical per-family capability profiles (mirrors src/protocol/catalog.rs).
export const APEX6_PRO_CAPS: ControllerCapabilities = {
  protocol: 'gpa6',
  family: 'apex6',
  hasScreen: true,
  hasVcmTriggers: true,
  hasForceTriggers: true,
  hasTriggerRumble: true,
  hasRgb: true,
  hasXhaptics: true,
  hasGyro: true,
  hasCzButtons: false,
  hasLmrmBumpers: true,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 4,
  supportsTakeover: true,
  supportsOtaFlash: true,
  batteryStepPercent: 10,
};

export const APEX6_STD_CAPS: ControllerCapabilities = {
  ...APEX6_PRO_CAPS,
  hasXhaptics: false,
};

export const VADER5_CAPS: ControllerCapabilities = {
  protocol: 'gpa6',
  family: 'vader5',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: true,
  hasRgb: true,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: true,
  hasLmrmBumpers: true,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 4,
  supportsTakeover: true,
  supportsOtaFlash: false,
  batteryStepPercent: 20,
};

export const APEX5_CAPS: ControllerCapabilities = {
  protocol: 'v2',
  family: 'apex5',
  hasScreen: true,
  hasVcmTriggers: false,
  hasForceTriggers: true,
  hasTriggerRumble: true,
  hasRgb: true,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: false,
  hasLmrmBumpers: true,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: true,
  supportsOtaFlash: false,
  batteryStepPercent: 20,
};

export const DIREWOLF4_CAPS: ControllerCapabilities = {
  protocol: 'v2',
  family: 'direwolf4',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: false,
  hasRgb: false,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: false,
  hasLmrmBumpers: false,
  paddleCount: 2,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: true,
  supportsOtaFlash: false,
  batteryStepPercent: 20,
};

export const APEX4_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'apex4',
  hasScreen: true,
  hasVcmTriggers: false,
  hasForceTriggers: true,
  hasTriggerRumble: false,
  hasRgb: true,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: false,
  hasLmrmBumpers: false,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 1,
};

export const APEX3_CAPS: ControllerCapabilities = {
  ...APEX4_CAPS,
  family: 'apex3',
};

export const VADER4_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'vader4',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: true,
  hasRgb: true,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: true,
  hasLmrmBumpers: false,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 1,
};

export const VADER3_PRO_CAPS: ControllerCapabilities = {
  ...VADER4_CAPS,
  family: 'vader3',
};

export const VADER3_STD_CAPS: ControllerCapabilities = {
  ...VADER3_PRO_CAPS,
  hasTriggerRumble: false,
  hasGyro: false,
};

export const VADER2_PRO_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'vader2',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: false,
  hasRgb: true,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: true,
  hasLmrmBumpers: false,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 1,
};

export const VADER2_STD_CAPS: ControllerCapabilities = {
  ...VADER2_PRO_CAPS,
  hasGyro: false,
};

export const DIREWOLF2_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'direwolf',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: false,
  hasRgb: false,
  hasXhaptics: false,
  hasGyro: true,
  hasCzButtons: false,
  hasLmrmBumpers: false,
  paddleCount: 2,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 1,
};

export const DIREWOLF1_CAPS: ControllerCapabilities = {
  ...DIREWOLF2_CAPS,
  hasGyro: false,
};

export const DIREWOLF3_CAPS: ControllerCapabilities = {
  ...DIREWOLF2_CAPS,
  family: 'direwolf3',
};

export const DUNEFOX_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'dunefox',
  hasScreen: false,
  hasVcmTriggers: false,
  hasForceTriggers: false,
  hasTriggerRumble: false,
  hasRgb: false,
  hasXhaptics: false,
  hasGyro: false,
  hasCzButtons: false,
  hasLmrmBumpers: false,
  paddleCount: 0,
  slotCount: 4,
  layerCount: 1,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 1,
};

export const APEX2_CAPS: ControllerCapabilities = {
  ...DUNEFOX_CAPS,
  family: 'apex2',
  hasRgb: true,
  paddleCount: 4,
};

export const LEGACY_APEX_CAPS: ControllerCapabilities = {
  ...APEX2_CAPS,
  family: 'legacy',
};

function entry(
  id: number,
  code: string,
  name: string,
  capabilities: ControllerCapabilities,
): DeviceCatalogEntry {
  return {
    id,
    code,
    name,
    protocol: capabilities.protocol as ControllerProtocolFamily,
    batteryStep: capabilities.batteryStepPercent,
    capabilities,
  };
}

/** Complete Flydigi controller catalog across Space Station 3, 4, and 5 generations. */
export const DEVICE_CATALOG: readonly DeviceCatalogEntry[] = [
  // --- Gen 3: GPA6 (Space Station 5) ---
  entry(149, 'k6', 'Flydigi Apex 6', APEX6_STD_CAPS),
  entry(150, 'k6', 'Flydigi Apex 6 Pro', APEX6_PRO_CAPS),
  entry(152, 'k6', 'Flydigi Apex 6 Pro (Phantom Blade Zero)', APEX6_PRO_CAPS),
  entry(153, 'k6', 'Flydigi Apex 6 Pro (Zenless Zone Zero)', APEX6_PRO_CAPS),
  entry(154, 'k6', 'Flydigi Apex 6 Pro (Honkai: Star Rail Phainon)', APEX6_PRO_CAPS),
  entry(155, 'k6', 'Flydigi Apex 6 (Arknights: Endfield Camille)', APEX6_STD_CAPS),
  entry(156, 'k6', 'Flydigi Apex 6 (Arknights: Endfield Arcane)', APEX6_STD_CAPS),
  entry(157, 'k6', 'Flydigi Apex 6 Pro (EVA Ayanami Rei)', APEX6_PRO_CAPS),
  entry(130, 'f5', 'Flydigi Vader 5 Pro', VADER5_CAPS),
  entry(144, 'f5', 'Flydigi Vader 5 (Dragon Ball Z)', VADER5_CAPS),
  entry(145, 'f5', 'Flydigi Vader 5 (Honkai: Elysia)', VADER5_CAPS),

  // --- Gen 2: V2 Numbered Report 0x03 (Space Station 4) ---
  entry(128, 'k5', 'Flydigi Apex 5', APEX5_CAPS),
  entry(129, 'k5', 'Flydigi Apex 5 (EVA Edition)', APEX5_CAPS),
  entry(133, 'k5', 'Flydigi Apex 5 (MM Edition)', APEX5_CAPS),
  entry(134, 'k5', 'Flydigi Apex 5 (SRS Edition)', APEX5_CAPS),
  entry(135, 'k5', 'Flydigi Apex 5 (GS Edition)', APEX5_CAPS),
  entry(136, 'k5', 'Flydigi Apex 5 (LZ Edition)', APEX5_CAPS),
  entry(132, 'fp4', 'Flydigi Direwolf 4', DIREWOLF4_CAPS),
  entry(146, 'fp4', 'Flydigi Direwolf 4 (GS Edition)', DIREWOLF4_CAPS),
  entry(147, 'fp4', 'Flydigi Direwolf 4 (JDB Edition)', DIREWOLF4_CAPS),
  entry(148, 'fp4', 'Flydigi Direwolf 4 (Endfield Edition)', DIREWOLF4_CAPS),

  // --- Gen 1: Classic V1 0x05 DInput (Space Station 3 / 4) ---
  entry(84, 'k2', 'Flydigi Apex 4', APEX4_CAPS),
  entry(86, 'k2', 'Flydigi Apex 4 (EVA Edition)', APEX4_CAPS),
  entry(87, 'k2', 'Flydigi Apex 4 (STN Edition)', APEX4_CAPS),
  entry(92, 'k2', "Flydigi Apex 4 (Assassin's Creed)", APEX4_CAPS),
  entry(93, 'k2', 'Flydigi Apex 4 (Collector Edition)', APEX4_CAPS),
  entry(102, 'k2', 'Flydigi Apex 4 (Black Myth: Wukong)', APEX4_CAPS),
  entry(103, 'k2', 'Flydigi Apex 4 (GS Edition)', APEX4_CAPS),
  entry(104, 'k2', 'Flydigi Apex 4 (SRS Edition)', APEX4_CAPS),

  entry(24, 'k1', 'Flydigi Apex 3', APEX3_CAPS),
  entry(26, 'k1', 'Flydigi Apex 3 (AeroSpace)', APEX3_CAPS),
  entry(29, 'k1', 'Flydigi Apex 3 (One Piece)', APEX3_CAPS),

  entry(85, 'f4', 'Flydigi Vader 4 Pro', VADER4_CAPS),
  entry(91, 'f4', "Flydigi Vader 4 Pro (Assassin's Creed)", VADER4_CAPS),
  entry(105, 'f4', 'Flydigi Vader 4 Pro (JL Edition)', VADER4_CAPS),

  entry(28, 'f3', 'Flydigi Vader 3', VADER3_STD_CAPS),
  entry(80, 'f3p', 'Flydigi Vader 3 Pro', VADER3_PRO_CAPS),
  entry(81, 'f3p', 'Flydigi Vader 3 Pro (One Piece)', VADER3_PRO_CAPS),
  entry(88, 'f3p', 'Flydigi Vader 3 Pro (EVA Edition)', VADER3_PRO_CAPS),

  entry(20, 'f1', 'Flydigi Vader 2', VADER2_STD_CAPS),
  entry(21, 'f1', 'Flydigi Vader 2L', VADER2_STD_CAPS),
  entry(22, 'f1p', 'Flydigi Vader 2 Pro', VADER2_PRO_CAPS),
  entry(23, 'f1', 'Flydigi Vader 2 (v2)', VADER2_STD_CAPS),

  entry(25, 'fp1', 'Flydigi Direwolf 2', DIREWOLF2_CAPS),
  entry(30, 'fp1', 'Flydigi Direwolf 2 (Fate)', DIREWOLF2_CAPS),
  entry(31, 'fp1', 'Flydigi Direwolf 2S', DIREWOLF2_CAPS),
  entry(82, 'fp2', 'Flydigi Direwolf 2 (v2)', DIREWOLF2_CAPS),
  entry(83, 'fp2', 'Flydigi Direwolf 2 (Naruto)', DIREWOLF2_CAPS),
  entry(89, 'fp2', 'Flydigi Direwolf 2 Wired', DIREWOLF2_CAPS),
  entry(90, 'fp2', 'Flydigi Direwolf 2 Switch', DIREWOLF2_CAPS),
  entry(94, 'fp2', 'Flydigi Direwolf 2M', DIREWOLF2_CAPS),

  entry(95, 'fp3', 'Flydigi Direwolf 3', DIREWOLF3_CAPS),
  entry(97, 'fp3', 'Flydigi Direwolf 3 (Naruto)', DIREWOLF3_CAPS),

  entry(18, 'apex', 'Flydigi Apex', LEGACY_APEX_CAPS),
  entry(19, 'apex2', 'Flydigi Apex 2', APEX2_CAPS),
  entry(49, 'd1', 'Flydigi Direwolf', DIREWOLF1_CAPS),
  entry(98, 'df1', 'Flydigi Dune Fox', DUNEFOX_CAPS),
];

const DEVICE_CATALOG_BY_ID = new Map<number, DeviceCatalogEntry>(
  DEVICE_CATALOG.map((item) => [item.id, item]),
);

export function lookupDeviceCatalog(deviceId: number): DeviceCatalogEntry | undefined {
  return DEVICE_CATALOG_BY_ID.get(deviceId);
}

export function capabilitiesForDevice(
  deviceId: number,
  protocol?: ControllerProtocolFamily,
  gpa6Features?: number,
): ControllerCapabilities {
  const exact = DEVICE_CATALOG_BY_ID.get(deviceId);
  if (exact) {
    const caps: ControllerCapabilities = {
      ...exact.capabilities,
      protocol: protocol ?? exact.capabilities.protocol,
    };
    if (typeof gpa6Features === 'number' && gpa6Features !== 0 && caps.protocol === 'gpa6') {
      caps.hasGyro = (gpa6Features & (1 << 0)) !== 0 || caps.hasGyro;
      caps.hasRgb = (gpa6Features & (1 << 1)) !== 0 || caps.hasRgb;
      caps.hasScreen = (gpa6Features & (1 << 3)) !== 0;
      caps.hasVcmTriggers = (gpa6Features & (1 << 4)) !== 0;
      caps.hasForceTriggers = caps.hasVcmTriggers || caps.hasForceTriggers;
      caps.hasTriggerRumble = (gpa6Features & (1 << 5)) !== 0 || caps.hasVcmTriggers;
      caps.hasXhaptics = (gpa6Features & (1 << 7)) !== 0 && (gpa6Features & (1 << 4)) !== 0;
    }
    return caps;
  }

  const effectiveProtocol = protocol ?? 'gpa6';
  if (effectiveProtocol === 'v2') {
    return {
      ...APEX5_CAPS,
      hasScreen: false,
      hasForceTriggers: false,
    };
  }
  if (effectiveProtocol === 'classic_v1') {
    return { ...VADER4_CAPS };
  }
  const bits = typeof gpa6Features === 'number' ? gpa6Features : null;
  return {
    ...APEX6_STD_CAPS,
    hasScreen: bits !== null ? (bits & (1 << 3)) !== 0 : false,
    hasVcmTriggers: bits !== null ? (bits & (1 << 4)) !== 0 : false,
    hasForceTriggers: bits !== null ? (bits & (1 << 4)) !== 0 : false,
    hasTriggerRumble: bits !== null ? (bits & (1 << 5)) !== 0 : true,
    hasRgb: bits !== null ? (bits & (1 << 1)) !== 0 : true,
    hasXhaptics: bits !== null ? (bits & (1 << 7)) !== 0 : false,
    supportsOtaFlash: false,
  };
}

export const PREVIEW_CONTROLLER_MODELS: PreviewControllerModel[] = [
  {
    deviceId: 150,
    deviceCode: 'k6',
    modelName: 'Flydigi Apex 6 Pro',
    shortName: 'Apex 6 Pro',
    watermark: 'K6 · 150',
    protocol: 'gpa6',
    protocolLabel: 'GPA6 · SS5',
    capabilities: APEX6_PRO_CAPS,
  },
  {
    deviceId: 130,
    deviceCode: 'f5',
    modelName: 'Flydigi Vader 5 Pro',
    shortName: 'Vader 5 Pro',
    watermark: 'F5 · 130',
    protocol: 'gpa6',
    protocolLabel: 'GPA6 · SS5',
    capabilities: VADER5_CAPS,
  },
  {
    deviceId: 128,
    deviceCode: 'k5',
    modelName: 'Flydigi Apex 5',
    shortName: 'Apex 5',
    watermark: 'K5 · 128',
    protocol: 'v2',
    protocolLabel: 'V2 · SS4',
    capabilities: APEX5_CAPS,
  },
  {
    deviceId: 132,
    deviceCode: 'fp4',
    modelName: 'Flydigi Direwolf 4',
    shortName: 'Direwolf 4',
    watermark: 'FP4 · 132',
    protocol: 'v2',
    protocolLabel: 'V2 · SS4',
    capabilities: DIREWOLF4_CAPS,
  },
  {
    deviceId: 84,
    deviceCode: 'k2',
    modelName: 'Flydigi Apex 4',
    shortName: 'Apex 4',
    watermark: 'K2 · 084',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: APEX4_CAPS,
  },
  {
    deviceId: 24,
    deviceCode: 'k1',
    modelName: 'Flydigi Apex 3',
    shortName: 'Apex 3',
    watermark: 'K1 · 024',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: APEX3_CAPS,
  },
  {
    deviceId: 85,
    deviceCode: 'f4',
    modelName: 'Flydigi Vader 4 Pro',
    shortName: 'Vader 4 Pro',
    watermark: 'F4 · 085',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: VADER4_CAPS,
  },
  {
    deviceId: 80,
    deviceCode: 'f3p',
    modelName: 'Flydigi Vader 3 Pro',
    shortName: 'Vader 3 Pro',
    watermark: 'F3P · 080',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: VADER3_PRO_CAPS,
  },
  {
    deviceId: 28,
    deviceCode: 'f3',
    modelName: 'Flydigi Vader 3',
    shortName: 'Vader 3',
    watermark: 'F3 · 028',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: VADER3_STD_CAPS,
  },
  {
    deviceId: 95,
    deviceCode: 'fp3',
    modelName: 'Flydigi Direwolf 3',
    shortName: 'Direwolf 3',
    watermark: 'FP3 · 095',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: DIREWOLF3_CAPS,
  },
  {
    deviceId: 82,
    deviceCode: 'fp2',
    modelName: 'Flydigi Direwolf 2',
    shortName: 'Direwolf 2',
    watermark: 'FP2 · 082',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: DIREWOLF2_CAPS,
  },
  {
    deviceId: 98,
    deviceCode: 'df1',
    modelName: 'Flydigi Dune Fox',
    shortName: 'Dune Fox',
    watermark: 'DF1 · 098',
    protocol: 'classic_v1',
    protocolLabel: 'Classic V1 · SS3/4',
    capabilities: DUNEFOX_CAPS,
  },
];

export function capabilitiesForDeviceId(deviceId: number): ControllerCapabilities {
  const exact = DEVICE_CATALOG_BY_ID.get(deviceId);
  if (exact) return exact.capabilities;
  return APEX6_PRO_CAPS;
}

export function resolveControllerCapabilities(
  ctrl: ControllerSummary | null | undefined,
  modelOverrideId?: number | null,
): ControllerCapabilities {
  if (typeof modelOverrideId === 'number') {
    return capabilitiesForDeviceId(modelOverrideId);
  }
  if (ctrl?.capabilities) {
    return ctrl.capabilities;
  }
  if (ctrl && typeof ctrl.deviceId === 'number') {
    return capabilitiesForDeviceId(ctrl.deviceId);
  }
  return APEX6_PRO_CAPS;
}

export function formatProtocolBadge(protocol: ControllerProtocolFamily | string | undefined): string {
  switch (protocol) {
    case 'gpa6':
      return 'GPA6 · SS5';
    case 'v2':
      return 'V2 · SS4';
    case 'classic_v1':
      return 'Classic V1 · SS3/4';
    default:
      return 'GPA6 · SS5';
  }
}
