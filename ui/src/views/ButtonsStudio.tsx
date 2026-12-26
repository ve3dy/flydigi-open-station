import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowCounterClockwise,
  Check,
  FloppyDisk,
  MagnifyingGlass,
} from '@phosphor-icons/react';
import { ActionTypeGlyph, ControllerAngleGlyph } from '../components/FeatureGlyphs';
import type { EditionThemeId } from '../data/editionThemes';
import { ACTIVATOR_OPTIONS, APEX6_BUTTONS, LAYER_META, TARGET_OPTIONS } from '../data/hardware';
import { resolveControllerAssets } from '../data/hardwareAssets';
import type {
  ActivatorType,
  ButtonBinding,
  ControllerSummary,
  MappingConfig,
  TargetType,
} from '../types/api';
import { handleTablistKeyDown } from '../utils/a11y';
import { SPRING_PILL, SPRING_STAGE } from '../utils/springs';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface ButtonsStudioProps {
  controller: ControllerSummary | null;
  editionOverride?: EditionThemeId | null;
  mapping: MappingConfig;
  activeLayer: number;
  onChangeLayer: (layer: number) => void;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: ToastFn;
  devMode: boolean;
}

interface HotspotDef {
  id: string;
  view: 'front' | 'back';
  pinX: number; // % of canonical 492x340 official Flydigi render
  pinY: number;
  labelX?: number;
  labelY?: number;
  shortName: string;
}

/**
 * Calibrated directly against Flydigi's official 492x340 orthographic renders
 * (ui/public/hardware/flydigi/k6/{149..157}/{front,back}.png).
 */
const HOTSPOTS: HotspotDef[] = [
  // Front View (17 physical inputs — calibrated to 984x680 official Apex 6 orthographic render)
  { id: 'LB', view: 'front', pinX: 26.5, pinY: 12.2, labelX: 6, labelY: 11, shortName: 'LB' },
  { id: 'LT', view: 'front', pinX: 34.0, pinY: 9.5, labelX: 21, labelY: -5, shortName: 'LT' },
  { id: 'BACK', view: 'front', pinX: 39.8, pinY: 15.6, labelX: 36, labelY: -5, shortName: 'View' },
  { id: 'HOME', view: 'front', pinX: 50.0, pinY: 14.5, labelX: 50, labelY: -5, shortName: 'Home' },
  { id: 'START', view: 'front', pinX: 60.2, pinY: 15.6, labelX: 64, labelY: -5, shortName: 'Menu' },
  { id: 'RT', view: 'front', pinX: 66.0, pinY: 9.5, labelX: 79, labelY: -5, shortName: 'RT' },
  { id: 'RB', view: 'front', pinX: 73.5, pinY: 12.2, labelX: 94, labelY: 11, shortName: 'RB' },

  { id: 'LS', view: 'front', pinX: 28.8, pinY: 23.2, labelX: 3, labelY: 25, shortName: 'Left Stick' },
  { id: 'UP', view: 'front', pinX: 38.8, pinY: 34.5, shortName: 'D-Up' },
  { id: 'LEFT', view: 'front', pinX: 33.6, pinY: 41.8, labelX: 3, labelY: 42, shortName: 'D-Pad' },
  { id: 'DOWN', view: 'front', pinX: 38.8, pinY: 49.0, shortName: 'D-Down' },
  { id: 'RIGHT', view: 'front', pinX: 44.0, pinY: 41.8, shortName: 'D-Right' },

  { id: 'Y', view: 'front', pinX: 71.2, pinY: 19.6, labelX: 95, labelY: 19, shortName: 'Y' },
  { id: 'X', view: 'front', pinX: 65.5, pinY: 26.8, shortName: 'X' },
  { id: 'B', view: 'front', pinX: 76.9, pinY: 26.8, labelX: 97, labelY: 29, shortName: 'B' },
  { id: 'A', view: 'front', pinX: 71.2, pinY: 34.0, labelX: 95, labelY: 41, shortName: 'A' },
  { id: 'RS', view: 'front', pinX: 60.8, pinY: 39.2, labelX: 62, labelY: 94, shortName: 'Right Stick' },

  // Back View (factory silkscreen: M6/M5 extra bumpers, M1/M3 upper buttons, M2/M4 lower paddles)
  { id: 'M6', view: 'back', pinX: 36.2, pinY: 15.2, labelX: 20, labelY: -5, shortName: 'M6 Bumper' },
  { id: 'M5', view: 'back', pinX: 63.8, pinY: 15.2, labelX: 80, labelY: -5, shortName: 'M5 Bumper' },
  { id: 'M1', view: 'back', pinX: 34.6, pinY: 44.5, labelX: 4, labelY: 42, shortName: 'M1 Paddle' },
  { id: 'M2', view: 'back', pinX: 31.8, pinY: 57.5, labelX: 4, labelY: 60, shortName: 'M2 Paddle' },
  { id: 'M3', view: 'back', pinX: 65.4, pinY: 44.5, labelX: 96, labelY: 42, shortName: 'M3 Paddle' },
  { id: 'M4', view: 'back', pinX: 68.2, pinY: 57.5, labelX: 96, labelY: 60, shortName: 'M4 Paddle' },
];

function defaultBindingFor(buttonId: string): ButtonBinding {
  return {
    buttonId,
    activator: 'press',
    targetType: 'default',
    targetValue: 'DEFAULT',
  };
}

export const ButtonsStudio: React.FC<ButtonsStudioProps> = ({
  controller,
  editionOverride,
  mapping,
  activeLayer,
  onChangeLayer,
  onChangeMapping,
  onCommitMapping,
  onToast,
  devMode,
}) => {
  const [viewFace, setViewFace] = useState<'front' | 'back'>('front');
  const [selectedButton, setSelectedButton] = useState<string>('A');
  const [search, setSearch] = useState<string>('');
  const [committing, setCommitting] = useState(false);

  const assets = useMemo(
    () => resolveControllerAssets(controller, editionOverride),
    [controller, editionOverride],
  );
  const layer = mapping.layers[activeLayer] ?? mapping.layers[0];
  const bindings = layer ? layer.bindings : [];

  const bindingMap = useMemo(() => {
    const map = new Map<string, ButtonBinding>();
    for (const b of bindings) {
      map.set(b.buttonId, b);
    }
    return map;
  }, [bindings]);

  const selectedSpec = useMemo(
    () => APEX6_BUTTONS.find((b) => b.id === selectedButton) ?? APEX6_BUTTONS[0],
    [selectedButton],
  );

  const activeBinding = bindingMap.get(selectedButton) ?? defaultBindingFor(selectedButton);

  const selectedTargetSpec = useMemo(
    () => TARGET_OPTIONS.find((t) => t.value === activeBinding.targetType) ?? TARGET_OPTIONS[0],
    [activeBinding.targetType],
  );

  const visibleHotspots = useMemo(
    () => HOTSPOTS.filter((h) => h.view === viewFace),
    [viewFace],
  );

  const remappedCount = useMemo(
    () => bindings.filter((b) => b.targetType !== 'default' || b.activator !== 'press').length,
    [bindings],
  );

  const filteredTargets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return TARGET_OPTIONS;
    return TARGET_OPTIONS.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.value.toLowerCase().includes(q) ||
        t.sampleValues.some((v) => v.toLowerCase().includes(q)),
    );
  }, [search]);

  const updateSelectedBinding = (patch: Partial<ButtonBinding>) => {
    const merged: ButtonBinding = { ...activeBinding, ...patch, buttonId: selectedButton };
    const isDefault =
      merged.targetType === 'default' &&
      merged.activator === 'press' &&
      (!merged.turboRateHz || merged.turboRateHz <= 0) &&
      (!merged.holdTimeMs || merged.holdTimeMs <= 0);

    const nextLayers = mapping.layers.map((l, idx) => {
      if (idx !== activeLayer) return l;
      const others = l.bindings.filter((b) => b.buttonId !== selectedButton);
      return { ...l, bindings: isDefault ? others : [...others, merged] };
    });
    onChangeMapping({ ...mapping, layers: nextLayers });
  };

  const handleSelectTargetType = (nextType: TargetType) => {
    const spec = TARGET_OPTIONS.find((t) => t.value === nextType);
    const firstSample = spec?.sampleValues[0] ?? 'DEFAULT';
    updateSelectedBinding({
      targetType: nextType,
      targetValue: nextType === 'default' ? 'DEFAULT' : firstSample,
    });
  };

  const handleResetButton = () => {
    const nextLayers = mapping.layers.map((l, idx) => {
      if (idx !== activeLayer) return l;
      return { ...l, bindings: l.bindings.filter((b) => b.buttonId !== selectedButton) };
    });
    onChangeMapping({ ...mapping, layers: nextLayers });
    onToast(`${selectedSpec.label} restored to default`, 'info');
  };

  const handleSwitchFace = (face: 'front' | 'back') => {
    setViewFace(face);
    const belongsToFace = HOTSPOTS.some((h) => h.id === selectedButton && h.view === face);
    if (!belongsToFace) {
      setSelectedButton(face === 'front' ? 'A' : 'M1');
    }
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="buttons-studio-layout">
      {/* Left/Center Swiss Hardware Hotspot Stage */}
      <section className="hotspot-canvas-col" aria-label="Interactive controller button map">
        <div className="hotspot-top-bar">
          <div className="seg" role="group" aria-label="Shift layer selector">
            {LAYER_META.map((meta) => {
              const active = activeLayer === meta.index;
              return (
                <button
                  key={meta.index}
                  type="button"
                  aria-pressed={active}
                  className={`seg-btn layer-${meta.index} ${active ? 'active' : ''}`}
                  onClick={() => onChangeLayer(meta.index)}
                >
                  {active && (
                    <motion.span
                      layoutId="buttons-layer-pill"
                      className={`seg-pill-bg layer-${meta.index}`}
                      transition={SPRING_PILL}
                      aria-hidden="true"
                    />
                  )}
                  <span className="seg-btn-label">{meta.short}</span>
                </button>
              );
            })}
          </div>

          <span className="meta-tag mono">
            {remappedCount === 0
              ? 'All 23 inputs default'
              : `${remappedCount} customized · ${LAYER_META[activeLayer]?.short}`}
          </span>
        </div>

        {/* Official Hardware Render + Calibrated Hotspot Pins & Hairline Leader Lines */}
        <div className="hotspot-stage-outer">
          <div className="hotspot-stage-wrap">
            <AnimatePresence mode="wait" initial={false}>
              <motion.img
                key={`${assets.id}-${viewFace}`}
                src={viewFace === 'front' ? assets.front : assets.back}
                alt={`${assets.title}${assets.edition ? ` (${assets.edition})` : ''} ${
                  viewFace === 'front' ? 'front view' : 'rear paddles view'
                }`}
                className="hotspot-device-img"
                draggable={false}
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={SPRING_STAGE}
              />
            </AnimatePresence>

            {/* SVG Hairline Leader Lines */}
            <svg
              className="hotspot-overlay-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {visibleHotspots.map((spot) => {
                if (spot.labelX == null || spot.labelY == null) return null;
                const b = bindingMap.get(spot.id);
                const isRemapped = Boolean(b && (b.targetType !== 'default' || b.activator !== 'press'));
                const isSelected = selectedButton === spot.id;
                return (
                  <line
                    key={`line-${spot.id}`}
                    x1={spot.pinX}
                    y1={spot.pinY}
                    x2={spot.labelX}
                    y2={spot.labelY}
                    stroke={isSelected || isRemapped ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth={isSelected ? '0.35' : '0.2'}
                    strokeDasharray={isSelected || isRemapped ? undefined : '0.8 0.8'}
                  />
                );
              })}
            </svg>

            {/* Interactive Hotspot Dots & Callout Tags */}
            {visibleHotspots.map((spot) => {
              const b = bindingMap.get(spot.id);
              const isRemapped = Boolean(b && (b.targetType !== 'default' || b.activator !== 'press'));
              const isSelected = selectedButton === spot.id;
              const labelVal = isRemapped && b ? b.targetValue : null;

              return (
                <React.Fragment key={spot.id}>
                  <button
                    type="button"
                    className={`hotspot-pin-btn ${isSelected ? 'selected' : ''} ${isRemapped ? 'remapped' : ''}`}
                    style={{ left: `${spot.pinX}%`, top: `${spot.pinY}%` }}
                    aria-label={`Select ${spot.shortName}${labelVal ? `, mapped to ${labelVal}` : ''}`}
                    aria-pressed={isSelected}
                    title={`${spot.shortName}${labelVal ? ` → ${labelVal}` : ''}`}
                    onClick={() => setSelectedButton(spot.id)}
                  />

                  {spot.labelX != null && spot.labelY != null && (
                    <button
                      type="button"
                      className={`hotspot-label-pill ${isSelected ? 'selected' : ''} ${isRemapped ? 'remapped' : ''}`}
                      style={{ left: `${spot.labelX}%`, top: `${spot.labelY}%` }}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedButton(spot.id)}
                    >
                      <span>{spot.shortName}</span>
                      {labelVal && <span className="hotspot-label-val">{labelVal}</span>}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Compact mobile/narrow quick-select strip when callouts hide */}
          <div className="hotspot-compact-strip" role="group" aria-label="Select input">
            {visibleHotspots.map((spot) => {
              const b = bindingMap.get(spot.id);
              const isRemapped = Boolean(b && (b.targetType !== 'default' || b.activator !== 'press'));
              const isSelected = selectedButton === spot.id;
              return (
                <button
                  key={`chip-${spot.id}`}
                  type="button"
                  className={`btn btn-sm ${isSelected ? 'btn-primary' : isRemapped ? 'btn-accent' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedButton(spot.id)}
                >
                  {spot.shortName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Front / Back View Flip Bar */}
        <div className="view-flip-capsule" role="tablist" aria-label="Controller angle">
          {(['front', 'back'] as const).map((face, idx, faces) => {
            const active = viewFace === face;
            return (
              <button
                key={face}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`view-flip-btn ${active ? 'active' : ''}`}
                onClick={() => handleSwitchFace(face)}
                onKeyDown={(e) =>
                  handleTablistKeyDown(e, faces, idx, (nextFace) => handleSwitchFace(nextFace))
                }
              >
                {active && (
                  <motion.span
                    layoutId="buttons-face-pill"
                    className="view-flip-pill-bg"
                    transition={SPRING_PILL}
                    aria-hidden="true"
                  />
                )}
                <span className="view-flip-label">
                  <ControllerAngleGlyph face={face} size={15} />
                  <span>{face === 'front' ? 'Front view' : 'Back paddles (M1–M6)'}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Right Slide-Over Action Inspector Drawer */}
      <aside className="inspector-drawer" aria-label="Button customization inspector">
        <div className="inspector-head">
          <h2 className="inspector-title">
            <span>{selectedSpec.label}</span>
            <span className="meta-tag mono">{selectedSpec.id}</span>
          </h2>
          <span className="inspector-sub">
            {selectedSpec.group} · {LAYER_META[activeLayer]?.label}
          </span>
        </div>

        <div className="inspector-scroll">
          {/* Quick Search Actions */}
          <div className="action-search-box">
            <MagnifyingGlass size={15} aria-hidden="true" />
            <input
              type="text"
              className="action-search-input"
              placeholder="Search"
              aria-label="Search assignable actions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {/* Action Category Picker */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="field-hint" style={{ fontWeight: 500 }}>
              Assigned action
            </span>
            <div className="action-list" role="listbox" aria-label="Action categories">
              {filteredTargets.map((opt) => {
                const isSelected = activeBinding.targetType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`action-row ${isSelected ? 'active' : ''}`}
                    onClick={() => handleSelectTargetType(opt.value)}
                  >
                    <span className="action-row-lead">
                      <ActionTypeGlyph type={opt.value} size={16} className="action-row-icon" />
                      <span>{opt.label}</span>
                    </span>
                    {isSelected && <Check size={15} style={{ color: 'var(--accent-text)' }} />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Value Picker (shown when non-default) */}
          {activeBinding.targetType !== 'default' && (
            <div className="bench-well">
              <label htmlFor="target-val-input" className="field-label" style={{ fontSize: 13 }}>
                Action value
              </label>
              <input
                id="target-val-input"
                type="text"
                className="mono"
                value={activeBinding.targetValue}
                onChange={(e) => updateSelectedBinding({ targetValue: e.target.value })}
                placeholder="Action code"
              />
              {selectedTargetSpec.sampleValues.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {selectedTargetSpec.sampleValues.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      className={`btn btn-sm mono ${
                        activeBinding.targetValue === sample ? 'btn-primary' : ''
                      }`}
                      onClick={() => updateSelectedBinding({ targetValue: sample })}
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Trigger / Activator Behavior */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label htmlFor="activator-select" className="field-hint" style={{ fontWeight: 500 }}>
              Trigger style
            </label>
            <select
              id="activator-select"
              value={activeBinding.activator}
              onChange={(e) => updateSelectedBinding({ activator: e.target.value as ActivatorType })}
            >
              {ACTIVATOR_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Conditional Hold / Turbo Sliders */}
          {(activeBinding.activator === 'hold' || activeBinding.activator === 'double_tap') && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="field-row">
                <span className="field-label" style={{ fontSize: 13 }}>
                  {activeBinding.activator === 'hold' ? 'Hold duration' : 'Double-tap window'}
                </span>
                <span className="mono num" style={{ fontSize: 12.5 }}>
                  {activeBinding.holdTimeMs ?? 250} ms
                </span>
              </div>
              <input
                type="range"
                min={80}
                max={1200}
                step={10}
                value={activeBinding.holdTimeMs ?? 250}
                onChange={(e) => updateSelectedBinding({ holdTimeMs: Number(e.target.value) })}
              />
            </div>
          )}

          {activeBinding.activator === 'turbo' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="field-row">
                <span className="field-label" style={{ fontSize: 13 }}>
                  Turbo repeat rate
                </span>
                <span className="mono num" style={{ fontSize: 12.5 }}>
                  {activeBinding.turboRateHz ?? 12} Hz
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={activeBinding.turboRateHz ?? 12}
                onChange={(e) => updateSelectedBinding({ turboRateHz: Number(e.target.value) })}
              />
            </div>
          )}

          {devMode && (
            <div
              className="mono"
              style={{
                fontSize: 11.5,
                color: 'var(--ink-muted)',
                background: 'var(--bg-well)',
                padding: 12,
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              XMUL L{activeLayer} · {selectedButton} → {activeBinding.activator} ·{' '}
              {activeBinding.targetType}:{activeBinding.targetValue}
            </div>
          )}
        </div>

        <div className="inspector-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetButton}>
            <ArrowCounterClockwise size={14} />
            <span>Reset</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={committing}
            onClick={() => void handleCommit()}
          >
            <FloppyDisk size={14} />
            <span>{committing ? 'Applying…' : 'Apply mapping'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
