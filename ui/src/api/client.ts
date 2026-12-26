import type {
  DockPresetsResponse,
  DockSettings,
  DockSummary,
  FirmwareCheckResponse,
  GlobalConfig,
  GlobalConfigResponse,
  LightingConfig,
  LightingResponse,
  MappingConfig,
  MappingResponse,
  MotorRamSnapshot,
  ProfilesListResponse,
  RawRamDump,
  ScreenPreviewResponse,
  ScreenStatusResponse,
  StationOverview,
  StockDockAssetStatus,
  StockScreenAssetStatus,
  XHapticsConfig,
  XHapticsGameRule,
  XHapticsProfilesResponse,
  XHapticsStatusResponse,
} from '../types/api';
import {
  getTransportCapabilities,
  type TransportCapabilities,
  type WebHidTarget,
  webHidStation,
} from './webhid';

export { getTransportCapabilities, type TransportCapabilities, type WebHidTarget };

export type TransportMode = 'daemon' | 'webhid' | 'offline';

const DEFAULT_LOCAL_DAEMON = 'http://127.0.0.1:18757';
let activeTransport: TransportMode = 'offline';

export function getTransportMode(): TransportMode {
  return activeTransport;
}

export function onWebHidChange(cb: () => void): () => void {
  return webHidStation.onChange(cb);
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

export function isHostedOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return !isLocalHostname(window.location.hostname);
}

export function getDaemonOrigin(): string {
  const envUrl = (import.meta.env?.VITE_DAEMON_URL as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem('flydigi.daemonUrl')?.trim();
      if (saved) return saved.replace(/\/+$/, '');
    } catch {
      // Ignore storage restrictions
    }
    if (isHostedOrigin()) {
      return DEFAULT_LOCAL_DAEMON;
    }
  }
  return '';
}

async function req<T>(path: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const base = getDaemonOrigin();
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${base}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      signal: controller?.signal,
      ...init,
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { error: text };
      }
    }
    if (!res.ok) {
      const errMsg =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? String(parsed.error)
          : `HTTP ${res.status} ${res.statusText}`;
      throw new Error(errMsg);
    }
    return parsed as T;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export function wsUrl(path: string): string {
  const base = getDaemonOrigin();
  if (base) {
    const parsed = new URL(base);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}${path}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

async function fetchOverviewHybrid(refreshHardware: boolean): Promise<StationOverview> {
  // On hosted origins (e.g. openflydigi.pages.dev), prioritize standard browser WebHID first
  // so paired devices reconnect immediately without triggering local network prompts.
  if (isHostedOrigin()) {
    const reconnected = await webHidStation.autoReconnect().catch(() => false);
    if (reconnected || webHidStation.hasConnectedHardware()) {
      activeTransport = 'webhid';
      return webHidStation.getOverview(refreshHardware);
    }
    try {
      const ov = refreshHardware
        ? await req<StationOverview>('/api/station/refresh', { method: 'POST' }, 1200)
        : await req<StationOverview>('/api/station/overview', undefined, 800);
      activeTransport = 'daemon';
      return ov;
    } catch {
      // No local daemon running
    }
    activeTransport = 'offline';
    throw new Error('No hardware connected');
  }

  // On local daemon origin (127.0.0.1:18757 / localhost), prefer the native local daemon.
  try {
    const ov = refreshHardware
      ? await req<StationOverview>('/api/station/refresh', { method: 'POST' }, 2500)
      : await req<StationOverview>('/api/station/overview', undefined, 1600);
    activeTransport = 'daemon';
    return ov;
  } catch {
    // Daemon not reachable; try browser WebHID auto-reconnect
  }

  const reconnected = await webHidStation.autoReconnect().catch(() => false);
  if (reconnected || webHidStation.hasConnectedHardware()) {
    activeTransport = 'webhid';
    return webHidStation.getOverview(refreshHardware);
  }

  activeTransport = 'offline';
  throw new Error('No hardware connected');
}

export async function connectWebHidDevice(target: WebHidTarget = 'any'): Promise<StationOverview> {
  const ov = await webHidStation.requestDevice(target);
  activeTransport = 'webhid';
  return ov;
}

function daemonOnlyError(feature: string): Promise<never> {
  return Promise.reject(
    new Error(`${feature} requires the local flydigi daemon running on this computer.`),
  );
}

export const api = {
  overview: () => fetchOverviewHybrid(false),
  refresh: () => fetchOverviewHybrid(true),

  getGlobal: () =>
    activeTransport === 'webhid'
      ? webHidStation.getGlobal()
      : req<GlobalConfigResponse>('/api/station/controller/global'),
  putGlobal: (config: GlobalConfig) =>
    activeTransport === 'webhid'
      ? webHidStation.putGlobal(config)
      : req<GlobalConfigResponse>('/api/station/controller/global', {
          method: 'PUT',
          body: JSON.stringify(config),
        }),
  switchSlot: (slot: number) =>
    activeTransport === 'webhid'
      ? webHidStation.switchSlot(slot)
      : req<{ activeSlot: number; verified: boolean }>('/api/station/controller/slot', {
          method: 'POST',
          body: JSON.stringify({ slot }),
        }),
  saveToFlash: () =>
    activeTransport === 'webhid'
      ? webHidStation.saveToFlash()
      : req<{ verified: boolean; crc16: Record<string, string> }>('/api/station/controller/save', {
          method: 'POST',
        }),
  resetController: (scope: 'slot' | 'all') =>
    activeTransport === 'webhid'
      ? webHidStation.resetController(scope)
      : req<{ ok: boolean; backupId: string }>('/api/station/controller/reset', {
          method: 'POST',
          body: JSON.stringify({ scope, confirm: true }),
        }),
  setTakeover: (enabled: boolean) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Third-party takeover mode')
      : req<{ takeoverActive: boolean }>('/api/station/controller/takeover', {
          method: 'POST',
          body: JSON.stringify({ enabled }),
        }),

  getMapping: () =>
    activeTransport === 'webhid'
      ? webHidStation.getMapping()
      : req<MappingResponse>('/api/station/controller/mapping'),
  putMapping: (mapping: MappingConfig, saveToFlash = false) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('XMUL button mapping writes')
      : req<MappingResponse>('/api/station/controller/mapping', {
          method: 'PUT',
          body: JSON.stringify({ mapping, saveToFlash }),
        }),
  startMacroRecord: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Hardware macro recording')
      : req<{ recording: boolean }>('/api/station/controller/macro/record/start', { method: 'POST' }),
  stopMacroRecord: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Hardware macro recording')
      : req<{ recording: boolean; actions: unknown[] }>('/api/station/controller/macro/record/stop', {
          method: 'POST',
        }),

  getLighting: () =>
    activeTransport === 'webhid'
      ? webHidStation.getLighting()
      : req<LightingResponse>('/api/station/controller/lighting'),
  putLighting: (lighting: LightingConfig, saveToFlash = false) =>
    activeTransport === 'webhid'
      ? webHidStation.putLighting(lighting, saveToFlash)
      : req<LightingResponse>('/api/station/controller/lighting', {
          method: 'PUT',
          body: JSON.stringify({ lighting, saveToFlash }),
        }),

  getMotors: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Motor RAM readback')
      : req<MotorRamSnapshot>('/api/station/controller/motors'),
  setMotor: (payload: { area: number; target: number; mode: number; params: number[]; sceneId?: number }) =>
    activeTransport === 'webhid'
      ? webHidStation.setMotor(payload)
      : req<MotorRamSnapshot>('/api/station/controller/motor', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
  testRumble: (payload: {
    leftGrip: number;
    rightGrip: number;
    leftTrigger: number;
    rightTrigger: number;
    durationMs: number;
  }) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Direct rumble testing')
      : req<{ ok: boolean }>('/api/station/controller/rumble', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),

  listProfiles: () =>
    activeTransport === 'webhid'
      ? Promise.resolve<ProfilesListResponse>({ profiles: [], backups: [] })
      : req<ProfilesListResponse>('/api/station/profiles'),
  createProfile: (payload: { name: string; notes?: string; tags?: string[]; captureFromDevice?: boolean }) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Local profile storage')
      : req<{ id: string }>('/api/station/profiles', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
  deleteProfile: (id: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Local profile storage')
      : req<{ ok: boolean }>(`/api/station/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  applyProfile: (id: string, saveToFlash = false) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Local profile apply')
      : req<{ ok: boolean; backupId: string; verified: boolean }>(
          `/api/station/profiles/${encodeURIComponent(id)}/apply`,
          { method: 'POST', body: JSON.stringify({ saveToFlash }) },
        ),
  importProfile: (payload: unknown) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Profile import')
      : req<{ id: string; name: string }>('/api/station/profiles/import', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
  exportProfile: (id: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Profile export')
      : req<unknown>(`/api/station/profiles/${encodeURIComponent(id)}/export`),
  captureBackup: (label?: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Onboard RAM backup')
      : req<{ id: string }>('/api/station/backups/capture', {
          method: 'POST',
          body: JSON.stringify({ label }),
        }),
  restoreBackup: (id: string, saveToFlash = false) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Onboard RAM restore')
      : req<{ ok: boolean; verified: boolean }>(
          `/api/station/backups/${encodeURIComponent(id)}/restore`,
          { method: 'POST', body: JSON.stringify({ saveToFlash }) },
        ),

  screenStatus: () =>
    activeTransport === 'webhid'
      ? webHidStation.screenStatus()
      : req<ScreenStatusResponse>('/api/station/screen/status'),
  toggleScreen: (enabled: boolean) =>
    activeTransport === 'webhid'
      ? webHidStation.toggleScreen(enabled)
      : req<{ animationEnabled: boolean }>('/api/station/screen/toggle', {
          method: 'POST',
          body: JSON.stringify({ enabled }),
        }),
  previewScreen: (payload: {
    imageBase64: string;
    cropX?: number;
    cropY?: number;
    zoom?: number;
    fps?: number;
    maxFrames?: number;
  }) =>
    activeTransport === 'webhid'
      ? webHidStation.previewScreen(payload)
      : req<ScreenPreviewResponse>('/api/station/screen/preview', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
  previewStockScreen: (deviceId?: number) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Factory stock screen preview')
      : req<ScreenPreviewResponse>(
          deviceId !== undefined
            ? `/api/station/screen/stock/preview?deviceId=${encodeURIComponent(String(deviceId))}`
            : '/api/station/screen/stock/preview',
        ),
  archiveStockScreen: (payload?: { deviceId?: number; force?: boolean }) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Factory stock screen archive')
      : req<StockScreenAssetStatus>('/api/station/screen/stock/archive', {
          method: 'POST',
          body: JSON.stringify(payload ?? {}),
        }),
  uploadScreen: (payload: {
    imageBase64?: string;
    catalogId?: string;
    cropX?: number;
    cropY?: number;
    zoom?: number;
    fps?: number;
    maxFrames?: number;
    restoreDefault?: boolean;
    deviceId?: number;
  }) =>
    activeTransport === 'webhid'
      ? webHidStation.uploadScreen()
      : req<{ jobId: string; status: string }>('/api/station/screen/upload', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
  cancelScreenUpload: () =>
    activeTransport === 'webhid'
      ? Promise.resolve({ ok: true })
      : req<{ ok: boolean }>('/api/station/screen/cancel', { method: 'POST' }),

  dockStatus: () =>
    activeTransport === 'webhid'
      ? webHidStation.dockStatus()
      : req<DockSummary>('/api/station/dock/status'),
  putDockSettings: (settings: DockSettings) =>
    activeTransport === 'webhid'
      ? webHidStation.putDockSettings(settings)
      : req<DockSummary>('/api/station/dock/settings', {
          method: 'PUT',
          body: JSON.stringify(settings),
        }),
  dockPresets: () =>
    activeTransport === 'webhid'
      ? webHidStation.dockPresets()
      : req<DockPresetsResponse>('/api/station/dock/presets'),
  archiveStockDock: (payload?: { deviceType?: number; force?: boolean }) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Factory stock dock archive')
      : req<StockDockAssetStatus>('/api/station/dock/stock/archive', {
          method: 'POST',
          body: JSON.stringify(payload ?? {}),
        }),
  uploadDockMatrix: (payload: {
    presetId?: string;
    frames?: number[][][];
    frameIntervalMs?: number;
    imageBase64?: string;
    fps?: number;
    restoreDefault?: boolean;
    deviceType?: number;
  }) =>
    activeTransport === 'webhid'
      ? webHidStation.uploadDockMatrix(payload)
      : req<{ ok: boolean; frameCount: number; bytesSent: number }>('/api/station/dock/matrix/upload', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),

  xhapticsStatus: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics audio loopback')
      : req<XHapticsStatusResponse>('/api/station/xhaptics/status'),
  xhapticsProfiles: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics profiles')
      : req<XHapticsProfilesResponse>('/api/station/xhaptics/profiles'),
  putXHapticsConfig: (config: Partial<XHapticsConfig>) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics configuration')
      : req<XHapticsStatusResponse>('/api/station/xhaptics/config', {
          method: 'POST',
          body: JSON.stringify(config),
        }),
  controlXHaptics: (action: 'start' | 'stop' | 'pause' | 'resume', mode?: 'realtime-audio' | 'racing-telemetry') =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics runtime')
      : req<XHapticsStatusResponse>('/api/station/xhaptics/control', {
          method: 'POST',
          body: JSON.stringify({ action, mode }),
        }),
  upsertXHapticsGame: (rule: Partial<XHapticsGameRule>) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics game rules')
      : req<{ games: XHapticsGameRule[] }>('/api/station/xhaptics/games', {
          method: 'POST',
          body: JSON.stringify(rule),
        }),
  deleteXHapticsGame: (id: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('X-Haptics game rules')
      : req<{ ok: boolean }>(`/api/station/xhaptics/games/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),

  startCalibration: (kind: 'stick_trigger' | 'gyro') =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Hardware calibration')
      : req<{ ok: boolean; status: string }>('/api/station/calibration/start', {
          method: 'POST',
          body: JSON.stringify({ kind }),
        }),
  stopCalibration: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Hardware calibration')
      : req<{ ok: boolean; status: string }>('/api/station/calibration/stop', { method: 'POST' }),
  rawRam: () =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Raw RAM inspector')
      : req<{ blocks: RawRamDump[] }>('/api/station/raw/ram'),
  rawCommand: (cmdHex: string, payloadHex: string, allowWrite = false) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Raw HID command console')
      : req<{ responseHex: string; ok: boolean; note: string }>('/api/station/raw/command', {
          method: 'POST',
          body: JSON.stringify({ cmdHex, payloadHex, allowWrite }),
        }),

  checkFirmware: (dongleVersion?: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Firmware catalog check')
      : req<FirmwareCheckResponse>(
          `/api/station/firmware/check${dongleVersion ? `?dongleVersion=${encodeURIComponent(dongleVersion)}` : ''}`,
        ),
  verifyFirmware: (target: string, binUrl?: string) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Firmware image verification')
      : req<{ ok: boolean; size: number; crc16?: string; detail: string }>('/api/station/firmware/verify', {
          method: 'POST',
          body: JSON.stringify({ target, binUrl }),
        }),
  flashFirmware: (payload: { targets: string[]; apply: boolean; confirm: boolean; skipBackup?: boolean }) =>
    activeTransport === 'webhid'
      ? daemonOnlyError('Multi-chip firmware flashing')
      : req<{ batchId: string; dryRun: boolean; stages: string[]; status: string }>(
          '/api/station/firmware/flash',
          { method: 'POST', body: JSON.stringify(payload) },
        ),
};
