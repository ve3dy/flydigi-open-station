import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowsClockwise,
  ArrowsDownUp,
  Code,
  MagnifyingGlass,
  Plus,
} from '@phosphor-icons/react';
import clsx from 'clsx';
import type { ApexSection } from '../studio/navigation';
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
  PREVIEW_CONTROLLER_MODELS,
  formatProtocolBadge,
} from '../data/capabilities';
import {
  EDITION_THEMES,
  type EditionThemeId,
  type EditionThemeMeta,
} from '../data/editionThemes';
import { resolveControllerAssets, resolveDockAssets } from '../data/hardwareAssets';
import type {
  ControllerCapabilities,
  DockSettings,
  GlobalConfig,
  StationOverview,
} from '../types/api';
import {
  SPRING_PILL,
  STAGE_CONTENT_ENTER,
  STAGE_CONTENT_EXIT,
  STAGE_HERO_ENTER,
  STAGE_HERO_EXIT,
} from '../utils/springs';

type StageDevice = 'apex6' | 'dock';

interface DevicesHomeProps {
  overview: StationOverview | null;
  globalCfg: GlobalConfig;
  editionTheme: EditionThemeMeta;
  detectedEdition: EditionThemeMeta;
  editionOverride: EditionThemeId | null;
  modelOverrideId: number | null;
  capabilities: ControllerCapabilities;
  stageDevice: StageDevice;
  onStageDeviceChange: (next: StageDevice) => void;
  loading: boolean;
  connecting: boolean;
  devMode: boolean;
  onConnect: (target?: 'apex6' | 'dock') => void;
  onSelectApex: (section?: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
  onSwitchSlot: (slot: number) => void;
  onToggleDockSetting: (key: keyof Omit<DockSettings, 'brightness'>) => void;
  onRefresh: () => void;
  onToggleDevMode: () => void;
  onSetEditionOverride: (id: EditionThemeId | null) => void;
  onSetModelOverride: (id: number | null) => void;
  onOpenCommandPalette: () => void;
}

function formatLinkMode(mode: 'usb' | 'dongle' | 'bluetooth'): string {
  if (mode === 'usb') return 'USB wired';
  if (mode === 'dongle') return '2.4 GHz';
  return 'Bluetooth';
}

const watermarkVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    y: dir * 12,
  }),
  center: {
    opacity: 1,
    y: 0,
    transition: STAGE_HERO_ENTER,
  },
  exit: (dir: number) => ({
    opacity: 0,
    y: dir * -10,
    transition: STAGE_HERO_EXIT,
  }),
};

const heroRenderVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    y: dir * 24,
    scale: 0.965,
  }),
  center: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: STAGE_HERO_ENTER,
  },
  exit: (dir: number) => ({
    opacity: 0,
    y: dir * -16,
    scale: 0.965,
    transition: STAGE_HERO_EXIT,
  }),
};

const reducedFadeVariants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: STAGE_HERO_ENTER },
  exit: { opacity: 0, transition: STAGE_HERO_EXIT },
};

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
  modelOverrideId,
  capabilities,
  stageDevice,
  onStageDeviceChange,
  loading,
  connecting,
  devMode,
  onConnect,
  onSelectApex,
  onSelectDock,
  onSwitchSlot,
  onToggleDockSetting,
  onRefresh,
  onToggleDevMode,
  onSetEditionOverride,
  onSetModelOverride,
  onOpenCommandPalette,
}) => {
  const [scrollDir, setScrollDir] = useState<1 | -1>(1);
  const [nextBodyWidth, setNextBodyWidth] = useState<number | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const nextBodyLayerRef = useRef<HTMLDivElement | null>(null);
  const wheelStateRef = useRef<{
    acc: number;
    lastTime: number;
    lastDir: number;
    lockedUntil: number;
  }>({ acc: 0, lastTime: 0, lastDir: 0, lockedUntil: 0 });
  const reduceMotion = useReducedMotion();

  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const ctrlConnected = Boolean(ctrl?.connected);
  const dockConnected = Boolean(dock?.connected);

  const ctrlAssets = useMemo(
    () => resolveControllerAssets(ctrl, editionOverride, modelOverrideId),
    [ctrl, editionOverride, modelOverrideId],
  );
  const dockAssets = useMemo(
    () => resolveDockAssets(dock, editionOverride),
    [dock, editionOverride],
  );

  // Preload both hero renders so the first device switch never flashes an un-decoded blank frame.
  useEffect(() => {
    const urls = [ctrlAssets.hero, dockAssets.image];
    const imgs = urls.map((src) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      return img;
    });
    return () => {
      imgs.length = 0;
    };
  }, [ctrlAssets.hero, dockAssets.image]);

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

  const batteryPct = ctrl?.batteryPercent ?? null;
  const batteryTitle =
    batteryPct === null
      ? 'Battery level unavailable'
      : ctrl?.chargingStatus === 'charged'
        ? `Battery: ${batteryPct}% (Fully charged)`
        : ctrl?.charging
          ? `Battery: ${batteryPct}% (Charging)`
          : `Battery: ${batteryPct}%`;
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

      // On compact viewports where the stage scrolls vertically, let native scroll run
      // unless the user is already at the top/bottom boundary pushing past it.
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll > 4) {
        const atTop = el.scrollTop <= 1;
        const atBottom = el.scrollTop >= maxScroll - 1;
        if ((rawDelta > 0 && !atBottom) || (rawDelta < 0 && !atTop)) {
          return;
        }
      }

      e.preventDefault();
      const now = performance.now();
      const dir: 1 | -1 = rawDelta > 0 ? 1 : -1;
      const state = wheelStateRef.current;

      if (now - state.lastTime > 150 || (state.lastDir !== 0 && state.lastDir !== dir)) {
        state.acc = 0;
        if (state.lastDir !== dir) {
          state.lockedUntil = 0;
        }
      }
      state.lastTime = now;
      state.lastDir = dir;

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
  const activeConnected = isApex ? ctrlConnected : dockConnected;
  const companionConnected = isApex ? dockConnected : ctrlConnected;
  const companionName = isApex
    ? 'CD2 Charging Dock'
    : ctrlAssets.title.replace(/^Flydigi\s+/i, '');
  const watermarkText = isApex
    ? ctrlAssets.watermark ?? editionTheme.controllerWatermark
    : editionTheme.dockWatermark;

  // Measure the active companion pill content width so the right-anchored pill glides
  // smoothly between shorter and wider device summaries without snapping or scaling text.
  useLayoutEffect(() => {
    const el = nextBodyLayerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.ceil(el.scrollWidth);
      if (w > 0) setNextBodyWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageDevice, companionName, companionConnected, batteryPct, activeSlot, globalCfg.usbPollingRateHz, dock?.ledCount, dockSettings.smartStartStop]);

  // Quick-jump studio dock is ONLY exposed when the active device is connected
  const stageShortcuts: Array<{
    label: string;
    title: string;
    icon: React.ComponentType<{ size?: number; active?: boolean }>;
    onClick: () => void;
  }> = isApex
    ? [
        {
          label: 'Buttons',
          title: 'Remap buttons and shift layers',
          icon: ControllerFaceGlyph,
          onClick: () => onSelectApex('buttons'),
        },
        {
          label: 'Controls',
          title: 'Stick curves and adaptive triggers',
          icon: ControlsDialGlyph,
          onClick: () => onSelectApex('controls', 'sticks'),
        },
        capabilities.hasScreen
          ? {
              label: 'Screen',
              title: '160×80 LCD display and stock animation',
              icon: SmartScreenGlyph,
              onClick: () => onSelectApex('lcd'),
            }
          : {
              label: capabilities.hasRgb ? 'Lighting' : 'Vibration',
              title: capabilities.hasRgb ? 'RGB lighting and vibration' : 'Grip and trigger vibration',
              icon: HapticsPulseGlyph,
              onClick: () => onSelectApex('haptics', 'lighting'),
            },
      ]
    : [
        {
          label: 'Matrix',
          title: 'Edit dot matrix',
          icon: MatrixGridGlyph,
          onClick: onSelectDock,
        },
        ...(ctrlConnected
          ? [
              ...(capabilities.hasXhaptics
                ? [
                    {
                      label: 'Haptics',
                      title: 'Audio X-Haptics',
                      icon: HapticsPulseGlyph,
                      onClick: () => onSelectApex('haptics', 'xhaptics'),
                    },
                  ]
                : []),
              {
                label: ctrlAssets.title.replace(/^Flydigi\s+/i, ''),
                title: 'Open controller studio',
                icon: ControllerFaceGlyph,
                onClick: () => onSelectApex('buttons'),
              },
            ]
          : []),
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
              ctrlConnected && ctrl ? (
                <>
                  <span className="stage-telemetry-item" title={`Link: ${formatLinkMode(ctrl.connectionMode)}`}>
                    <ConnectionGlyph mode={ctrl.connectionMode} connected size={17} />
                    <span>{formatLinkMode(ctrl.connectionMode)}</span>
                  </span>
                  <span className="stage-telemetry-item" title={`Polling rate: ${globalCfg.usbPollingRateHz} Hz`}>
                    <PollingWaveGlyph active size={14} />
                    <span>{globalCfg.usbPollingRateHz} Hz</span>
                  </span>
                  <span className="stage-telemetry-item" title={batteryTitle}>
                    <BatteryMeterGlyph percent={batteryPct} charging={ctrl.charging} size={18} />
                    {batteryPct !== null ? <NumberFlow value={batteryPct} suffix="%" /> : <span>--</span>}
                  </span>
                </>
              ) : (
                <span className="stage-telemetry-item offline">
                  <ConnectionGlyph mode="2.4g" connected={false} size={17} />
                  <span>Not connected</span>
                </span>
              )
            ) : dockConnected && dock ? (
              <>
                <span className="stage-telemetry-item" title="CD2 Charging Dock connected via USB HID">
                  <DockBaseGlyph active size={17} />
                  <span>USB HID</span>
                </span>
                <span
                  className="stage-telemetry-item"
                  title={`Brightness: ${dockSettings.brightness}%`}
                >
                  <SettingRowGlyph kind="brightness" size={16} />
                  <NumberFlow value={dockSettings.brightness} suffix="%" />
                </span>
              </>
            ) : (
              <span className="stage-telemetry-item offline">
                <DockBaseGlyph active={false} size={17} />
                <span>Not connected</span>
              </span>
            )}
          </span>

          {overview?.dryRun && (
            <span className="stage-mode-badge dry">Dry-run</span>
          )}

          {devMode && (
            <div className="stage-dev-bar" role="group" aria-label="Developer preview overrides">
              <select
                className="stage-edition-select mono"
                aria-label="Preview controller model"
                value={modelOverrideId === null ? 'auto' : String(modelOverrideId)}
                onChange={(e) =>
                  onSetModelOverride(e.target.value === 'auto' ? null : Number(e.target.value))
                }
              >
                <option value="auto">
                  Model: Auto ({formatProtocolBadge(capabilities.protocol)})
                </option>
                {PREVIEW_CONTROLLER_MODELS.map((m) => (
                  <option key={m.deviceId} value={String(m.deviceId)}>
                    {m.shortName} · {m.protocolLabel}
                  </option>
                ))}
              </select>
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
            </div>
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
              aria-label="Scan for hardware"
              title="Scan for hardware"
            >
              <ArrowsClockwise size={16} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={clsx('stage-util-btn', devMode && 'active')}
              aria-pressed={devMode}
              aria-label="Toggle developer mode"
              onClick={onToggleDevMode}
              title="Developer mode (protocol diagnostics and edition preview)"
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

      {/* Center floating hardware render with concentric watermark & orbital reticle */}
      <div className={clsx('stage-centerpiece', !activeConnected && 'stage-centerpiece-empty')}>
        <div className="stage-watermark-anchor" aria-hidden="true">
          <AnimatePresence initial={false} custom={scrollDir}>
            <motion.div
              key={`watermark-${watermarkText}`}
              className="stage-watermark"
              custom={scrollDir}
              variants={reduceMotion ? reducedFadeVariants : watermarkVariants}
              initial="enter"
              animate="center"
              exit="exit"
            >
              {watermarkText}
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="stage-orbit" aria-hidden="true" />
        <div className="stage-render-slot">
          <AnimatePresence initial={false} custom={scrollDir}>
            {isApex ? (
              <motion.div
                key={`stage-apex6-${ctrlAssets.id}`}
                className={clsx('stage-render-wrap', !ctrlConnected && 'offline')}
                custom={scrollDir}
                variants={reduceMotion ? reducedFadeVariants : heroRenderVariants}
                initial="enter"
                animate="center"
                exit="exit"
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
                className={clsx('stage-render-wrap', !dockConnected && 'offline')}
                custom={scrollDir}
                variants={reduceMotion ? reducedFadeVariants : heroRenderVariants}
                initial="enter"
                animate="center"
                exit="exit"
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

        {!activeConnected && (
          <div className="stage-center-action">
            <h1 className="sr-only">Flydigi Open Station, Add device</h1>
            <button
              type="button"
              className="stage-primary-cta stage-center-cta"
              disabled={connecting}
              onClick={() => onConnect(stageDevice)}
            >
              <Plus size={17} weight="bold" aria-hidden="true" />
              <span>{connecting ? 'Connecting…' : 'Add device'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom-left identity + Live Bench Controls (only when connected) */}
      {activeConnected && (
        <section className="stage-anchor" aria-live="polite">
          <div className="stage-anchor-stack">
            <AnimatePresence initial={false}>
              <motion.div
                key={stageDevice}
                className="stage-anchor-layer"
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: scrollDir * 8 }}
                animate={{ opacity: 1, y: 0, pointerEvents: 'auto', transition: STAGE_CONTENT_ENTER }}
                exit={
                  reduceMotion
                    ? { opacity: 0, pointerEvents: 'none', transition: STAGE_CONTENT_EXIT }
                    : { opacity: 0, y: scrollDir * -6, pointerEvents: 'none', transition: STAGE_CONTENT_EXIT }
                }
              >
                <h1 className="stage-display-title">
                  {isApex ? ctrlAssets.title.replace(/^Flydigi\s+/i, '') : 'CD2 Charging Dock'}
                </h1>

                <p className="stage-edition-subtitle tabular">
                  {isApex && ctrl ? (
                    <>
                      <span className="stage-meta-primary">{ctrlAssets.edition ?? 'Flydigi Controller'}</span>
                      {ctrl.mainVersion && <span>v{ctrl.mainVersion}</span>}
                      <span>{activeSlotName}</span>
                    </>
                  ) : dock ? (
                    <>
                      <span className="stage-meta-primary">{dockAssets.edition ?? 'Dot Matrix Dock'}</span>
                      <span>Preset {dock.activePreset || 'Default'}</span>
                      <span>{dockSettings.brightness}% brightness</span>
                    </>
                  ) : null}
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
                            disabled={loading}
                            onClick={() => onSwitchSlot(slot)}
                            title={`Switch to ${slotNames[slot] ?? `Slot ${slot + 1}`}`}
                          >
                            {active && (
                              <motion.span
                                layoutId={reduceMotion ? undefined : 'stage-slot-pill'}
                                className="stage-slot-pill-bg"
                                transition={SPRING_PILL}
                                aria-hidden="true"
                              />
                            )}
                            <span className="stage-slot-label">P{slot + 1}</span>
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      className="stage-primary-cta"
                      onClick={() => onSelectApex('buttons')}
                    >
                      <span>Configure</span>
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
                            disabled={loading}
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
                      <span>Customize matrix</span>
                      <ArrowRight size={16} className="icon-directional" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Studio quick-jump dock: hide when only one redundant shortcut exists (e.g. dock-only Matrix) */}
      {activeConnected && stageShortcuts.length > 1 && (
        <nav className="stage-icon-dock" aria-label="Studio shortcuts">
          <AnimatePresence initial={false}>
            <motion.div
              key={stageDevice}
              className="stage-icon-dock-layer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, pointerEvents: 'auto', transition: STAGE_CONTENT_ENTER }}
              exit={{ opacity: 0, pointerEvents: 'none', transition: STAGE_CONTENT_EXIT }}
            >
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
            </motion.div>
          </AnimatePresence>
        </nav>
      )}

      {/* Bottom-right companion hardware pill (stationary container; inner preview crossfades) */}
      <button
        type="button"
        className={clsx('stage-next-device', !companionConnected && 'stage-next-device-add')}
        disabled={!companionConnected && connecting}
        title={
          companionConnected
            ? `Switch to ${companionName} (or scroll ↑↓)`
            : `Add ${companionName}`
        }
        onClick={() => {
          if (companionConnected) {
            switchStageDevice(isApex ? 'dock' : 'apex6', isApex ? 1 : -1);
          } else {
            onConnect(isApex ? 'dock' : 'apex6');
          }
        }}
      >
        <div
          className="stage-next-body-stack"
          style={nextBodyWidth != null ? { width: `${nextBodyWidth}px` } : undefined}
        >
          <AnimatePresence initial={false}>
            <motion.div
              key={stageDevice}
              ref={nextBodyLayerRef}
              className="stage-next-body-layer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, pointerEvents: 'auto', transition: STAGE_CONTENT_ENTER }}
              exit={{ opacity: 0, pointerEvents: 'none', transition: STAGE_CONTENT_EXIT }}
            >
              <img
                src={isApex ? dockAssets.image : ctrlAssets.hero}
                alt=""
                className="stage-next-thumb"
                draggable={false}
              />
              <div className="stage-next-copy">
                <strong>{companionName}</strong>
                <span className="tabular">
                  {companionConnected
                    ? isApex && dock
                      ? `${dockSettings.brightness}% brightness, ${dockSettings.smartStartStop ? 'Auto wake' : 'Standby'}`
                      : ctrl
                        ? `${batteryPct !== null ? `${batteryPct}%, ` : ''}Slot P${activeSlot + 1}, ${globalCfg.usbPollingRateHz} Hz`
                        : 'Connected'
                    : 'Add device'}
                </span>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
        <span
          className={clsx('stage-next-switch', !companionConnected && 'stage-next-add')}
          aria-hidden="true"
        >
          {companionConnected ? <ArrowsDownUp size={15} /> : <Plus size={15} weight="bold" />}
        </span>
      </button>
    </main>
  );
};
