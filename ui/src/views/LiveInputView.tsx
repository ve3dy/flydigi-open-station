import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CaretDown,
  CaretRight,
  Cpu,
  PaperPlaneTilt,
  Pause,
  Play,
  TerminalWindow,
  Vibrate,
} from '@phosphor-icons/react';
import { api, isWebHidOverview, wsUrl } from '../api/client';
import { CompanionPrompt } from '../components/CompanionPrompt';
import { PollingWaveGlyph } from '../components/HardwareGlyphs';
import { APEX6_BUTTONS } from '../data/hardware';
import type { LiveInputFrame, RawRamDump, StationOverview } from '../types/api';
import { webHidStation } from '../webhid/station';

interface LiveInputViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  proMode: boolean;
  onOpenCompanionSetup?: (reason?: string) => void;
}

const CANONICAL_BUTTONS = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'BACK', 'START', 'HOME', 'LS', 'RS',
  'UP', 'DOWN', 'LEFT', 'RIGHT', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6',
] as const;

const FW_KEY_MAP: Record<string, string> = {
  DPAD_UP: 'UP',
  DPAD_RIGHT: 'RIGHT',
  DPAD_DOWN: 'DOWN',
  DPAD_LEFT: 'LEFT',
  A: 'A',
  B: 'B',
  SELECT: 'BACK',
  BACK: 'BACK',
  X: 'X',
  Y: 'Y',
  START: 'START',
  MENU: 'START',
  LB: 'LB',
  RB: 'RB',
  LT: 'LT',
  RT: 'RT',
  THL: 'LS',
  THR: 'RS',
  C: 'C',
  Z: 'Z',
  M1: 'M1',
  M2: 'M2',
  M3: 'M3',
  M4: 'M4',
  M5: 'M5',
  M6: 'M6',
  HOME: 'HOME',
};

interface Point2D {
  x: number;
  y: number;
}

const MAX_TRAIL = 24;

const BUTTON_CLUSTERS = [
  { key: 'face', label: 'Face & D-Pad', groups: ['face', 'dpad'] },
  { key: 'shoulders', label: 'Shoulders & sticks', groups: ['shoulder', 'stick'] },
  { key: 'paddles', label: 'Rear paddles (M1–M6)', groups: ['paddle'] },
  { key: 'system', label: 'System', groups: ['system'] },
] as const;

function parseLiveInputFrame(raw: unknown): LiveInputFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  if (!('lx' in raw) || typeof raw.lx !== 'number') return null;
  if (!('ly' in raw) || typeof raw.ly !== 'number') return null;
  if (!('rx' in raw) || typeof raw.rx !== 'number') return null;
  if (!('ry' in raw) || typeof raw.ry !== 'number') return null;

  const sourceVal = 'source' in raw ? raw.source : 'simulated';
  const source: LiveInputFrame['source'] =
    sourceVal === 'hid_ef' ||
    sourceVal === 'evdev' ||
    sourceVal === 'gamepad' ||
    sourceVal === 'simulated'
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
  const cx = 68;
  const cy = 68;
  const r = 54;
  const px = cx + Math.max(-1, Math.min(1, x)) * r;
  const py = cy + Math.max(-1, Math.min(1, y)) * r;
  const mag = Math.min(1, Math.hypot(x, y));
  const isActive = mag > 0.05;

  const trailPoints = trail
    .map((pt) => `${(cx + pt.x * r).toFixed(1)},${(cy + pt.y * r).toFixed(1)}`)
    .join(' ');

  return (
    <div className="stick-plot-col">
      <div className="field-label">{title}</div>
      <svg
        width={136}
        height={136}
        viewBox="0 0 136 136"
        className="blueprint-plot"
        role="img"
        aria-label={`${title} position X ${x.toFixed(2)}, Y ${y.toFixed(2)}`}
      >
        <line x1={cx} y1={8} x2={cx} y2={128} stroke="var(--plot-grid)" strokeWidth={1} />
        <line x1={8} y1={cy} x2={128} y2={cy} stroke="var(--plot-grid)" strokeWidth={1} />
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
      <div className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
        {x.toFixed(2)}, {y.toFixed(2)}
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
    <div className="stick-plot-col">
      <div className="field-label">{label}</div>
      <div
        className="trigger-bar-track"
        role="meter"
        aria-label={`${label} travel`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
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

export const LiveInputView: React.FC<LiveInputViewProps> = ({
  overview,
  onToast,
  proMode,
  onOpenCompanionSetup,
}) => {
  const [frame, setFrame] = useState<LiveInputFrame | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [leftTrail, setLeftTrail] = useState<Point2D[]>([]);
  const [rightTrail, setRightTrail] = useState<Point2D[]>([]);

  // Calibration state
  const [calibrating, setCalibrating] = useState<'none' | 'stick_trigger' | 'gyro'>('none');
  const [calStatus, setCalStatus] = useState<string>('Ready');
  const [calBusy, setCalBusy] = useState(false);

  // GPA6 Observation Deck (Developer Mode only)
  const [deckOpen, setDeckOpen] = useState(false);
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
    pausedRef.current = paused;
  }, [paused]);

  const isWebHidMode = isWebHidOverview(overview);

  // WebSocket live input stream (daemon) or WebHID / Browser Gamepad API fallback
  useEffect(() => {
    let active = true;
    if (isWebHidMode) {
      let rafId = 0;
      const BTN_MAP = [
        'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT',
        'BACK', 'START', 'LS', 'RS', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'HOME',
      ];
      const gamepadTimestamps: number[] = [];
      const hidTimestamps: number[] = [];
      let lastGpTimestamp = -1;
      let hidSeen = false;
      let hidLx = 0;
      let hidLy = 0;
      let hidRx = 0;
      let hidRy = 0;
      let hidButtonsMask = 0;
      const fwKeyButtons: Record<string, boolean> = {};
      const comboHistory: { combo: string; holdMs: number; at: string }[] = [];
      let activeCombo: { label: string; startedAt: number } | null = null;

      const recordWindow = (ring: number[], now: number): number => {
        ring.push(now);
        const cutoff = now - 1000;
        while (ring.length > 0 && ring[0] < cutoff) ring.shift();
        return ring.length;
      };

      const readWindowHz = (ring: number[], now: number): number => {
        const cutoff = now - 1000;
        while (ring.length > 0 && ring[0] < cutoff) ring.shift();
        return ring.length;
      };

      const unsubHid = webHidStation.subscribeLiveReports((_reportId, bytes) => {
        if (!active || pausedRef.current) return;
        const start = bytes[0] === 0x5a && bytes[1] === 0xa5 ? 0 : bytes[1] === 0x5a && bytes[2] === 0xa5 ? 1 : -1;
        if (start < 0 || bytes.length < start + 4) return;
        const cmd = bytes[start + 2];
        if (cmd === 0xef && bytes.length >= start + 15) {
          const dv = new DataView(bytes.buffer, bytes.byteOffset + start + 3, 12);
          hidLx = Math.max(-1, Math.min(1, dv.getInt16(0, true) / 32767));
          hidLy = Math.max(-1, Math.min(1, dv.getInt16(2, true) / 32767));
          hidRx = Math.max(-1, Math.min(1, dv.getInt16(4, true) / 32767));
          hidRy = Math.max(-1, Math.min(1, dv.getInt16(6, true) / 32767));
          hidButtonsMask = dv.getUint32(8, true);
          hidSeen = true;
          recordWindow(hidTimestamps, performance.now());
        } else if (cmd === 0x21) {
          const len = bytes[start + 3];
          const text = new TextDecoder().decode(bytes.subarray(start + 4, start + 4 + len)).trim();
          const [head, arg] = text.split(/\s+/);
          if ((head === 'KEY_DOWN' || head === 'KEY_UP') && arg) {
            const normalized = FW_KEY_MAP[arg.replace(/^GP_/, '')];
            if (normalized) {
              fwKeyButtons[normalized] = head === 'KEY_DOWN';
              hidSeen = true;
            }
          }
        }
      });

      // Sample Gamepad.timestamp faster than requestAnimationFrame to measure real browser delivery rate
      const sampleTimer = window.setInterval(() => {
        if (!active || pausedRef.current) return;
        const pads = navigator.getGamepads?.() ?? [];
        const gp = pads.find((p): p is Gamepad => Boolean(p && p.connected));
        if (gp && gp.timestamp !== lastGpTimestamp) {
          if (lastGpTimestamp >= 0) {
            recordWindow(gamepadTimestamps, performance.now());
          }
          lastGpTimestamp = gp.timestamp;
        }
      }, 1);

      const renderLoop = () => {
        if (!active) return;
        const now = performance.now();
        const pads = navigator.getGamepads?.() ?? [];
        const gp = pads.find((p): p is Gamepad => Boolean(p && p.connected));
        const hasAnyInput = Boolean(gp || hidSeen);

        if (hasAnyInput && !pausedRef.current) {
          setWsConnected(true);
          const buttons: Record<string, boolean> = {};
          if (gp) {
            BTN_MAP.forEach((name, idx) => {
              if (gp.buttons[idx]?.pressed) buttons[name] = true;
            });
          }
          if (hidSeen) {
            CANONICAL_BUTTONS.forEach((name, idx) => {
              if ((hidButtonsMask & (1 << idx)) !== 0) buttons[name] = true;
            });
            for (const [k, pressed] of Object.entries(fwKeyButtons)) {
              if (pressed) buttons[k] = true;
            }
          }

          const pressedKeys = Object.keys(buttons).filter((k) => buttons[k]);
          if (pressedKeys.length >= 2) {
            const label = pressedKeys.join(' + ');
            if (!activeCombo || activeCombo.label !== label) {
              activeCombo = { label, startedAt: now };
            }
          } else if (activeCombo) {
            const holdMs = Math.max(1, Math.round(now - activeCombo.startedAt));
            comboHistory.unshift({
              combo: activeCombo.label,
              holdMs,
              at: new Date().toLocaleTimeString(),
            });
            if (comboHistory.length > 16) comboHistory.length = 16;
            activeCombo = null;
          }

          const hidHz = readWindowHz(hidTimestamps, now);
          const gpHz = readWindowHz(gamepadTimestamps, now);
          const useHidSource = hidSeen && hidHz > 0;
          const next: LiveInputFrame = {
            ts: Date.now(),
            source: useHidSource ? 'hid_ef' : 'gamepad',
            pollingHz: useHidSource ? hidHz : gpHz,
            lx: useHidSource ? hidLx : (gp?.axes[0] ?? 0),
            ly: useHidSource ? hidLy : (gp?.axes[1] ?? 0),
            rx: useHidSource ? hidRx : (gp?.axes[2] ?? 0),
            ry: useHidSource ? hidRy : (gp?.axes[3] ?? 0),
            lt: gp?.buttons[6]?.value ?? (buttons.LT ? 1 : 0),
            rt: gp?.buttons[7]?.value ?? (buttons.RT ? 1 : 0),
            dpad: 0,
            buttons,
            gyro: [0, 0, 0],
            accel: [0, 0, 0],
            comboHistory: [...comboHistory],
          };
          setFrame(next);
          setLeftTrail((prev) => [...prev.slice(-(MAX_TRAIL - 1)), { x: next.lx, y: next.ly }]);
          setRightTrail((prev) => [...prev.slice(-(MAX_TRAIL - 1)), { x: next.rx, y: next.ry }]);
        } else if (!hasAnyInput) {
          setWsConnected(false);
        }
        rafId = window.requestAnimationFrame(renderLoop);
      };
      rafId = window.requestAnimationFrame(renderLoop);
      return () => {
        active = false;
        unsubHid();
        window.clearInterval(sampleTimer);
        window.cancelAnimationFrame(rafId);
      };
    }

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
          if (!active || pausedRef.current || typeof ev.data !== 'string') return;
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
          if (active) setWsConnected(false);
          if (active) {
            reconnectTimer = window.setTimeout(connect, 1800);
          }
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
  }, [isWebHidMode]);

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
        : frame.source === 'gamepad'
          ? 'Browser Gamepad'
          : 'Simulated';

  const clusteredButtons = useMemo(
    () =>
      BUTTON_CLUSTERS.map((cluster) => ({
        ...cluster,
        buttons: APEX6_BUTTONS.filter((b) =>
          (cluster.groups as readonly string[]).includes(b.group),
        ),
      })),
    [],
  );

  return (
    <div className="calm-stack">
      {/* 1. Unified Live Input Monitor (no redundant top stat cards; WCAG 2.2.2 Pause/Resume control) */}
      <section className="studio-section" aria-labelledby="live-monitor-heading">
        <div className="studio-section-head">
          <div>
            <h2 id="live-monitor-heading" className="studio-section-title">
              Live input monitor
            </h2>
            <p className="studio-section-sub tabular">
              {overview?.controller ? overview.controller.modelName : 'No controller detected'} ·{' '}
              {wsConnected
                ? `${frame?.pollingHz ?? 0} Hz (${sourceLabel})`
                : isWebHidMode
                  ? 'Press any button to start'
                  : 'Reconnecting…'}{' '}
              · Gyro {(frame?.gyro[0] ?? 0).toFixed(1)}, {(frame?.gyro[1] ?? 0).toFixed(1)},{' '}
              {(frame?.gyro[2] ?? 0).toFixed(1)} °/s
            </p>
          </div>

          <div className="inline-control-group">
            <span className={`chip ${wsConnected && frame && !paused ? 'chip-ok' : ''}`}>
              <PollingWaveGlyph active={Boolean(wsConnected && frame && !paused)} size={14} />
              <span>
                {paused ? 'Paused' : wsConnected ? 'Live' : isWebHidMode ? 'Waiting' : 'Offline'}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-icon-start"
              aria-pressed={paused}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? (
                <Play size={14} weight="fill" aria-hidden="true" />
              ) : (
                <Pause size={14} aria-hidden="true" />
              )}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>
          </div>
        </div>

        <div className="studio-surface live-monitor-grid">
          {/* Analog Sticks & Triggers */}
          <div className="analog-bench">
            <StickPlot
              title="Left stick"
              x={frame?.lx ?? 0}
              y={frame?.ly ?? 0}
              trail={leftTrail}
              accent="var(--accent)"
            />
            <TriggerBar label="LT" value={frame?.lt ?? 0} accent="var(--accent)" />
            <TriggerBar label="RT" value={frame?.rt ?? 0} accent="var(--secondary)" />
            <StickPlot
              title="Right stick"
              x={frame?.rx ?? 0}
              y={frame?.ry ?? 0}
              trail={rightTrail}
              accent="var(--secondary)"
            />
          </div>

          {/* Clustered 23-Button Keycaps (scannable groups, no 9px uppercase clutter) */}
          <div className="button-clusters">
            {clusteredButtons.map((cluster) => (
              <div key={cluster.key} className="button-cluster">
                <div className="button-cluster-title">{cluster.label}</div>
                <div className="button-keycap-row">
                  {cluster.buttons.map((btn) => {
                    const pressed = Boolean(frame?.buttons[btn.id]);
                    return (
                      <span
                        key={btn.id}
                        className={`input-keycap mono ${pressed ? 'pressed' : ''} ${btn.group === 'paddle' ? 'paddle' : ''}`}
                      >
                        {btn.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Calibration & Vibration + Combo History */}
      <div className="studio-split-even">
        <section
          className="studio-surface"
          aria-labelledby="calibration-heading"
          style={{
            gap: 16,
            borderColor: calibrating !== 'none' ? 'var(--accent-border)' : undefined,
          }}
        >
          <div className="studio-section-head">
            <div>
              <h2 id="calibration-heading" className="studio-section-title">
                Calibration &amp; vibration
              </h2>
              <p className="studio-section-sub">
                Recenter sticks, triggers, or motion sensor
              </p>
            </div>
            <span className={`chip ${calibrating !== 'none' ? 'chip-cobalt' : 'chip-ok'}`}>
              {calibrating === 'none' ? calStatus : 'Calibrating'}
            </span>
          </div>

          {calibrating !== 'none' && (
            <div className="banner info" role="status">
              <span>
                {calibrating === 'stick_trigger' ? (
                  <>
                    <strong>Rotate both sticks</strong> in 3 full circles and press LT &amp; RT all
                    the way down 3 times, then select <strong>Finish calibration</strong>.
                  </>
                ) : (
                  <>
                    <strong>Keep controller flat</strong> on a motionless surface for 3 seconds,
                    then select <strong>Finish calibration</strong>.
                  </>
                )}
              </span>
            </div>
          )}

          <div className="inline-control-group">
            {calibrating === 'none' ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleStartCalibration('stick_trigger')}
                  disabled={calBusy}
                >
                  Calibrate sticks &amp; triggers
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleStartCalibration('gyro')}
                  disabled={calBusy}
                >
                  Calibrate motion sensor
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-accent btn-sm"
                onClick={() => void handleStopCalibration()}
                disabled={calBusy}
              >
                Finish calibration
              </button>
            )}
          </div>

          <div
            className="setting-list"
            style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 6 }}
          >
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Vibration test</span>
                <span className="setting-desc">Send a 350 ms pulse to grips and triggers</span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-icon-start"
                onClick={() => void handleTestRumble()}
              >
                <Vibrate size={14} aria-hidden="true" />
                <span>Test rumble</span>
              </button>
            </div>
          </div>
        </section>

        <section className="studio-surface" aria-labelledby="combo-history-heading" style={{ gap: 16 }}>
          <div className="studio-section-head">
            <div>
              <h2 id="combo-history-heading" className="studio-section-title">
                Combo history
              </h2>
              <p className="studio-section-sub">Multi-button chords detected during this session</p>
            </div>
            <span className="meta-tag tabular">{frame?.comboHistory.length ?? 0} events</span>
          </div>

          {(frame?.comboHistory ?? []).length === 0 ? (
            <div className="setting-desc" style={{ paddingBlock: 12 }}>
              Press two or more buttons together on your controller to inspect chord timing.
            </div>
          ) : (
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
                  {(frame?.comboHistory ?? []).map((entry, idx) => (
                    <tr key={`${entry.at}-${idx}`}>
                      <td className="mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        {entry.combo}
                      </td>
                      <td className="mono num">{entry.holdMs} ms</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {entry.at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {isWebHidMode && frame?.source !== 'hid_ef' && onOpenCompanionSetup && (
        <CompanionPrompt
          variant="inline"
          title="Browser polling is capped by the Gamepad API"
          description="Install the local companion to measure full 1000 Hz input rate, live gyro telemetry, and rear paddles."
          onInstallCompanion={() =>
            onOpenCompanionSetup(
              'Measure full 1000 Hz polling rate, live gyro telemetry, and rear paddles',
            )
          }
        />
      )}

      {/* 3. GPA6 Observation Deck (Developer Mode only) */}
      {proMode && (
        <section className="panel" aria-labelledby="dev-deck-heading">
          <button
            type="button"
            id="dev-deck-heading"
            className="panel-head panel-head-btn"
            aria-expanded={deckOpen}
            onClick={() => setDeckOpen((o) => !o)}
          >
            <span className="panel-head-left">
              {deckOpen ? <CaretDown size={14} aria-hidden="true" /> : <CaretRight size={14} aria-hidden="true" />}
              <TerminalWindow size={14} aria-hidden="true" />
              <span className="panel-title">GPA6 Observation Deck</span>
              <span className="panel-code">RAM 1/4/5/6 · Raw commands</span>
            </span>
            <span className="meta-tag">{deckOpen ? 'Hide' : 'Show'}</span>
          </button>

          {deckOpen && (
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <div className="studio-section-head" style={{ marginBottom: 10 }}>
                  <div className="setting-label">Live Controller RAM Blocks (1 / 4 / 5 / 6)</div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm btn-icon-start"
                    onClick={() => void handleReadRam()}
                    disabled={loadingRam}
                  >
                    <Cpu size={14} aria-hidden="true" />
                    <span>{loadingRam ? 'Reading RAM…' : 'Read RAM blocks'}</span>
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
                            RAM #{blk.ramId}: {blk.name}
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
                          tabIndex={0}
                          role="region"
                          aria-label={`RAM block ${blk.ramId} hexadecimal dump`}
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
                    Read live controller memory and CRC16 checksums across RAM blocks 1, 4, 5, and 6.
                  </div>
                )}
              </div>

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
                  <div className="form-field">
                    <label htmlFor="raw-cmd-opcode" className="field-label">
                      Command opcode (hex)
                    </label>
                    <input
                      id="raw-cmd-opcode"
                      type="text"
                      className="mono"
                      value={cmdHex}
                      onChange={(e) => setCmdHex(e.target.value)}
                      placeholder="0x10"
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="raw-cmd-payload" className="field-label">
                      Payload bytes (hex, optional)
                    </label>
                    <input
                      id="raw-cmd-payload"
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
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={allowWrite}
                      onChange={(e) => setAllowWrite(e.target.checked)}
                    />
                    <span>Allow mutating write opcodes (otherwise read-only)</span>
                  </label>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm btn-icon-start"
                    disabled={sendingRaw}
                  >
                    <PaperPlaneTilt size={14} aria-hidden="true" />
                    <span>{sendingRaw ? 'Sending…' : 'Send command'}</span>
                  </button>
                </div>

                {rawResult && (
                  <div className={`banner ${rawResult.ok ? 'info' : 'warn'}`} role="status">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      <strong style={{ fontSize: 12.5 }}>{rawResult.note}</strong>
                      <code style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                        {rawResult.responseHex || '(empty response)'}
                      </code>
                    </div>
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
