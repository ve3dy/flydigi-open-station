import React, { useCallback, useEffect, useState } from 'react';
import {
  FloppyDisk,
  Gauge,
  Pause,
  Play,
  Plus,
  Pulse,
  Square,
  Star,
  Trash,
  Waves,
} from '@phosphor-icons/react';
import { api, isWebHidOverview, wsUrl } from '../api/client';
import { CompanionPrompt } from '../components/CompanionPrompt';
import { SettingRowGlyph } from '../components/FeatureGlyphs';
import { HapticsEngineGlyph } from '../components/HardwareGlyphs';
import { WaveOscilloscope } from '../components/WaveOscilloscope';
import type {
  StationOverview,
  XHapticsConfig,
  XHapticsGameRule,
  XHapticsProfilesResponse,
  XHapticsStatusResponse,
  XHapticsWaveFrame,
} from '../types/api';

interface XHapticsViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onOpenCompanionSetup?: (reason?: string) => void;
}

const DEFAULT_CONFIG: XHapticsConfig = {
  mode: 'realtime-audio',
  audioSource: '',
  gameProfile: 'Default',
  autoGainPreset: 'Default',
  fusionPreset: 'Default',
  gripPreset: 'Default',
  triggerPreset: 'Default',
  voiceVadPreset: 'Default',
  masterGain: 100,
  gripGain: 100,
  triggerGain: 100,
  udpPort: 5300,
  racingStyle: 'balanced',
  autoSwitchGame: true,
};

function isNumberArray(val: unknown): val is number[] {
  return Array.isArray(val) && val.every((n) => typeof n === 'number');
}

function parseWaveFrame(raw: unknown): XHapticsWaveFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  if (!('audioIn' in raw) || !isNumberArray(raw.audioIn)) return null;
  if (!('gripLeftOut' in raw) || !isNumberArray(raw.gripLeftOut)) return null;
  if (!('gripRightOut' in raw) || !isNumberArray(raw.gripRightOut)) return null;
  if (!('triggerLeftOut' in raw) || !isNumberArray(raw.triggerLeftOut)) return null;
  if (!('triggerRightOut' in raw) || !isNumberArray(raw.triggerRightOut)) return null;

  const ts = 'ts' in raw && typeof raw.ts === 'number' ? raw.ts : Date.now();
  const rmsDb = 'rmsDb' in raw && typeof raw.rmsDb === 'number' ? raw.rmsDb : -60;

  let telemetry: XHapticsWaveFrame['telemetry'] = undefined;
  if ('telemetry' in raw && typeof raw.telemetry === 'object' && raw.telemetry !== null) {
    const t = raw.telemetry;
    if (
      'speedKmh' in t &&
      typeof t.speedKmh === 'number' &&
      'rpm' in t &&
      typeof t.rpm === 'number' &&
      'maxRpm' in t &&
      typeof t.maxRpm === 'number' &&
      'gear' in t &&
      typeof t.gear === 'number' &&
      'slip' in t &&
      typeof t.slip === 'number' &&
      'surface' in t &&
      typeof t.surface === 'number'
    ) {
      telemetry = {
        speedKmh: t.speedKmh,
        rpm: t.rpm,
        maxRpm: t.maxRpm,
        gear: t.gear,
        slip: t.slip,
        surface: t.surface,
      };
    }
  }

  return {
    ts,
    rmsDb,
    audioIn: raw.audioIn,
    gripLeftOut: raw.gripLeftOut,
    gripRightOut: raw.gripRightOut,
    triggerLeftOut: raw.triggerLeftOut,
    triggerRightOut: raw.triggerRightOut,
    telemetry,
  };
}

export const XHapticsView: React.FC<XHapticsViewProps> = ({
  overview,
  onToast,
  onOpenCompanionSetup,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const [status, setStatus] = useState<XHapticsStatusResponse | null>(null);
  const [profiles, setProfiles] = useState<XHapticsProfilesResponse | null>(null);
  const [config, setConfig] = useState<XHapticsConfig>(DEFAULT_CONFIG);
  const [wave, setWave] = useState<XHapticsWaveFrame | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  const [newGameName, setNewGameName] = useState('');
  const [newGameExe, setNewGameExe] = useState('');

  const loadAll = useCallback(async () => {
    if (isWebHid) return;
    try {
      const [st, pr] = await Promise.all([api.xhapticsStatus(), api.xhapticsProfiles()]);
      setStatus(st);
      setProfiles(pr);
      setConfig(st.config);
    } catch (err) {
      onToast(
        `Failed to load Audio Haptics state: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  }, [isWebHid, onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // WebSocket live waveform & telemetry stream
  useEffect(() => {
    if (isWebHid) return;
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (!active) return;
      try {
        ws = new WebSocket(wsUrl('/api/station/xhaptics/stream'));
        ws.onopen = () => {
          if (active) setWsConnected(true);
        };
        ws.onmessage = (ev) => {
          if (!active || typeof ev.data !== 'string') return;
          try {
            const parsed: unknown = JSON.parse(ev.data);
            const frame = parseWaveFrame(parsed);
            if (frame) setWave(frame);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          if (!active) return;
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 2000);
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        if (active) {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      }
    };

    connect();
    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [isWebHid]);

  const handleControl = async (
    action: 'start' | 'stop' | 'pause' | 'resume',
    modeOverride?: 'realtime-audio' | 'racing-telemetry',
  ) => {
    setBusy(true);
    try {
      const res = await api.controlXHaptics(action, modeOverride ?? config.mode);
      setStatus(res);
      setConfig(res.config);
      const label =
        action === 'start'
          ? 'started'
          : action === 'stop'
            ? 'stopped'
            : action === 'pause'
              ? 'paused'
              : 'resumed';
      onToast(`Audio Haptics ${label}.`, 'ok');
    } catch (err) {
      onToast(
        `Failed to ${action} Audio Haptics: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleModeSwitch = async (mode: 'realtime-audio' | 'racing-telemetry') => {
    const next = { ...config, mode };
    setConfig(next);
    try {
      const res = await api.putXHapticsConfig({ mode });
      setStatus(res);
      setConfig(res.config);
      onToast(
        `Switched to ${mode === 'realtime-audio' ? 'Audio DSP' : 'Racing Telemetry'}.`,
        'info',
      );
    } catch (err) {
      onToast(
        `Mode switch failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleSaveConfig = async () => {
    setBusy(true);
    try {
      const res = await api.putXHapticsConfig(config);
      setStatus(res);
      setConfig(res.config);
      onToast('Audio Haptics settings applied.', 'ok');
    } catch (err) {
      onToast(
        `Failed to save settings: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddProcessRule = async (procName: string) => {
    const clean = procName.trim();
    if (!clean) return;
    const prettyName = clean.replace(/\.exe$/i, '');
    try {
      const res = await api.upsertXHapticsGame({
        name: prettyName,
        executable: clean,
        gameProfile: config.gameProfile,
        gripPreset: config.gripPreset,
        triggerPreset: config.triggerPreset,
        fusionPreset: config.fusionPreset,
        autoGainPreset: config.autoGainPreset,
        favorite: false,
      });
      setProfiles((prev) => (prev ? { ...prev, games: res.games } : prev));
      onToast(`Added auto-switch rule for ${prettyName}.`, 'ok');
    } catch (err) {
      onToast(
        `Failed to add game rule: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleCreateCustomRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGameName.trim() || !newGameExe.trim()) {
      onToast('Provide both a game title and executable name.', 'warn');
      return;
    }
    try {
      const res = await api.upsertXHapticsGame({
        name: newGameName.trim(),
        executable: newGameExe.trim(),
        gameProfile: config.gameProfile,
        gripPreset: config.gripPreset,
        triggerPreset: config.triggerPreset,
        fusionPreset: config.fusionPreset,
        autoGainPreset: config.autoGainPreset,
        favorite: false,
      });
      setProfiles((prev) => (prev ? { ...prev, games: res.games } : prev));
      setNewGameName('');
      setNewGameExe('');
      onToast(`Added auto-switch rule for "${newGameName.trim()}".`, 'ok');
    } catch (err) {
      onToast(
        `Failed to save game rule: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleUpdateGameRule = async (rule: XHapticsGameRule, patch: Partial<XHapticsGameRule>) => {
    try {
      const res = await api.upsertXHapticsGame({ ...rule, ...patch });
      setProfiles((prev) => (prev ? { ...prev, games: res.games } : prev));
    } catch (err) {
      onToast(
        `Failed to update game rule: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleDeleteGameRule = async (id: string, name: string) => {
    try {
      await api.deleteXHapticsGame(id);
      setProfiles((prev) =>
        prev ? { ...prev, games: prev.games.filter((g) => g.id !== id) } : prev,
      );
      onToast(`Removed rule for "${name}".`, 'info');
    } catch (err) {
      onToast(
        `Failed to remove game rule: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const running = status?.running ?? overview?.xhaptics?.running ?? false;
  const paused = status?.paused ?? overview?.xhaptics?.paused ?? false;
  const stateLabel = running ? (paused ? 'Paused' : 'Running') : 'Stopped';
  const stateChip = running ? (paused ? 'chip-warn' : 'chip-ok') : '';

  const liveRmsDb = wave?.rmsDb ?? status?.rmsDb ?? overview?.xhaptics?.rmsDb ?? -60;
  const packetRate = status?.packetsPerSec ?? overview?.xhaptics?.packetsPerSec ?? 0;
  const racingStyles =
    profiles && profiles.racingStyles.length > 0
      ? profiles.racingStyles
      : ['balanced', 'enhanced', 'custom'];

  const racingSpeed = wave?.telemetry?.speedKmh ?? status?.telemetrySpeedKmh ?? 0;
  const racingRpm = wave?.telemetry?.rpm ?? status?.telemetryRpm ?? 0;
  const racingMaxRpm = wave?.telemetry?.maxRpm ?? 8000;
  const racingGear = wave?.telemetry?.gear ?? status?.telemetryGear ?? 0;
  const racingSlip = wave?.telemetry?.slip ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {isWebHid && (
        <CompanionPrompt
          variant="inline"
          title="Local companion required for X-Haptics"
          description="Install the local companion to capture system audio and UDP racing telemetry for live grip and trigger feedback."
          onInstallCompanion={() =>
            onOpenCompanionSetup?.(
              'Capture system audio and UDP racing telemetry for live X-Haptics feedback',
            )
          }
        />
      )}
      {/* Top Status & Control Header */}
      <section className="studio-surface" style={{ gap: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 'var(--radius-sm)',
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Waves size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2 className="studio-section-title">Audio Haptics</h2>
                <span className={`chip ${stateChip}`}>
                  <HapticsEngineGlyph
                    state={running ? (paused ? 'paused' : 'running') : 'stopped'}
                    size={14}
                  />
                  {stateLabel}
                </span>
              </div>
              <p className="studio-section-sub">
                Convert live game audio or racing telemetry into tactile grip and trigger feedback
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="seg" role="group" aria-label="Haptics engine mode">
              <button
                type="button"
                className={`seg-btn ${config.mode === 'realtime-audio' ? 'active' : ''}`}
                onClick={() => void handleModeSwitch('realtime-audio')}
                disabled={isWebHid}
              >
                Audio DSP
              </button>
              <button
                type="button"
                className={`seg-btn ${config.mode === 'racing-telemetry' ? 'active' : ''}`}
                onClick={() => void handleModeSwitch('racing-telemetry')}
                disabled={isWebHid}
              >
                Racing Telemetry
              </button>
            </div>

            {!running ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleControl('start')}
                disabled={busy || isWebHid}
              >
                <Play size={14} />
                Start
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleControl(paused ? 'resume' : 'pause')}
                  disabled={busy || isWebHid}
                >
                  {paused ? <Play size={14} /> : <Pause size={14} />}
                  {paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void handleControl('stop')}
                  disabled={busy || isWebHid}
                >
                  <Square size={14} />
                  Stop
                </button>
              </>
            )}
          </div>
        </div>

        {/* Clean Inline Live Metrics */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 24,
            flexWrap: 'wrap',
            paddingTop: 14,
            borderTop: '1px solid var(--border-subtle)',
            fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ color: 'var(--ink-muted)' }}>Active Game</span>
            <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
              {status?.activeGame ?? 'Global Default'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ color: 'var(--ink-muted)' }}>Input RMS</span>
            <span className="mono num" style={{ fontWeight: 600, color: 'var(--ink)' }}>
              {liveRmsDb.toFixed(1)} dB
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ color: 'var(--ink-muted)' }}>Packet Rate</span>
            <span className="mono num" style={{ fontWeight: 600, color: 'var(--ink)' }}>
              {packetRate} Hz
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ color: 'var(--ink-muted)' }}>Audio Engine</span>
            <span style={{ fontWeight: 500, color: 'var(--ink-secondary)' }}>
              {status?.backendAvailable ? status.backendTool || 'Ready' : 'Unavailable'}
            </span>
          </div>
        </div>

        {status?.lastError && (
          <div className="banner err" role="alert">
            {status.lastError}
          </div>
        )}
      </section>

      {/* Main 2-Column Studio: Left Settings, Right Oscilloscope Deck */}
      <div className="studio-split">
        {/* Left Column: Audio Source, Presets, Gains & Auto-Switch */}
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h3 className="studio-section-title">Sound &amp; Feel</h3>
              <p className="studio-section-sub">
                Select your audio source, haptic presets, and motor output balance
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleSaveConfig()}
              disabled={busy}
            >
              <FloppyDisk size={14} />
              Apply Settings
            </button>
          </div>

          <div className="studio-surface">
            <div className="setting-list">
              {/* Audio Source */}
              <div className="setting-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="audio_source" size={16} />
                  </span>
                  <div className="setting-info">
                    <label className="setting-label" htmlFor="xh-audio-source">
                      Audio Source
                    </label>
                    <span className="setting-desc">Monitor output used for real-time audio haptics</span>
                  </div>
                </div>
                <select
                  id="xh-audio-source"
                  style={{ minWidth: 210, maxWidth: 260 }}
                  value={config.audioSource}
                  onChange={(e) => setConfig((prev) => ({ ...prev, audioSource: e.target.value }))}
                >
                  <option value="">System Default</option>
                  {(status?.audioSources ?? []).map((src) => (
                    <option key={src.name} value={src.name}>
                      {src.description || src.name}
                      {src.isDefault ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Game Profile */}
              <div className="setting-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="game_profile" size={16} />
                  </span>
                  <div className="setting-info">
                    <label className="setting-label" htmlFor="xh-game-profile">
                      Game Profile
                    </label>
                    <span className="setting-desc">Curated acoustic curve tuned for genre dynamics</span>
                  </div>
                </div>
                <select
                  id="xh-game-profile"
                  style={{ minWidth: 190 }}
                  value={config.gameProfile}
                  onChange={(e) => setConfig((prev) => ({ ...prev, gameProfile: e.target.value }))}
                >
                  {(profiles?.gameProfiles ?? [config.gameProfile]).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              {/* DSP Presets */}
              <div
                className="setting-row"
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
              >
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="dsp_preset" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">DSP Presets</span>
                    <span className="setting-desc">
                      Fine-tune automatic gain, grip/trigger filtering, and voice suppression
                    </span>
                  </div>
                </div>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <label className="field-hint" htmlFor="xh-autogain">
                      Auto Gain
                    </label>
                    <select
                      id="xh-autogain"
                      value={config.autoGainPreset}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, autoGainPreset: e.target.value }))
                      }
                    >
                      {(profiles?.autoGain ?? [config.autoGainPreset]).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <label className="field-hint" htmlFor="xh-fusion">
                      Fusion Mix
                    </label>
                    <select
                      id="xh-fusion"
                      value={config.fusionPreset}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, fusionPreset: e.target.value }))
                      }
                    >
                      {(profiles?.fusionDsp ?? [config.fusionPreset]).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <label className="field-hint" htmlFor="xh-grip-dsp">
                      Grip Preset
                    </label>
                    <select
                      id="xh-grip-dsp"
                      value={config.gripPreset}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, gripPreset: e.target.value }))
                      }
                    >
                      {(profiles?.gripDsp ?? [config.gripPreset]).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <label className="field-hint" htmlFor="xh-trigger-dsp">
                      Trigger Preset
                    </label>
                    <select
                      id="xh-trigger-dsp"
                      value={config.triggerPreset}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, triggerPreset: e.target.value }))
                      }
                    >
                      {(profiles?.triggerDsp ?? [config.triggerPreset]).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, gridColumn: '1 / -1' }}>
                    <label className="field-hint" htmlFor="xh-voice-vad">
                      Voice Filter
                    </label>
                    <select
                      id="xh-voice-vad"
                      value={config.voiceVadPreset}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, voiceVadPreset: e.target.value }))
                      }
                    >
                      {(profiles?.voiceVad ?? [config.voiceVadPreset]).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Master / Grip / Trigger Gain Sliders */}
              {(
                [
                  {
                    key: 'masterGain',
                    label: 'Master Gain',
                    desc: 'Overall haptic output scaling (0–200%)',
                  },
                  {
                    key: 'gripGain',
                    label: 'Grip Gain',
                    desc: 'Left and right handle motor strength',
                  },
                  {
                    key: 'triggerGain',
                    label: 'Trigger Gain',
                    desc: 'Left and right trigger actuator strength',
                  },
                ] as const
              ).map(({ key, label, desc }) => (
                <div className="setting-row" key={key}>
                  <div className="setting-info">
                    <span className="setting-label">{label}</span>
                    <span className="setting-desc">{desc}</span>
                  </div>
                  <div className="field-slider-wrap">
                    <input
                      type="range"
                      aria-label={label}
                      min={0}
                      max={200}
                      step={1}
                      value={config[key]}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                      }
                    />
                    <span
                      className="mono num"
                      style={{ fontSize: 12.5, fontWeight: 600, minWidth: 46, textAlign: 'end' }}
                    >
                      {config[key]}%
                    </span>
                  </div>
                </div>
              ))}

              {/* Racing Telemetry Settings */}
              <div className="setting-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="telemetry_udp" size={16} />
                  </span>
                  <div className="setting-info">
                    <label className="setting-label" htmlFor="xh-udp-port">
                      Telemetry Port
                    </label>
                    <span className="setting-desc">UDP port for supported racing simulators</span>
                  </div>
                </div>
                <input
                  id="xh-udp-port"
                  type="number"
                  min={1024}
                  max={65535}
                  style={{ width: 120 }}
                  value={config.udpPort}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      udpPort: Number(e.target.value) || 5300,
                    }))
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <label className="setting-label" htmlFor="xh-racing-style">
                    Racing Feel
                  </label>
                  <span className="setting-desc">Road surface, RPM, and tire slip response profile</span>
                </div>
                <select
                  id="xh-racing-style"
                  style={{ minWidth: 160 }}
                  value={config.racingStyle}
                  onChange={(e) => setConfig((prev) => ({ ...prev, racingStyle: e.target.value }))}
                >
                  {racingStyles.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              {/* Auto-Switch Toggle */}
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${config.autoSwitchGame ? 'accent' : ''}`}>
                    <SettingRowGlyph kind="auto_switch" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Auto-Switch Game Profiles</span>
                    <span className="setting-desc">
                      Automatically load matching rules when native or Proton games launch
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.autoSwitchGame}
                  aria-label="Auto-Switch Game Profiles"
                  className="switch"
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, autoSwitchGame: !prev.autoSwitchGame }))
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* Right Column: 5-Channel Live Oscilloscope Deck */}
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h3 className="studio-section-title">Live Oscilloscope Deck</h3>
              <p className="studio-section-sub">
                Real-time audio envelope and 4-motor haptic response
              </p>
            </div>
            <span className={`chip ${wsConnected ? 'chip-cobalt' : ''}`}>
              <Pulse size={14} />
              {wsConnected ? 'Live Stream' : 'Reconnecting'}
            </span>
          </div>

          <div className="studio-surface" style={{ gap: 14 }}>
            {config.mode === 'racing-telemetry' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-well)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Gauge size={14} />
                    Speed
                  </div>
                  <div className="mono num" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                    {racingSpeed.toFixed(0)} km/h
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>RPM</div>
                  <div className="mono num" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                    {racingRpm.toFixed(0)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                    Max {racingMaxRpm.toFixed(0)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Gear</div>
                  <div className="mono num" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                    {racingGear === 0 ? 'N' : racingGear < 0 ? 'R' : `G${racingGear}`}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Tire Slip</div>
                  <div className="mono num" style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                    {(racingSlip * 100).toFixed(1)}%
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                    {status?.telemetryConnected ? 'Connected' : 'Waiting'}
                  </div>
                </div>
              </div>
            )}

            <WaveOscilloscope
              label="Audio Input"
              samples={wave?.audioIn ?? []}
              color="var(--accent)"
              height={68}
            />

            <div className="grid-2" style={{ gap: 12 }}>
              <WaveOscilloscope
                label="Left Grip"
                samples={wave?.gripLeftOut ?? []}
                color="#f59e0b"
                height={62}
              />
              <WaveOscilloscope
                label="Right Grip"
                samples={wave?.gripRightOut ?? []}
                color="#22c55e"
                height={62}
              />
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <WaveOscilloscope
                label="Left Trigger"
                samples={wave?.triggerLeftOut ?? []}
                color="#38bdf8"
                height={62}
              />
              <WaveOscilloscope
                label="Right Trigger"
                samples={wave?.triggerRightOut ?? []}
                color="#f43f5e"
                height={62}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Auto-Switch Game Rules */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h3 className="studio-section-title">Auto-Switch Rules</h3>
            <p className="studio-section-sub">
              Assign dedicated haptic presets to specific games as they launch
            </p>
          </div>
          <span className="chip mono num">
            {status?.detectedProcesses.length ?? 0} running · {profiles?.games.length ?? 0} rules
          </span>
        </div>

        <div className="studio-surface" style={{ gap: 18 }}>
          {/* Detected running games */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="setting-label" style={{ fontSize: 13 }}>
              Detected Running Games
            </span>
            {status && status.detectedProcesses.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {status.detectedProcesses.map((proc) => (
                  <button
                    key={proc}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleAddProcessRule(proc)}
                    title={`Add auto-switch rule for ${proc}`}
                  >
                    <Plus size={14} style={{ color: 'var(--accent)' }} />
                    <span className="mono">{proc}</span>
                  </button>
                ))}
              </div>
            ) : (
              <span className="setting-desc">
                No running games detected right now. Launch a game or add a rule manually below.
              </span>
            )}
          </div>

          {/* Add custom rule */}
          <form
            onSubmit={(e) => void handleCreateCustomRule(e)}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              alignItems: 'flex-end',
              padding: '14px 16px',
              background: 'var(--bg-well)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 200px' }}>
              <label className="field-hint" htmlFor="xh-new-game-name">
                Game Title
              </label>
              <input
                id="xh-new-game-name"
                type="text"
                placeholder="e.g. Cyberpunk 2077"
                value={newGameName}
                onChange={(e) => setNewGameName(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 200px' }}>
              <label className="field-hint" htmlFor="xh-new-game-exe">
                Executable
              </label>
              <input
                id="xh-new-game-exe"
                type="text"
                placeholder="e.g. Cyberpunk2077.exe"
                value={newGameExe}
                onChange={(e) => setNewGameExe(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={14} />
              Add Rule
            </button>
          </form>

          {/* Configured Games Table */}
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>Fav</th>
                  <th>Game</th>
                  <th>Executable</th>
                  <th>Game Profile</th>
                  <th>Grip Preset</th>
                  <th>Trigger Preset</th>
                  <th style={{ width: 64 }}></th>
                </tr>
              </thead>
              <tbody>
                {(profiles?.games ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--ink-faint)', textAlign: 'center', padding: 24 }}>
                      No game auto-switch rules configured yet.
                    </td>
                  </tr>
                ) : (
                  (profiles?.games ?? []).map((game) => (
                    <tr key={game.id}>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{
                            padding: '4px 6px',
                            color: game.favorite ? 'var(--secondary)' : 'var(--ink-faint)',
                          }}
                          onClick={() =>
                            void handleUpdateGameRule(game, { favorite: !game.favorite })
                          }
                          aria-label={`Toggle favorite for ${game.name}`}
                          title="Toggle favorite"
                        >
                          <Star
                            size={14}
                            weight={game.favorite ? 'fill' : 'regular'}
                          />
                        </button>
                      </td>
                      <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{game.name}</td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {game.executable}
                      </td>
                      <td>
                        <select
                          aria-label={`Game profile for ${game.name}`}
                          value={game.gameProfile}
                          onChange={(e) =>
                            void handleUpdateGameRule(game, { gameProfile: e.target.value })
                          }
                        >
                          {(profiles?.gameProfiles ?? [game.gameProfile]).map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          aria-label={`Grip preset for ${game.name}`}
                          value={game.gripPreset}
                          onChange={(e) =>
                            void handleUpdateGameRule(game, { gripPreset: e.target.value })
                          }
                        >
                          {(profiles?.gripDsp ?? [game.gripPreset]).map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          aria-label={`Trigger preset for ${game.name}`}
                          value={game.triggerPreset}
                          onChange={(e) =>
                            void handleUpdateGameRule(game, { triggerPreset: e.target.value })
                          }
                        >
                          {(profiles?.triggerDsp ?? [game.triggerPreset]).map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '5px 8px', color: 'var(--err)' }}
                          onClick={() => void handleDeleteGameRule(game.id, game.name)}
                          aria-label={`Delete rule for ${game.name}`}
                          title="Delete game rule"
                        >
                          <Trash size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
