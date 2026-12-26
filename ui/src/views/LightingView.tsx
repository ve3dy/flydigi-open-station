import React, { useState } from 'react';
import {
  FloppyDisk,
  Palette,
  Play,
  Plus,
  Square,
  Trash,
  Vibrate,
  Warning,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import {
  LightEffectGlyph,
  MotorZoneGlyph,
  SettingRowGlyph,
  TriggerBindGlyph,
} from '../components/FeatureGlyphs';
import type {
  LightingConfig,
  LightingEffect,
  MappingConfig,
  RgbStop,
  VibrationConfig,
} from '../types/api';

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
    name: 'Surgical Teal',
    effect: 'gradient',
    colors: [
      { r: 0, g: 234, b: 208 },
      { r: 0, g: 168, b: 152 },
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
    name: 'Signal Green',
    effect: 'solid',
    colors: [{ r: 76, g: 195, b: 138 }],
  },
  {
    name: 'Tri-Band Sweep',
    effect: 'streaming',
    colors: [
      { r: 0, g: 234, b: 208 },
      { r: 76, g: 195, b: 138 },
      { r: 245, g: 158, b: 11 },
    ],
  },
];

const BIND_MODES: { id: VibrationConfig['triggerBindMode']; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'native', label: 'Native' },
  { id: 'follow_grip', label: 'Follow grip' },
  { id: 'follow_trigger_press', label: 'Trigger press' },
];

const BURST_DURATIONS = [200, 500, 1000] as const;

const FALLBACK_STOPS: RgbStop[] = [
  { r: 0, g: 234, b: 208 },
  { r: 245, g: 158, b: 11 },
  { r: 76, g: 195, b: 138 },
  { r: 229, g: 72, b: 77 },
];

function rgbToHex(c: RgbStop): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r))).toString(16).padStart(2, '0');
  const g = Math.max(0, Math.min(255, Math.round(c.g))).toString(16).padStart(2, '0');
  const b = Math.max(0, Math.min(255, Math.round(c.b))).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

function hexToRgb(hex: string): RgbStop {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 0, g: 234, b: 208 };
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
    lighting.effect === 'off' ? 0.3 : Math.max(0.2, lighting.brightness / 100);

  return (
    <div className="studio-split-even">
      {/* Left Column: Controller Lighting */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Controller lighting</h2>
            <p className="studio-section-sub">
              Lightbar effects, brightness, and color transitions
            </p>
          </div>
          <span className="meta-tag mono">
            {EFFECT_LABELS[lighting.effect]}
          </span>
        </div>

        <div className="bezel-tray">
          <div className="studio-surface bezel-inner">
            {/* Machined Flat Lightbar Preview (no glow, no glossy sheen) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span className="setting-label" style={{ fontSize: 13 }}>
                  Lightbar preview
                </span>
                <span className="mono num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {lighting.effect === 'off'
                    ? 'Off'
                    : `${lighting.colors.length} color${lighting.colors.length > 1 ? 's' : ''} · ${lighting.brightness}%`}
                </span>
              </div>

              <div className="lightbar-channel" aria-label="Live controller lightbar preview">
                <div
                  className="lightbar-strip"
                  style={{
                    background: previewBackground,
                    opacity: previewOpacity,
                  }}
                />
              </div>
            </div>

            {/* Lighting Controls */}
            <div className="setting-list">
              {/* Effect Mode — 3x2 Machined Grid (never wraps unevenly inside a pill) */}
              <div
                className="setting-row"
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
              >
                <div className="setting-info">
                  <span className="setting-label">Effect mode</span>
                  <span className="setting-desc">How the onboard lightbar animates</span>
                </div>
                <div
                  className="option-grid cols-3"
                  role="radiogroup"
                  aria-label="Lighting effect mode"
                >
                  {EFFECTS.map((eff) => {
                    const active = lighting.effect === eff.id;
                    return (
                      <button
                        key={eff.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`option-cell ${active ? 'active' : ''}`}
                        onClick={() => updateLighting({ effect: eff.id })}
                      >
                        <LightEffectGlyph effect={eff.id} size={14} />
                        <span>{eff.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Brightness */}
              <div className="setting-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="brightness" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Brightness</span>
                    <span className="setting-desc">Overall LED output level</span>
                  </div>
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
                    style={{ fontSize: 12.5, fontWeight: 500, minWidth: 40, textAlign: 'end' }}
                  >
                    {lighting.brightness}%
                  </span>
                </div>
              </div>

              {/* Animation Speed */}
              <div className="setting-row">
                <div className="setting-info">
                  <span className="setting-label">Animation speed</span>
                  <span className="setting-desc">Cycle pace for breathing, gradient, and streaming</span>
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
                    style={{ fontSize: 12.5, fontWeight: 500, minWidth: 40, textAlign: 'end' }}
                  >
                    {lighting.speed}%
                  </span>
                </div>
              </div>

              {/* Vibration-Sync Toggle */}
              <div className="setting-row toggle-row">
                <div className="setting-info">
                  <span className="setting-label">Vibration sync</span>
                  <span className="setting-desc">
                    Modulate lightbar brightness with grip rumble
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lighting.vibrationSync}
                  aria-label="Vibration sync"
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
                    <span className="setting-label">Color stops ({lighting.colors.length}/4)</span>
                    <span className="setting-desc">Up to four stops for solid or gradient playback</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={lighting.colors.length >= 4}
                    onClick={addStop}
                  >
                    <Plus size={14} />
                    <span>Add color</span>
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {lighting.colors.map((stop, idx) => {
                    const hex = rgbToHex(stop);
                    return (
                      <div key={idx} className="color-stop-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                          <input
                            type="color"
                            aria-label={`Color stop ${idx + 1}`}
                            value={hex}
                            onChange={(e) => updateStop(idx, e.target.value)}
                            style={{
                              width: 28,
                              height: 24,
                              borderRadius: 'var(--radius-xs)',
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                            Color {idx + 1}
                          </span>
                          <span className="mono num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                            {hex}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '4px 8px' }}
                          disabled={lighting.colors.length <= 1}
                          onClick={() => removeStop(idx)}
                          aria-label={`Remove color ${idx + 1}`}
                        >
                          <Trash size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Curated Presets */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink-muted)' }}>
                <Palette size={15} />
                <span style={{ fontSize: 12.5, fontWeight: 500 }}>Quick presets</span>
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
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
                        gap: 12,
                      }}
                      onClick={() =>
                        updateLighting({
                          effect: preset.effect,
                          colors: preset.colors.map((c) => ({ ...c })),
                        })
                      }
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                          {preset.name}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {EFFECT_LABELS[preset.effect]}
                        </span>
                      </div>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        {preset.colors.map((c, i) => (
                          <span
                            key={i}
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: 2,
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
            <div className="surface-foot">
              <button
                type="button"
                className="btn btn-primary"
                disabled={committingLight}
                onClick={handleCommitLighting}
              >
                <FloppyDisk size={15} />
                <span>{committingLight ? 'Applying…' : 'Apply lighting'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Right Column: Vibration & Rumble */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Vibration &amp; rumble</h2>
            <p className="studio-section-sub">
              Grip and trigger motor intensity with live test pulse
            </p>
          </div>
          <span className="meta-tag mono num">
            {vib.gripLeftStrength}/{vib.gripRightStrength}/{vib.triggerLeftStrength}/{vib.triggerRightStrength}%
          </span>
        </div>

        <div className="bezel-tray">
          <div className="studio-surface bezel-inner">
            {hasVcmConflict && (
              <div className="banner warn" role="alert">
                <Warning size={16} style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <strong>Adaptive trigger feedback is active.</strong> Set Trigger vibration bind to{' '}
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
                    zone: 'gripLeft',
                    label: 'Left grip motor',
                    desc: 'Low-frequency main rumble in the left handle',
                  },
                  {
                    key: 'gripRightStrength',
                    zone: 'gripRight',
                    label: 'Right grip motor',
                    desc: 'High-frequency detail rumble in the right handle',
                  },
                  {
                    key: 'triggerLeftStrength',
                    zone: 'triggerLeft',
                    label: 'Left trigger motor',
                    desc: 'Impulse vibration intensity for LT',
                  },
                  {
                    key: 'triggerRightStrength',
                    zone: 'triggerRight',
                    label: 'Right trigger motor',
                    desc: 'Impulse vibration intensity for RT',
                  },
                ] as const
              ).map(({ key, zone, label, desc }) => (
                <div className="setting-row" key={key}>
                  <div className="setting-lead">
                    <span className="setting-glyph">
                      <MotorZoneGlyph zone={zone} size={18} />
                    </span>
                    <div className="setting-info">
                      <span className="setting-label">{label}</span>
                      <span className="setting-desc">{desc}</span>
                    </div>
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
                      style={{ fontSize: 12.5, fontWeight: 500, minWidth: 40, textAlign: 'end' }}
                    >
                      {vib[key]}%
                    </span>
                  </div>
                </div>
              ))}

              {/* Trigger Vibration Bind — Clean 4-column equal-width grid */}
              <div
                className="setting-row"
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}
              >
                <div className="setting-info">
                  <span className="setting-label">Trigger vibration bind</span>
                  <span className="setting-desc">
                    Native uses game impulse triggers. Follow grip mirrors main rumble to LT and RT.
                  </span>
                </div>
                <div
                  className="option-grid cols-4"
                  role="radiogroup"
                  aria-label="Trigger vibration bind mode"
                >
                  {BIND_MODES.map((m) => {
                    const active = vib.triggerBindMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`option-cell ${active ? 'active' : ''}`}
                        onClick={() => updateVibration({ triggerBindMode: m.id })}
                      >
                        <TriggerBindGlyph mode={m.id} size={13} />
                        <span>{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sync Lighting with Vibration */}
              <div className="setting-row toggle-row">
                <div className="setting-info">
                  <span className="setting-label">Sync lighting with vibration</span>
                  <span className="setting-desc">
                    Link active profile vibration feedback with the onboard lightbar
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={vib.syncWithRgb}
                  aria-label="Sync lighting with vibration"
                  className="switch"
                  onClick={() => updateVibration({ syncWithRgb: !vib.syncWithRgb })}
                />
              </div>
            </div>

            {/* Integrated Test Vibration Bench */}
            <div className="bench-well">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13.5,
                    fontWeight: 500,
                    color: 'var(--ink)',
                  }}
                >
                  <Vibrate size={16} style={{ color: 'var(--accent-text)' }} />
                  Test vibration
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
                    <Play size={14} />
                    <span>Test pulse</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={rumbling}
                    onClick={handleStopRumble}
                  >
                    <Square size={14} />
                    <span>Stop</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Apply Vibration */}
            <div className="surface-foot">
              <button
                type="button"
                className="btn btn-primary"
                disabled={committingVib}
                onClick={handleCommitVibration}
              >
                <FloppyDisk size={15} />
                <span>{committingVib ? 'Applying…' : 'Apply vibration'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
