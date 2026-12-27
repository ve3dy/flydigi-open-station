/**
 * In-browser WebHID Station Manager (`webHidStation`).
 * Allows zero-install configuration of Flydigi controllers (GPA6, V2, Classic V1)
 * and CD2 Charging Docks directly from Chromium browsers, with localStorage profiles & backups.
 */
import type {
  BackupMeta,
  ControllerSummary,
  DockPresetsResponse,
  DockSettings,
  DockSummary,
  FirmwareCheckResponse,
  GlobalConfig,
  GlobalConfigResponse,
  LightingConfig,
  LightingResponse,
  LocalProfileMeta,
  MappingConfig,
  MappingResponse,
  MotorRamSnapshot,
  ProfilesListResponse,
  RawRamDump,
  StationOverview,
} from '../types/api';
import { DEFAULT_GLOBAL, DEFAULT_LIGHTING, DEFAULT_MAPPING } from '../data/hardware';
import {
  buildGlobalFieldPayloads,
  CD2_DOCK_PID,
  chargingStatusLabel,
  CLASSIC_V1_VID_ALT,
  CLASSIC_V1_VID_PRIMARY,
  classifyProtocolByVidPid,
  computeBatteryPercent,
  decodeGlobalRam,
  decodeLightingRam,
  decodeMappingRam,
  decodeMotorRam,
  encodeLightingRam,
  encodeMappingRam,
  FLYDIGI_VID,
  lookupCatalogEntry,
} from './codecs';
import { crc16Hex, toHex } from './crc';
import {
  buildDockLedCoords,
  ClassicV1WebClient,
  DockWebClient,
  generateDockPresetFrames,
  Gpa6WebClient,
  WebHidChannel,
} from './transport';
import { getNavigatorHid, type WebHidConnectionEvent, type WebHidDevice, type WebHidFilter } from './types';

const PROFILES_KEY = 'flydigi.webhid.profiles.v1';
const BACKUPS_KEY = 'flydigi.webhid.backups.v1';

interface StoredProfile {
  meta: LocalProfileMeta;
  mapping: MappingConfig;
  lighting: LightingConfig;
  global: GlobalConfig;
}

interface StoredBackup {
  meta: BackupMeta;
  mapping: MappingConfig;
  lighting: LightingConfig;
  global: GlobalConfig;
}

const FLYDIGI_HID_FILTERS: WebHidFilter[] = [
  { vendorId: FLYDIGI_VID, usagePage: 0xff00 },
  { vendorId: FLYDIGI_VID, usagePage: 0xffa0 },
  { vendorId: FLYDIGI_VID, productId: CD2_DOCK_PID },
  { vendorId: CLASSIC_V1_VID_PRIMARY, usagePage: 0xffa0 },
  { vendorId: CLASSIC_V1_VID_PRIMARY, usagePage: 0xff00 },
  { vendorId: CLASSIC_V1_VID_ALT, usagePage: 0xffa0 },
  { vendorId: CLASSIC_V1_VID_ALT, usagePage: 0xff00 },
];

function isPrivateHidInterface(dev: WebHidDevice): boolean {
  const cols = dev.collections ?? [];
  if (cols.some((c) => c.usagePage === 0xff00 || c.usagePage === 0xffa0)) return true;
  return dev.vendorId === FLYDIGI_VID && dev.productId === CD2_DOCK_PID;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, val: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore quota errors in restricted storage
  }
}

class WebHidStationManager {
  private gpa6: Gpa6WebClient | null = null;
  private v1: ClassicV1WebClient | null = null;
  private dock: DockWebClient | null = null;

  private cachedController: ControllerSummary | null = null;
  private cachedDock: DockSummary | null = null;
  private cachedGlobal: GlobalConfig = { ...DEFAULT_GLOBAL };
  private cachedMapping: MappingConfig = structuredClone(DEFAULT_MAPPING);
  private cachedLighting: LightingConfig = structuredClone(DEFAULT_LIGHTING);
  private cachedMotors: MotorRamSnapshot | null = null;
  private ramHex = { global: '', lighting: '', mapping: '', motors: '' };
  private listeners = new Set<() => void>();
  private hotplugBound = false;
  private probingMissing = false;
  private rumbleStopTimer: number | null = null;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  subscribeLiveReports(fn: (reportId: number, data: Uint8Array) => void): () => void {
    if (!this.gpa6) return () => {};
    return this.gpa6.channel.subscribeReports(fn);
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn();
  }

  hasConnectedHardware(): boolean {
    return Boolean(this.gpa6 || this.v1 || this.dock);
  }

  private bindHotplug(): void {
    if (this.hotplugBound) return;
    const hid = getNavigatorHid();
    if (!hid) return;
    this.hotplugBound = true;
    hid.addEventListener('connect', (ev: Event) => {
      const dev = (ev as WebHidConnectionEvent).device;
      void this.handleHotplugConnect(dev);
    });
    hid.addEventListener('disconnect', (ev: Event) => {
      const dev = (ev as WebHidConnectionEvent).device;
      if (this.gpa6?.channel.device === dev) {
        this.gpa6.channel.dispose();
        this.gpa6 = null;
        this.cachedController = null;
        this.emitChange();
      }
      if (this.v1?.channel.device === dev) {
        this.v1.channel.dispose();
        this.v1 = null;
        this.cachedController = null;
        this.emitChange();
      }
      if (this.dock?.channel.device === dev) {
        this.dock.channel.dispose();
        this.dock = null;
        this.cachedDock = null;
        this.emitChange();
      }
    });
  }

  private async handleHotplugConnect(dev: WebHidDevice): Promise<void> {
    const kind = classifyProtocolByVidPid(dev.vendorId, dev.productId);
    if (!kind) return;
    try {
      const attached = await this.attachDevice(dev, false, true);
      if (attached !== 'attached') return;
      if (kind === 'dock') {
        await this.refreshDock();
      } else {
        await this.refreshController();
      }
      this.emitChange();
    } catch {
      // Ignore transient open errors while OS finishes enumerating USB interfaces
    }
  }

  /** Scan navigator.hid.getDevices() for any newly attached permitted Flydigi devices. */
  private async scanKnownDevices(): Promise<boolean> {
    const hid = getNavigatorHid();
    if (!hid) return false;
    this.bindHotplug();
    const devices = await hid.getDevices();
    let attachedAny = false;
    for (const dev of devices) {
      try {
        if ((await this.attachDevice(dev, false, true)) !== 'ignored') {
          attachedAny = true;
        }
      } catch {
        // Keep scanning remaining interfaces if one fails to open
      }
    }
    return attachedAny;
  }

  /** Silently reconnect any previously permitted Flydigi WebHID devices. */
  async reconnectKnownDevices(): Promise<boolean> {
    const attachedAny = await this.scanKnownDevices();
    if (attachedAny) {
      await this.refreshHardware();
    }
    return this.hasConnectedHardware();
  }

  /** Lightweight probe for whichever hardware slot (controller or dock) is not yet connected. */
  async probeMissingDevices(): Promise<boolean> {
    const missingController = !this.cachedController?.connected;
    const missingDock = !this.cachedDock?.connected;
    if ((!missingController && !missingDock) || this.probingMissing) return false;
    this.probingMissing = true;
    try {
      await this.scanKnownDevices();
      let discovered = false;
      if (missingController && (this.gpa6 || this.v1)) {
        await this.refreshController();
        if (this.cachedController?.connected) discovered = true;
      }
      if (missingDock && this.dock) {
        await this.refreshDock();
        if (this.cachedDock?.connected) discovered = true;
      }
      if (discovered) {
        this.emitChange();
      }
      return discovered;
    } finally {
      this.probingMissing = false;
    }
  }

  /** Open the browser's native WebHID picker and connect the chosen controller or CD2 dock. */
  async requestDevice(): Promise<StationOverview> {
    const hid = getNavigatorHid();
    if (!hid) {
      throw new Error('This browser does not support WebHID direct USB access.');
    }
    this.bindHotplug();
    const picked = await hid.requestDevice({ filters: FLYDIGI_HID_FILTERS });
    if (picked.length === 0) {
      throw new Error('No Flydigi device selected.');
    }
    let attached = false;
    for (const dev of picked) {
      if ((await this.attachDevice(dev, false, false)) !== 'ignored') attached = true;
    }
    if (!attached) {
      await this.attachDevice(picked[0], true, false);
    }
    return this.refreshHardware();
  }

  private async attachDevice(
    dev: WebHidDevice,
    force = false,
    skipIfConnected = false,
  ): Promise<'attached' | 'already' | 'ignored'> {
    const kind = classifyProtocolByVidPid(dev.vendorId, dev.productId);
    if (!kind) return 'ignored';
    if (!force && !isPrivateHidInterface(dev)) return 'ignored';

    if (kind === 'dock') {
      if (this.dock?.channel.device === dev) return 'already';
      if (skipIfConnected && this.dock && this.cachedDock?.connected) return 'ignored';
      this.dock?.channel.dispose();
      const ch = new WebHidChannel(dev);
      await ch.ensureOpen();
      this.dock = new DockWebClient(ch);
      return 'attached';
    }

    if (kind === 'classic_v1') {
      if (this.v1?.channel.device === dev) return 'already';
      if (skipIfConnected && (this.v1 || this.gpa6) && this.cachedController?.connected) {
        return 'ignored';
      }
      this.gpa6?.channel.dispose();
      this.gpa6 = null;
      this.v1?.channel.dispose();
      const ch = new WebHidChannel(dev);
      await ch.ensureOpen();
      this.v1 = new ClassicV1WebClient(ch);
      return 'attached';
    }

    if (this.gpa6?.channel.device === dev) return 'already';
    if (skipIfConnected && (this.gpa6 || this.v1) && this.cachedController?.connected) {
      return 'ignored';
    }
    this.v1?.channel.dispose();
    this.v1 = null;
    this.gpa6?.channel.dispose();
    const ch = new WebHidChannel(dev);
    await ch.ensureOpen();
    this.gpa6 = new Gpa6WebClient(ch, kind);
    return 'attached';
  }

  private async refreshController(): Promise<void> {
    if (this.gpa6) {
      try {
        const info = await this.gpa6.getDeviceInfo();
        const uuid = await this.gpa6.getUuid().catch(() => '');
        const slots = await this.gpa6.getSlotStatus().catch(() => ({
          activeSlot: 0,
          slotCrc16: [0, 0, 0, 0] as [number, number, number, number],
          globalCrc16: 0,
        }));
        const entry = lookupCatalogEntry(info.deviceId, this.gpa6.protocol, info.features);
        const screenAnim = entry.capabilities.hasScreen
          ? await this.gpa6.getLcdDefaultAnimation()
          : false;
        const takeover = await this.gpa6.getTakeoverActive();

        const rawGlobal = await this.gpa6.readRamBlock(1).catch(() => new Uint8Array(0));
        const rawLighting = await this.gpa6.readRamBlock(4).catch(() => new Uint8Array(0));
        const rawMapping = await this.gpa6.readRamBlock(5).catch(() => new Uint8Array(0));
        const rawMotors = await this.gpa6.readRamBlock(6).catch(() => new Uint8Array(0));

        this.ramHex = {
          global: toHex(rawGlobal),
          lighting: toHex(rawLighting),
          mapping: toHex(rawMapping),
          motors: toHex(rawMotors),
        };
        if (rawGlobal.length >= 80) this.cachedGlobal = decodeGlobalRam(rawGlobal);
        if (rawLighting.length > 0) this.cachedLighting = decodeLightingRam(rawLighting);
        if (rawMapping.length > 0) this.cachedMapping = decodeMappingRam(rawMapping);
        if (rawMotors.length >= 27) {
          this.cachedMotors = decodeMotorRam(rawMotors, crc16Hex(rawMotors), this.ramHex.motors);
        }

        const globalHex = `0x${slots.globalCrc16.toString(16).toUpperCase().padStart(4, '0')}`;
        const dev = this.gpa6.channel.device;
        this.cachedController = {
          connected: true,
          hidPath: 'webhid://controller',
          vid: dev.vendorId.toString(16).padStart(4, '0'),
          pid: dev.productId.toString(16).padStart(4, '0'),
          name: dev.productName || entry.name,
          deviceId: info.deviceId,
          modelName: entry.name,
          deviceCode: entry.code,
          uuid,
          connectionMode:
            info.connectionMode === 0 ? 'usb' : info.connectionMode === 2 ? 'bluetooth' : 'dongle',
          batteryLevel: info.batteryLevel,
          batteryPercent: computeBatteryPercent(
            info.batteryLevel,
            info.chargeState,
            entry.batteryStep,
          ),
          charging: info.chargeState === 1,
          chargingStatus: chargingStatusLabel(info.chargeState),
          mainVersion: info.fwMain,
          rfVersion: info.fwRf,
          siVersion: info.fwSi,
          screenVersion: info.fwScreen,
          dongleVersion: info.fwRecv !== '0.0.0.0' ? info.fwRecv : undefined,
          protocolVersions: { global: '1.0', lighting: '2.0', mapping: this.cachedMapping.version, macro: '1.0' },
          features: [],
          slotStatus: {
            activeSlot: slots.activeSlot,
            slotCount: entry.capabilities.slotCount,
            activeLayer: 0,
            slotNames: ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'],
          },
          crc16: {
            global: globalHex,
            lighting: crc16Hex(rawLighting),
            mapping: crc16Hex(rawMapping),
            motors: crc16Hex(rawMotors),
          },
          takeoverActive: takeover,
          screenAnimationEnabled: screenAnim,
          protocol: this.gpa6.protocol,
          capabilities: entry.capabilities,
        };
      } catch {
        this.cachedController = null;
      }
    } else if (this.v1) {
      try {
        const info = await this.v1.getDeviceInfo();
        const entry = lookupCatalogEntry(info.deviceId, 'classic_v1');
        const dev = this.v1.channel.device;
        this.cachedMapping = this.v1.defaultMapping();
        this.cachedLighting = this.v1.defaultLighting();
        this.cachedGlobal = {
          ...DEFAULT_GLOBAL,
          deviceName: entry.name,
        };
        this.cachedController = {
          connected: true,
          hidPath: 'webhid://classic-v1',
          vid: dev.vendorId.toString(16).padStart(4, '0'),
          pid: dev.productId.toString(16).padStart(4, '0'),
          name: dev.productName || entry.name,
          deviceId: info.deviceId,
          modelName: entry.name,
          deviceCode: entry.code,
          uuid: '',
          connectionMode: info.wired ? 'usb' : 'dongle',
          batteryLevel: info.batteryPercent,
          batteryPercent: info.batteryPercent,
          charging: false,
          chargingStatus: 'unknown',
          mainVersion: info.fwMain,
          rfVersion: '0.0.0.0',
          siVersion: '0.0.0.0',
          screenVersion: '0.0.0.0',
          dongleVersion: undefined,
          protocolVersions: { global: '3.1', lighting: '1.0', mapping: '3.1', macro: '1.0' },
          features: [],
          slotStatus: {
            activeSlot: info.activeSlot,
            slotCount: entry.capabilities.slotCount,
            activeLayer: 0,
            slotNames: ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'],
          },
          crc16: {
            global: '0x0000',
            lighting: '0x0000',
            mapping: '0x0000',
            motors: '0x0000',
          },
          takeoverActive: false,
          screenAnimationEnabled: false,
          protocol: 'classic_v1',
          capabilities: entry.capabilities,
        };
      } catch {
        this.cachedController = null;
      }
    }
  }

  private async refreshDock(): Promise<void> {
    if (!this.dock) return;
    try {
      const detail = await this.dock.getDetail();
      const brightness = await this.dock.getBrightness();
      detail.settings.brightness = brightness;
      this.cachedDock = {
        connected: true,
        hidPath: 'webhid://cd2-dock',
        deviceType: detail.deviceType,
        variantName: detail.variantName,
        firmwareVersion: null,
        settings: detail.settings,
        activePreset: 'custom',
        ledCount: 162,
      };
    } catch {
      this.cachedDock = null;
    }
  }

  async refreshHardware(): Promise<StationOverview> {
    await this.scanKnownDevices();
    await this.refreshController();
    await this.refreshDock();
    this.emitChange();
    return this.getOverview();
  }

  getOverview(): StationOverview {
    return {
      daemonVersion: 'webhid',
      engineVersion: 'WebHID Direct',
      dryRun: false,
      hidInterfaces: [],
      controller: this.cachedController,
      dock: this.cachedDock,
      xhaptics: {
        running: false,
        paused: false,
        mode: 'realtime-audio',
        activeGame: null,
        audioSource: 'Requires local companion',
        udpPort: 5300,
        packetsPerSec: 0,
        rmsDb: -96,
      },
      liveInputActive: false,
    };
  }

  getGlobal(): GlobalConfigResponse {
    return {
      config: this.cachedGlobal,
      crc16: this.cachedController?.crc16.global ?? '0x0000',
      rawHex: this.ramHex.global,
      verified: Boolean(this.gpa6 || this.v1),
    };
  }

  async putGlobal(cfg: GlobalConfig): Promise<GlobalConfigResponse> {
    this.cachedGlobal = cfg;
    if (this.gpa6) {
      const errors: string[] = [];
      for (const payload of buildGlobalFieldPayloads(cfg)) {
        try {
          await this.gpa6.setGlobalField(payload);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
      const raw = await this.gpa6.readRamBlock(1).catch(() => new Uint8Array(0));
      if (raw.length >= 80) {
        this.cachedGlobal = decodeGlobalRam(raw);
        this.ramHex.global = toHex(raw);
        if (this.cachedController) {
          this.cachedController.crc16.global = crc16Hex(raw);
        }
      }
      if (errors.length > 0) {
        throw new Error(`Failed to write global config fields: ${errors.join('; ')}`);
      }
    }
    return this.getGlobal();
  }

  getMapping(): MappingResponse {
    return {
      mapping: this.cachedMapping,
      crc16: this.cachedController?.crc16.mapping ?? '0x0000',
      version: this.cachedMapping.version,
      byteLen: this.ramHex.mapping.length / 2,
      rawHex: this.ramHex.mapping,
      verified: Boolean(this.gpa6 || this.v1),
    };
  }

  async putMapping(mapping: MappingConfig, saveToFlash = false): Promise<MappingResponse> {
    this.cachedMapping = mapping;
    if (this.gpa6) {
      const bin = encodeMappingRam(mapping);
      await this.gpa6.writeRamBlockFull(5, bin);
      const mappingCrc = crc16Hex(bin);
      this.ramHex.mapping = toHex(bin);
      if (this.cachedController) {
        this.cachedController.crc16.mapping = mappingCrc;
      }
      if (saveToFlash && this.cachedController) {
        await this.gpa6.saveSlot(this.cachedController.slotStatus.activeSlot);
      }
      return {
        mapping,
        crc16: mappingCrc,
        version: mapping.version,
        byteLen: bin.length,
        rawHex: this.ramHex.mapping,
        verified: true,
      };
    }
    return this.getMapping();
  }

  getLighting(): LightingResponse {
    return {
      lighting: this.cachedLighting,
      crc16: this.cachedController?.crc16.lighting ?? '0x0000',
      rawHex: this.ramHex.lighting,
      verified: Boolean(this.gpa6 || this.v1),
    };
  }

  async putLighting(lighting: LightingConfig, saveToFlash = false): Promise<LightingResponse> {
    this.cachedLighting = lighting;
    if (this.gpa6) {
      const bin = encodeLightingRam(lighting);
      await this.gpa6.writeRamBlockFull(4, bin);
      const lightingCrc = crc16Hex(bin);
      this.ramHex.lighting = toHex(bin);
      if (this.cachedController) {
        this.cachedController.crc16.lighting = lightingCrc;
      }
      if (saveToFlash && this.cachedController) {
        await this.gpa6.saveSlot(this.cachedController.slotStatus.activeSlot);
      }
      return {
        lighting,
        crc16: lightingCrc,
        rawHex: this.ramHex.lighting,
        verified: true,
      };
    }
    return this.getLighting();
  }

  async switchSlot(slot: number): Promise<{ activeSlot: number; verified: boolean }> {
    if (this.gpa6) {
      const st = await this.gpa6.switchSlot(slot);
      await this.refreshHardware();
      return { activeSlot: st.activeSlot, verified: true };
    }
    return { activeSlot: slot, verified: false };
  }

  async saveToFlash(): Promise<{ verified: boolean; crc16: Record<string, string> }> {
    if (this.gpa6 && this.cachedController) {
      await this.gpa6.saveSlot(this.cachedController.slotStatus.activeSlot);
    }
    return {
      verified: Boolean(this.gpa6),
      crc16: {
        mapping: this.cachedController?.crc16.mapping ?? '0x0000',
        lighting: this.cachedController?.crc16.lighting ?? '0x0000',
      },
    };
  }

  async resetController(scope: 'slot' | 'all'): Promise<{ ok: boolean; backupId: string }> {
    const backup = this.captureBackup(`Before ${scope} reset`);
    if (this.gpa6 && this.cachedController) {
      const target = scope === 'all' ? 255 : this.cachedController.slotStatus.activeSlot;
      await this.gpa6.resetConfig(target);
      await this.refreshHardware();
    }
    return { ok: true, backupId: backup.id };
  }

  getMotors(): MotorRamSnapshot {
    return (
      this.cachedMotors ?? {
        leftTrigger: { target: 'lt', mode: 0, params: new Array(10).fill(0) },
        rightTrigger: { target: 'rt', mode: 0, params: new Array(10).fill(0) },
        leftGrip: { target: 'lg', mode: 1, params: [64] },
        rightGrip: { target: 'rg', mode: 1, params: [64] },
        crc16: '0x0000',
        rawHex: '',
      }
    );
  }

  async setMotor(payload: {
    area: number;
    target: number;
    mode: number;
    params: number[];
  }): Promise<MotorRamSnapshot> {
    if (this.gpa6) {
      await this.gpa6.setMotor(payload.area, payload.target, payload.mode, payload.params);
      const raw = await this.gpa6.readRamBlock(6).catch(() => new Uint8Array(0));
      if (raw.length >= 27) {
        const motorsCrc = crc16Hex(raw);
        this.ramHex.motors = toHex(raw);
        this.cachedMotors = decodeMotorRam(raw, motorsCrc, this.ramHex.motors);
        if (this.cachedController) {
          this.cachedController.crc16.motors = motorsCrc;
        }
      }
    } else if (this.v1) {
      const sides = payload.target === 2 ? [1, 2] : [payload.target === 1 ? 2 : 1];
      for (const side of sides) {
        await this.v1.sendForceTrigger(side, payload.mode, payload.params);
      }
    }
    return this.getMotors();
  }

  async testRumble(payload: {
    leftGrip: number;
    rightGrip: number;
    leftTrigger: number;
    rightTrigger: number;
    durationMs: number;
  }): Promise<{ ok: boolean }> {
    const scale = (pct: number) => Math.round((Math.max(0, Math.min(100, pct)) / 100) * 255);
    const lo = scale(payload.leftGrip);
    const hi = scale(payload.rightGrip);
    const lt = scale(payload.leftTrigger);
    const rt = scale(payload.rightTrigger);
    const ms = Math.max(100, Math.min(3000, payload.durationMs || 500));

    const target = this.gpa6 ?? this.v1;
    if (!target) return { ok: false };

    if (this.rumbleStopTimer !== null) {
      window.clearTimeout(this.rumbleStopTimer);
      this.rumbleStopTimer = null;
    }
    await target.sendRumble(lo, hi, lt, rt);
    this.rumbleStopTimer = window.setTimeout(() => {
      this.rumbleStopTimer = null;
      void (this.gpa6 ?? this.v1)?.sendRumble(0, 0, 0, 0).catch(() => {});
    }, ms);
    return { ok: true };
  }

  async toggleScreen(enabled: boolean): Promise<{ animationEnabled: boolean }> {
    if (this.gpa6) {
      await this.gpa6.setLcdDefaultAnimation(enabled);
      if (this.cachedController) this.cachedController.screenAnimationEnabled = enabled;
    }
    return { animationEnabled: enabled };
  }

  async putDockSettings(settings: DockSettings): Promise<DockSummary> {
    if (!this.dock || !this.cachedDock) {
      throw new Error('CD2 Charging Dock not connected');
    }
    await this.dock.applySettings(settings, this.cachedDock.settings);
    const refreshed = await this.dock.getDetail();
    refreshed.settings.brightness = settings.brightness;
    this.cachedDock = { ...this.cachedDock, settings: refreshed.settings };
    return this.cachedDock;
  }

  getDockPresets(): DockPresetsResponse {
    return {
      coords: buildDockLedCoords(),
      presets: [
        { id: 'diagonal', name: 'Diagonal Flow', description: 'Sweeping cobalt gradient across the 162-LED triangle', frameCount: 50, frameIntervalMs: 40, previewColors: generateDockPresetFrames('diagonal')[0] },
        { id: 'rainbow', name: 'Prism Spectrum', description: 'Full-spectrum diagonal wave', frameCount: 50, frameIntervalMs: 40, previewColors: generateDockPresetFrames('rainbow')[0] },
        { id: 'breath', name: 'Cobalt Breath', description: 'Calm rhythmic studio pulse', frameCount: 50, frameIntervalMs: 50, previewColors: generateDockPresetFrames('breath')[0] },
        { id: 'solid', name: 'Studio Cobalt', description: 'Static full-matrix signature blue', frameCount: 1, frameIntervalMs: 100, previewColors: generateDockPresetFrames('solid')[0] },
        { id: 'off', name: 'Matrix Off', description: 'Turn off all 162 dock LEDs', frameCount: 1, frameIntervalMs: 100, previewColors: generateDockPresetFrames('off')[0] },
      ],
    };
  }

  async uploadDockMatrix(payload: {
    presetId?: string;
    frames?: number[][][];
    frameIntervalMs?: number;
  }): Promise<{ ok: boolean; frameCount: number; bytesSent: number }> {
    if (!this.dock) throw new Error('CD2 Charging Dock not connected');
    const frames = payload.frames?.length
      ? payload.frames
      : generateDockPresetFrames(payload.presetId ?? 'diagonal');
    const res = await this.dock.uploadFrames(
      frames,
      payload.frameIntervalMs ?? 40,
      this.cachedDock?.settings.brightness ?? 100,
    );
    return { ok: true, ...res };
  }

  listProfiles(): ProfilesListResponse {
    const profiles = loadJson<StoredProfile[]>(PROFILES_KEY, []).map((p) => p.meta);
    const backups = loadJson<StoredBackup[]>(BACKUPS_KEY, []).map((b) => b.meta);
    return { profiles, backups };
  }

  createProfile(payload: { name: string; notes?: string; tags?: string[] }): { id: string } {
    const list = loadJson<StoredProfile[]>(PROFILES_KEY, []);
    const now = new Date().toISOString();
    const id = `web-${Date.now()}`;
    list.unshift({
      meta: {
        id,
        name: payload.name || 'Untitled Profile',
        notes: payload.notes ?? '',
        tags: payload.tags ?? [],
        updatedAt: now,
        source: 'device-capture',
        hasLighting: true,
        hasMotors: Boolean(this.cachedMotors),
      },
      mapping: structuredClone(this.cachedMapping),
      lighting: structuredClone(this.cachedLighting),
      global: structuredClone(this.cachedGlobal),
    });
    saveJson(PROFILES_KEY, list);
    return { id };
  }

  deleteProfile(id: string): { ok: boolean } {
    const list = loadJson<StoredProfile[]>(PROFILES_KEY, []).filter((p) => p.meta.id !== id);
    saveJson(PROFILES_KEY, list);
    return { ok: true };
  }

  async applyProfile(
    id: string,
    saveToFlash = false,
  ): Promise<{ ok: boolean; backupId: string; verified: boolean }> {
    const found = loadJson<StoredProfile[]>(PROFILES_KEY, []).find((p) => p.meta.id === id);
    if (!found) throw new Error('Profile not found');
    const bk = this.captureBackup(`Before applying ${found.meta.name}`);
    await this.putMapping(found.mapping, false);
    await this.putLighting(found.lighting, saveToFlash);
    return { ok: true, backupId: bk.id, verified: true };
  }

  exportProfile(id: string): unknown {
    const found = loadJson<StoredProfile[]>(PROFILES_KEY, []).find((p) => p.meta.id === id);
    if (!found) throw new Error('Profile not found');
    return {
      schema: 'flydigi-open-station-profile-v1',
      name: found.meta.name,
      mapping: found.mapping,
      lighting: found.lighting,
      global: found.global,
    };
  }

  importProfile(payload: unknown): { id: string; name: string } {
    const obj = (payload ?? {}) as Record<string, unknown>;
    const name =
      typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Imported Profile';
    const list = loadJson<StoredProfile[]>(PROFILES_KEY, []);
    const now = new Date().toISOString();
    const id = `web-${Date.now()}`;
    list.unshift({
      meta: {
        id,
        name,
        notes: 'Imported in browser',
        tags: ['imported'],
        updatedAt: now,
        source: 'ss5-import',
        hasLighting: true,
        hasMotors: false,
      },
      mapping: (obj.mapping as MappingConfig) ?? structuredClone(this.cachedMapping),
      lighting: (obj.lighting as LightingConfig) ?? structuredClone(this.cachedLighting),
      global: (obj.global as GlobalConfig) ?? structuredClone(this.cachedGlobal),
    });
    saveJson(PROFILES_KEY, list);
    return { id, name };
  }

  captureBackup(label?: string): { id: string } {
    const list = loadJson<StoredBackup[]>(BACKUPS_KEY, []);
    const now = new Date().toISOString();
    const id = `bk-${Date.now()}`;
    list.unshift({
      meta: {
        id,
        label: label || `Browser Snapshot (${new Date().toLocaleTimeString()})`,
        createdAt: now,
        deviceModel: this.cachedController?.modelName ?? 'Flydigi Controller',
        crcSummary: this.cachedController?.crc16 ?? {
          global: '0x0000',
          lighting: '0x0000',
          mapping: '0x0000',
          motors: '0x0000',
        },
      },
      mapping: structuredClone(this.cachedMapping),
      lighting: structuredClone(this.cachedLighting),
      global: structuredClone(this.cachedGlobal),
    });
    saveJson(BACKUPS_KEY, list.slice(0, 20));
    return { id };
  }

  async restoreBackup(id: string, saveToFlash = false): Promise<{ ok: boolean; verified: boolean }> {
    const found = loadJson<StoredBackup[]>(BACKUPS_KEY, []).find((b) => b.meta.id === id);
    if (!found) throw new Error('Backup not found');
    await this.putMapping(found.mapping, false);
    await this.putLighting(found.lighting, saveToFlash);
    return { ok: true, verified: true };
  }

  async startCalibration(): Promise<{ ok: boolean; status: string }> {
    if (this.gpa6) {
      await this.gpa6.sendTestBridge([0x00, 0x81, 0x03, 0x01]);
      return { ok: true, status: 'calibrating' };
    }
    return { ok: false, status: 'unsupported' };
  }

  async stopCalibration(): Promise<{ ok: boolean; status: string }> {
    if (this.gpa6) {
      await this.gpa6.sendTestBridge([0x00, 0x81, 0x03, 0x02]);
      return { ok: true, status: 'stopped' };
    }
    return { ok: false, status: 'unsupported' };
  }

  getRawRam(): { blocks: RawRamDump[] } {
    return {
      blocks: [
        { ramId: 1, name: 'Global Config', byteLen: this.ramHex.global.length / 2, crc16: this.cachedController?.crc16.global ?? '0x0000', hex: this.ramHex.global },
        { ramId: 4, name: 'RGB Lighting', byteLen: this.ramHex.lighting.length / 2, crc16: this.cachedController?.crc16.lighting ?? '0x0000', hex: this.ramHex.lighting },
        { ramId: 5, name: 'XMUL Mapping', byteLen: this.ramHex.mapping.length / 2, crc16: this.cachedController?.crc16.mapping ?? '0x0000', hex: this.ramHex.mapping },
        { ramId: 6, name: 'Motors & VCM', byteLen: this.ramHex.motors.length / 2, crc16: this.cachedController?.crc16.motors ?? '0x0000', hex: this.ramHex.motors },
      ],
    };
  }

  checkFirmwareFallback(): FirmwareCheckResponse {
    const c = this.cachedController;
    return {
      deviceModel: c?.modelName ?? 'Browser USB',
      deviceCode: c?.deviceCode ?? 'k6',
      checkedAt: new Date().toISOString(),
      dryRun: true,
      chips: [
        { target: 'main', label: 'Main MCU', chipModule: 0, currentVersion: c?.mainVersion ?? '', latestVersion: '', updateAvailable: false, binUrl: null, changelog: 'Install the local companion to check and install firmware updates.', transportRequired: 'wired', stageOrder: 1 },
        { target: 'rf', label: '2.4 GHz RF', chipModule: 1, currentVersion: c?.rfVersion ?? '', latestVersion: '', updateAvailable: false, binUrl: null, changelog: '', transportRequired: 'wired', stageOrder: 2 },
        { target: 'si', label: 'SI Co-Processor', chipModule: 2, currentVersion: c?.siVersion ?? '', latestVersion: '', updateAvailable: false, binUrl: null, changelog: '', transportRequired: 'wired', stageOrder: 3 },
        { target: 'screen', label: 'LCD Screen', chipModule: 4, currentVersion: c?.screenVersion ?? '', latestVersion: '', updateAvailable: false, binUrl: null, changelog: '', transportRequired: 'wired', stageOrder: 4 },
      ],
    };
  }
}

export const webHidStation = new WebHidStationManager();
