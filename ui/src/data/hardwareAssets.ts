import type { ControllerSummary, DockSummary } from '../types/api';
import type { EditionThemeId } from './editionThemes';

export interface ControllerAssetPack {
  id: number;
  family: string;
  title: string;
  edition: string | null;
  watermark?: string;
  /** High-resolution transparent studio render for hero showcase and switcher thumbnails. */
  hero: string;
  /** Canonical orthographic front render aligned to ButtonsStudio hotspot percentages. */
  front: string;
  /** Canonical orthographic rear render aligned to ButtonsStudio hotspot percentages. */
  back: string;
  /** Subtle ambient glow tint matched to the official hardware finish (used softly behind the product render only). */
  stageGlow: string;
}

export interface DockAssetPack {
  deviceType: number;
  title: string;
  edition: string | null;
  image: string;
  stageGlow: string;
}

/**
 * Official Flydigi transparent product renders keyed by hardware `deviceId`.
 * `hero` uses high-resolution studio renders from Flydigi's official press kit / Space Station 5 HD assets.
 * `front` / `back` share Flydigi's canonical 492x340 (or 2x 984x680) orthographic framing for ButtonsStudio hotspots.
 */
const CONTROLLER_CATALOG: Record<number, ControllerAssetPack> = {
  149: {
    id: 149,
    family: 'k6',
    title: 'Flydigi Apex 6',
    edition: 'Standard Edition',
    hero: '/hardware/flydigi/k6/149/hero.png',
    front: '/hardware/flydigi/k6/149/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(180, 194, 214, 0.14)',
  },
  150: {
    id: 150,
    family: 'k6',
    title: 'Flydigi Apex 6 Pro',
    edition: 'Pro Edition',
    hero: '/hardware/flydigi/k6/150/hero.png',
    front: '/hardware/flydigi/k6/150/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(0, 184, 252, 0.12)',
  },
  152: {
    id: 152,
    family: 'k6',
    title: 'Flydigi Apex 6 Pro',
    edition: 'Phantom Blade Zero',
    hero: '/hardware/flydigi/k6/152/hero.png',
    front: '/hardware/flydigi/k6/152/front.png',
    back: '/hardware/flydigi/k6/152/back.png',
    stageGlow: 'rgba(218, 62, 62, 0.14)',
  },
  153: {
    id: 153,
    family: 'k6',
    title: 'Flydigi Apex 6 Pro',
    edition: 'Zenless Zone Zero',
    hero: '/hardware/flydigi/k6/153/hero.png',
    front: '/hardware/flydigi/k6/153/front.png',
    back: '/hardware/flydigi/k6/153/back.png',
    stageGlow: 'rgba(244, 79, 146, 0.16)',
  },
  154: {
    id: 154,
    family: 'k6',
    title: 'Flydigi Apex 6 Pro',
    edition: 'Honkai: Star Rail Phainon',
    hero: '/hardware/flydigi/k6/154/hero.png',
    front: '/hardware/flydigi/k6/154/front.png',
    back: '/hardware/flydigi/k6/154/back.png',
    stageGlow: 'rgba(56, 152, 236, 0.15)',
  },
  155: {
    id: 155,
    family: 'k6',
    title: 'Flydigi Apex 6',
    edition: 'Arknights: Endfield Camille',
    hero: '/hardware/flydigi/k6/155/hero.png',
    front: '/hardware/flydigi/k6/155/front.png',
    back: '/hardware/flydigi/k6/155/back.png',
    stageGlow: 'rgba(234, 179, 8, 0.13)',
  },
  156: {
    id: 156,
    family: 'k6',
    title: 'Flydigi Apex 6',
    edition: 'Arknights: Endfield Arcane',
    hero: '/hardware/flydigi/k6/156/hero.png',
    front: '/hardware/flydigi/k6/156/front.png',
    back: '/hardware/flydigi/k6/156/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  157: {
    id: 157,
    family: 'k6',
    title: 'Flydigi Apex 6 Pro',
    edition: 'EVA Ayanami Rei',
    hero: '/hardware/flydigi/k6/157/hero.png',
    front: '/hardware/flydigi/k6/157/front.png',
    back: '/hardware/flydigi/k6/157/back.png',
    stageGlow: 'rgba(96, 165, 250, 0.15)',
  },
  130: {
    id: 130,
    family: 'f5',
    title: 'Flydigi Vader 5 Pro',
    edition: 'Pro Edition',
    hero: '/hardware/flydigi/f5/130/hero.png',
    front: '/hardware/flydigi/f5/130/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  144: {
    id: 144,
    family: 'f5',
    title: 'Flydigi Vader 5',
    edition: 'Dragon Ball Z',
    watermark: 'F5 · 144',
    hero: '/hardware/flydigi/f5/144/front.png',
    front: '/hardware/flydigi/f5/144/front.png',
    back: '/hardware/flydigi/f5/144/back.png',
    stageGlow: 'rgba(249, 115, 22, 0.15)',
  },
  145: {
    id: 145,
    family: 'f5',
    title: 'Flydigi Vader 5',
    edition: 'Honkai: Elysia',
    watermark: 'F5 · 145',
    hero: '/hardware/flydigi/f5/145/front.png',
    front: '/hardware/flydigi/f5/145/front.png',
    back: '/hardware/flydigi/f5/145/back.png',
    stageGlow: 'rgba(244, 114, 182, 0.15)',
  },
  // Gen 2: V2 Numbered Report 0x03 (Space Station 4)
  128: {
    id: 128,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'Standard',
    watermark: 'K5 · 128',
    hero: '/hardware/flydigi/k5/128/front.png',
    front: '/hardware/flydigi/k5/128/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(59, 130, 246, 0.14)',
  },
  129: {
    id: 129,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'EVA Edition',
    watermark: 'K5 · 129',
    hero: '/hardware/flydigi/k5/129/front.png',
    front: '/hardware/flydigi/k5/129/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(239, 68, 68, 0.15)',
  },
  133: {
    id: 133,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'MM Edition',
    watermark: 'K5 · 133',
    hero: '/hardware/flydigi/k5/133/front.png',
    front: '/hardware/flydigi/k5/133/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  134: {
    id: 134,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'SRS Edition',
    watermark: 'K5 · 134',
    hero: '/hardware/flydigi/k5/134/front.png',
    front: '/hardware/flydigi/k5/134/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(168, 85, 247, 0.14)',
  },
  135: {
    id: 135,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'GS Edition',
    watermark: 'K5 · 135',
    hero: '/hardware/flydigi/k5/135/front.png',
    front: '/hardware/flydigi/k5/135/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  136: {
    id: 136,
    family: 'k5',
    title: 'Flydigi Apex 5',
    edition: 'LZ Edition',
    watermark: 'K5 · 136',
    hero: '/hardware/flydigi/k5/136/front.png',
    front: '/hardware/flydigi/k5/136/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  132: {
    id: 132,
    family: 'fp4',
    title: 'Flydigi Direwolf 4',
    edition: 'Standard',
    watermark: 'FP4 · 132',
    hero: '/hardware/flydigi/fp4/132/front.png',
    front: '/hardware/flydigi/fp4/132/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(59, 130, 246, 0.12)',
  },
  146: {
    id: 146,
    family: 'fp4',
    title: 'Flydigi Direwolf 4',
    edition: 'GS Edition',
    watermark: 'FP4 · 146',
    hero: '/hardware/flydigi/fp4/146/front.png',
    front: '/hardware/flydigi/fp4/146/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.13)',
  },
  147: {
    id: 147,
    family: 'fp4',
    title: 'Flydigi Direwolf 4',
    edition: 'JDB Edition',
    watermark: 'FP4 · 147',
    hero: '/hardware/flydigi/fp4/147/front.png',
    front: '/hardware/flydigi/fp4/147/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(234, 179, 8, 0.13)',
  },
  148: {
    id: 148,
    family: 'fp4',
    title: 'Flydigi Direwolf 4',
    edition: 'Endfield Edition',
    watermark: 'FP4 · 148',
    hero: '/hardware/flydigi/fp4/148/front.png',
    front: '/hardware/flydigi/fp4/148/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(234, 179, 8, 0.13)',
  },
  // Gen 1: Classic V1 0x05 DInput (Space Station 3 / 4)
  84: {
    id: 84,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'ForceAdapt',
    watermark: 'K2 · 084',
    hero: '/hardware/flydigi/k2/84/front.png',
    front: '/hardware/flydigi/k2/84/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  86: {
    id: 86,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'EVA Edition',
    watermark: 'K2 · 086',
    hero: '/hardware/flydigi/k2/86/front.png',
    front: '/hardware/flydigi/k2/86/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(239, 68, 68, 0.15)',
  },
  87: {
    id: 87,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'STN Edition',
    watermark: 'K2 · 087',
    hero: '/hardware/flydigi/k2/87/front.png',
    front: '/hardware/flydigi/k2/87/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  92: {
    id: 92,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: "Assassin's Creed",
    watermark: 'K2 · 092',
    hero: '/hardware/flydigi/k2/92/front.png',
    front: '/hardware/flydigi/k2/92/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(180, 160, 130, 0.14)',
  },
  93: {
    id: 93,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'Collector Edition',
    watermark: 'K2 · 093',
    hero: '/hardware/flydigi/k2/93/front.png',
    front: '/hardware/flydigi/k2/93/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  102: {
    id: 102,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'Black Myth: Wukong',
    watermark: 'K2 · 102',
    hero: '/hardware/flydigi/k2/102/front.png',
    front: '/hardware/flydigi/k2/102/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(217, 179, 102, 0.16)',
  },
  103: {
    id: 103,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'GS Edition',
    watermark: 'K2 · 103',
    hero: '/hardware/flydigi/k2/103/front.png',
    front: '/hardware/flydigi/k2/103/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  104: {
    id: 104,
    family: 'k2',
    title: 'Flydigi Apex 4',
    edition: 'SRS Edition',
    watermark: 'K2 · 104',
    hero: '/hardware/flydigi/k2/104/front.png',
    front: '/hardware/flydigi/k2/104/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(168, 85, 247, 0.14)',
  },
  24: {
    id: 24,
    family: 'k1',
    title: 'Flydigi Apex 3',
    edition: 'Classic V1',
    watermark: 'K1 · 024',
    hero: '/hardware/flydigi/k1/24/front.png',
    front: '/hardware/flydigi/k1/24/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.13)',
  },
  26: {
    id: 26,
    family: 'k1',
    title: 'Flydigi Apex 3',
    edition: 'AeroSpace',
    watermark: 'K1 · 026',
    hero: '/hardware/flydigi/k1/26/front.png',
    front: '/hardware/flydigi/k1/26/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.15)',
  },
  29: {
    id: 29,
    family: 'k1',
    title: 'Flydigi Apex 3',
    edition: 'One Piece',
    watermark: 'K1 · 029',
    hero: '/hardware/flydigi/k1/29/front.png',
    front: '/hardware/flydigi/k1/29/front.png',
    back: '/hardware/flydigi/k6/150/back.png',
    stageGlow: 'rgba(220, 38, 38, 0.15)',
  },
  85: {
    id: 85,
    family: 'f4',
    title: 'Flydigi Vader 4 Pro',
    edition: 'Pro Edition',
    watermark: 'F4 · 085',
    hero: '/hardware/flydigi/f4/85/front.png',
    front: '/hardware/flydigi/f4/85/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  91: {
    id: 91,
    family: 'f4',
    title: 'Flydigi Vader 4 Pro',
    edition: "Assassin's Creed",
    watermark: 'F4 · 091',
    hero: '/hardware/flydigi/f4/91/front.png',
    front: '/hardware/flydigi/f4/91/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(217, 179, 102, 0.14)',
  },
  105: {
    id: 105,
    family: 'f4',
    title: 'Flydigi Vader 4 Pro',
    edition: 'JL Edition',
    watermark: 'F4 · 105',
    hero: '/hardware/flydigi/f4/85/front.png',
    front: '/hardware/flydigi/f4/85/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  28: {
    id: 28,
    family: 'f3',
    title: 'Flydigi Vader 3',
    edition: 'Standard',
    watermark: 'F3 · 028',
    hero: '/hardware/flydigi/f3/28/front.png',
    front: '/hardware/flydigi/f3/28/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  80: {
    id: 80,
    family: 'f3p',
    title: 'Flydigi Vader 3 Pro',
    edition: 'Pro Edition',
    watermark: 'F3P · 080',
    hero: '/hardware/flydigi/f3p/80/front.png',
    front: '/hardware/flydigi/f3p/80/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(59, 130, 246, 0.14)',
  },
  81: {
    id: 81,
    family: 'f3p',
    title: 'Flydigi Vader 3 Pro',
    edition: 'One Piece',
    watermark: 'F3P · 081',
    hero: '/hardware/flydigi/f3p/81/front.png',
    front: '/hardware/flydigi/f3p/81/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(234, 179, 8, 0.14)',
  },
  88: {
    id: 88,
    family: 'f3p',
    title: 'Flydigi Vader 3 Pro',
    edition: 'EVA Edition',
    watermark: 'F3P · 088',
    hero: '/hardware/flydigi/f3p/88/front.png',
    front: '/hardware/flydigi/f3p/88/front.png',
    back: '/hardware/flydigi/f5/130/back.png',
    stageGlow: 'rgba(220, 38, 38, 0.15)',
  },
  95: {
    id: 95,
    family: 'fp3',
    title: 'Flydigi Direwolf 3',
    edition: 'Standard',
    watermark: 'FP3 · 095',
    hero: '/hardware/flydigi/fp3/95/front.png',
    front: '/hardware/flydigi/fp3/95/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(148, 163, 184, 0.12)',
  },
  97: {
    id: 97,
    family: 'fp3',
    title: 'Flydigi Direwolf 3',
    edition: 'Naruto Edition',
    watermark: 'FP3 · 097',
    hero: '/hardware/flydigi/fp3/97/front.png',
    front: '/hardware/flydigi/fp3/97/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(249, 115, 22, 0.14)',
  },
  82: {
    id: 82,
    family: 'fp2',
    title: 'Flydigi Direwolf 2',
    edition: 'Standard',
    watermark: 'FP2 · 082',
    hero: '/hardware/flydigi/fp2/82/front.png',
    front: '/hardware/flydigi/fp2/82/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(59, 130, 246, 0.12)',
  },
  83: {
    id: 83,
    family: 'fp2',
    title: 'Flydigi Direwolf 2',
    edition: 'Naruto Edition',
    watermark: 'FP2 · 083',
    hero: '/hardware/flydigi/fp2/83/front.png',
    front: '/hardware/flydigi/fp2/83/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(249, 115, 22, 0.14)',
  },
  98: {
    id: 98,
    family: 'df1',
    title: 'Flydigi Dune Fox',
    edition: 'Standard',
    watermark: 'DF1 · 098',
    hero: '/hardware/flydigi/df1/98/front.png',
    front: '/hardware/flydigi/df1/98/front.png',
    back: '/hardware/flydigi/k6/149/back.png',
    stageGlow: 'rgba(180, 160, 130, 0.13)',
  },
};

const DOCK_CATALOG: Record<number, DockAssetPack> = {
  0: {
    deviceType: 0,
    title: 'Flydigi CD2 Dock',
    edition: 'CD2 Pro',
    image: '/hardware/flydigi/cd2/0.png',
    stageGlow: 'rgba(180, 194, 214, 0.12)',
  },
  1: {
    deviceType: 1,
    title: 'Flydigi CD2 Dock',
    edition: 'EVA Edition',
    image: '/hardware/flydigi/cd2/1.png',
    stageGlow: 'rgba(239, 68, 68, 0.13)',
  },
  2: {
    deviceType: 2,
    title: 'Flydigi CD2 Dock',
    edition: 'Castorice Edition',
    image: '/hardware/flydigi/cd2/2.png',
    stageGlow: 'rgba(148, 163, 184, 0.14)',
  },
  3: {
    deviceType: 3,
    title: 'Flydigi CD2 Dock',
    edition: 'Skirk Edition',
    image: '/hardware/flydigi/cd2/3.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  4: {
    deviceType: 4,
    title: 'Flydigi CD2 Dock',
    edition: 'Elysia Edition',
    image: '/hardware/flydigi/cd2/4.png',
    stageGlow: 'rgba(244, 114, 182, 0.14)',
  },
  5: {
    deviceType: 5,
    title: 'Flydigi CD2 Dock',
    edition: 'Phantom Blade Zero',
    image: '/hardware/flydigi/cd2/5.png',
    stageGlow: 'rgba(218, 62, 62, 0.14)',
  },
  6: {
    deviceType: 6,
    title: 'Flydigi CD2 Dock',
    edition: 'Honkai: Star Rail Phainon',
    image: '/hardware/flydigi/cd2/6.png',
    stageGlow: 'rgba(56, 152, 236, 0.14)',
  },
  7: {
    deviceType: 7,
    title: 'Flydigi CD2 Dock',
    edition: 'Zenless Zone Zero',
    image: '/hardware/flydigi/cd2/7.png',
    stageGlow: 'rgba(244, 79, 146, 0.16)',
  },
  8: {
    deviceType: 8,
    title: 'Flydigi CD2 Dock',
    edition: 'Arknights: Endfield Arcane',
    image: '/hardware/flydigi/cd2/8.png',
    stageGlow: 'rgba(56, 189, 248, 0.14)',
  },
  9: {
    deviceType: 9,
    title: 'Flydigi CD2 Dock',
    edition: 'Arknights: Endfield Camille',
    image: '/hardware/flydigi/cd2/9.png',
    stageGlow: 'rgba(234, 179, 8, 0.13)',
  },
  10: {
    deviceType: 10,
    title: 'Flydigi CD2 Dock',
    edition: 'EVA Ayanami Rei',
    image: '/hardware/flydigi/cd2/10.png',
    stageGlow: 'rgba(96, 165, 250, 0.15)',
  },
};

function inferDockDeviceTypeFromText(label: string | null | undefined): number | null {
  if (!label) return null;
  const s = label.toLowerCase();
  if (s.includes('zenless') || s.includes('zzz')) return 7;
  if (s.includes('phantom blade')) return 5;
  if (s.includes('phainon')) return 6;
  if (s.includes('arcane')) return 8;
  if (s.includes('camille')) return 9;
  if (s.includes('ayanami') || s.includes('rei')) return 10;
  if (s.includes('eva')) return 1;
  if (s.includes('castorice')) return 2;
  if (s.includes('skirk')) return 3;
  if (s.includes('elysia')) return 4;
  if (s.includes('cd2 pro')) return 0;
  return null;
}

const EDITION_CONTROLLER_ID: Record<EditionThemeId, number> = {
  zzz: 153,
  pbz: 152,
  phainon: 154,
  'endfield-camille': 155,
  'endfield-arcane': 156,
  eva: 157,
  standard: 150,
};

const EDITION_DOCK_TYPE: Record<EditionThemeId, number> = {
  zzz: 7,
  pbz: 5,
  phainon: 6,
  'endfield-camille': 9,
  'endfield-arcane': 8,
  eva: 10,
  standard: 0,
};

export function resolveControllerAssets(
  ctrl: ControllerSummary | null | undefined,
  editionOverride?: EditionThemeId | null,
  modelOverrideId?: number | null,
): ControllerAssetPack {
  if (typeof modelOverrideId === 'number' && CONTROLLER_CATALOG[modelOverrideId]) {
    return CONTROLLER_CATALOG[modelOverrideId];
  }
  if (editionOverride && CONTROLLER_CATALOG[EDITION_CONTROLLER_ID[editionOverride]]) {
    return CONTROLLER_CATALOG[EDITION_CONTROLLER_ID[editionOverride]];
  }
  if (ctrl && typeof ctrl.deviceId === 'number' && CONTROLLER_CATALOG[ctrl.deviceId]) {
    return CONTROLLER_CATALOG[ctrl.deviceId];
  }
  const code = ctrl?.deviceCode?.toLowerCase();
  if (code === 'f5') return CONTROLLER_CATALOG[130];
  if (code === 'k5') return CONTROLLER_CATALOG[128];
  if (code === 'fp4') return CONTROLLER_CATALOG[132];
  if (code === 'k2') return CONTROLLER_CATALOG[84];
  if (code === 'k1') return CONTROLLER_CATALOG[24];
  if (code === 'f4') return CONTROLLER_CATALOG[85];
  if (code === 'f3') return CONTROLLER_CATALOG[28];
  if (code === 'f3p' || code === 'f1' || code === 'f1p') {
    return CONTROLLER_CATALOG[80];
  }
  if (code === 'fp3') return CONTROLLER_CATALOG[95];
  if (code === 'fp2' || code === 'fp1' || code === 'd1') {
    return CONTROLLER_CATALOG[82];
  }
  if (code === 'df1') return CONTROLLER_CATALOG[98];
  if (ctrl?.modelName) {
    return {
      ...CONTROLLER_CATALOG[130],
      id: ctrl.deviceId ?? 130,
      family: code ?? 'f5',
      title: ctrl.modelName,
      edition: null,
      watermark: `${(code ?? 'FD').toUpperCase()} · ${String(ctrl.deviceId ?? 0).padStart(3, '0')}`,
    };
  }
  return CONTROLLER_CATALOG[150];
}

export function resolveDockAssets(
  dock: DockSummary | null | undefined,
  editionOverride?: EditionThemeId | null,
): DockAssetPack {
  if (editionOverride && DOCK_CATALOG[EDITION_DOCK_TYPE[editionOverride]]) {
    return DOCK_CATALOG[EDITION_DOCK_TYPE[editionOverride]];
  }
  if (dock && typeof dock.deviceType === 'number' && DOCK_CATALOG[dock.deviceType]) {
    return DOCK_CATALOG[dock.deviceType];
  }
  const inferred = inferDockDeviceTypeFromText(dock?.variantName ?? dock?.firmwareVersion);
  if (inferred !== null && DOCK_CATALOG[inferred]) {
    return DOCK_CATALOG[inferred];
  }
  return DOCK_CATALOG[0];
}
