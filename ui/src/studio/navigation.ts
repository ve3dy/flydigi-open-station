import type React from 'react';
import {
  ControllerFaceGlyph,
  ControlsDialGlyph,
  HapticsPulseGlyph,
  HardwareSettingsGlyph,
  ProfileSlotsGlyph,
  SmartScreenGlyph,
} from '../components/FeatureGlyphs';
import type { ControllerCapabilities } from '../types/api';

export type DeviceRoute = 'home' | 'apex6' | 'dock';
export type ApexSection = 'buttons' | 'controls' | 'haptics' | 'lcd' | 'profiles' | 'settings';
export type ToastTone = 'info' | 'ok' | 'warn' | 'err';

export const APEX_NAV: Array<{
  id: ApexSection;
  label: string;
  icon: React.ComponentType<{ size?: number; active?: boolean }>;
}> = [
  { id: 'buttons', label: 'Buttons', icon: ControllerFaceGlyph },
  { id: 'controls', label: 'Controls', icon: ControlsDialGlyph },
  { id: 'haptics', label: 'Haptics & RGB', icon: HapticsPulseGlyph },
  { id: 'lcd', label: 'LCD screen', icon: SmartScreenGlyph },
  { id: 'profiles', label: 'Profiles', icon: ProfileSlotsGlyph },
  { id: 'settings', label: 'Settings', icon: HardwareSettingsGlyph },
];

export const SUB_TABS: Partial<Record<ApexSection, Array<{ id: string; label: string }>>> = {
  controls: [
    { id: 'sticks', label: 'Sticks' },
    { id: 'triggers', label: 'Triggers & VCM' },
    { id: 'gyro', label: 'Gyro & motion' },
  ],
  haptics: [
    { id: 'lighting', label: 'RGB & vibration' },
    { id: 'xhaptics', label: 'X-Haptics audio' },
  ],
  profiles: [
    { id: 'slots', label: 'Slots & backups' },
    { id: 'macros', label: 'Macros' },
  ],
  settings: [
    { id: 'general', label: 'General' },
    { id: 'tester', label: 'Input tester' },
    { id: 'firmware', label: 'Firmware' },
  ],
};

export const DEFAULT_SUB_TABS: Record<string, string> = {
  controls: 'sticks',
  haptics: 'lighting',
  profiles: 'slots',
  settings: 'general',
};

export function getApexNavForCapabilities(caps?: ControllerCapabilities | null) {
  if (!caps) return APEX_NAV;
  return APEX_NAV.filter((item) => {
    if (item.id === 'lcd' && !caps.hasScreen) return false;
    return true;
  }).map((item) => {
    if (item.id === 'haptics' && !caps.hasRgb && !caps.hasXhaptics) {
      return { ...item, label: 'Vibration' };
    }
    return item;
  });
}

export function getSubTabsForCapabilities(
  section: ApexSection,
  caps?: ControllerCapabilities | null,
): Array<{ id: string; label: string }> {
  const base = SUB_TABS[section] ?? [];
  if (!caps) return base;
  if (section === 'controls') {
    return base
      .filter((t) => (t.id === 'gyro' ? caps.hasGyro : true))
      .map((t) => {
        if (t.id !== 'triggers') return t;
        if (caps.hasVcmTriggers) return { ...t, label: 'Triggers & VCM' };
        if (caps.hasForceTriggers) return { ...t, label: 'ForceAdapt triggers' };
        return { ...t, label: 'Triggers' };
      });
  }
  if (section === 'haptics') {
    return base
      .filter((t) => (t.id === 'xhaptics' ? caps.hasXhaptics : true))
      .map((t) => {
        if (t.id === 'lighting' && !caps.hasRgb) {
          return { ...t, label: 'Vibration' };
        }
        return t;
      });
  }
  return base;
}
