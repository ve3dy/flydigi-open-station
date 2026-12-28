import type {
  CompanionUpdateStatus,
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

export function isWebHidOverview(overview: StationOverview | null | undefined): boolean {
  return overview?.daemonVersion === 'webhid';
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

function hasHardware(ov: StationOverview): boolean {
  return Boolean(ov.controller?.connected || ov.dock?.connected);
}

function viaTransport<T>(
  webhidFn: () => T | Promise<T>,
  daemonFn: () => Promise<T>,
): Promise<T> {
  return useWebHid() ? Promise.resolve().then(webhidFn) : daemonFn();
}

function companionOnly<T>(feature: string, daemonFn: () => Promise<T>): Promise<T> {
  return useWebHid()
    ? Promise.reject(new Error(`${feature} requires the local companion.`))
    : daemonFn();
}

async function fetchOverview(forceRefresh: boolean): Promise<StationOverview> {
  try {
    const ov = forceRefresh
      ? await post<StationOverview>('/api/station/refresh', undefined, 2500)
      : await req<StationOverview>('/api/station/overview', undefined, 1500);
    if (hasHardware(ov) || !useWebHid()) {
      activeTransport = 'daemon';
      return ov;
    }
    return forceRefresh ? webHidStation.refreshHardware() : webHidStation.getOverview();
  } catch (err) {
    if (webHidStation.hasConnectedHardware() || (await webHidStation.reconnectKnownDevices())) {
      activeTransport = 'webhid';
      return forceRefresh ? webHidStation.refreshHardware() : webHidStation.getOverview();
    }
    activeTransport = 'none';
    throw err;
  }
}

export async function probeDaemonOnly(forceRefresh = false): Promise<StationOverview> {
  const ov = forceRefresh
    ? await post<StationOverview>('/api/station/refresh', undefined, 2500)
    : await req<StationOverview>('/api/station/overview', undefined, 1500);
  if (hasHardware(ov) || !useWebHid()) {
    activeTransport = 'daemon';
  }
  return ov;
}

export async function connectViaWebHid(): Promise<StationOverview> {
  const ov = await webHidStation.requestDevice();
  activeTransport = 'webhid';
  return ov;
}

export async function refreshWebHidHardware(): Promise<StationOverview> {
  const ov = await webHidStation.refreshHardware();
  activeTransport = webHidStation.hasConnectedHardware() ? 'webhid' : 'none';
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
  overview: (): Promise<StationOverview> => fetchOverview(false),

  refresh: (): Promise<StationOverview> => fetchOverview(true),

  getGlobal: () =>
    viaTransport(
      () => webHidStation.getGlobal(),
      () => req<GlobalConfigResponse>('/api/station/controller/global'),
    ),
  putGlobal: (config: GlobalConfig) =>
    viaTransport(
      () => webHidStation.putGlobal(config),
      () => put<GlobalConfigResponse>('/api/station/controller/global', config),
    ),
  switchSlot: (slot: number) =>
    viaTransport(
      () => webHidStation.switchSlot(slot),
      () => post<{ activeSlot: number; verified: boolean }>('/api/station/controller/slot', { slot }),
    ),
  saveToFlash: () =>
    viaTransport(
      () => webHidStation.saveToFlash(),
      () => post<{ verified: boolean; crc16: Record<string, string> }>('/api/station/controller/save'),
    ),
  resetController: (scope: 'slot' | 'all') =>
    viaTransport(
      () => webHidStation.resetController(scope),
      () => post<{ ok: boolean; backupId: string }>('/api/station/controller/reset', { scope, confirm: true }),
    ),
  setTakeover: (enabled: boolean) =>
    viaTransport(
      () => ({ takeoverActive: enabled }),
      () => post<{ takeoverActive: boolean }>('/api/station/controller/takeover', { enabled }),
    ),

  getMapping: () =>
    viaTransport(
      () => webHidStation.getMapping(),
      () => req<MappingResponse>('/api/station/controller/mapping'),
    ),
  putMapping: (mapping: MappingConfig, saveToFlash = false) =>
    viaTransport(
      () => webHidStation.putMapping(mapping, saveToFlash),
      () => put<MappingResponse>('/api/station/controller/mapping', { mapping, saveToFlash }),
    ),
  startMacroRecord: () =>
    companionOnly('Hardware macro recording', () =>
      post<{ recording: boolean }>('/api/station/controller/macro/record/start'),
    ),
  stopMacroRecord: () =>
    viaTransport(
      () => ({ recording: false, actions: [] as unknown[] }),
      () => post<{ recording: boolean; actions: unknown[] }>('/api/station/controller/macro/record/stop'),
    ),

  getLighting: () =>
    viaTransport(
      () => webHidStation.getLighting(),
      () => req<LightingResponse>('/api/station/controller/lighting'),
    ),
  putLighting: (lighting: LightingConfig, saveToFlash = false) =>
    viaTransport(
      () => webHidStation.putLighting(lighting, saveToFlash),
      () => put<LightingResponse>('/api/station/controller/lighting', { lighting, saveToFlash }),
    ),

  getMotors: () =>
    viaTransport(
      () => webHidStation.getMotors(),
      () => req<MotorRamSnapshot>('/api/station/controller/motors'),
    ),
  setMotor: (payload: { area: number; target: number; mode: number; params: number[]; sceneId?: number }) =>
    viaTransport(
      () => webHidStation.setMotor(payload),
      () => post<MotorRamSnapshot>('/api/station/controller/motor', payload),
    ),
  testRumble: (payload: {
    leftGrip: number;
    rightGrip: number;
    leftTrigger: number;
    rightTrigger: number;
    durationMs: number;
  }) =>
    viaTransport(
      () => webHidStation.testRumble(payload),
      () => post<{ ok: boolean }>('/api/station/controller/rumble', payload),
    ),

  listProfiles: () =>
    viaTransport(
      () => webHidStation.listProfiles(),
      () => req<ProfilesListResponse>('/api/station/profiles'),
    ),
  createProfile: (payload: { name: string; notes?: string; tags?: string[]; captureFromDevice?: boolean }) =>
    viaTransport(
      () => webHidStation.createProfile(payload),
      () => post<{ id: string }>('/api/station/profiles', payload),
    ),
  deleteProfile: (id: string) =>
    viaTransport(
      () => webHidStation.deleteProfile(id),
      () => del<{ ok: boolean }>(`/api/station/profiles/${encodeURIComponent(id)}`),
    ),
  applyProfile: (id: string, saveToFlash = false) =>
    viaTransport(
      () => webHidStation.applyProfile(id, saveToFlash),
      () =>
        post<{ ok: boolean; backupId: string; verified: boolean }>(
          `/api/station/profiles/${encodeURIComponent(id)}/apply`,
          { saveToFlash },
        ),
    ),
  importProfile: (payload: unknown) =>
    viaTransport(
      () => webHidStation.importProfile(payload),
      () => post<{ id: string; name: string }>('/api/station/profiles/import', payload),
    ),
  exportProfile: (id: string) =>
    viaTransport(
      () => webHidStation.exportProfile(id),
      () => req<unknown>(`/api/station/profiles/${encodeURIComponent(id)}/export`),
    ),
  captureBackup: (label?: string) =>
    viaTransport(
      () => webHidStation.captureBackup(label),
      () => post<{ id: string }>('/api/station/backups/capture', { label }),
    ),
  restoreBackup: (id: string, saveToFlash = false) =>
    viaTransport(
      () => webHidStation.restoreBackup(id, saveToFlash),
      () =>
        post<{ ok: boolean; verified: boolean }>(
          `/api/station/backups/${encodeURIComponent(id)}/restore`,
          { saveToFlash },
        ),
    ),

  screenStatus: () =>
    viaTransport<ScreenStatusResponse>(
      () => ({
        animationEnabled: webHidStation.getOverview().controller?.screenAnimationEnabled ?? true,
        cdcDevicePath: null,
        catalog: [],
        uploadJob: null,
        stockAsset: null,
      }),
      () => req<ScreenStatusResponse>('/api/station/screen/status'),
    ),
  toggleScreen: (enabled: boolean) =>
    viaTransport(
      () => webHidStation.toggleScreen(enabled),
      () => post<{ animationEnabled: boolean }>('/api/station/screen/toggle', { enabled }),
    ),
  previewScreen: (payload: {
    imageBase64: string;
    cropX?: number;
    cropY?: number;
    zoom?: number;
    fps?: number;
    maxFrames?: number;
  }) =>
    companionOnly('Custom LCD media upload', () =>
      post<ScreenPreviewResponse>('/api/station/screen/preview', payload),
    ),
  previewStockScreen: (deviceId?: number) =>
    companionOnly('Stock LCD archive preview', () =>
      req<ScreenPreviewResponse>(
        deviceId !== undefined
          ? `/api/station/screen/stock/preview?deviceId=${encodeURIComponent(String(deviceId))}`
          : '/api/station/screen/stock/preview',
      ),
    ),
  archiveStockScreen: (payload?: { deviceId?: number; force?: boolean }) =>
    companionOnly('Archiving stock LCD binaries', () =>
      post<StockScreenAssetStatus>('/api/station/screen/stock/archive', payload ?? {}),
    ),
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
    companionOnly('Uploading custom LCD GIFs over USB CDC', () =>
      post<{ jobId: string; status: string }>('/api/station/screen/upload', payload),
    ),
  cancelScreenUpload: () =>
    viaTransport(
      () => ({ ok: true }),
      () => post<{ ok: boolean }>('/api/station/screen/cancel'),
    ),

  dockStatus: () =>
    viaTransport(
      () => {
        const d = webHidStation.getOverview().dock;
        if (!d) throw new Error('No CD2 Charging Dock connected via WebHID.');
        return d;
      },
      () => req<DockSummary>('/api/station/dock/status'),
    ),
  putDockSettings: (settings: DockSettings) =>
    viaTransport(
      () => webHidStation.putDockSettings(settings),
      () => put<DockSummary>('/api/station/dock/settings', settings),
    ),
  dockPresets: () =>
    viaTransport(
      () => webHidStation.getDockPresets(),
      () => req<DockPresetsResponse>('/api/station/dock/presets'),
    ),
  archiveStockDock: (payload?: { deviceType?: number; force?: boolean }) =>
    companionOnly('Archiving stock CD2 Dock animations', () =>
      post<StockDockAssetStatus>('/api/station/dock/stock/archive', payload ?? {}),
    ),
  uploadDockMatrix: (payload: {
    presetId?: string;
    frames?: number[][][];
    frameIntervalMs?: number;
    imageBase64?: string;
    fps?: number;
    restoreDefault?: boolean;
    deviceType?: number;
  }) =>
    viaTransport(
      () => webHidStation.uploadDockMatrix(payload),
      () => post<{ ok: boolean; frameCount: number; bytesSent: number }>('/api/station/dock/matrix/upload', payload),
    ),

  xhapticsStatus: () =>
    companionOnly('X-Haptics system audio capture', () =>
      req<XHapticsStatusResponse>('/api/station/xhaptics/status'),
    ),
  xhapticsProfiles: () =>
    companionOnly('X-Haptics system audio capture', () =>
      req<XHapticsProfilesResponse>('/api/station/xhaptics/profiles'),
    ),
  putXHapticsConfig: (config: Partial<XHapticsConfig>) =>
    companionOnly('X-Haptics system audio capture', () =>
      post<XHapticsStatusResponse>('/api/station/xhaptics/config', config),
    ),
  controlXHaptics: (
    action: 'start' | 'stop' | 'pause' | 'resume',
    mode?: 'realtime-audio' | 'racing-telemetry',
  ) =>
    companionOnly('X-Haptics system audio capture', () =>
      post<XHapticsStatusResponse>('/api/station/xhaptics/control', { action, mode }),
    ),
  upsertXHapticsGame: (rule: Partial<XHapticsGameRule>) =>
    companionOnly('X-Haptics system audio capture', () =>
      post<{ games: XHapticsGameRule[] }>('/api/station/xhaptics/games', rule),
    ),
  deleteXHapticsGame: (id: string) =>
    companionOnly('X-Haptics system audio capture', () =>
      del<{ ok: boolean }>(`/api/station/xhaptics/games/${encodeURIComponent(id)}`),
    ),

  startCalibration: (kind: 'stick_trigger' | 'gyro') =>
    viaTransport(
      () => webHidStation.startCalibration(),
      () => post<{ ok: boolean; status: string }>('/api/station/calibration/start', { kind }),
    ),
  stopCalibration: () =>
    viaTransport(
      () => webHidStation.stopCalibration(),
      () => post<{ ok: boolean; status: string }>('/api/station/calibration/stop'),
    ),
  rawRam: () =>
    viaTransport(
      () => webHidStation.getRawRam(),
      () => req<{ blocks: RawRamDump[] }>('/api/station/raw/ram'),
    ),
  rawCommand: (cmdHex: string, payloadHex: string, allowWrite = false) =>
    companionOnly('Raw HID command console', () =>
      post<{ responseHex: string; ok: boolean; note: string }>('/api/station/raw/command', {
        cmdHex,
        payloadHex,
        allowWrite,
      }),
    ),

  checkFirmware: (dongleVersion?: string) =>
    viaTransport(
      () => webHidStation.checkFirmwareFallback(),
      () =>
        req<FirmwareCheckResponse>(
          `/api/station/firmware/check${dongleVersion ? `?dongleVersion=${encodeURIComponent(dongleVersion)}` : ''}`,
        ),
    ),
  verifyFirmware: (target: string, binUrl?: string) =>
    companionOnly('Firmware verification', () =>
      post<{ ok: boolean; size: number; crc16?: string; detail: string }>('/api/station/firmware/verify', {
        target,
        binUrl,
      }),
    ),
  flashFirmware: (payload: { targets: string[]; apply: boolean; confirm: boolean; skipBackup?: boolean }) =>
    companionOnly('Multi-chip firmware flashing', () =>
      post<{ batchId: string; dryRun: boolean; stages: string[]; status: string }>('/api/station/firmware/flash', payload),
    ),

  getCompanionUpdate: () =>
    companionOnly('Companion updates', () =>
      req<CompanionUpdateStatus>('/api/station/companion/update'),
    ),
  checkCompanionUpdate: () =>
    companionOnly('Companion updates', () =>
      post<CompanionUpdateStatus>('/api/station/companion/update/check'),
    ),
  applyCompanionUpdate: () =>
    companionOnly('Companion updates', () =>
      post<CompanionUpdateStatus>('/api/station/companion/update/apply'),
    ),
  setCompanionAutoUpdate: (autoUpdateEnabled: boolean) =>
    companionOnly('Companion updates', () =>
      put<CompanionUpdateStatus>('/api/station/companion/update/settings', { autoUpdateEnabled }),
    ),
};
