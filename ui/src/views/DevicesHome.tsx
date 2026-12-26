import React, { useMemo } from 'react';
import NumberFlow from '@number-flow/react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  BatteryCharging,
  Cpu,
  Pulse,
  Stack,
  Waveform,
} from '@phosphor-icons/react';
import { resolveControllerAssets, resolveDockAssets } from '../data/hardwareAssets';
import type { GlobalConfig, StationOverview } from '../types/api';
import { SPRING_STAGE } from '../utils/springs';

export type DeviceRoute = 'home' | 'apex6' | 'dock';
export type ApexSection = 'buttons' | 'controls' | 'haptics' | 'lcd' | 'profiles' | 'settings';

interface DevicesHomeProps {
  overview: StationOverview | null;
  globalCfg: GlobalConfig;
  loading: boolean;
  onSelectApex: (section?: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
}

function formatLinkMode(mode: 'usb' | 'dongle' | 'bluetooth'): string {
  if (mode === 'usb') return 'USB wired';
  if (mode === 'dongle') return '2.4 GHz receiver';
  return 'Bluetooth';
}

export const DevicesHome: React.FC<DevicesHomeProps> = ({
  overview,
  globalCfg,
  loading,
  onSelectApex,
  onSelectDock,
}) => {
  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const ctrlAssets = useMemo(() => resolveControllerAssets(ctrl), [ctrl]);
  const dockAssets = useMemo(() => resolveDockAssets(dock), [dock]);

  const connectedCount = (ctrl?.connected ? 1 : 0) + (dock?.connected ? 1 : 0);
  const batteryPct = ctrl?.batteryPercent ?? 0;
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;

  return (
    <main id="main-content" className="home-main">
      <div className="home-header">
        <div>
          <h1 className="home-title">Devices</h1>
          <p className="home-subtitle">
            {loading && !overview
              ? 'Scanning USB HID interfaces…'
              : connectedCount > 0
                ? `${connectedCount} device${connectedCount === 1 ? '' : 's'} active${
                    overview?.dryRun ? ' · Dry-run safe mode' : ''
                  }`
                : 'Connect a Flydigi controller or CD2 Charging Dock to edit live hardware'}
          </p>
        </div>

        {overview?.dryRun && (
          <span className="status-inline warn">
            <span className="status-dot warn" />
            Dry-run safe
          </span>
        )}
      </div>

      {/* Machined Double-Bezel Hardware Showcase Gallery */}
      <section className="device-gallery" aria-label="Connected Flydigi hardware">
        {/* Controller Tile */}
        <motion.article
          className={`bezel-tray hardware-tile-shell ${ctrl?.connected ? '' : 'offline'}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_STAGE}
        >
          <div className="hardware-tile bezel-inner">
            <div className="hardware-tile-top">
              <span className={`status-inline ${ctrl?.connected ? 'ok' : ''}`}>
                <span className={`status-dot ${ctrl?.connected ? 'ok' : 'off'}`} />
                {ctrl?.connected ? formatLinkMode(ctrl.connectionMode) : 'Offline preview'}
              </span>

              {ctrl?.connected && (
                <span className="battery-pill" title={`Battery ${batteryPct}%`}>
                  {ctrl.charging ? (
                    <BatteryCharging size={14} style={{ color: 'var(--ok)' }} />
                  ) : (
                    <span className="battery-bar-mini" aria-hidden="true">
                      <span
                        className={`battery-bar-mini-fill ${batteryPct <= 20 ? 'low' : ''}`}
                        style={{ width: `${Math.max(8, Math.min(100, batteryPct))}%` }}
                      />
                    </span>
                  )}
                  <NumberFlow value={batteryPct} suffix="%" />
                </span>
              )}
            </div>

            <div className="hardware-tile-visual">
              <img
                src={ctrlAssets.front}
                alt={`${ctrlAssets.title}${ctrlAssets.edition ? ` — ${ctrlAssets.edition}` : ''}`}
                className="hardware-tile-img"
                draggable={false}
              />
            </div>

            <div className="hardware-tile-foot">
              <div className="hardware-tile-info">
                <h2 className="hardware-tile-name">
                  <button
                    type="button"
                    className="hardware-tile-trigger"
                    onClick={() => onSelectApex('buttons')}
                  >
                    {ctrlAssets.title}
                  </button>
                </h2>
                {ctrlAssets.edition && (
                  <div className="hardware-tile-edition">{ctrlAssets.edition}</div>
                )}
                <div className="hardware-tile-meta">
                  <span>Slot {activeSlot + 1}</span>
                  <span aria-hidden="true">·</span>
                  <span className="mono num">{globalCfg.usbPollingRateHz} Hz</span>
                  {ctrl?.mainVersion && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="mono num">v{ctrl.mainVersion}</span>
                    </>
                  )}
                </div>
              </div>
              <span className="hardware-tile-enter" aria-hidden="true">
                <span>Configure</span>
                <span className="enter-cap">
                  <ArrowRight size={14} />
                </span>
              </span>
            </div>
          </div>
        </motion.article>

        {/* Charging Dock Tile */}
        <motion.article
          className={`bezel-tray hardware-tile-shell ${dock?.connected ? '' : 'offline'}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...SPRING_STAGE, delay: 0.04 }}
        >
          <div className="hardware-tile bezel-inner">
            <div className="hardware-tile-top">
              <span className={`status-inline ${dock?.connected ? 'ok' : ''}`}>
                <span className={`status-dot ${dock?.connected ? 'ok' : 'off'}`} />
                {dock?.connected ? 'USB connected' : 'Offline preview'}
              </span>

              {dock?.connected && <span className="meta-tag mono num">{dock.ledCount} LED</span>}
            </div>

            <div className="hardware-tile-visual">
              <img
                src={dockAssets.image}
                alt={`${dockAssets.title}${dockAssets.edition ? ` — ${dockAssets.edition}` : ''}`}
                className="hardware-tile-img dock-img"
                draggable={false}
              />
            </div>

            <div className="hardware-tile-foot">
              <div className="hardware-tile-info">
                <h2 className="hardware-tile-name">
                  <button
                    type="button"
                    className="hardware-tile-trigger"
                    onClick={onSelectDock}
                  >
                    {dockAssets.title}
                  </button>
                </h2>
                {dockAssets.edition && (
                  <div className="hardware-tile-edition">{dockAssets.edition}</div>
                )}
                <div className="hardware-tile-meta">
                  <span>
                    {dock?.connected ? `Preset: ${dock.activePreset}` : '162-LED dot matrix'}
                  </span>
                  {dock?.connected && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="mono num">{dock.settings.brightness}% brightness</span>
                    </>
                  )}
                </div>
              </div>
              <span className="hardware-tile-enter" aria-hidden="true">
                <span>Customize</span>
                <span className="enter-cap">
                  <ArrowRight size={14} />
                </span>
              </span>
            </div>
          </div>
        </motion.article>
      </section>

      {/* Station Quick-Access Row */}
      <section className="home-shortcuts" aria-label="Quick station tools">
        <span className="home-section-label">Quick access</span>
        <div className="home-shortcut-row">
          <button
            type="button"
            className="shortcut-pill-card"
            onClick={() => onSelectApex('profiles', 'slots')}
          >
            <span className="shortcut-pill-icon" aria-hidden="true">
              <Stack size={16} />
            </span>
            <div className="shortcut-pill-copy">
              <div className="shortcut-pill-title">Profiles &amp; backups</div>
              <div className="shortcut-pill-sub">Slots 1–4 &amp; SS5 import</div>
            </div>
          </button>

          <button
            type="button"
            className="shortcut-pill-card"
            onClick={() => onSelectApex('haptics', 'xhaptics')}
          >
            <span className="shortcut-pill-icon" aria-hidden="true">
              <Waveform size={16} />
            </span>
            <div className="shortcut-pill-copy">
              <div className="shortcut-pill-title">X-Haptics audio</div>
              <div className="shortcut-pill-sub">
                {overview?.xhaptics?.running ? 'Engine active' : 'PipeWire & UDP racing'}
              </div>
            </div>
          </button>

          <button
            type="button"
            className="shortcut-pill-card"
            onClick={() => onSelectApex('settings', 'tester')}
          >
            <span className="shortcut-pill-icon" aria-hidden="true">
              <Pulse size={16} />
            </span>
            <div className="shortcut-pill-copy">
              <div className="shortcut-pill-title">Input tester</div>
              <div className="shortcut-pill-sub">Live sticks, triggers &amp; cal</div>
            </div>
          </button>

          <button
            type="button"
            className="shortcut-pill-card"
            onClick={() => onSelectApex('settings', 'firmware')}
          >
            <span className="shortcut-pill-icon" aria-hidden="true">
              <Cpu size={16} />
            </span>
            <div className="shortcut-pill-copy">
              <div className="shortcut-pill-title">Firmware updates</div>
              <div className="shortcut-pill-sub">Verified multi-chip OTA</div>
            </div>
          </button>
        </div>
      </section>
    </main>
  );
};
