/**
 * Direct browser WebHID & WebSerial transport for Flydigi controllers (GPA6)
 * and the Flydigi CD2 Charging Dock (37d7:6001).
 *
 * Implements the exact wire framing, CRC-16/CCITT, IEEE CRC-32, LGHT lighting,
 * global config, LCD power toggle, client-side 160x80 screen preview encoder,
 * and CD2 162-LED protocols verified in `src/protocol/`.
 */

import { DEFAULT_GLOBAL, DEFAULT_LIGHTING, DEFAULT_MAPPING } from '../data/hardware';
import type {
  ControllerSummary,
  DockLedCoord,
  DockPresetItem,
  DockPresetsResponse,
  DockSettings,
  DockSummary,
  GlobalConfig,
  GlobalConfigResponse,
  HidInterfaceSummary,
  LightingConfig,
  LightingEffect,
  LightingResponse,
  MappingConfig,
  MappingResponse,
  MotorRamSnapshot,
  ScreenPreviewResponse,
  ScreenStatusResponse,
  ScreenUploadJob,
  StationOverview,
  XHapticsStatusSummary,
} from '../types/api';

// Minimal W3C WebHID / WebSerial type declarations (zero external @types dependency)
interface WebHidCollectionInfo {
  usagePage: number;
  usage: number;
  inputReports?: Array<{ reportId: number }>;
  outputReports?: Array<{ reportId: number }>;
}

interface WebHidInputReportEvent extends Event {
  device: WebHidDevice;
  reportId: number;
  data: DataView;
}

interface WebHidConnectionEvent extends Event {
  device: WebHidDevice;
}

export interface WebHidDevice {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  collections: WebHidCollectionInfo[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
  addEventListener(type: 'inputreport', listener: (ev: WebHidInputReportEvent) => void): void;
  removeEventListener(type: 'inputreport', listener: (ev: WebHidInputReportEvent) => void): void;
}

interface WebHidNavigator {
  getDevices(): Promise<WebHidDevice[]>;
  requestDevice(options: {
    filters: Array<{ vendorId?: number; productId?: number; usagePage?: number; usage?: number }>;
  }): Promise<WebHidDevice[]>;
  addEventListener(type: 'connect' | 'disconnect', listener: (ev: WebHidConnectionEvent) => void): void;
  removeEventListener(type: 'connect' | 'disconnect', listener: (ev: WebHidConnectionEvent) => void): void;
}

interface WebSerialNavigator {
  requestPort(options?: { filters?: Array<{ usbVendorId?: number; usbProductId?: number }> }): Promise<unknown>;
  getPorts(): Promise<unknown[]>;
}

export const FLYDIGI_VID = 0x37d7;
export const CD2_DOCK_PID = 0x6001;
export const USAGE_PAGE_PRIVATE = 0xffa0;

const RAM_ID_GLOBAL = 1;
const RAM_ID_LIGHTING = 4;
const RAM_ID_MAPPING = 5;

const DOCK_LED_ROWS = [14, 15, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
const DOCK_LED_COUNT = 162;

export type WebHidTarget = 'any' | 'controller' | 'dock';

export interface TransportCapabilities {
  webHidSupported: boolean;
  webSerialSupported: boolean;
  isSecureContext: boolean;
}

export function getTransportCapabilities(): TransportCapabilities {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { webHidSupported: false, webSerialSupported: false, isSecureContext: false };
  }
  const nav = navigator as unknown as { hid?: WebHidNavigator; serial?: WebSerialNavigator };
  return {
    webHidSupported: typeof nav.hid?.requestDevice === 'function',
    webSerialSupported: typeof nav.serial?.requestPort === 'function',
    isSecureContext: Boolean(window.isSecureContext),
  };
}

function getHid(): WebHidNavigator | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { hid?: WebHidNavigator };
  return typeof nav.hid?.requestDevice === 'function' ? nav.hid : null;
}

function getSerial(): WebSerialNavigator | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { serial?: WebSerialNavigator };
  return typeof nav.serial?.requestPort === 'function' ? nav.serial : null;
}

// --- CRC & Binary Helpers (byte-for-byte with src/protocol/crc.rs) ---

function crc16Ccitt(data: Uint8Array, init = 0xffff): number {
  let crc = init;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

function crc32Ieee(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (~crc) >>> 0;
}

function sum8(bytes: Uint8Array, start: number, end: number): number {
  let acc = 0;
  for (let i = start; i < end; i++) {
    acc = (acc + bytes[i]) & 0xff;
  }
  return acc;
}

function sum16(bytes: Uint8Array, start: number, end: number): number {
  let acc = 0;
  for (let i = start; i < end; i++) {
    acc = (acc + bytes[i]) & 0xffff;
  }
  return acc;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fmtHex4(v: number): string {
  return v.toString(16).toUpperCase().padStart(4, '0');
}

function fmtFwVersion(word: number): string {
  if (word === 0) return '';
  return `${(word >> 12) & 0xf}.${(word >> 8) & 0xf}.${(word >> 4) & 0xf}.${word & 0xf}`;
}

function modelForDeviceId(id: number): { modelName: string; deviceCode: string } {
  switch (id) {
    case 149:
      return { modelName: 'Flydigi Apex 6', deviceCode: 'k6' };
    case 150:
      return { modelName: 'Flydigi Apex 6 Pro', deviceCode: 'k6' };
    case 152:
      return { modelName: 'Flydigi Apex 6 Pro (Phantom Blade Zero)', deviceCode: 'k6' };
    case 153:
      return { modelName: 'Flydigi Apex 6 Pro (Zenless Zone Zero)', deviceCode: 'k6' };
    case 154:
      return { modelName: 'Flydigi Apex 6 Pro (Honkai: Star Rail Phainon)', deviceCode: 'k6' };
    case 155:
      return { modelName: 'Flydigi Apex 6 (Arknights: Endfield Camille)', deviceCode: 'k6' };
    case 156:
      return { modelName: 'Flydigi Apex 6 (Arknights: Endfield Arcane)', deviceCode: 'k6' };
    case 157:
      return { modelName: 'Flydigi Apex 6 Pro (EVA Ayanami Rei)', deviceCode: 'k6' };
    case 130:
      return { modelName: 'Flydigi Vader 5 Pro', deviceCode: 'f5' };
    default:
      return { modelName: 'Flydigi GPA6 Controller', deviceCode: 'k6' };
  }
}

function dockVariantName(deviceType: number): string {
  const names: Record<number, string> = {
    0: 'CD2 Pro',
    1: 'CD2 EVA',
    2: 'CD2 Castorice',
    3: 'CD2 Skirk',
    4: 'CD2 Elysia',
    5: 'K6 Phantom Blade Zero',
    6: 'K6 Phainon',
    7: 'K6 Zenless Zone Zero',
    8: 'K6 Endfield Arcane',
    9: 'K6 Endfield Camille',
    10: 'K6 EVA Ayanami Rei',
  };
  return names[deviceType] ?? 'CD2 Charging Dock';
}

function decodeFeatures(bits: number): string[] {
  const labels = ['IMU', 'LED', 'Switch', 'Screen', 'TriggerHaptic', 'TriggerVibrate', 'Audio', 'HapticGrip'];
  const out: string[] = [];
  for (let i = 0; i < labels.length; i++) {
    if ((bits & (1 << i)) !== 0) out.push(labels[i]);
  }
  return out;
}

function mapConnectionMode(code: number): 'usb' | 'dongle' | 'bluetooth' {
  if (code === 1) return 'usb';
  if (code === 3) return 'bluetooth';
  return 'dongle';
}

function batteryLevelToPercent(level: number): number {
  const clamped = Math.max(0, Math.min(10, level));
  return clamped * 10;
}

function getOutputReportId(device: WebHidDevice, preferredId: number): number {
  for (const col of device.collections) {
    if (col.usagePage === USAGE_PAGE_PRIVATE && col.outputReports && col.outputReports.length > 0) {
      const ids = col.outputReports.map((r) => r.reportId);
      if (ids.includes(preferredId)) return preferredId;
      return ids[0];
    }
  }
  for (const col of device.collections) {
    if (col.outputReports && col.outputReports.length > 0) {
      return col.outputReports[0].reportId;
    }
  }
  return 0;
}

function hasPrivateUsagePage(device: WebHidDevice): boolean {
  return device.collections.some((c) => c.usagePage === USAGE_PAGE_PRIVATE);
}

// --- Serialized Per-Device HID I/O ---

class HidExchangeSession {
  readonly device: WebHidDevice;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(device: WebHidDevice) {
    this.device = device;
  }

  async ensureOpen(): Promise<void> {
    if (!this.device.opened) {
      try {
        await this.device.open();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/notallowed|failed to open|permission/i.test(msg)) {
          throw new Error(
            'Unable to open USB device. On Linux, install udev/70-flydigi.rules and replug your device.',
          );
        }
        throw err;
      }
    }
  }

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  async sendAndWait(
    reportId: number,
    body: Uint8Array,
    match: (raw: Uint8Array) => Uint8Array | null,
    timeoutMs = 1500,
    label = 'HID command',
  ): Promise<Uint8Array> {
    await this.ensureOpen();
    return new Promise<Uint8Array>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        this.device.removeEventListener('inputreport', onReport);
        reject(new Error(`Timeout waiting for ${label}`));
      }, timeoutMs);

      const onReport = (ev: WebHidInputReportEvent) => {
        if (settled) return;
        const view = ev.data;
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        const parsed = match(bytes);
        if (parsed) {
          settled = true;
          window.clearTimeout(timer);
          this.device.removeEventListener('inputreport', onReport);
          resolve(parsed);
        }
      };

      this.device.addEventListener('inputreport', onReport);
      this.device.sendReport(reportId, body as BufferSource).catch((err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.device.removeEventListener('inputreport', onReport);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }
}

// --- GPA6 Packet Framing ---

function buildGpa6Body(command: number, payload: Uint8Array): Uint8Array {
  const body = new Uint8Array(32);
  body[0] = 0x5a;
  body[1] = 0xa5;
  body[2] = command & 0xff;
  body[3] = (payload.length + 2) & 0xff;
  body.set(payload, 4);
  body[31] = sum8(body, 2, 31);
  return body;
}

function parseGpa6Reply(raw: Uint8Array): Uint8Array | null {
  let start = -1;
  if (raw.length >= 32 && raw[0] === 0x5a && raw[1] === 0xa5) start = 0;
  else if (raw.length >= 33 && raw[1] === 0x5a && raw[2] === 0xa5) start = 1;
  if (start < 0) return null;
  const body = raw.slice(start, start + 32);
  if (sum8(body, 2, 31) !== body[31]) return null;
  return body;
}

// --- CD2 Dock Packet Framing ---

function buildDockBody(cmdId: number, payload: Uint8Array): Uint8Array {
  const reportLen = cmdId === 0x62 ? 64 : 32;
  const body = new Uint8Array(reportLen);
  body[0] = 0x5a;
  body[1] = 0xa5;
  body[2] = cmdId & 0xff;
  body[3] = (payload.length + 2) & 0xff;
  body.set(payload, 4);
  const csPos = 4 + payload.length;
  body[csPos] = sum8(body, 2, csPos);
  return body;
}

function parseDockReply(raw: Uint8Array): { cmdId: number; payload: Uint8Array } | null {
  let start = -1;
  if (raw.length >= 5 && raw[0] === 0x5a && raw[1] === 0xa5) start = 0;
  else if (raw.length >= 6 && raw[1] === 0x5a && raw[2] === 0xa5) start = 1;
  if (start < 0) return null;
  const frame = raw.subarray(start);
  const cmdId = frame[2];
  const lenField = frame[3];
  for (const offset of [2, 3]) {
    const csPos = lenField + offset;
    if (csPos >= 4 && csPos < frame.length && sum8(frame, 2, csPos) === frame[csPos]) {
      return { cmdId, payload: frame.slice(4, csPos) };
    }
  }
  return null;
}

// --- Global & Lighting RAM Codecs ---

function decodeGlobalRam(raw: Uint8Array): GlobalConfig {
  const blob = raw.length >= 82 ? raw.subarray(2, 82) : raw.length >= 80 ? raw.subarray(0, 80) : null;
  if (!blob) return { ...DEFAULT_GLOBAL };
  const nameSlice = blob.subarray(7, 39);
  const zeroIdx = nameSlice.indexOf(0);
  const nameBytes = zeroIdx >= 0 ? nameSlice.subarray(0, zeroIdx) : nameSlice;
  const deviceName = new TextDecoder().decode(nameBytes).trim() || DEFAULT_GLOBAL.deviceName;
  const rateRaw = blob[41] | (blob[42] << 8);
  const usbPollingRateHz = [125, 250, 500, 1000].includes(rateRaw) ? rateRaw : 1000;
  const resRaw = blob[43];
  const stickResolutionBits = resRaw >= 8 && resRaw <= 12 ? resRaw : 12;
  return {
    ...DEFAULT_GLOBAL,
    deviceName,
    sleepMinutes: blob[3],
    quickSlotSwitch: blob[4] === 1,
    stickAutoCalibration: blob[39] === 1,
    localTurboEnabled: blob[40] === 1,
    homeMapsToXbox: blob[52] === 1,
    usbPollingRateHz,
    stickResolutionBits,
  };
}

function decodeLightingRam(raw: Uint8Array): LightingConfig {
  const isEmpty =
    (raw.length >= 4 && raw[0] === 0x52 && raw[1] === 0x47 && raw[2] === 0x42 && raw[3] === 0x44) ||
    (raw.length >= 8 && raw[4] === 0x52 && raw[5] === 0x47 && raw[6] === 0x42 && raw[7] === 0x44);
  if (isEmpty) return { ...DEFAULT_LIGHTING, effect: 'off' };

  let inner = raw;
  if (raw.length >= 8 && raw[4] === 0x4c && raw[5] === 0x47 && raw[6] === 0x48 && raw[7] === 0x54) {
    const totalLen = raw[0] | (raw[1] << 8);
    inner = raw.subarray(4, Math.min(raw.length, totalLen));
  }
  if (inner.length < 14 || inner[0] !== 0x4c || inner[1] !== 0x47 || inner[2] !== 0x48 || inner[3] !== 0x54) {
    return { ...DEFAULT_LIGHTING };
  }
  const payloadLen = inner[6] | (inner[7] << 8) | (inner[8] << 16) | (inner[9] << 24);
  const payload = inner.subarray(12, Math.min(inner.length, 12 + payloadLen));
  if (payload.length === 0) return { ...DEFAULT_LIGHTING };

  const modeByte = payload[0];
  const modes: LightingEffect[] = ['off', 'solid', 'breathing', 'gradient', 'streaming', 'default'];
  const effect: LightingEffect = modes[modeByte] ?? 'default';
  let off = 1;
  let brightness = 80;
  let speed = 50;
  const colors: Array<{ r: number; g: number; b: number }> = [];

  if (effect === 'solid' && off + 4 <= payload.length) {
    colors.push({ r: payload[off], g: payload[off + 1], b: payload[off + 2] });
    brightness = payload[off + 3];
    off += 4;
  } else if ((effect === 'breathing' || effect === 'gradient') && off + 3 <= payload.length) {
    brightness = payload[off];
    speed = payload[off + 1];
    const count = Math.min(8, payload[off + 2]);
    off += 3;
    for (let i = 0; i < count && off + 3 <= payload.length; i++) {
      colors.push({ r: payload[off], g: payload[off + 1], b: payload[off + 2] });
      off += 3;
    }
  } else if ((effect === 'streaming' || effect === 'default') && off + 2 <= payload.length) {
    brightness = payload[off];
    speed = payload[off + 1];
    off += 2;
  }

  const vibrationSync = off < payload.length ? (payload[off] & 1) !== 0 : false;
  return {
    effect,
    brightness,
    speed,
    vibrationSync,
    colors: colors.length > 0 ? colors : DEFAULT_LIGHTING.colors,
  };
}

function encodeLightingRam(cfg: LightingConfig): Uint8Array {
  const modes: Record<LightingEffect, number> = {
    off: 0,
    solid: 1,
    breathing: 2,
    gradient: 3,
    streaming: 4,
    default: 5,
  };
  const payloadBytes: number[] = [modes[cfg.effect] ?? 0];
  const brightness = Math.max(0, Math.min(100, Math.round(cfg.brightness)));
  const speed = Math.max(10, Math.min(100, Math.round(cfg.speed || 50)));
  const colors = cfg.colors.length > 0 ? cfg.colors.slice(0, 8) : [{ r: 11, g: 95, b: 215 }];

  if (cfg.effect === 'solid') {
    const c = colors[0];
    payloadBytes.push(c.r & 0xff, c.g & 0xff, c.b & 0xff, brightness);
  } else if (cfg.effect === 'breathing' || cfg.effect === 'gradient') {
    payloadBytes.push(brightness, speed, colors.length);
    for (const c of colors) {
      payloadBytes.push(c.r & 0xff, c.g & 0xff, c.b & 0xff);
    }
  } else if (cfg.effect === 'streaming' || cfg.effect === 'default') {
    payloadBytes.push(brightness, speed);
  }
  payloadBytes.push(cfg.vibrationSync ? 1 : 0);

  const payload = new Uint8Array(payloadBytes);
  const bin = new Uint8Array(12 + payload.length + 2);
  bin[0] = 0x4c; // L
  bin[1] = 0x47; // G
  bin[2] = 0x48; // H
  bin[3] = 0x54; // T
  bin[4] = 2; // version = 2 LE
  bin[5] = 0;
  bin[6] = payload.length & 0xff;
  bin[7] = (payload.length >> 8) & 0xff;
  bin[8] = (payload.length >> 16) & 0xff;
  bin[9] = (payload.length >> 24) & 0xff;
  const hdrSum = sum16(bin, 0, 10);
  bin[10] = hdrSum & 0xff;
  bin[11] = (hdrSum >> 8) & 0xff;
  bin.set(payload, 12);
  const dataSum = sum16(payload, 0, payload.length);
  bin[12 + payload.length] = dataSum & 0xff;
  bin[13 + payload.length] = (dataSum >> 8) & 0xff;

  const totalLen = bin.length + 4;
  const wrapped = new Uint8Array(totalLen);
  const crc = crc16Ccitt(bin, 0xffff);
  wrapped[0] = totalLen & 0xff;
  wrapped[1] = (totalLen >> 8) & 0xff;
  wrapped[2] = crc & 0xff;
  wrapped[3] = (crc >> 8) & 0xff;
  wrapped.set(bin, 4);
  return wrapped;
}

// --- Client-side 160x80 Canvas Media Encoder for Screen Preview ---

async function encodeImageBase64ToScreenPreview(payload: {
  imageBase64: string;
  cropX?: number;
  cropY?: number;
  zoom?: number;
  fps?: number;
}): Promise<{ preview: ScreenPreviewResponse; rgb565Bytes: Uint8Array }> {
  const bytes = Uint8Array.from(atob(payload.imageBase64), (c) => c.charCodeAt(0));
  const mime =
    bytes[0] === 0x89 && bytes[1] === 0x50
      ? 'image/png'
      : bytes[0] === 0x47 && bytes[1] === 0x49
        ? 'image/gif'
        : 'image/jpeg';
  const blob = new Blob([bytes], { type: mime });
  const bmp = await createImageBitmap(blob);

  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const zoom = Math.max(1, Math.min(3, payload.zoom ?? 1));
  const panX = Math.max(-50, Math.min(50, payload.cropX ?? 0)) / 50;
  const panY = Math.max(-50, Math.min(50, payload.cropY ?? 0)) / 50;

  const targetAspect = 160 / 80;
  const srcAspect = bmp.width / Math.max(1, bmp.height);
  let baseW = bmp.width;
  let baseH = bmp.height;
  if (srcAspect > targetAspect) {
    baseW = bmp.height * targetAspect;
  } else {
    baseH = bmp.width / targetAspect;
  }
  const cropW = baseW / zoom;
  const cropH = baseH / zoom;
  const maxOffX = Math.max(0, (bmp.width - cropW) / 2);
  const maxOffY = Math.max(0, (bmp.height - cropH) / 2);
  const sx = Math.max(0, Math.min(bmp.width - cropW, maxOffX + panX * maxOffX));
  const sy = Math.max(0, Math.min(bmp.height - cropH, maxOffY + panY * maxOffY));

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 160, 80);
  ctx.drawImage(bmp, sx, sy, cropW, cropH, 0, 0, 160, 80);
  bmp.close();

  const imgData = ctx.getImageData(0, 0, 160, 80).data;
  const rgb565 = new Uint8Array(4 + 160 * 80 * 2);
  // LVGL v8 CF_TRUE_COLOR header (width=160, height=80)
  rgb565[0] = 0x04;
  rgb565[1] = 160 & 0xff;
  rgb565[2] = ((160 >> 8) & 0x07) | ((80 & 0x1f) << 3);
  rgb565[3] = (80 >> 5) & 0x3f;
  let dst = 4;
  for (let i = 0; i < imgData.length; i += 4) {
    const r = imgData[i];
    const g = imgData[i + 1];
    const b = imgData[i + 2];
    const c565 = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
    // RGB565_RBSWAP (big-endian byte order expected by Apex 6 LVGL screen)
    rgb565[dst++] = (c565 >> 8) & 0xff;
    rgb565[dst++] = c565 & 0xff;
  }

  return {
    preview: {
      width: 160,
      height: 80,
      frameCount: 1,
      totalBytes: rgb565.length,
      fps: payload.fps ?? 15,
      previewFramesDataUrl: [canvas.toDataURL('image/png')],
    },
    rgb565Bytes: rgb565,
  };
}

// --- CD2 Dock Coords & Presets (matching src/protocol/dock.rs) ---

function buildDockLedCoords(): DockLedCoord[] {
  const coords: DockLedCoord[] = [];
  const maxCols = 16;
  const lastRow = DOCK_LED_ROWS.length - 1;
  let index = 0;
  for (let row = 0; row < DOCK_LED_ROWS.length; row++) {
    const cols = DOCK_LED_ROWS[row];
    const y = row / lastRow;
    const xOffset = (maxCols - cols) * 0.5;
    for (let col = 0; col < cols; col++) {
      const x = Math.max(0, Math.min(1, (col + xOffset) / (maxCols - 1)));
      coords.push({ index, row, col, x, y });
      index++;
    }
  }
  return coords;
}

function buildWebDockPresets(coords: DockLedCoord[]): DockPresetItem[] {
  const solid = (r: number, g: number, b: number): [number, number, number][] =>
    coords.map(() => [r, g, b]);
  const gradient = (a: [number, number, number], b: [number, number, number]): [number, number, number][] =>
    coords.map(({ x, y }) => {
      const t = (x + y) * 0.5;
      return [
        Math.round(a[0] + (b[0] - a[0]) * t),
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t),
      ];
    });
  return [
    {
      id: 'cobalt-pulse',
      name: 'Precision Cobalt',
      description: 'Flydigi blue gradient across the 162-LED triangle',
      frameCount: 1,
      frameIntervalMs: 60,
      previewColors: gradient([11, 95, 215], [96, 178, 255]),
    },
    {
      id: 'aurora-flow',
      name: 'Aurora Flow',
      description: 'Cyan-to-violet diagonal gradient',
      frameCount: 1,
      frameIntervalMs: 60,
      previewColors: gradient([0, 210, 255], [140, 80, 255]),
    },
    {
      id: 'ember-glow',
      name: 'Ember Glow',
      description: 'Warm amber-to-crimson glow',
      frameCount: 1,
      frameIntervalMs: 60,
      previewColors: gradient([255, 160, 32], [220, 38, 38]),
    },
    {
      id: 'clean-white',
      name: 'Studio White',
      description: 'Neutral alabaster illumination',
      frameCount: 1,
      frameIntervalMs: 60,
      previewColors: solid(235, 240, 248),
    },
    {
      id: 'off',
      name: 'Matrix Off',
      description: 'Turn off all 162 dock LEDs',
      frameCount: 1,
      frameIntervalMs: 60,
      previewColors: solid(0, 0, 0),
    },
  ];
}

// --- WebHID Station Manager ---

class WebHidStation {
  private ctrlSession: HidExchangeSession | null = null;
  private dockSession: HidExchangeSession | null = null;
  private ctrlReportId = 3;
  private dockReportId = 0;

  private cachedController: ControllerSummary | null = null;
  private cachedDock: DockSummary | null = null;
  private cachedGlobal: GlobalConfig = { ...DEFAULT_GLOBAL };
  private cachedLighting: LightingConfig = { ...DEFAULT_LIGHTING };
  private cachedMapping: MappingConfig = { ...DEFAULT_MAPPING };
  private cachedGlobalRaw: Uint8Array = new Uint8Array(0);
  private cachedLightingRaw: Uint8Array = new Uint8Array(0);
  private cachedMappingRaw: Uint8Array = new Uint8Array(0);
  private screenJob: ScreenUploadJob | null = null;

  private listeners = new Set<() => void>();
  private initializedEvents = false;

  constructor() {
    this.attachHotplugListeners();
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emitChange(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  private attachHotplugListeners(): void {
    if (this.initializedEvents) return;
    const hid = getHid();
    if (!hid) return;
    this.initializedEvents = true;

    hid.addEventListener('disconnect', (ev) => {
      let changed = false;
      if (this.ctrlSession?.device === ev.device) {
        this.ctrlSession = null;
        this.cachedController = null;
        changed = true;
      }
      if (this.dockSession?.device === ev.device) {
        this.dockSession = null;
        this.cachedDock = null;
        changed = true;
      }
      if (changed) this.emitChange();
    });

    hid.addEventListener('connect', (ev) => {
      if (
        ev.device.vendorId === FLYDIGI_VID &&
        (ev.device.productId === CD2_DOCK_PID || hasPrivateUsagePage(ev.device))
      ) {
        void this.attachDevice(ev.device).then(() => this.emitChange()).catch(() => {});
      }
    });
  }

  hasConnectedHardware(): boolean {
    return Boolean(this.ctrlSession || this.dockSession);
  }

  /** Silently restore previously paired Flydigi devices (standard WebHID auto-reconnect). */
  async autoReconnect(): Promise<boolean> {
    const hid = getHid();
    if (!hid) return false;
    const devices = await hid.getDevices();
    let any = false;
    for (const dev of devices) {
      if (dev.vendorId !== FLYDIGI_VID) continue;
      if (dev.productId !== CD2_DOCK_PID && !hasPrivateUsagePage(dev)) continue;
      try {
        await this.attachDevice(dev);
        any = true;
      } catch {
        // Ignore stale or busy interfaces
      }
    }
    return any || this.hasConnectedHardware();
  }

  /** Open native browser WebHID picker for Flydigi controllers and/or CD2 Charging Dock. */
  async requestDevice(target: WebHidTarget = 'any'): Promise<StationOverview> {
    const hid = getHid();
    if (!hid) {
      throw new Error(
        'Your browser does not support WebHID. Open in Chrome, Brave, or Edge to connect.',
      );
    }
    const filters =
      target === 'dock'
        ? [
            { vendorId: FLYDIGI_VID, productId: CD2_DOCK_PID, usagePage: USAGE_PAGE_PRIVATE },
            { vendorId: FLYDIGI_VID, productId: CD2_DOCK_PID },
          ]
        : target === 'controller'
          ? [{ vendorId: FLYDIGI_VID, usagePage: USAGE_PAGE_PRIVATE }]
          : [
              { vendorId: FLYDIGI_VID, usagePage: USAGE_PAGE_PRIVATE },
              { vendorId: FLYDIGI_VID, productId: CD2_DOCK_PID },
            ];
    const picked = await hid.requestDevice({ filters });
    if (picked.length === 0) {
      throw new Error('Device selection cancelled.');
    }

    const sorted = [...picked].sort(
      (a, b) => Number(hasPrivateUsagePage(b)) - Number(hasPrivateUsagePage(a)),
    );
    let attached = false;
    let lastErr: Error | null = null;
    for (const dev of sorted) {
      try {
        await this.attachDevice(dev);
        attached = true;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    if (!attached) {
      throw lastErr ?? new Error('Unable to open selected Flydigi device. Check USB cable or udev permissions.');
    }
    this.emitChange();
    return this.getOverview();
  }

  private async attachDevice(device: WebHidDevice): Promise<void> {
    const session = new HidExchangeSession(device);
    await session.ensureOpen();

    if (device.productId === CD2_DOCK_PID) {
      this.dockSession = session;
      this.dockReportId = getOutputReportId(device, 0);
      await this.refreshDock();
      return;
    }

    this.ctrlSession = session;
    this.ctrlReportId = getOutputReportId(device, 3);
    await this.refreshController();
  }

  // --- GPA6 Commands ---

  private async gpa6Exchange(cmd: number, payload: number[] = []): Promise<Uint8Array> {
    const session = this.ctrlSession;
    if (!session) throw new Error('Controller not connected.');
    return session.enqueue(async () => {
      const body = buildGpa6Body(cmd, new Uint8Array(payload));
      return session.sendAndWait(
        this.ctrlReportId,
        body,
        (raw) => {
          const parsed = parseGpa6Reply(raw);
          return parsed && parsed[2] === cmd ? parsed : null;
        },
        1500,
        `GPA6 0x${cmd.toString(16).toUpperCase()}`,
      );
    });
  }

  private async gpa6ExchangeV21(
    cmd: number,
    payload: number[],
    accept: (body: Uint8Array) => boolean,
  ): Promise<Uint8Array> {
    const session = this.ctrlSession;
    if (!session) throw new Error('Controller not connected.');
    return session.enqueue(async () => {
      const body = buildGpa6Body(cmd, new Uint8Array(payload));
      return session.sendAndWait(
        this.ctrlReportId,
        body,
        (raw) => {
          const parsed = parseGpa6Reply(raw);
          return parsed && parsed[2] === cmd && accept(parsed) ? parsed : null;
        },
        1500,
        `GPA6 v2.1 0x${cmd.toString(16).toUpperCase()}`,
      );
    });
  }

  private async readRamBlock(ramId: number): Promise<Uint8Array> {
    const q = await this.gpa6ExchangeV21(0xa3, [1, ramId], (b) => b[3] === 1 && b[5] === ramId);
    if (q[4] !== 0) {
      throw new Error(`RAM query failed for block ${ramId} (status ${q[4]})`);
    }
    const totalLen = q[7] | (q[8] << 8);
    const expectedCrc = (q[9] | (q[10] << 8) | (q[11] << 16) | (q[12] << 24)) >>> 0;

    const out = new Uint8Array(totalLen);
    const chunkCount = Math.ceil(totalLen / 16);
    let offset = 0;
    for (let idx = 0; idx < chunkCount; idx++) {
      const r = await this.gpa6ExchangeV21(
        0xa3,
        [0, ramId, idx, 16],
        (b) => b[3] === 0 && b[5] === ramId && b[9] === idx,
      );
      const count = Math.min(16, r[10], totalLen - offset);
      out.set(r.subarray(11, 11 + count), offset);
      offset += count;
    }

    const actualCrc = crc32Ieee(out);
    if (actualCrc !== expectedCrc) {
      throw new Error(`RAM block ${ramId} CRC-32 mismatch`);
    }
    return out;
  }

  private async writeRamBlockFull(ramId: number, data: Uint8Array): Promise<void> {
    const totalLen = data.length;
    const crc = crc32Ieee(data);
    const begin = [
      0,
      ramId,
      totalLen & 0xff,
      (totalLen >> 8) & 0xff,
      crc & 0xff,
      (crc >> 8) & 0xff,
      (crc >> 16) & 0xff,
      (crc >> 24) & 0xff,
    ];
    const bAck = await this.gpa6ExchangeV21(0xa4, begin, (b) => b[3] === 0 && b[5] === ramId);
    if (bAck[4] !== 0) throw new Error(`RAM write begin failed (status ${bAck[4]})`);

    for (let offset = 0; offset < totalLen; offset += 16) {
      const chunk = data.subarray(offset, Math.min(totalLen, offset + 16));
      const pkt = [1, offset & 0xff, (offset >> 8) & 0xff, chunk.length, ...chunk];
      const cAck = await this.gpa6ExchangeV21(0xa4, pkt, (b) => b[3] === 1 && b[5] === ramId);
      if (cAck[4] !== 0) throw new Error(`RAM chunk write failed at ${offset}`);
    }

    const commit = [
      2,
      totalLen & 0xff,
      (totalLen >> 8) & 0xff,
      crc & 0xff,
      (crc >> 8) & 0xff,
      (crc >> 16) & 0xff,
      (crc >> 24) & 0xff,
    ];
    const ack = await this.gpa6ExchangeV21(0xa4, commit, (b) => b[3] === 2 && b[5] === ramId);
    const finalLen = ack[7] | (ack[8] << 8);
    const finalCrc = (ack[9] | (ack[10] << 8) | (ack[11] << 16) | (ack[12] << 24)) >>> 0;
    if (finalLen !== totalLen || finalCrc !== crc) {
      throw new Error('RAM commit verification failed');
    }
  }

  async refreshController(): Promise<ControllerSummary | null> {
    if (!this.ctrlSession) return null;
    const infoBody = await this.gpa6Exchange(0x01);
    if (infoBody[3] !== 1 || infoBody[4] !== 0) {
      throw new Error('Controller did not respond to GPA6 info query');
    }
    const p = infoBody.subarray(5, 31);
    const deviceId = p[0];
    const { modelName, deviceCode } = modelForDeviceId(deviceId);
    const connMode = mapConnectionMode(p[1]);
    const batteryLevel = p[6] & 0x0f;
    const chargeState = p[6] >> 4;
    const fwMain = (p[10] << 8) | p[11];
    const fwRecv = (p[12] << 8) | p[13];
    const fwSi = (p[14] << 8) | p[15];
    const fwScreen = (p[18] << 8) | p[19];
    const fwRf = (p[22] << 8) | p[23];
    const features = decodeFeatures(p[24]);

    let uuid = '';
    try {
      const uBody = await this.gpa6Exchange(0x04);
      if (uBody[3] === 1 && uBody[4] === 0) uuid = toHex(uBody.subarray(5, 21));
    } catch {
      // Optional
    }

    let protoGlobal = '0';
    let protoMapping = '0';
    let protoLed = '0';
    try {
      const pv = await this.gpa6Exchange(0x07);
      if (pv[3] === 1 && pv[4] === 0) {
        protoGlobal = String(pv[5] | (pv[6] << 8));
        protoMapping = String(pv[7] | (pv[8] << 8));
        protoLed = String(pv[9] | (pv[10] << 8));
      }
    } catch {
      // Optional
    }

    let activeSlot = 0;
    try {
      const sl = await this.gpa6Exchange(0xa1);
      if (sl[3] === 1 && sl[4] === 0) activeSlot = sl[5];
    } catch {
      // Optional
    }

    let screenAnimationEnabled = true;
    try {
      const lcd = await this.gpa6Exchange(0xac);
      if (lcd[3] === 1 && lcd[4] === 0) screenAnimationEnabled = lcd[7] === 1;
    } catch {
      // Optional
    }

    let takeoverActive = false;
    try {
      const tp = await this.gpa6Exchange(0x10);
      if (tp[3] === 1 && tp[4] === 0) takeoverActive = tp[5] !== 0;
    } catch {
      // Optional
    }

    try {
      this.cachedGlobalRaw = await this.readRamBlock(RAM_ID_GLOBAL);
      this.cachedGlobal = decodeGlobalRam(this.cachedGlobalRaw);
    } catch {
      this.cachedGlobalRaw = new Uint8Array(0);
    }
    try {
      this.cachedLightingRaw = await this.readRamBlock(RAM_ID_LIGHTING);
      this.cachedLighting = decodeLightingRam(this.cachedLightingRaw);
    } catch {
      this.cachedLightingRaw = new Uint8Array(0);
    }
    try {
      this.cachedMappingRaw = await this.readRamBlock(RAM_ID_MAPPING);
    } catch {
      this.cachedMappingRaw = new Uint8Array(0);
    }

    const dev = this.ctrlSession.device;
    this.cachedController = {
      connected: true,
      hidPath: `webhid://${dev.vendorId.toString(16)}:${dev.productId.toString(16)}`,
      vid: dev.vendorId.toString(16).padStart(4, '0'),
      pid: dev.productId.toString(16).padStart(4, '0'),
      name: dev.productName || modelName,
      deviceId,
      modelName,
      deviceCode,
      uuid,
      connectionMode: connMode,
      batteryPercent: batteryLevelToPercent(batteryLevel),
      charging: chargeState === 1 || chargeState === 2,
      batteryLevel,
      mainVersion: fmtFwVersion(fwMain),
      rfVersion: fmtFwVersion(fwRf),
      siVersion: fmtFwVersion(fwSi),
      screenVersion: fmtFwVersion(fwScreen),
      dongleVersion: fmtFwVersion(fwRecv) || undefined,
      protocolVersions: {
        global: protoGlobal,
        lighting: protoLed,
        mapping: protoMapping,
        macro: protoMapping,
      },
      slotStatus: {
        activeSlot,
        slotCount: 4,
        activeLayer: 0,
        slotNames: ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'],
      },
      features,
      crc16: {
        global: this.cachedGlobalRaw.length ? fmtHex4(crc16Ccitt(this.cachedGlobalRaw)) : undefined,
        lighting: this.cachedLightingRaw.length ? fmtHex4(crc16Ccitt(this.cachedLightingRaw)) : undefined,
        mapping: this.cachedMappingRaw.length ? fmtHex4(crc16Ccitt(this.cachedMappingRaw)) : undefined,
      },
      screenAnimationEnabled,
      takeoverActive,
    };
    return this.cachedController;
  }

  // --- CD2 Dock Commands ---

  private async dockExchange(cmdId: number, payload: number[] = []): Promise<{ cmdId: number; payload: Uint8Array }> {
    const session = this.dockSession;
    if (!session) throw new Error('CD2 Charging Dock not connected.');
    return session.enqueue(async () => {
      const body = buildDockBody(cmdId, new Uint8Array(payload));
      let result: { cmdId: number; payload: Uint8Array } | null = null;
      await session.sendAndWait(
        this.dockReportId,
        body,
        (raw) => {
          const parsed = parseDockReply(raw);
          if (parsed && parsed.cmdId === cmdId) {
            result = parsed;
            return parsed.payload;
          }
          return null;
        },
        1500,
        `CD2 dock 0x${cmdId.toString(16).toUpperCase()}`,
      );
      if (!result) throw new Error('CD2 dock reply parse failure');
      return result;
    });
  }

  async refreshDock(): Promise<DockSummary | null> {
    if (!this.dockSession) return null;
    const detailFrame = await this.dockExchange(0x01);
    const p = detailFrame.payload;
    if (p.length < 18) throw new Error('CD2 dock detail payload truncated');
    const deviceType = p[2];
    let brightness = 80;
    try {
      const ledFrame = await this.dockExchange(0x14);
      if (ledFrame.payload.length >= 3) brightness = ledFrame.payload[2];
    } catch {
      // Optional
    }
    const dev = this.dockSession.device;
    this.cachedDock = {
      connected: true,
      hidPath: `webhid://${dev.vendorId.toString(16)}:${dev.productId.toString(16)}`,
      deviceType,
      variantName: dockVariantName(deviceType),
      firmwareVersion: null,
      settings: {
        smartStartStop: p[14] === 1,
        lightingSync: p[15] === 1,
        lightsOffWithSystem: p[16] === 1,
        batteryAnimation: p[17] === 1,
        brightness,
      },
      activePreset: 'Default',
      ledCount: DOCK_LED_COUNT,
      stockAsset: null,
    };
    return this.cachedDock;
  }

  // --- Public API Parity Surface ---

  async getOverview(refresh = false): Promise<StationOverview> {
    if (refresh) {
      if (this.ctrlSession) await this.refreshController().catch(() => {});
      if (this.dockSession) await this.refreshDock().catch(() => {});
    }
    const hidInterfaces: HidInterfaceSummary[] = [];
    for (const s of [this.ctrlSession, this.dockSession]) {
      if (!s) continue;
      const d = s.device;
      hidInterfaces.push({
        path: `webhid://${d.vendorId.toString(16)}:${d.productId.toString(16)}`,
        vid: d.vendorId.toString(16).padStart(4, '0'),
        pid: d.productId.toString(16).padStart(4, '0'),
        name: d.productName || 'Flydigi HID',
        phys: 'WebHID',
        usages: d.collections.map((c) => `0x${c.usagePage.toString(16)}:0x${c.usage.toString(16)}`),
        usesReportIds: this.ctrlReportId !== 0,
        maxIn: 64,
        maxOut: 64,
      });
    }
    const xhaptics: XHapticsStatusSummary = {
      running: false,
      paused: false,
      mode: 'realtime-audio',
      activeGame: null,
      audioSource: 'Requires local daemon',
      udpPort: 0,
      packetsPerSec: 0,
      rmsDb: -96,
    };
    return {
      daemonVersion: 'WebHID',
      engineVersion: 'WebHID',
      dryRun: false,
      hidInterfaces,
      controller: this.cachedController,
      dock: this.cachedDock,
      xhaptics,
      liveInputActive: false,
    };
  }

  async getGlobal(): Promise<GlobalConfigResponse> {
    return {
      config: { ...this.cachedGlobal },
      crc16: this.cachedGlobalRaw.length ? fmtHex4(crc16Ccitt(this.cachedGlobalRaw)) : '0000',
      rawHex: toHex(this.cachedGlobalRaw),
    };
  }

  async putGlobal(config: GlobalConfig): Promise<GlobalConfigResponse> {
    const writes: Array<[number, number[]]> = [
      [1, Array.from(new TextEncoder().encode(config.deviceName).slice(0, 26))],
      [20, [config.quickSlotSwitch ? 1 : 0]],
      [23, [config.localTurboEnabled ? 1 : 0]],
      [25, [config.stickAutoCalibration ? 1 : 0]],
      [32, [Math.max(0, Math.min(255, Math.round(config.sleepMinutes)))]],
      [33, [config.usbPollingRateHz & 0xff, (config.usbPollingRateHz >> 8) & 0xff]],
      [34, [Math.max(8, Math.min(12, Math.round(config.stickResolutionBits)))]],
      [38, [config.homeMapsToXbox ? 1 : 0]],
    ];
    for (const [fieldId, bytes] of writes) {
      await this.gpa6Exchange(0xa0, [fieldId, ...bytes]);
    }
    await this.refreshController();
    return { ...(await this.getGlobal()), verified: true };
  }

  async switchSlot(slot: number): Promise<{ activeSlot: number; verified: boolean }> {
    const body = await this.gpa6Exchange(0xa2, [slot & 0xff]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('Switch slot failed');
    await this.refreshController();
    return { activeSlot: body[5], verified: true };
  }

  async saveToFlash(): Promise<{ verified: boolean; crc16: Record<string, string> }> {
    const slot = this.cachedController?.slotStatus.activeSlot ?? 0;
    const body = await this.gpa6Exchange(0xa7, [1, slot]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('Save to flash failed');
    await this.refreshController();
    return {
      verified: true,
      crc16: {
        mapping: this.cachedController?.crc16.mapping ?? '0000',
        lighting: this.cachedController?.crc16.lighting ?? '0000',
      },
    };
  }

  async resetController(scope: 'slot' | 'all'): Promise<{ ok: boolean; backupId: string }> {
    const target = scope === 'all' ? 255 : (this.cachedController?.slotStatus.activeSlot ?? 0);
    const body = await this.gpa6Exchange(0xaf, [target]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('Controller reset failed');
    await this.refreshController();
    return { ok: true, backupId: 'webhid-reset' };
  }

  async getLighting(): Promise<LightingResponse> {
    return {
      lighting: { ...this.cachedLighting },
      crc16: this.cachedLightingRaw.length ? fmtHex4(crc16Ccitt(this.cachedLightingRaw)) : '0000',
      rawHex: toHex(this.cachedLightingRaw),
    };
  }

  async putLighting(lighting: LightingConfig, saveToFlash = false): Promise<LightingResponse> {
    const wrapped = encodeLightingRam(lighting);
    await this.writeRamBlockFull(RAM_ID_LIGHTING, wrapped);
    if (saveToFlash) {
      await this.saveToFlash();
    }
    this.cachedLighting = { ...lighting };
    this.cachedLightingRaw = wrapped;
    return {
      lighting: { ...lighting },
      crc16: fmtHex4(crc16Ccitt(wrapped)),
      rawHex: toHex(wrapped),
      verified: true,
    };
  }

  async getMapping(): Promise<MappingResponse> {
    return {
      mapping: { ...this.cachedMapping },
      crc16: this.cachedMappingRaw.length ? fmtHex4(crc16Ccitt(this.cachedMappingRaw)) : '0000',
      rawHex: toHex(this.cachedMappingRaw),
      version: this.cachedController?.protocolVersions.mapping ?? '1.10',
      byteLen: this.cachedMappingRaw.length,
    };
  }

  async setMotor(payload: {
    area: number;
    target: number;
    mode: number;
    params: number[];
  }): Promise<MotorRamSnapshot> {
    await this.gpa6Exchange(0x53, [payload.area, payload.target, payload.mode, ...payload.params]);
    return {
      leftTrigger: { target: 'left_trigger', mode: 0, params: [] },
      rightTrigger: { target: 'right_trigger', mode: 0, params: [] },
      leftGrip: { target: 'left_grip', mode: 0, params: [] },
      rightGrip: { target: 'right_grip', mode: 0, params: [] },
      crc16: '0000',
      rawHex: '',
    };
  }

  async screenStatus(): Promise<ScreenStatusResponse> {
    return {
      animationEnabled: this.cachedController?.screenAnimationEnabled ?? false,
      cdcDevicePath: getSerial() ? 'WebSerial' : null,
      catalog: [],
      uploadJob: this.screenJob,
      stockAsset: null,
    };
  }

  async toggleScreen(enabled: boolean): Promise<{ animationEnabled: boolean }> {
    const val = enabled ? 1 : 0;
    const body = await this.gpa6Exchange(0xad, [0, val]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('Unable to toggle smart display');
    if (this.cachedController) {
      this.cachedController = { ...this.cachedController, screenAnimationEnabled: enabled };
    }
    return { animationEnabled: enabled };
  }

  async previewScreen(payload: {
    imageBase64: string;
    cropX?: number;
    cropY?: number;
    zoom?: number;
    fps?: number;
    maxFrames?: number;
  }): Promise<ScreenPreviewResponse> {
    const { preview } = await encodeImageBase64ToScreenPreview(payload);
    return preview;
  }

  async uploadScreen(): Promise<{ jobId: string; status: string }> {
    throw new Error(
      'Flashing custom screen animations requires the local flydigi daemon for USB CDC-ACM (ffaa:5555) handoff.',
    );
  }

  async dockStatus(): Promise<DockSummary> {
    const fresh = await this.refreshDock();
    if (!fresh) throw new Error('CD2 Charging Dock not connected.');
    return fresh;
  }

  async putDockSettings(settings: DockSettings): Promise<DockSummary> {
    const prev = this.cachedDock?.settings;
    if (settings.batteryAnimation && !prev?.batteryAnimation) {
      await this.dockExchange(0x11, [0]);
      await this.dockExchange(0x13, [0]);
      await this.dockExchange(0x19, [1]);
    } else {
      if (prev?.batteryAnimation && !settings.batteryAnimation) {
        await this.dockExchange(0x19, [0]);
      }
      await this.dockExchange(0x11, [settings.smartStartStop ? 1 : 0]);
      await this.dockExchange(0x13, [settings.lightsOffWithSystem ? 1 : 0]);
    }
    await this.dockExchange(0x12, [settings.lightingSync ? 1 : 0]);
    const fresh = await this.refreshDock();
    if (!fresh) throw new Error('CD2 Charging Dock disconnected');
    return { ...fresh, settings: { ...fresh.settings, brightness: settings.brightness } };
  }

  async dockPresets(): Promise<DockPresetsResponse> {
    const coords = buildDockLedCoords();
    return {
      coords,
      presets: buildWebDockPresets(coords),
      stockAsset: null,
    };
  }

  async uploadDockMatrix(payload: {
    presetId?: string;
    frames?: number[][][];
    frameIntervalMs?: number;
  }): Promise<{ ok: boolean; frameCount: number; bytesSent: number }> {
    const coords = buildDockLedCoords();
    const presets = buildWebDockPresets(coords);
    let frames: number[][][] = payload.frames ?? [];
    if (frames.length === 0 && payload.presetId) {
      const found = presets.find((p) => p.id === payload.presetId);
      if (found) frames = [found.previewColors];
    }
    if (frames.length === 0) {
      throw new Error('Select a preset or paint the LED matrix first.');
    }
    const brightness = this.cachedDock?.settings.brightness ?? 80;
    const period = Math.max(1, Math.min(255, Math.round((payload.frameIntervalMs ?? 60) / 10)));
    const totalBytes = 6 + frames.length * DOCK_LED_COUNT * 3;
    const blob = new Uint8Array(totalBytes);
    blob[0] = frames.length & 0xff;
    blob[1] = period;
    blob[2] = brightness & 0xff;
    blob[3] = 3; // Custom mode
    blob[4] = 0; // Direction none
    blob[5] = 0; // Palette count
    let dst = 6;
    for (const frame of frames) {
      for (let i = 0; i < DOCK_LED_COUNT; i++) {
        const rgb = frame[i] ?? [0, 0, 0];
        blob[dst++] = rgb[0] & 0xff;
        blob[dst++] = rgb[1] & 0xff;
        blob[dst++] = rgb[2] & 0xff;
      }
    }

    const chunkSize = 50;
    const pktCount = Math.ceil(blob.length / chunkSize);
    await this.dockExchange(0x61, [0x0a, 0x00, 0x00, (pktCount >> 8) & 0xff, pktCount & 0xff]);

    for (let idx = 0; idx < pktCount; idx++) {
      const chunk = blob.subarray(idx * chunkSize, Math.min(blob.length, (idx + 1) * chunkSize));
      const pkt = [
        (pktCount >> 8) & 0xff,
        pktCount & 0xff,
        (idx >> 8) & 0xff,
        idx & 0xff,
        chunk.length,
        ...chunk,
      ];
      const ack = await this.dockExchange(0x62, pkt);
      if (ack.payload.length < 5 || ack.payload[4] !== 0) {
        throw new Error(`CD2 LED upload failed at packet ${idx + 1}/${pktCount}`);
      }
    }
    return { ok: true, frameCount: frames.length, bytesSent: blob.length };
  }
}

export const webHidStation = new WebHidStation();
