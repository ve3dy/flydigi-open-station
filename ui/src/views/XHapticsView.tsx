import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Gauge,
  Pause,
  Play,
  Plus,
  Radio,
  Save,
  Square,
  Star,
  Trash2,
  Waves,
} from 'lucide-react';
import { api, wsUrl } from '../api/client';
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

export const XHapticsView: React.FC<XHapticsViewProps> = ({ overview, onToast }) => {
  const [status, setStatus] = useState<XHapticsStatusResponse | null>(null);
  const [profiles, setProfiles] = useState<XHapticsProfilesResponse | null>(null);
  const [config, setConfig] = useState<XHapticsConfig>(DEFAULT_CONFIG);
  const [wave, setWave] = useState<XHapticsWaveFrame | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  // New game rule form state
  const [newGameName, setNewGameName] = useState('');
  const [newGameExe, setNewGameExe] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [st, pr] = await Promise.all([api.xhapticsStatus(), api.xhapticsProfiles()]);
      setStatus(st);
      setProfiles(pr);
      setConfig(st.config);
    } catch (err) {
      onToast(
        `Failed to load X-Haptics engine state: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // WebSocket live waveform & telemetry stream
  useEffect(() => {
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
  }, []);

  const handleControl = async (
    action: 'start' | 'stop' | 'pause' | 'resume',
    modeOverride?: 'realtime-audio' | 'racing-telemetry',
  ) => {
    setBusy(true);
    try {
      const res = await api.controlXHaptics(action, modeOverride ?? config.mode);
      setStatus(res);
      setConfig(res.config);
      onToast(`X-Haptics engine: ${action.toUpperCase()}`, 'ok');
    } catch (err) {
      onToast(
        `X-Haptics ${action} failed: ${err instanceof Error ? err.message : String(err)}`,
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
        `Switched X-Haptics backend to ${mode === 'realtime-audio' ? 'Realtime Audio DSP' : 'UDP Racing Telemetry'}.`,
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
      onToast('Saved and applied X-Haptics DSP configuration.', 'ok');
    } catch (err) {
      onToast(
        `Failed to save DSP config: ${err instanceof Error ? err.message : String(err)}`,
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
      onToast(`Added game rule for ${clean}.`, 'ok');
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
      onToast('Provide both a game name and executable name.', 'warn');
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
      onToast(`Created game rule "${newGameName.trim()}".`, 'ok');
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
      onToast(`Deleted game rule "${name}".`, 'info');
    } catch (err) {
      onToast(
        `Failed to delete game rule: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const running = status?.running ?? overview?.xhaptics.running ?? false;
  const paused = status?.paused ?? overview?.xhaptics.paused ?? false;
  const stateLabel = running ? (paused ? 'PAUSED' : 'RUNNING') : 'STOPPED';
  const stateChip = running ? (paused ? 'chip-warn' : 'chip-ok') : '';

  const liveRmsDb = wave?.rmsDb ?? status?.rmsDb ?? overview?.xhaptics.rmsDb ?? -60;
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Engine Control Ribbon */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <Waves size={15} />
            <span className="panel-title">X-Haptics DSP Engine</span>
            <span className="panel-code">
              {status?.backendTool || 'PipeWire / PulseAudio'} · WS{' '}
              {wsConnected ? 'LIVE' : 'RECONNECTING'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={`chip ${stateChip}`}>{stateLabel}</span>

            <div className="seg">
              <button
                type="button"
                className={`seg-btn ${config.mode === 'realtime-audio' ? 'active' : ''}`}
                onClick={() => void handleModeSwitch('realtime-audio')}
              >
                Realtime Audio DSP
              </button>
              <button
                type="button"
                className={`seg-btn ${config.mode === 'racing-telemetry' ? 'active' : ''}`}
                onClick={() => void handleModeSwitch('racing-telemetry')}
              >
                UDP Racing Telemetry (:{config.udpPort})
              </button>
            </div>

            {!running ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleControl('start')}
                disabled={busy}
              >
                <Play size={12} /> Start
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleControl(paused ? 'resume' : 'pause')}
                  disabled={busy}
                >
                  {paused ? <Play size={12} /> : <Pause size={12} />}
                  {paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void handleControl('stop')}
                  disabled={busy}
                >
                  <Square size={12} /> Stop
                </button>
              </>
            )}
          </div>
        </div>

        <div className="stat-strip">
          <div className="stat-cell">
            <div className="stat-label">Active Game</div>
            <div className="stat-value" style={{ fontSize: 14 }}>
              {status?.activeGame ?? 'Global Default'}
            </div>
            <div className="stat-sub">
              Auto-switch {config.autoSwitchGame ? 'ON' : 'OFF'}
            </div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Input RMS Level</div>
            <div className="stat-value mono num" style={{ fontSize: 15 }}>
              {liveRmsDb.toFixed(1)} dB
            </div>
            <div className="stat-sub">Audio / Telemetry Envelope</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Haptic Packet Rate</div>
            <div className="stat-value mono num" style={{ fontSize: 15 }}>
              {status?.packetsPerSec ?? overview?.xhaptics.packetsPerSec ?? 0} Hz
            </div>
            <div className="stat-sub">
              Total {(status?.packetsSent ?? 0).toLocaleString()} pkts
            </div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Audio Capture Backend</div>
            <div className="stat-value" style={{ fontSize: 14 }}>
              {status?.backendAvailable ? status.backendTool || 'Ready' : 'Unavailable'}
            </div>
            <div className="stat-sub">
              {status?.audioSources.length ?? 0} monitor source(s)
            </div>
          </div>
        </div>

        {status?.lastError && (
          <div className="panel-body tight">
            <div className="banner error">{status.lastError}</div>
          </div>
        )}
      </section>

      <div className="grid-split">
        {/* Left: DSP Profile Rack */}
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <Radio size={14} />
              <span className="panel-title">DSP Profile Rack</span>
              <span className="panel-code">Flydigi JSON Presets</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleSaveConfig()}
              disabled={busy}
            >
              <Save size={12} /> Save &amp; Apply DSP Config
            </button>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label className="field-label">Audio Monitor Source (PipeWire / PulseAudio)</label>
              <select
                value={config.audioSource}
                onChange={(e) => setConfig((prev) => ({ ...prev, audioSource: e.target.value }))}
              >
                <option value="">System Default Monitor</option>
                {(status?.audioSources ?? []).map((src) => (
                  <option key={src.name} value={src.name}>
                    {src.description || src.name} [{src.state}]
                    {src.isDefault ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="field-label">Game Profile Preset</label>
                <select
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
              <div className="field">
                <label className="field-label">AutoGain Preset</label>
                <select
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
              <div className="field">
                <label className="field-label">Fusion DSP Preset</label>
                <select
                  value={config.fusionPreset}
                  onChange={(e) => setConfig((prev) => ({ ...prev, fusionPreset: e.target.value }))}
                >
                  {(profiles?.fusionDsp ?? [config.fusionPreset]).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Grip DSP Preset</label>
                <select
                  value={config.gripPreset}
                  onChange={(e) => setConfig((prev) => ({ ...prev, gripPreset: e.target.value }))}
                >
                  {(profiles?.gripDsp ?? [config.gripPreset]).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Trigger DSP Preset</label>
                <select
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
              <div className="field">
                <label className="field-label">Voice VAD Suppression</label>
                <select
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

            {/* Gain Sliders */}
            <div
              style={{
                borderTop: '1px solid var(--rule-subtle)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {(
                [
                  { key: 'masterGain', label: 'Master Gain' },
                  { key: 'gripGain', label: 'Grip Motor Gain' },
                  { key: 'triggerGain', label: 'Trigger VCM Gain' },
                ] as const
              ).map(({ key, label }) => (
                <div className="field" key={key}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                    <span className="field-label">{label}</span>
                    <span className="mono num" style={{ fontSize: 11.5, fontWeight: 600 }}>
                      {config[key]}%{' '}
                      <span style={{ fontWeight: 400, color: 'var(--ink-faint)', fontSize: 10 }}>
                        ({(config[key] / 100).toFixed(2)}× · 0–200%)
                      </span>
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={1}
                    value={config[key]}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                  />
                </div>
              ))}
            </div>

            {/* Racing UDP Settings */}
            <div
              className="grid-2"
              style={{ borderTop: '1px solid var(--rule-subtle)', paddingTop: 10 }}
            >
              <div className="field">
                <label className="field-label">UDP Telemetry Port</label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={config.udpPort}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      udpPort: Number(e.target.value) || 5300,
                    }))
                  }
                />
              </div>
              <div className="field">
                <label className="field-label">Racing Telemetry Style</label>
                <select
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
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Auto-Switch Profile by Linux /proc Process</div>
                <div className="field-hint">
                  Automatically activate matching game rules when Proton/native games launch.
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={config.autoSwitchGame}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, autoSwitchGame: e.target.checked }))
                  }
                />
                <span className="switch-track" />
              </label>
            </div>
          </div>
        </section>

        {/* Right: Live Oscilloscope Deck + Racing Readout */}
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <Activity size={14} />
              <span className="panel-title">Live Oscilloscope Deck</span>
              <span className="panel-code">5-CHANNEL REALTIME DSP</span>
            </div>
            <span className="mono num" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              RMS {liveRmsDb.toFixed(1)} dB
            </span>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {config.mode === 'racing-telemetry' && (
              <div
                className="stat-strip"
                style={{
                  border: '1px solid var(--rule)',
                  borderRadius: 2,
                  marginBottom: 4,
                  background: 'var(--surface-subtle)',
                }}
              >
                <div className="stat-cell">
                  <div className="stat-label">
                    <Gauge size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
                    Speed
                  </div>
                  <div className="stat-value mono num" style={{ fontSize: 15 }}>
                    {racingSpeed.toFixed(0)} km/h
                  </div>
                </div>
                <div className="stat-cell">
                  <div className="stat-label">Engine RPM</div>
                  <div className="stat-value mono num" style={{ fontSize: 15 }}>
                    {racingRpm.toFixed(0)}
                  </div>
                  <div className="stat-sub">Max {racingMaxRpm.toFixed(0)}</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-label">Gear</div>
                  <div className="stat-value mono num" style={{ fontSize: 15 }}>
                    {racingGear === 0 ? 'N' : racingGear < 0 ? 'R' : `G${racingGear}`}
                  </div>
                </div>
                <div className="stat-cell">
                  <div className="stat-label">Tire Slip</div>
                  <div className="stat-value mono num" style={{ fontSize: 15 }}>
                    {(racingSlip * 100).toFixed(1)}%
                  </div>
                  <div className="stat-sub">
                    {status?.telemetryConnected ? 'UDP LOCKED' : 'WAITING UDP'}
                  </div>
                </div>
              </div>
            )}

            <WaveOscilloscope
              label="AUDIO INPUT MONITOR"
              samples={wave?.audioIn ?? []}
              color="#1d4ed8"
              height={62}
            />
            <div className="grid-2">
              <WaveOscilloscope
                label="GRIP MOTOR LEFT"
                samples={wave?.gripLeftOut ?? []}
                color="#047857"
                height={58}
              />
              <WaveOscilloscope
                label="GRIP MOTOR RIGHT"
                samples={wave?.gripRightOut ?? []}
                color="#0d9488"
                height={58}
              />
            </div>
            <div className="grid-2">
              <WaveOscilloscope
                label="TRIGGER VCM LEFT"
                samples={wave?.triggerLeftOut ?? []}
                color="#b23b12"
                height={58}
              />
              <WaveOscilloscope
                label="TRIGGER VCM RIGHT"
                samples={wave?.triggerRightOut ?? []}
                color="#b45309"
                height={58}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Linux /proc Game Detector & Custom Game Catalog */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-title">Linux /proc Game Detector &amp; Custom Game Catalog</span>
            <span className="panel-code">
              {status?.detectedProcesses.length ?? 0} DETECTED · {profiles?.games.length ?? 0} RULES
            </span>
          </div>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Detected running processes */}
          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              Running Linux / Proton Processes Detected via /proc
            </div>
            {status && status.detectedProcesses.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {status.detectedProcesses.map((proc) => (
                  <button
                    key={proc}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleAddProcessRule(proc)}
                    title={`Create X-Haptics rule for ${proc}`}
                  >
                    <Plus size={11} />
                    <span className="mono">{proc}</span>
                    <span style={{ color: 'var(--cobalt)', fontSize: 10 }}>+ Add Game Rule</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="field-hint">
                No game executables currently detected in /proc. Launch a native or Proton game or
                add one manually below.
              </div>
            )}
          </div>

          {/* Manual add rule form */}
          <form
            onSubmit={(e) => void handleCreateCustomRule(e)}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'flex-end',
              padding: '8px 10px',
              background: 'var(--surface-subtle)',
              border: '1px solid var(--rule)',
              borderRadius: 2,
            }}
          >
            <div className="field" style={{ flex: '1 1 180px' }}>
              <label className="field-hint">Game Title</label>
              <input
                type="text"
                placeholder="e.g. Cyberpunk 2077"
                value={newGameName}
                onChange={(e) => setNewGameName(e.target.value)}
              />
            </div>
            <div className="field" style={{ flex: '1 1 180px' }}>
              <label className="field-hint">Process / Executable</label>
              <input
                type="text"
                placeholder="e.g. Cyberpunk2077.exe"
                value={newGameExe}
                onChange={(e) => setNewGameExe(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={12} /> Add Game Rule
            </button>
          </form>

          {/* Configured Games Table */}
          <div style={{ overflowX: 'auto' }}>
            <table className="spec-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>Fav</th>
                  <th>Game</th>
                  <th>Executable</th>
                  <th>Game Profile</th>
                  <th>Grip DSP</th>
                  <th>Trigger DSP</th>
                  <th style={{ width: 70 }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {(profiles?.games ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--ink-faint)', textAlign: 'center' }}>
                      No custom game rules configured yet.
                    </td>
                  </tr>
                ) : (
                  (profiles?.games ?? []).map((game) => (
                    <tr key={game.id}>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            padding: '2px 5px',
                            color: game.favorite ? '#b45309' : 'var(--ink-faint)',
                          }}
                          onClick={() =>
                            void handleUpdateGameRule(game, { favorite: !game.favorite })
                          }
                          title="Toggle favorite"
                        >
                          <Star
                            size={12}
                            fill={game.favorite ? '#f59e0b' : 'none'}
                          />
                        </button>
                      </td>
                      <td style={{ fontWeight: 600 }}>{game.name}</td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {game.executable}
                      </td>
                      <td>
                        <select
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
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleDeleteGameRule(game.id, game.name)}
                          title="Delete game rule"
                        >
                          <Trash2 size={12} />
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
