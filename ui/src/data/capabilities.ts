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

const APEX6_PRO_CAPS: ControllerCapabilities = {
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

const APEX6_STD_CAPS: ControllerCapabilities = {
  ...APEX6_PRO_CAPS,
  hasXhaptics: false,
};

const VADER5_CAPS: ControllerCapabilities = {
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
  supportsOtaFlash: true,
  batteryStepPercent: 20,
};

const APEX5_CAPS: ControllerCapabilities = {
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
  hasLmrmBumpers: false,
  paddleCount: 4,
  slotCount: 4,
  layerCount: 4,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 20,
};

const DIREWOLF4_CAPS: ControllerCapabilities = {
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
  layerCount: 4,
  supportsTakeover: false,
  supportsOtaFlash: false,
  batteryStepPercent: 20,
};

const APEX4_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'apex4',
  hasScreen: true,
  hasVcmTriggers: false,
  hasForceTriggers: true,
  hasTriggerRumble: true,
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

const APEX3_CAPS: ControllerCapabilities = {
  ...APEX4_CAPS,
  family: 'apex3',
};

const VADER4_CAPS: ControllerCapabilities = {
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

const VADER3_PRO_CAPS: ControllerCapabilities = {
  ...VADER4_CAPS,
  family: 'vader3',
};

const DIREWOLF3_CAPS: ControllerCapabilities = {
  protocol: 'classic_v1',
  family: 'direwolf3',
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

const DUNEFOX_CAPS: ControllerCapabilities = {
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
  const preview = PREVIEW_CONTROLLER_MODELS.find((m) => m.deviceId === deviceId);
  if (preview) return preview.capabilities;
  if (deviceId === 149 || deviceId === 155 || deviceId === 156) return APEX6_STD_CAPS;
  if (deviceId >= 149 && deviceId <= 157) return APEX6_PRO_CAPS;
  if (deviceId === 130 || deviceId === 144 || deviceId === 145) return VADER5_CAPS;
  if (deviceId === 128 || deviceId === 129 || (deviceId >= 133 && deviceId <= 136)) return APEX5_CAPS;
  if (deviceId === 132 || (deviceId >= 146 && deviceId <= 148)) return DIREWOLF4_CAPS;
  if ([84, 86, 87, 92, 93, 102, 103, 104].includes(deviceId)) return APEX4_CAPS;
  if ([24, 26, 29].includes(deviceId)) return APEX3_CAPS;
  if ([85, 91, 105].includes(deviceId)) return VADER4_CAPS;
  if ([28, 80, 81, 88].includes(deviceId)) return VADER3_PRO_CAPS;
  if ([25, 30, 31, 49, 82, 83, 89, 90, 94, 95, 97].includes(deviceId)) return DIREWOLF3_CAPS;
  if (deviceId === 98) return DUNEFOX_CAPS;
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
