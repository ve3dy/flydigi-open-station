import React, { useMemo, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import { ControllerDiagram } from '../components/ControllerDiagram';
import { ACTIVATOR_OPTIONS, APEX6_BUTTONS, LAYER_META, TARGET_OPTIONS } from '../data/hardware';
import type { ActivatorType, ButtonBinding, MappingConfig, TargetType } from '../types/api';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface ButtonsViewProps {
  mapping: MappingConfig;
  activeLayer: number;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: ToastFn;
  proMode: boolean;
}

function defaultBindingFor(buttonId: string): ButtonBinding {
  return {
    buttonId,
    activator: 'press',
    targetType: 'default',
    targetValue: 'DEFAULT',
  };
}

export const ButtonsView: React.FC<ButtonsViewProps> = ({
  mapping,
  activeLayer,
  onChangeMapping,
  onCommitMapping,
  onToast,
  proMode,
}) => {
  const [selectedButton, setSelectedButton] = useState<string>('M1');
  const [committing, setCommitting] = useState(false);

  const layer = mapping.layers[activeLayer] ?? mapping.layers[0];
  const layerMeta = LAYER_META[activeLayer] ?? LAYER_META[0];
  const bindings = layer ? layer.bindings : [];

  const selectedSpec = useMemo(
    () => APEX6_BUTTONS.find((b) => b.id === selectedButton) ?? APEX6_BUTTONS[0],
    [selectedButton],
  );

  const activeBinding: ButtonBinding = useMemo(() => {
    const found = bindings.find((b) => b.buttonId === selectedButton);
    return found ?? defaultBindingFor(selectedButton);
  }, [bindings, selectedButton]);

  const remappedBindings = useMemo(
    () => bindings.filter((b) => b.targetType !== 'default' || b.activator !== 'press'),
    [bindings],
  );

  const selectedTargetSpec = useMemo(
    () => TARGET_OPTIONS.find((t) => t.value === activeBinding.targetType) ?? TARGET_OPTIONS[0],
    [activeBinding.targetType],
  );

  const patchBinding = (buttonId: string, updater: (prev: ButtonBinding) => ButtonBinding) => {
    const nextLayers = mapping.layers.map((l, idx) => {
      if (idx !== activeLayer) return l;
      const exists = l.bindings.some((b) => b.buttonId === buttonId);
      const nextBindings = exists
        ? l.bindings.map((b) => (b.buttonId === buttonId ? updater(b) : b))
        : [...l.bindings, updater(defaultBindingFor(buttonId))];
      return { ...l, bindings: nextBindings };
    });
    onChangeMapping({ ...mapping, layers: nextLayers });
  };

  const handleActivatorChange = (activator: ActivatorType) => {
    patchBinding(selectedButton, (prev) => ({
      ...prev,
      activator,
      turboRateHz: activator === 'turbo' ? prev.turboRateHz ?? 12 : undefined,
      holdTimeMs: activator === 'hold' ? prev.holdTimeMs ?? 350 : undefined,
      comboPartner:
        activator === 'combo'
          ? prev.comboPartner ?? (APEX6_BUTTONS.find((b) => b.id !== selectedButton)?.id ?? 'LB')
          : undefined,
    }));
  };

  const handleTargetTypeChange = (targetType: TargetType) => {
    const spec = TARGET_OPTIONS.find((t) => t.value === targetType);
    const firstSample = spec?.sampleValues[0] ?? 'DEFAULT';
    patchBinding(selectedButton, (prev) => ({
      ...prev,
      targetType,
      targetValue: targetType === 'default' ? 'DEFAULT' : targetType === 'disabled' ? 'NONE' : firstSample,
    }));
  };

  const handleResetButton = (buttonId: string) => {
    patchBinding(buttonId, () => defaultBindingFor(buttonId));
  };

  const handleResetLayer = () => {
    const nextLayers = mapping.layers.map((l, idx) => {
      if (idx !== activeLayer) return l;
      return {
        ...l,
        bindings: APEX6_BUTTONS.map((b) => defaultBindingFor(b.id)),
      };
    });
    onChangeMapping({ ...mapping, layers: nextLayers });
    onToast(`Reset all bindings on ${layerMeta.label} to defaults.`, 'info');
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Failed to apply mapping (0xA4): ${msg}`, 'err');
    } finally {
      setCommitting(false);
    }
  };

  const quickTargetChips: { label: string; value: string }[] = useMemo(() => {
    if (activeBinding.targetType === 'macro') {
      const layerMacros = layer?.macros ?? [];
      if (layerMacros.length > 0) {
        return layerMacros.map((m) => ({
          label: `M${m.id}: ${m.name}`,
          value: `MACRO_${m.id}`,
        }));
      }
    }
    return selectedTargetSpec.sampleValues.map((v) => ({ label: v, value: v }));
  }, [activeBinding.targetType, layer?.macros, selectedTargetSpec.sampleValues]);

  return (
    <div className="grid-split">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <h2 className="panel-title">Interactive 23-Input Schematic</h2>
              <span className="panel-code">{layerMeta.label}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="chip">Default</span>
              <span className="chip chip-cobalt">Remapped</span>
              <span className="chip chip-vermilion">Selected: {selectedButton}</span>
            </div>
          </div>
          <div className="panel-body tight">
            <ControllerDiagram
              selectedButton={selectedButton}
              activeLayer={activeLayer}
              bindings={bindings}
              onSelect={setSelectedButton}
            />
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <h2 className="panel-title">Active Remaps on {layerMeta.short}</h2>
              <span className="panel-code">{remappedBindings.length} MODIFIED</span>
            </div>
            {remappedBindings.length > 0 && (
              <button type="button" className="btn btn-sm" onClick={handleResetLayer}>
                <RotateCcw size={12} />
                Reset Layer
              </button>
            )}
          </div>
          <div className="panel-body tight" style={{ overflowX: 'auto' }}>
            {remappedBindings.length === 0 ? (
              <div className="field-hint" style={{ padding: '6px 2px' }}>
                All 23 buttons on {layerMeta.label} are set to Native Hardware Default. Click any button above to remap.
              </div>
            ) : (
              <table className="spec-table">
                <thead>
                  <tr>
                    <th>Button</th>
                    <th>Activator</th>
                    <th>Target Type</th>
                    <th>Value / Params</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {remappedBindings.map((b) => {
                    const extras: string[] = [];
                    if (b.activator === 'turbo' && b.turboRateHz) extras.push(`${b.turboRateHz} Hz`);
                    if (b.activator === 'hold' && b.holdTimeMs) extras.push(`${b.holdTimeMs} ms`);
                    if (b.activator === 'combo' && b.comboPartner) extras.push(`+${b.comboPartner}`);
                    return (
                      <tr
                        key={b.buttonId}
                        onClick={() => setSelectedButton(b.buttonId)}
                        style={{
                          cursor: 'pointer',
                          background: selectedButton === b.buttonId ? 'var(--cobalt-soft)' : undefined,
                        }}
                      >
                        <td className="mono" style={{ fontWeight: 700 }}>
                          {b.buttonId}
                        </td>
                        <td className="mono">{b.activator}</td>
                        <td>{TARGET_OPTIONS.find((t) => t.value === b.targetType)?.label ?? b.targetType}</td>
                        <td className="mono">
                          {b.targetValue}
                          {extras.length > 0 ? ` (${extras.join(', ')})` : ''}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleResetButton(b.buttonId);
                            }}
                          >
                            Reset
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      <section className="panel" style={{ alignSelf: 'start' }}>
        <div className="panel-head">
          <div className="panel-head-left">
            <h2 className="panel-title">
              Inspector:{' '}
              {selectedSpec.label === selectedSpec.id
                ? selectedSpec.id
                : `${selectedSpec.label} (${selectedSpec.id})`}
            </h2>
            <span className="panel-code">
              {selectedSpec.side.toUpperCase()} · {selectedSpec.group.toUpperCase()}
            </span>
          </div>
          <span
            className="chip"
            style={{
              background: layerMeta.bg,
              color: layerMeta.color,
              borderColor: layerMeta.color,
            }}
          >
            {layerMeta.short}
          </span>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label className="field-label" htmlFor="btn-activator">
              Activator Mode (7)
            </label>
            <select
              id="btn-activator"
              value={activeBinding.activator}
              onChange={(e) => {
                const next = ACTIVATOR_OPTIONS.find((o) => o.value === e.target.value);
                if (next) handleActivatorChange(next.value);
              }}
            >
              {ACTIVATOR_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.desc}
                </option>
              ))}
            </select>
          </div>

          {activeBinding.activator === 'turbo' && (
            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="field-label" htmlFor="btn-turbo-hz">
                  Turbo Rate
                </label>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {activeBinding.turboRateHz ?? 12} Hz
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  id="btn-turbo-hz"
                  type="range"
                  min={1}
                  max={30}
                  value={activeBinding.turboRateHz ?? 12}
                  style={{ flex: 1 }}
                  onChange={(e) =>
                    patchBinding(selectedButton, (prev) => ({
                      ...prev,
                      turboRateHz: Math.max(1, Math.min(30, Number(e.target.value))),
                    }))
                  }
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={activeBinding.turboRateHz ?? 12}
                  style={{ width: 64 }}
                  onChange={(e) =>
                    patchBinding(selectedButton, (prev) => ({
                      ...prev,
                      turboRateHz: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeBinding.activator === 'hold' && (
            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="field-label" htmlFor="btn-hold-ms">
                  Hold Threshold
                </label>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {activeBinding.holdTimeMs ?? 350} ms
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  id="btn-hold-ms"
                  type="range"
                  min={50}
                  max={2000}
                  step={25}
                  value={activeBinding.holdTimeMs ?? 350}
                  style={{ flex: 1 }}
                  onChange={(e) =>
                    patchBinding(selectedButton, (prev) => ({
                      ...prev,
                      holdTimeMs: Math.max(50, Math.min(2000, Number(e.target.value))),
                    }))
                  }
                />
                <input
                  type="number"
                  min={50}
                  max={2000}
                  step={25}
                  value={activeBinding.holdTimeMs ?? 350}
                  style={{ width: 74 }}
                  onChange={(e) =>
                    patchBinding(selectedButton, (prev) => ({
                      ...prev,
                      holdTimeMs: Math.max(50, Math.min(2000, Number(e.target.value) || 50)),
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeBinding.activator === 'combo' && (
            <div className="field">
              <label className="field-label" htmlFor="btn-combo-partner">
                Combo Partner Button
              </label>
              <select
                id="btn-combo-partner"
                value={activeBinding.comboPartner ?? 'LB'}
                onChange={(e) =>
                  patchBinding(selectedButton, (prev) => ({
                    ...prev,
                    comboPartner: e.target.value,
                  }))
                }
              >
                {APEX6_BUTTONS.filter((b) => b.id !== selectedButton).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id} ({b.label} · {b.side})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="btn-target-type">
              Target Type (15)
            </label>
            <select
              id="btn-target-type"
              value={activeBinding.targetType}
              onChange={(e) => {
                const next = TARGET_OPTIONS.find((o) => o.value === e.target.value);
                if (next) handleTargetTypeChange(next.value);
              }}
            >
              {TARGET_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="btn-target-val">
              Target Code / Value
            </label>
            <input
              id="btn-target-val"
              type="text"
              className="mono"
              value={activeBinding.targetValue}
              disabled={activeBinding.targetType === 'default' || activeBinding.targetType === 'disabled'}
              onChange={(e) =>
                patchBinding(selectedButton, (prev) => ({
                  ...prev,
                  targetValue: e.target.value,
                }))
              }
            />
            {quickTargetChips.length > 0 &&
              activeBinding.targetType !== 'default' &&
              activeBinding.targetType !== 'disabled' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                  {quickTargetChips.map((chip) => {
                    const isPicked = activeBinding.targetValue === chip.value;
                    return (
                      <button
                        key={chip.value}
                        type="button"
                        className={`btn btn-sm mono ${isPicked ? 'btn-primary' : ''}`}
                        style={{ padding: '2px 7px', fontSize: 10.5 }}
                        onClick={() =>
                          patchBinding(selectedButton, (prev) => ({
                            ...prev,
                            targetValue: chip.value,
                          }))
                        }
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              )}
          </div>

          {proMode && (
            <div
              className="mono"
              style={{
                fontSize: 10.5,
                padding: '7px 9px',
                background: 'var(--surface-subtle)',
                border: '1px solid var(--rule-subtle)',
                borderRadius: 'var(--radius-xs)',
                color: 'var(--ink-muted)',
              }}
            >
              XMUL[L{activeLayer}]: {activeBinding.buttonId} :: {activeBinding.activator} →{' '}
              {activeBinding.targetType}({activeBinding.targetValue})
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              paddingTop: 10,
              borderTop: '1px solid var(--rule-subtle)',
            }}
          >
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleResetButton(selectedButton)}
            >
              <RotateCcw size={12} />
              Reset Button to Default
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={committing}
              onClick={() => void handleCommit()}
            >
              <Upload size={13} />
              {committing ? 'Writing 0xA4…' : 'Apply Mapping to Hardware (0xA4)'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
