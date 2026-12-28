import React, { useState } from 'react';
import { ArrowSquareOut, ArrowsClockwise, Coffee, FloppyDisk, GithubLogo } from '@phosphor-icons/react';
import { api } from '../api/client';
import { SettingRowGlyph } from '../components/FeatureGlyphs';
import type { GlobalConfig, StationOverview } from '../types/api';

const SLEEP_OPTIONS = [0, 5, 10, 15, 30, 60] as const;
const POLLING_OPTIONS = [125, 250, 500, 1000] as const;
const RESOLUTION_BITS = [8, 9, 10, 11, 12] as const;

interface GeneralSettingsViewProps {
  overview: StationOverview | null;
  globalCfg: GlobalConfig;
  onChangeGlobal: (next: GlobalConfig) => void;
  onCommitGlobal: (next: GlobalConfig) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  devMode: boolean;
}

export const GeneralSettingsView: React.FC<GeneralSettingsViewProps> = ({
  overview,
  globalCfg,
  onChangeGlobal,
  onCommitGlobal,
  onRefresh,
  onToast,
  devMode,
}) => {
  const [committing, setCommitting] = useState(false);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [refreshingInfo, setRefreshingInfo] = useState(false);

  const ctrl = overview?.controller ?? null;
  const connected = Boolean(ctrl?.connected);

  const update = <K extends keyof GlobalConfig>(key: K, value: GlobalConfig[K]) => {
    onChangeGlobal({ ...globalCfg, [key]: value });
  };

  const handleApply = async () => {
    if (!connected) {
      onToast('Connect your controller to apply hardware settings.', 'warn');
      return;
    }
    setCommitting(true);
    try {
      await onCommitGlobal(globalCfg);
    } finally {
      setCommitting(false);
    }
  };

  const handleTakeover = async (next: boolean) => {
    if (!connected) {
      onToast('Connect your controller to change takeover mode.', 'warn');
      return;
    }
    setTogglingTakeover(true);
    try {
      const res = await api.setTakeover(next);
      onToast(
        res.takeoverActive ? 'Third-party input takeover enabled.' : 'Third-party input takeover disabled.',
        'ok',
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setTogglingTakeover(false);
    }
  };

  const handleRefreshInfo = async () => {
    setRefreshingInfo(true);
    try {
      await onRefresh();
      onToast('Controller info refreshed', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setRefreshingInfo(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28, maxWidth: 840 }}>
      {/* Calm Logi Options+ Borderless Settings Section */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Controller Preferences</h2>
            <p className="studio-section-sub">
              Stored directly in controller memory across all onboard profile slots
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!connected || committing}
            onClick={() => void handleApply()}
          >
            <FloppyDisk size={14} />
            {committing ? 'Saving…' : 'Apply settings'}
          </button>
        </div>

        <div className="studio-surface">
          <div className="setting-list">
            <div className="setting-row">
              <div className="setting-lead">
                <span className="setting-glyph">
                  <SettingRowGlyph kind="device_name" size={16} />
                </span>
                <div className="setting-info">
                  <label htmlFor="ctrl-name-input" className="setting-label">
                    Device name
                  </label>
                  <span className="setting-desc">Custom label stored inside the controller</span>
                </div>
              </div>
              <input
                id="ctrl-name-input"
                type="text"
                maxLength={24}
                className="setting-input-sm"
                value={globalCfg.deviceName}
                onChange={(e) => update('deviceName', e.target.value)}
              />
            </div>

            <div className="setting-row">
              <div className="setting-lead">
                <span className="setting-glyph">
                  <SettingRowGlyph kind="sleep_timer" size={16} />
                </span>
                <div className="setting-info">
                  <span className="setting-label">Auto-sleep timer</span>
                  <span className="setting-desc">Power down automatically when idle on battery</span>
                </div>
              </div>
              <div className="seg" role="group" aria-label="Auto-sleep timer">
                {SLEEP_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={globalCfg.sleepMinutes === mins}
                    className={`seg-btn ${globalCfg.sleepMinutes === mins ? 'active' : ''}`}
                    onClick={() => update('sleepMinutes', mins)}
                  >
                    {mins === 0 ? 'Never' : `${mins}m`}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-lead">
                <span className="setting-glyph">
                  <SettingRowGlyph kind="polling_rate" size={16} />
                </span>
                <div className="setting-info">
                  <span className="setting-label">USB polling rate</span>
                  <span className="setting-desc">Higher rates reduce wired input latency</span>
                </div>
              </div>
              <div className="seg" role="group" aria-label="USB polling rate">
                {POLLING_OPTIONS.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    aria-pressed={globalCfg.usbPollingRateHz === hz}
                    className={`seg-btn mono ${globalCfg.usbPollingRateHz === hz ? 'active' : ''}`}
                    onClick={() => update('usbPollingRateHz', hz)}
                  >
                    {hz} Hz
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-lead">
                <span className="setting-glyph">
                  <SettingRowGlyph kind="stick_bits" size={16} />
                </span>
                <div className="setting-info">
                  <span className="setting-label">Thumbstick precision</span>
                  <span className="setting-desc">Analog-to-digital bit resolution for Hall-effect sticks</span>
                </div>
              </div>
              <div className="seg" role="group" aria-label="Stick resolution bits">
                {RESOLUTION_BITS.map((bits) => (
                  <button
                    key={bits}
                    type="button"
                    aria-pressed={globalCfg.stickResolutionBits === bits}
                    className={`seg-btn mono ${globalCfg.stickResolutionBits === bits ? 'active' : ''}`}
                    onClick={() => update('stickResolutionBits', bits)}
                  >
                    {bits}-bit
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row toggle-row">
              <div className="setting-lead">
                <span className="setting-glyph">
                  <SettingRowGlyph kind="takeover" size={16} />
                </span>
                <div className="setting-info">
                  <span id="takeover-label" className="setting-label">Third-party input takeover</span>
                  <span className="setting-desc">
                    Allow external tools or Steam Input hooks to override onboard remaps
                  </span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-labelledby="takeover-label"
                aria-checked={Boolean(ctrl?.takeoverActive)}
                disabled={!connected || togglingTakeover}
                onClick={() => void handleTakeover(!ctrl?.takeoverActive)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Clean Hardware About Section */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">About this controller</h2>
            <p className="studio-section-sub">Installed firmware versions and USB connection details</p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={refreshingInfo}
            onClick={() => void handleRefreshInfo()}
          >
            <ArrowsClockwise size={14} />
            {refreshingInfo ? 'Refreshing…' : 'Refresh info'}
          </button>
        </div>

        <div className="studio-surface">
          <div className="setting-list">
            <div className="setting-row">
              <span className="setting-label">Model</span>
              <span className="setting-desc" style={{ color: 'var(--ink)' }}>
                {ctrl?.modelName ?? 'Flydigi Apex 6 Pro (Offline)'}
              </span>
            </div>
            <div className="setting-row">
              <span className="setting-label">Main / RF firmware</span>
              <span className="mono" style={{ fontSize: 13 }}>
                {ctrl ? `v${ctrl.mainVersion} · RF v${ctrl.rfVersion}` : '--'}
              </span>
            </div>
            <div className="setting-row">
              <span className="setting-label">Sensor &amp; LCD firmware</span>
              <span className="mono" style={{ fontSize: 13 }}>
                {ctrl ? `SI v${ctrl.siVersion} · LCD v${ctrl.screenVersion}` : '--'}
              </span>
            </div>
            <div className="setting-row">
              <span className="setting-label">Connection</span>
              <span className="mono" style={{ fontSize: 13 }}>
                {ctrl ? `${ctrl.connectionMode.toUpperCase()} · ${ctrl.vid}:${ctrl.pid}` : 'Disconnected'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Open Source & Support Credits */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Flydigi Open Station</h2>
            <p className="studio-section-sub">Community companion for Flydigi hardware · MITNC-1.0 License</p>
          </div>
        </div>

        <div className="studio-surface">
          <div className="setting-list">
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Source code &amp; issues</span>
                <span className="setting-desc">github.com/ve3dy/flydigi-open-station</span>
              </div>
              <a
                href="https://github.com/ve3dy/flydigi-open-station"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
              >
                <GithubLogo size={14} aria-hidden="true" />
                GitHub
                <ArrowSquareOut size={13} aria-hidden="true" />
              </a>
            </div>
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Support development</span>
                <span className="setting-desc">ko-fi.com/realveedy</span>
              </div>
              <a
                href="https://ko-fi.com/realveedy"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm"
              >
                <Coffee size={14} aria-hidden="true" />
                Ko-fi
                <ArrowSquareOut size={13} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Developer USB HID Interface List (Only when Developer Mode is enabled) */}
      {devMode && overview && (
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">Developer HID interfaces</h2>
              <p className="studio-section-sub">
                Live Linux hidraw descriptors and GPA6 CRC16 registers
              </p>
            </div>
            {ctrl?.crc16 && (
              <span className="chip mono">
                Global {ctrl.crc16.global} · Map {ctrl.crc16.mapping} · RGB {ctrl.crc16.lighting}
              </span>
            )}
          </div>

          <div className="studio-surface" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>Role</th>
                  <th>VID:PID</th>
                  <th>Usage</th>
                  <th>Packet</th>
                </tr>
              </thead>
              <tbody>
                {overview.hidInterfaces.map((iface) => (
                  <tr key={iface.path}>
                    <td className="mono">{iface.path}</td>
                    <td>{iface.name}</td>
                    <td className="mono">{iface.vid}:{iface.pid}</td>
                    <td className="mono">{iface.usages.join(', ') || '--'}</td>
                    <td className="mono">{iface.maxIn}B / {iface.maxOut}B</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
