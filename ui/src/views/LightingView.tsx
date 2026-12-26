import React, { useState } from 'react';
import { AlertTriangle, Palette, Play, Plus, Save, Square, Trash2, Vibrate } from 'lucide-react';
import { api } from '../api/client';
import type { LightingConfig, LightingEffect, MappingConfig, RgbStop, VibrationConfig } from '../types/api';

interface LightingViewProps {
  lighting: LightingConfig;
  mapping: MappingConfig;
  onChangeLighting: (next: LightingConfig) => void;
  onCommitLighting: (next: LightingConfig) => Promise<void>;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
}

const EFFECTS: { id: LightingEffect; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'solid', label: 'Solid' },
  { id: 'breathing', label: 'Breathing' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'streaming', label: 'Streaming' },
  { id: 'default', label: 'Default' },
];

const LIGHTING_PRESETS: { name: string; effect: LightingEffect; colors: RgbStop[] }[] = [
  {
    name: 'Studio Cyan',
    effect: 'gradient',
    colors: [
      { r: 0, g: 184, b: 252 },
      { r: 56, g: 189, b: 248 },
    ],
  },
  {
    name: 'Warm Amber',
    effect: 'breathing',
    colors: [
      { r: 245, g: 158, b: 11 },
      { r: 249, g: 115, b: 22 },
    ],
  },
  {
    name: 'Emerald Calm',
    effect: 'solid',
    colors: [{ r: 34, g: 197, b: 94 }],
  },
  {
    name: 'Horizon Spectrum',
    effect: 'streaming',
    colors: [
      { r: 0, g: 184, b: 252 },
      { r: 34, g: 197, b: 94 },
      { r: 245, g: 158, b: 11 },
    ],
  },
];

const BIND_MODES: { id: VibrationConfig['triggerBindMode']; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'native', label: 'Native' },
  { id: 'follow_grip', label: 'Follow Grip' },
  { id: 'follow_trigger_press', label: 'Trigger Press' },
];

const BURST_DURATIONS = [200, 500, 1000] as const;

const FALLBACK_STOPS: RgbStop[] = [
  { r: 0, g: 184, b: 252 },
  { r: 245, g: 158, b: 11 },
  { r: 34, g: 197, b: 94 },
  { r: 244, g: 63, b: 94 },
];

function rgbToHex(c: RgbStop): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r))).toString(16).padStart(2, '0');
  const g = Math.max(0, Math.min(255, Math.round(c.g))).toString(16).padStart(2, '0');
  const b = Math.max(0, Math.min(255, Math.round(c.b))).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

function hexToRgb(hex: string): RgbStop {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 0, g: 184, b: 252 };
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return {
    r: Number.isNaN(r) ? 0 : r,
    g: Number.isNaN(g) ? 0 : g,
    b: Number.isNaN(b) ? 0 : b,
  };
}

const EFFECT_LABELS: Record<LightingEffect, string> = {
  off: 'Off',
  solid: 'Solid',
  breathing: 'Breathing',
  gradient: 'Gradient',
  streaming: 'Streaming',
  default: 'Default',
};

export const LightingView: React.FC<LightingViewProps> = ({
  lighting,
  mapping,
  onChangeLighting,
  onCommitLighting,
  onChangeMapping,
  onCommitMapping,
  onToast,
}) => {
  const [committingLight, setCommittingLight] = useState(false);
  const [committingVib, setCommittingVib] = useState(false);
  const [burstMs, setBurstMs] = useState<number>(500);
  const [rumbling, setRumbling] = useState(false);

  const vib = mapping.vibration;
  const vcmActive = mapping.leftTrigger.vcmEnabled || mapping.rightTrigger.vcmEnabled;
  const hasVcmConflict = vcmActive && vib.triggerBindMode !== 'none';

  const updateLighting = (patch: Partial<LightingConfig>) => {
    onChangeLighting({ ...lighting, ...patch });
  };

  const updateVibration = (patch: Partial<VibrationConfig>) => {
    onChangeMapping({
      ...mapping,
      vibration: { ...mapping.vibration, ...patch },
    });
  };

  const updateStop = (index: number, hex: string) => {
    const nextColors = lighting.colors.map((c, idx) => (idx === index ? hexToRgb(hex) : c));
    updateLighting({ colors: nextColors });
  };

  const addStop = () => {
    if (lighting.colors.length >= 4) return;
    const nextColor = FALLBACK_STOPS[lighting.colors.length % FALLBACK_STOPS.length];
    updateLighting({ colors: [...lighting.colors, nextColor] });
  };

  const removeStop = (index: number) => {
    if (lighting.colors.length <= 1) return;
    updateLighting({ colors: lighting.colors.filter((_, idx) => idx !== index) });
  };

  const handleCommitLighting = async () => {
    setCommittingLight(true);
    try {
      await onCommitLighting(lighting);
    } finally {
      setCommittingLight(false);
    }
  };

  const handleCommitVibration = async () => {
    setCommittingVib(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommittingVib(false);
    }
  };

  const handleFireRumble = async () => {
    setRumbling(true);
    try {
      await api.testRumble({
        leftGrip: vib.gripLeftStrength,
        rightGrip: vib.gripRightStrength,
        leftTrigger: vib.triggerLeftStrength,
        rightTrigger: vib.triggerRightStrength,
        durationMs: burstMs,
      });
      onToast(`Vibration pulse sent (${burstMs} ms)`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Vibration test failed', 'err');
    } finally {
      setRumbling(false);
    }
  };

  const handleStopRumble = async () => {
    setRumbling(true);
    try {
      await api.testRumble({
        leftGrip: 0,
        rightGrip: 0,
        leftTrigger: 0,
        rightTrigger: 0,
        durationMs: 0,
      });
      onToast('Vibration motors stopped', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to stop motors', 'err');
    } finally {
      setRumbling(false);
    }
  };

  const previewBackground = (() => {
    if (lighting.effect === 'off' || lighting.colors.length === 0) {
      return 'var(--bg-well)';
    }
    const hexStops = lighting.colors.map(rgbToHex);
    if (lighting.effect === 'solid' || hexStops.length === 1) {
      return hexStops[0];
    }
    return `linear-gradient(90deg, ${hexStops.join(', ')})`;
  })();

  const previewOpacity =
    lighting.effect === 'off' ? 0.28 : Math.max(0.18, lighting.brightness / 100);

  const previewGlow = (() => {
    if (lighting.effect === 'off' || lighting.colors.length === 0 || lighting.brightness === 0) {
      return 'none';
    }
    const primaryHex = rgbToHex(lighting.colors[0]);
    const alpha = Math.round(Math.min(0.4, (lighting.brightness / 100) * 0.36) * 255)
      .toString(16)
      .padStart(2, '0');
    return `0 8px 26px ${primaryHex}${alpha}`;
  })();

  return (
    <div className="studio-split-even">
      {/* Left Column: Controller Lighting */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Controller Lighting</h2>
            <p className="studio-section-sub">
              Customize lightbar effects, brightness, and color transitions.
            </p>
          </div>
          <span className={`chip ${lighting.effect === 'off' ? '' : 'chip-cobalt'}`}>
            {EFFECT_LABELS[lighting.effect]}
          </span>
        </div>

        <div className="studio-surface">
          {/* Sculptural Live Lightbar Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span className="setting-label" style={{ fontSize: 13 }}>
                Lightbar Preview
              </span>
              <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                {lighting.effect === 'off'
                  ? 'Off'
                  : `${lighting.colors.length} color${lighting.colors.length > 1 ? 's' : ''} · ${lighting.brightness}%`}
              </span>
            </div>

            <div
              aria-label="Live controller lightbar preview"
              style={{
                height: 36,
                borderRadius: 'var(--radius-pill)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-well)',
                boxShadow: previewGlow,
                overflow: 'hidden',
                position: 'relative',
                transition: 'box-shadow var(--t-med)',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: 'var(--radius-pill)',
                  background: previewBackground,
                  opacity: previewOpacity,
                  transition: 'opacity var(--t-fast), background var(--t-fast)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: 'var(--radius-pill)',
                  background:
                    'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 48%, rgba(0,0,0,0.14) 100%)',
                  pointerEvents: 'none',
                }}
              />
            </div>
          </div>

          {/* Lighting Controls */}
          <div className="setting-list">
            {/* Effect Mode */}
            <div
              className="setting-row"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
            >
              <div className="setting-info">
                <span className="setting-label">Effect Mode</span>
                <span className="setting-desc">Choose how the lightbar animates on your controller.</span>
              </div>
              <div
                className="seg"
                role="group"
                aria-label="Lighting effect mode"
                style={{ flexWrap: 'wrap', width: '100%' }}
              >
                {EFFECTS.map((eff) => (
                  <button
                    key={eff.id}
                    type="button"
                    className={`seg-btn ${lighting.effect === eff.id ? 'active' : ''}`}
                    style={{ flex: '1 1 74px' }}
                    onClick={() => updateLighting({ effect: eff.id })}
                  >
                    {eff.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Brightness */}
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Brightness</span>
                <span className="setting-desc">Overall LED illumination level.</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  aria-label="Lighting brightness"
                  min={0}
                  max={100}
                  step={1}
                  value={lighting.brightness}
                  onChange={(e) => updateLighting({ brightness: Number(e.target.value) })}
                />
                <span
                  className="mono num"
                  style={{ fontSize: 12.5, fontWeight: 600, minWidth: 38, textAlign: 'end' }}
                >
                  {lighting.brightness}%
                </span>
              </div>
            </div>

            {/* Animation Speed */}
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Animation Speed</span>
                <span className="setting-desc">Pace of breathing, gradient, and streaming effects.</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  aria-label="Animation speed"
                  min={0}
                  max={100}
                  step={1}
                  value={lighting.speed}
                  onChange={(e) => updateLighting({ speed: Number(e.target.value) })}
                />
                <span
                  className="mono num"
                  style={{ fontSize: 12.5, fontWeight: 600, minWidth: 38, textAlign: 'end' }}
                >
                  {lighting.speed}%
                </span>
              </div>
            </div>

            {/* Vibration-Sync Toggle */}
            <div className="setting-row toggle-row">
              <div className="setting-info">
                <span className="setting-label">Vibration Sync</span>
                <span className="setting-desc">
                  Pulse lightbar brightness in response to grip rumble.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={lighting.vibrationSync}
                aria-label="Vibration Sync"
                className="switch"
                onClick={() => updateLighting({ vibrationSync: !lighting.vibrationSync })}
              />
            </div>

            {/* Color Stops */}
            <div
              className="setting-row"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div className="setting-info">
                  <span className="setting-label">Color Stops ({lighting.colors.length}/4)</span>
                  <span className="setting-desc">Pick up to four colors for solid or gradient playback.</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={lighting.colors.length >= 4}
                  onClick={addStop}
                >
                  <Plus size={13} />
                  Add Color
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {lighting.colors.map((stop, idx) => {
                  const hex = rgbToHex(stop);
                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '8px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--bg-well)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <input
                          type="color"
                          aria-label={`Color stop ${idx + 1}`}
                          value={hex}
                          onChange={(e) => updateStop(idx, e.target.value)}
                          style={{
                            width: 30,
                            height: 24,
                            borderRadius: 'var(--radius-xs)',
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                          Color {idx + 1}
                        </span>
                        <span className="mono num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {hex}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '5px 8px' }}
                        disabled={lighting.colors.length <= 1}
                        onClick={() => removeStop(idx)}
                        aria-label={`Remove color ${idx + 1}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Curated Presets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-muted)' }}>
              <Palette size={13} />
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Quick Presets</span>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              {LIGHTING_PRESETS.map((preset) => {
                const isActive =
                  lighting.effect === preset.effect &&
                  lighting.colors.length === preset.colors.length &&
                  lighting.colors.every(
                    (c, i) =>
                      c.r === preset.colors[i].r &&
                      c.g === preset.colors[i].g &&
                      c.b === preset.colors[i].b,
                  );
                return (
                  <button
                    key={preset.name}
                    type="button"
                    className={`scene-card ${isActive ? 'active' : ''}`}
                    aria-pressed={isActive}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                    onClick={() =>
                      updateLighting({
                        effect: preset.effect,
                        colors: preset.colors.map((c) => ({ ...c })),
                      })
                    }
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                        {preset.name}
                      </span>
                      <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {EFFECT_LABELS[preset.effect]}
                      </span>
                    </div>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      {preset.colors.map((c, i) => (
                        <span
                          key={i}
                          style={{
                            width: 12,
                            height: 12,
                            borderRadius: 'var(--radius-pill)',
                            border: '1px solid var(--border-strong)',
                            background: rgbToHex(c),
                            display: 'inline-block',
                          }}
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Apply Lighting */}
          <div
            style={{
              paddingTop: 14,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'flex-end',
            }}
          >
            <button
              type="button"
              className="btn btn-primary"
              disabled={committingLight}
              onClick={handleCommitLighting}
            >
              <Save size={14} />
              {committingLight ? 'Applying…' : 'Apply Lighting'}
            </button>
          </div>
        </div>
      </section>

      {/* Right Column: Vibration & Rumble */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Vibration &amp; Rumble</h2>
            <p className="studio-section-sub">
              Tune grip and trigger motor intensity and test feedback live.
            </p>
          </div>
          <span className="chip mono num">
            {vib.gripLeftStrength}/{vib.gripRightStrength}/{vib.triggerLeftStrength}/{vib.triggerRightStrength}%
          </span>
        </div>

        <div className="studio-surface">
          {hasVcmConflict && (
            <div className="banner warn" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <strong>Adaptive trigger feedback is active.</strong> Set Trigger Vibration Bind to{' '}
                <strong>Off</strong> to prevent motor conflicts on the triggers.
              </div>
            </div>
          )}

          {/* 4-Motor Intensity Sliders & Trigger Bind Settings */}
          <div className="setting-list">
            {(
              [
                {
                  key: 'gripLeftStrength',
                  label: 'Left Grip Motor',
                  desc: 'Low-frequency main rumble in the left handle.',
                },
                {
                  key: 'gripRightStrength',
                  label: 'Right Grip Motor',
                  desc: 'High-frequency detail rumble in the right handle.',
                },
                {
                  key: 'triggerLeftStrength',
                  label: 'Left Trigger Motor',
                  desc: 'Impulse vibration intensity for LT.',
                },
                {
                  key: 'triggerRightStrength',
                  label: 'Right Trigger Motor',
                  desc: 'Impulse vibration intensity for RT.',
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
                    max={100}
                    step={1}
                    value={vib[key]}
                    onChange={(e) => updateVibration({ [key]: Number(e.target.value) })}
                  />
                  <span
                    className="mono num"
                    style={{ fontSize: 12.5, fontWeight: 600, minWidth: 38, textAlign: 'end' }}
                  >
                    {vib[key]}%
                  </span>
                </div>
              </div>
            ))}

            {/* Trigger Vibration Bind */}
            <div
              className="setting-row"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
            >
              <div className="setting-info">
                <span className="setting-label">Trigger Vibration Bind</span>
                <span className="setting-desc">
                  Native uses game impulse triggers; Follow Grip mirrors main rumble to LT and RT.
                </span>
              </div>
              <div
                className="seg"
                role="group"
                aria-label="Trigger vibration bind mode"
                style={{ flexWrap: 'wrap', width: '100%' }}
              >
                {BIND_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`seg-btn ${vib.triggerBindMode === m.id ? 'active' : ''}`}
                    style={{ flex: '1 1 92px' }}
                    onClick={() => updateVibration({ triggerBindMode: m.id })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sync Lighting with Vibration */}
            <div className="setting-row toggle-row">
              <div className="setting-info">
                <span className="setting-label">Sync Lighting with Vibration</span>
                <span className="setting-desc">
                  Link active profile vibration feedback with the onboard lightbar.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={vib.syncWithRgb}
                aria-label="Sync Lighting with Vibration"
                className="switch"
                onClick={() => updateVibration({ syncWithRgb: !vib.syncWithRgb })}
              />
            </div>
          </div>

          {/* Integrated Test Vibration Bar */}
          <div
            style={{
              background: 'var(--bg-well)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: 'var(--ink)',
                }}
              >
                <Vibrate size={15} style={{ color: 'var(--accent)' }} />
                Test Vibration
              </span>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                Preview current motor levels
              </span>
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
              <div className="seg" role="group" aria-label="Test pulse duration">
                {BURST_DURATIONS.map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    className={`seg-btn mono num ${burstMs === ms ? 'active' : ''}`}
                    onClick={() => setBurstMs(ms)}
                  >
                    {ms}ms
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-accent btn-sm"
                  disabled={rumbling}
                  onClick={handleFireRumble}
                >
                  <Play size={13} />
                  Test Pulse
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={rumbling}
                  onClick={handleStopRumble}
                >
                  <Square size={12} />
                  Stop
                </button>
              </div>
            </div>
          </div>

          {/* Apply Vibration */}
          <div
            style={{
              paddingTop: 14,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'flex-end',
            }}
          >
            <button
              type="button"
              className="btn btn-primary"
              disabled={committingVib}
              onClick={handleCommitVibration}
            >
              <Save size={14} />
              {committingVib ? 'Applying…' : 'Apply Vibration'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
