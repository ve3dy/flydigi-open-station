import React, { useState } from 'react';
import {
  ArrowUpRight,
  BatteryCharging,
  ChevronDown,
  ChevronRight,
  Radio,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { LAYER_META, VCM_SCENES } from '../data/hardware';
import type {
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  NavSection,
  StationOverview,
} from '../types/api';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface OverviewViewProps {
  overview: StationOverview | null;
  loading?: boolean;
  globalCfg: GlobalConfig;
  mapping?: MappingConfig;
  lighting?: LightingConfig;
  onChangeGlobal: (next: GlobalConfig) => void;
  onCommitGlobal: (next: GlobalConfig) => Promise<void>;
  onNavigate: (s: NavSection) => void;
  onSwitchSlot: (slot: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: ToastFn;
  proMode: boolean;
}

const SLEEP_OPTIONS = [0, 5, 10, 15, 30, 60] as const;
const POLLING_OPTIONS = [125, 250, 500, 1000] as const;
const RESOLUTION_BITS = [8, 9, 10, 11, 12] as const;

function formatConnectionMode(mode: 'usb' | 'dongle' | 'bluetooth'): string {
  if (mode === 'usb') return 'USB Wired';
  if (mode === 'dongle') return '2.4G Dongle';
  return 'Bluetooth';
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  loading = false,
  globalCfg,
  mapping,
  lighting,
  onChangeGlobal,
  onCommitGlobal,
  onNavigate,
  onSwitchSlot,
  onRefresh,
  onToast,
  proMode,
}) => {
  const [committing, setCommitting] = useState(false);
  const [switchingSlot, setSwitchingSlot] = useState<number | null>(null);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hidExpanded, setHidExpanded] = useState(false);

  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const initialSync = loading && !overview;
  const connected = Boolean(ctrl?.connected);
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;
  const slotCount = ctrl?.slotStatus.slotCount ?? 4;
  const showHidTable = proMode || hidExpanded;

  const updateGlobal = <K extends keyof GlobalConfig>(key: K, value: GlobalConfig[K]) => {
    onChangeGlobal({ ...globalCfg, [key]: value });
  };

  const handleCommitGlobal = async () => {
    if (!connected) {
      onToast('Controller offline — connect hardware before writing Global RAM (0xA0).', 'warn');
      return;
    }
    setCommitting(true);
    try {
      await onCommitGlobal(globalCfg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Failed to write global settings: ${msg}`, 'err');
    } finally {
      setCommitting(false);
    }
  };

  const handleToggleTakeover = async (next: boolean) => {
    if (!connected) {
      onToast('Controller offline — takeover requires an active HID link.', 'warn');
      return;
    }
    setTogglingTakeover(true);
    try {
      const res = await api.setTakeover(next);
      onToast(
        res.takeoverActive ? 'Third-party takeover enabled on controller.' : 'Third-party takeover released.',
        'ok',
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Takeover toggle failed: ${msg}`, 'err');
    } finally {
      setTogglingTakeover(false);
    }
  };

  const handleSlotClick = async (slot: number) => {
    if (!connected) {
      onToast('Controller offline — cannot switch onboard hardware slot.', 'warn');
      return;
    }
    setSwitchingSlot(slot);
    try {
      await onSwitchSlot(slot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Slot switch failed: ${msg}`, 'err');
    } finally {
      setSwitchingSlot(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Refresh failed: ${msg}`, 'err');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <div className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Controller / Link</span>
          <span className="stat-value" style={{ fontSize: 14 }}>
            {connected && ctrl ? ctrl.modelName : initialSync ? 'Scanning HID…' : 'Offline'}
          </span>
          <span className="stat-sub mono">
            {connected && ctrl
              ? `${formatConnectionMode(ctrl.connectionMode)} · ${ctrl.vid}:${ctrl.pid}`
              : initialSync
                ? 'Reading GPA6 state'
                : 'No HID target'}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Battery</span>
          <span className="stat-value mono num" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {connected && ctrl ? `${ctrl.batteryPercent}%` : '--'}
            {connected && ctrl?.charging && <BatteryCharging size={14} color="var(--ok)" />}
          </span>
          <span className="stat-sub">
            {connected && ctrl
              ? ctrl.charging
                ? 'Charging'
                : ctrl.batteryLevel >= 10
                  ? 'Full · 10/10'
                  : `Level ${ctrl.batteryLevel}/10`
              : 'Unavailable'}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Active Onboard Slot</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <span className="stat-value mono num" style={{ fontSize: 14 }}>
              S{activeSlot + 1}/{slotCount}
            </span>
            <div className="seg">
              {[0, 1, 2, 3].map((slotIdx) => (
                <button
                  key={slotIdx}
                  type="button"
                  className={`seg-btn mono ${activeSlot === slotIdx ? 'active' : ''}`}
                  style={{ padding: '2px 6px', fontSize: 10.5 }}
                  disabled={!connected || switchingSlot !== null}
                  onClick={() => void handleSlotClick(slotIdx)}
                >
                  {slotIdx + 1}
                </button>
              ))}
            </div>
          </div>
          <span className="stat-sub mono">
            {ctrl?.slotStatus.slotNames[activeSlot] ?? `Slot ${activeSlot + 1}`}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">USB Rate · Stick Res</span>
          <span className="stat-value mono num">
            {globalCfg.usbPollingRateHz} Hz ·{' '}
            <span style={{ whiteSpace: 'nowrap' }}>{globalCfg.stickResolutionBits}&#8209;bit</span>
          </span>
          <span className="stat-sub mono">
            ramId=1 · {ctrl?.crc16.global ? `CRC ${ctrl.crc16.global}` : '0xA0'}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Firmware Stack</span>
          <span className="stat-value mono num" style={{ fontSize: 13 }}>
            {connected && ctrl ? `${ctrl.mainVersion} / ${ctrl.rfVersion}` : '-- / --'}
          </span>
          <span className="stat-sub mono">
            {connected && ctrl ? `SI ${ctrl.siVersion} · LCD ${ctrl.screenVersion}` : 'Main / RF / SI / Screen'}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">CD2 Dock</span>
          <span className="stat-value" style={{ fontSize: 14 }}>
            {dock?.connected ? 'Online' : 'Offline'}
          </span>
          <span className="stat-sub mono">
            {dock?.connected ? `${dock.ledCount} LED · FW ${dock.firmwareVersion ?? '—'}` : 'Not detected'}
          </span>
        </div>
      </div>

      {!connected && !initialSync && (
        <div className="banner warn" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Radio size={15} />
            <span>
              <strong>Offline / Preview Mode:</strong> No Flydigi Apex 6 HID interface is connected. Controls below edit local preview state only — hardware writes are blocked until a live controller is attached.
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void handleRefresh()} disabled={refreshing}>
            <RefreshCw size={12} />
            {refreshing ? 'Scanning…' : 'Rescan HID'}
          </button>
        </div>
      )}

      <div className="grid-split">
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <h2 className="panel-title">Global Controller Settings</h2>
              <span className="panel-code">RAMID=1 · CMD 0xA0</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {overview?.dryRun && <span className="chip chip-warn">DRY-RUN</span>}
              {!connected && <span className="chip chip-warn">OFFLINE</span>}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!connected || committing}
                onClick={() => void handleCommitGlobal()}
              >
                <Upload size={13} />
                {committing ? 'Writing 0xA0…' : 'Write Global to Hardware'}
              </button>
            </div>
          </div>

          <div className="panel-body">
            <div className="field-row">
              <div>
                <div className="field-label">Device Display Name</div>
                <div className="field-hint">Stored in Global RAM block (UTF-8)</div>
              </div>
              <input
                type="text"
                value={globalCfg.deviceName}
                maxLength={32}
                style={{ width: 220 }}
                onChange={(e) => updateGlobal('deviceName', e.target.value)}
              />
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Auto-Sleep Timer</div>
                <div className="field-hint">Idle power-off delay (0 = never)</div>
              </div>
              <div className="seg">
                {SLEEP_OPTIONS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`seg-btn mono ${globalCfg.sleepMinutes === m ? 'active' : ''}`}
                    onClick={() => updateGlobal('sleepMinutes', m)}
                  >
                    {m === 0 ? 'Off' : `${m}m`}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">USB Polling Rate</div>
                <div className="field-hint">Wired report interval (1 ms at 1000 Hz)</div>
              </div>
              <div className="seg">
                {POLLING_OPTIONS.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    className={`seg-btn mono ${globalCfg.usbPollingRateHz === hz ? 'active' : ''}`}
                    onClick={() => updateGlobal('usbPollingRateHz', hz)}
                  >
                    {hz} Hz
                  </button>
                ))}
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Stick ADC Resolution</div>
                <div className="field-hint">Hall-effect quantization depth (8..12 bit)</div>
              </div>
              <div className="seg">
                {RESOLUTION_BITS.map((bits) => (
                  <button
                    key={bits}
                    type="button"
                    className={`seg-btn mono ${globalCfg.stickResolutionBits === bits ? 'active' : ''}`}
                    onClick={() => updateGlobal('stickResolutionBits', bits)}
                  >
                    {bits}-bit
                  </button>
                ))}
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Global RGB Brightness</div>
                <div className="field-hint">Master scalar applied over LGHT ramId=4</div>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={globalCfg.rgbGlobalBrightness}
                  onChange={(e) => updateGlobal('rgbGlobalBrightness', Number(e.target.value))}
                />
                <span className="mono" style={{ width: 40, textAlign: 'right', fontWeight: 600 }}>
                  {globalCfg.rgbGlobalBrightness}%
                </span>
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Global Vibration Strength</div>
                <div className="field-hint">Master haptic motor output scale</div>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={globalCfg.vibrationGlobalStrength}
                  onChange={(e) => updateGlobal('vibrationGlobalStrength', Number(e.target.value))}
                />
                <span className="mono" style={{ width: 40, textAlign: 'right', fontWeight: 600 }}>
                  {globalCfg.vibrationGlobalStrength}%
                </span>
              </div>
            </div>

            <div className="grid-2" style={{ marginTop: 10, gap: '0 18px' }}>
              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Quick Slot Switch</div>
                  <div className="field-hint">On-controller chord switches Slots 1–4</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={globalCfg.quickSlotSwitch}
                    onChange={(e) => updateGlobal('quickSlotSwitch', e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Local Turbo</div>
                  <div className="field-hint">Allow hardware turbo key combo</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={globalCfg.localTurboEnabled}
                    onChange={(e) => updateGlobal('localTurboEnabled', e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Local Paddle Bind</div>
                  <div className="field-hint">On-the-fly M1–M6 rear paddle remap</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={globalCfg.localPaddleBindEnabled}
                    onChange={(e) => updateGlobal('localPaddleBindEnabled', e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Stick Auto-Calibration</div>
                  <div className="field-hint">Continuous center-point drift trim</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={globalCfg.stickAutoCalibration}
                    onChange={(e) => updateGlobal('stickAutoCalibration', e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Home → Xbox Guide</div>
                  <div className="field-hint">Map Flydigi Home key to XInput Guide</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={globalCfg.homeMapsToXbox}
                    onChange={(e) => updateGlobal('homeMapsToXbox', e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-row field-row-toggle">
                <div>
                  <div className="field-label">Third-Party Takeover</div>
                  <div className="field-hint">Direct HID takeover mode (immediate)</div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={Boolean(ctrl?.takeoverActive)}
                    disabled={!connected || togglingTakeover}
                    onChange={(e) => void handleToggleTakeover(e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <h2 className="panel-title">Active Slot Hardware Spec</h2>
              <span className="panel-code">
                SLOT {activeSlot + 1} · XMUL {ctrl?.protocolVersions.mapping ?? '1.10'}
              </span>
            </div>
            <span className="chip chip-cobalt">
              CRC {ctrl?.crc16.mapping ?? '—'}
            </span>
          </div>
          <div className="panel-body tight" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* Multi-Layer Route Status (L0-L3) */}
            <div>
              <div className="stat-label" style={{ marginBottom: 6 }}>
                SHIFT LAYER ROUTING (L0–L3)
              </div>
              <table className="spec-table">
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Remaps</th>
                    <th>Macros</th>
                    <th style={{ textAlign: 'right' }}>Open</th>
                  </tr>
                </thead>
                <tbody>
                  {LAYER_META.map((meta) => {
                    const layer = mapping?.layers[meta.index];
                    const remaps =
                      layer?.bindings.filter((b) => b.targetType !== 'default' || b.activator !== 'press').length ?? 0;
                    const macros = layer?.macros.length ?? 0;
                    return (
                      <tr key={meta.index}>
                        <td>
                          <span
                            className="chip"
                            style={{
                              background: meta.bg,
                              color: meta.color,
                              borderColor: meta.color,
                            }}
                          >
                            {meta.short}
                          </span>
                        </td>
                        <td className="mono num">{remaps} / 23</td>
                        <td className="mono num">{macros} / 10</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: 10.5 }}
                            onClick={() => onNavigate(macros > 0 ? 'macros' : 'buttons')}
                          >
                            Edit
                            <ArrowUpRight size={11} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Subsystem Hardware Readback Ledger */}
            <div>
              <div className="stat-label" style={{ marginBottom: 6 }}>
                SUBSYSTEM REGISTER READBACK
              </div>
              <table className="spec-table">
                <tbody>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Sticks (LS / RS)</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      {mapping
                        ? `${mapping.leftStick.preset.toUpperCase()} DZ ${mapping.leftStick.innerDeadzone}% · ${mapping.rightStick.preset.toUpperCase()} DZ ${mapping.rightStick.innerDeadzone}%`
                        : 'DEFAULT'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('sticks')}>
                        Curves
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Triggers &amp; VCM</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      {mapping
                        ? `LT ${mapping.leftTrigger.vcmEnabled ? VCM_SCENES.find((s) => s.id === mapping.leftTrigger.vcmSceneId)?.name ?? 'ON' : 'OFF'} · RT ${mapping.rightTrigger.vcmEnabled ? VCM_SCENES.find((s) => s.id === mapping.rightTrigger.vcmSceneId)?.name ?? 'ON' : 'OFF'}`
                        : 'VCM OFF'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('triggers')}>
                        VCM
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>6-Axis Gyro IMU</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      {mapping?.gyro.enabled ? `${mapping.gyro.outputMode.toUpperCase()} · X${mapping.gyro.sensitivityX}/Y${mapping.gyro.sensitivityY}` : 'BYPASS'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('gyro')}>
                        IMU
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>RGB &amp; Motors</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      {lighting ? `${lighting.effect.toUpperCase()} ${lighting.brightness}%` : 'SOLID'} ·{' '}
                      {ctrl?.crc16.lighting ?? 'ramId=4'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('lighting')}>
                        RGB
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>LCD 160×80 · CD2</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      LCD {ctrl?.screenAnimationEnabled ? 'ANIM ON' : 'OFF'} · Dock{' '}
                      {dock?.connected ? `${dock.activePreset} (${dock.ledCount} LED)` : 'Offline'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('screen')}>
                        LCD
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>X-Haptics · OTA</td>
                    <td className="mono num" style={{ fontSize: 11 }}>
                      PipeWire / UDP 5300 · {overview?.dryRun ? 'OTA DRY-RUN' : 'OTA LIVE'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => onNavigate('xhaptics')}>
                        DSP
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <h2 className="panel-title">Connected Linux HID Interfaces</h2>
            <span className="panel-code">
              /dev/hidraw* · {overview?.hidInterfaces.length ?? 0} DETECTED
            </span>
          </div>
          {!proMode && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setHidExpanded((prev) => !prev)}
            >
              {hidExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {hidExpanded ? 'Collapse' : 'Inspect Interfaces'}
            </button>
          )}
        </div>
        {showHidTable && (
          <div className="panel-body tight" style={{ overflowX: 'auto' }}>
            {!overview || overview.hidInterfaces.length === 0 ? (
              <div className="field-hint" style={{ padding: '6px 2px' }}>
                No Flydigi HID interfaces enumerated on this host.
              </div>
            ) : (
              <table className="spec-table">
                <thead>
                  <tr>
                    <th>Path</th>
                    <th>VID:PID</th>
                    <th>Name</th>
                    <th>Usages</th>
                    <th>In / Out Bytes</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.hidInterfaces.map((iface) => (
                    <tr key={iface.path}>
                      <td className="mono">{iface.path}</td>
                      <td className="mono">
                        {iface.vid}:{iface.pid}
                      </td>
                      <td>{iface.name}</td>
                      <td className="mono">{iface.usages.length > 0 ? iface.usages.join(', ') : '—'}</td>
                      <td className="mono">
                        {iface.maxIn}B / {iface.maxOut}B
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </>
  );
};
