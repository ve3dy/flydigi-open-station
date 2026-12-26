import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  BatteryCharging,
  Cpu,
  FolderKanban,
  Gamepad2,
  Gauge,
  LayoutGrid,
  Menu,
  Monitor,
  Move3d,
  RefreshCw,
  Save,
  Sliders,
  Sun,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api/client';
import {
  DEFAULT_GLOBAL,
  DEFAULT_LIGHTING,
  DEFAULT_MAPPING,
  LAYER_META,
  NAV_ITEMS,
} from './data/hardware';
import type {
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  NavSection,
  StationOverview,
} from './types/api';
import { ButtonsView } from './views/ButtonsView';
import { DockView } from './views/DockView';
import { FirmwareView } from './views/FirmwareView';
import { GyroView } from './views/GyroView';
import { LightingView } from './views/LightingView';
import { LiveInputView } from './views/LiveInputView';
import { MacrosView } from './views/MacrosView';
import { OverviewView } from './views/OverviewView';
import { ProfilesView } from './views/ProfilesView';
import { ScreenView } from './views/ScreenView';
import { SticksView } from './views/SticksView';
import { TriggersView } from './views/TriggersView';
import { XHapticsView } from './views/XHapticsView';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'ok' | 'warn' | 'err';
}

const NAV_ICONS: Record<NavSection, React.ReactNode> = {
  overview: <LayoutGrid size={14} />,
  profiles: <FolderKanban size={14} />,
  buttons: <Gamepad2 size={14} />,
  macros: <Terminal size={14} />,
  sticks: <Sliders size={14} />,
  triggers: <Zap size={14} />,
  gyro: <Move3d size={14} />,
  lighting: <Sun size={14} />,
  screen: <Monitor size={14} />,
  dock: <BatteryCharging size={14} />,
  xhaptics: <AudioWaveform size={14} />,
  live: <Activity size={14} />,
  firmware: <Cpu size={14} />,
};

const GROUPS: Array<'CONTROLLER' | 'DISPLAY & DOCK' | 'AUDIO & SYSTEM'> = [
  'CONTROLLER',
  'DISPLAY & DOCK',
  'AUDIO & SYSTEM',
];

export const App: React.FC = () => {
  const [section, setSection] = useState<NavSection>('overview');
  const [proMode, setProMode] = useState<boolean>(false);
  const [activeLayer, setActiveLayer] = useState<number>(0);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  const [overview, setOverview] = useState<StationOverview | null>(null);
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [mapping, setMapping] = useState<MappingConfig>(DEFAULT_MAPPING);
  const [lighting, setLighting] = useState<LightingConfig>(DEFAULT_LIGHTING);

  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(true);
  const [lastCrc, setLastCrc] = useState<string>('----');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((message: string, tone: 'info' | 'ok' | 'warn' | 'err' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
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
        if (gRes.status === 'fulfilled') {
          setGlobalCfg(gRes.value.config);
        }
        if (mRes.status === 'fulfilled') {
          setMapping(mRes.value.mapping);
          setLastCrc(mRes.value.crc16);
        }
        if (lRes.status === 'fulfilled') {
          setLighting(lRes.value.lighting);
        }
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
          `XMUL written (${res.byteLen} B) · CRC16 ${res.crc16}${res.verified ? ' · VERIFIED' : ''}`,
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
        pushToast(`RGB LGHT written · CRC16 ${res.crc16}`, 'ok');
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
      pushToast(`Committed to Onboard Flash (0xA7) · CRC16 ${mapCrc}`, 'ok');
      const ov = await api.overview();
      setOverview(ov);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  }, [dirty, lastCrc, lighting, mapping, pushToast]);

  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];
  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;

  return (
    <div className="app-shell">
      {/* Deep Prussian Slate Hardware Rail */}
      <aside className={`rail ${mobileNavOpen ? 'rail-open' : ''}`} aria-label="Hardware and workspace navigation">
        <div className="rail-brand">
          <div>
            <div className="rail-brand-title">FLYDIGI STATION</div>
            <div className="rail-brand-sub">LINUX NATIVE · GPA6</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="rail-badge">{overview?.dryRun === false ? 'LIVE' : 'SAFE'}</span>
            <button
              type="button"
              className="rail-mobile-toggle"
              aria-expanded={mobileNavOpen}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileNavOpen((o) => !o)}
            >
              {mobileNavOpen ? <X size={15} /> : <Menu size={15} />}
            </button>
          </div>
        </div>

        <div className="rail-collapsible">
        {/* Connected Hardware Device Cards */}
        <div className="rail-devices">
          <button
            type="button"
            className={`device-card ${ctrl?.connected ? 'online' : 'offline'}`}
            onClick={() => {
              setSection('overview');
              setMobileNavOpen(false);
            }}
          >
            <div className="device-card-row">
              <span className="device-card-name">
                {ctrl ? ctrl.modelName : 'No Controller Attached'}
              </span>
              <span className={`status-dot ${ctrl?.connected ? 'ok' : 'off'}`} />
            </div>
            <div className="device-card-meta">
              <span>
                {ctrl
                  ? `${ctrl.connectionMode.toUpperCase()} · FW ${ctrl.mainVersion}`
                  : '37d7:2502 · Offline'}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                {ctrl ? `${ctrl.batteryPercent}%` : '--'}
                {ctrl?.charging && <Zap size={10} style={{ color: '#34d399' }} aria-label="Charging" />}
              </span>
            </div>
          </button>

          <button
            type="button"
            className={`device-card ${dock?.connected ? 'online' : 'offline'}`}
            onClick={() => {
              setSection('dock');
              setMobileNavOpen(false);
            }}
          >
            <div className="device-card-row">
              <span className="device-card-name">Flydigi CD2 Dock</span>
              <span className={`status-dot ${dock?.connected ? 'ok' : 'off'}`} />
            </div>
            <div className="device-card-meta">
              <span>{dock?.connected ? `37d7:6001 · 162 LED` : '37d7:6001 · Offline'}</span>
              <span>{dock?.connected ? dock.activePreset : '--'}</span>
            </div>
          </button>
        </div>

        {/* Onboard Slots 1-4 Quick Switcher */}
        <div className="rail-slots">
          <div className="rail-section-label">
            <span>ONBOARD SLOTS</span>
            <span>0xA2 / 0xA7</span>
          </div>
          <div className="slot-grid" role="tablist" aria-label="Onboard controller slots">
            {[0, 1, 2, 3].map((slot) => (
              <button
                key={slot}
                type="button"
                role="tab"
                aria-selected={activeSlot === slot}
                className={`slot-btn ${activeSlot === slot ? 'active' : ''} ${
                  activeSlot === slot && dirty ? 'dirty' : ''
                }`}
                onClick={() => void handleSwitchSlot(slot)}
                disabled={busy}
                title={`Switch to Onboard Slot ${slot + 1}`}
              >
                S{slot + 1}
              </button>
            ))}
          </div>
        </div>

        {/* 13-Section Workspace Navigation */}
        <nav className="rail-nav" aria-label="Configuration workspaces">
          {GROUPS.map((group) => (
            <div key={group}>
              <div className="nav-group-label">{group}</div>
              <div className="nav-list">
                {NAV_ITEMS.filter((item) => item.group === group).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${section === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setSection(item.id);
                      setMobileNavOpen(false);
                    }}
                    aria-current={section === item.id ? 'page' : undefined}
                  >
                    {NAV_ICONS[item.id]}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="rail-footer">
          <span>127.0.0.1:18757</span>
          <span>v{overview?.engineVersion ?? '5.0.2.12'}</span>
        </div>
        </div>
      </aside>

      {/* Main Drafting Workspace Column */}
      <div className="main-col">
        {/* 54px Top Telemetry Ribbon */}
        <header className="ribbon">
          <div className="ribbon-left">
            <span className="ribbon-coord">
              {activeNav.subsystem} · S{activeSlot + 1}
            </span>
            <h1 className="ribbon-title">{activeNav.label}</h1>
          </div>

          <div className="ribbon-controls">
            {/* Basic / Pro Mode Switch */}
            <div className="seg" role="group" aria-label="Interface detail mode">
              <button
                type="button"
                className={`seg-btn ${!proMode ? 'active' : ''}`}
                onClick={() => setProMode(false)}
              >
                Basic
              </button>
              <button
                type="button"
                className={`seg-btn ${proMode ? 'active' : ''}`}
                onClick={() => setProMode(true)}
              >
                Pro
              </button>
            </div>

            {/* Color-Coded Shift Layer Switcher (scoped to layer-driven views) */}
            {(section === 'buttons' || section === 'macros') && (
              <div className="seg" role="group" aria-label="Active mapping layer">
                {LAYER_META.map((layer) => (
                  <button
                    key={layer.index}
                    type="button"
                    className={`seg-btn layer-${layer.index} ${activeLayer === layer.index ? 'active' : ''}`}
                    onClick={() => setActiveLayer(layer.index)}
                    title={layer.label}
                  >
                    {layer.short}
                  </button>
                ))}
              </div>
            )}

            {/* Live CRC / Sync Register Pill */}
            <span
              className={`sync-pill ${
                busy && !overview ? 'synced' : !ctrl?.connected ? 'offline' : dirty ? 'armed' : 'synced'
              }`}
              title="Hardware readback CRC16 register"
            >
              <Gauge size={12} />
              {busy && !overview
                ? 'SYNCING HID'
                : !ctrl?.connected
                  ? 'OFFLINE PREVIEW'
                  : dirty
                    ? 'ARMED · UNSAVED'
                    : `CRC ${lastCrc} · SYNCED`}
            </span>

            <button
              type="button"
              className="btn"
              onClick={() => void loadAll(true)}
              disabled={busy}
              title="Re-scan USB HID and read active controller RAM"
            >
              <RefreshCw size={13} />
              Refresh
            </button>

            <button
              type="button"
              className={`btn ${dirty ? 'btn-armed' : 'btn-primary'}`}
              onClick={() => void handleSaveToFlash()}
              disabled={busy || !ctrl?.connected}
              title="Persist active slot RAM to controller onboard flash (GPA6 0xA7)"
            >
              <Save size={13} />
              Save to Flash
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="workspace">
          <div className="workspace-inner">
            {section === 'overview' && (
              <OverviewView
                overview={overview}
                loading={busy}
                globalCfg={globalCfg}
                mapping={mapping}
                lighting={lighting}
                onChangeGlobal={(next) => {
                  setGlobalCfg(next);
                  setDirty(true);
                }}
                onCommitGlobal={handleCommitGlobal}
                onNavigate={setSection}
                onSwitchSlot={handleSwitchSlot}
                onRefresh={() => loadAll(true)}
                onToast={pushToast}
                proMode={proMode}
              />
            )}

            {section === 'profiles' && (
              <ProfilesView
                overview={overview}
                activeSlot={activeSlot}
                onSwitchSlot={handleSwitchSlot}
                onRefreshAll={() => loadAll(true)}
                onToast={pushToast}
              />
            )}

            {section === 'buttons' && (
              <ButtonsView
                mapping={mapping}
                activeLayer={activeLayer}
                onChangeMapping={(next) => {
                  setMapping(next);
                  setDirty(true);
                }}
                onCommitMapping={handleCommitMapping}
                onToast={pushToast}
                proMode={proMode}
              />
            )}

            {section === 'macros' && (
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

            {section === 'sticks' && (
              <SticksView
                mapping={mapping}
                onChangeMapping={(next) => {
                  setMapping(next);
                  setDirty(true);
                }}
                onCommitMapping={handleCommitMapping}
                proMode={proMode}
              />
            )}

            {section === 'triggers' && (
              <TriggersView
                mapping={mapping}
                onChangeMapping={(next) => {
                  setMapping(next);
                  setDirty(true);
                }}
                onCommitMapping={handleCommitMapping}
                onToast={pushToast}
                proMode={proMode}
              />
            )}

            {section === 'gyro' && (
              <GyroView
                mapping={mapping}
                onChangeMapping={(next) => {
                  setMapping(next);
                  setDirty(true);
                }}
                onCommitMapping={handleCommitMapping}
                proMode={proMode}
              />
            )}

            {section === 'lighting' && (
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

            {section === 'screen' && (
              <ScreenView
                overview={overview}
                onToast={pushToast}
                onRefresh={() => loadAll(true)}
              />
            )}

            {section === 'dock' && (
              <DockView
                overview={overview}
                onToast={pushToast}
                onRefresh={() => loadAll(true)}
              />
            )}

            {section === 'xhaptics' && (
              <XHapticsView overview={overview} onToast={pushToast} />
            )}

            {section === 'live' && (
              <LiveInputView
                overview={overview}
                onToast={pushToast}
                proMode={proMode}
              />
            )}

            {section === 'firmware' && (
              <FirmwareView
                overview={overview}
                onToast={pushToast}
                onRefresh={() => loadAll(true)}
              />
            )}
          </div>
        </main>
      </div>

      {/* Live Toast Notifications */}
      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.tone}`}>
              <span className="toast-dot" aria-hidden="true" />
              <span>{t.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
