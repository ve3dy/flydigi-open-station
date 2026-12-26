import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  Film,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Upload,
  Usb,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { ScreenPreviewResponse, ScreenStatusResponse, StationOverview } from '../types/api';

interface ScreenViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
}

const BYTES_PER_FRAME = 25604; // 160 * 80 * 2 (RGB565_RBSWAP) + 4-byte LVGL v8 header

function isActiveJob(status?: string): boolean {
  return (
    status === 'encoding' ||
    status === 'waiting_cdc' ||
    status === 'uploading' ||
    status === 'verifying'
  );
}

export const ScreenView: React.FC<ScreenViewProps> = ({ overview, onToast, onRefresh }) => {
  const [status, setStatus] = useState<ScreenStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [toggling, setToggling] = useState(false);

  // Custom media studio state
  const [fileName, setFileName] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1.0);
  const [panX, setPanX] = useState<number>(0);
  const [panY, setPanY] = useState<number>(0);
  const [fps, setFps] = useState<number>(15);
  const [maxFrames, setMaxFrames] = useState<number>(60);

  // Preview state
  const [preview, setPreview] = useState<ScreenPreviewResponse | null>(null);
  const [encodingPreview, setEncodingPreview] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [frameIdx, setFrameIdx] = useState(0);

  // Upload, stock archive & restore guard
  const [uploading, setUploading] = useState(false);
  const [archivingStock, setArchivingStock] = useState(false);
  const [previewingStock, setPreviewingStock] = useState(false);
  const [previewLabel, setPreviewLabel] = useState<string>('APEX 6 BEZEL · 160×80 IPS');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevJobStatusRef = useRef<string | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await api.screenStatus();
      setStatus(res);

      const jobStatus = res.uploadJob?.status ?? null;
      const prevStatus = prevJobStatusRef.current;
      if (prevStatus && isActiveJob(prevStatus) && jobStatus && !isActiveJob(jobStatus)) {
        if (jobStatus === 'done') {
          onToast('LCD screen animation upload verified on Apex 6', 'ok');
          await onRefresh();
        } else if (jobStatus === 'error') {
          onToast(res.uploadJob?.message || 'LCD upload failed', 'err');
        } else if (jobStatus === 'cancelled') {
          onToast('LCD upload cancelled', 'warn');
        }
      }
      prevJobStatusRef.current = jobStatus;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load LCD screen status', 'err');
    } finally {
      setLoadingStatus(false);
    }
  }, [onRefresh, onToast]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Poll while upload job is active
  const activeUpload = isActiveJob(status?.uploadJob?.status);
  useEffect(() => {
    if (!activeUpload) return;
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 900);
    return () => window.clearInterval(timer);
  }, [activeUpload, fetchStatus]);

  // Animated 160x80 preview playback loop (scaled for sampled previews to match real duration)
  useEffect(() => {
    if (!preview || preview.previewFramesDataUrl.length <= 1 || !playing) return;
    const baseMs = 1000 / Math.max(1, preview.fps);
    const scale = preview.frameCount / Math.max(1, preview.previewFramesDataUrl.length);
    const intervalMs = Math.max(33, Math.round(baseMs * scale));
    const timer = window.setInterval(() => {
      setFrameIdx((idx) => (idx + 1) % preview.previewFramesDataUrl.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [preview, playing]);

  const handleToggleScreen = async () => {
    const current = status?.animationEnabled ?? overview?.controller?.screenAnimationEnabled ?? true;
    setToggling(true);
    try {
      const res = await api.toggleScreen(!current);
      setStatus((prev) => (prev ? { ...prev, animationEnabled: res.animationEnabled } : prev));
      onToast(
        `LCD animation display ${res.animationEnabled ? 'enabled (0xAC)' : 'disabled (0xAD)'}`,
        'ok',
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle LCD display', 'err');
    } finally {
      setToggling(false);
    }
  };

  const handleFileLoad = (file: File) => {
    const valid = ['image/png', 'image/jpeg', 'image/gif'];
    if (!valid.includes(file.type)) {
      onToast('Unsupported format. Select PNG, JPEG, or animated GIF.', 'warn');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const commaIdx = reader.result.indexOf(',');
      const base64 = commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result;
      setFileName(file.name);
      setImageBase64(base64);
      setPreview(null);
      setFrameIdx(0);
      onToast(`Loaded ${file.name} (${Math.round(file.size / 1024)} KiB)`, 'info');
    };
    reader.onerror = () => {
      onToast('Failed to read selected media file', 'err');
    };
    reader.readAsDataURL(file);
  };

  const handleEncodePreview = async () => {
    if (!imageBase64) {
      onToast('Select a PNG, JPEG, or GIF file first', 'warn');
      return;
    }
    setEncodingPreview(true);
    try {
      const res = await api.previewScreen({
        imageBase64,
        cropX: panX,
        cropY: panY,
        zoom,
        fps,
        maxFrames,
      });
      setPreview(res);
      setPreviewLabel('APEX 6 BEZEL · CUSTOM 160×80 IPS');
      setFrameIdx(0);
      setPlaying(true);
      onToast(
        `Encoded ${res.frameCount} frame${res.frameCount === 1 ? '' : 's'} (${res.totalBytes.toLocaleString()} B RGB565)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to encode RGB565 preview', 'err');
    } finally {
      setEncodingPreview(false);
    }
  };

  const handleUploadCustom = async () => {
    if (!imageBase64) {
      onToast('Select a media file before uploading', 'warn');
      return;
    }
    setUploading(true);
    try {
      await api.uploadScreen({
        imageBase64,
        cropX: panX,
        cropY: panY,
        zoom,
        fps,
        maxFrames,
      });
      onToast('Custom 160×80 animation queued for USB CDC upload', 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start LCD upload', 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleArchiveStock = async () => {
    setArchivingStock(true);
    try {
      const deviceId = overview?.controller?.deviceId ?? status?.stockAsset?.deviceId;
      const archived = await api.archiveStockScreen({ deviceId, force: false });
      setStatus((prev) => (prev ? { ...prev, stockAsset: archived } : prev));
      onToast(
        `Archived ${archived.modelName} stock LCD (${archived.frameCount} frames, ${(archived.sizeBytes / 1024 / 1024).toFixed(2)} MiB)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to archive stock LCD animation', 'err');
    } finally {
      setArchivingStock(false);
    }
  };

  const handlePreviewStock = async () => {
    setPreviewingStock(true);
    try {
      const deviceId = overview?.controller?.deviceId ?? status?.stockAsset?.deviceId;
      const res = await api.previewStockScreen(deviceId);
      setPreview(res);
      setPreviewLabel(`STOCK FACTORY · ${(res.modelName ?? 'APEX 6').toUpperCase()}`);
      setFrameIdx(0);
      setPlaying(true);
      if (res.stockAsset) {
        setStatus((prev) =>
          prev
            ? { ...prev, stockAsset: res.stockAsset }
            : {
                animationEnabled: overview?.controller?.screenAnimationEnabled ?? true,
                cdcDevicePath: null,
                catalog: [],
                uploadJob: null,
                stockAsset: res.stockAsset,
              },
        );
      }
      onToast(
        `Loaded authentic stock preview (${res.frameCount} frames @ ${res.fps} FPS)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to preview stock LCD animation', 'err');
    } finally {
      setPreviewingStock(false);
    }
  };

  const handleRestoreDefault = async () => {
    if (!confirmRestore) {
      setConfirmRestore(true);
      return;
    }
    setConfirmRestore(false);
    setUploading(true);
    try {
      const deviceId = overview?.controller?.deviceId ?? status?.stockAsset?.deviceId;
      await api.uploadScreen({ restoreDefault: true, deviceId });
      onToast('Restoring authentic factory stock animation over USB CDC…', 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to restore factory animation', 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleUploadCatalog = async (catalogId: string, name: string) => {
    setUploading(true);
    try {
      await api.uploadScreen({ catalogId });
      onToast(`Uploading catalog preset "${name}" to Apex 6 LCD…`, 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed to upload preset "${name}"`, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleCancelUpload = async () => {
    try {
      await api.cancelScreenUpload();
      onToast('Cancel requested for active LCD upload', 'warn');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to cancel upload', 'err');
    }
  };

  const animationEnabled =
    status?.animationEnabled ?? overview?.controller?.screenAnimationEnabled ?? false;
  const cdcPath = status?.cdcDevicePath ?? null;
  const uploadJob = status?.uploadJob ?? null;
  const currentFrameUrl =
    preview && preview.previewFramesDataUrl.length > 0
      ? preview.previewFramesDataUrl[frameIdx % preview.previewFramesDataUrl.length]
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Hardware Status Strip */}
      <div className="stat-strip">
        <div className="stat-cell">
          <div className="stat-label">LCD Display Panel</div>
          <div className="stat-value" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>{animationEnabled ? 'ENABLED' : 'MUTED'}</span>
            <label className="switch">
              <input
                type="checkbox"
                checked={animationEnabled}
                disabled={toggling || loadingStatus}
                onChange={handleToggleScreen}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className="stat-sub">HID 0xAC (On) / 0xAD (Off)</div>
        </div>

        <div className="stat-cell">
          <div className="stat-label">USB CDC Serial (ffaa:5555)</div>
          <div className="stat-value" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Usb size={15} style={{ color: cdcPath ? 'var(--ok)' : 'var(--warn)' }} />
            <span>{cdcPath ?? 'Waiting CDC'}</span>
          </div>
          <div className="stat-sub">
            {cdcPath ? 'CDC transfer port detected' : 'Auto-switches on upload'}
          </div>
        </div>

        <div className="stat-cell">
          <div className="stat-label">Frame Geometry</div>
          <div className="stat-value">160 × 80 px</div>
          <div className="stat-sub">LVGL v8 RGB565_RBSWAP · 25,604 B/f</div>
        </div>

        <div className="stat-cell">
          <div className="stat-label">Screen Firmware</div>
          <div className="stat-value">{overview?.controller?.screenVersion ?? '—'}</div>
          <div className="stat-sub">
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginTop: 2, padding: '2px 7px', fontSize: 10.5 }}
              onClick={() => void fetchStatus()}
            >
              <RefreshCw size={10} />
              Poll Status
            </button>
          </div>
        </div>
      </div>

      {/* Active Upload Progress Banner */}
      {uploadJob && uploadJob.status !== 'idle' && (
        <section className={`panel ${activeUpload ? 'armed' : ''}`}>
          <div className="panel-body tight" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className={`chip ${
                    uploadJob.status === 'done'
                      ? 'chip-ok'
                      : uploadJob.status === 'error'
                        ? 'chip-err'
                        : uploadJob.status === 'cancelled'
                          ? 'chip-warn'
                          : 'chip-vermilion'
                  }`}
                >
                  {uploadJob.status.toUpperCase()}
                </span>
                <span style={{ fontSize: 12.5, fontWeight: 500 }}>{uploadJob.message}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono num" style={{ fontSize: 12, fontWeight: 600 }}>
                  {Math.round(uploadJob.progress)}%
                </span>
                {activeUpload && (
                  <button type="button" className="btn btn-sm btn-danger" onClick={handleCancelUpload}>
                    <XCircle size={12} />
                    Cancel
                  </button>
                )}
              </div>
            </div>
            <div
              style={{
                height: 6,
                background: 'var(--surface-muted)',
                borderRadius: 'var(--radius-xs)',
                overflow: 'hidden',
                border: '1px solid var(--rule-subtle)',
              }}
            >
              <div
                style={{
                  width: `${Math.max(0, Math.min(100, uploadJob.progress))}%`,
                  height: '100%',
                  background:
                    uploadJob.status === 'done'
                      ? 'var(--ok)'
                      : uploadJob.status === 'error'
                        ? 'var(--err)'
                        : 'var(--vermilion)',
                  transition: 'width 180ms ease-out',
                }}
              />
            </div>
          </div>
        </section>
      )}

      {/* Custom 160x80 Media Studio */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-code">LCD-STUDIO</span>
            <h2 className="panel-title">Custom 160×80 Media Studio</h2>
          </div>
          <span className="mono num" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
            PNG · JPEG · ANIMATED GIF
          </span>
        </div>

        <div className="panel-body">
          <div className="grid-split-even">
            {/* Left: Dropzone & Encoding Controls */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const dropped = e.dataTransfer.files[0];
                  if (dropped) handleFileLoad(dropped);
                }}
                onClick={() => fileInputRef.current?.click()}
                style={{
                  border: `1px dashed ${dragOver ? 'var(--cobalt)' : 'var(--rule-strong)'}`,
                  background: dragOver ? 'var(--cobalt-soft)' : 'var(--surface-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '16px 14px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Film size={20} style={{ color: 'var(--cobalt)' }} />
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                  {fileName ? `Loaded: ${fileName}` : 'Drop PNG, JPEG, or Animated GIF here'}
                </div>
                <div className="field-hint">
                  Click to browse · Auto-scaled to 160×80 LVGL v8 RGB565_RBSWAP
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileLoad(f);
                  }}
                />
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Zoom</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {zoom.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={3}
                    step={0.05}
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Frame Rate</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {fps} FPS
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={30}
                    step={1}
                    value={fps}
                    onChange={(e) => setFps(Number(e.target.value))}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Pan X</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {panX > 0 ? `+${panX}` : panX}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={panX}
                    onChange={(e) => setPanX(Number(e.target.value))}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Pan Y</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {panY > 0 ? `+${panY}` : panY}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={panY}
                    onChange={(e) => setPanY(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="field-label">Max Frames Cap</span>
                  <span className="mono num" style={{ fontSize: 11 }}>
                    {maxFrames} frames (~{((maxFrames * BYTES_PER_FRAME) / 1024).toFixed(0)} KiB max)
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={150}
                  step={1}
                  value={maxFrames}
                  onChange={(e) => setMaxFrames(Number(e.target.value))}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!imageBase64 || encodingPreview}
                  onClick={handleEncodePreview}
                >
                  <Eye size={14} />
                  {encodingPreview ? 'Encoding RGB565…' : 'Encode & Preview 160×80 RGB565'}
                </button>
                <button
                  type="button"
                  className="btn btn-armed"
                  disabled={!imageBase64 || uploading || activeUpload}
                  onClick={handleUploadCustom}
                >
                  <Upload size={14} />
                  {uploading ? 'Starting CDC…' : 'Upload to Apex 6 LCD (CDC)'}
                </button>
              </div>
            </div>

            {/* Right: Bezel Preview Player & Factory Restore */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, justifyContent: 'space-between' }}>
              <div
                style={{
                  background: '#122134',
                  border: '1px solid #253d5c',
                  borderRadius: 'var(--radius-md)',
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 10,
                    color: '#9db2cb',
                  }}
                  className="mono"
                >
                  <span>{previewLabel}</span>
                  <span>
                    {preview
                      ? `F${Math.min(
                          preview.frameCount,
                          Math.round(
                            ((frameIdx % Math.max(1, preview.previewFramesDataUrl.length)) *
                              Math.max(1, preview.frameCount - 1)) /
                              Math.max(1, preview.previewFramesDataUrl.length - 1),
                          ) + 1,
                        )}/${preview.frameCount} · ${preview.fps} FPS`
                      : 'NO PREVIEW'}
                  </span>
                </div>

                {/* 2x Pixel-Crisp 320x160 viewport for 160x80 native */}
                <div
                  style={{
                    width: 320,
                    maxWidth: '100%',
                    aspectRatio: '2 / 1',
                    background: '#05080f',
                    border: '2px solid #325178',
                    borderRadius: 3,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  {currentFrameUrl ? (
                    <img
                      src={currentFrameUrl}
                      alt="160x80 RGB565 preview"
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        imageRendering: 'pixelated',
                      }}
                    />
                  ) : (
                    <div
                      className="mono"
                      style={{
                        color: '#64748b',
                        fontSize: 11,
                        textAlign: 'center',
                        padding: 12,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Monitor size={20} />
                      <span>Load media and click Encode &amp; Preview</span>
                    </div>
                  )}
                </div>

                {preview && (
                  <div
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={preview.previewFramesDataUrl.length <= 1}
                      onClick={() => setPlaying((p) => !p)}
                    >
                      {playing ? <Pause size={12} /> : <Play size={12} />}
                      {playing ? 'Pause' : 'Play'}
                    </button>
                    <span className="mono num" style={{ fontSize: 10.5, color: '#cbd5e1' }}>
                      {preview.frameCount}f × {BYTES_PER_FRAME.toLocaleString()} B ={' '}
                      {preview.totalBytes.toLocaleString()} B ({(preview.totalBytes / 1024).toFixed(1)} KiB)
                    </span>
                  </div>
                )}
              </div>

              {/* Archived Stock & Guarded Factory Restore */}
              <div
                style={{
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
                      Factory Stock Animation
                      {status?.stockAsset ? ` · ${status.stockAsset.modelName}` : ''}
                    </span>
                    {status?.stockAsset && (
                      <span
                        className={`chip ${status.stockAsset.archived ? 'chip-ok' : 'chip-warn'}`}
                      >
                        {status.stockAsset.archived ? 'ARCHIVED OFFLINE' : 'NOT ARCHIVED'}
                      </span>
                    )}
                  </div>
                  {status?.stockAsset?.archived && (
                    <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      SKU #{status.stockAsset.deviceId} · {status.stockAsset.frameCount}f @{' '}
                      {status.stockAsset.fps} FPS ·{' '}
                      {(status.stockAsset.sizeBytes / 1024 / 1024).toFixed(2)} MiB
                    </span>
                  )}
                </div>

                <div className="field-hint">
                  {confirmRestore
                    ? 'Click again to flash the archived SKU factory animation over USB CDC (isRestoreDefault=1).'
                    : status?.stockAsset?.archived
                      ? `Stored locally at ${status.stockAsset.path}. Preview or re-flash offline anytime.`
                      : 'Archive your SKU stock .bin from Flydigi so offline restore always flashes the authentic animation.'}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={previewingStock || (!status?.stockAsset && !overview?.controller)}
                    onClick={handlePreviewStock}
                  >
                    <Eye size={12} />
                    {previewingStock ? 'Loading Stock…' : 'Preview Stock'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={archivingStock || (!status?.stockAsset && !overview?.controller)}
                    onClick={handleArchiveStock}
                  >
                    <Download size={12} />
                    {archivingStock
                      ? 'Archiving…'
                      : status?.stockAsset?.archived
                        ? 'Verify Archive'
                        : 'Archive Stock .bin'}
                  </button>
                  {confirmRestore && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmRestore(false)}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn btn-sm ${confirmRestore ? 'btn-danger' : ''}`}
                    style={{ marginLeft: 'auto' }}
                    disabled={uploading || activeUpload || (!status?.stockAsset && !overview?.controller)}
                    onClick={handleRestoreDefault}
                  >
                    <RotateCcw size={12} />
                    {confirmRestore ? 'Confirm Factory Restore' : 'Restore Factory Default'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Official Screen Catalog Grid */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-code">CATALOG</span>
            <h2 className="panel-title">Official Screen Catalog</h2>
          </div>
          <span className="mono num" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
            {status?.catalog.length ?? 0} PRESETS
          </span>
        </div>

        <div className="panel-body">
          {!status || status.catalog.length === 0 ? (
            <div className="field-hint" style={{ padding: '10px 0' }}>
              {loadingStatus
                ? 'Loading bundled screen catalog…'
                : 'No bundled catalog animations reported by daemon.'}
            </div>
          ) : (
            <div className="grid-4">
              {status.catalog.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    border: '1px solid var(--rule)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--surface)',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <div
                    style={{
                      background: '#0b1320',
                      aspectRatio: '2 / 1',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderBottom: '1px solid var(--rule-subtle)',
                    }}
                  >
                    {entry.previewDataUrl ? (
                      <img
                        src={entry.previewDataUrl}
                        alt={entry.name}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          imageRendering: 'pixelated',
                        }}
                      />
                    ) : (
                      <Monitor size={18} style={{ color: '#64748b' }} />
                    )}
                  </div>
                  <div style={{ padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>
                        {entry.name}
                      </span>
                      <span className="chip">{entry.category}</span>
                    </div>
                    <div className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {entry.frames} frames · {entry.fps} FPS
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      style={{ marginTop: 'auto', justifyContent: 'center' }}
                      disabled={uploading || activeUpload}
                      onClick={() => handleUploadCatalog(entry.id, entry.name)}
                    >
                      <Upload size={12} />
                      Upload Preset
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
