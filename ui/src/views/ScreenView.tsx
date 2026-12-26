import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  DownloadSimple,
  Eye,
  FilmStrip,
  Monitor,
  Pause,
  Play,
  UploadSimple,
  XCircle,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { SettingRowGlyph } from '../components/FeatureGlyphs';
import { UsbCableGlyph } from '../components/HardwareGlyphs';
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
  const [previewLabel, setPreviewLabel] = useState<string>('160×80 Smart Display');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevJobStatusRef = useRef<string | null>(null);

  const fetchStatus = useCallback(
    async (notify = false) => {
      try {
        const res = await api.screenStatus();
        setStatus(res);

        const jobStatus = res.uploadJob?.status ?? null;
        const prevStatus = prevJobStatusRef.current;
        if (prevStatus && isActiveJob(prevStatus) && jobStatus && !isActiveJob(jobStatus)) {
          if (jobStatus === 'done') {
            onToast('Screen animation uploaded and verified.', 'ok');
            await onRefresh();
          } else if (jobStatus === 'error') {
            onToast(res.uploadJob?.message || 'Screen upload failed.', 'err');
          } else if (jobStatus === 'cancelled') {
            onToast('Screen upload cancelled.', 'warn');
          }
        }
        prevJobStatusRef.current = jobStatus;
        if (notify) {
          onToast('Display status refreshed', 'info');
        }
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to load display status', 'err');
      } finally {
        setLoadingStatus(false);
      }
    },
    [onRefresh, onToast],
  );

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

  // Animated 160x80 preview playback loop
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
        `Smart display animation ${res.animationEnabled ? 'turned on' : 'turned off'}.`,
        'ok',
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle display', 'err');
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
      onToast(`Loaded ${file.name} (${Math.round(file.size / 1024)} KB)`, 'info');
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
      setPreviewLabel('Custom Animation · 160×80');
      setFrameIdx(0);
      setPlaying(true);
      onToast(
        `Encoded ${res.frameCount} frame${res.frameCount === 1 ? '' : 's'} (${(res.totalBytes / 1024).toFixed(1)} KB)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to encode preview', 'err');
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
      onToast('Uploading custom animation to controller display…', 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start display upload', 'err');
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
        `Archived ${archived.modelName} stock animation (${archived.frameCount} frames, ${(archived.sizeBytes / 1024 / 1024).toFixed(2)} MB)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to archive stock animation', 'err');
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
      setPreviewLabel(`Factory Stock · ${res.modelName ?? 'Apex 6'}`);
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
      onToast(`Loaded factory stock preview (${res.frameCount} frames @ ${res.fps} FPS)`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to preview stock animation', 'err');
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
      onToast('Restoring factory stock animation to controller display…', 'info');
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
      onToast(`Uploading "${name}" to controller display…`, 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed to upload "${name}"`, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleCancelUpload = async () => {
    try {
      await api.cancelScreenUpload();
      onToast('Cancelled display upload.', 'warn');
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Top Row: Display Power Switch + Live Connection/Firmware Pill */}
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button
            type="button"
            role="switch"
            aria-checked={animationEnabled}
            aria-label="Smart LCD display power"
            className="switch"
            disabled={toggling || loadingStatus}
            onClick={() => void handleToggleScreen()}
          />
          <div className="setting-lead">
            <span className={`setting-glyph ${animationEnabled ? 'accent' : ''}`}>
              <SettingRowGlyph kind="screen_power" size={16} />
            </span>
            <div className="setting-info">
              <span className="setting-label">
                Smart LCD Display {animationEnabled ? 'On' : 'Off'}
              </span>
              <span className="setting-desc">
                Show custom animations or status visuals on the built-in 160×80 screen
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={`chip ${cdcPath ? 'chip-ok' : 'chip-cobalt'}`}>
            <UsbCableGlyph active={Boolean(cdcPath)} size={15} />
            {cdcPath ? 'USB Transfer Ready' : 'Auto-Connect on Upload'}
          </span>
          {overview?.controller?.screenVersion && (
            <span className="chip mono">FW {overview.controller.screenVersion}</span>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void fetchStatus(true)}
          >
            <ArrowsClockwise size={14} />
            Refresh
          </button>
        </div>
      </div>

      {/* Active Upload Progress Banner */}
      {uploadJob && uploadJob.status !== 'idle' && (
        <div className="studio-surface" style={{ gap: 10, padding: '16px 22px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                className={`chip ${
                  uploadJob.status === 'done'
                    ? 'chip-ok'
                    : uploadJob.status === 'error'
                      ? 'chip-err'
                      : uploadJob.status === 'cancelled'
                        ? 'chip-warn'
                        : 'chip-cobalt'
                }`}
              >
                {uploadJob.status === 'done'
                  ? 'Complete'
                  : uploadJob.status === 'error'
                    ? 'Error'
                    : uploadJob.status === 'cancelled'
                      ? 'Cancelled'
                      : 'Uploading'}
              </span>
              <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink)' }}>
                {uploadJob.message}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="mono num" style={{ fontSize: 13, fontWeight: 600 }}>
                {Math.round(uploadJob.progress)}%
              </span>
              {activeUpload && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => void handleCancelUpload()}
                >
                  <XCircle size={14} />
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div
            style={{
              height: 6,
              background: 'var(--bg-well)',
              borderRadius: 'var(--radius-xs)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${Math.max(0, Math.min(100, uploadJob.progress))}%`,
                height: '100%',
                borderRadius: 'var(--radius-xs)',
                background:
                  uploadJob.status === 'done'
                    ? 'var(--ok)'
                    : uploadJob.status === 'error'
                      ? 'var(--err)'
                      : 'var(--accent)',
                transition: 'width 180ms ease-out',
              }}
            />
          </div>
        </div>
      )}

      {/* Main Split Stage: Sculpted OLED Bezel Preview (Left) + Custom Media Controls (Right) */}
      <div className="studio-split">
        {/* Left Stage: OLED Bezel Preview + Factory Stock Restore Strip */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div
            style={{
              background: '#0b0d12',
              border: '1px solid var(--border-default)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.06)',
              borderRadius: 'var(--radius-lg)',
              padding: 24,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 16,
            }}
          >
            <div
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 12,
                color: 'rgba(255, 255, 255, 0.65)',
              }}
            >
              <span
                style={{
                  fontWeight: 600,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {previewLabel}
              </span>
              <span className="mono num" style={{ fontSize: 11.5, flexShrink: 0 }}>
                {preview
                  ? `Frame ${Math.min(
                      preview.frameCount,
                      Math.round(
                        ((frameIdx % Math.max(1, preview.previewFramesDataUrl.length)) *
                          Math.max(1, preview.frameCount - 1)) /
                          Math.max(1, preview.previewFramesDataUrl.length - 1),
                      ) + 1,
                    )} / ${preview.frameCount} · ${preview.fps} FPS`
                  : '160 × 80 px'}
              </span>
            </div>

            {/* 2x Pixel-Crisp 320x160 viewport */}
            <div
              style={{
                width: 320,
                maxWidth: '100%',
                aspectRatio: '2 / 1',
                background: '#05070a',
                boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.14)',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              {currentFrameUrl ? (
                <img
                  src={currentFrameUrl}
                  alt="160x80 screen preview"
                  className="media-outline"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    imageRendering: 'pixelated',
                  }}
                />
              ) : (
                <div
                  style={{
                    color: 'rgba(255, 255, 255, 0.68)',
                    fontSize: 12.5,
                    textAlign: 'center',
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Monitor size={22} />
                  <span>Drop an image or GIF to preview</span>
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
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={preview.previewFramesDataUrl.length <= 1}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? <Pause size={14} /> : <Play size={14} />}
                  {playing ? 'Pause' : 'Play'}
                </button>
                <span
                  className="mono num"
                  style={{ fontSize: 11.5, color: 'rgba(255, 255, 255, 0.65)' }}
                >
                  {preview.frameCount} frames · {(preview.totalBytes / 1024).toFixed(1)} KB
                </span>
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
                  Factory Stock Animation
                  {status?.stockAsset ? ` · ${status.stockAsset.modelName}` : ''}
                </span>
                {status?.stockAsset && (
                  <span
                    className={`chip ${status.stockAsset.archived ? 'chip-ok' : 'chip-warn'}`}
                  >
                    {status.stockAsset.archived ? 'Archived Offline' : 'Not Archived'}
                  </span>
                )}
              </div>
              {status?.stockAsset?.archived && (
                <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  {status.stockAsset.frameCount}f @ {status.stockAsset.fps} FPS ·{' '}
                  {(status.stockAsset.sizeBytes / 1024 / 1024).toFixed(2)} MB
                </span>
              )}
            </div>

            <div className="setting-desc">
              {confirmRestore
                ? 'Click Confirm Factory Restore to flash the original factory animation back to your controller display'
                : status?.stockAsset?.archived
                  ? 'Original factory animation is safely archived on disk. Preview or restore it anytime, even offline.'
                  : 'Archive your controller’s original stock animation so you can restore it offline anytime'}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={previewingStock || (!status?.stockAsset && !overview?.controller)}
                onClick={() => void handlePreviewStock()}
              >
                <Eye size={14} />
                {previewingStock ? 'Loading…' : 'Preview Stock'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={archivingStock || (!status?.stockAsset && !overview?.controller)}
                onClick={() => void handleArchiveStock()}
              >
                <DownloadSimple size={14} />
                {archivingStock
                  ? 'Archiving…'
                  : status?.stockAsset?.archived
                    ? 'Verify Archive'
                    : 'Archive Stock'}
              </button>
              {confirmRestore && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setConfirmRestore(false)}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${confirmRestore ? 'btn-danger' : ''}`}
                style={{ marginInlineStart: 'auto' }}
                disabled={uploading || activeUpload || (!status?.stockAsset && !overview?.controller)}
                onClick={() => void handleRestoreDefault()}
              >
                <ArrowCounterClockwise size={14} />
                {confirmRestore ? 'Confirm Factory Restore' : 'Restore Stock'}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Custom Media Dropzone & Encoding Sliders */}
        <div className="studio-surface" style={{ gap: 20 }}>
          <div>
            <h2 className="studio-section-title">Custom Image or GIF</h2>
            <p className="studio-section-sub">
              Upload a PNG, JPEG, or animated GIF to display on the controller screen
            </p>
          </div>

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
              border: `1.5px dashed ${dragOver ? 'var(--accent)' : 'var(--border-strong)'}`,
              background: dragOver ? 'var(--accent-soft)' : 'var(--bg-well)',
              borderRadius: 'var(--radius-md)',
              padding: '22px 18px',
              textAlign: 'center',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              transition: 'border-color var(--t-fast), background var(--t-fast)',
            }}
          >
            <FilmStrip
              size={22}
              style={{ color: dragOver ? 'var(--accent-text)' : 'var(--accent)', flexShrink: 0 }}
            />
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                color: 'var(--ink)',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {fileName ? fileName : 'Drop PNG, JPEG, or GIF here'}
            </div>
            <div className="setting-desc">Click to browse · Automatically fitted to 160×80</div>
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

          <div className="setting-list">
            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Zoom</span>
                <span className="setting-desc">Crop magnification</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
                <span className="mono num" style={{ fontSize: 12.5, width: 44, textAlign: 'end' }}>
                  {zoom.toFixed(2)}×
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Pan Horizontal</span>
                <span className="setting-desc">Horizontal framing offset</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={panX}
                  onChange={(e) => setPanX(Number(e.target.value))}
                />
                <span className="mono num" style={{ fontSize: 12.5, width: 44, textAlign: 'end' }}>
                  {panX > 0 ? `+${panX}` : panX}
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Pan Vertical</span>
                <span className="setting-desc">Vertical framing offset</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={panY}
                  onChange={(e) => setPanY(Number(e.target.value))}
                />
                <span className="mono num" style={{ fontSize: 12.5, width: 44, textAlign: 'end' }}>
                  {panY > 0 ? `+${panY}` : panY}
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Frame Rate</span>
                <span className="setting-desc">Playback speed for animated GIFs</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={5}
                  max={30}
                  step={1}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                />
                <span className="mono num" style={{ fontSize: 12.5, width: 52, textAlign: 'end' }}>
                  {fps} FPS
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Max Frames</span>
                <span className="setting-desc">
                  Up to ~{((maxFrames * BYTES_PER_FRAME) / 1024).toFixed(0)} KB
                </span>
              </div>
              <div className="field-slider-wrap">
                <input
                  type="range"
                  min={1}
                  max={150}
                  step={1}
                  value={maxFrames}
                  onChange={(e) => setMaxFrames(Number(e.target.value))}
                />
                <span className="mono num" style={{ fontSize: 12.5, width: 52, textAlign: 'end' }}>
                  {maxFrames}f
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              disabled={!imageBase64 || encodingPreview}
              onClick={() => void handleEncodePreview()}
            >
              <Eye size={14} />
              {encodingPreview ? 'Encoding…' : 'Encode Preview'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!imageBase64 || uploading || activeUpload}
              onClick={() => void handleUploadCustom()}
            >
              <UploadSimple size={14} />
              {uploading ? 'Uploading…' : 'Upload to Screen'}
            </button>
          </div>
        </div>
      </div>

      {/* Official Screen Catalog Grid */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Official Screen Catalog</h2>
            <p className="studio-section-sub">
              Ready-to-use animations sized for the controller display
            </p>
          </div>
          <span className="chip">{status?.catalog.length ?? 0} Presets</span>
        </div>

        {!status || status.catalog.length === 0 ? (
          <div className="studio-surface">
            <div className="setting-desc">
              {loadingStatus
                ? 'Loading screen catalog…'
                : 'No bundled catalog animations available'}
            </div>
          </div>
        ) : (
          <div className="grid-4" style={{ gap: 16 }}>
            {status.catalog.map((entry) => (
              <div
                key={entry.id}
                className="studio-surface"
                style={{ padding: 0, overflow: 'hidden', gap: 0 }}
              >
                <div
                  style={{
                    background: '#090c11',
                    aspectRatio: '2 / 1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderBottom: '1px solid var(--border-subtle)',
                    overflow: 'hidden',
                  }}
                >
                  {entry.previewDataUrl ? (
                    <img
                      src={entry.previewDataUrl}
                      alt={entry.name}
                      className="media-outline"
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        imageRendering: 'pixelated',
                      }}
                    />
                  ) : (
                    <Monitor size={18} style={{ color: 'rgba(255, 255, 255, 0.42)' }} />
                  )}
                </div>
                <div
                  style={{
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    flex: 1,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13.5,
                        fontWeight: 600,
                        color: 'var(--ink)',
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {entry.name}
                    </span>
                    <span className="chip" style={{ flexShrink: 0 }}>
                      {entry.category}
                    </span>
                  </div>
                  <div className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    {entry.frames} frames · {entry.fps} FPS
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    style={{ marginTop: 'auto' }}
                    disabled={uploading || activeUpload}
                    onClick={() => void handleUploadCatalog(entry.id, entry.name)}
                  >
                    <UploadSimple size={14} />
                    Upload to Screen
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
