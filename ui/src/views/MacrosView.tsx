import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  Plus,
  Square,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { LAYER_META } from '../data/hardware';
import type { MacroAction, MacroDefinition, MappingConfig } from '../types/api';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface MacrosViewProps {
  mapping: MappingConfig;
  activeLayer: number;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: ToastFn;
}

const MAX_MACROS = 10;
const MAX_ACTIONS = 32;

const TRIGGER_MODES: { value: MacroDefinition['triggerMode']; label: string }[] = [
  { value: 'once', label: 'Run Once' },
  { value: 'hold_loop', label: 'Hold Loop' },
  { value: 'toggle_loop', label: 'Toggle Loop' },
  { value: 'release_stop', label: 'Release Stop' },
];

const ACTION_KINDS: {
  value: MacroAction['kind'];
  label: string;
  defaultCode: string;
  defaultMs: number;
}[] = [
  { value: 'button_down', label: 'Button Down', defaultCode: 'A', defaultMs: 40 },
  { value: 'button_up', label: 'Button Up', defaultCode: 'A', defaultMs: 20 },
  { value: 'key_down', label: 'Key Down', defaultCode: 'KEY_SPACE', defaultMs: 40 },
  { value: 'key_up', label: 'Key Up', defaultCode: 'KEY_SPACE', defaultMs: 20 },
  { value: 'delay', label: 'Delay', defaultCode: 'WAIT', defaultMs: 100 },
  { value: 'mouse_click', label: 'Mouse Click', defaultCode: 'MOUSE_LEFT', defaultMs: 35 },
  { value: 'stick_pos', label: 'Stick Position', defaultCode: 'LS', defaultMs: 50 },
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
  mapping,
  activeLayer,
  onChangeMapping,
  onCommitMapping,
  onToast,
}) => {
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
    if (!selectedMacro) {
      onToast('Create or select a macro before starting live recording.', 'warn');
      return;
    }
    setRecordBusy(true);
    try {
      if (!recording) {
        const res = await api.startMacroRecord();
        setRecording(res.recording);
        onToast('Live recording started. Press controller buttons, then click Stop Recording.', 'info');
      } else {
        const res = await api.stopMacroRecord();
        setRecording(res.recording);
        const captured = parseRecordedActions(res.actions);
        if (captured.length === 0) {
          onToast('Recording stopped — no new steps captured.', 'info');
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
    <div
      className="studio-split"
      style={{ gridTemplateColumns: 'minmax(260px, 0.8fr) minmax(0, 1.7fr)', gap: 24 }}
    >
      {/* Left: Macros on Active Layer */}
      <div className="studio-surface" style={{ gap: 14 }}>
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Macros on {layerMeta.short}</h2>
            <p className="studio-section-sub">
              {macros.length} of {MAX_MACROS} slots used
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={macros.length >= MAX_MACROS}
            onClick={handleAddMacro}
          >
            <Plus size={14} />
            New Macro
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {macros.length === 0 ? (
            <div className="setting-desc" style={{ padding: '8px 2px' }}>
              No macros on {layerMeta.label} yet. Click <strong>New Macro</strong> to create one.
            </div>
          ) : (
            macros.map((m) => {
              const isSelected = selectedMacro?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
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
                    <span className="chip">
                      {TRIGGER_MODES.find((t) => t.value === m.triggerMode)?.label ?? m.triggerMode}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {m.actions.length} steps
                    </span>
                  </div>
                </button>
              );
            })
          )}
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
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={macros.length >= MAX_MACROS}
              onClick={handleDuplicateMacro}
            >
              <Copy size={14} />
              Duplicate
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              style={{ flex: 1 }}
              onClick={() => handleDeleteMacro(selectedMacro.id)}
            >
              <Trash size={14} />
              Delete
            </button>
          </div>
        )}
      </div>

      {/* Right: Visual Timeline Editor */}
      <div
        className="studio-surface"
        style={{
          gap: 18,
          borderColor: recording ? 'var(--accent-border)' : undefined,
        }}
      >
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">
              {selectedMacro ? selectedMacro.name : 'Timeline Editor'}
            </h2>
            <p className="studio-section-sub">
              {selectedMacro
                ? `${selectedMacro.actions.length} of ${MAX_ACTIONS} steps · ${totalDurationMs} ms total`
                : 'Select or create a macro to build its action sequence'}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${recording ? 'btn-accent' : ''}`}
              disabled={!selectedMacro || recordBusy}
              onClick={() => void handleToggleLiveRecord()}
            >
              {recording ? <Square size={14} weight="fill" /> : <Circle size={14} />}
              {recording ? 'Stop Recording' : 'Live Record'}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={committing}
              onClick={() => void handleCommit()}
            >
              <UploadSimple size={14} />
              {committing ? 'Applying…' : 'Apply Macros'}
            </button>
          </div>
        </div>

        {recording && (
          <div className="banner warn">
            <Circle size={14} weight="fill" style={{ flexShrink: 0, color: 'var(--warn)' }} />
            <span>
              <strong>Recording active</strong> — press controller buttons to capture steps, then
              click <strong>Stop Recording</strong>.
            </span>
          </div>
        )}

        {!selectedMacro ? (
          <div
            style={{
              padding: '20px 4px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 12,
            }}
          >
            <div className="setting-desc">
              Select a macro on the left or create a new one to edit its timeline
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleAddMacro}>
              <Plus size={14} />
              Create First Macro
            </button>
          </div>
        ) : (
          <>
            <div className="grid-2" style={{ gap: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label className="setting-label" style={{ fontSize: 13 }} htmlFor="macro-name">
                  Macro Name
                </label>
                <input
                  id="macro-name"
                  type="text"
                  maxLength={32}
                  value={selectedMacro.name}
                  onChange={(e) => patchSelectedMacro((m) => ({ ...m, name: e.target.value }))}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="setting-label" style={{ fontSize: 13 }}>
                  Playback Mode
                </span>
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

            {/* Step Add Toolbar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                padding: '10px 14px',
                background: 'var(--bg-well)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-muted)',
                    marginInlineEnd: 4,
                  }}
                >
                  Add Step:
                </span>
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
                {totalDurationMs} ms ({(totalDurationMs / 1000).toFixed(2)}s)
              </span>
            </div>

            {/* Step List Table */}
            <div style={{ overflowX: 'auto' }}>
              {selectedMacro.actions.length === 0 ? (
                <div className="setting-desc" style={{ padding: '8px 2px' }}>
                  No steps yet. Add a step above or use <strong>Live Record</strong>.
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: 44 }}>#</th>
                      <th>Action</th>
                      <th>Input / Key</th>
                      <th style={{ width: 120 }}>Duration (ms)</th>
                      <th style={{ width: 120, textAlign: 'end' }}>Reorder</th>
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
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={idx === 0}
                              onClick={() => handleMoveAction(idx, -1)}
                              title="Move step up"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={idx === selectedMacro.actions.length - 1}
                              onClick={() => handleMoveAction(idx, 1)}
                              title="Move step down"
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteAction(idx)}
                              title="Delete step"
                            >
                              <Trash size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
