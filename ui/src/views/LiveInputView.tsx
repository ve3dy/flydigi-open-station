import React, { useEffect, useState } from 'react';
import {
  CaretDown,
  CaretRight,
  Cpu,
  PaperPlaneTilt,
  TerminalWindow,
  Vibrate,
} from '@phosphor-icons/react';
import { api, wsUrl } from '../api/client';
import { APEX6_BUTTONS } from '../data/hardware';
import type { LiveInputFrame, RawRamDump, StationOverview } from '../types/api';

interface LiveInputViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  proMode: boolean;
}

interface Point2D {
  x: number;
  y: number;
}

const MAX_TRAIL = 24;

function parseLiveInputFrame(raw: unknown): LiveInputFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  if (!('lx' in raw) || typeof raw.lx !== 'number') return null;
  if (!('ly' in raw) || typeof raw.ly !== 'number') return null;
  if (!('rx' in raw) || typeof raw.rx !== 'number') return null;
  if (!('ry' in raw) || typeof raw.ry !== 'number') return null;

  const sourceVal = 'source' in raw ? raw.source : 'simulated';
  const source: LiveInputFrame['source'] =
    sourceVal === 'hid_ef' || sourceVal === 'evdev' || sourceVal === 'simulated'
      ? sourceVal
      : 'simulated';

  const buttons: Record<string, boolean> = {};
  if ('buttons' in raw && typeof raw.buttons === 'object' && raw.buttons !== null) {
    for (const [k, v] of Object.entries(raw.buttons)) {
      buttons[k] = Boolean(v);
    }
  }

  const parseVec3 = (v: unknown): [number, number, number] => {
    if (
      Array.isArray(v) &&
      v.length >= 3 &&
      typeof v[0] === 'number' &&
      typeof v[1] === 'number' &&
      typeof v[2] === 'number'
    ) {
      return [v[0], v[1], v[2]];
    }
    return [0, 0, 0];
  };

  const comboHistory: LiveInputFrame['comboHistory'] = [];
  if ('comboHistory' in raw && Array.isArray(raw.comboHistory)) {
    for (const item of raw.comboHistory) {
      if (
        typeof item === 'object' &&
        item !== null &&
        'combo' in item &&
        typeof item.combo === 'string' &&
        'holdMs' in item &&
        typeof item.holdMs === 'number' &&
        'at' in item &&
        typeof item.at === 'string'
      ) {
        comboHistory.push({ combo: item.combo, holdMs: item.holdMs, at: item.at });
      }
    }
  }

  return {
    ts: 'ts' in raw && typeof raw.ts === 'number' ? raw.ts : Date.now(),
    source,
    pollingHz: 'pollingHz' in raw && typeof raw.pollingHz === 'number' ? raw.pollingHz : 0,
    lx: raw.lx,
    ly: raw.ly,
    rx: raw.rx,
    ry: raw.ry,
    lt: 'lt' in raw && typeof raw.lt === 'number' ? raw.lt : 0,
    rt: 'rt' in raw && typeof raw.rt === 'number' ? raw.rt : 0,
    dpad: 'dpad' in raw && typeof raw.dpad === 'number' ? raw.dpad : 0,
    buttons,
    gyro: 'gyro' in raw ? parseVec3(raw.gyro) : [0, 0, 0],
    accel: 'accel' in raw ? parseVec3(raw.accel) : [0, 0, 0],
    comboHistory,
  };
}

const StickPlot: React.FC<{
  title: string;
  x: number;
  y: number;
  trail: Point2D[];
  accent: string;
}> = ({ title, x, y, trail, accent }) => {
  const cx = 70;
  const cy = 70;
  const r = 56;
  const px = cx + Math.max(-1, Math.min(1, x)) * r;
  const py = cy + Math.max(-1, Math.min(1, y)) * r;
  const mag = Math.min(1, Math.hypot(x, y));
  const isActive = mag > 0.05;

  const trailPoints = trail
    .map((pt) => `${(cx + pt.x * r).toFixed(1)},${(cy + pt.y * r).toFixed(1)}`)
    .join(' ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      <div className="setting-label" style={{ fontSize: 13 }}>
        {title}
      </div>
      <svg width={140} height={140} viewBox="0 0 140 140" className="blueprint-plot">
        <line x1={cx} y1={8} x2={cx} y2={132} stroke="var(--plot-grid)" strokeWidth={1} />
        <line x1={8} y1={cy} x2={132} y2={cy} stroke="var(--plot-grid)" strokeWidth={1} />
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--plot-axis)" strokeWidth={1.25} />
        <circle
          cx={cx}
          cy={cy}
          r={r * 0.5}
          fill="none"
          stroke="var(--plot-grid)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        <text
          x={cx + 3}
          y={15}
          fill="var(--plot-label)"
          fontSize={8}
          fontFamily="var(--font-mono)"
        >
          Y
        </text>
        <text
          x={124}
          y={cy - 3}
          fill="var(--plot-label)"
          fontSize={8}
          fontFamily="var(--font-mono)"
        >
          X
        </text>
        {trail.length > 1 && (
          <polyline
            points={trailPoints}
            fill="none"
            stroke={accent}
            strokeOpacity={0.38}
            strokeWidth={1.5}
          />
        )}
        <line
          x1={cx}
          y1={cy}
          x2={px}
          y2={py}
          stroke={accent}
          strokeWidth={1.5}
          strokeOpacity={0.75}
        />
        <circle
          cx={px}
          cy={py}
          r={5}
          fill={isActive ? 'var(--ok)' : accent}
          stroke="var(--plot-bg)"
          strokeWidth={1.75}
        />
      </svg>
      <div className="mono num" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
        X {x.toFixed(2)} · Y {y.toFixed(2)}
      </div>
    </div>
  );
};

const TriggerBar: React.FC<{ label: string; value: number; accent: string }> = ({
  label,
  value,
  accent,
}) => {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      <div className="setting-label" style={{ fontSize: 13 }}>
        {label}
      </div>
      <div
        style={{
          width: 30,
          height: 140,
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-well)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: `${pct}%`,
            background: accent,
            transition: 'height 40ms linear',
          }}
        />
      </div>
      <div className="mono num" style={{ fontSize: 11.5, fontWeight: 600 }}>
        {pct.toFixed(0)}%
      </div>
    </div>
  );
};

export const LiveInputView: React.FC<LiveInputViewProps> = ({ overview, onToast, proMode }) => {
  const [frame, setFrame] = useState<LiveInputFrame | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [leftTrail, setLeftTrail] = useState<Point2D[]>([]);
  const [rightTrail, setRightTrail] = useState<Point2D[]>([]);

  // Calibration state
  const [calibrating, setCalibrating] = useState<'none' | 'stick_trigger' | 'gyro'>('none');
  const [calStatus, setCalStatus] = useState<string>('Ready');
  const [calBusy, setCalBusy] = useState(false);

  // GPA6 Observation Deck (Developer Mode only)
  const [deckOpen, setDeckOpen] = useState(true);
  const [ramBlocks, setRamBlocks] = useState<RawRamDump[]>([]);
  const [loadingRam, setLoadingRam] = useState(false);
  const [cmdHex, setCmdHex] = useState('0x10');
  const [payloadHex, setPayloadHex] = useState('');
  const [allowWrite, setAllowWrite] = useState(false);
  const [rawResult, setRawResult] = useState<{
    responseHex: string;
    ok: boolean;
    note: string;
  } | null>(null);
  const [sendingRaw, setSendingRaw] = useState(false);

  // WebSocket live input stream
  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (!active) return;
      try {
        ws = new WebSocket(wsUrl('/api/station/input/stream'));
        ws.onopen = () => {
          if (active) setWsConnected(true);
        };
        ws.onmessage = (ev) => {
          if (!active || typeof ev.data !== 'string') return;
          try {
            const parsed: unknown = JSON.parse(ev.data);
            const next = parseLiveInputFrame(parsed);
            if (!next) return;
            setFrame(next);
            setLeftTrail((prev) => [...prev.slice(-(MAX_TRAIL - 1)), { x: next.lx, y: next.ly }]);
            setRightTrail((prev) => [...prev.slice(-(MAX_TRAIL - 1)), { x: next.rx, y: next.ry }]);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          if (!active) return;
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 1800);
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

  const handleStartCalibration = async (kind: 'stick_trigger' | 'gyro') => {
    setCalBusy(true);
    try {
      const res = await api.startCalibration(kind);
      setCalibrating(kind);
      setCalStatus(res.status || `Calibrating (${kind})`);
      onToast(
        kind === 'stick_trigger'
          ? 'Stick & trigger calibration started. Rotate sticks and squeeze both triggers fully.'
          : 'Motion sensor calibration started. Keep controller flat and still.',
        'info',
      );
    } catch (err) {
      onToast(
        `Failed to start calibration: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setCalBusy(false);
    }
  };

  const handleStopCalibration = async () => {
    setCalBusy(true);
    try {
      const res = await api.stopCalibration();
      setCalibrating('none');
      setCalStatus(res.status || 'Calibration saved');
      onToast('Calibration completed and saved.', 'ok');
    } catch (err) {
      onToast(
        `Failed to finish calibration: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setCalBusy(false);
    }
  };

  const handleTestRumble = async () => {
    try {
      await api.testRumble({
        leftGrip: 70,
        rightGrip: 70,
        leftTrigger: 50,
        rightTrigger: 50,
        durationMs: 350,
      });
      onToast('Sent 350 ms vibration test pulse to grips and triggers.', 'ok');
    } catch (err) {
      onToast(
        `Vibration test failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleReadRam = async () => {
    setLoadingRam(true);
    try {
      const res = await api.rawRam();
      setRamBlocks(res.blocks);
      onToast(`Read ${res.blocks.length} live GPA6 RAM block(s).`, 'ok');
    } catch (err) {
      onToast(`RAM read failed: ${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      setLoadingRam(false);
    }
  };

  const handleSendRawCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdHex.trim()) {
      onToast('Enter a command opcode hex byte.', 'warn');
      return;
    }
    setSendingRaw(true);
    try {
      const res = await api.rawCommand(cmdHex.trim(), payloadHex.trim(), allowWrite);
      setRawResult(res);
      onToast(
        res.ok ? 'Raw GPA6 command acknowledged.' : `Command returned: ${res.note}`,
        res.ok ? 'ok' : 'warn',
      );
    } catch (err) {
      onToast(`Raw command failed: ${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      setSendingRaw(false);
    }
  };

  const sourceLabel = !frame
    ? 'Waiting for input'
    : frame.source === 'hid_ef'
      ? 'Direct HID'
      : frame.source === 'evdev'
        ? 'Linux Input'
        : 'Simulated';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Top Inline Status Metrics */}
      <div className="stat-strip">
        <div className="stat-cell">
          <div className="stat-label">Polling Rate</div>
          <div className="stat-value mono num">{frame ? `${frame.pollingHz} Hz` : '0 Hz'}</div>
          <div className="stat-sub">{wsConnected ? sourceLabel : 'Reconnecting…'}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Thumbsticks</div>
          <div className="stat-value mono num" style={{ fontSize: 15 }}>
            L ({(frame?.lx ?? 0).toFixed(2)}, {(frame?.ly ?? 0).toFixed(2)})
          </div>
          <div className="stat-sub mono num">
            R ({(frame?.rx ?? 0).toFixed(2)}, {(frame?.ry ?? 0).toFixed(2)})
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Triggers (LT / RT)</div>
          <div className="stat-value mono num">
            {((frame?.lt ?? 0) * 100).toFixed(0)}% / {((frame?.rt ?? 0) * 100).toFixed(0)}%
          </div>
          <div className="stat-sub">Analog travel</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Motion Sensor</div>
          <div className="stat-value mono num" style={{ fontSize: 15 }}>
            {(frame?.gyro[0] ?? 0).toFixed(1)}, {(frame?.gyro[1] ?? 0).toFixed(1)},{' '}
            {(frame?.gyro[2] ?? 0).toFixed(1)}
          </div>
          <div className="stat-sub">deg/s (X, Y, Z)</div>
        </div>
      </div>

      {/* Live Stick, Trigger & 23-Button Monitor */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Live Input Monitor</h2>
            <p className="studio-section-sub">
              Test thumbsticks, analog triggers, and all 23 buttons including rear paddles
            </p>
          </div>
          <span className={`chip ${wsConnected && frame ? 'chip-ok' : 'chip-warn'}`}>
            <span className={`status-dot ${wsConnected && frame ? 'ok' : 'warn'}`} />
            {overview?.controller ? overview.controller.modelName : 'No Controller'} · {sourceLabel}
          </span>
        </div>

        <div className="studio-surface">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 28,
              alignItems: 'flex-start',
              justifyContent: 'space-between',
            }}
          >
            {/* Sticks & Triggers */}
            <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
              <StickPlot
                title="Left Stick"
                x={frame?.lx ?? 0}
                y={frame?.ly ?? 0}
                trail={leftTrail}
                accent="var(--accent)"
              />
              <TriggerBar label="LT" value={frame?.lt ?? 0} accent="var(--accent)" />
              <TriggerBar label="RT" value={frame?.rt ?? 0} accent="var(--secondary)" />
              <StickPlot
                title="Right Stick"
                x={frame?.rx ?? 0}
                y={frame?.ry ?? 0}
                trail={rightTrail}
                accent="var(--secondary)"
              />
            </div>

            {/* 23-Button Live Grid */}
            <div style={{ flex: '1 1 320px', minWidth: 0 }}>
              <div className="setting-label" style={{ fontSize: 13, marginBottom: 10 }}>
                23-Button State Grid
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(70px, 1fr))',
                  gap: 7,
                }}
              >
                {APEX6_BUTTONS.map((btn) => {
                  const pressed = Boolean(frame?.buttons[btn.id]);
                  return (
                    <div
                      key={btn.id}
                      className="mono"
                      style={{
                        padding: '8px 6px',
                        textAlign: 'center',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: 11.5,
                        fontWeight: 600,
                        border: pressed
                          ? '1px solid var(--ok)'
                          : btn.group === 'paddle'
                            ? '1px dashed var(--border-strong)'
                            : '1px solid var(--border-subtle)',
                        background: pressed ? 'var(--ok-soft)' : 'var(--bg-well)',
                        color: pressed ? 'var(--ok)' : 'var(--ink-secondary)',
                        transition: 'background 50ms ease, color 50ms ease, border-color 50ms ease',
                      }}
                    >
                      <div>{btn.label}</div>
                      <div style={{ fontSize: 9, opacity: 0.65 }}>{btn.group.toUpperCase()}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Calibration & Rumble Check + Recent Combos */}
      <div className="studio-split-even">
        <div
          className="studio-surface"
          style={{
            gap: 16,
            borderColor: calibrating !== 'none' ? 'var(--accent-border)' : undefined,
          }}
        >
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">Calibration &amp; Rumble Check</h2>
              <p className="studio-section-sub">
                Recenter sticks, triggers, and motion sensor or test vibration motors
              </p>
            </div>
            <span className={`chip ${calibrating !== 'none' ? 'chip-cobalt' : 'chip-ok'}`}>
              {calibrating === 'none' ? 'Ready' : 'Calibrating'}
            </span>
          </div>

          <div className="banner info">
            <span>
              {calibrating === 'stick_trigger' ? (
                <>
                  <strong>In progress:</strong> Slowly rotate both sticks in 3 full circles and
                  press LT &amp; RT all the way down 3 times, then click{' '}
                  <strong>Finish Calibration</strong>.
                </>
              ) : calibrating === 'gyro' ? (
                <>
                  <strong>In progress:</strong> Set the controller flat on a motionless surface for
                  3 seconds, then click <strong>Finish Calibration</strong>.
                </>
              ) : (
                <>
                  <strong>Status:</strong> {calStatus}. Recalibrate if you notice stick drift or
                  uneven trigger range.
                </>
              )}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleStartCalibration('stick_trigger')}
              disabled={calBusy || calibrating !== 'none'}
            >
              Calibrate Sticks &amp; Triggers
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleStartCalibration('gyro')}
              disabled={calBusy || calibrating !== 'none'}
            >
              Calibrate Motion Sensor
            </button>
            <button
              type="button"
              className={`btn btn-sm ${calibrating !== 'none' ? 'btn-accent' : ''}`}
              onClick={() => void handleStopCalibration()}
              disabled={calBusy || calibrating === 'none'}
            >
              Finish Calibration
            </button>
          </div>

          <div
            className="setting-list"
            style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 6 }}
          >
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Vibration Motor Check</span>
                <span className="setting-desc">
                  Send a brief 350 ms test pulse to both grips and triggers
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleTestRumble()}
              >
                <Vibrate size={14} />
                Test Rumble
              </button>
            </div>
          </div>
        </div>

        <div className="studio-surface" style={{ gap: 16 }}>
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">Button Combo History</h2>
              <p className="studio-section-sub">Multi-button chords detected in this session</p>
            </div>
            <span className="chip">{frame?.comboHistory.length ?? 0} Events</span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Combo</th>
                  <th>Hold</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {(frame?.comboHistory ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ color: 'var(--ink-faint)', textAlign: 'center' }}>
                      No multi-button combos recorded yet.
                    </td>
                  </tr>
                ) : (
                  (frame?.comboHistory ?? []).map((entry, idx) => (
                    <tr key={`${entry.at}-${idx}`}>
                      <td className="mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        {entry.combo}
                      </td>
                      <td className="mono num">{entry.holdMs} ms</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {entry.at}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* GPA6 Observation Deck — Unlocked ONLY in Developer Mode (proMode === true) */}
      {proMode && (
        <section className="panel">
          <div
            className="panel-head"
            style={{ cursor: 'pointer' }}
            onClick={() => setDeckOpen((o) => !o)}
          >
            <div className="panel-head-left">
              {deckOpen ? <CaretDown size={14} /> : <CaretRight size={14} />}
              <TerminalWindow size={14} />
              <span className="panel-title">GPA6 Observation Deck</span>
              <span className="panel-code">RAM BLOCKS 1/4/5/6 · RAW COMMAND INSPECTOR</span>
            </div>
            <span className="chip chip-cobalt">{deckOpen ? 'Expanded' : 'Collapsed'}</span>
          </div>

          {deckOpen && (
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {/* Live RAM Blocks Reader */}
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 10,
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div className="setting-label">Live Controller RAM Blocks (1 / 4 / 5 / 6)</div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleReadRam()}
                    disabled={loadingRam}
                  >
                    <Cpu size={14} />
                    {loadingRam ? 'Reading RAM…' : 'Read Live RAM Blocks (1/4/5/6)'}
                  </button>
                </div>

                {ramBlocks.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {ramBlocks.map((blk) => (
                      <div
                        key={blk.ramId}
                        style={{
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-md)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '8px 12px',
                            background: 'var(--bg-card)',
                            borderBottom: '1px solid var(--border-subtle)',
                            fontSize: 12,
                          }}
                        >
                          <span className="mono" style={{ fontWeight: 600 }}>
                            RAM #{blk.ramId} — {blk.name}
                          </span>
                          <span
                            className="mono num"
                            style={{ color: 'var(--ink-muted)', flexShrink: 0 }}
                          >
                            {blk.byteLen} bytes · CRC16 {blk.crc16}
                          </span>
                        </div>
                        <pre
                          className="mono"
                          style={{
                            margin: 0,
                            padding: '10px 12px',
                            fontSize: 11,
                            maxHeight: 120,
                            overflow: 'auto',
                            background: 'var(--bg-well)',
                            color: 'var(--ink-secondary)',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-all',
                          }}
                        >
                          {blk.hex}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="setting-desc">
                    Click &ldquo;Read Live RAM Blocks (1/4/5/6)&rdquo; to inspect raw controller
                    memory and CRC16 checksums
                  </div>
                )}
              </div>

              {/* Safe Raw GPA6 Command Inspector */}
              <form
                onSubmit={(e) => void handleSendRawCommand(e)}
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  paddingTop: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div className="setting-label">Raw GPA6 Command Inspector</div>
                <div className="grid-2" style={{ gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label className="setting-desc">Command Opcode (Hex)</label>
                    <input
                      type="text"
                      className="mono"
                      value={cmdHex}
                      onChange={(e) => setCmdHex(e.target.value)}
                      placeholder="0x10"
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label className="setting-desc">Payload Bytes (Hex, optional)</label>
                    <input
                      type="text"
                      className="mono"
                      value={payloadHex}
                      onChange={(e) => setPayloadHex(e.target.value)}
                      placeholder="e.g. 00 01 02"
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12.5,
                      color: allowWrite ? 'var(--err)' : 'var(--ink-muted)',
                      fontWeight: allowWrite ? 600 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={allowWrite}
                      onChange={(e) => setAllowWrite(e.target.checked)}
                    />
                    Allow Write Opcodes (unsafe — off by default)
                  </label>

                  <button
                    type="submit"
                    className={`btn btn-sm ${allowWrite ? 'btn-danger' : 'btn-primary'}`}
                    disabled={sendingRaw}
                  >
                    <PaperPlaneTilt size={14} />
                    {sendingRaw ? 'Sending…' : 'Send GPA6 Command'}
                  </button>
                </div>

                {rawResult && (
                  <div
                    style={{
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 12px',
                      background: 'var(--bg-well)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 6,
                        fontSize: 11.5,
                      }}
                    >
                      <span
                        className={`chip ${rawResult.ok ? 'chip-ok' : 'chip-err'}`}
                        style={{ flexShrink: 0 }}
                      >
                        {rawResult.ok ? 'OK' : 'ERROR'}
                      </span>
                      <span className="mono" style={{ color: 'var(--ink-muted)', textAlign: 'end' }}>
                        {rawResult.note}
                      </span>
                    </div>
                    <pre
                      className="mono"
                      style={{
                        margin: 0,
                        fontSize: 11,
                        color: 'var(--ink-secondary)',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      {rawResult.responseHex || '(empty response)'}
                    </pre>
                  </div>
                )}
              </form>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
