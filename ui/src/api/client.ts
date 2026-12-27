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
import { webHidStation } from '../webhid/station';

const DEFAULT_LOCAL_DAEMON = 'http://127.0.0.1:18757';

let activeTransport: 'daemon' | 'webhid' | 'none' = 'none';

export function getActiveTransport(): 'daemon' | 'webhid' | 'none' {
  return activeTransport;
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

function getDaemonOrigin(): string {
  const envUrl = (import.meta.env?.VITE_DAEMON_URL as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  try {
    const saved = window.localStorage.getItem('flydigi.daemonUrl')?.trim();
    if (saved) return saved.replace(/\/+$/, '');
  } catch {
    // Storage may be unavailable in restricted contexts
  }
  return isLocalHostname(window.location.hostname) ? '' : DEFAULT_LOCAL_DAEMON;
}

async function req<T>(path: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${getDaemonOrigin()}${path}`, {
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

const post = <T,>(path: string, body?: unknown, timeoutMs?: number) =>
  req<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }, timeoutMs);

const put = <T,>(path: string, body: unknown) =>
  req<T>(path, { method: 'PUT', body: JSON.stringify(body) });

const del = <T,>(path: string) => req<T>(path, { method: 'DELETE' });

function useWebHid(): boolean {
  return activeTransport === 'webhid' && webHidStation.hasConnectedHardware();
}

export async function probeDaemonOnly(forceRefresh = false): Promise<StationOverview> {
  const ov = forceRefresh
    ? await post<StationOverview>('/api/station/refresh', undefined, 2500)
    : await req<StationOverview>('/api/station/overview', undefined, 1500);
  activeTransport = 'daemon';
  return ov;
}

export async function connectViaWebHid(): Promise<StationOverview> {
  const ov = await webHidStation.requestDevice();
  activeTransport = 'webhid';
  return ov;
}

export function wsUrl(path: string): string {
  const base = getDaemonOrigin();
  if (base) {
    const parsed = new URL(base);
    return `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}${path}`;
  }
  return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${path}`;
}

export const api = {
  overview: async (): Promise<StationOverview> => {
    try {
      const ov = await req<StationOverview>('/api/station/overview', undefined, 1500);
      activeTransport = 'daemon';
      return ov;
    } catch (err) {
      if (webHidStation.hasConnectedHardware() || (await webHidStation.reconnectKnownDevices())) {
        activeTransport = 'webhid';
        return webHidStation.getOverview();
      }
      activeTransport = 'none';
      throw err;
    }
  },

  refresh: async (): Promise<StationOverview> => {
    try {
      const ov = await post<StationOverview>('/api/station/refresh', undefined, 2500);
      activeTransport = 'daemon';
      return ov;
    } catch (err) {
      if (webHidStation.hasConnectedHardware() || (await webHidStation.reconnectKnownDevices())) {
        activeTransport = 'webhid';
        return webHidStation.refreshHardware();
      }
      activeTransport = 'none';
      throw err;
    }
  },

  getGlobal: () =>
    useWebHid() ? Promise.resolve(webHidStation.getGlobal()) : req<GlobalConfigResponse>('/api/station/controller/global'),
  putGlobal: (config: GlobalConfig) =>
    useWebHid() ? webHidStation.putGlobal(config) : put<GlobalConfigResponse>('/api/station/controller/global', config),
  switchSlot: (slot: number) =>
    useWebHid()
      ? webHidStation.switchSlot(slot)
      : post<{ activeSlot: number; verified: boolean }>('/api/station/controller/slot', { slot }),
  saveToFlash: () =>
    useWebHid()
      ? webHidStation.saveToFlash()
      : post<{ verified: boolean; crc16: Record<string, string> }>('/api/station/controller/save'),
  resetController: (scope: 'slot' | 'all') =>
    useWebHid()
      ? webHidStation.resetController(scope)
      : post<{ ok: boolean; backupId: string }>('/api/station/controller/reset', { scope, confirm: true }),
  setTakeover: (enabled: boolean) =>
    useWebHid()
      ? Promise.resolve({ takeoverActive: enabled })
      : post<{ takeoverActive: boolean }>('/api/station/controller/takeover', { enabled }),

  getMapping: () =>
    useWebHid() ? Promise.resolve(webHidStation.getMapping()) : req<MappingResponse>('/api/station/controller/mapping'),
  putMapping: (mapping: MappingConfig, saveToFlash = false) =>
    useWebHid()
      ? webHidStation.putMapping(mapping, saveToFlash)
      : put<MappingResponse>('/api/station/controller/mapping', { mapping, saveToFlash }),
  startMacroRecord: () =>
    useWebHid()
      ? Promise.reject(new Error('Hardware macro recording requires the optional local Companion app.'))
      : post<{ recording: boolean }>('/api/station/controller/macro/record/start'),
  stopMacroRecord: () =>
    useWebHid()
      ? Promise.resolve({ recording: false, actions: [] })
      : post<{ recording: boolean; actions: unknown[] }>('/api/station/controller/macro/record/stop'),

  getLighting: () =>
    useWebHid() ? Promise.resolve(webHidStation.getLighting()) : req<LightingResponse>('/api/station/controller/lighting'),
  putLighting: (lighting: LightingConfig, saveToFlash = false) =>
    useWebHid()
      ? webHidStation.putLighting(lighting, saveToFlash)
      : put<LightingResponse>('/api/station/controller/lighting', { lighting, saveToFlash }),

  getMotors: () =>
    useWebHid() ? Promise.resolve(webHidStation.getMotors()) : req<MotorRamSnapshot>('/api/station/controller/motors'),
  setMotor: (payload: { area: number; target: number; mode: number; params: number[]; sceneId?: number }) =>
    useWebHid() ? webHidStation.setMotor(payload) : post<MotorRamSnapshot>('/api/station/controller/motor', payload),
  testRumble: (payload: {
    leftGrip: number;
    rightGrip: number;
    leftTrigger: number;
    rightTrigger: number;
    durationMs: number;
  }) =>
    useWebHid() ? webHidStation.testRumble(payload) : post<{ ok: boolean }>('/api/station/controller/rumble', payload),

  listProfiles: () =>
    useWebHid() ? Promise.resolve(webHidStation.listProfiles()) : req<ProfilesListResponse>('/api/station/profiles'),
  createProfile: (payload: { name: string; notes?: string; tags?: string[]; captureFromDevice?: boolean }) =>
    useWebHid() ? Promise.resolve(webHidStation.createProfile(payload)) : post<{ id: string }>('/api/station/profiles', payload),
  deleteProfile: (id: string) =>
    useWebHid()
      ? Promise.resolve(webHidStation.deleteProfile(id))
      : del<{ ok: boolean }>(`/api/station/profiles/${encodeURIComponent(id)}`),
  applyProfile: (id: string, saveToFlash = false) =>
    useWebHid()
      ? webHidStation.applyProfile(id, saveToFlash)
      : post<{ ok: boolean; backupId: string; verified: boolean }>(
          `/api/station/profiles/${encodeURIComponent(id)}/apply`,
          { saveToFlash },
        ),
  importProfile: (payload: unknown) =>
    useWebHid()
      ? Promise.resolve(webHidStation.importProfile(payload))
      : post<{ id: string; name: string }>('/api/station/profiles/import', payload),
  exportProfile: (id: string) =>
    useWebHid()
      ? Promise.resolve(webHidStation.exportProfile(id))
      : req<unknown>(`/api/station/profiles/${encodeURIComponent(id)}/export`),
  captureBackup: (label?: string) =>
    useWebHid()
      ? Promise.resolve(webHidStation.captureBackup(label))
      : post<{ id: string }>('/api/station/backups/capture', { label }),
  restoreBackup: (id: string, saveToFlash = false) =>
    useWebHid()
      ? webHidStation.restoreBackup(id, saveToFlash)
      : post<{ ok: boolean; verified: boolean }>(
          `/api/station/backups/${encodeURIComponent(id)}/restore`,
          { saveToFlash },
        ),

  screenStatus: () =>
    useWebHid()
      ? Promise.resolve<ScreenStatusResponse>({
          animationEnabled: webHidStation.getOverview().controller?.screenAnimationEnabled ?? true,
          cdcDevicePath: null,
          catalog: [],
          uploadJob: null,
          stockAsset: null,
        })
      : req<ScreenStatusResponse>('/api/station/screen/status'),
  toggleScreen: (enabled: boolean) =>
    useWebHid() ? webHidStation.toggleScreen(enabled) : post<{ animationEnabled: boolean }>('/api/station/screen/toggle', { enabled }),
  previewScreen: (payload: {
    imageBase64: string;
    cropX?: number;
    cropY?: number;
    zoom?: number;
    fps?: number;
    maxFrames?: number;
  }) =>
    useWebHid()
      ? Promise.reject(new Error('Custom LCD media upload requires the optional local Companion app.'))
      : post<ScreenPreviewResponse>('/api/station/screen/preview', payload),
  previewStockScreen: (deviceId?: number) =>
    useWebHid()
      ? Promise.reject(new Error('Stock LCD archive preview requires the optional local Companion app.'))
      : req<ScreenPreviewResponse>(
          deviceId !== undefined
            ? `/api/station/screen/stock/preview?deviceId=${encodeURIComponent(String(deviceId))}`
            : '/api/station/screen/stock/preview',
        ),
  archiveStockScreen: (payload?: { deviceId?: number; force?: boolean }) =>
    useWebHid()
      ? Promise.reject(new Error('Archiving stock LCD binaries requires the optional local Companion app.'))
      : post<StockScreenAssetStatus>('/api/station/screen/stock/archive', payload ?? {}),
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
    useWebHid()
      ? Promise.reject(new Error('Uploading custom LCD GIFs over USB CDC requires the optional local Companion app.'))
      : post<{ jobId: string; status: string }>('/api/station/screen/upload', payload),
  cancelScreenUpload: () =>
    useWebHid() ? Promise.resolve({ ok: true }) : post<{ ok: boolean }>('/api/station/screen/cancel'),

  dockStatus: () => {
    if (useWebHid()) {
      const d = webHidStation.getOverview().dock;
      if (d) return Promise.resolve(d);
    }
    return req<DockSummary>('/api/station/dock/status');
  },
  putDockSettings: (settings: DockSettings) =>
    useWebHid() ? webHidStation.putDockSettings(settings) : put<DockSummary>('/api/station/dock/settings', settings),
  dockPresets: () =>
    useWebHid() ? Promise.resolve(webHidStation.getDockPresets()) : req<DockPresetsResponse>('/api/station/dock/presets'),
  archiveStockDock: (payload?: { deviceType?: number; force?: boolean }) =>
    useWebHid()
      ? Promise.reject(new Error('Archiving stock CD2 Dock animations requires the optional local Companion app.'))
      : post<StockDockAssetStatus>('/api/station/dock/stock/archive', payload ?? {}),
  uploadDockMatrix: (payload: {
    presetId?: string;
    frames?: number[][][];
    frameIntervalMs?: number;
    imageBase64?: string;
    fps?: number;
    restoreDefault?: boolean;
    deviceType?: number;
  }) =>
    useWebHid()
      ? webHidStation.uploadDockMatrix(payload)
      : post<{ ok: boolean; frameCount: number; bytesSent: number }>('/api/station/dock/matrix/upload', payload),

  xhapticsStatus: () =>
    useWebHid()
      ? Promise.reject(new Error('X-Haptics system audio capture requires the optional local Companion app.'))
      : req<XHapticsStatusResponse>('/api/station/xhaptics/status'),
  xhapticsProfiles: () =>
    useWebHid()
      ? Promise.reject(new Error('X-Haptics system audio capture requires the optional local Companion app.'))
      : req<XHapticsProfilesResponse>('/api/station/xhaptics/profiles'),
  putXHapticsConfig: (config: Partial<XHapticsConfig>) =>
    post<XHapticsStatusResponse>('/api/station/xhaptics/config', config),
  controlXHaptics: (
    action: 'start' | 'stop' | 'pause' | 'resume',
    mode?: 'realtime-audio' | 'racing-telemetry',
  ) => post<XHapticsStatusResponse>('/api/station/xhaptics/control', { action, mode }),
  upsertXHapticsGame: (rule: Partial<XHapticsGameRule>) =>
    post<{ games: XHapticsGameRule[] }>('/api/station/xhaptics/games', rule),
  deleteXHapticsGame: (id: string) =>
    del<{ ok: boolean }>(`/api/station/xhaptics/games/${encodeURIComponent(id)}`),

  startCalibration: (kind: 'stick_trigger' | 'gyro') =>
    useWebHid()
      ? webHidStation.startCalibration()
      : post<{ ok: boolean; status: string }>('/api/station/calibration/start', { kind }),
  stopCalibration: () =>
    useWebHid() ? webHidStation.stopCalibration() : post<{ ok: boolean; status: string }>('/api/station/calibration/stop'),
  rawRam: () =>
    useWebHid() ? Promise.resolve(webHidStation.getRawRam()) : req<{ blocks: RawRamDump[] }>('/api/station/raw/ram'),
  rawCommand: (cmdHex: string, payloadHex: string, allowWrite = false) =>
    useWebHid()
      ? Promise.reject(new Error('Raw HID command console requires the optional local Companion app.'))
      : post<{ responseHex: string; ok: boolean; note: string }>('/api/station/raw/command', {
          cmdHex,
          payloadHex,
          allowWrite,
        }),

  checkFirmware: (dongleVersion?: string) =>
    useWebHid()
      ? Promise.resolve(webHidStation.checkFirmwareFallback())
      : req<FirmwareCheckResponse>(
          `/api/station/firmware/check${dongleVersion ? `?dongleVersion=${encodeURIComponent(dongleVersion)}` : ''}`,
        ),
  verifyFirmware: (target: string, binUrl?: string) =>
    useWebHid()
      ? Promise.reject(new Error('Firmware verification and flashing require the optional local Companion app.'))
      : post<{ ok: boolean; size: number; crc16?: string; detail: string }>('/api/station/firmware/verify', {
          target,
          binUrl,
        }),
  flashFirmware: (payload: { targets: string[]; apply: boolean; confirm: boolean; skipBackup?: boolean }) =>
    useWebHid()
      ? Promise.reject(new Error('Multi-chip firmware flashing requires the optional local Companion app.'))
      : post<{ batchId: string; dryRun: boolean; stages: string[]; status: string }>('/api/station/firmware/flash', payload),
};
