import type { ControllerSummary, DockSummary } from '../types/api';

export type EditionThemeId =
  | 'zzz'
  | 'pbz'
  | 'phainon'
  | 'endfield-camille'
  | 'endfield-arcane'
  | 'eva'
  | 'standard';

export interface EditionThemeMeta {
  id: EditionThemeId;
  label: string;
  controllerWatermark: string;
  dockWatermark: string;
  themeColor: string;
  accentHex: string;
}

export const EDITION_THEMES: Record<EditionThemeId, EditionThemeMeta> = {
  zzz: {
    id: 'zzz',
    label: 'Zenless Zone Zero',
    controllerWatermark: 'K6 · 153',
    dockWatermark: 'CD2 · 07',
    themeColor: '#f6eef2',
    accentHex: '#c81856',
  },
  pbz: {
    id: 'pbz',
    label: 'Phantom Blade Zero',
    controllerWatermark: 'K6 · 152',
    dockWatermark: 'CD2 · 05',
    themeColor: '#f5f1ee',
    accentHex: '#b91c1c',
  },
  phainon: {
    id: 'phainon',
    label: 'Honkai: Star Rail Phainon',
    controllerWatermark: 'K6 · 154',
    dockWatermark: 'CD2 · 06',
    themeColor: '#eff4fa',
    accentHex: '#1459b3',
  },
  'endfield-camille': {
    id: 'endfield-camille',
    label: 'Arknights: Endfield Camille',
    controllerWatermark: 'K6 · 155',
    dockWatermark: 'CD2 · 09',
    themeColor: '#f6f3ea',
    accentHex: '#9a5b04',
  },
  'endfield-arcane': {
    id: 'endfield-arcane',
    label: 'Arknights: Endfield Arcane',
    controllerWatermark: 'K6 · 156',
    dockWatermark: 'CD2 · 08',
    themeColor: '#edf4f8',
    accentHex: '#0369a1',
  },
  eva: {
    id: 'eva',
    label: 'EVA Ayanami Rei',
    controllerWatermark: 'K6 · 157',
    dockWatermark: 'CD2 · 10',
    themeColor: '#eef2fa',
    accentHex: '#254edb',
  },
  standard: {
    id: 'standard',
    label: 'Flydigi Open Station',
    controllerWatermark: 'K6 · 150',
    dockWatermark: 'CD2 · 00',
    themeColor: '#f2f4f7',
    accentHex: '#0b5fd7',
  },
};

function resolveEditionFromHint(raw: string): EditionThemeMeta | null {
  const hint = raw.toLowerCase();
  if (hint.includes('zenless') || hint.includes('zzz')) return EDITION_THEMES.zzz;
  if (hint.includes('phantom')) return EDITION_THEMES.pbz;
  if (hint.includes('phainon')) return EDITION_THEMES.phainon;
  if (hint.includes('camille')) return EDITION_THEMES['endfield-camille'];
  if (hint.includes('arcane')) return EDITION_THEMES['endfield-arcane'];
  if (hint.includes('eva') || hint.includes('rei')) return EDITION_THEMES.eva;
  return null;
}

export function resolveControllerEdition(
  ctrl: ControllerSummary | null | undefined,
): EditionThemeMeta {
  const id = ctrl?.deviceId;
  if (id === 153) return EDITION_THEMES.zzz;
  if (id === 152) return EDITION_THEMES.pbz;
  if (id === 154) return EDITION_THEMES.phainon;
  if (id === 155) return EDITION_THEMES['endfield-camille'];
  if (id === 156) return EDITION_THEMES['endfield-arcane'];
  if (id === 157) return EDITION_THEMES.eva;

  const hinted = resolveEditionFromHint(`${ctrl?.modelName ?? ''} ${ctrl?.name ?? ''}`);
  return hinted ?? EDITION_THEMES.standard;
}

export function resolveDockEdition(
  dock: DockSummary | null | undefined,
): EditionThemeMeta {
  const dockType = dock?.deviceType;
  if (dockType === 7) return EDITION_THEMES.zzz;
  if (dockType === 5) return EDITION_THEMES.pbz;
  if (dockType === 6) return EDITION_THEMES.phainon;
  if (dockType === 9) return EDITION_THEMES['endfield-camille'];
  if (dockType === 8) return EDITION_THEMES['endfield-arcane'];
  if (dockType === 10 || dockType === 1) return EDITION_THEMES.eva;

  const hinted = resolveEditionFromHint(
    `${dock?.variantName ?? ''} ${dock?.firmwareVersion ?? ''}`,
  );
  return hinted ?? EDITION_THEMES.standard;
}

export function resolveEditionTheme(
  ctrl: ControllerSummary | null | undefined,
  dock: DockSummary | null | undefined,
  activeDevice: 'apex6' | 'dock' = 'apex6',
): EditionThemeMeta {
  return activeDevice === 'dock'
    ? resolveDockEdition(dock)
    : resolveControllerEdition(ctrl);
}
