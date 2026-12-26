import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  BatteryCharging,
  Code,
  FolderKanban,
  Gamepad2,
  Grid3x3,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Save,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { Toaster, toast } from 'sonner';
import { api } from './api/client';
import { CommandPalette } from './components/CommandPalette';
import { StationLogo } from './components/StationLogo';
import {
  DEFAULT_GLOBAL,
  DEFAULT_LIGHTING,
  DEFAULT_MAPPING,
} from './data/hardware';
import { resolveControllerAssets, resolveDockAssets } from './data/hardwareAssets';
import type {
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  StationOverview,
} from './types/api';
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

type ThemeMode = 'dark' | 'light';

const APEX_NAV: Array<{ id: ApexSection; label: string; icon: React.ReactNode }> = [
  { id: 'buttons', label: 'Buttons', icon: <Gamepad2 size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
  { id: 'controls', label: 'Controls', icon: <Sliders size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
  { id: 'haptics', label: 'Haptics & RGB', icon: <Sparkles size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
  { id: 'lcd', label: 'LCD Screen', icon: <Monitor size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
  { id: 'profiles', label: 'Profiles', icon: <FolderKanban size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={17} strokeWidth={1.5} absoluteStrokeWidth /> },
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

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem('flydigi-station-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export const App: React.FC = () => {
  const [device, setDevice] = useState<DeviceRoute>('home');
  const [apexSection, setApexSection] = useState<ApexSection>('buttons');
  const [subTabs, setSubTabs] = useState<Record<string, string>>({
    controls: 'sticks',
    haptics: 'lighting',
    profiles: 'slots',
    settings: 'general',
  });
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [devMode, setDevMode] = useState<boolean>(false);
  const [activeLayer, setActiveLayer] = useState<number>(0);
  const [mobileRailOpen, setMobileRailOpen] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);

  const [overview, setOverview] = useState<StationOverview | null>(null);
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [mapping, setMapping] = useState<MappingConfig>(DEFAULT_MAPPING);
  const [lighting, setLighting] = useState<LightingConfig>(DEFAULT_LIGHTING);

  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(true);
  const [lastCrc, setLastCrc] = useState<string>('----');

  const studioBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#141518' : '#f3f4f6');
    }
    try {
      window.localStorage.setItem('flydigi-station-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const activeSubTab = subTabs[apexSection] ?? '';

  useEffect(() => {
    if (studioBodyRef.current) {
      studioBodyRef.current.scrollTop = 0;
    }
  }, [device, apexSection, activeSubTab]);

  const pushToast = useCallback((message: string, tone: 'info' | 'ok' | 'warn' | 'err' = 'info') => {
    if (tone === 'ok') toast.success(message);
    else if (tone === 'warn') toast.warning(message);
    else if (tone === 'err') toast.error(message);
    else toast.info(message);
  }, []);

  const loadAll = useCallback(
    async (refreshHardware = false) => {
      setBusy(true);
      try {
        const ov = refreshHardware ? await api.refresh() : await api.overview();
        setOverview(ov);
        if (ov.controller?.crc16?.mapping) {
          setLastCrc(ov.controller.crc16.mapping);
        }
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
        setDirty(false);
        if (refreshHardware) {
          pushToast('Hardware state refreshed and verified', 'ok');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushToast(`Daemon unreachable: ${msg}`, 'warn');
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleSelectApex = useCallback((section: ApexSection = 'buttons', subTab?: string) => {
    setDevice('apex6');
    setApexSection(section);
    if (subTab) {
      setSubTabs((prev) => ({ ...prev, [section]: subTab }));
    }
    setMobileRailOpen(false);
  }, []);

  const handleSelectDock = useCallback(() => {
    setDevice('dock');
    setMobileRailOpen(false);
  }, []);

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

  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const ctrlAssets = useMemo(() => resolveControllerAssets(ctrl), [ctrl]);
  const dockAssets = useMemo(() => resolveDockAssets(dock), [dock]);

  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;
  const batteryPct = ctrl?.batteryPercent ?? 0;
  const currentTabs = device === 'apex6' ? SUB_TABS[apexSection] ?? [] : [];
  const pageTitle =
    device === 'dock'
      ? dockAssets.title
      : APEX_NAV.find((n) => n.id === apexSection)?.label ?? 'Buttons';

  const stageKey = `${device}-${apexSection}-${activeSubTab}`;

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {device === 'home' ? (
        /* LEVEL 1: Hardware Devices Home Gallery */
        <div className="home-shell">
          <header className="home-topbar">
            <div className="brand-lockup">
              <StationLogo size={28} className="brand-svg" />
              <span>Flydigi Open Stations</span>
            </div>

            <div className="topbar-actions">
              <button
                type="button"
                className="cmdk-trigger"
                onClick={() => setCmdOpen(true)}
                aria-label="Open quick command menu"
                title="Quick command menu (Ctrl+K)"
              >
                <Search size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                <kbd className="cmdk-kbd">⌘K</kbd>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void loadAll(true)}
                disabled={busy}
              >
                <RefreshCw size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                className={clsx('btn btn-sm', devMode && 'btn-primary')}
                aria-pressed={devMode}
                onClick={() => setDevMode((v) => !v)}
                title="Toggle developer diagnostics & protocol readouts"
              >
                <Code size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                <span>{devMode ? 'Pro on' : 'Pro'}</span>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              >
                {theme === 'dark' ? (
                  <Sun size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                ) : (
                  <Moon size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </header>

          <DevicesHome
            overview={overview}
            globalCfg={globalCfg}
            loading={busy}
            onSelectApex={handleSelectApex}
            onSelectDock={handleSelectDock}
          />
        </div>
      ) : (
        /* LEVEL 2: Hardware Device Studio Shell */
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
                <ArrowLeft size={15} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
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
                  <X size={15} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
                ) : (
                  <Menu size={15} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="rail-collapsible-body">
              {/* Device Thumbnail + Quick Switcher */}
              <div className="rail-device-head">
                <img
                  src={device === 'dock' ? dockAssets.image : ctrlAssets.front}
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
                  <span
                    className={clsx(
                      'status-dot',
                      (device === 'dock' ? dock?.connected : ctrl?.connected) ? 'ok' : 'off',
                    )}
                  />
                  {device === 'dock' ? (
                    <span className="mono">{dock?.connected ? `${dock.ledCount} LED` : 'Offline'}</span>
                  ) : (
                    <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {ctrl?.connected ? <NumberFlow value={batteryPct} suffix="%" /> : 'Offline'}
                      {ctrl?.charging && (
                        <BatteryCharging size={12} strokeWidth={1.75} absoluteStrokeWidth style={{ color: 'var(--ok)' }} />
                      )}
                    </span>
                  )}
                </div>

                <div className="rail-device-switch" role="tablist" aria-label="Switch device">
                  {(['apex6', 'dock'] as const).map((targetDev) => {
                    const active = device === targetDev;
                    return (
                      <button
                        key={targetDev}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={active ? 'active' : ''}
                        onClick={() => setDevice(targetDev)}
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
                    {[0, 1, 2, 3].map((slot) => {
                      const active = activeSlot === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={clsx(
                            'slot-pill',
                            active && 'active',
                            active && dirty && 'dirty',
                          )}
                          onClick={() => void handleSwitchSlot(slot)}
                          disabled={busy}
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

              {/* Calm 6-Category Navigation */}
              <nav className="studio-nav" aria-label="Device configuration sections">
                {device === 'apex6' ? (
                  APEX_NAV.map((item) => {
                    const active = apexSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={clsx('studio-nav-btn', active && 'active')}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          setApexSection(item.id);
                          setMobileRailOpen(false);
                        }}
                      >
                        {active && (
                          <motion.span
                            layoutId="studio-nav-indicator"
                            className="studio-nav-indicator"
                            transition={SPRING_PILL}
                            aria-hidden="true"
                          />
                        )}
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    );
                  })
                ) : (
                  <button type="button" className="studio-nav-btn active" aria-current="page">
                    <span className="studio-nav-indicator" aria-hidden="true" />
                    <Grid3x3 size={17} strokeWidth={1.5} absoluteStrokeWidth />
                    <span>Matrix &amp; settings</span>
                  </button>
                )}
              </nav>

              <div className="rail-footer">
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                  {devMode ? `CRC ${lastCrc}` : `v${overview?.engineVersion ?? '5.0.2.12'}`}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                >
                  {theme === 'dark' ? (
                    <Sun size={13} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  ) : (
                    <Moon size={13} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  )}
                  <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
                </button>
              </div>
            </div>
          </aside>

          <div className="studio-col">
            <header className="studio-topbar">
              <div className="studio-topbar-left">
                <h1 className="studio-page-title">{pageTitle}</h1>
                {currentTabs.length > 0 && (
                  <div className="studio-tabs" role="tablist" aria-label={`${pageTitle} subsections`}>
                    {currentTabs.map((t) => {
                      const active = activeSubTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={clsx('studio-tab', active && 'active')}
                          onClick={() => setSubTabs((prev) => ({ ...prev, [apexSection]: t.id }))}
                        >
                          {active && (
                            <motion.span
                              layoutId={`studio-subtab-${apexSection}`}
                              className="studio-tab-bg"
                              transition={SPRING_PILL}
                              aria-hidden="true"
                            />
                          )}
                          <span className="studio-tab-label">{t.label}</span>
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
                  aria-label="Open quick command menu"
                  title="Quick command menu (Ctrl+K)"
                >
                  <Search size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  <kbd className="cmdk-kbd">⌘K</kbd>
                </button>

                <button
                  type="button"
                  className={clsx('btn btn-sm', devMode && 'btn-primary')}
                  aria-pressed={devMode}
                  onClick={() => setDevMode((v) => !v)}
                  title="Toggle developer diagnostics"
                >
                  <Code size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  <span>Pro</span>
                </button>

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void loadAll(true)}
                  disabled={busy}
                  title="Refresh hardware readback"
                >
                  <RefreshCw size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  <span>Refresh</span>
                </button>

                {device === 'apex6' && (
                  <button
                    type="button"
                    className={clsx('btn btn-sm', dirty ? 'btn-accent' : 'btn-primary')}
                    onClick={() => void handleSaveToFlash()}
                    disabled={busy || !ctrl?.connected}
                    title="Persist active slot RAM to controller onboard flash"
                  >
                    <Save size={14} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
                    <span>Save to flash</span>
                  </button>
                )}
              </div>
            </header>

            <main id="main-content" className="studio-body" ref={studioBodyRef}>
              {device === 'dock' ? (
                <motion.div
                  key="dock-view"
                  className="studio-content"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_STAGE}
                >
                  <DockView
                    overview={overview}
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
                  transition={SPRING_STAGE}
                >
                  <ButtonsStudio
                    controller={ctrl}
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
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_STAGE}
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
                    />
                  )}
                </motion.div>
              )}
            </main>
          </div>
        </div>
      )}

      {/* Floating Unsaved Changes Action Pill */}
      <AnimatePresence>
        {dirty && ctrl?.connected && device !== 'home' && (
          <motion.div
            className="floating-save-bar"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 18, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 14, x: '-50%' }}
            transition={SPRING_SNAPPY}
          >
            <span className="floating-save-text">
              <span className="status-dot warn" />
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
              <Save size={14} strokeWidth={1.75} absoluteStrokeWidth aria-hidden="true" />
              <span>Save to flash</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Command Palette (cmdk) */}
      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        activeDevice={device}
        activeSlot={activeSlot}
        theme={theme}
        devMode={devMode}
        connected={Boolean(ctrl?.connected)}
        onGoHome={() => setDevice('home')}
        onSelectApex={handleSelectApex}
        onSelectDock={handleSelectDock}
        onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onToggleDevMode={() => setDevMode((prev) => !prev)}
        onRefresh={() => void loadAll(true)}
        onSaveToFlash={() => void handleSaveToFlash()}
      />

      {/* Sonner Notifications */}
      <Toaster
        theme={theme}
        position="bottom-right"
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: 'var(--font-sans)',
            fontSize: '13px',
            borderRadius: 'var(--radius-md)',
          },
        }}
      />
    </>
  );
};
