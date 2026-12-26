import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowsClockwise,
  Check,
  Code,
  Copy,
  FloppyDisk,
  List,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import clsx from 'clsx';
import { Toaster, toast } from 'sonner';
import {
  api,
  connectWebHidDevice,
  getTransportCapabilities,
  getTransportMode,
  onWebHidChange,
  type TransportMode,
  type WebHidTarget,
} from './api/client';
import { CommandPalette } from './components/CommandPalette';
import {
  ControllerFaceGlyph,
  ControlsDialGlyph,
  HapticsPulseGlyph,
  HardwareSettingsGlyph,
  MatrixGridGlyph,
  ProfileSlotsGlyph,
  SmartScreenGlyph,
} from './components/FeatureGlyphs';
import {
  BatteryMeterGlyph,
  ConnectionGlyph,
  DockBaseGlyph,
  FlashMemoryGlyph,
} from './components/HardwareGlyphs';
import { StationLogo } from './components/StationLogo';
import {
  EDITION_THEMES,
  resolveEditionTheme,
  type EditionThemeId,
} from './data/editionThemes';
import {
  DEFAULT_GLOBAL,
  DEFAULT_LIGHTING,
  DEFAULT_MAPPING,
} from './data/hardware';
import { resolveControllerAssets, resolveDockAssets } from './data/hardwareAssets';
import type {
  DockSettings,
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  StationOverview,
} from './types/api';
import { handleTablistKeyDown } from './utils/a11y';
import { SPRING_PILL, SPRING_SNAPPY, SPRING_STAGE } from './utils/springs';
import { ButtonsStudio } from './views/ButtonsStudio';
import { type ApexSection, type DeviceRoute, DevicesHome } from './views/DevicesHome';
import { DockView } from './views/DockView';
import { FirmwareView } from './views/FirmwareView';
import { GeneralSettingsView } from './views/GeneralSettingsView';
import { GyroView } from './views/GyroView';
import { LightingView } from './views/LightingView';
import { LiveInputView } from './views/LiveInputView';
import { MacrosView } from './views/MacrosView';
import { ProfilesView } from './views/ProfilesView';
import { ScreenView } from './views/ScreenView';
import { SticksView } from './views/SticksView';
import { TriggersView } from './views/TriggersView';
import { XHapticsView } from './views/XHapticsView';

const APEX_NAV: Array<{
  id: ApexSection;
  label: string;
  icon: React.ComponentType<{ size?: number; active?: boolean }>;
}> = [
  { id: 'buttons', label: 'Buttons', icon: ControllerFaceGlyph },
  { id: 'controls', label: 'Controls', icon: ControlsDialGlyph },
  { id: 'haptics', label: 'Haptics & RGB', icon: HapticsPulseGlyph },
  { id: 'lcd', label: 'LCD screen', icon: SmartScreenGlyph },
  { id: 'profiles', label: 'Profiles', icon: ProfileSlotsGlyph },
  { id: 'settings', label: 'Settings', icon: HardwareSettingsGlyph },
];

const SUB_TABS: Partial<Record<ApexSection, Array<{ id: string; label: string }>>> = {
  controls: [
    { id: 'sticks', label: 'Sticks' },
    { id: 'triggers', label: 'Triggers & VCM' },
    { id: 'gyro', label: 'Gyro & motion' },
  ],
  haptics: [
    { id: 'lighting', label: 'RGB & vibration' },
    { id: 'xhaptics', label: 'X-Haptics audio' },
  ],
  profiles: [
    { id: 'slots', label: 'Slots & backups' },
    { id: 'macros', label: 'Macros' },
  ],
  settings: [
    { id: 'general', label: 'General' },
    { id: 'tester', label: 'Input tester' },
    { id: 'firmware', label: 'Firmware' },
  ],
};

export const App: React.FC = () => {
  const [device, setDevice] = useState<DeviceRoute>('home');
  const [homeStageDevice, setHomeStageDevice] = useState<'apex6' | 'dock'>('apex6');
  const [apexSection, setApexSection] = useState<ApexSection>('buttons');
  const [subTabs, setSubTabs] = useState<Record<string, string>>({
    controls: 'sticks',
    haptics: 'lighting',
    profiles: 'slots',
    settings: 'general',
  });
  const [editionOverride, setEditionOverride] = useState<EditionThemeId | null>(null);
  const [devMode, setDevMode] = useState<boolean>(false);
  const [activeLayer, setActiveLayer] = useState<number>(0);
  const [mobileRailOpen, setMobileRailOpen] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [connectHelpOpen, setConnectHelpOpen] = useState<boolean>(false);
  const [connectHelpNote, setConnectHelpNote] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const reduceMotion = useReducedMotion();

  const [overview, setOverview] = useState<StationOverview | null>(null);
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [mapping, setMapping] = useState<MappingConfig>(DEFAULT_MAPPING);
  const [lighting, setLighting] = useState<LightingConfig>(DEFAULT_LIGHTING);

  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(true);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [transportMode, setTransportMode] = useState<TransportMode>(() => getTransportMode());
  const [lastCrc, setLastCrc] = useState<string>('----');
  const [srStatus, setSrStatus] = useState<string>('');
  const [firmwareUpdateCount, setFirmwareUpdateCount] = useState<number>(0);
  const { webHidSupported } = useMemo(() => getTransportCapabilities(), []);

  const studioBodyRef = useRef<HTMLDivElement | null>(null);
  const hasNavigatedRef = useRef<boolean>(false);
  const fwCheckedKeyRef = useRef<string | null>(null);

  const activeThemeDevice: 'apex6' | 'dock' =
    device === 'dock' || (device === 'home' && homeStageDevice === 'dock') ? 'dock' : 'apex6';

  const detectedEdition = useMemo(
    () => resolveEditionTheme(overview?.controller, overview?.dock, activeThemeDevice),
    [overview?.controller, overview?.dock, activeThemeDevice],
  );
  const editionTheme = editionOverride ? EDITION_THEMES[editionOverride] : detectedEdition;

  useEffect(() => {
    document.documentElement.dataset.edition = editionTheme.id;
    delete document.documentElement.dataset.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', editionTheme.themeColor);
    }
  }, [editionTheme]);

  const activeSubTab = subTabs[apexSection] ?? '';

  useEffect(() => {
    if (studioBodyRef.current) {
      studioBodyRef.current.scrollTop = 0;
    }
    const sectionLabel =
      device === 'home'
        ? null
        : device === 'dock'
          ? 'CD2 Charging Dock'
          : APEX_NAV.find((n) => n.id === apexSection)?.label ?? 'Buttons';
    const subLabel =
      device === 'apex6'
        ? SUB_TABS[apexSection]?.find((t) => t.id === activeSubTab)?.label
        : undefined;
    document.title = sectionLabel
      ? `${subLabel ? `${subLabel} · ` : ''}${sectionLabel} - Flydigi Open Station`
      : 'Flydigi Open Station';

    if (hasNavigatedRef.current) {
      const inTablist = Boolean(document.activeElement?.closest('[role="tablist"]'));
      if (!inTablist) {
        const target = document.getElementById('main-content');
        if (target) {
          target.focus({ preventScroll: true });
        }
      }
    } else {
      hasNavigatedRef.current = true;
    }
  }, [device, apexSection, activeSubTab]);

  const pushToast = useCallback(
    (message: string, tone: 'info' | 'ok' | 'warn' | 'err' = 'info', id?: string) => {
      setSrStatus(message);
      const toastId = id ?? `${tone}:${message}`;
      if (tone === 'ok') toast.success(message, { id: toastId });
      else if (tone === 'warn') toast.warning(message, { id: toastId });
      else if (tone === 'err') toast.error(message, { id: toastId });
      else toast.info(message, { id: toastId });
    },
    [],
  );

  const loadControllerConfigs = useCallback(async () => {
    const [gRes, mRes, lRes] = await Promise.allSettled([
      api.getGlobal(),
      api.getMapping(),
      api.getLighting(),
    ]);
    if (gRes.status === 'fulfilled') setGlobalCfg(gRes.value.config);
    if (mRes.status === 'fulfilled') {
      setMapping(mRes.value.mapping);
      setLastCrc(mRes.value.crc16);
    }
    if (lRes.status === 'fulfilled') setLighting(lRes.value.lighting);
  }, []);

  const loadAll = useCallback(
    async (refreshHardware = false) => {
      setBusy(true);
      try {
        const ov = refreshHardware ? await api.refresh() : await api.overview();
        setOverview(ov);
        setTransportMode(getTransportMode());
        if (ov.controller?.crc16?.mapping) {
          setLastCrc(ov.controller.crc16.mapping);
        }
        if (ov.controller?.connected) {
          await loadControllerConfigs();
        }
        setDirty(false);
        if (refreshHardware) {
          const hasAny = Boolean(ov.controller?.connected || ov.dock?.connected);
          pushToast(
            hasAny ? 'Hardware state refreshed' : 'No Flydigi hardware detected',
            hasAny ? 'ok' : 'info',
            'hardware-scan',
          );
        }
      } catch {
        setOverview(null);
        setTransportMode(getTransportMode());
        if (refreshHardware) {
          pushToast(
            webHidSupported
              ? 'No device detected. Select Add device to connect over USB.'
              : 'No local companion detected. Open in Chrome, Brave, or Edge for direct USB.',
            'info',
            'hardware-scan',
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [loadControllerConfigs, pushToast, webHidSupported],
  );

  const handleAddDevice = useCallback(async (target: WebHidTarget = 'any') => {
    if (!webHidSupported) {
      setConnecting(true);
      setConnectHelpNote(null);
      try {
        const ov = await api.refresh();
        setOverview(ov);
        setTransportMode(getTransportMode());
        if (ov.controller?.connected) {
          if (ov.controller.crc16?.mapping) {
            setLastCrc(ov.controller.crc16.mapping);
          }
          await loadControllerConfigs();
          setHomeStageDevice('apex6');
          setConnectHelpOpen(false);
          pushToast(`Connected ${ov.controller.modelName}`, 'ok', 'hardware-connect');
          return;
        }
        if (ov.dock?.connected) {
          setHomeStageDevice('dock');
          setConnectHelpOpen(false);
          pushToast(`Connected ${ov.dock.variantName ?? 'CD2 Charging Dock'}`, 'ok', 'hardware-connect');
          return;
        }
        setConnectHelpNote('Local companion is running, but no Flydigi device was found.');
        setConnectHelpOpen(true);
      } catch {
        setOverview(null);
        setTransportMode(getTransportMode());
        if (connectHelpOpen) {
          setConnectHelpNote('Still waiting for the local companion, or open this page in Chrome, Brave, or Edge.');
        }
        setConnectHelpOpen(true);
      } finally {
        setConnecting(false);
      }
      return;
    }
    setConnecting(true);
    try {
      const ov = await connectWebHidDevice(target);
      setOverview(ov);
      setTransportMode(getTransportMode());
      if (ov.controller?.connected) {
        if (ov.controller.crc16?.mapping) {
          setLastCrc(ov.controller.crc16.mapping);
        }
        await loadControllerConfigs();
        setHomeStageDevice('apex6');
        pushToast(`Connected ${ov.controller.modelName}`, 'ok', 'hardware-connect');
      } else if (ov.dock?.connected) {
        setHomeStageDevice('dock');
        pushToast(`Connected ${ov.dock.variantName ?? 'CD2 Charging Dock'}`, 'ok', 'hardware-connect');
      }
      setDirty(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancel')) {
        pushToast(msg, 'warn', 'hardware-connect');
      }
    } finally {
      setConnecting(false);
    }
  }, [connectHelpOpen, loadControllerConfigs, pushToast, webHidSupported]);

  useEffect(() => {
    if (!connectHelpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setConnectHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [connectHelpOpen]);

  const handleCopySiteUrl = useCallback(() => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    });
  }, []);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    return onWebHidChange(() => {
      void loadAll(false);
    });
  }, [loadAll]);

  // Silent background hardware telemetry poll (keeps battery %, charging & link status live)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api
        .overview()
        .then((ov) => {
          setOverview(ov);
        })
        .catch(() => {
          // Ignore transient background poll errors
        });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Background firmware update check for Settings & Firmware notification dots
  useEffect(() => {
    const c = overview?.controller;
    if (!c?.connected) return;
    const key = `${c.deviceId}:${c.mainVersion}:${c.rfVersion}:${c.siVersion}:${c.screenVersion}:${c.dongleVersion ?? ''}`;
    if (fwCheckedKeyRef.current === key) return;
    fwCheckedKeyRef.current = key;
    let cancelled = false;
    api
      .checkFirmware(c.dongleVersion?.trim() || undefined)
      .then((res) => {
        if (!cancelled) {
          setFirmwareUpdateCount(res.chips.filter((chip) => chip.updateAvailable).length);
        }
      })
      .catch(() => {
        // Silent background check; explicit FirmwareView check surfaces errors
      });
    return () => {
      cancelled = true;
    };
  }, [overview?.controller]);

  const controllerConnected = Boolean(overview?.controller?.connected);
  const dockConnected = Boolean(overview?.dock?.connected);

  // Strict hardware gate: return to Home Connect Stage if the active device disconnects
  useEffect(() => {
    if (device === 'apex6' && !controllerConnected) {
      setDevice('home');
      setMobileRailOpen(false);
    } else if (device === 'dock' && !dockConnected) {
      setDevice('home');
      setMobileRailOpen(false);
    }
  }, [device, controllerConnected, dockConnected]);

  const handleSelectApex = useCallback(
    (section: ApexSection = 'buttons', subTab?: string) => {
      if (!controllerConnected) {
        pushToast('Connect your Flydigi controller first to open the studio.', 'info');
        return;
      }
      setDevice('apex6');
      setApexSection(section);
      if (subTab) {
        setSubTabs((prev) => ({ ...prev, [section]: subTab }));
      }
      setMobileRailOpen(false);
    },
    [controllerConnected, pushToast],
  );

  const handleSelectDock = useCallback(() => {
    if (!dockConnected) {
      pushToast('Connect your CD2 Charging Dock first to customize the matrix.', 'info');
      return;
    }
    setDevice('dock');
    setMobileRailOpen(false);
  }, [dockConnected, pushToast]);

  const handleSwitchSlot = useCallback(
    async (slot: number) => {
      setBusy(true);
      try {
        await api.switchSlot(slot);
        await loadAll(false);
        pushToast(`Switched to Onboard Slot ${slot + 1}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [loadAll, pushToast],
  );

  const handleToggleDockSetting = useCallback(
    async (key: keyof Omit<DockSettings, 'brightness'>) => {
      const current = overview?.dock?.settings;
      if (!current) return;
      const nextVal = !current[key];
      const next: DockSettings = { ...current, [key]: nextVal };
      // Enforce CD2 hardware mutual-exclusion guard: Battery Animation conflicts with Smart Start/Stop & Lights Off w/ System
      if (key === 'batteryAnimation' && nextVal) {
        next.smartStartStop = false;
        next.lightsOffWithSystem = false;
      } else if ((key === 'smartStartStop' || key === 'lightsOffWithSystem') && nextVal) {
        next.batteryAnimation = false;
      }
      setBusy(true);
      try {
        const updatedDock = await api.putDockSettings(next);
        setOverview((prev) => (prev ? { ...prev, dock: updatedDock } : prev));
        pushToast('CD2 Dock behavior updated and verified', 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [overview?.dock?.settings, pushToast],
  );

  const handleCommitGlobal = useCallback(
    async (next: GlobalConfig) => {
      setBusy(true);
      try {
        const res = await api.putGlobal(next);
        setGlobalCfg(res.config);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(`Global settings written · CRC16 ${res.crc16}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  const handleCommitMapping = useCallback(
    async (next: MappingConfig) => {
      setBusy(true);
      try {
        const res = await api.putMapping(next, false);
        setMapping(res.mapping);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(
          `Mapping applied (${res.byteLen} B) · CRC16 ${res.crc16}${res.verified ? ' · Verified' : ''}`,
          'ok',
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  const handleCommitLighting = useCallback(
    async (next: LightingConfig) => {
      setBusy(true);
      try {
        const res = await api.putLighting(next, false);
        setLighting(res.lighting);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(`Lighting applied · CRC16 ${res.crc16}`, 'ok');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  const handleSaveToFlash = useCallback(async () => {
    setBusy(true);
    try {
      if (dirty) {
        await api.putMapping(mapping, false);
        await api.putLighting(lighting, false);
      }
      const res = await api.saveToFlash();
      setDirty(false);
      const mapCrc = res.crc16?.mapping ?? lastCrc;
      setLastCrc(mapCrc);
      pushToast(`Saved to onboard flash · CRC16 ${mapCrc}`, 'ok');
      const ov = await api.overview();
      setOverview(ov);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  }, [dirty, lastCrc, lighting, mapping, pushToast]);

  const toggleDevMode = useCallback(() => {
    setDevMode((prev) => {
      if (prev) {
        setEditionOverride(null);
      }
      return !prev;
    });
  }, []);

  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const ctrlAssets = useMemo(
    () => resolveControllerAssets(ctrl, editionOverride),
    [ctrl, editionOverride],
  );
  const dockAssets = useMemo(
    () => resolveDockAssets(dock, editionOverride),
    [dock, editionOverride],
  );

  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;
  const batteryPct = ctrl?.batteryPercent ?? 0;
  const currentTabs = device === 'apex6' ? SUB_TABS[apexSection] ?? [] : [];
  const pageTitle =
    device === 'dock'
      ? dockAssets.title
      : APEX_NAV.find((n) => n.id === apexSection)?.label ?? 'Buttons';

  const stageKey = `${device}-${apexSection}-${activeSubTab}`;

  const deviceTargets = ['apex6', 'dock'] as const;
  const slotIndices = [0, 1, 2, 3] as const;

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {srStatus}
      </div>

      <div className="app-frame" inert={cmdOpen || connectHelpOpen || undefined}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {device === 'home' ? (
        /* LEVEL 1: Full-Bleed Collector Hardware Stage */
        <DevicesHome
          overview={overview}
          globalCfg={globalCfg}
          editionTheme={editionTheme}
          detectedEdition={detectedEdition}
          editionOverride={editionOverride}
          stageDevice={homeStageDevice}
          onStageDeviceChange={setHomeStageDevice}
          loading={busy}
          connecting={connecting}
          webHidSupported={webHidSupported}
          transportMode={transportMode}
          devMode={devMode}
          lastCrc={lastCrc}
          onAddDevice={(target) => void handleAddDevice(target)}
          onSelectApex={handleSelectApex}
          onSelectDock={handleSelectDock}
          onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
          onToggleDockSetting={(key) => void handleToggleDockSetting(key)}
          onRefresh={() => void loadAll(true)}
          onToggleDevMode={toggleDevMode}
          onSetEditionOverride={setEditionOverride}
          onOpenCommandPalette={() => setCmdOpen(true)}
        />
      ) : (
        /* LEVEL 2: Swiss-Industrial Device Studio Shell */
        <div className="studio-shell">
          <aside className={clsx('studio-rail', mobileRailOpen && 'open')} aria-label="Device navigation">
            <div className="rail-top-row">
              <button
                type="button"
                className="rail-back-btn"
                onClick={() => {
                  setDevice('home');
                  setMobileRailOpen(false);
                }}
              >
                <ArrowLeft size={15} className="icon-directional" aria-hidden="true" />
                <span>All devices</span>
              </button>

              <button
                type="button"
                className="btn btn-sm mobile-menu-btn"
                aria-expanded={mobileRailOpen}
                aria-label="Toggle studio menu"
                onClick={() => setMobileRailOpen((o) => !o)}
              >
                {mobileRailOpen ? (
                  <X size={15} aria-hidden="true" />
                ) : (
                  <List size={15} aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="rail-collapsible-body">
              {/* Device Thumbnail + Switcher */}
              <div className="rail-device-head">
                <img
                  src={device === 'dock' ? dockAssets.image : ctrlAssets.hero}
                  alt={device === 'dock' ? dockAssets.title : ctrlAssets.title}
                  className="rail-device-thumb"
                  draggable={false}
                />
                <div className="rail-device-title">
                  {device === 'dock' ? dockAssets.title : ctrlAssets.title}
                </div>
                {(device === 'dock' ? dockAssets.edition : ctrlAssets.edition) && (
                  <div className="rail-device-edition">
                    {device === 'dock' ? dockAssets.edition : ctrlAssets.edition}
                  </div>
                )}
                <div className="rail-device-sub">
                  {device === 'dock' ? (
                    <>
                      <DockBaseGlyph active={Boolean(dock?.connected)} size={16} />
                      <span className="mono">{dock?.connected ? `${dock.ledCount} LED` : 'Offline'}</span>
                    </>
                  ) : ctrl?.connected ? (
                    <>
                      <ConnectionGlyph mode={ctrl.connectionMode} connected size={16} />
                      <BatteryMeterGlyph percent={batteryPct} charging={ctrl.charging} size={17} />
                      <span className="mono">
                        <NumberFlow value={batteryPct} suffix="%" />
                      </span>
                    </>
                  ) : (
                    <>
                      <ConnectionGlyph mode="2.4g" connected={false} size={16} />
                      <span className="mono">Offline</span>
                    </>
                  )}
                </div>

                <div className="rail-device-switch" role="tablist" aria-label="Switch device">
                  {deviceTargets.map((targetDev, idx) => {
                    const active = device === targetDev;
                    const available = targetDev === 'apex6' ? controllerConnected : dockConnected;
                    return (
                      <button
                        key={targetDev}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        tabIndex={active ? 0 : -1}
                        disabled={!available && !active}
                        title={
                          !available && !active
                            ? targetDev === 'apex6'
                              ? 'Controller not connected'
                              : 'CD2 Charging Dock not connected'
                            : undefined
                        }
                        className={active ? 'active' : ''}
                        onClick={() => {
                          if (targetDev === 'apex6') handleSelectApex(apexSection);
                          else handleSelectDock();
                        }}
                        onKeyDown={(e) =>
                          handleTablistKeyDown(e, deviceTargets, idx, (nextDev) => {
                            if (nextDev === 'apex6') handleSelectApex(apexSection);
                            else handleSelectDock();
                          })
                        }
                      >
                        {active && (
                          <motion.span
                            layoutId="rail-device-pill"
                            className="rail-device-pill-bg"
                            transition={SPRING_PILL}
                            aria-hidden="true"
                          />
                        )}
                        <span className="rail-device-switch-label">
                          {targetDev === 'apex6' ? 'Controller' : 'CD2 Dock'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Onboard Profile Keycaps (Slots P1-P4) */}
              {device === 'apex6' && (
                <div className="rail-slot-block">
                  <div className="rail-slot-head">
                    <span>Onboard profiles</span>
                    <span className="mono num">Slot {activeSlot + 1}/4</span>
                  </div>
                  <div className="slot-pills" role="tablist" aria-label="Onboard controller slots">
                    {slotIndices.map((slot, idx) => {
                      const active = activeSlot === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          tabIndex={active ? 0 : -1}
                          className={clsx(
                            'slot-pill',
                            active && 'active',
                            active && dirty && 'dirty',
                          )}
                          onClick={() => void handleSwitchSlot(slot)}
                          onKeyDown={(e) =>
                            handleTablistKeyDown(e, slotIndices, idx, (nextSlot) => {
                              void handleSwitchSlot(nextSlot);
                            })
                          }
                          disabled={busy}
                          aria-label={`P${slot + 1}, onboard profile slot ${slot + 1}`}
                          title={`Switch to Onboard Slot ${slot + 1}`}
                        >
                          {active && (
                            <motion.span
                              layoutId="slot-pill-active"
                              className="slot-pill-bg"
                              transition={SPRING_PILL}
                              aria-hidden="true"
                            />
                          )}
                          <span className="slot-pill-label">P{slot + 1}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 6-Category Navigation */}
              <nav className="studio-nav" aria-label="Device configuration sections">
                {device === 'apex6' ? (
                  APEX_NAV.map((item) => {
                    const active = apexSection === item.id;
                    const NavIcon = item.icon;
                    const hasUpdateDot = item.id === 'settings' && firmwareUpdateCount > 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={clsx('studio-nav-btn', active && 'active')}
                        aria-current={active ? 'page' : undefined}
                        aria-label={
                          hasUpdateDot
                            ? `${item.label}, ${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`
                            : undefined
                        }
                        onClick={() => {
                          setApexSection(item.id);
                          setMobileRailOpen(false);
                        }}
                      >
                        <span className="studio-nav-icon" aria-hidden="true">
                          <NavIcon size={18} active={active} />
                        </span>
                        <span>{item.label}</span>
                        {hasUpdateDot && (
                          <span
                            className="nav-notify-dot"
                            title={`${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })
                ) : (
                  <button type="button" className="studio-nav-btn active" aria-current="page">
                    <span className="studio-nav-icon" aria-hidden="true">
                      <MatrixGridGlyph size={18} active />
                    </span>
                    <span>Matrix &amp; settings</span>
                  </button>
                )}
              </nav>

              <div className="rail-footer">
                <div className="rail-footer-brand">
                  <StationLogo size={18} className="brand-svg" />
                  <span className="mono">{editionTheme.label}</span>
                </div>
                <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--ink-faint)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {devMode
                    ? `CRC ${lastCrc}`
                    : transportMode === 'webhid'
                      ? 'WebHID'
                      : overview?.daemonVersion
                        ? `v${overview.daemonVersion}`
                        : ''}
                </span>
              </div>
            </div>
          </aside>

          <div className="studio-col">
            <header className="studio-topbar">
              <div className="studio-topbar-left">
                <h1 className="studio-page-title">{pageTitle}</h1>
                {currentTabs.length > 0 && (
                  <div className="studio-tabs" role="tablist" aria-label={`${pageTitle} subsections`}>
                    {currentTabs.map((t, idx) => {
                      const active = activeSubTab === t.id;
                      const showFwDot =
                        apexSection === 'settings' && t.id === 'firmware' && firmwareUpdateCount > 0;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-label={
                            showFwDot
                              ? `${t.label}, ${firmwareUpdateCount} update${firmwareUpdateCount > 1 ? 's' : ''} available`
                              : undefined
                          }
                          tabIndex={active ? 0 : -1}
                          className={clsx('studio-tab', active && 'active')}
                          onClick={() => setSubTabs((prev) => ({ ...prev, [apexSection]: t.id }))}
                          onKeyDown={(e) =>
                            handleTablistKeyDown(e, currentTabs, idx, (nextTab) =>
                              setSubTabs((prev) => ({ ...prev, [apexSection]: nextTab.id })),
                            )
                          }
                        >
                          {active && (
                            <motion.span
                              layoutId={`studio-subtab-${apexSection}`}
                              className="studio-tab-bg"
                              transition={SPRING_PILL}
                              aria-hidden="true"
                            />
                          )}
                          <span className="studio-tab-label">
                            <span>{t.label}</span>
                            {showFwDot && (
                              <span
                                className="tab-notify-dot"
                                title={`${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`}
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="topbar-actions">
                <button
                  type="button"
                  className="cmdk-trigger"
                  onClick={() => setCmdOpen(true)}
                  aria-label="Open command menu"
                  title="Command menu (Ctrl+K)"
                >
                  <MagnifyingGlass size={15} aria-hidden="true" />
                  <kbd className="cmdk-kbd">⌘K</kbd>
                </button>

                <button
                  type="button"
                  className={clsx('btn btn-icon-pill', devMode && 'btn-primary')}
                  aria-pressed={devMode}
                  aria-label="Toggle developer mode"
                  onClick={toggleDevMode}
                  title="Developer mode (protocol diagnostics & raw controls)"
                >
                  <Code size={16} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className="btn btn-icon-pill"
                  aria-label="Refresh hardware readback"
                  onClick={() => void loadAll(true)}
                  disabled={busy}
                  title="Refresh hardware readback"
                >
                  <ArrowsClockwise size={16} aria-hidden="true" />
                </button>

                {device === 'apex6' && (
                  <button
                    type="button"
                    className={clsx('btn btn-sm btn-icon-start', dirty ? 'btn-accent' : 'btn-primary')}
                    onClick={() => void handleSaveToFlash()}
                    disabled={busy || !ctrl?.connected}
                    title="Persist active slot RAM to controller onboard flash"
                  >
                    <FloppyDisk size={15} weight={dirty ? 'fill' : 'regular'} aria-hidden="true" />
                    <span>Save to flash</span>
                  </button>
                )}
              </div>
            </header>

            <main id="main-content" className="studio-body" tabIndex={-1} ref={studioBodyRef}>
              {device === 'dock' ? (
                <motion.div
                  key="dock-view"
                  className="studio-content"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={SPRING_SNAPPY}
                >
                  <DockView
                    overview={overview}
                    accentHex={editionTheme.accentHex}
                    onToast={pushToast}
                    onRefresh={() => loadAll(true)}
                  />
                </motion.div>
              ) : apexSection === 'buttons' ? (
                <motion.div
                  key="buttons-studio"
                  className="studio-full-bleed"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={SPRING_SNAPPY}
                >
                  <ButtonsStudio
                    controller={ctrl}
                    editionOverride={editionOverride}
                    mapping={mapping}
                    activeLayer={activeLayer}
                    onChangeLayer={setActiveLayer}
                    onChangeMapping={(next) => {
                      setMapping(next);
                      setDirty(true);
                    }}
                    onCommitMapping={handleCommitMapping}
                    onToast={pushToast}
                    devMode={devMode}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key={stageKey}
                  className="studio-content"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={SPRING_SNAPPY}
                >
                  {apexSection === 'controls' && activeSubTab === 'sticks' && (
                    <SticksView
                      mapping={mapping}
                      onChangeMapping={(next) => {
                        setMapping(next);
                        setDirty(true);
                      }}
                      onCommitMapping={handleCommitMapping}
                      proMode={devMode}
                    />
                  )}

                  {apexSection === 'controls' && activeSubTab === 'triggers' && (
                    <TriggersView
                      mapping={mapping}
                      onChangeMapping={(next) => {
                        setMapping(next);
                        setDirty(true);
                      }}
                      onCommitMapping={handleCommitMapping}
                      onToast={pushToast}
                      proMode={devMode}
                    />
                  )}

                  {apexSection === 'controls' && activeSubTab === 'gyro' && (
                    <GyroView
                      mapping={mapping}
                      onChangeMapping={(next) => {
                        setMapping(next);
                        setDirty(true);
                      }}
                      onCommitMapping={handleCommitMapping}
                      proMode={devMode}
                    />
                  )}

                  {apexSection === 'haptics' && activeSubTab === 'lighting' && (
                    <LightingView
                      lighting={lighting}
                      mapping={mapping}
                      onChangeLighting={(next) => {
                        setLighting(next);
                        setDirty(true);
                      }}
                      onCommitLighting={handleCommitLighting}
                      onChangeMapping={(next) => {
                        setMapping(next);
                        setDirty(true);
                      }}
                      onCommitMapping={handleCommitMapping}
                      onToast={pushToast}
                    />
                  )}

                  {apexSection === 'haptics' && activeSubTab === 'xhaptics' && (
                    <XHapticsView overview={overview} onToast={pushToast} />
                  )}

                  {apexSection === 'lcd' && (
                    <ScreenView
                      overview={overview}
                      onToast={pushToast}
                      onRefresh={() => loadAll(true)}
                    />
                  )}

                  {apexSection === 'profiles' && activeSubTab === 'slots' && (
                    <ProfilesView
                      overview={overview}
                      activeSlot={activeSlot}
                      onSwitchSlot={handleSwitchSlot}
                      onRefreshAll={() => loadAll(true)}
                      onToast={pushToast}
                    />
                  )}

                  {apexSection === 'profiles' && activeSubTab === 'macros' && (
                    <MacrosView
                      mapping={mapping}
                      activeLayer={activeLayer}
                      onChangeLayer={setActiveLayer}
                      onChangeMapping={(next) => {
                        setMapping(next);
                        setDirty(true);
                      }}
                      onCommitMapping={handleCommitMapping}
                      onToast={pushToast}
                    />
                  )}

                  {apexSection === 'settings' && activeSubTab === 'general' && (
                    <GeneralSettingsView
                      overview={overview}
                      globalCfg={globalCfg}
                      onChangeGlobal={(next) => {
                        setGlobalCfg(next);
                        setDirty(true);
                      }}
                      onCommitGlobal={handleCommitGlobal}
                      onRefresh={() => loadAll(true)}
                      onToast={pushToast}
                      devMode={devMode}
                    />
                  )}

                  {apexSection === 'settings' && activeSubTab === 'tester' && (
                    <LiveInputView
                      overview={overview}
                      onToast={pushToast}
                      proMode={devMode}
                    />
                  )}

                  {apexSection === 'settings' && activeSubTab === 'firmware' && (
                    <FirmwareView
                      overview={overview}
                      onToast={pushToast}
                      onRefresh={() => loadAll(true)}
                      onUpdatesCountChange={setFirmwareUpdateCount}
                    />
                  )}
                </motion.div>
              )}
            </main>
          </div>
        </div>
      )}

      {/* Floating Unsaved Changes Bar */}
      <AnimatePresence>
        {dirty && ctrl?.connected && device !== 'home' && (
          <motion.div
            className="floating-save-bar"
            role="status"
            aria-live="polite"
            initial={reduceMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: 12, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={reduceMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: 12, x: '-50%' }}
            transition={SPRING_SNAPPY}
          >
            <span className="floating-save-text">
              <FlashMemoryGlyph tone="warn" size={15} />
              Unsaved changes on Slot {activeSlot + 1}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void loadAll(false)}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn btn-accent btn-sm"
              disabled={busy}
              onClick={() => void handleSaveToFlash()}
            >
              <FloppyDisk size={14} aria-hidden="true" />
              <span>Save to flash</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      </div>

      {/* Command Palette (cmdk) */}
      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        activeDevice={device}
        activeSlot={activeSlot}
        devMode={devMode}
        controllerConnected={controllerConnected}
        dockConnected={dockConnected}
        webHidSupported={webHidSupported}
        onGoHome={() => setDevice('home')}
        onAddDevice={() => void handleAddDevice()}
        onSelectApex={handleSelectApex}
        onSelectDock={handleSelectDock}
        onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
        onToggleDevMode={toggleDevMode}
        onRefresh={() => void loadAll(true)}
        onSaveToFlash={() => void handleSaveToFlash()}
      />

      {connectHelpOpen && (
        <div
          className="connect-modal-backdrop"
          role="presentation"
          onClick={() => setConnectHelpOpen(false)}
        >
          <div
            className="connect-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="connect-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="connect-modal-head">
              <h2 id="connect-modal-title" className="connect-modal-title">
                Use a Chromium browser
              </h2>
              <button
                type="button"
                className="connect-modal-close"
                aria-label="Close"
                onClick={() => setConnectHelpOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <p className="connect-modal-body">
              Direct USB connection uses WebHID, which is supported in Chrome, Brave, and Edge. If
              you run the local companion service, retry below.
            </p>

            {connectHelpNote && (
              <p className="connect-modal-status" role="status">
                {connectHelpNote}
              </p>
            )}

            <div className="connect-modal-actions">
              <button
                type="button"
                className="btn btn-accent"
                onClick={handleCopySiteUrl}
              >
                {copiedUrl ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                <span>{copiedUrl ? 'Link copied' : 'Copy page link'}</span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={connecting}
                onClick={() => void handleAddDevice('any')}
              >
                <ArrowsClockwise size={15} aria-hidden="true" />
                <span>{connecting ? 'Checking…' : 'Retry'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <Toaster
        theme="light"
        position="bottom-center"
        visibleToasts={2}
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: 'var(--font-sans)',
            fontSize: '0.8125rem',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-default)',
          },
        }}
      />
    </>
  );
};
