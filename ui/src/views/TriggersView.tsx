import React, { useState } from 'react';
import {
  Check,
  Lightning,
  Play,
  Power,
  SlidersHorizontal,
  Warning,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { CurveEditor } from '../components/CurveEditor';
import {
  CurvePresetGlyph,
  RapidTriggerGlyph,
  TriggerPaddleGlyph,
  VcmForceGlyph,
} from '../components/FeatureGlyphs';
import { TRIGGER_CURVE_PRESETS, VCM_SCENES } from '../data/hardware';
import type { ControllerCapabilities, MappingConfig, TriggerConfig } from '../types/api';

interface TriggersViewProps {
  mapping: MappingConfig;
  capabilities?: ControllerCapabilities | null;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  proMode: boolean;
}

const TRIGGER_PRESET_OPTIONS: { id: TriggerConfig['preset']; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'hair', label: 'Hair' },
  { id: 'progressive', label: 'Progressive' },
  { id: 'custom', label: 'Custom' },
];

const VCM_MODE_LABELS: Record<number, string> = {
  0: '0 · Off',
  1: '1 · Elastic Resistance',
  2: '2 · Crisp Detent Snap',
  3: '3 · Cyclic Recoil Pulse',
  4: '4 · Two-Stage Break',
  5: '5 · Impact Bottom-Out',
  6: '6 · Linear Spring',
  7: '7 · Custom Waveform',
};

function buildVcmParams(cfg: TriggerConfig): number[] {
  const start = Math.max(0, Math.min(100, Math.round(cfg.vcmStartPoint)));
  const strength = Math.max(0, Math.min(100, Math.round(cfg.vcmStrength)));
  const freq = Math.max(1, Math.min(60, Math.round(cfg.vcmFrequencyHz)));
  const end = Math.max(0, Math.min(100, Math.round(cfg.vcmEndPoint)));
  const mode = Math.max(0, Math.min(7, Math.round(cfg.vcmMode)));
  if (mode === 3 || mode === 5) {
    return [start, strength, freq, end, Math.round(strength * 0.45), 0];
  }
  return [start, strength, end, Math.round(strength * 0.5), freq, 0];
}

export const TriggersView: React.FC<TriggersViewProps> = ({
  mapping,
  capabilities,
  onChangeMapping,
  onCommitMapping,
  onToast,
  proMode,
}) => {
  const supportsForceTriggers = capabilities
    ? capabilities.hasVcmTriggers || capabilities.hasForceTriggers
    : true;
  const [testingSide, setTestingSide] = useState<'left' | 'right' | 'both' | 'off' | null>(null);
  const [committing, setCommitting] = useState(false);
  const [sceneFilter, setSceneFilter] = useState<{
    left: 'All' | 'Firearm' | 'Melee';
    right: 'All' | 'Firearm' | 'Melee';
  }>({
    left: 'All',
    right: 'All',
  });

  const anyVcmEnabled =
    supportsForceTriggers && (mapping.leftTrigger.vcmEnabled || mapping.rightTrigger.vcmEnabled);
  const hasConflict = anyVcmEnabled && mapping.vibration.triggerBindMode !== 'none';

  const updateTrigger = (side: 'left' | 'right', patch: Partial<TriggerConfig>) => {
    const key = side === 'left' ? 'leftTrigger' : 'rightTrigger';
    onChangeMapping({
      ...mapping,
      [key]: {
        ...mapping[key],
        ...patch,
      },
    });
  };

  const handleClearConflict = () => {
    onChangeMapping({
      ...mapping,
      vibration: {
        ...mapping.vibration,
        triggerBindMode: 'none',
      },
    });
    onToast('Trigger vibration link cleared so adaptive force feedback can run', 'ok');
  };

  const handleSendSingleVcm = async (side: 'left' | 'right') => {
    const cfg = side === 'left' ? mapping.leftTrigger : mapping.rightTrigger;
    const target = side === 'left' ? 0 : 1;
    setTestingSide(side);
    try {
      const mode = cfg.vcmEnabled ? Math.max(1, cfg.vcmMode) : 0;
      const params = cfg.vcmEnabled ? buildVcmParams({ ...cfg, vcmMode: mode }) : [0, 0, 0, 0, 0, 0];
      await api.setMotor({
        area: 1,
        target,
        mode,
        params,
        sceneId: cfg.vcmSceneId,
      });
      const scene = VCM_SCENES.find((s) => s.id === cfg.vcmSceneId);
      onToast(
        `${side === 'left' ? 'Left Trigger' : 'Right Trigger'} updated: ${
          cfg.vcmEnabled ? `${scene?.name ?? `Effect #${cfg.vcmSceneId}`} (${cfg.vcmStrength}%)` : 'Off'
        }`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to test trigger force feedback', 'err');
    } finally {
      setTestingSide(null);
    }
  };

  const handleApplyBothVcmLive = async () => {
    setTestingSide('both');
    try {
      const sides: { target: number; cfg: TriggerConfig }[] = [
        { target: 0, cfg: mapping.leftTrigger },
        { target: 1, cfg: mapping.rightTrigger },
      ];
      for (const item of sides) {
        const mode = item.cfg.vcmEnabled ? Math.max(1, item.cfg.vcmMode) : 0;
        const params = item.cfg.vcmEnabled
          ? buildVcmParams({ ...item.cfg, vcmMode: mode })
          : [0, 0, 0, 0, 0, 0];
        await api.setMotor({
          area: 1,
          target: item.target,
          mode,
          params,
          sceneId: item.cfg.vcmSceneId,
        });
      }
      onToast('Adaptive force feedback applied to both triggers', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to apply live force feedback', 'err');
    } finally {
      setTestingSide(null);
    }
  };

  const handleDisableVcmMotors = async () => {
    setTestingSide('off');
    try {
      await api.setMotor({
        area: 1,
        target: 2,
        mode: 0,
        params: [0, 0, 0, 0, 0, 0],
      });
      onChangeMapping({
        ...mapping,
        leftTrigger: { ...mapping.leftTrigger, vcmEnabled: false, vcmMode: 0 },
        rightTrigger: { ...mapping.rightTrigger, vcmEnabled: false, vcmMode: 0 },
      });
      onToast('Adaptive force feedback turned off for both triggers', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to turn off trigger force feedback', 'err');
    } finally {
      setTestingSide(null);
    }
  };

  const handleWriteTriggerCurves = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommitting(false);
    }
  };

  const renderTriggerColumn = (side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const cfg = isLeft ? mapping.leftTrigger : mapping.rightTrigger;
    const title = isLeft ? 'Left Trigger' : 'Right Trigger';
    const shortName = isLeft ? 'LT' : 'RT';
    const accent = isLeft ? 'var(--accent)' : 'var(--secondary)';
    const accentSoft = isLeft ? 'var(--accent-soft)' : 'var(--secondary-soft)';
    const accentBorder = isLeft ? 'var(--accent-border)' : 'var(--secondary-border)';
    const activeScene = VCM_SCENES.find((s) => s.id === cfg.vcmSceneId) ?? VCM_SCENES[0];
    const currentFilter = sceneFilter[side];
    const filteredScenes =
      currentFilter === 'All' ? VCM_SCENES : VCM_SCENES.filter((s) => s.category === currentFilter);

    const selectPreset = (preset: TriggerConfig['preset']) => {
      updateTrigger(side, {
        preset,
        points: TRIGGER_CURVE_PRESETS[preset].map((p) => ({ ...p })),
      });
    };

    const selectScene = (sceneId: number) => {
      const scene = VCM_SCENES.find((s) => s.id === sceneId);
      if (!scene) return;
      updateTrigger(side, {
        vcmEnabled: true,
        vcmSceneId: scene.id,
        vcmMode: scene.mode,
        vcmStrength: scene.strength,
        vcmFrequencyHz: scene.frequencyHz,
        vcmStartPoint: scene.startPoint,
        vcmEndPoint: scene.endPoint,
      });
    };

    const vcmStart = Math.min(cfg.vcmStartPoint, cfg.vcmEndPoint);
    const vcmSpan = Math.max(2, Math.abs(cfg.vcmEndPoint - cfg.vcmStartPoint));

    return (
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <span style={{ color: accent, display: 'inline-flex' }}>
                <TriggerPaddleGlyph side={isLeft ? 'LT' : 'RT'} size={20} />
              </span>
              {title}
            </h2>
            <p className="studio-section-sub">
              Travel response, rapid reset, and adaptive resistance
              {proMode ? ` · ${isLeft ? 'VCM-0' : 'VCM-1'}` : ''}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {cfg.rapidTrigger && <span className="chip chip-cobalt">Rapid Reset</span>}
            <span className={`chip ${cfg.vcmEnabled ? 'chip-ok' : ''}`}>
              {cfg.vcmEnabled ? activeScene.name : 'Force Off'}
            </span>
          </div>
        </div>

        <div className="studio-surface">
          {/* Travel & Force Wall Bar */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                Active travel range
              </span>
              <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                {cfg.minTravel}% – {cfg.maxTravel}%
                {cfg.vcmEnabled ? ` · Resistance ${vcmStart}% – ${cfg.vcmEndPoint}%` : ''}
              </span>
            </div>
            <div
              aria-hidden="true"
              style={{
                position: 'relative',
                height: 10,
                borderRadius: 'var(--radius-xs)',
                background: 'var(--bg-well)',
                border: '1px solid var(--border-subtle)',
                overflow: 'hidden',
              }}
            >
              {/* Active travel fill */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  insetInlineStart: `${cfg.minTravel}%`,
                  width: `${Math.max(0, cfg.maxTravel - cfg.minTravel)}%`,
                  background: accentSoft,
                }}
              />
              {/* Deadzone caps */}
              {cfg.minTravel > 0 && (
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    insetInlineStart: 0,
                    width: `${cfg.minTravel}%`,
                    background: 'var(--border-default)',
                  }}
                />
              )}
              {cfg.maxTravel < 100 && (
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    insetInlineStart: `${cfg.maxTravel}%`,
                    width: `${100 - cfg.maxTravel}%`,
                    background: 'var(--border-default)',
                  }}
                />
              )}
              {/* Adaptive resistance band */}
              {cfg.vcmEnabled && (
                <div
                  style={{
                    position: 'absolute',
                    top: 1,
                    bottom: 1,
                    insetInlineStart: `${vcmStart}%`,
                    width: `${vcmSpan}%`,
                    background: accent,
                    borderRadius: 'var(--radius-xs)',
                    opacity: 0.9,
                  }}
                />
              )}
            </div>
          </div>

          {/* Preset Selector */}
          <div className="seg" style={{ width: '100%' }} role="group" aria-label={`${title} curve preset`}>
            {TRIGGER_PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`seg-btn ${cfg.preset === opt.id ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => selectPreset(opt.id)}
              >
                <CurvePresetGlyph preset={opt.id} size={13} />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {/* Smooth Curve Editor */}
          <CurveEditor
            title={`${shortName} travel curve`}
            points={cfg.points}
            innerDeadzone={cfg.minTravel}
            outerDeadzone={cfg.maxTravel}
            accentColor={accent}
            onChange={(points) => updateTrigger(side, { preset: 'custom', points })}
          />

          {/* Calm Setting List: Travel & Rapid Trigger */}
          <div className="setting-list" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Minimum travel</span>
                <span className="setting-desc">Ignore light resting pressure at the top</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={cfg.minTravel}
                  className={side === 'right' ? 'slider-secondary' : undefined}
                  aria-label={`${title} minimum travel`}
                  style={{ width: 136, '--range-pct': `${(cfg.minTravel / 40) * 100}%` } as React.CSSProperties}
                  onChange={(e) => {
                    const nextMin = Number(e.target.value);
                    updateTrigger(side, {
                      minTravel: Math.min(nextMin, cfg.maxTravel - 10),
                    });
                  }}
                />
                <span className="mono num" style={{ width: 40, textAlign: 'end', fontSize: '0.78125rem', fontWeight: 600 }}>
                  {cfg.minTravel}%
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Maximum travel</span>
                <span className="setting-desc">Reach 100% output earlier in the pull</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={1}
                  value={cfg.maxTravel}
                  className={side === 'right' ? 'slider-secondary' : undefined}
                  aria-label={`${title} maximum travel`}
                  style={{ width: 136, '--range-pct': `${((cfg.maxTravel - 60) / 40) * 100}%` } as React.CSSProperties}
                  onChange={(e) => {
                    const nextMax = Number(e.target.value);
                    updateTrigger(side, {
                      maxTravel: Math.max(nextMax, cfg.minTravel + 10),
                    });
                  }}
                />
                <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {cfg.maxTravel}%
                </span>
              </div>
            </div>

            <div className="setting-row toggle-row">
              <div className="setting-lead">
                <span className={`setting-glyph ${cfg.rapidTrigger ? 'accent' : ''}`}>
                  <RapidTriggerGlyph size={16} />
                </span>
                <div className="setting-info">
                  <span className="setting-label">Rapid trigger reset</span>
                  <span className="setting-desc">Reset actuation immediately as you lift your finger</span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={cfg.rapidTrigger}
                aria-label={`${title} rapid trigger reset`}
                className="switch"
                onClick={() => updateTrigger(side, { rapidTrigger: !cfg.rapidTrigger })}
              />
            </div>

            {supportsForceTriggers && (
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${cfg.vcmEnabled ? 'accent' : ''}`}>
                    <VcmForceGlyph
                      mode={cfg.vcmEnabled ? cfg.vcmMode : 0}
                      category={activeScene.category}
                      size={16}
                    />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      {capabilities?.hasVcmTriggers ? 'Adaptive Force Feedback' : 'ForceAdapt Trigger Feedback'}
                      {proMode && (
                        <span className="mono" style={{ fontSize: 11, fontWeight: 500, color: 'var(--ink-faint)' }}>
                          {capabilities?.protocol === 'classic_v1'
                            ? '0x05 0xA0'
                            : capabilities?.protocol === 'v2'
                              ? '0x51'
                              : '0x53 · ramId=6'}
                        </span>
                      )}
                    </span>
                    <span className="setting-desc">
                      {cfg.vcmEnabled
                        ? `Active feel: ${activeScene.name} (${activeScene.category})`
                        : `Standby feel: ${activeScene.name} (${activeScene.category})`}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={cfg.vcmEnabled}
                  aria-label={`${title} adaptive force feedback`}
                  className="switch"
                  onClick={() => {
                    const nextEnabled = !cfg.vcmEnabled;
                    updateTrigger(side, {
                      vcmEnabled: nextEnabled,
                      vcmMode: nextEnabled ? Math.max(1, cfg.vcmMode || activeScene.mode) : 0,
                    });
                  }}
                />
              </div>
            )}
          </div>

          {/* Adaptive Feel Scenes & Resistance Tuning */}
          {supportsForceTriggers && (
          <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div className="seg" role="group" aria-label={`Filter ${title} force effects`}>
                {(['All', 'Firearm', 'Melee'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`seg-btn ${currentFilter === cat ? 'active' : ''}`}
                    onClick={() => setSceneFilter((prev) => ({ ...prev, [side]: cat }))}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={testingSide !== null}
                title={proMode ? 'Test VCM motor live (0x53)' : undefined}
                onClick={() => void handleSendSingleVcm(side)}
              >
                <Play size={14} />
                {testingSide === side ? 'Testing…' : 'Test Feel'}
              </button>
            </div>

            <div className="grid-2" style={{ gap: 10 }}>
              {filteredScenes.map((scene) => {
                const selected = cfg.vcmSceneId === scene.id;
                const activeSelected = cfg.vcmEnabled && selected;
                return (
                  <button
                    key={scene.id}
                    type="button"
                    className={`scene-card ${activeSelected ? 'active' : ''}`}
                    aria-pressed={activeSelected}
                    onClick={() => selectScene(scene.id)}
                    style={{
                      opacity: cfg.vcmEnabled ? 1 : 0.72,
                      borderColor: activeSelected
                        ? accent
                        : selected
                          ? 'var(--border-strong)'
                          : undefined,
                      background: activeSelected ? accentSoft : undefined,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        width: '100%',
                      }}
                    >
                      <span className="scene-card-head">
                        <span className="scene-card-glyph" style={activeSelected ? { color: accent } : undefined}>
                          <VcmForceGlyph mode={scene.mode} category={scene.category} size={14} />
                        </span>
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 600,
                            color: 'var(--ink)',
                            lineHeight: 1.25,
                          }}
                        >
                          {scene.name}
                        </span>
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          color: activeSelected ? accent : 'var(--ink-faint)',
                          flexShrink: 0,
                        }}
                      >
                        {scene.category}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: 11.5,
                        color: 'var(--ink-muted)',
                        lineHeight: 1.35,
                      }}
                    >
                      {scene.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Resistance Tuning (Borderless setting rows, zero nested card box) */}
          <div
            className="setting-list"
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 6,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: 6,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: 'var(--ink-secondary)',
                }}
              >
                <SlidersHorizontal size={14} />
                Resistance tuning
              </span>
              <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                {cfg.vcmStrength}% · {cfg.vcmFrequencyHz} Hz
              </span>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Force strength</span>
                <span className="setting-desc">Motor pushback intensity</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cfg.vcmStrength}
                  aria-label={`${title} force strength`}
                  style={{ width: 124 }}
                  onChange={(e) => updateTrigger(side, { vcmStrength: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {cfg.vcmStrength}%
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Pulse frequency</span>
                <span className="setting-desc">Vibration cadence for recoil and cyclic effects</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={1}
                  max={60}
                  step={1}
                  value={cfg.vcmFrequencyHz}
                  aria-label={`${title} pulse frequency`}
                  style={{ width: 124 }}
                  onChange={(e) => updateTrigger(side, { vcmFrequencyHz: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 44, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {cfg.vcmFrequencyHz} Hz
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Resistance start</span>
                <span className="setting-desc">Pull depth where resistance engages</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cfg.vcmStartPoint}
                  aria-label={`${title} resistance start`}
                  style={{ width: 124 }}
                  onChange={(e) => updateTrigger(side, { vcmStartPoint: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {cfg.vcmStartPoint}%
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Resistance end</span>
                <span className="setting-desc">Pull depth where resistance releases</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cfg.vcmEndPoint}
                  aria-label={`${title} resistance end`}
                  style={{ width: 124 }}
                  onChange={(e) => updateTrigger(side, { vcmEndPoint: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {cfg.vcmEndPoint}%
                </span>
              </div>
            </div>

            {proMode && (
              <div
                className="setting-row"
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="setting-label">VCM firmware mode (0–7)</span>
                  <span className="mono num" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    {VCM_MODE_LABELS[cfg.vcmMode] ?? `Mode ${cfg.vcmMode}`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={7}
                  step={1}
                  value={cfg.vcmMode}
                  aria-label={`${title} VCM firmware mode`}
                  onChange={(e) => updateTrigger(side, { vcmMode: Number(e.target.value) })}
                />
                <div
                  className="mono num"
                  style={{
                    fontSize: 11,
                    color: 'var(--ink-muted)',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-well)',
                    border: `1px solid ${accentBorder}`,
                    wordBreak: 'break-word',
                  }}
                >
                  0x53 payload: area=1 target={isLeft ? 0 : 1} mode={cfg.vcmMode} params=[
                  {buildVcmParams(cfg).join(', ')}]
                </div>
              </div>
            )}
          </div>
          </>
          )}
        </div>
      </section>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Conflict Guard Banner */}
      {hasConflict && (
        <div
          className="banner warn"
          role="alert"
          style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 260 }}>
            <Warning size={16} style={{ marginTop: 2 }} />
            <div>
              <strong>Trigger vibration link active:</strong> Adaptive force feedback cannot run while triggers are
              linked to grip vibration (<span className="mono">{mapping.vibration.triggerBindMode}</span>). Clear the
              link to let adaptive force feedback control the triggers.
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-accent" onClick={handleClearConflict}>
            Clear Vibration Link
          </button>
        </div>
      )}

      {/* Side-by-side Left & Right Trigger Studio Columns */}
      <div className="studio-split-even">
        {renderTriggerColumn('left')}
        {renderTriggerColumn('right')}
      </div>

      {/* Action Bar */}
      <div
        className="studio-surface"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          padding: '16px 22px',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {supportsForceTriggers && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={testingSide !== null}
                title={proMode ? 'Apply adaptive force motors live' : undefined}
                onClick={() => void handleApplyBothVcmLive()}
              >
                <Lightning size={14} />
                {testingSide === 'both' ? 'Applying…' : 'Apply Force Live'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={testingSide !== null}
                onClick={() => void handleDisableVcmMotors()}
              >
                <Power size={14} />
                {testingSide === 'off' ? 'Turning off…' : 'Turn Off Force'}
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={committing}
          title={proMode ? 'Write trigger settings (0xA4)' : undefined}
          onClick={() => void handleWriteTriggerCurves()}
        >
          <Check size={15} />
          {committing ? 'Applying…' : 'Apply Trigger Settings'}
        </button>
      </div>
    </div>
  );
};
