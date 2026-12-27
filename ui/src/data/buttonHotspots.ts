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

const K6_BACK_PINS: PinCoords = {
  M6: [37.8, 16.5],
  M5: [62.2, 16.5],
  M1: [31.8, 55.6],
  M3: [34.0, 64.6],
  M4: [66.0, 64.6],
  M2: [68.2, 55.6],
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
  C: [78.4, 50.0],
  Z: [84.2, 42.4],
  RS: [61.0, 40.5],
  ...F5_BACK_PINS,
};

// Vader 5 Dragon Ball Z (144)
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
  C: [76.4, 50.2],
  Z: [81.8, 42.8],
  RS: [60.6, 41.8],
  ...F5_BACK_PINS,
};

// Vader 5 Honkai: Elysia (145)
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
  C: [79.0, 50.4],
  Z: [84.6, 42.4],
  RS: [61.8, 41.2],
  ...F5_BACK_PINS,
};

// Apex 5 (k5: 128, 129, 133-136)
const K5_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [37.5, 13.0],
  HOME: [50.0, 12.0],
  START: [62.5, 13.0],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [25.0, 27.0],
  UP: [37.0, 40.0],
  LEFT: [31.0, 48.0],
  DOWN: [37.0, 56.0],
  RIGHT: [43.0, 48.0],
  Y: [74.0, 19.0],
  X: [68.0, 28.0],
  B: [80.0, 28.0],
  A: [74.0, 37.0],
  RS: [61.5, 48.0],
  ...K6_BACK_PINS,
};

// Direwolf 4 (fp4: 132, 146-148)
const FP4_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [42.0, 24.0],
  HOME: [50.0, 16.0],
  START: [58.0, 24.0],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [25.5, 27.0],
  UP: [38.0, 42.0],
  LEFT: [32.0, 50.0],
  DOWN: [38.0, 58.0],
  RIGHT: [44.0, 50.0],
  Y: [74.0, 19.0],
  X: [68.0, 28.0],
  B: [80.0, 28.0],
  A: [74.0, 37.0],
  RS: [61.5, 48.0],
  ...K6_BACK_PINS,
};

// Apex 4 (k2: 84, 86, 87, 92, 93, 102-104)
const K2_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [37.0, 11.0],
  HOME: [50.0, 11.0],
  START: [63.0, 11.0],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [25.5, 25.0],
  UP: [37.5, 39.0],
  LEFT: [31.5, 47.0],
  DOWN: [37.5, 55.0],
  RIGHT: [43.5, 47.0],
  Y: [74.5, 18.0],
  X: [68.5, 26.5],
  B: [80.5, 26.5],
  A: [74.5, 35.5],
  RS: [62.0, 46.0],
  ...K6_BACK_PINS,
};

// Apex 3 (k1: 24, 26, 29)
const K1_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [34.5, 11.0],
  HOME: [50.0, 11.0],
  START: [65.5, 11.0],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [24.0, 26.0],
  UP: [36.5, 39.0],
  LEFT: [30.5, 47.0],
  DOWN: [36.5, 55.0],
  RIGHT: [42.5, 47.0],
  Y: [74.5, 16.0],
  X: [68.5, 24.0],
  B: [80.5, 24.0],
  A: [74.5, 33.0],
  RS: [62.0, 46.0],
  ...K6_BACK_PINS,
};

// Vader 4 Pro (f4: 85, 91, 105)
const F4_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [39.5, 17.5],
  HOME: [50.0, 15.0],
  START: [60.5, 17.5],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [25.5, 27.0],
  UP: [37.5, 41.0],
  LEFT: [31.5, 49.0],
  DOWN: [37.5, 57.0],
  RIGHT: [43.5, 49.0],
  Y: [73.5, 18.0],
  X: [67.5, 26.0],
  B: [79.5, 26.0],
  A: [73.5, 34.5],
  C: [77.0, 50.5],
  Z: [83.0, 43.5],
  RS: [61.5, 47.0],
  ...F5_BACK_PINS,
};

// Vader 3 / Vader 3 Pro (f3/f3p: 28, 80, 81, 88)
const F3_PINS: PinCoords = {
  LB: [22.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [39.0, 17.0],
  HOME: [50.0, 14.0],
  START: [61.0, 17.0],
  RT: [69.0, 4.0],
  RB: [78.0, 8.0],
  LS: [25.5, 27.0],
  UP: [37.5, 42.0],
  LEFT: [31.5, 50.0],
  DOWN: [37.5, 58.0],
  RIGHT: [43.5, 50.0],
  Y: [74.5, 18.0],
  X: [68.5, 26.5],
  B: [80.5, 26.5],
  A: [74.5, 35.0],
  C: [77.5, 50.5],
  Z: [83.5, 43.5],
  RS: [62.0, 48.0],
  ...F5_BACK_PINS,
};

// Direwolf 3 (fp3: 95, 97)
const FP3_PINS: PinCoords = {
  LB: [23.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [42.5, 23.0],
  HOME: [50.0, 15.0],
  START: [57.5, 23.0],
  RT: [69.0, 4.0],
  RB: [77.0, 8.0],
  LS: [27.0, 27.0],
  UP: [38.0, 42.0],
  LEFT: [32.0, 49.5],
  DOWN: [38.0, 57.0],
  RIGHT: [44.0, 49.5],
  Y: [73.0, 19.5],
  X: [67.0, 27.5],
  B: [79.0, 27.5],
  A: [73.0, 36.0],
  RS: [61.5, 47.0],
  ...K6_BACK_PINS,
};

// Direwolf 2 (fp2: 82, 83)
const FP2_PINS: PinCoords = {
  LB: [23.0, 8.0],
  LT: [31.0, 4.0],
  BACK: [42.0, 22.0],
  HOME: [50.0, 13.0],
  START: [58.0, 22.0],
  RT: [69.0, 4.0],
  RB: [77.0, 8.0],
  LS: [25.0, 25.0],
  UP: [37.0, 41.0],
  LEFT: [31.0, 48.5],
  DOWN: [37.0, 56.0],
  RIGHT: [43.0, 48.5],
  Y: [73.5, 18.0],
  X: [67.5, 26.0],
  B: [79.5, 26.0],
  A: [73.5, 34.5],
  RS: [62.0, 46.0],
  ...K6_BACK_PINS,
};

// Dune Fox (df1: 98)
const DF1_PINS: PinCoords = {
  LB: [24.0, 8.0],
  LT: [32.0, 4.0],
  BACK: [41.5, 24.0],
  HOME: [50.0, 16.0],
  START: [58.5, 24.0],
  RT: [68.0, 4.0],
  RB: [76.0, 8.0],
  LS: [26.5, 28.0],
  UP: [38.0, 42.0],
  LEFT: [32.0, 49.5],
  DOWN: [38.0, 57.0],
  RIGHT: [44.0, 49.5],
  Y: [73.5, 19.5],
  X: [67.5, 27.5],
  B: [79.5, 27.5],
  A: [73.5, 36.0],
  RS: [62.0, 47.5],
  ...K6_BACK_PINS,
};

const EDITION_PIN_MAP: Record<number, PinCoords> = {
  // Apex 6 / 6 Pro (k6)
  149: K6_STD_PINS,
  150: K6_STD_PINS,
  152: K6_152_PINS,
  153: K6_153_PINS,
  154: K6_152_PINS,
  155: K6_155_PINS,
  156: K6_155_PINS,
  157: K6_STD_PINS,
  // Vader 5 / 5 Pro (f5)
  130: F5_130_PINS,
  144: F5_144_PINS,
  145: F5_145_PINS,
  // Apex 5 (k5)
  128: K5_PINS,
  129: K5_PINS,
  133: K5_PINS,
  134: K5_PINS,
  135: K5_PINS,
  136: K5_PINS,
  // Direwolf 4 (fp4)
  132: FP4_PINS,
  146: FP4_PINS,
  147: FP4_PINS,
  148: FP4_PINS,
  // Apex 4 (k2)
  84: K2_PINS,
  86: K2_PINS,
  87: K2_PINS,
  92: K2_PINS,
  93: K2_PINS,
  102: K2_PINS,
  103: K2_PINS,
  104: K2_PINS,
  // Apex 3 (k1)
  24: K1_PINS,
  26: K1_PINS,
  29: K1_PINS,
  // Vader 4 Pro (f4)
  85: F4_PINS,
  91: F4_PINS,
  105: F4_PINS,
  // Vader 3 / 3 Pro (f3, f3p)
  28: F3_PINS,
  80: F3_PINS,
  81: F3_PINS,
  88: F3_PINS,
  // Direwolf 3 (fp3)
  95: FP3_PINS,
  97: FP3_PINS,
  // Direwolf 2 (fp2)
  82: FP2_PINS,
  83: FP2_PINS,
  // Dune Fox (df1)
  98: DF1_PINS,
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
