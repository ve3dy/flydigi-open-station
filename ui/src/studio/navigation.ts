import type React from 'react';
import {
  ControllerFaceGlyph,
  ControlsDialGlyph,
  HapticsPulseGlyph,
  HardwareSettingsGlyph,
  ProfileSlotsGlyph,
  SmartScreenGlyph,
} from '../components/FeatureGlyphs';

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
