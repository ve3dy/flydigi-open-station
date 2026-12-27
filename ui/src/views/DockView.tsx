import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  BatteryCharging,
  DownloadSimple,
  Eraser,
  PaintBucket,
  Pause,
  Play,
  UploadSimple,
} from '@phosphor-icons/react';
import { api, isWebHidOverview } from '../api/client';
import { CompanionPrompt } from '../components/CompanionPrompt';
import { DockMatrixCanvas } from '../components/DockMatrixCanvas';
import { SettingRowGlyph } from '../components/FeatureGlyphs';
import { DockBaseGlyph } from '../components/HardwareGlyphs';
import type {
  DockPresetsResponse,
  DockSettings,
  DockSummary,
  StationOverview,
} from '../types/api';

interface DockViewProps {
  overview: StationOverview | null;
  accentHex?: string;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
  onOpenCompanionSetup?: (reason?: string) => void;
}

const LED_COUNT = 162;

const DEFAULT_DOCK_SETTINGS: DockSettings = {
  smartStartStop: true,
  lightingSync: true,
  lightsOffWithSystem: false,
  batteryAnimation: false,
  brightness: 80,
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0, 234, 208];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 234,
    Number.isFinite(b) ? b : 208,
  ];
}

function normalizeColors(input: [number, number, number][] | undefined): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < LED_COUNT; i++) {
    const c = input?.[i];
    if (c && c.length === 3) {
      out.push([c[0], c[1], c[2]]);
    } else {
      out.push([18, 33, 52]);
    }
  }
  return out;
}

function settingsEqual(a: DockSettings, b: DockSettings): boolean {
  return (
    a.smartStartStop === b.smartStartStop &&
    a.lightingSync === b.lightingSync &&
    a.lightsOffWithSystem === b.lightsOffWithSystem &&
    a.batteryAnimation === b.batteryAnimation &&
    a.brightness === b.brightness
  );
}

export const DockView: React.FC<DockViewProps> = ({
  overview,
  accentHex = '#0b5fd7',
  onToast,
  onRefresh,
  onOpenCompanionSetup,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const [dock, setDock] = useState<DockSummary | null>(overview?.dock ?? null);
  const [settings, setSettings] = useState<DockSettings>(
    overview?.dock?.settings ?? DEFAULT_DOCK_SETTINGS,
  );
  const [savedSettings, setSavedSettings] = useState<DockSettings>(
    overview?.dock?.settings ?? DEFAULT_DOCK_SETTINGS,
  );
  const [presetsData, setPresetsData] = useState<DockPresetsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Matrix studio state
  const [brushHex, setBrushHex] = useState(accentHex);
  const [ledColors, setLedColors] = useState<[number, number, number][]>(() =>
    normalizeColors(undefined),
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [customEdited, setCustomEdited] = useState(false);
  const [frameIntervalMs, setFrameIntervalMs] = useState(100);
  const [fps, setFps] = useState(10);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageFileName, setImageFileName] = useState<string>('');
  const [uploadingMatrix, setUploadingMatrix] = useState(false);
  const [archivingStock, setArchivingStock] = useState(false);
  const [confirmRestoreStock, setConfirmRestoreStock] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [previewFrameIdx, setPreviewFrameIdx] = useState(0);

  const loadDockData = useCallback(
    async (notify = false) => {
      setLoading(true);
      try {
        const [statusRes, presetsRes] = await Promise.all([api.dockStatus(), api.dockPresets()]);
        setDock(statusRes);
        setSettings(statusRes.settings);
        setSavedSettings(statusRes.settings);
        setPresetsData(presetsRes);

        if (presetsRes.presets.length > 0) {
          const activeNorm = (statusRes.activePreset ?? '').trim().toLowerCase();
          const active =
            presetsRes.presets.find(
              (p) => p.id.toLowerCase() === activeNorm || p.name.toLowerCase() === activeNorm,
            ) ?? presetsRes.presets[0];
          setSelectedPresetId(active.id);
          setFrameIntervalMs(active.frameIntervalMs || 40);
          setLedColors(normalizeColors(active.previewColors));
          setPreviewFrameIdx(0);
          setCustomEdited(false);
        }
        if (notify) {
          onToast('Dock status refreshed', 'info');
        }
      } catch (err) {
        onToast(
          `Failed to load charging dock status: ${err instanceof Error ? err.message : String(err)}`,
          'err',
        );
      } finally {
        setLoading(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    void loadDockData();
  }, [loadDockData]);

  const isDirty = useMemo(() => !settingsEqual(settings, savedSettings), [settings, savedSettings]);

  // Hardware mutual-exclusion guard for CD2 firmware:
  // batteryAnimation is mutually exclusive with smartStartStop and lightsOffWithSystem.
  const handleToggle = (key: keyof Omit<DockSettings, 'brightness'>, checked: boolean) => {
    setSettings((prev) => {
      if (key === 'batteryAnimation') {
        if (checked) {
          return {
            ...prev,
            batteryAnimation: true,
            smartStartStop: false,
            lightsOffWithSystem: false,
          };
        }
        return { ...prev, batteryAnimation: false };
      }
      if (key === 'smartStartStop' || key === 'lightsOffWithSystem') {
        if (checked) {
          return {
            ...prev,
            [key]: true,
            batteryAnimation: false,
          };
        }
        return { ...prev, [key]: false };
      }
      return { ...prev, [key]: checked };
    });
  };

  const handleApplySettings = async () => {
    setSavingSettings(true);
    try {
      const updated = await api.putDockSettings(settings);
      setDock(updated);
      setSettings(updated.settings);
      setSavedSettings(updated.settings);
      onToast('Dock settings saved and verified.', 'ok');
      await onRefresh();
    } catch (err) {
      onToast(
        `Failed to save dock settings: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePaintLed = useCallback(
    (index: number) => {
      if (index < 0 || index >= LED_COUNT) return;
      const rgb = hexToRgb(brushHex);
      setLedColors((prev) => {
        const next = prev.slice();
        next[index] = rgb;
        return next;
      });
      setCustomEdited(true);
      setImageBase64(null);
      setImagePreviewUrl(null);
      setImageFileName('');
    },
    [brushHex],
  );

  const handleFillAll = () => {
    const rgb = hexToRgb(brushHex);
    setLedColors(Array.from({ length: LED_COUNT }, () => [rgb[0], rgb[1], rgb[2]]));
    setCustomEdited(true);
    setImageBase64(null);
    setImagePreviewUrl(null);
    setImageFileName('');
  };

  const handleClearAll = () => {
    setLedColors(Array.from({ length: LED_COUNT }, () => [0, 0, 0]));
    setCustomEdited(true);
    setImageBase64(null);
    setImagePreviewUrl(null);
    setImageFileName('');
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = presetsData?.presets.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setLedColors(normalizeColors(preset.previewColors));
    setPreviewFrameIdx(0);
    setFrameIntervalMs(preset.frameIntervalMs || 40);
    setCustomEdited(false);
    setImageBase64(null);
    setImagePreviewUrl(null);
    setImageFileName('');
  };

  const handleArchiveStockDock = async () => {
    setArchivingStock(true);
    try {
      const deviceType = dock?.deviceType ?? presetsData?.stockAsset?.deviceType ?? undefined;
      const archived = await api.archiveStockDock({ deviceType, force: false });
      onToast(
        `Archived ${archived.variantName} stock animation (${archived.frameCount} frames, ${(archived.sizeBytes / 1024).toFixed(1)} KB)`,
        'ok',
      );
      await loadDockData();
    } catch (err) {
      onToast(
        `Failed to archive stock animation: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setArchivingStock(false);
    }
  };

  const handleRestoreStockDock = async () => {
    if (!confirmRestoreStock) {
      setConfirmRestoreStock(true);
      return;
    }
    setConfirmRestoreStock(false);
    setUploadingMatrix(true);
    try {
      const deviceType = dock?.deviceType ?? presetsData?.stockAsset?.deviceType ?? undefined;
      const res = await api.uploadDockMatrix({ restoreDefault: true, deviceType });
      onToast(
        `Restored factory stock dock animation (${res.frameCount} frames).`,
        'ok',
      );
      await loadDockData();
      await onRefresh();
    } catch (err) {
      onToast(
        `Factory dock restore failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setUploadingMatrix(false);
    }
  };

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const b64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      setImageBase64(b64);
      setImagePreviewUrl(result);
      setImageFileName(file.name);
      setCustomEdited(true);
      onToast(`Loaded ${file.name} for dock matrix sampling.`, 'info');
    };
    reader.onerror = () => {
      onToast('Failed to read selected image file.', 'err');
    };
    reader.readAsDataURL(file);
  };

  const handleUploadMatrix = async () => {
    setUploadingMatrix(true);
    try {
      const payload = imageBase64
        ? {
            imageBase64,
            fps: Math.max(1, Math.min(30, fps)),
            frameIntervalMs: Math.max(20, frameIntervalMs),
          }
        : !customEdited && selectedPresetId
          ? {
              presetId: selectedPresetId,
              frameIntervalMs: Math.max(20, frameIntervalMs),
            }
          : {
              frames: [ledColors],
              frameIntervalMs: Math.max(20, frameIntervalMs),
            };

      const res = await api.uploadDockMatrix(payload);
      onToast(`Uploaded ${res.frameCount} frame(s) to charging dock.`, 'ok');
      await loadDockData();
      await onRefresh();
    } catch (err) {
      onToast(
        `Matrix upload failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setUploadingMatrix(false);
    }
  };

  const connected = dock?.connected ?? false;
  const stockAsset = dock?.stockAsset ?? presetsData?.stockAsset ?? null;
  const activePresetObj = presetsData?.presets.find((p) => p.id === selectedPresetId) ?? null;
  const presetPreviewFrames =
    !customEdited &&
    !imageBase64 &&
    activePresetObj?.previewFrames &&
    activePresetObj.previewFrames.length > 1
      ? activePresetObj.previewFrames
      : null;

  useEffect(() => {
    if (!presetPreviewFrames || !previewPlaying || !activePresetObj) return;
    const baseMs = Math.max(15, activePresetObj.frameIntervalMs || 20);
    const scale = activePresetObj.frameCount / Math.max(1, presetPreviewFrames.length);
    const intervalMs = Math.max(40, Math.round(baseMs * scale));
    const timer = window.setInterval(() => {
      setPreviewFrameIdx((idx) => (idx + 1) % presetPreviewFrames.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [presetPreviewFrames, previewPlaying, activePresetObj]);

  const displayedLedColors = presetPreviewFrames
    ? normalizeColors(presetPreviewFrames[previewFrameIdx % presetPreviewFrames.length])
    : ledColors;

  const livePresetNorm = (dock?.activePreset ?? '').trim().toLowerCase();
  const matrixDirty =
    customEdited ||
    Boolean(imageBase64) ||
    Boolean(
      selectedPresetId &&
        livePresetNorm &&
        selectedPresetId.toLowerCase() !== livePresetNorm &&
        (activePresetObj?.name ?? '').toLowerCase() !== livePresetNorm,
    );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Clean Dock Status Bar */}
      <div
        className="studio-surface"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          padding: '16px 24px',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <BatteryCharging size={20} style={{ color: connected ? 'var(--ok)' : 'var(--ink-faint)' }} />
          <div className="setting-info">
            <span className="setting-label">CD2 Charging Dock</span>
            <span className="setting-desc">
              {dock?.activePreset ? `Active: ${dock.activePreset}` : '162-LED Dot Matrix'} · Brightness{' '}
              {settings.brightness}%
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={`chip ${connected ? 'chip-ok' : 'chip-warn'}`}>
            <DockBaseGlyph active={connected} size={15} />
            {connected ? 'Connected' : 'Disconnected'}
          </span>
          {dock?.firmwareVersion && <span className="chip mono">FW {dock.firmwareVersion}</span>}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              void loadDockData(true);
              void onRefresh();
            }}
            disabled={loading}
          >
            <ArrowsClockwise size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Main Split: Left 162-LED Matrix Stage + Factory Restore | Right Dock Settings & Sampler */}
      <div className="studio-split">
        {/* Left Stage: Interactive 162-LED Matrix Preview + Presets + Factory Restore */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div className="studio-surface" style={{ gap: 18 }}>
            <div className="studio-section-head">
              <div>
                <h2 className="studio-section-title">LED Matrix Canvas</h2>
                <p className="studio-section-sub">
                  Paint individual LEDs, pick a preset, or sample an image below
                </p>
              </div>
              <button
                type="button"
                className={`btn ${matrixDirty ? 'btn-accent' : 'btn-primary'}`}
                onClick={() => void handleUploadMatrix()}
                disabled={uploadingMatrix}
              >
                <UploadSimple size={14} />
                {uploadingMatrix ? 'Uploading…' : 'Upload to Dock'}
              </button>
            </div>

            {/* Clean Brush / Fill / Clear / Playback Toolbar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                padding: '10px 14px',
                background: 'var(--bg-well)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: 'var(--ink)',
                  cursor: 'pointer',
                }}
              >
                Brush
                <input
                  type="color"
                  value={brushHex}
                  onChange={(e) => setBrushHex(e.target.value)}
                />
              </label>

              <button type="button" className="btn btn-sm" onClick={handleFillAll}>
                <PaintBucket size={14} /> Fill
              </button>
              <button type="button" className="btn btn-sm" onClick={handleClearAll}>
                <Eraser size={14} /> Clear
              </button>

              {presetPreviewFrames && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setPreviewPlaying((p) => !p)}
                >
                  {previewPlaying ? <Pause size={14} /> : <Play size={14} />}
                  {previewPlaying ? 'Pause' : 'Play'}
                </button>
              )}

              <span
                className="mono num"
                style={{ marginInlineStart: 'auto', fontSize: 11, color: 'var(--ink-faint)' }}
              >
                {presetPreviewFrames && activePresetObj
                  ? `${Math.min(
                      activePresetObj.frameCount,
                      Math.round(
                        ((previewFrameIdx % presetPreviewFrames.length) *
                          Math.max(1, activePresetObj.frameCount - 1)) /
                          Math.max(1, presetPreviewFrames.length - 1),
                      ) + 1,
                    )}/${activePresetObj.frameCount}f · `
                  : ''}
                {frameIntervalMs} ms
              </span>
            </div>

            {/* Interactive 162-LED Triangular Matrix Canvas */}
            <DockMatrixCanvas
              coords={presetsData?.coords ?? []}
              colors={displayedLedColors}
              onPaintLed={handlePaintLed}
            />

            {/* Built-In Presets */}
            {presetsData && presetsData.presets.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span className="setting-label" style={{ fontSize: 13 }}>
                  Built-In Presets
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {presetsData.presets.map((p) => {
                    const isSel = !customEdited && selectedPresetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`btn btn-sm ${isSel ? 'btn-primary' : ''}`}
                        onClick={() => handleSelectPreset(p.id)}
                        title={p.description}
                      >
                        {p.name}
                        <span className="mono" style={{ opacity: 0.72, fontSize: 10.5 }}>
                          {p.frameCount}f
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Factory Stock Animation Restore Strip */}
          <div className="studio-surface" style={{ gap: 12, padding: '18px 22px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="setting-glyph">
                  <SettingRowGlyph kind="archive_vault" size={16} />
                </span>
                <span className="setting-label">
                  Factory Stock Animation{stockAsset ? ` · ${stockAsset.variantName}` : ''}
                </span>
                {stockAsset && (
                  <span className={`chip ${stockAsset.archived ? 'chip-ok' : 'chip-warn'}`}>
                    {stockAsset.archived ? 'Archived Offline' : 'Not Archived'}
                  </span>
                )}
              </div>
              {stockAsset?.archived && (
                <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  {stockAsset.frameCount}f · {(stockAsset.sizeBytes / 1024).toFixed(1)} KB
                </span>
              )}
            </div>

            <div className="setting-desc">
              {confirmRestoreStock
                ? 'Click Confirm Stock Restore to upload the original factory animation back to your charging dock'
                : stockAsset?.archived
                  ? 'Original factory dock animation is archived locally and ready to restore anytime'
                  : 'Archive your dock’s original stock animation so you can restore it offline anytime'}
            </div>

            {isWebHid ? (
              <CompanionPrompt
                variant="inline"
                title="Local companion required for stock archives"
                description="Live 162-LED editing and dock toggles work in Browser WebHID. Archiving and restoring factory dock files run through the local companion."
                onInstallCompanion={() =>
                  onOpenCompanionSetup?.(
                    'Archive and restore factory CD2 Charging Dock animations locally',
                  )
                }
              />
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={archivingStock || (!stockAsset && !connected)}
                  onClick={() => void handleArchiveStockDock()}
                >
                  <DownloadSimple size={14} />
                  {archivingStock
                    ? 'Archiving…'
                    : stockAsset?.archived
                      ? 'Verify Archive'
                      : 'Archive Stock'}
                </button>
                {confirmRestoreStock && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setConfirmRestoreStock(false)}
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${confirmRestoreStock ? 'btn-danger' : ''}`}
                  style={{ marginInlineStart: 'auto' }}
                  disabled={uploadingMatrix || (!stockAsset && !connected)}
                  onClick={() => void handleRestoreStockDock()}
                >
                  <ArrowCounterClockwise size={14} />
                  {confirmRestoreStock ? 'Confirm Stock Restore' : 'Restore Factory Animation'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Dock Settings + Image/GIF Sampler */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div className="studio-surface" style={{ gap: 18 }}>
            <div className="studio-section-head">
              <div>
                <h2 className="studio-section-title">Dock Behavior</h2>
                <p className="studio-section-sub">
                  Power, lighting sync, and charging display preferences
                </p>
              </div>
              {isDirty && <span className="chip chip-warn">Unsaved</span>}
            </div>

            <div className="banner warn">
              <span>
                <strong>Note:</strong> Enabling <strong>Charging Battery Animation</strong>{' '}
                automatically turns off <strong>Smart Start / Stop</strong> and{' '}
                <strong>Turn Off on PC Sleep</strong>, and vice versa.
              </span>
            </div>

            <div className="setting-list">
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${settings.smartStartStop ? 'accent' : ''}`}>
                    <SettingRowGlyph kind="dock_wake" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Smart Start / Stop</span>
                    <span className="setting-desc">
                      Wake the controller when lifted and power it down when docked
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.smartStartStop}
                  aria-label="Smart Start / Stop"
                  className="switch"
                  onClick={() => handleToggle('smartStartStop', !settings.smartStartStop)}
                />
              </div>

              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${settings.lightingSync ? 'accent' : ''}`}>
                    <SettingRowGlyph kind="dock_sync" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Sync with Controller Lighting</span>
                    <span className="setting-desc">
                      Match the dock’s LED effect with your controller’s active lighting
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.lightingSync}
                  aria-label="Sync with Controller Lighting"
                  className="switch"
                  onClick={() => handleToggle('lightingSync', !settings.lightingSync)}
                />
              </div>

              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${settings.lightsOffWithSystem ? 'accent' : ''}`}>
                    <SettingRowGlyph kind="dock_sleep" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Turn Off on PC Sleep</span>
                    <span className="setting-desc">
                      Switch off the dock LED matrix when your computer enters sleep
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.lightsOffWithSystem}
                  aria-label="Turn Off on PC Sleep"
                  className="switch"
                  onClick={() => handleToggle('lightsOffWithSystem', !settings.lightsOffWithSystem)}
                />
              </div>

              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${settings.batteryAnimation ? 'accent' : ''}`}>
                    <SettingRowGlyph kind="dock_charge" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Charging Battery Animation</span>
                    <span className="setting-desc">
                      Show live charge-level wave on the dock matrix while charging
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.batteryAnimation}
                  aria-label="Charging Battery Animation"
                  className="switch"
                  onClick={() => handleToggle('batteryAnimation', !settings.batteryAnimation)}
                />
              </div>

              <div className="setting-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="brightness" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Matrix Brightness</span>
                    <span className="setting-desc">Overall LED intensity</span>
                  </div>
                </div>
                <div className="field-slider-wrap">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={settings.brightness}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, brightness: Number(e.target.value) }))
                    }
                  />
                  <span className="mono num" style={{ fontSize: 12.5, width: 42, textAlign: 'end' }}>
                    {settings.brightness}%
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className={`btn ${isDirty ? 'btn-accent' : 'btn-primary'}`}
                onClick={() => void handleApplySettings()}
                disabled={savingSettings}
              >
                {savingSettings ? 'Saving…' : 'Save Dock Settings'}
              </button>
              {isDirty && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setSettings(savedSettings)}
                  disabled={savingSettings}
                >
                  Revert
                </button>
              )}
            </div>
          </div>

          {/* Image / GIF Sampler */}
          <div className="studio-surface" style={{ gap: 16 }}>
            <div className="studio-section-head">
              <div>
                <h2 className="studio-section-title">Image &amp; GIF Sampler</h2>
                <p className="studio-section-sub">
                  Convert a PNG, JPEG, or animated GIF onto the 162-LED matrix
                </p>
              </div>
              {imageBase64 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setImageBase64(null);
                    setImagePreviewUrl(null);
                    setImageFileName('');
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            <label
              style={{
                border: '1.5px dashed var(--border-strong)',
                background: 'var(--bg-well)',
                borderRadius: 'var(--radius-md)',
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                cursor: 'pointer',
              }}
            >
              <span className="setting-label" style={{ fontSize: 13 }}>
                Choose PNG, JPEG, or Animated GIF
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif"
                onChange={handleImageFile}
                style={{ fontSize: 12.5 }}
              />
            </label>

            <div className="grid-2" style={{ gap: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label className="setting-label" style={{ fontSize: 13 }}>
                  GIF Frame Rate (FPS)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={fps}
                  onChange={(e) => {
                    const nextFps = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                    setFps(nextFps);
                    setFrameIntervalMs(Math.round(1000 / nextFps));
                  }}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label className="setting-label" style={{ fontSize: 13 }}>
                  Frame Interval (ms)
                </label>
                <input
                  type="number"
                  min={20}
                  max={5000}
                  step={10}
                  value={frameIntervalMs}
                  onChange={(e) => setFrameIntervalMs(Math.max(20, Number(e.target.value) || 100))}
                />
              </div>
            </div>

            {imagePreviewUrl && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '10px 12px',
                  background: 'var(--bg-well)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  minWidth: 0,
                }}
              >
                <img
                  src={imagePreviewUrl}
                  alt="Dock matrix upload preview"
                  className="media-outline"
                  style={{
                    width: 44,
                    height: 44,
                    objectFit: 'cover',
                    borderRadius: 'var(--radius-xs)',
                    flexShrink: 0,
                  }}
                />
                <div
                  style={{
                    fontSize: 12.5,
                    color: 'var(--ink-secondary)',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Ready: <strong style={{ color: 'var(--ink)' }}>{imageFileName}</strong> · {fps}{' '}
                  FPS ({frameIntervalMs} ms)
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
