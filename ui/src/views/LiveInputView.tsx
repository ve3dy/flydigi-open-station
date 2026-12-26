import React, { useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Gamepad2,
  Send,
  Terminal,
  Vibrate,
} from 'lucide-react';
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

  const trailPoints = trail
    .map((pt) => `${(cx + pt.x * r).toFixed(1)},${(cy + pt.y * r).toFixed(1)}`)
    .join(' ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div className="field-label">{title}</div>
      <svg
        width={140}
        height={140}
        viewBox="0 0 140 140"
        className="blueprint-plot"
        style={{ border: '1px solid var(--rule)', borderRadius: 2 }}
      >
        <line x1={cx} y1={8} x2={cx} y2={132} stroke="#cbd5e1" strokeWidth={1} />
        <line x1={8} y1={cy} x2={132} y2={cy} stroke="#cbd5e1" strokeWidth={1} />
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#94a3b8" strokeWidth={1.25} />
        <circle
          cx={cx}
          cy={cy}
          r={r * 0.5}
          fill="none"
          stroke="#cbd5e1"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        {trail.length > 1 && (
          <polyline
            points={trailPoints}
            fill="none"
            stroke={accent}
            strokeOpacity={0.35}
            strokeWidth={1.5}
          />
        )}
        <line x1={cx} y1={cy} x2={px} y2={py} stroke={accent} strokeWidth={1.25} strokeOpacity={0.6} />
        <circle cx={px} cy={py} r={5} fill={accent} stroke="#ffffff" strokeWidth={1.5} />
      </svg>
      <div className="mono num" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
        X {x.toFixed(3)} · Y {y.toFixed(3)} · |R| {mag.toFixed(2)}
      </div>
    </div>
  );
};

const TriggerBar: React.FC<{ label: string; value: number }> = ({ label, value }) => {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div className="field-label">{label}</div>
      <div
        style={{
          width: 30,
          height: 140,
          border: '1px solid var(--rule)',
          borderRadius: 2,
          background: 'var(--surface-subtle)',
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
            background: pct > 80 ? 'var(--vermilion)' : 'var(--cobalt)',
            transition: 'height 40ms linear',
          }}
        />
      </div>
      <div className="mono num" style={{ fontSize: 11, fontWeight: 600 }}>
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
  const [calStatus, setCalStatus] = useState<string>('Idle');
  const [calBusy, setCalBusy] = useState(false);

  // GPA6 Observation Deck
  const [deckOpen, setDeckOpen] = useState(proMode);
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

  useEffect(() => {
    if (proMode) setDeckOpen(true);
  }, [proMode]);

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
      setCalStatus(res.status || `Calibration active (${kind})`);
      onToast(
        kind === 'stick_trigger'
          ? 'Stick & Trigger calibration started (0x34). Rotate sticks & squeeze triggers fully.'
          : 'Gyro calibration started. Keep controller flat and stationary.',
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
      onToast('Calibration completed and committed.', 'ok');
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
      onToast('Sent 350ms rumble verification pulse to grips & triggers.', 'ok');
    } catch (err) {
      onToast(
        `Rumble test failed: ${err instanceof Error ? err.message : String(err)}`,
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
      onToast(
        `RAM read failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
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
      onToast(res.ok ? 'Raw GPA6 command acknowledged.' : `Command returned: ${res.note}`, res.ok ? 'ok' : 'warn');
    } catch (err) {
      onToast(
        `Raw command failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setSendingRaw(false);
    }
  };

  const sourceLabel = !frame
    ? 'Idle'
    : frame.source === 'hid_ef'
      ? '0xEF Private HID'
      : frame.source === 'evdev'
        ? 'Linux evdev'
        : 'Simulated';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top Live Telemetry Strip */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <Activity size={15} />
            <span className="panel-title">Live Input &amp; Sensor Telemetry</span>
            <span className="panel-code">
              {overview?.controller ? overview.controller.modelName : 'NO CONTROLLER'} · STREAM{' '}
              {wsConnected ? 'CONNECTED' : 'IDLE'}
            </span>
          </div>
          <span className={`chip ${wsConnected && frame ? 'chip-ok' : 'chip-warn'}`}>
            {sourceLabel}
          </span>
        </div>
        <div className="stat-strip">
          <div className="stat-cell">
            <div className="stat-label">Polling Rate</div>
            <div className="stat-value mono num" style={{ fontSize: 15 }}>
              {frame ? `${frame.pollingHz} Hz` : '0 Hz'}
            </div>
            <div className="stat-sub">{sourceLabel}</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Left / Right Stick</div>
            <div className="stat-value mono num" style={{ fontSize: 12.5 }}>
              L({(frame?.lx ?? 0).toFixed(2)}, {(frame?.ly ?? 0).toFixed(2)})
            </div>
            <div className="stat-sub mono num">
              R({(frame?.rx ?? 0).toFixed(2)}, {(frame?.ry ?? 0).toFixed(2)})
            </div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Triggers LT / RT</div>
            <div className="stat-value mono num" style={{ fontSize: 15 }}>
              {((frame?.lt ?? 0) * 100).toFixed(0)}% / {((frame?.rt ?? 0) * 100).toFixed(0)}%
            </div>
            <div className="stat-sub">Analog Hall Travel</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">6-Axis Gyro (X / Y / Z)</div>
            <div className="stat-value mono num" style={{ fontSize: 12.5 }}>
              {(frame?.gyro[0] ?? 0).toFixed(1)}, {(frame?.gyro[1] ?? 0).toFixed(1)},{' '}
              {(frame?.gyro[2] ?? 0).toFixed(1)}
            </div>
            <div className="stat-sub">deg/s</div>
          </div>
        </div>
      </section>

      {/* Orthographic Stick, Trigger & 23-Button Grid */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <Gamepad2 size={14} />
            <span className="panel-title">Orthographic Stick, Trigger &amp; 23-Button Monitor</span>
            <span className="panel-code">INCLUDES EXTENDED M1–M6 PADDLES</span>
          </div>
        </div>
        <div className="panel-body">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 20,
              alignItems: 'flex-start',
              justifyContent: 'space-between',
            }}
          >
            {/* Sticks & Triggers */}
            <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
              <StickPlot
                title="Left Stick (LS)"
                x={frame?.lx ?? 0}
                y={frame?.ly ?? 0}
                trail={leftTrail}
                accent="#1d4ed8"
              />
              <TriggerBar label="LT" value={frame?.lt ?? 0} />
              <TriggerBar label="RT" value={frame?.rt ?? 0} />
              <StickPlot
                title="Right Stick (RS)"
                x={frame?.rx ?? 0}
                y={frame?.ry ?? 0}
                trail={rightTrail}
                accent="#b23b12"
              />
            </div>

            {/* 23-Button Live Grid */}
            <div style={{ flex: '1 1 320px' }}>
              <div className="field-label" style={{ marginBottom: 8 }}>
                Live 23-Button State Matrix
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(66px, 1fr))',
                  gap: 6,
                }}
              >
                {APEX6_BUTTONS.map((btn) => {
                  const pressed = Boolean(frame?.buttons[btn.id]);
                  return (
                    <div
                      key={btn.id}
                      className="mono"
                      style={{
                        padding: '7px 6px',
                        textAlign: 'center',
                        borderRadius: 2,
                        fontSize: 11,
                        fontWeight: 600,
                        border: pressed
                          ? '1px solid #047857'
                          : btn.group === 'paddle'
                            ? '1px dashed var(--rule)'
                            : '1px solid var(--rule)',
                        background: pressed ? '#ecfdf5' : 'var(--surface-subtle)',
                        color: pressed ? '#047857' : 'var(--ink-muted)',
                        transition: 'background 50ms ease, color 50ms ease',
                      }}
                    >
                      <div>{btn.label}</div>
                      <div style={{ fontSize: 9, opacity: 0.7 }}>{btn.group.toUpperCase()}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Combo Hold History + Calibration Lab */}
      <div className="grid-split-even">
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <span className="panel-title">Combo Hold History</span>
              <span className="panel-code">{frame?.comboHistory.length ?? 0} EVENTS</span>
            </div>
          </div>
          <div className="panel-body tight">
            <table className="spec-table">
              <thead>
                <tr>
                  <th>Chord / Combo</th>
                  <th>Hold Duration</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(frame?.comboHistory ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ color: 'var(--ink-faint)', textAlign: 'center' }}>
                      No multi-button combos recorded in current session.
                    </td>
                  </tr>
                ) : (
                  (frame?.comboHistory ?? []).map((entry, idx) => (
                    <tr key={`${entry.at}-${idx}`}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {entry.combo}
                      </td>
                      <td className="mono num">{entry.holdMs} ms</td>
                      <td className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {entry.at}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className={`panel ${calibrating !== 'none' ? 'armed' : ''}`}>
          <div className="panel-head">
            <div className="panel-head-left">
              <Compass size={14} />
              <span className="panel-title">Calibration Lab &amp; Rumble Check</span>
              <span className="panel-code">0x34 CALIBRATION</span>
            </div>
            <span className={`chip ${calibrating !== 'none' ? 'chip-vermilion' : 'chip-ok'}`}>
              {calibrating === 'none' ? 'READY' : `CALIBRATING: ${calibrating.toUpperCase()}`}
            </span>
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="banner info">
              <span>
                {calibrating === 'stick_trigger' ? (
                  <>
                    <strong>Step:</strong> Slowly rotate both sticks through 3 full outer circles and
                    press LT &amp; RT to 100% travel 3 times, then click{' '}
                    <strong>Finish Calibration</strong>.
                  </>
                ) : calibrating === 'gyro' ? (
                  <>
                    <strong>Step:</strong> Place the controller flat on a motionless desk for 3
                    seconds, then click <strong>Finish Calibration</strong>.
                  </>
                ) : (
                  <>
                    <strong>Status:</strong> {calStatus}. Use Stick &amp; Trigger Calibration (0x34)
                    to recenter Hall sensors or Gyro Calibration to zero IMU drift.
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
                Start Stick &amp; Trigger Calibration (0x34)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleStartCalibration('gyro')}
                disabled={calBusy || calibrating !== 'none'}
              >
                Start Gyro Calibration
              </button>
              <button
                type="button"
                className={`btn btn-sm ${calibrating !== 'none' ? 'btn-armed' : ''}`}
                onClick={() => void handleStopCalibration()}
                disabled={calBusy || calibrating === 'none'}
              >
                Finish Calibration
              </button>
            </div>

            <div
              style={{
                borderTop: '1px solid var(--rule-subtle)',
                paddingTop: 10,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div className="field-label">Quick Rumble Verification</div>
                <div className="field-hint">Pulses L/R grips (70%) and L/R triggers (50%) for 350ms.</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void handleTestRumble()}>
                <Vibrate size={13} /> Test Rumble
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* GPA6 Observation Deck */}
      <section className="panel">
        <div
          className="panel-head"
          style={{ cursor: 'pointer' }}
          onClick={() => setDeckOpen((o) => !o)}
        >
          <div className="panel-head-left">
            {deckOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <Terminal size={14} />
            <span className="panel-title">GPA6 Observation Deck</span>
            <span className="panel-code">RAM BLOCKS 1/4/5/6 · RAW COMMAND INSPECTOR</span>
          </div>
          <span className="chip chip-cobalt">{deckOpen ? 'EXPANDED' : 'COLLAPSED'}</span>
        </div>

        {deckOpen && (
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Live RAM Blocks Reader */}
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <div className="field-label">Live Controller RAM Blocks (1 / 4 / 5 / 6)</div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleReadRam()}
                  disabled={loadingRam}
                >
                  <Cpu size={12} />
                  {loadingRam ? 'Reading RAM…' : 'Read Live RAM Blocks (1/4/5/6)'}
                </button>
              </div>

              {ramBlocks.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {ramBlocks.map((blk) => (
                    <div
                      key={blk.ramId}
                      style={{
                        border: '1px solid var(--rule)',
                        borderRadius: 2,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '5px 8px',
                          background: 'var(--surface-subtle)',
                          borderBottom: '1px solid var(--rule-subtle)',
                          fontSize: 11.5,
                        }}
                      >
                        <span className="mono" style={{ fontWeight: 600 }}>
                          RAM #{blk.ramId} — {blk.name}
                        </span>
                        <span className="mono num" style={{ color: 'var(--ink-muted)' }}>
                          {blk.byteLen} bytes · CRC16 {blk.crc16}
                        </span>
                      </div>
                      <pre
                        className="mono"
                        style={{
                          margin: 0,
                          padding: 8,
                          fontSize: 10.5,
                          maxHeight: 110,
                          overflow: 'auto',
                          background: '#fbfdff',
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
                <div className="field-hint">
                  Click &ldquo;Read Live RAM Blocks (1/4/5/6)&rdquo; to inspect raw controller
                  memory and verified CRC16 checksums.
                </div>
              )}
            </div>

            {/* Safe Raw GPA6 Command Inspector */}
            <form
              onSubmit={(e) => void handleSendRawCommand(e)}
              style={{
                borderTop: '1px solid var(--rule)',
                paddingTop: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div className="field-label">Safe Raw GPA6 Command Inspector</div>
              <div className="grid-split">
                <div className="field">
                  <label className="field-hint">Command Opcode (Hex)</label>
                  <input
                    type="text"
                    className="mono"
                    value={cmdHex}
                    onChange={(e) => setCmdHex(e.target.value)}
                    placeholder="0x10"
                  />
                </div>
                <div className="field">
                  <label className="field-hint">Payload Bytes (Hex, optional)</label>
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
                  gap: 8,
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: allowWrite ? 'var(--vermilion)' : 'var(--ink-muted)',
                    fontWeight: allowWrite ? 600 : 500,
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
                  className={`btn btn-sm ${allowWrite ? 'btn-armed' : 'btn-primary'}`}
                  disabled={sendingRaw}
                >
                  <Send size={12} />
                  {sendingRaw ? 'Sending…' : 'Send GPA6 Command'}
                </button>
              </div>

              {rawResult && (
                <div
                  style={{
                    border: '1px solid var(--rule)',
                    borderRadius: 2,
                    padding: 8,
                    background: 'var(--surface-subtle)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      marginBottom: 4,
                      fontSize: 11,
                    }}
                  >
                    <span className={`chip ${rawResult.ok ? 'chip-ok' : 'chip-err'}`}>
                      {rawResult.ok ? 'OK' : 'ERROR'}
                    </span>
                    <span className="mono" style={{ color: 'var(--ink-muted)' }}>
                      {rawResult.note}
                    </span>
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      fontSize: 11,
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
    </div>
  );
};
