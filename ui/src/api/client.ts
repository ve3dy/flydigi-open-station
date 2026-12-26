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

const DEFAULT_LOCAL_DAEMON = 'http://127.0.0.1:18757';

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

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getDaemonOrigin();
  const res = await fetch(`${base}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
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

export const api = {
  // Overview & system
  overview: () => req<StationOverview>('/api/station/overview'),
  refresh: () => req<StationOverview>('/api/station/refresh', { method: 'POST' }),

  // Global config & slots
  getGlobal: () => req<GlobalConfigResponse>('/api/station/controller/global'),
  putGlobal: (config: GlobalConfig) =>
    req<GlobalConfigResponse>('/api/station/controller/global', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),
  switchSlot: (slot: number) =>
    req<{ activeSlot: number; verified: boolean }>('/api/station/controller/slot', {
      method: 'POST',
      body: JSON.stringify({ slot }),
    }),
  saveToFlash: () =>
    req<{ verified: boolean; crc16: Record<string, string> }>('/api/station/controller/save', {
      method: 'POST',
    }),
  resetController: (scope: 'slot' | 'all') =>
    req<{ ok: boolean; backupId: string }>('/api/station/controller/reset', {
      method: 'POST',
      body: JSON.stringify({ scope, confirm: true }),
    }),
  setTakeover: (enabled: boolean) =>
    req<{ takeoverActive: boolean }>('/api/station/controller/takeover', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  // Mapping (XMUL)
  getMapping: () => req<MappingResponse>('/api/station/controller/mapping'),
  putMapping: (mapping: MappingConfig, saveToFlash = false) =>
    req<MappingResponse>('/api/station/controller/mapping', {
      method: 'PUT',
      body: JSON.stringify({ mapping, saveToFlash }),
    }),
  startMacroRecord: () =>
    req<{ recording: boolean }>('/api/station/controller/macro/record/start', { method: 'POST' }),
  stopMacroRecord: () =>
    req<{ recording: boolean; actions: unknown[] }>('/api/station/controller/macro/record/stop', {
      method: 'POST',
    }),

  // Lighting (LGHT)
  getLighting: () => req<LightingResponse>('/api/station/controller/lighting'),
  putLighting: (lighting: LightingConfig, saveToFlash = false) =>
    req<LightingResponse>('/api/station/controller/lighting', {
      method: 'PUT',
      body: JSON.stringify({ lighting, saveToFlash }),
    }),

  // Motors & VCM
  getMotors: () => req<MotorRamSnapshot>('/api/station/controller/motors'),
  setMotor: (payload: { area: number; target: number; mode: number; params: number[]; sceneId?: number }) =>
    req<MotorRamSnapshot>('/api/station/controller/motor', {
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
    req<{ ok: boolean }>('/api/station/controller/rumble', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Profiles & Backups
  listProfiles: () => req<ProfilesListResponse>('/api/station/profiles'),
  createProfile: (payload: { name: string; notes?: string; tags?: string[]; captureFromDevice?: boolean }) =>
    req<{ id: string }>('/api/station/profiles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteProfile: (id: string) =>
    req<{ ok: boolean }>(`/api/station/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  applyProfile: (id: string, saveToFlash = false) =>
    req<{ ok: boolean; backupId: string; verified: boolean }>(
      `/api/station/profiles/${encodeURIComponent(id)}/apply`,
      { method: 'POST', body: JSON.stringify({ saveToFlash }) },
    ),
  importProfile: (payload: unknown) =>
    req<{ id: string; name: string }>('/api/station/profiles/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportProfile: (id: string) =>
    req<unknown>(`/api/station/profiles/${encodeURIComponent(id)}/export`),
  captureBackup: (label?: string) =>
    req<{ id: string }>('/api/station/backups/capture', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  restoreBackup: (id: string, saveToFlash = false) =>
    req<{ ok: boolean; verified: boolean }>(
      `/api/station/backups/${encodeURIComponent(id)}/restore`,
      { method: 'POST', body: JSON.stringify({ saveToFlash }) },
    ),

  // Screen Studio
  screenStatus: () => req<ScreenStatusResponse>('/api/station/screen/status'),
  toggleScreen: (enabled: boolean) =>
    req<{ animationEnabled: boolean }>('/api/station/screen/toggle', {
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
    req<ScreenPreviewResponse>('/api/station/screen/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewStockScreen: (deviceId?: number) =>
    req<ScreenPreviewResponse>(
      deviceId !== undefined
        ? `/api/station/screen/stock/preview?deviceId=${encodeURIComponent(String(deviceId))}`
        : '/api/station/screen/stock/preview',
    ),
  archiveStockScreen: (payload?: { deviceId?: number; force?: boolean }) =>
    req<StockScreenAssetStatus>('/api/station/screen/stock/archive', {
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
    req<{ jobId: string; status: string }>('/api/station/screen/upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelScreenUpload: () => req<{ ok: boolean }>('/api/station/screen/cancel', { method: 'POST' }),

  // CD2 Dock Studio
  dockStatus: () => req<DockSummary>('/api/station/dock/status'),
  putDockSettings: (settings: DockSettings) =>
    req<DockSummary>('/api/station/dock/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  dockPresets: () => req<DockPresetsResponse>('/api/station/dock/presets'),
  archiveStockDock: (payload?: { deviceType?: number; force?: boolean }) =>
    req<StockDockAssetStatus>('/api/station/dock/stock/archive', {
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
    req<{ ok: boolean; frameCount: number; bytesSent: number }>('/api/station/dock/matrix/upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // X-Haptics
  xhapticsStatus: () => req<XHapticsStatusResponse>('/api/station/xhaptics/status'),
  xhapticsProfiles: () => req<XHapticsProfilesResponse>('/api/station/xhaptics/profiles'),
  putXHapticsConfig: (config: Partial<XHapticsConfig>) =>
    req<XHapticsStatusResponse>('/api/station/xhaptics/config', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  controlXHaptics: (action: 'start' | 'stop' | 'pause' | 'resume', mode?: 'realtime-audio' | 'racing-telemetry') =>
    req<XHapticsStatusResponse>('/api/station/xhaptics/control', {
      method: 'POST',
      body: JSON.stringify({ action, mode }),
    }),
  upsertXHapticsGame: (rule: Partial<XHapticsGameRule>) =>
    req<{ games: XHapticsGameRule[] }>('/api/station/xhaptics/games', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  deleteXHapticsGame: (id: string) =>
    req<{ ok: boolean }>(`/api/station/xhaptics/games/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Calibration & Raw Deck
  startCalibration: (kind: 'stick_trigger' | 'gyro') =>
    req<{ ok: boolean; status: string }>('/api/station/calibration/start', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),
  stopCalibration: () =>
    req<{ ok: boolean; status: string }>('/api/station/calibration/stop', { method: 'POST' }),
  rawRam: () => req<{ blocks: RawRamDump[] }>('/api/station/raw/ram'),
  rawCommand: (cmdHex: string, payloadHex: string, allowWrite = false) =>
    req<{ responseHex: string; ok: boolean; note: string }>('/api/station/raw/command', {
      method: 'POST',
      body: JSON.stringify({ cmdHex, payloadHex, allowWrite }),
    }),

  // Firmware
  checkFirmware: (dongleVersion?: string) =>
    req<FirmwareCheckResponse>(
      `/api/station/firmware/check${dongleVersion ? `?dongleVersion=${encodeURIComponent(dongleVersion)}` : ''}`,
    ),
  verifyFirmware: (target: string, binUrl?: string) =>
    req<{ ok: boolean; size: number; crc16?: string; detail: string }>('/api/station/firmware/verify', {
      method: 'POST',
      body: JSON.stringify({ target, binUrl }),
    }),
  flashFirmware: (payload: { targets: string[]; apply: boolean; confirm: boolean; skipBackup?: boolean }) =>
    req<{ batchId: string; dryRun: boolean; stages: string[]; status: string }>(
      '/api/station/firmware/flash',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
};
