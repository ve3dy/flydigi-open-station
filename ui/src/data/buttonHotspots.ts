import type { ControllerCapabilities } from '../types/api';

export interface HotspotDef {
  id: string;
  view: 'front' | 'back';
  /** Percentage of the canonical 492x340 (or 984x680) official Flydigi render. */
  pinX: number;
  pinY: number;
  labelX?: number;
  labelY?: number;
  shortName: string;
}

type PinCoords = Record<string, readonly [number, number]>;

interface HotspotTemplate {
  id: string;
  view: 'front' | 'back';
  labelX?: number;
  labelY?: number;
  shortName: string;
}

const HOTSPOT_TEMPLATES: HotspotTemplate[] = [
  // Front view (17 physical inputs)
  { id: 'LB', view: 'front', labelX: 6, labelY: 11, shortName: 'LB' },
  { id: 'LT', view: 'front', labelX: 21, labelY: -5, shortName: 'LT' },
  { id: 'BACK', view: 'front', labelX: 36, labelY: -5, shortName: 'View' },
  { id: 'HOME', view: 'front', labelX: 50, labelY: -5, shortName: 'Home' },
  { id: 'START', view: 'front', labelX: 64, labelY: -5, shortName: 'Menu' },
  { id: 'RT', view: 'front', labelX: 79, labelY: -5, shortName: 'RT' },
  { id: 'RB', view: 'front', labelX: 94, labelY: 11, shortName: 'RB' },

  { id: 'LS', view: 'front', labelX: 3, labelY: 25, shortName: 'Left Stick' },
  { id: 'UP', view: 'front', shortName: 'D-Up' },
  { id: 'LEFT', view: 'front', labelX: 3, labelY: 44, shortName: 'D-Pad' },
  { id: 'DOWN', view: 'front', shortName: 'D-Down' },
  { id: 'RIGHT', view: 'front', shortName: 'D-Right' },

  { id: 'Y', view: 'front', labelX: 95, labelY: 19, shortName: 'Y' },
  { id: 'X', view: 'front', shortName: 'X' },
  { id: 'B', view: 'front', labelX: 97, labelY: 29, shortName: 'B' },
  { id: 'A', view: 'front', labelX: 95, labelY: 41, shortName: 'A' },
  { id: 'C', view: 'front', labelX: 92, labelY: 58, shortName: 'C' },
  { id: 'Z', view: 'front', labelX: 95, labelY: 70, shortName: 'Z' },
  { id: 'RS', view: 'front', labelX: 62, labelY: 94, shortName: 'Right Stick' },

  // Back view (factory silkscreen: M6/RM left-top, M5/LM right-top,
  // M1/M3 left outer+lower paddles, M2/M4 right outer+lower paddles)
  { id: 'M6', view: 'back', labelX: 22, labelY: -5, shortName: 'M6 (RM)' },
  { id: 'M5', view: 'back', labelX: 78, labelY: -5, shortName: 'M5 (LM)' },
  { id: 'M1', view: 'back', labelX: 4, labelY: 50, shortName: 'M1 Paddle' },
  { id: 'M3', view: 'back', labelX: 4, labelY: 68, shortName: 'M3 Paddle' },
  { id: 'M2', view: 'back', labelX: 96, labelY: 50, shortName: 'M2 Paddle' },
  { id: 'M4', view: 'back', labelX: 96, labelY: 68, shortName: 'M4 Paddle' },
];

// Apex 6 Standard (149), Pro (150), EVA (157)
const K6_STD_PINS: PinCoords = {
  LB: [24.8, 12.2],
  LT: [33.8, 9.2],
  BACK: [39.6, 15.2],
  HOME: [50.0, 14.5],
  START: [60.4, 15.2],
  RT: [66.2, 9.2],
  RB: [75.2, 12.2],
  LS: [28.8, 22.8],
  UP: [38.9, 35.0],
  LEFT: [33.5, 42.0],
  DOWN: [38.9, 49.0],
  RIGHT: [44.3, 42.0],
  Y: [71.0, 19.6],
  X: [65.6, 26.2],
  B: [76.8, 26.8],
  A: [71.4, 33.8],
  C: [68.2, 48.0],
  Z: [74.4, 48.0],
  RS: [60.6, 39.2],
  M6: [37.8, 16.5],
  M5: [62.2, 16.5],
  M1: [31.8, 55.6],
  M3: [34.0, 64.6],
  M4: [66.0, 64.6],
  M2: [68.2, 55.6],
};

// Apex 6 Pro Zenless Zone Zero (153)
const K6_153_PINS: PinCoords = {
  LB: [25.4, 11.4],
  LT: [33.8, 8.2],
  BACK: [39.3, 15.0],
  HOME: [50.0, 13.8],
  START: [61.2, 15.0],
  RT: [66.4, 8.2],
  RB: [74.8, 11.4],
  LS: [27.5, 24.0],
  UP: [38.7, 37.8],
  LEFT: [33.0, 45.4],
  DOWN: [38.7, 53.0],
  RIGHT: [44.4, 45.4],
  Y: [72.2, 20.5],
  X: [66.6, 27.6],
  B: [78.0, 28.4],
  A: [72.6, 35.8],
  RS: [61.5, 43.2],
  M6: [37.8, 14.2],
  M5: [62.2, 14.2],
  M1: [31.4, 54.6],
  M3: [33.6, 66.2],
  M4: [66.4, 66.2],
  M2: [68.6, 54.6],
};

// Apex 6 Pro Phantom Blade Zero (152) & Phainon (154)
const K6_152_PINS: PinCoords = {
  LB: [24.8, 11.2],
  LT: [33.6, 8.4],
  BACK: [39.4, 15.0],
  HOME: [50.0, 14.0],
  START: [60.6, 15.0],
  RT: [66.4, 8.4],
  RB: [75.2, 11.2],
  LS: [27.8, 22.8],
  UP: [38.6, 35.4],
  LEFT: [33.2, 42.6],
  DOWN: [38.6, 49.8],
  RIGHT: [44.0, 42.6],
  Y: [72.0, 19.6],
  X: [66.4, 26.6],
  B: [77.8, 27.2],
  A: [72.2, 34.4],
  RS: [61.2, 40.5],
  M6: [37.8, 14.5],
  M5: [62.2, 14.5],
  M1: [31.4, 54.6],
  M3: [34.2, 64.0],
  M4: [65.8, 64.0],
  M2: [68.6, 54.6],
};

// Apex 6 Endfield Camille (155) & Arcane (156)
const K6_155_PINS: PinCoords = {
  LB: [24.8, 11.4],
  LT: [33.6, 8.4],
  BACK: [39.2, 14.8],
  HOME: [50.0, 13.8],
  START: [60.8, 14.8],
  RT: [66.4, 8.4],
  RB: [75.2, 11.4],
  LS: [27.2, 23.2],
  UP: [38.5, 36.2],
  LEFT: [32.8, 43.4],
  DOWN: [38.5, 50.6],
  RIGHT: [44.2, 43.4],
  Y: [72.4, 19.6],
  X: [66.8, 26.8],
  B: [78.2, 27.4],
  A: [72.6, 34.6],
  RS: [61.6, 41.2],
  M6: [36.8, 14.5],
  M5: [63.2, 14.5],
  M1: [30.5, 53.6],
  M3: [32.8, 65.5],
  M4: [67.2, 65.5],
  M2: [69.5, 53.6],
};

const F5_BACK_PINS: PinCoords = {
  M6: [37.8, 14.0],
  M5: [62.2, 14.0],
  M1: [31.4, 54.5],
  M3: [33.6, 65.0],
  M4: [66.4, 65.0],
  M2: [68.6, 54.5],
};

// Vader 5 Pro (130)
const F5_130_PINS: PinCoords = {
  LB: [23.2, 10.6],
  LT: [32.5, 6.8],
  BACK: [41.8, 22.8],
  HOME: [49.8, 14.5],
  START: [57.2, 22.8],
  RT: [67.2, 6.8],
  RB: [76.4, 10.6],
  LS: [25.2, 22.5],
  UP: [37.2, 35.8],
  LEFT: [31.2, 43.6],
  DOWN: [37.2, 51.4],
  RIGHT: [43.2, 43.6],
  Y: [73.0, 18.2],
  X: [66.8, 25.4],
  B: [79.4, 26.8],
  A: [73.4, 34.0],
  RS: [61.0, 40.5],
  ...F5_BACK_PINS,
};

// Vader 5 Collector (144)
const F5_144_PINS: PinCoords = {
  LB: [25.2, 11.4],
  LT: [33.8, 7.8],
  BACK: [42.5, 22.8],
  HOME: [50.0, 15.0],
  START: [57.2, 22.8],
  RT: [66.2, 7.8],
  RB: [74.8, 11.4],
  LS: [27.2, 24.4],
  UP: [38.2, 36.8],
  LEFT: [32.6, 44.0],
  DOWN: [38.2, 51.2],
  RIGHT: [43.8, 44.0],
  Y: [71.6, 20.0],
  X: [65.6, 26.8],
  B: [77.4, 28.0],
  A: [71.8, 34.8],
  RS: [60.6, 41.8],
  ...F5_BACK_PINS,
};

// Vader 5 Special (145)
const F5_145_PINS: PinCoords = {
  LB: [22.6, 9.6],
  LT: [32.0, 5.4],
  BACK: [41.8, 22.0],
  HOME: [49.8, 13.8],
  START: [57.5, 22.0],
  RT: [67.6, 5.4],
  RB: [76.8, 9.6],
  LS: [24.6, 22.0],
  UP: [36.8, 36.2],
  LEFT: [30.6, 44.2],
  DOWN: [36.8, 52.0],
  RIGHT: [43.0, 44.2],
  Y: [73.8, 17.5],
  X: [67.5, 24.8],
  B: [80.2, 26.0],
  A: [74.0, 33.4],
  RS: [61.8, 41.2],
  ...F5_BACK_PINS,
};

const EDITION_PIN_MAP: Record<number, PinCoords> = {
  149: K6_STD_PINS,
  150: K6_STD_PINS,
  152: K6_152_PINS,
  153: K6_153_PINS,
  154: K6_152_PINS,
  155: K6_155_PINS,
  156: K6_155_PINS,
  157: K6_STD_PINS,
  128: K6_STD_PINS,
  84: K6_STD_PINS,
  24: K6_STD_PINS,
  130: F5_130_PINS,
  144: F5_144_PINS,
  145: F5_145_PINS,
  132: F5_130_PINS,
  85: F5_130_PINS,
  80: F5_130_PINS,
  95: F5_130_PINS,
  98: F5_130_PINS,
};

/**
 * Returns button hotspot pin coordinates calibrated to the exact framing
 * of the active controller asset pack (`front.png` and `back.png`) and
 * filtered to the physical inputs present on `capabilities`.
 */
export function resolveButtonHotspots(
  assetId: number,
  capabilities?: ControllerCapabilities | null,
): HotspotDef[] {
  const pins = EDITION_PIN_MAP[assetId] ?? K6_STD_PINS;
  const hasCz = capabilities ? capabilities.hasCzButtons : false;
  const hasLmrm = capabilities ? capabilities.hasLmrmBumpers : true;
  const paddleCount = capabilities ? capabilities.paddleCount : 4;

  return HOTSPOT_TEMPLATES.filter((tpl) => {
    if (tpl.id === 'C' || tpl.id === 'Z') return hasCz;
    if (tpl.id === 'M5' || tpl.id === 'M6') return hasLmrm;
    if (tpl.id === 'M1' || tpl.id === 'M2') return paddleCount >= 2;
    if (tpl.id === 'M3' || tpl.id === 'M4') return paddleCount >= 4;
    return true;
  }).map((tpl) => {
    const [pinX, pinY] = pins[tpl.id] ?? K6_STD_PINS[tpl.id];
    return {
      ...tpl,
      pinX,
      pinY,
    };
  });
}
