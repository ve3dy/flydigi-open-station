import React, { useState } from 'react';
import { AlertTriangle, Crosshair, Play, PowerOff, Save, Sliders, Swords, Zap } from 'lucide-react';
import { api } from '../api/client';
import { CurveEditor } from '../components/CurveEditor';
import { TRIGGER_CURVE_PRESETS, VCM_SCENES } from '../data/hardware';
import type { MappingConfig, TriggerConfig } from '../types/api';

interface TriggersViewProps {
  mapping: MappingConfig;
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
  onChangeMapping,
  onCommitMapping,
  onToast,
  proMode,
}) => {
  const [testingSide, setTestingSide] = useState<'left' | 'right' | 'both' | 'off' | null>(null);
  const [committing, setCommitting] = useState(false);

  const anyVcmEnabled = mapping.leftTrigger.vcmEnabled || mapping.rightTrigger.vcmEnabled;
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
    onToast('Trigger vibration bind mode cleared to None (VCM scenes unblocked)', 'ok');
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
        `${side === 'left' ? 'LT' : 'RT'} VCM live packet (0x53) sent: ${
          cfg.vcmEnabled ? `${scene?.name ?? `Scene #${cfg.vcmSceneId}`} (${cfg.vcmStrength}%)` : 'Disabled'
        }`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send VCM test packet', 'err');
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
      onToast('Left + Right VCM trigger motors updated live via 0x53', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to apply live VCM motors', 'err');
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
      onToast('Both VCM trigger motors disabled (0x53 target=BothTrigger, mode=0)', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disable VCM motors', 'err');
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

  const renderTriggerPanel = (side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const cfg = isLeft ? mapping.leftTrigger : mapping.rightTrigger;
    const label = isLeft ? 'Left Trigger (LT)' : 'Right Trigger (RT)';
    const code = isLeft ? 'TRIG-L · VCM-0' : 'TRIG-R · VCM-1';
    const accent = isLeft ? '#1d4ed8' : '#b23b12';
    const activeScene = VCM_SCENES.find((s) => s.id === cfg.vcmSceneId) ?? VCM_SCENES[0];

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

    return (
      <section className={`panel ${cfg.vcmEnabled ? 'armed' : ''}`}>
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-code">{code}</span>
            <h2 className="panel-title">{label}</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {cfg.rapidTrigger && <span className="chip chip-cobalt">RAPID TRIG</span>}
            {cfg.vcmEnabled ? (
              <span className="chip chip-vermilion">VCM ACTIVE</span>
            ) : (
              <span className="chip">VCM OFF</span>
            )}
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Travel Curve Presets & Editor */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="field-label" style={{ fontSize: 12 }}>
                Travel Response Curve
              </span>
              <div className="seg" role="group" aria-label={`${label} travel curve preset`}>
                {TRIGGER_PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`seg-btn ${cfg.preset === opt.id ? 'active' : ''}`}
                    onClick={() => selectPreset(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <CurveEditor
              title={`${isLeft ? 'LT' : 'RT'} Hall Travel Mapping`}
              points={cfg.points}
              innerDeadzone={cfg.minTravel}
              outerDeadzone={cfg.maxTravel}
              accentColor={accent}
              onChange={(points) => updateTrigger(side, { preset: 'custom', points })}
            />

            <div className="grid-2" style={{ gap: 10 }}>
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="field-label">Min Travel Deadzone</span>
                  <span className="mono num" style={{ fontSize: 11, color: 'var(--ink)' }}>
                    {cfg.minTravel}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={cfg.minTravel}
                  onChange={(e) => {
                    const nextMin = Number(e.target.value);
                    updateTrigger(side, {
                      minTravel: Math.min(nextMin, cfg.maxTravel - 10),
                    });
                  }}
                />
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="field-label">Max Travel Clamp</span>
                  <span className="mono num" style={{ fontSize: 11, color: 'var(--ink)' }}>
                    {cfg.maxTravel}%
                  </span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={1}
                  value={cfg.maxTravel}
                  onChange={(e) => {
                    const nextMax = Number(e.target.value);
                    updateTrigger(side, {
                      maxTravel: Math.max(nextMax, cfg.minTravel + 10),
                    });
                  }}
                />
              </div>
            </div>

            <div className="field-row" style={{ borderTop: '1px solid var(--rule-subtle)', paddingTop: 10 }}>
              <div>
                <div className="field-label">Rapid Trigger Reset</div>
                <div className="field-hint">Re-arms actuation immediately on upward Hall travel</div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={cfg.rapidTrigger}
                  onChange={(e) => updateTrigger(side, { rapidTrigger: e.target.checked })}
                />
                <span className="switch-track" />
              </label>
            </div>
          </div>

          {/* VCM Force-Feedback Engine */}
          <div
            style={{
              borderTop: '1px solid var(--rule)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Zap size={14} style={{ color: cfg.vcmEnabled ? 'var(--vermilion)' : 'var(--ink-faint)' }} />
                  <span className="field-label" style={{ fontSize: 12.5 }}>
                    VCM Force-Feedback Engine
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                    0x53 · ramId=6
                  </span>
                </div>
                <div className="field-hint">
                  {cfg.vcmEnabled ? 'Active scene:' : 'Standby scene (VCM off):'}{' '}
                  <span className="mono">{activeScene.name}</span> ({activeScene.category})
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={cfg.vcmEnabled}
                  onChange={(e) =>
                    updateTrigger(side, {
                      vcmEnabled: e.target.checked,
                      vcmMode: e.target.checked ? Math.max(1, cfg.vcmMode || activeScene.mode) : 0,
                    })
                  }
                />
                <span className="switch-track" />
              </label>
            </div>

            {/* 12 Built-In Weapon / Melee Scenes */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 6,
              }}
            >
              {VCM_SCENES.map((scene) => {
                const selected = cfg.vcmSceneId === scene.id;
                const activeSelected = cfg.vcmEnabled && selected;
                const isFirearm = scene.category === 'Firearm';
                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => selectScene(scene.id)}
                    style={{
                      textAlign: 'left',
                      padding: '7px 8px',
                      border: `1px ${cfg.vcmEnabled ? 'solid' : 'dashed'} ${
                        activeSelected
                          ? isLeft
                            ? 'var(--cobalt)'
                            : 'var(--vermilion)'
                          : selected
                            ? 'var(--rule-strong)'
                            : 'var(--rule)'
                      }`,
                      borderRadius: 'var(--radius-xs)',
                      background: activeSelected
                        ? isLeft
                          ? 'var(--cobalt-soft)'
                          : 'var(--vermilion-soft)'
                        : cfg.vcmEnabled
                          ? 'var(--surface)'
                          : 'var(--surface-subtle)',
                      opacity: cfg.vcmEnabled ? 1 : selected ? 0.85 : 0.72,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                      transition: 'border-color var(--t-fast), background var(--t-fast)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span
                        className="mono num"
                        style={{ fontSize: 9.5, color: 'var(--ink-faint)' }}
                      >
                        #{String(scene.id).padStart(2, '0')}
                      </span>
                      <span
                        className={`chip ${isFirearm ? 'chip-cobalt' : 'chip-warn'}`}
                        style={{ fontSize: 9, padding: '1px 5px', gap: 3 }}
                      >
                        {isFirearm ? <Crosshair size={9} /> : <Swords size={9} />}
                        {scene.category}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: 'var(--ink)',
                        lineHeight: 1.2,
                      }}
                    >
                      {scene.name}
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: 'var(--ink-muted)',
                        lineHeight: 1.25,
                      }}
                    >
                      {scene.hint}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Live VCM Test Button */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                MODE {cfg.vcmMode} · {cfg.vcmStrength}% · {cfg.vcmFrequencyHz} Hz · {cfg.vcmStartPoint}%→{cfg.vcmEndPoint}%
              </span>
              <button
                type="button"
                className="btn btn-sm btn-armed"
                disabled={testingSide !== null}
                onClick={() => handleSendSingleVcm(side)}
              >
                <Play size={12} />
                {testingSide === side ? 'Sending 0x53…' : 'Send Live VCM Test (0x53)'}
              </button>
            </div>

            {/* VCM Parameter Sliders */}
            <div
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--rule-subtle)',
                borderRadius: 'var(--radius-xs)',
                padding: '10px 11px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  <Sliders size={12} />
                  VCM Motor Parameters
                </span>
                {proMode && <span className="chip chip-cobalt">PRO PARAMS</span>}
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Force Strength</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {cfg.vcmStrength}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={cfg.vcmStrength}
                    onChange={(e) => updateTrigger(side, { vcmStrength: Number(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Frequency</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {cfg.vcmFrequencyHz} Hz
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={60}
                    step={1}
                    value={cfg.vcmFrequencyHz}
                    onChange={(e) => updateTrigger(side, { vcmFrequencyHz: Number(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Break Start Point</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {cfg.vcmStartPoint}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={cfg.vcmStartPoint}
                    onChange={(e) => updateTrigger(side, { vcmStartPoint: Number(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">End Point</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {cfg.vcmEndPoint}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={cfg.vcmEndPoint}
                    onChange={(e) => updateTrigger(side, { vcmEndPoint: Number(e.target.value) })}
                  />
                </div>
              </div>

              {proMode && (
                <div className="field" style={{ borderTop: '1px solid var(--rule-subtle)', paddingTop: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">VCM Firmware Mode (0..7)</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {VCM_MODE_LABELS[cfg.vcmMode] ?? `Mode ${cfg.vcmMode}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={7}
                    step={1}
                    value={cfg.vcmMode}
                    onChange={(e) => updateTrigger(side, { vcmMode: Number(e.target.value) })}
                  />
                  <div className="mono num" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                    0x53 payload: area=1 target={isLeft ? 0 : 1} mode={cfg.vcmMode} params=[
                    {buildVcmParams(cfg).join(', ')}]
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Conflict Guard Banner */}
      {hasConflict && (
        <div
          className="banner warn"
          role="alert"
          style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 260 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Mutual Exclusion Conflict:</strong> VCM force-feedback trigger scenes (
              <span className="mono">0x53 / ramId=6</span>) cannot run simultaneously with trigger-bound
              grip vibration (<span className="mono">triggerBindMode = {mapping.vibration.triggerBindMode}</span>
              ). Clear trigger vibration binding so the Apex 6 VCM actuator retains exclusive trigger control.
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-armed" onClick={handleClearConflict}>
            Clear Trigger Vibration Conflict
          </button>
        </div>
      )}

      {/* Side-by-side LT & RT Panels */}
      <div className="grid-split-even">
        {renderTriggerPanel('left')}
        {renderTriggerPanel('right')}
      </div>

      {/* Action Bar */}
      <section className="panel">
        <div
          className="panel-body tight"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div className="mono num" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
            LT: {mapping.leftTrigger.preset.toUpperCase()} /{' '}
            {mapping.leftTrigger.vcmEnabled ? `VCM #${mapping.leftTrigger.vcmSceneId}` : 'VCM OFF'} · RT:{' '}
            {mapping.rightTrigger.preset.toUpperCase()} /{' '}
            {mapping.rightTrigger.vcmEnabled ? `VCM #${mapping.rightTrigger.vcmSceneId}` : 'VCM OFF'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-armed"
              disabled={testingSide !== null}
              onClick={handleApplyBothVcmLive}
            >
              <Zap size={14} />
              {testingSide === 'both' ? 'Applying Live…' : 'Apply Left + Right VCM Live (0x53)'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={testingSide !== null}
              onClick={handleDisableVcmMotors}
            >
              <PowerOff size={14} />
              {testingSide === 'off' ? 'Disabling…' : 'Disable VCM Motors'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={committing}
              onClick={handleWriteTriggerCurves}
            >
              <Save size={14} />
              {committing ? 'Writing 0xA4…' : 'Write Trigger Curves (0xA4)'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
