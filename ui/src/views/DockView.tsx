import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryCharging,
  Download,
  Eraser,
  Grid3x3,
  PaintBucket,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { DockMatrixCanvas } from '../components/DockMatrixCanvas';
import type {
  DockPresetsResponse,
  DockSettings,
  DockSummary,
  StationOverview,
} from '../types/api';

interface DockViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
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
  if (clean.length !== 6) return [29, 78, 216];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 29,
    Number.isFinite(g) ? g : 78,
    Number.isFinite(b) ? b : 216,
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

export const DockView: React.FC<DockViewProps> = ({ overview, onToast, onRefresh }) => {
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
  const [brushHex, setBrushHex] = useState('#1d4ed8');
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

  const loadDockData = useCallback(async () => {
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
    } catch (err) {
      onToast(
        `Failed to load CD2 dock state: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadDockData();
  }, [loadDockData]);

  const isDirty = useMemo(() => !settingsEqual(settings, savedSettings), [settings, savedSettings]);

  // Hardware mutual-exclusion guard for CD2 firmware:
  // 0x19 (batteryAnimation) is mutually exclusive with 0x11 (smartStartStop) and 0x13 (lightsOffWithSystem).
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
      onToast('CD2 dock settings applied & verified via 0x14 readback.', 'ok');
      await onRefresh();
    } catch (err) {
      onToast(
        `Failed to apply dock settings: ${err instanceof Error ? err.message : String(err)}`,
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
        `Archived ${archived.variantName} stock dock matrix (${archived.frameCount} frames, ${(archived.sizeBytes / 1024).toFixed(1)} KiB)`,
        'ok',
      );
      await loadDockData();
    } catch (err) {
      onToast(
        `Failed to archive dock stock matrix: ${err instanceof Error ? err.message : String(err)}`,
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
        `Restored authentic factory dock animation (${res.frameCount} frames · ${res.bytesSent.toLocaleString()} bytes) via 0x61/0x62.`,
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
      onToast(`Loaded ${file.name} for CD2 162-LED sampling.`, 'info');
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
      onToast(
        `Uploaded ${res.frameCount} frame(s) (${res.bytesSent} bytes) to CD2 via 0x61/0x62.`,
        'ok',
      );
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
    !customEdited && !imageBase64 && activePresetObj?.previewFrames && activePresetObj.previewFrames.length > 1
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Connection & Firmware Header */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <BatteryCharging size={15} />
            <span className="panel-title">CD2 Charging Dock</span>
            <span className="panel-code">VID:PID 37d7:6001 · 162 LEDs</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`chip ${connected ? 'chip-ok' : 'chip-warn'}`}>
              {connected ? 'ONLINE' : 'OFFLINE'}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void loadDockData();
                void onRefresh();
              }}
              disabled={loading}
            >
              <RefreshCw size={12} />
              {loading ? 'Reading…' : 'Refresh'}
            </button>
          </div>
        </div>
        <div className="stat-strip">
          <div className="stat-cell">
            <div className="stat-label">HID Device Path</div>
            <div className="stat-value mono" style={{ fontSize: 13 }}>
              {dock?.hidPath ?? 'Not enumerated'}
            </div>
            <div className="stat-sub">USB 37d7:6001</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Dock Firmware</div>
            <div className="stat-value" style={{ fontSize: 15 }}>
              {dock?.firmwareVersion ?? '—'}
            </div>
            <div className="stat-sub">0x14 Readback</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">LED Matrix Spec</div>
            <div className="stat-value mono num" style={{ fontSize: 15 }}>
              {dock?.ledCount || LED_COUNT} LEDs
            </div>
            <div className="stat-sub">Triangular 0x61/0x62</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Active Preset</div>
            <div className="stat-value" style={{ fontSize: 14 }}>
              {dock?.activePreset || 'Custom'}
            </div>
            <div className="stat-sub mono num">Brightness {settings.brightness}%</div>
          </div>
        </div>
      </section>

      <div className="grid-split">
        {/* Left Column: Hardware Behavior Toggles + Custom Media Sampler */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <section className={`panel ${isDirty ? 'armed' : ''}`}>
          <div className="panel-head">
            <div className="panel-head-left">
              <Sliders size={14} />
              <span className="panel-title">Hardware Behavior Toggles</span>
              <span className="panel-code">0x11 · 0x12 · 0x13 · 0x19</span>
            </div>
            {isDirty && <span className="chip chip-vermilion">UNSAVED</span>}
          </div>
          <div className="panel-body">
            <div className="banner warn" style={{ marginBottom: 12 }}>
              <span>
                <strong>Firmware Mutual Exclusion:</strong> Enabling{' '}
                <span className="mono">0x19</span> (Charging Battery Animation) automatically disables{' '}
                <span className="mono">0x11</span> (Smart Start/Stop) and{' '}
                <span className="mono">0x13</span> (Lights Off on Sleep), and vice versa — matching
                CD2 firmware register locks.
              </span>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">
                  Smart Start / Stop <span className="panel-code">0x11</span>
                </div>
                <div className="field-hint">
                  Auto-wake controller on lift and power down when docked.
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.smartStartStop}
                  onChange={(e) => handleToggle('smartStartStop', e.target.checked)}
                />
                <span className="switch-track" />
              </label>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">
                  Lighting Sync with Controller <span className="panel-code">0x12</span>
                </div>
                <div className="field-hint">
                  Mirror active controller RGB lighting mode on the CD2 dock.
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.lightingSync}
                  onChange={(e) => handleToggle('lightingSync', e.target.checked)}
                />
                <span className="switch-track" />
              </label>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">
                  Lights Off When System Sleeps <span className="panel-code">0x13</span>
                </div>
                <div className="field-hint">
                  Extinguish dock LED array when host USB enters suspend.
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.lightsOffWithSystem}
                  onChange={(e) => handleToggle('lightsOffWithSystem', e.target.checked)}
                />
                <span className="switch-track" />
              </label>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">
                  Charging Battery Animation <span className="panel-code">0x19</span>
                </div>
                <div className="field-hint">
                  Display live charge-level fill wave (disables 0x11 &amp; 0x13).
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={settings.batteryAnimation}
                  onChange={(e) => handleToggle('batteryAnimation', e.target.checked)}
                />
                <span className="switch-track" />
              </label>
            </div>

            <div className="field" style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <span className="field-label">Dock Matrix Brightness</span>
                <span className="mono num" style={{ fontSize: 12, fontWeight: 600 }}>
                  {settings.brightness}%
                </span>
              </div>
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
            </div>

            <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
              <button
                type="button"
                className={`btn ${isDirty ? 'btn-armed' : 'btn-primary'}`}
                onClick={handleApplySettings}
                disabled={savingSettings}
              >
                {savingSettings ? 'Applying…' : 'Apply Dock Settings (0x14 Readback)'}
              </button>
              {isDirty && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setSettings(savedSettings)}
                  disabled={savingSettings}
                >
                  Revert
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Custom PNG/JPEG/GIF Sampler + Timing Controls (fills left column below toggles) */}
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <Upload size={14} />
              <span className="panel-title">Custom PNG / JPEG / GIF Sampler</span>
              <span className="panel-code">162-LED MAP</span>
            </div>
            {imageBase64 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setImageBase64(null);
                  setImagePreviewUrl(null);
                  setImageFileName('');
                }}
              >
                Clear Image
              </button>
            )}
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="grid-3">
              <div className="field">
                <label className="field-hint">Image / GIF File</label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  onChange={handleImageFile}
                  style={{ fontSize: 11 }}
                />
              </div>
              <div className="field">
                <label className="field-hint">Sampler FPS (GIF)</label>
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
              <div className="field">
                <label className="field-hint">Frame Interval (ms)</label>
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img
                  src={imagePreviewUrl}
                  alt="Dock matrix upload preview"
                  style={{
                    width: 48,
                    height: 48,
                    objectFit: 'cover',
                    border: '1px solid var(--rule)',
                    borderRadius: 2,
                  }}
                />
                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Ready to sample: <strong>{imageFileName}</strong> @ {fps} FPS ({frameIntervalMs}
                  ms)
                </div>
              </div>
            )}
          </div>
        </section>
        </div>

        {/* Right Column: 162-LED Triangular Matrix Studio */}
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <Grid3x3 size={14} />
              <span className="panel-title">162-LED Triangular Matrix Studio</span>
              <span className="panel-code">0x61 / 0x62</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="chip chip-cobalt">
                {imageBase64
                  ? 'IMAGE SAMPLER'
                  : customEdited
                    ? 'CUSTOM FRAME'
                    : activePresetObj
                      ? `PRESET: ${activePresetObj.name.toUpperCase()}`
                      : 'MATRIX'}
              </span>
              <button
                type="button"
                className={`btn ${matrixDirty ? 'btn-armed' : 'btn-primary'} btn-sm`}
                onClick={handleUploadMatrix}
                disabled={uploadingMatrix}
              >
                <Upload size={12} />
                {uploadingMatrix ? 'Uploading…' : 'Upload Matrix (0x61/0x62)'}
              </button>
            </div>
          </div>
          <div className="panel-body">
            {/* Paint Toolbar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                marginBottom: 10,
                padding: '7px 10px',
                background: 'var(--surface-subtle)',
                border: '1px solid var(--rule)',
                borderRadius: 2,
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Brush
                <input
                  type="color"
                  value={brushHex}
                  onChange={(e) => setBrushHex(e.target.value)}
                  style={{ width: 28, height: 24, border: '1px solid var(--rule)', padding: 0 }}
                />
                <span className="mono" style={{ fontSize: 11 }}>
                  {brushHex.toUpperCase()}
                </span>
              </label>

              <button type="button" className="btn btn-sm" onClick={handleFillAll}>
                <PaintBucket size={12} /> Fill All
              </button>
              <button type="button" className="btn btn-sm" onClick={handleClearAll}>
                <Eraser size={12} /> Clear
              </button>

              {presetPreviewFrames && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setPreviewPlaying((p) => !p)}
                >
                  {previewPlaying ? <Pause size={12} /> : <Play size={12} />}
                  {previewPlaying ? 'Pause' : 'Play'}
                </button>
              )}

              <span className="mono num" style={{ marginLeft: 'auto', fontSize: 10.5, color: 'var(--ink-faint)' }}>
                {presetPreviewFrames && activePresetObj
                  ? `F${Math.min(
                      activePresetObj.frameCount,
                      Math.round(
                        ((previewFrameIdx % presetPreviewFrames.length) *
                          Math.max(1, activePresetObj.frameCount - 1)) /
                          Math.max(1, presetPreviewFrames.length - 1),
                      ) + 1,
                    )}/${activePresetObj.frameCount} · `
                  : ''}
                {frameIntervalMs} ms/f · 162 LEDs
              </span>
            </div>

            {/* Interactive SVG Canvas */}
            <DockMatrixCanvas
              coords={presetsData?.coords ?? []}
              colors={displayedLedColors}
              onPaintLed={handlePaintLed}
            />

            {/* Archived Stock Dock Animation & Guarded Factory Restore */}
            <div
              style={{
                marginTop: 10,
                border: '1px solid var(--rule)',
                borderRadius: 'var(--radius-xs)',
                padding: '10px 12px',
                background: 'var(--surface-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="field-label">
                    Factory Stock Matrix{stockAsset ? ` · ${stockAsset.variantName}` : ''}
                  </span>
                  {stockAsset && (
                    <span className={`chip ${stockAsset.archived ? 'chip-ok' : 'chip-warn'}`}>
                      {stockAsset.archived ? 'ARCHIVED OFFLINE' : 'NOT ARCHIVED'}
                    </span>
                  )}
                </div>
                {stockAsset?.archived && (
                  <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    Type #{stockAsset.deviceType} · {stockAsset.frameCount}f @{' '}
                    {stockAsset.frameIntervalMs} ms · {(stockAsset.sizeBytes / 1024).toFixed(1)} KiB
                  </span>
                )}
              </div>

              <div className="field-hint">
                {confirmRestoreStock
                  ? 'Click again to flash the authentic archived stock animation to the CD2 dock via 0x61/0x62.'
                  : stockAsset?.archived
                    ? `Stored locally at ${stockAsset.path}. Select Factory Default above to preview or click Restore to flash offline.`
                    : 'Archive your CD2 dock stock .dat from Flydigi so Default restore flashes the authentic edition animation.'}
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={archivingStock || (!stockAsset && !connected)}
                  onClick={handleArchiveStockDock}
                >
                  <Download size={12} />
                  {archivingStock
                    ? 'Archiving…'
                    : stockAsset?.archived
                      ? 'Verify Archive'
                      : 'Archive Stock .dat'}
                </button>
                {confirmRestoreStock && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setConfirmRestoreStock(false)}
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${confirmRestoreStock ? 'btn-danger' : ''}`}
                  style={{ marginLeft: 'auto' }}
                  disabled={uploadingMatrix || (!stockAsset && !connected)}
                  onClick={handleRestoreStockDock}
                >
                  <RotateCcw size={12} />
                  {confirmRestoreStock ? 'Confirm Stock Restore' : 'Restore Factory Dock Matrix'}
                </button>
              </div>
            </div>

            {/* Single Preset Selector Strip */}
            {presetsData && presetsData.presets.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="field-label" style={{ marginBottom: 6 }}>
                  Built-In Matrix Presets
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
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
                        <span className="mono" style={{ opacity: 0.8, fontSize: 10 }}>
                          {p.frameCount}f
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
