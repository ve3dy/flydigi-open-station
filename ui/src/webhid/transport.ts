/**
 * Direct browser WebHID transport adapters for:
 * - GPA6 (Apex 6 / 6 Pro, Vader 5 / 5 Pro)
 * - Flydigi V2 (Apex 5, Direwolf 4 — Report ID 0x03)
 * - Classic V1 (Apex 3/4, Vader 2/3/4, Direwolf 1/2/3, Dune Fox — Report ID 0x05/0x04)
 * - CD2 Charging Dock (37d7:6001 — 64B chunked 162-LED matrix + behavior toggles)
 */
import type {
  ControllerProtocolFamily,
  DockSettings,
  LightingConfig,
  MappingConfig,
} from '../types/api';
import { DEFAULT_LIGHTING, DEFAULT_MAPPING } from '../data/hardware';
import { crc32Ieee, formatFwBcd, sum8, toHex } from './crc';
import type { WebHidDevice, WebHidInputReportEvent } from './types';

// ============================================================================
// Serialized WebHID Channel (one lock + inputreport listener per HIDDevice)
// ============================================================================

interface PendingWaiter {
  match: (reportId: number, data: Uint8Array) => boolean;
  resolve: (frame: { reportId: number; data: Uint8Array }) => void;
  reject: (err: Error) => void;
  timer: number;
}

export class WebHidChannel {
  readonly device: WebHidDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private waiters: PendingWaiter[] = [];
  private readonly onReport = (ev: Event) => {
    const e = ev as WebHidInputReportEvent;
    const view = e.data;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.match(e.reportId, bytes)) {
        this.waiters.splice(i, 1);
        window.clearTimeout(w.timer);
        w.resolve({ reportId: e.reportId, data: bytes });
        return;
      }
    }
  };

  constructor(device: WebHidDevice) {
    this.device = device;
    device.addEventListener('inputreport', this.onReport);
  }

  async ensureOpen(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
  }

  dispose(): void {
    this.device.removeEventListener('inputreport', this.onReport);
    for (const w of this.waiters.splice(0)) {
      window.clearTimeout(w.timer);
      w.reject(new Error('WebHID device disconnected'));
    }
  }

  /** Serialize every HID command sequence on this device so replies never interleave. */
  withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async sendAndWait(
    reportId: number,
    payload: Uint8Array,
    match: (rxReportId: number, data: Uint8Array) => boolean,
    timeoutMs = 1500,
  ): Promise<{ reportId: number; data: Uint8Array }> {
    await this.ensureOpen();
    let resolveFn!: (frame: { reportId: number; data: Uint8Array }) => void;
    let rejectFn!: (err: Error) => void;
    const promise = new Promise<{ reportId: number; data: Uint8Array }>((res, rej) => {
      resolveFn = res;
      rejectFn = rej;
    });
    const timer = window.setTimeout(() => {
      const idx = this.waiters.indexOf(waiter);
      if (idx >= 0) this.waiters.splice(idx, 1);
      rejectFn(new Error(`WebHID response timeout (${timeoutMs}ms)`));
    }, timeoutMs);
    const waiter: PendingWaiter = { match, resolve: resolveFn, reject: rejectFn, timer };
    this.waiters.push(waiter);
    this.device.sendReport(reportId, payload as unknown as BufferSource).catch((err) => {
      const idx = this.waiters.indexOf(waiter);
      if (idx >= 0) this.waiters.splice(idx, 1);
      window.clearTimeout(timer);
      rejectFn(err instanceof Error ? err : new Error(String(err)));
    });
    return promise;
  }

  async sendFireAndForget(reportId: number, payload: Uint8Array): Promise<void> {
    await this.ensureOpen();
    await this.device.sendReport(reportId, payload as unknown as BufferSource);
  }
}

export function detectPrivateOutputReportId(device: WebHidDevice, fallback = 0): number {
  for (const col of device.collections ?? []) {
    if (col.usagePage === 0xff00 || col.usagePage === 0xffa0) {
      const out = col.outputReports ?? [];
      if (out.length > 0) return out[0].reportId;
    }
  }
  const firstOut = device.collections?.[0]?.outputReports?.[0];
  return firstOut ? firstOut.reportId : fallback;
}

// ============================================================================
// GPA6 / Flydigi V2 WebHID Client
// ============================================================================

export interface WebGpa6DeviceInfo {
  deviceId: number;
  connectionMode: number;
  macAddr: string;
  batteryLevel: number;
  chargeState: number;
  fwMain: string;
  fwRecv: string;
  fwSi: string;
  fwTrigger: string;
  fwScreen: string;
  fwRf: string;
  features: number;
}

export interface WebSlotStatus {
  activeSlot: number;
  slotCrc16: [number, number, number, number];
  globalCrc16: number;
}

export function buildGpa6Body(command: number, payload: Uint8Array | number[] = []): Uint8Array {
  if (payload.length > 27) {
    throw new Error(`GPA6 payload ${payload.length} exceeds 27 bytes`);
  }
  const body = new Uint8Array(32);
  body[0] = 0x5a;
  body[1] = 0xa5;
  body[2] = command & 0xff;
  body[3] = (payload.length + 2) & 0xff;
  for (let i = 0; i < payload.length; i++) {
    body[4 + i] = payload[i] & 0xff;
  }
  body[31] = sum8(body, 2, 31);
  return body;
}

export function parseGpa6Reply(raw: Uint8Array): Uint8Array | null {
  let start = -1;
  if (raw.length >= 32 && raw[0] === 0x5a && raw[1] === 0xa5) start = 0;
  else if (raw.length >= 33 && raw[1] === 0x5a && raw[2] === 0xa5) start = 1;
  if (start < 0) return null;
  const body = raw.subarray(start, start + 32);
  return sum8(body, 2, 31) === body[31] ? body : null;
}

export class Gpa6WebClient {
  readonly channel: WebHidChannel;
  readonly reportId: number;
  readonly protocol: ControllerProtocolFamily;

  constructor(channel: WebHidChannel, protocol: ControllerProtocolFamily) {
    this.channel = channel;
    this.protocol = protocol;
    const detected = detectPrivateOutputReportId(channel.device, protocol === 'v2' ? 3 : 0);
    this.reportId = protocol === 'v2' ? (detected || 3) : detected;
  }

  private exchange(command: number, payload: Uint8Array | number[] = [], timeoutMs = 1500): Promise<Uint8Array> {
    const body = buildGpa6Body(command, payload);
    return this.channel.withLock(async () => {
      const rx = await this.channel.sendAndWait(
        this.reportId,
        body,
        (_rid, data) => {
          const parsed = parseGpa6Reply(data);
          return parsed !== null && parsed[2] === command;
        },
        timeoutMs,
      );
      const parsed = parseGpa6Reply(rx.data);
      if (!parsed) throw new Error(`Invalid GPA6 reply for 0x${command.toString(16)}`);
      return parsed;
    });
  }

  private exchangeV21(
    command: number,
    payload: Uint8Array | number[],
    accept: (body: Uint8Array) => boolean,
    timeoutMs = 1500,
  ): Promise<Uint8Array> {
    const body = buildGpa6Body(command, payload);
    return this.channel.withLock(async () => {
      const rx = await this.channel.sendAndWait(
        this.reportId,
        body,
        (_rid, data) => {
          const parsed = parseGpa6Reply(data);
          return parsed !== null && parsed[2] === command && accept(parsed);
        },
        timeoutMs,
      );
      const parsed = parseGpa6Reply(rx.data);
      if (!parsed) throw new Error(`Invalid GPA6 v21 reply for 0x${command.toString(16)}`);
      return parsed;
    });
  }

  async getDeviceInfo(): Promise<WebGpa6DeviceInfo> {
    const body = await this.exchange(0x01);
    if (body[3] !== 1 || body[4] !== 0) {
      throw new Error(`GPA6 0x01 failed (status=${body[4]})`);
    }
    const p = body.subarray(5, 31);
    const be16 = (idx: number) => (p[idx] << 8) | p[idx + 1];
    return {
      deviceId: p[0],
      connectionMode: p[1],
      macAddr: toHex(p.subarray(2, 6)),
      batteryLevel: p[6] & 0x0f,
      chargeState: (p[6] >>> 4) & 0x0f,
      fwMain: formatFwBcd(be16(10)),
      fwRecv: formatFwBcd(be16(12)),
      fwSi: formatFwBcd(be16(14)),
      fwTrigger: formatFwBcd(be16(16)),
      fwScreen: formatFwBcd(be16(18)),
      fwRf: formatFwBcd(be16(22)),
      features: p[24],
    };
  }

  async getUuid(): Promise<string> {
    const body = await this.exchange(0x04);
    if (body[3] !== 1 || body[4] !== 0) return '0000000000000000';
    return toHex(body.subarray(5, 21));
  }

  async getSlotStatus(): Promise<WebSlotStatus> {
    const body = await this.exchange(0xa1);
    if (body[3] !== 1 || body[4] !== 0) {
      throw new Error(`GPA6 0xA1 slot status failed (status=${body[4]})`);
    }
    const le16 = (i: number) => body[i] | (body[i + 1] << 8);
    return {
      activeSlot: body[5],
      slotCrc16: [le16(6), le16(8), le16(10), le16(12)],
      globalCrc16: le16(14),
    };
  }

  async readRamBlock(ramId: number): Promise<Uint8Array> {
    const q = await this.exchangeV21(0xa3, [1, ramId], (b) => b[3] === 1 && b[5] === ramId);
    if (q[4] !== 0) throw new Error(`0xA3 query ramId=${ramId} status=${q[4]}`);
    const totalLen = q[7] | (q[8] << 8);
    const expectedCrc = (q[9] | (q[10] << 8) | (q[11] << 16) | (q[12] << 24)) >>> 0;

    const out = new Uint8Array(totalLen);
    const chunks = Math.ceil(totalLen / 16);
    let offset = 0;
    for (let idx = 0; idx < chunks; idx++) {
      const r = await this.exchangeV21(
        0xa3,
        [0, ramId, idx & 0xff, 16],
        (b) => b[3] === 0 && b[5] === ramId && b[9] === (idx & 0xff),
      );
      if (r[4] !== 0) throw new Error(`0xA3 chunk ${idx} ramId=${ramId} status=${r[4]}`);
      const count = Math.min(16, r[10], totalLen - offset);
      out.set(r.subarray(11, 11 + count), offset);
      offset += count;
    }
    const actualCrc = crc32Ieee(out);
    if (actualCrc !== expectedCrc) {
      throw new Error(`RAM ${ramId} CRC32 mismatch`);
    }
    return out;
  }

  async writeRamBlockFull(ramId: number, data: Uint8Array): Promise<void> {
    const totalLen = data.length;
    const crc = crc32Ieee(data);

    // FULL_BEGIN: [0, ramId, len:u16_le, crc32:u32_le]
    const begin = new Uint8Array([
      0,
      ramId,
      totalLen & 0xff,
      (totalLen >>> 8) & 0xff,
      crc & 0xff,
      (crc >>> 8) & 0xff,
      (crc >>> 16) & 0xff,
      (crc >>> 24) & 0xff,
    ]);
    const bAck = await this.exchangeV21(0xa4, begin, (b) => b[3] === 0 && b[5] === ramId);
    if (bAck[4] !== 0) throw new Error(`0xA4 FULL_BEGIN ramId=${ramId} status=${bAck[4]}`);

    for (let off = 0; off < totalLen; off += 16) {
      const slice = data.subarray(off, Math.min(totalLen, off + 16));
      const pkt = new Uint8Array(4 + slice.length);
      pkt[0] = 1;
      pkt[1] = off & 0xff;
      pkt[2] = (off >>> 8) & 0xff;
      pkt[3] = slice.length;
      pkt.set(slice, 4);
      const cAck = await this.exchangeV21(0xa4, pkt, (b) => b[3] === 1 && b[5] === ramId);
      if (cAck[4] !== 0) throw new Error(`0xA4 FULL_CHUNK offset=${off} status=${cAck[4]}`);
    }

    const commit = new Uint8Array([
      2,
      totalLen & 0xff,
      (totalLen >>> 8) & 0xff,
      crc & 0xff,
      (crc >>> 8) & 0xff,
      (crc >>> 16) & 0xff,
      (crc >>> 24) & 0xff,
    ]);
    const ack = await this.exchangeV21(0xa4, commit, (b) => b[3] === 2 && b[5] === ramId);
    const finalLen = ack[7] | (ack[8] << 8);
    const finalCrc = (ack[9] | (ack[10] << 8) | (ack[11] << 16) | (ack[12] << 24)) >>> 0;
    if (finalLen !== totalLen || finalCrc !== crc) {
      throw new Error(`0xA4 COMMIT mismatch for ramId=${ramId}`);
    }
  }

  async setGlobalField(payload: Uint8Array): Promise<void> {
    const body = await this.exchange(0xa0, payload);
    if (body[3] !== 1 || body[4] !== 0 || body[5] !== 0) {
      throw new Error(`0xA0 SetDeviceConfig field=${payload[0]} failed`);
    }
  }

  async switchSlot(slot: number): Promise<WebSlotStatus> {
    const body = await this.exchange(0xa2, [slot & 0xff]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('0xA2 switchSlot failed');
    const le16 = (i: number) => body[i] | (body[i + 1] << 8);
    return {
      activeSlot: body[5],
      slotCrc16: [le16(6), le16(8), le16(10), le16(12)],
      globalCrc16: le16(14),
    };
  }

  async saveSlot(slot: number): Promise<void> {
    const body = await this.exchange(0xa7, [1, slot & 0xff]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('0xA7 saveSlot failed');
  }

  async resetConfig(target: number): Promise<void> {
    const body = await this.exchange(0xaf, [target & 0xff]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('0xAF resetConfig failed');
  }

  async setMotor(area: number, target: number, mode: number, params: number[]): Promise<void> {
    if (this.protocol === 'v2') {
      const p5 = [params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0, params[4] ?? 0];
      const sides = target === 2 ? [1, 2] : [target === 1 ? 2 : 1];
      for (const side of sides) {
        const body = new Uint8Array(32);
        body[0] = 0x5a;
        body[1] = 0xa5;
        body[2] = 0x51;
        body[3] = 10;
        body[4] = 1;
        body[5] = side;
        body[6] = mode;
        body.set(p5, 7);
        await this.channel.sendFireAndForget(this.reportId, body);
      }
      return;
    }
    const body = await this.exchange(0x53, [area & 0xff, target & 0xff, mode & 0xff, ...params]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('0x53 setMotor failed');
  }

  async sendRumble(low: number, high: number, lt: number, rt: number): Promise<void> {
    const body = new Uint8Array(32);
    body[0] = 0x5a;
    body[1] = 0xa5;
    body[2] = 0x12;
    body[3] = 6;
    body[4] = low & 0xff;
    body[5] = high & 0xff;
    body[6] = lt & 0xff;
    body[7] = rt & 0xff;
    await this.channel.sendFireAndForget(this.reportId, body);
  }

  async getLcdDefaultAnimation(): Promise<boolean> {
    try {
      const body = await this.exchange(0xac);
      if (body[3] === 1 && body[4] === 0 && body[5] === 1) {
        return body[7] === 1;
      }
    } catch {
      // Non-screen models do not implement 0xAC
    }
    return true;
  }

  async setLcdDefaultAnimation(enabled: boolean): Promise<void> {
    const body = await this.exchange(0xad, [0, enabled ? 1 : 0]);
    if (body[3] !== 1 || body[4] !== 0) throw new Error('0xAD setLcdDefaultAnimation failed');
  }

  async getTakeoverActive(): Promise<boolean> {
    try {
      const body = await this.exchange(0x10);
      return body[3] === 1 && body[4] === 0 && body[5] !== 0;
    } catch {
      return false;
    }
  }

  async sendTestBridge(payload: number[]): Promise<void> {
    const body = new Uint8Array(32);
    body[0] = 0x5a;
    body[1] = 0xa5;
    body[2] = 0x34;
    body[3] = payload.length & 0xff;
    body.set(payload, 4);
    body[31] = sum8(body, 2, 31);
    await this.channel.sendFireAndForget(this.reportId, body);
  }
}

// ============================================================================
// Classic V1 (0x05 DInput) WebHID Client (with transport safety firewall)
// ============================================================================

const BLOCKED_V1_OPCODES = new Set([0xf4, 0xf5, 0xf6]);

export class ClassicV1WebClient {
  readonly channel: WebHidChannel;
  readonly reportId: number;

  constructor(channel: WebHidChannel) {
    this.channel = channel;
    this.reportId = detectPrivateOutputReportId(channel.device, 0x05) || 0x05;
  }

  private assertSafe(opcode: number): void {
    if (BLOCKED_V1_OPCODES.has(opcode)) {
      throw new Error(`Safety firewall blocked Classic V1 flash/boot opcode 0x${opcode.toString(16)}`);
    }
  }

  async getDeviceInfo(): Promise<{
    deviceId: number;
    activeSlot: number;
    fwMain: string;
    batteryPercent: number;
    wired: boolean;
  }> {
    this.assertSafe(0xec);
    const req = new Uint8Array(11);
    req[0] = 0xec;
    const rx = await this.channel.withLock(() =>
      this.channel.sendAndWait(
        this.reportId,
        req,
        (_rid, d) => d.length >= 16 && (d[15] === 0xec || d[14] === 0xec),
      ),
    );
    const d = rx.data;
    const off = d[15] === 0xec ? 0 : -1;
    const raw = (idx: number) => d[idx + off] ?? 0;
    const fwBcd = (raw(24) << 8) | raw(23);
    return {
      deviceId: raw(18),
      activeSlot: raw(19) & 0x03,
      fwMain: formatFwBcd(fwBcd),
      batteryPercent: Math.min(100, raw(22)),
      wired: (raw(20) & 0x01) !== 0,
    };
  }

  async sendRumble(low: number, high: number, lt: number, rt: number): Promise<void> {
    this.assertSafe(0x0f);
    const req = new Uint8Array(11);
    req[0] = 0x0f;
    req[1] = low & 0xff;
    req[2] = high & 0xff;
    req[3] = lt & 0xff;
    req[4] = rt & 0xff;
    await this.channel.sendFireAndForget(this.reportId, req);
  }

  async sendForceTrigger(side: number, mode: number, params: number[]): Promise<void> {
    this.assertSafe(0xa0);
    const req = new Uint8Array(11);
    req[0] = 0xa0;
    req[1] = 0; // apply=0 (RAM only, never burn flash)
    req[2] = side & 0xff;
    req[3] = mode & 0xff;
    for (let i = 0; i < 5; i++) req[4 + i] = (params[i] ?? 0) & 0xff;
    await this.channel.sendFireAndForget(this.reportId, req);
  }

  defaultMapping(): MappingConfig {
    const m: MappingConfig = structuredClone(DEFAULT_MAPPING);
    m.layerCount = 1;
    m.layers = [m.layers[0]];
    return m;
  }

  defaultLighting(): LightingConfig {
    return structuredClone(DEFAULT_LIGHTING);
  }
}

// ============================================================================
// CD2 Charging Dock (37d7:6001) WebHID Client
// ============================================================================

const DOCK_VARIANT_NAMES: Record<number, string> = {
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

const DOCK_LED_ROWS = [14, 15, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];

export function buildDockBody(cmdId: number, payload: Uint8Array | number[] = []): Uint8Array {
  const reportLen = cmdId === 0x62 ? 64 : 32;
  const body = new Uint8Array(reportLen);
  body[0] = 0x5a;
  body[1] = 0xa5;
  body[2] = cmdId & 0xff;
  body[3] = (payload.length + 2) & 0xff;
  for (let i = 0; i < payload.length; i++) body[4 + i] = payload[i] & 0xff;
  const csPos = 4 + payload.length;
  body[csPos] = sum8(body, 2, csPos);
  return body;
}

export function parseDockReply(raw: Uint8Array): { cmdId: number; payload: Uint8Array } | null {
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
      return { cmdId, payload: frame.subarray(4, csPos) };
    }
  }
  return null;
}

export function buildDockLedCoords(): Array<{
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
}> {
  const coords: Array<{ index: number; row: number; col: number; x: number; y: number }> = [];
  let index = 0;
  for (let r = 0; r < DOCK_LED_ROWS.length; r++) {
    const cols = DOCK_LED_ROWS[r];
    const y = r / (DOCK_LED_ROWS.length - 1);
    const xOff = (16 - cols) * 0.5;
    for (let c = 0; c < cols; c++) {
      coords.push({ index: index++, row: r, col: c, x: Math.max(0, Math.min(1, (c + xOff) / 15)), y });
    }
  }
  return coords;
}

export function generateDockPresetFrames(presetId: string): [number, number, number][][] {
  const coords = buildDockLedCoords();
  const frames: [number, number, number][][] = [];
  const count = presetId === 'off' || presetId === 'solid' || presetId === 'gradient' ? 1 : 50;
  for (let f = 0; f < count; f++) {
    const phase = f / count;
    const frame: [number, number, number][] = [];
    for (const { x, y } of coords) {
      if (presetId === 'off') {
        frame.push([0, 0, 0]);
      } else if (presetId === 'solid') {
        frame.push([11, 95, 215]);
      } else if (presetId === 'rainbow') {
        const h = (((x + y) * 0.5 - phase) % 1 + 1) % 1;
        const h6 = h * 6;
        const s = Math.floor(h6);
        const frac = h6 - s;
        const q = 1 - frac;
        const rgb: [number, number, number] =
          s === 0 ? [1, frac, 0]
            : s === 1 ? [q, 1, 0]
              : s === 2 ? [0, 1, frac]
                : s === 3 ? [0, q, 1]
                  : s === 4 ? [frac, 0, 1]
                    : [1, 0, q];
        frame.push([
          Math.round(rgb[0] * 255),
          Math.round(rgb[1] * 255),
          Math.round(rgb[2] * 255),
        ]);
      } else if (presetId === 'breath') {
        const w = 0.15 + 0.85 * (0.5 - 0.5 * Math.cos(Math.PI * 2 * phase));
        frame.push([Math.round(11 * w), Math.round(150 * w), Math.round(255 * w)]);
      } else {
        const t = (((x + y) * 0.5 - phase) % 1 + 1) % 1;
        const r = Math.round(11 + (200 - 11) * t);
        const g = Math.round(180 * (1 - Math.abs(t - 0.5) * 1.4));
        const b = Math.round(255 * (1 - t * 0.6));
        frame.push([r, g, b]);
      }
    }
    frames.push(frame);
  }
  return frames;
}

export class DockWebClient {
  readonly channel: WebHidChannel;
  readonly reportId: number;

  constructor(channel: WebHidChannel) {
    this.channel = channel;
    this.reportId = detectPrivateOutputReportId(channel.device, 0);
  }

  private exchange(cmdId: number, payload: Uint8Array | number[] = []): Promise<{ cmdId: number; payload: Uint8Array }> {
    const body = buildDockBody(cmdId, payload);
    return this.channel.withLock(async () => {
      const rx = await this.channel.sendAndWait(this.reportId, body, (_rid, data) => {
        const parsed = parseDockReply(data);
        return parsed !== null && parsed.cmdId === cmdId;
      });
      const parsed = parseDockReply(rx.data);
      if (!parsed) throw new Error(`Invalid CD2 dock reply for 0x${cmdId.toString(16)}`);
      return parsed;
    });
  }

  async getDetail(): Promise<{
    deviceType: number;
    variantName: string;
    settings: DockSettings;
  }> {
    const frame = await this.exchange(0x01);
    const p = frame.payload;
    if (p.length < 18) throw new Error('CD2 dock detail payload too short');
    const deviceType = p[2];
    return {
      deviceType,
      variantName: DOCK_VARIANT_NAMES[deviceType] ?? `CD2 #${deviceType}`,
      settings: {
        smartStartStop: p[14] === 1,
        lightingSync: p[15] === 1,
        lightsOffWithSystem: p[16] === 1,
        batteryAnimation: p[17] === 1,
        brightness: 100,
      },
    };
  }

  async getUid(): Promise<string> {
    try {
      const frame = await this.exchange(0x04);
      if (frame.payload.length >= 15) {
        return toHex(frame.payload.subarray(2, 15));
      }
    } catch {
      // Optional
    }
    return '';
  }

  async getBrightness(): Promise<number> {
    try {
      const frame = await this.exchange(0x14);
      if (frame.payload.length >= 6) return frame.payload[2];
    } catch {
      // Fallback
    }
    return 100;
  }

  async applySettings(next: DockSettings, prev: DockSettings): Promise<void> {
    // Enforce mutual exclusion between smartStartStop (0x11) and batteryAnimation (0x19)
    if (next.smartStartStop && !prev.smartStartStop) {
      await this.exchange(0x19, [0]);
      await this.exchange(0x11, [1]);
    } else if (next.batteryAnimation && !prev.batteryAnimation) {
      await this.exchange(0x11, [0]);
      await this.exchange(0x19, [1]);
    } else {
      if (next.smartStartStop !== prev.smartStartStop) {
        await this.exchange(0x11, [next.smartStartStop ? 1 : 0]);
      }
      if (next.batteryAnimation !== prev.batteryAnimation) {
        await this.exchange(0x19, [next.batteryAnimation ? 1 : 0]);
      }
    }
    if (next.lightingSync !== prev.lightingSync) {
      await this.exchange(0x12, [next.lightingSync ? 1 : 0]);
    }
    if (next.lightsOffWithSystem !== prev.lightsOffWithSystem) {
      await this.exchange(0x13, [next.lightsOffWithSystem ? 1 : 0]);
    }
  }

  async uploadFrames(
    frames: number[][][],
    frameIntervalMs: number,
    brightness = 100,
  ): Promise<{ frameCount: number; bytesSent: number }> {
    const clampedFrames = frames.slice(0, 100);
    const period = Math.max(1, Math.min(255, Math.round(frameIntervalMs / 10)));
    const totalBytes = 6 + clampedFrames.length * 162 * 3;
    const blob = new Uint8Array(totalBytes);
    blob[0] = clampedFrames.length;
    blob[1] = period;
    blob[2] = Math.max(0, Math.min(100, brightness));
    blob[3] = 3; // Custom mode
    blob[4] = 0; // Direction none
    blob[5] = 0; // Palette count
    let pos = 6;
    for (const frame of clampedFrames) {
      for (let i = 0; i < 162; i++) {
        const rgb = frame[i] ?? [0, 0, 0];
        blob[pos++] = rgb[0] & 0xff;
        blob[pos++] = rgb[1] & 0xff;
        blob[pos++] = rgb[2] & 0xff;
      }
    }

    const pktCount = Math.ceil(blob.length / 50);
    const cntHi = (pktCount >>> 8) & 0xff;
    const cntLo = pktCount & 0xff;
    const startAck = await this.exchange(0x61, [0x0a, 0x00, 0x00, cntHi, cntLo]);
    if (startAck.payload.length > 0 && startAck.payload[0] !== 0) {
      throw new Error(`CD2 0x61 upload start rejected (${startAck.payload[0]})`);
    }

    for (let idx = 0; idx < pktCount; idx++) {
      const slice = blob.subarray(idx * 50, Math.min(blob.length, (idx + 1) * 50));
      const pkt = new Uint8Array(5 + slice.length);
      pkt[0] = cntHi;
      pkt[1] = cntLo;
      pkt[2] = (idx >>> 8) & 0xff;
      pkt[3] = idx & 0xff;
      pkt[4] = slice.length;
      pkt.set(slice, 5);
      const ack = await this.exchange(0x62, pkt);
      if (ack.payload.length < 5 || ack.payload[4] !== 0) {
        throw new Error(`CD2 0x62 chunk ${idx} rejected`);
      }
    }
    return { frameCount: clampedFrames.length, bytesSent: blob.length };
  }
}
