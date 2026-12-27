import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  Lightning,
  Plus,
  Square,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { api, isWebHidOverview } from '../api/client';
import { LAYER_META } from '../data/hardware';
import type { MacroAction, MacroDefinition, MappingConfig, StationOverview } from '../types/api';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface MacrosViewProps {
  overview?: StationOverview | null;
  mapping: MappingConfig;
  activeLayer: number;
  onChangeLayer: (layer: number) => void;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: ToastFn;
  onOpenCompanionSetup?: (reason?: string) => void;
}

const MAX_MACROS = 10;
const MAX_ACTIONS = 32;

const TRIGGER_MODES: { value: MacroDefinition['triggerMode']; label: string }[] = [
  { value: 'once', label: 'Run once' },
  { value: 'hold_loop', label: 'Hold loop' },
  { value: 'toggle_loop', label: 'Toggle loop' },
  { value: 'release_stop', label: 'Release stop' },
];

const ACTION_KINDS: {
  value: MacroAction['kind'];
  label: string;
  defaultCode: string;
  defaultMs: number;
}[] = [
  { value: 'button_down', label: 'Button down', defaultCode: 'A', defaultMs: 40 },
  { value: 'button_up', label: 'Button up', defaultCode: 'A', defaultMs: 20 },
  { value: 'key_down', label: 'Key down', defaultCode: 'KEY_SPACE', defaultMs: 40 },
  { value: 'key_up', label: 'Key up', defaultCode: 'KEY_SPACE', defaultMs: 20 },
  { value: 'delay', label: 'Delay', defaultCode: 'WAIT', defaultMs: 100 },
  { value: 'mouse_click', label: 'Mouse click', defaultCode: 'MOUSE_LEFT', defaultMs: 35 },
  { value: 'stick_pos', label: 'Stick position', defaultCode: 'LS', defaultMs: 50 },
];

function isActionKind(v: string): v is MacroAction['kind'] {
  return ACTION_KINDS.some((k) => k.value === v);
}

function parseRecordedActions(raw: unknown[]): MacroAction[] {
  const out: MacroAction[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const kindVal =
      'kind' in item && typeof item.kind === 'string' && isActionKind(item.kind)
        ? item.kind
        : 'button_down';
    const codeVal = 'code' in item && typeof item.code === 'string' ? item.code : 'A';
    const durVal =
      'durationMs' in item &&
      typeof item.durationMs === 'number' &&
      Number.isFinite(item.durationMs)
        ? Math.max(0, Math.min(10000, Math.round(item.durationMs)))
        : 40;
    out.push({ kind: kindVal, code: codeVal, durationMs: durVal });
  }
  return out;
}

export const MacrosView: React.FC<MacrosViewProps> = ({
  overview = null,
  mapping,
  activeLayer,
  onChangeLayer,
  onChangeMapping,
  onCommitMapping,
  onToast,
  onOpenCompanionSetup,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const layer = mapping.layers[activeLayer] ?? mapping.layers[0];
  const layerMeta = LAYER_META[activeLayer] ?? LAYER_META[0];
  const macros = layer ? layer.macros : [];

  const [selectedId, setSelectedId] = useState<number | null>(() =>
    macros[0] ? macros[0].id : null,
  );
  const [recording, setRecording] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const [committing, setCommitting] = useState(false);

  const selectedMacro = useMemo(() => {
    if (selectedId !== null) {
      const exact = macros.find((m) => m.id === selectedId);
      if (exact) return exact;
    }
    return macros[0] ?? null;
  }, [macros, selectedId]);

  const updateLayerMacros = (updater: (prev: MacroDefinition[]) => MacroDefinition[]) => {
    const nextLayers = mapping.layers.map((l, idx) =>
      idx === activeLayer ? { ...l, macros: updater(l.macros) } : l,
    );
    onChangeMapping({ ...mapping, layers: nextLayers });
  };

  const nextFreeSlotId = (): number | null => {
    const used = new Set(macros.map((m) => m.id));
    for (let id = 0; id < MAX_MACROS; id++) {
      if (!used.has(id)) return id;
    }
    return null;
  };

  const handleAddMacro = () => {
    const freeId = nextFreeSlotId();
    if (freeId === null) {
      onToast(`Maximum ${MAX_MACROS} macro slots per layer reached.`, 'warn');
      return;
    }
    const created: MacroDefinition = {
      id: freeId,
      name: `Macro ${freeId + 1}`,
      triggerMode: 'once',
      actions: [
        { kind: 'button_down', code: 'A', durationMs: 40 },
        { kind: 'delay', code: 'WAIT', durationMs: 60 },
        { kind: 'button_up', code: 'A', durationMs: 20 },
      ],
    };
    updateLayerMacros((prev) => [...prev, created].sort((a, b) => a.id - b.id));
    setSelectedId(freeId);
  };

  const handleDuplicateMacro = () => {
    if (!selectedMacro) return;
    const freeId = nextFreeSlotId();
    if (freeId === null) {
      onToast(`No free macro slots remaining on ${layerMeta.short}.`, 'warn');
      return;
    }
    const copy: MacroDefinition = {
      id: freeId,
      name: `${selectedMacro.name} Copy`,
      triggerMode: selectedMacro.triggerMode,
      actions: selectedMacro.actions.map((a) => ({ ...a })),
    };
    updateLayerMacros((prev) => [...prev, copy].sort((a, b) => a.id - b.id));
    setSelectedId(freeId);
    onToast(`Duplicated "${selectedMacro.name}" to Slot ${freeId + 1}.`, 'info');
  };

  const handleDeleteMacro = (id: number) => {
    const remaining = macros.filter((m) => m.id !== id);
    updateLayerMacros(() => remaining);
    if (selectedMacro?.id === id) {
      setSelectedId(remaining[0]?.id ?? null);
    }
  };

  const patchSelectedMacro = (updater: (m: MacroDefinition) => MacroDefinition) => {
    if (!selectedMacro) return;
    updateLayerMacros((prev) => prev.map((m) => (m.id === selectedMacro.id ? updater(m) : m)));
  };

  const handleAddAction = (kind: MacroAction['kind']) => {
    if (!selectedMacro) return;
    if (selectedMacro.actions.length >= MAX_ACTIONS) {
      onToast(`Macro limit is ${MAX_ACTIONS} steps.`, 'warn');
      return;
    }
    const spec = ACTION_KINDS.find((k) => k.value === kind) ?? ACTION_KINDS[0];
    patchSelectedMacro((m) => ({
      ...m,
      actions: [...m.actions, { kind, code: spec.defaultCode, durationMs: spec.defaultMs }],
    }));
  };

  const handleUpdateAction = (index: number, patch: Partial<MacroAction>) => {
    patchSelectedMacro((m) => ({
      ...m,
      actions: m.actions.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    }));
  };

  const handleMoveAction = (index: number, dir: -1 | 1) => {
    patchSelectedMacro((m) => {
      const target = index + dir;
      if (target < 0 || target >= m.actions.length) return m;
      const copy = [...m.actions];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return { ...m, actions: copy };
    });
  };

  const handleDeleteAction = (index: number) => {
    patchSelectedMacro((m) => ({
      ...m,
      actions: m.actions.filter((_, i) => i !== index),
    }));
  };

  const handleToggleLiveRecord = async () => {
    if (isWebHid) {
      onOpenCompanionSetup?.(
        'Record timed macro sequences directly from your controller',
      );
      return;
    }
    if (!selectedMacro) {
      onToast('Create or select a macro before starting live recording.', 'warn');
      return;
    }
    setRecordBusy(true);
    try {
      if (!recording) {
        const res = await api.startMacroRecord();
        setRecording(res.recording);
        onToast('Live recording started. Press controller buttons, then stop recording.', 'info');
      } else {
        const res = await api.stopMacroRecord();
        setRecording(res.recording);
        const captured = parseRecordedActions(res.actions);
        if (captured.length === 0) {
          onToast('Recording stopped. No new steps captured.', 'info');
        } else {
          const room = Math.max(0, MAX_ACTIONS - selectedMacro.actions.length);
          const toAppend = captured.slice(0, room);
          patchSelectedMacro((m) => ({
            ...m,
            actions: [...m.actions, ...toAppend],
          }));
          onToast(
            `Captured ${toAppend.length} step${toAppend.length === 1 ? '' : 's'}${captured.length > room ? ` (capped at ${MAX_ACTIONS} max)` : ''}.`,
            'ok',
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Macro recording failed: ${msg}`, 'err');
      setRecording(false);
    } finally {
      setRecordBusy(false);
    }
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Failed to apply macros: ${msg}`, 'err');
    } finally {
      setCommitting(false);
    }
  };

  const totalDurationMs = useMemo(
    () => (selectedMacro ? selectedMacro.actions.reduce((sum, a) => sum + a.durationMs, 0) : 0),
    [selectedMacro],
  );

  return (
    <div className="calm-stack">
      {/* Shift Layer Switcher Bar */}
      <div className="studio-section-head">
        <div>
          <h2 className="studio-section-title">Macro sequences</h2>
          <p className="studio-section-sub">
            {macros.length} of {MAX_MACROS} macros on {layerMeta.label} · Bind them to any button in Buttons Studio
          </p>
        </div>

        <div className="seg" role="group" aria-label="Macro shift layer">
          {LAYER_META.map((meta) => {
            const active = activeLayer === meta.index;
            return (
              <button
                key={meta.index}
                type="button"
                aria-pressed={active}
                className={`seg-btn ${active ? 'active' : ''}`}
                onClick={() => onChangeLayer(meta.index)}
              >
                {meta.short}
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty State: Single focused surface with one clear primary CTA */}
      {macros.length === 0 ? (
        <div className="studio-surface empty-state-card">
          <div className="empty-state-badge" aria-hidden="true">
            <Lightning size={22} />
          </div>
          <h3 className="empty-state-title">No macros on {layerMeta.label}</h3>
          <p className="empty-state-desc">
            Build timed button, keyboard, or delay sequences (up to {MAX_ACTIONS} steps each), or record live from your controller.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-icon-start"
            onClick={handleAddMacro}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Create first macro</span>
          </button>
        </div>
      ) : (
        <div className="macros-workspace">
          {/* Left: Macro list */}
          <div className="studio-surface" style={{ gap: 12 }}>
            <div className="studio-section-head">
              <span className="setting-label">
                {layerMeta.short} ({macros.length}/{MAX_MACROS})
              </span>
              <button
                type="button"
                className="btn btn-sm btn-icon-start"
                disabled={macros.length >= MAX_MACROS}
                onClick={handleAddMacro}
              >
                <Plus size={14} aria-hidden="true" />
                <span>New</span>
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {macros.map((m) => {
                const isSelected = selectedMacro?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`scene-card ${isSelected ? 'active' : ''}`}
                    onClick={() => setSelectedId(m.id)}
                    style={{ width: '100%', gap: 8 }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        minWidth: 0,
                      }}
                    >
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 13.5,
                          color: 'var(--ink)',
                          minWidth: 0,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {m.name}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: isSelected ? 'var(--accent-text)' : 'var(--ink-faint)',
                          fontWeight: 600,
                          flexShrink: 0,
                        }}
                      >
                        #{m.id + 1}
                      </span>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                      }}
                    >
                      <span className="meta-tag">
                        {TRIGGER_MODES.find((t) => t.value === m.triggerMode)?.label ?? m.triggerMode}
                      </span>
                      <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {m.actions.length} steps
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedMacro && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  paddingTop: 12,
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  className="btn btn-sm btn-icon-start"
                  style={{ flex: 1 }}
                  disabled={macros.length >= MAX_MACROS}
                  onClick={handleDuplicateMacro}
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-icon-pill"
                  onClick={() => handleDeleteMacro(selectedMacro.id)}
                  aria-label={`Delete ${selectedMacro.name}`}
                  title="Delete macro"
                >
                  <Trash size={15} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Right: Timeline Editor (ONE primary CTA: Apply macros) */}
          {selectedMacro && (
            <div
              className="studio-surface"
              style={{
                gap: 20,
                borderColor: recording ? 'var(--accent-border)' : undefined,
              }}
            >
              <div className="studio-section-head">
                <div>
                  <h3 className="studio-section-title">{selectedMacro.name}</h3>
                  <p className="studio-section-sub tabular">
                    {selectedMacro.actions.length} of {MAX_ACTIONS} steps · {totalDurationMs} ms total
                  </p>
                </div>
                <div className="inline-control-group">
                  <button
                    type="button"
                    className={`btn btn-sm btn-icon-start ${recording ? 'btn-accent' : ''}`}
                    disabled={recordBusy}
                    onClick={() => void handleToggleLiveRecord()}
                  >
                    {recording ? (
                      <Square size={14} weight="fill" aria-hidden="true" />
                    ) : (
                      <Circle size={14} aria-hidden="true" />
                    )}
                    <span>{recording ? 'Stop recording' : 'Live record'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm btn-icon-start"
                    disabled={committing}
                    onClick={() => void handleCommit()}
                  >
                    <UploadSimple size={14} aria-hidden="true" />
                    <span>{committing ? 'Applying…' : 'Apply macros'}</span>
                  </button>
                </div>
              </div>

              {recording && (
                <div className="banner warn" role="status">
                  <Circle size={14} weight="fill" aria-hidden="true" style={{ flexShrink: 0, color: 'var(--warn)' }} />
                  <span>
                    <strong>Recording active.</strong> Press controller buttons to capture steps, then select <strong>Stop recording</strong>.
                  </span>
                </div>
              )}

              <div className="grid-2" style={{ gap: 16 }}>
                <div className="form-field">
                  <label className="field-label" htmlFor="macro-name">
                    Macro name
                  </label>
                  <input
                    id="macro-name"
                    type="text"
                    maxLength={32}
                    value={selectedMacro.name}
                    onChange={(e) => patchSelectedMacro((m) => ({ ...m, name: e.target.value }))}
                  />
                </div>
                <div className="form-field">
                  <span className="field-label">Playback mode</span>
                  <div
                    className="option-grid option-grid-2"
                    role="group"
                    aria-label="Playback mode"
                  >
                    {TRIGGER_MODES.map((tm) => (
                      <button
                        key={tm.value}
                        type="button"
                        aria-pressed={selectedMacro.triggerMode === tm.value}
                        className={`option-grid-btn ${selectedMacro.triggerMode === tm.value ? 'active' : ''}`}
                        onClick={() => patchSelectedMacro((m) => ({ ...m, triggerMode: tm.value }))}
                      >
                        {tm.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Add Step Bar */}
              <div className="macro-step-bar">
                <div className="inline-control-group">
                  <span className="inline-field-label">Add step</span>
                  {ACTION_KINDS.filter((k) => k.value !== 'stick_pos').map((k) => (
                    <button
                      key={k.value}
                      type="button"
                      className="btn btn-sm"
                      disabled={selectedMacro.actions.length >= MAX_ACTIONS}
                      onClick={() => handleAddAction(k.value)}
                    >
                      + {k.label}
                    </button>
                  ))}
                </div>
                <span className="mono num" style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent-text)' }}>
                  {(totalDurationMs / 1000).toFixed(2)} s
                </span>
              </div>

              {/* Step Sequence Table */}
              <div style={{ overflowX: 'auto' }}>
                {selectedMacro.actions.length === 0 ? (
                  <div className="setting-desc" style={{ padding: '8px 2px' }}>
                    No steps yet. Add one above or use <strong>Live record</strong>.
                  </div>
                ) : (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th style={{ width: 44 }}>#</th>
                        <th>Action</th>
                        <th>Input / Key</th>
                        <th style={{ width: 120 }}>Duration (ms)</th>
                        <th style={{ width: 132, textAlign: 'end' }}>Order</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedMacro.actions.map((act, idx) => (
                        <tr key={idx}>
                          <td className="mono" style={{ color: 'var(--ink-faint)' }}>
                            {String(idx + 1).padStart(2, '0')}
                          </td>
                          <td>
                            <select
                              aria-label={`Step ${idx + 1} action type`}
                              value={act.kind}
                              onChange={(e) => {
                                if (isActionKind(e.target.value)) {
                                  handleUpdateAction(idx, { kind: e.target.value });
                                }
                              }}
                            >
                              {ACTION_KINDS.map((k) => (
                                <option key={k.value} value={k.value}>
                                  {k.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              type="text"
                              aria-label={`Step ${idx + 1} input code`}
                              className="mono"
                              style={{ width: '100%', minWidth: 110 }}
                              value={act.code}
                              disabled={act.kind === 'delay'}
                              onChange={(e) => handleUpdateAction(idx, { code: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              aria-label={`Step ${idx + 1} duration in milliseconds`}
                              min={0}
                              max={10000}
                              step={5}
                              style={{ width: 96 }}
                              value={act.durationMs}
                              onChange={(e) =>
                                handleUpdateAction(idx, {
                                  durationMs: Math.max(
                                    0,
                                    Math.min(10000, Number(e.target.value) || 0),
                                  ),
                                })
                              }
                            />
                          </td>
                          <td>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-icon-pill"
                                disabled={idx === 0}
                                onClick={() => handleMoveAction(idx, -1)}
                                aria-label={`Move step ${idx + 1} up`}
                                title="Move up"
                              >
                                <ArrowUp size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-icon-pill"
                                disabled={idx === selectedMacro.actions.length - 1}
                                onClick={() => handleMoveAction(idx, 1)}
                                aria-label={`Move step ${idx + 1} down`}
                                title="Move down"
                              >
                                <ArrowDown size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-icon-pill"
                                onClick={() => handleDeleteAction(idx)}
                                aria-label={`Delete step ${idx + 1}`}
                                title="Delete step"
                              >
                                <Trash size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
