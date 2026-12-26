import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowsClockwise,
  ArrowsDownUp,
  Code,
  MagnifyingGlass,
} from '@phosphor-icons/react';
import clsx from 'clsx';
import {
  ControllerFaceGlyph,
  ControlsDialGlyph,
  HapticsPulseGlyph,
  MatrixGridGlyph,
  SettingRowGlyph,
  SmartScreenGlyph,
  type SettingGlyphKind,
} from '../components/FeatureGlyphs';
import {
  BatteryMeterGlyph,
  ConnectionGlyph,
  DockBaseGlyph,
  PollingWaveGlyph,
} from '../components/HardwareGlyphs';
import { StationLogo } from '../components/StationLogo';
import {
  EDITION_THEMES,
  type EditionThemeId,
  type EditionThemeMeta,
} from '../data/editionThemes';
import { resolveControllerAssets, resolveDockAssets } from '../data/hardwareAssets';
import type { DockSettings, GlobalConfig, StationOverview } from '../types/api';
import { SPRING_STAGE } from '../utils/springs';

export type DeviceRoute = 'home' | 'apex6' | 'dock';
export type ApexSection = 'buttons' | 'controls' | 'haptics' | 'lcd' | 'profiles' | 'settings';

type StageDevice = 'apex6' | 'dock';

interface DevicesHomeProps {
  overview: StationOverview | null;
  globalCfg: GlobalConfig;
  editionTheme: EditionThemeMeta;
  detectedEdition: EditionThemeMeta;
  editionOverride: EditionThemeId | null;
  stageDevice: StageDevice;
  onStageDeviceChange: (next: StageDevice) => void;
  loading: boolean;
  devMode: boolean;
  lastCrc: string;
  onSelectApex: (section?: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
  onSwitchSlot: (slot: number) => void;
  onToggleDockSetting: (key: keyof Omit<DockSettings, 'brightness'>) => void;
  onRefresh: () => void;
  onToggleDevMode: () => void;
  onSetEditionOverride: (id: EditionThemeId | null) => void;
  onOpenCommandPalette: () => void;
}

function formatLinkMode(mode: 'usb' | 'dongle' | 'bluetooth'): string {
  if (mode === 'usb') return 'USB wired';
  if (mode === 'dongle') return '2.4 GHz';
  return 'Bluetooth';
}

const DOCK_QUICK_TOGGLES: Array<{
  key: keyof Omit<DockSettings, 'brightness'>;
  label: string;
  glyph: SettingGlyphKind;
}> = [
  { key: 'smartStartStop', label: 'Auto wake', glyph: 'dock_wake' },
  { key: 'lightingSync', label: 'Sync RGB', glyph: 'dock_sync' },
  { key: 'lightsOffWithSystem', label: 'Off with PC', glyph: 'dock_sleep' },
  { key: 'batteryAnimation', label: 'Charge art', glyph: 'dock_charge' },
];

export const DevicesHome: React.FC<DevicesHomeProps> = ({
  overview,
  globalCfg,
  editionTheme,
  detectedEdition,
  editionOverride,
  stageDevice,
  onStageDeviceChange,
  loading,
  devMode,
  lastCrc,
  onSelectApex,
  onSelectDock,
  onSwitchSlot,
  onToggleDockSetting,
  onRefresh,
  onToggleDevMode,
  onSetEditionOverride,
  onOpenCommandPalette,
}) => {
  const [scrollDir, setScrollDir] = useState<1 | -1>(1);
  const stageRef = useRef<HTMLElement | null>(null);
  const wheelStateRef = useRef<{
    acc: number;
    lastTime: number;
    lastDir: number;
    lockedUntil: number;
  }>({ acc: 0, lastTime: 0, lastDir: 0, lockedUntil: 0 });
  const reduceMotion = useReducedMotion();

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

  const switchStageDevice = useCallback(
    (next: StageDevice, dir?: 1 | -1) => {
      if (stageDevice === next) return;
      setScrollDir(dir ?? (next === 'dock' ? 1 : -1));
      onStageDeviceChange(next);
    },
    [stageDevice, onStageDeviceChange],
  );

  const toggleStageDevice = useCallback(
    (dir: 1 | -1) => {
      setScrollDir(dir);
      onStageDeviceChange(stageDevice === 'apex6' ? 'dock' : 'apex6');
    },
    [stageDevice, onStageDeviceChange],
  );

  const batteryPct = ctrl?.batteryPercent ?? 0;
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;
  const slotNames = ctrl?.slotStatus.slotNames ?? ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'];
  const activeSlotName = slotNames[activeSlot] ?? `Slot ${activeSlot + 1}`;
  const dockSettings: DockSettings = dock?.settings ?? {
    smartStartStop: true,
    lightingSync: true,
    lightsOffWithSystem: false,
    batteryAnimation: false,
    brightness: 80,
  };

  // Keyboard vertical snap between Controller Stage and CD2 Dock Stage
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        switchStageDevice('dock', 1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        switchStageDevice('apex6', -1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [switchStageDevice]);

  // Mouse wheel / trackpad vertical scroll switches showcased device smoothly
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      const rawDelta =
        e.deltaMode === 1
          ? e.deltaY * 32
          : e.deltaMode === 2
            ? e.deltaY * 400
            : e.deltaY;
      if (Math.abs(rawDelta) < 1) return;

      e.preventDefault();
      const now = performance.now();
      const dir: 1 | -1 = rawDelta > 0 ? 1 : -1;
      const state = wheelStateRef.current;

      // Reset accumulator on a fresh gesture pause or direction reversal
      if (now - state.lastTime > 150 || (state.lastDir !== 0 && state.lastDir !== dir)) {
        state.acc = 0;
        if (state.lastDir !== dir) {
          state.lockedUntil = 0;
        }
      }
      state.lastTime = now;
      state.lastDir = dir;

      // Absorb trackpad momentum tail after a recent switch
      if (now < state.lockedUntil) {
        state.lockedUntil = Math.max(state.lockedUntil, now + 180);
        return;
      }

      state.acc += rawDelta;
      if (Math.abs(state.acc) >= 36) {
        state.acc = 0;
        state.lockedUntil = now + 420;
        toggleStageDevice(dir);
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [toggleStageDevice]);

  const isApex = stageDevice === 'apex6';
  const watermarkText = isApex ? editionTheme.controllerWatermark : editionTheme.dockWatermark;

  const stageShortcuts: Array<{
    label: string;
    title: string;
    icon: React.ComponentType<{ size?: number; active?: boolean }>;
    onClick: () => void;
  }> = isApex
    ? [
        {
          label: 'Buttons',
          title: 'Remap buttons & shift layers',
          icon: ControllerFaceGlyph,
          onClick: () => onSelectApex('buttons'),
        },
        {
          label: 'Controls',
          title: 'Stick curves & VCM triggers',
          icon: ControlsDialGlyph,
          onClick: () => onSelectApex('controls', 'sticks'),
        },
        {
          label: 'Screen',
          title: '160×80 LCD display & themes',
          icon: SmartScreenGlyph,
          onClick: () => onSelectApex('lcd'),
        },
      ]
    : [
        {
          label: 'Matrix',
          title: 'Edit 162-LED dot matrix',
          icon: MatrixGridGlyph,
          onClick: onSelectDock,
        },
        {
          label: 'Haptics',
          title: 'PipeWire audio X-Haptics',
          icon: HapticsPulseGlyph,
          onClick: () => onSelectApex('haptics', 'xhaptics'),
        },
        {
          label: 'Apex 6',
          title: 'Open controller studio',
          icon: ControllerFaceGlyph,
          onClick: () => onSelectApex('buttons'),
        },
      ];

  return (
    <main id="main-content" className="stage-shell" ref={stageRef}>
      {/* Architectural corner registration brackets */}
      <span className="stage-corner stage-corner-tl" aria-hidden="true" />
      <span className="stage-corner stage-corner-tr" aria-hidden="true" />
      <span className="stage-corner stage-corner-bl" aria-hidden="true" />
      <span className="stage-corner stage-corner-br" aria-hidden="true" />

      {/* Floating transparent top bar */}
      <header className="stage-topbar">
        <div className="brand-lockup">
          <StationLogo size={26} className="brand-svg" />
          <span className="stage-brand-wordmark">Flydigi Open Station</span>
        </div>

        <div className="stage-top-telemetry">
          <span className="stage-live-readout tabular">
            {isApex ? (
              ctrl?.connected ? (
                <>
                  <span className="stage-telemetry-item" title={`Link: ${formatLinkMode(ctrl.connectionMode)}`}>
                    <ConnectionGlyph mode={ctrl.connectionMode} connected size={17} />
                    <span>{formatLinkMode(ctrl.connectionMode)}</span>
                  </span>
                  <span className="stage-telemetry-item" title={`Polling rate: ${globalCfg.usbPollingRateHz} Hz`}>
                    <PollingWaveGlyph active size={14} />
                    <span>{globalCfg.usbPollingRateHz} Hz</span>
                  </span>
                  <span className="stage-telemetry-item" title={`Battery: ${batteryPct}%${ctrl.charging ? ' (charging)' : ''}`}>
                    <BatteryMeterGlyph percent={batteryPct} charging={ctrl.charging} size={18} />
                    <NumberFlow value={batteryPct} suffix="%" />
                  </span>
                </>
              ) : (
                <span className="stage-telemetry-item offline">
                  <ConnectionGlyph mode="2.4g" connected={false} size={17} />
                  <span>Offline</span>
                </span>
              )
            ) : dock?.connected ? (
              <>
                <span className="stage-telemetry-item" title="CD2 Charging Dock connected via USB HID">
                  <DockBaseGlyph active size={17} />
                  <span>USB HID</span>
                </span>
                <span className="stage-telemetry-item">{dock.ledCount} LED</span>
                <span className="stage-telemetry-item">{dockSettings.brightness}%</span>
              </>
            ) : (
              <span className="stage-telemetry-item offline">
                <DockBaseGlyph active={false} size={17} />
                <span>Offline</span>
              </span>
            )}
          </span>

          {overview && (
            <span
              className={clsx(
                'stage-mode-badge',
                overview.dryRun ? 'dry' : 'live',
              )}
            >
              {overview.dryRun ? 'Dry-run' : 'Live'}
            </span>
          )}

          {devMode && (
            <select
              className="stage-edition-select mono"
              aria-label="Preview edition palette"
              value={editionOverride ?? 'auto'}
              onChange={(e) =>
                onSetEditionOverride(
                  e.target.value === 'auto' ? null : (e.target.value as EditionThemeId),
                )
              }
            >
              <option value="auto">Edition: Auto ({detectedEdition.label})</option>
              {Object.values(EDITION_THEMES).map((ed) => (
                <option key={ed.id} value={ed.id}>
                  {ed.label}
                </option>
              ))}
            </select>
          )}

          <div className="stage-top-controls">
            <button
              type="button"
              className="stage-util-btn stage-util-cmdk"
              onClick={onOpenCommandPalette}
              aria-label="Open command menu"
              title="Command menu (Ctrl+K)"
            >
              <MagnifyingGlass size={16} aria-hidden="true" />
              <kbd className="mono">⌘K</kbd>
            </button>

            <button
              type="button"
              className="stage-util-btn"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh hardware state"
              title="Refresh hardware state"
            >
              <ArrowsClockwise size={16} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={clsx('stage-util-btn', devMode && 'active')}
              aria-pressed={devMode}
              aria-label="Toggle developer mode"
              onClick={onToggleDevMode}
              title="Developer mode (protocol diagnostics & edition preview)"
            >
              <Code size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Left vertical side-ticks device pager */}
      <nav className="stage-side-ticks" aria-label="Switch showcased device">
        <button
          type="button"
          className={clsx('stage-tick-btn', isApex && 'active')}
          aria-pressed={isApex}
          aria-label="Show Flydigi Apex 6 Pro"
          title="Apex 6 Pro (Scroll or ↑)"
          onClick={() => switchStageDevice('apex6', -1)}
        />
        <button
          type="button"
          className={clsx('stage-tick-btn', !isApex && 'active')}
          aria-pressed={!isApex}
          aria-label="Show Flydigi CD2 Charging Dock"
          title="CD2 Charging Dock (Scroll or ↓)"
          onClick={() => switchStageDevice('dock', 1)}
        />
      </nav>

      {/* Center monumental floating hardware render with concentric watermark & orbital reticle */}
      <div className="stage-centerpiece">
        <div className="stage-watermark" aria-hidden="true">
          {watermarkText}
        </div>
        <div className="stage-orbit" aria-hidden="true" />
        <AnimatePresence mode="wait">
          {isApex ? (
            <motion.div
              key={`stage-apex6-${ctrlAssets.id}`}
              className={clsx('stage-render-wrap', !ctrl?.connected && 'offline')}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: scrollDir * 24, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: scrollDir * -18, scale: 0.98 }}
              transition={SPRING_STAGE}
            >
              <img
                src={ctrlAssets.hero}
                alt={`${ctrlAssets.title}${ctrlAssets.edition ? ` ${ctrlAssets.edition}` : ''}`}
                className="stage-hero-img"
                draggable={false}
              />
            </motion.div>
          ) : (
            <motion.div
              key={`stage-dock-${dockAssets.deviceType}`}
              className={clsx('stage-render-wrap', !dock?.connected && 'offline')}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: scrollDir * 24, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: scrollDir * -18, scale: 0.98 }}
              transition={SPRING_STAGE}
            >
              <img
                src={dockAssets.image}
                alt={`${dockAssets.title}${dockAssets.edition ? ` ${dockAssets.edition}` : ''}`}
                className="stage-hero-img stage-hero-img-dock"
                draggable={false}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom-left monumental identity + inline live bench controls (zero eyebrow above h1) */}
      <section className="stage-anchor" aria-live="polite">
        <h1 className="stage-display-title">
          {isApex ? ctrlAssets.title.replace(/^Flydigi\s+/i, '') : 'CD2 Charging Dock'}
        </h1>

        <p className="stage-edition-subtitle tabular">
          {isApex ? (
            <>
              <span className="stage-meta-primary">{ctrlAssets.edition ?? 'Native Linux Controller'}</span>
              {ctrl?.connected ? (
                <>
                  <span>v{ctrl.mainVersion}</span>
                  <span>{activeSlotName}</span>
                  <span className="stage-meta-code mono">{lastCrc}</span>
                </>
              ) : (
                <span>Cached profile</span>
              )}
            </>
          ) : (
            <>
              <span className="stage-meta-primary">{dockAssets.edition ?? '162-LED Charging Dock'}</span>
              {dock?.connected ? (
                <>
                  <span>Preset {dock.activePreset || 'Default'}</span>
                  <span>{dockSettings.brightness}% brightness</span>
                </>
              ) : (
                <span className="stage-meta-code mono">37d7:6001</span>
              )}
            </>
          )}
        </p>

        {isApex ? (
          <div className="stage-bench-row">
            <div className="stage-slot-strip" role="group" aria-label="Onboard profile slots">
              {[0, 1, 2, 3].map((slot) => {
                const active = activeSlot === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    className={clsx('stage-slot-btn mono', active && 'active')}
                    aria-pressed={active}
                    disabled={loading || !ctrl?.connected}
                    onClick={() => onSwitchSlot(slot)}
                    title={`Switch to ${slotNames[slot] ?? `Slot ${slot + 1}`}`}
                  >
                    P{slot + 1}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="stage-primary-cta"
              onClick={() => onSelectApex('buttons')}
            >
              <span>Open Studio</span>
              <ArrowRight size={16} className="icon-directional" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="stage-dock-bench">
            <div className="stage-dock-toggles" role="group" aria-label="Quick CD2 dock behaviors">
              {DOCK_QUICK_TOGGLES.map((item) => {
                const checked = dockSettings[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    disabled={loading || !dock?.connected}
                    className={clsx('stage-dock-toggle', checked && 'on')}
                    onClick={() => onToggleDockSetting(item.key)}
                  >
                    <span className="stage-dock-toggle-label">
                      <SettingRowGlyph kind={item.glyph} size={16} />
                      <span>{item.label}</span>
                    </span>
                    <span className="stage-dock-toggle-state">{checked ? 'On' : 'Off'}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="stage-primary-cta"
              onClick={onSelectDock}
            >
              <span>Customize Matrix</span>
              <ArrowRight size={16} className="icon-directional" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {/* Compact 3-slot icon-first studio dock */}
      <nav className="stage-icon-dock" aria-label="Studio shortcuts">
        {stageShortcuts.map((item) => {
          const ShortcutIcon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              className="stage-dock-btn"
              title={item.title}
              onClick={item.onClick}
            >
              <ShortcutIcon size={20} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom-right companion hardware snap switcher */}
      <button
        type="button"
        className="stage-next-device"
        title="Switch device (or scroll ↑↓)"
        onClick={() => switchStageDevice(isApex ? 'dock' : 'apex6', isApex ? 1 : -1)}
      >
        <img
          src={isApex ? dockAssets.image : ctrlAssets.hero}
          alt=""
          className="stage-next-thumb"
          draggable={false}
        />
        <div className="stage-next-copy">
          <strong>{isApex ? 'CD2 Charging Dock' : ctrlAssets.title.replace(/^Flydigi\s+/i, '')}</strong>
          <span className="tabular">
            {isApex
              ? dock?.connected
                ? `${dock.ledCount} LED, ${dockSettings.smartStartStop ? 'Auto wake' : 'Standby'}`
                : 'Offline'
              : ctrl?.connected
                ? `${batteryPct}%, Slot P${activeSlot + 1}, ${globalCfg.usbPollingRateHz} Hz`
                : 'Offline'}
          </span>
        </div>
        <span className="stage-next-switch" aria-hidden="true">
          <ArrowsDownUp size={15} />
        </span>
      </button>
    </main>
  );
};
