import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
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
import { api, isWebHidOverview } from '../api/client';
import { CompanionPrompt } from '../components/CompanionPrompt';
import { SettingRowGlyph } from '../components/FeatureGlyphs';
import { UsbCableGlyph } from '../components/HardwareGlyphs';
import type { ScreenPreviewResponse, ScreenStatusResponse, StationOverview } from '../types/api';

interface ScreenViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
  onOpenCompanionSetup?: (reason?: string) => void;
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

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function rangeFillStyle(value: number, min: number, max: number): React.CSSProperties {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return { '--range-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties;
}

export const ScreenView: React.FC<ScreenViewProps> = ({
  overview,
  onToast,
  onRefresh,
  onOpenCompanionSetup,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const uid = useId();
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
  const [playing, setPlaying] = useState<boolean>(() => !prefersReducedMotion());
  const [frameIdx, setFrameIdx] = useState(0);

  // Upload, stock archive & restore guard
  const [uploading, setUploading] = useState(false);
  const [archivingStock, setArchivingStock] = useState(false);
  const [previewingStock, setPreviewingStock] = useState(false);
  const [previewLabel, setPreviewLabel] = useState<string>('Smart display preview');
  const [holdingRestore, setHoldingRestore] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevJobStatusRef = useRef<string | null>(null);
  const restoreHoldTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (restoreHoldTimerRef.current !== null) {
        window.clearTimeout(restoreHoldTimerRef.current);
        restoreHoldTimerRef.current = null;
      }
    };
  }, []);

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
        onToast(err instanceof Error ? err.message : 'Unable to load display status', 'err');
      } finally {
        setLoadingStatus(false);
      }
    },
    [onRefresh, onToast],
  );

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus, isWebHid]);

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
      onToast(err instanceof Error ? err.message : 'Unable to toggle display', 'err');
    } finally {
      setToggling(false);
    }
  };

  const handleFileLoad = (file: File) => {
    const valid = ['image/png', 'image/jpeg', 'image/gif'];
    if (!valid.includes(file.type)) {
      onToast('Unsupported format. Select a PNG, JPEG, or animated GIF.', 'warn');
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
      onToast('Unable to read the selected media file.', 'err');
    };
    reader.readAsDataURL(file);
  };

  const handleEncodePreview = async () => {
    if (!imageBase64) {
      onToast('Select a PNG, JPEG, or GIF file first.', 'warn');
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
      setPreviewLabel('Custom animation');
      setFrameIdx(0);
      setPlaying(!prefersReducedMotion());
      onToast(
        `Encoded ${res.frameCount} frame${res.frameCount === 1 ? '' : 's'} (${(res.totalBytes / 1024).toFixed(1)} KB)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to encode preview', 'err');
    } finally {
      setEncodingPreview(false);
    }
  };

  const handleUploadCustom = async () => {
    if (!imageBase64) {
      onToast('Select a media file before uploading.', 'warn');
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
      onToast(err instanceof Error ? err.message : 'Unable to start display upload', 'err');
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
      onToast(err instanceof Error ? err.message : 'Unable to archive stock animation', 'err');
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
      setPreviewLabel(`Factory stock · ${res.modelName ?? 'Apex 6'}`);
      setFrameIdx(0);
      setPlaying(!prefersReducedMotion());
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
      onToast(`Loaded factory stock preview (${res.frameCount} frames at ${res.fps} FPS)`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to preview stock animation', 'err');
    } finally {
      setPreviewingStock(false);
    }
  };

  const executeRestoreDefault = useCallback(async () => {
    setUploading(true);
    try {
      const deviceId = overview?.controller?.deviceId ?? status?.stockAsset?.deviceId;
      await api.uploadScreen({ restoreDefault: true, deviceId });
      onToast('Restoring factory stock animation to controller display…', 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to restore factory animation', 'err');
    } finally {
      setUploading(false);
    }
  }, [fetchStatus, onToast, overview?.controller?.deviceId, status?.stockAsset?.deviceId]);

  const cancelRestoreHold = useCallback(() => {
    if (restoreHoldTimerRef.current !== null) {
      window.clearTimeout(restoreHoldTimerRef.current);
      restoreHoldTimerRef.current = null;
    }
    setHoldingRestore(false);
  }, []);

  const startRestoreHold = useCallback(() => {
    if (uploading || isActiveJob(status?.uploadJob?.status) || (!status?.stockAsset && !overview?.controller)) {
      return;
    }
    if (restoreHoldTimerRef.current !== null) return;
    setHoldingRestore(true);
    restoreHoldTimerRef.current = window.setTimeout(() => {
      restoreHoldTimerRef.current = null;
      setHoldingRestore(false);
      void executeRestoreDefault();
    }, 1500);
  }, [executeRestoreDefault, overview?.controller, status?.stockAsset, status?.uploadJob?.status, uploading]);

  const handleUploadCatalog = async (catalogId: string, name: string) => {
    setUploading(true);
    try {
      await api.uploadScreen({ catalogId });
      onToast(`Uploading “${name}” to controller display…`, 'info');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Unable to upload “${name}”`, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleCancelUpload = async () => {
    try {
      await api.cancelScreenUpload();
      onToast('Display upload cancelled.', 'warn');
      await fetchStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to cancel upload', 'err');
    }
  };

  const connected = Boolean(overview?.controller?.connected);
  const animationEnabled =
    status?.animationEnabled ?? overview?.controller?.screenAnimationEnabled ?? false;
  const cdcPath = status?.cdcDevicePath ?? null;
  const uploadJob = status?.uploadJob ?? null;
  const currentFrameUrl =
    preview && preview.previewFramesDataUrl.length > 0
      ? preview.previewFramesDataUrl[frameIdx % preview.previewFramesDataUrl.length]
      : null;

  const powerLabelId = `${uid}-lcd-power`;
  const zoomId = `${uid}-zoom`;
  const panXId = `${uid}-pan-x`;
  const panYId = `${uid}-pan-y`;
  const fpsId = `${uid}-fps`;
  const maxFramesId = `${uid}-max-frames`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Top Row: Display Power Switch + Honest Transfer Status */}
      <div className="studio-surface lcd-status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button
            type="button"
            role="switch"
            aria-checked={animationEnabled}
            aria-labelledby={powerLabelId}
            className="switch"
            disabled={toggling || loadingStatus || !connected}
            onClick={() => void handleToggleScreen()}
          />
          <div className="setting-lead">
            <span className={`setting-glyph ${animationEnabled ? 'accent' : ''}`} aria-hidden="true">
              <SettingRowGlyph kind="screen_power" size={16} />
            </span>
            <div className="setting-info">
              <span id={powerLabelId} className="setting-label">
                Smart LCD display
              </span>
              <span className="setting-desc">
                Show custom animations or status visuals on the built-in 160×80 screen
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={`chip ${cdcPath ? 'chip-ok' : ''}`}>
            <UsbCableGlyph active={Boolean(cdcPath)} size={15} />
            {cdcPath
              ? 'USB transfer ready'
              : isWebHid
                ? 'Companion required for upload'
                : connected
                  ? 'Auto-connect on upload'
                  : 'Controller offline'}
          </span>
          {overview?.controller?.screenVersion && (
            <span className="chip mono">FW {overview.controller.screenVersion}</span>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void fetchStatus(true)}
          >
            <ArrowsClockwise size={14} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {isWebHid && (
        <CompanionPrompt
          variant="inline"
          title="Install the local companion for custom LCD uploads"
          description="Display power works in Browser WebHID. Uploading custom GIFs over USB CDC and archiving factory animations run through the local companion."
          onInstallCompanion={() =>
            onOpenCompanionSetup?.(
              'Upload custom GIFs over USB CDC and archive factory controller LCD animations',
            )
          }
        />
      )}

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
              <span className="setting-label">{uploadJob.message}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="mono num slider-readout">{Math.round(uploadJob.progress)}%</span>
              {activeUpload && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => void handleCancelUpload()}
                >
                  <XCircle size={14} aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}
            </div>
          </div>
          <div className="lcd-progress-track">
            <div
              className="lcd-progress-fill"
              style={{
                width: `${Math.max(0, Math.min(100, uploadJob.progress))}%`,
                background:
                  uploadJob.status === 'done'
                    ? 'var(--ok)'
                    : uploadJob.status === 'error'
                      ? 'var(--err)'
                      : 'var(--accent)',
              }}
            />
          </div>
        </div>
      )}

      {/* Main Split Stage: Native Studio Display Card + Custom Framing Controls */}
      <div className="studio-split">
        {/* Left Column: Integrated Light Studio Display Frame + Media Dropzone */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <div className="studio-surface lcd-preview-card">
            <div className="studio-section-head">
              <div>
                <h2 className="studio-section-title">{previewLabel}</h2>
                <p className="studio-section-sub">
                  2× pixel-accurate preview of the controller display
                </p>
              </div>
              <span className="chip mono num">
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

            {/* Recessed Hardware Bezel Housing Physical 160x80 OLED Glass */}
            <div className="lcd-bezel-tray">
              <div className="lcd-hardware-frame">
                <div className="lcd-viewport">
                  {currentFrameUrl ? (
                    <img
                      src={currentFrameUrl}
                      alt="160×80 controller display preview"
                      className="media-outline lcd-preview-img"
                    />
                  ) : (
                    <div className="lcd-viewport-empty">
                      <Monitor size={22} aria-hidden="true" />
                      <span>Select an image or GIF to preview</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {preview && (
              <div className="lcd-playback-bar">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={preview.previewFramesDataUrl.length <= 1}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? (
                    <Pause size={14} aria-hidden="true" />
                  ) : (
                    <Play size={14} aria-hidden="true" />
                  )}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
                <span className="mono num lcd-meta-text">
                  {preview.frameCount} frame{preview.frameCount === 1 ? '' : 's'} ·{' '}
                  {(preview.totalBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            )}
          </div>

          {/* Factory Stock Animation Restore Card */}
          <div className="studio-surface" style={{ gap: 14 }}>
            <div className="studio-section-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="setting-glyph" aria-hidden="true">
                  <SettingRowGlyph kind="archive_vault" size={16} />
                </span>
                <span className="setting-label">
                  Factory stock animation
                  {status?.stockAsset ? ` · ${status.stockAsset.modelName}` : ''}
                </span>
                {status?.stockAsset && (
                  <span
                    className={`chip ${status.stockAsset.archived ? 'chip-ok' : 'chip-warn'}`}
                  >
                    {status.stockAsset.archived ? 'Archived offline' : 'Not archived'}
                  </span>
                )}
              </div>
              {status?.stockAsset?.archived && (
                <span className="mono num lcd-meta-text">
                  {status.stockAsset.frameCount}f · {status.stockAsset.fps} FPS ·{' '}
                  {(status.stockAsset.sizeBytes / 1024 / 1024).toFixed(2)} MB
                </span>
              )}
            </div>

            <div className="setting-desc">
              {holdingRestore
                ? 'Keep holding to flash the original animation back to your controller display.'
                : status?.stockAsset?.archived
                  ? 'Original factory animation is archived on disk. Preview or restore it anytime, even offline.'
                  : 'Archive your controller’s original stock animation so you can restore it offline anytime.'}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={isWebHid || previewingStock || (!status?.stockAsset && !overview?.controller)}
                onClick={() => void handlePreviewStock()}
              >
                <Eye size={14} aria-hidden="true" />
                <span>{previewingStock ? 'Loading…' : 'Preview stock'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={isWebHid || archivingStock || (!status?.stockAsset && !overview?.controller)}
                onClick={() => void handleArchiveStock()}
              >
                <DownloadSimple size={14} aria-hidden="true" />
                <span>
                  {archivingStock
                    ? 'Archiving…'
                    : status?.stockAsset?.archived
                      ? 'Verify archive'
                      : 'Archive stock'}
                </span>
              </button>
              <button
                type="button"
                className={`btn btn-sm hold-confirm-btn ${holdingRestore ? 'holding' : ''}`}
                style={{ marginInlineStart: 'auto' }}
                disabled={isWebHid || uploading || activeUpload || (!status?.stockAsset && !overview?.controller)}
                aria-label="Hold for 1.5 seconds to restore factory stock animation"
                title="Press and hold for 1.5s to overwrite display with factory animation"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  startRestoreHold();
                }}
                onPointerUp={cancelRestoreHold}
                onPointerLeave={cancelRestoreHold}
                onPointerCancel={cancelRestoreHold}
                onKeyDown={(e) => {
                  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                    e.preventDefault();
                    startRestoreHold();
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    cancelRestoreHold();
                  }
                }}
                onBlur={cancelRestoreHold}
              >
                <span className="hold-confirm-content">
                  <ArrowCounterClockwise size={14} aria-hidden="true" />
                  <span>{holdingRestore ? 'Hold to confirm…' : 'Hold to restore stock'}</span>
                </span>
                <span className="hold-confirm-fill" aria-hidden="true">
                  <ArrowCounterClockwise size={14} />
                  <span>{holdingRestore ? 'Hold to confirm…' : 'Hold to restore stock'}</span>
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Custom Media Dropzone & Encoding Controls */}
        <div className="studio-surface" style={{ gap: 18 }}>
          <div>
            <h2 className="studio-section-title">Custom image or GIF</h2>
            <p className="studio-section-sub">
              Upload a PNG, JPEG, or animated GIF to display on the controller screen
            </p>
          </div>

          <label
            className={`media-dropzone ${dragOver ? 'drag-over' : ''}`}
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
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileLoad(f);
              }}
            />
            <FilmStrip size={22} className="media-dropzone-icon" aria-hidden="true" />
            <span className="media-dropzone-title">
              {fileName ? fileName : 'Drop PNG, JPEG, or GIF here'}
            </span>
            <span className="setting-desc">Select to browse · Automatically fitted to 160×80</span>
          </label>

          <div className="setting-list">
            <div className="setting-row">
              <div className="setting-info">
                <label htmlFor={zoomId} className="setting-label">
                  Zoom
                </label>
                <span className="setting-desc">Crop magnification</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  id={zoomId}
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  style={rangeFillStyle(zoom, 1, 3)}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
                <span className="mono num slider-readout">{zoom.toFixed(2)}×</span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <label htmlFor={panXId} className="setting-label">
                  Pan horizontal
                </label>
                <span className="setting-desc">Horizontal framing offset</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  id={panXId}
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={panX}
                  style={rangeFillStyle(panX, -50, 50)}
                  onChange={(e) => setPanX(Number(e.target.value))}
                />
                <span className="mono num slider-readout">{panX > 0 ? `+${panX}` : panX}</span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <label htmlFor={panYId} className="setting-label">
                  Pan vertical
                </label>
                <span className="setting-desc">Vertical framing offset</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  id={panYId}
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={panY}
                  style={rangeFillStyle(panY, -50, 50)}
                  onChange={(e) => setPanY(Number(e.target.value))}
                />
                <span className="mono num slider-readout">{panY > 0 ? `+${panY}` : panY}</span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <label htmlFor={fpsId} className="setting-label">
                  Frame rate
                </label>
                <span className="setting-desc">Playback speed for animated GIFs</span>
              </div>
              <div className="field-slider-wrap">
                <input
                  id={fpsId}
                  type="range"
                  min={5}
                  max={30}
                  step={1}
                  value={fps}
                  style={rangeFillStyle(fps, 5, 30)}
                  onChange={(e) => setFps(Number(e.target.value))}
                />
                <span className="mono num slider-readout">{fps} FPS</span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <label htmlFor={maxFramesId} className="setting-label">
                  Max frames
                </label>
                <span className="setting-desc">
                  Up to ~{((maxFrames * BYTES_PER_FRAME) / 1024).toFixed(0)} KB
                </span>
              </div>
              <div className="field-slider-wrap">
                <input
                  id={maxFramesId}
                  type="range"
                  min={1}
                  max={150}
                  step={1}
                  value={maxFrames}
                  style={rangeFillStyle(maxFrames, 1, 150)}
                  onChange={(e) => setMaxFrames(Number(e.target.value))}
                />
                <span className="mono num slider-readout">{maxFrames}f</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              disabled={isWebHid || !imageBase64 || encodingPreview}
              onClick={() => void handleEncodePreview()}
            >
              <Eye size={14} aria-hidden="true" />
              <span>{encodingPreview ? 'Encoding…' : 'Encode preview'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isWebHid || !imageBase64 || uploading || activeUpload}
              onClick={() => void handleUploadCustom()}
            >
              <UploadSimple size={14} aria-hidden="true" />
              <span>{uploading ? 'Uploading…' : 'Upload to screen'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Official Screen Catalog Grid */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Official screen catalog</h2>
            <p className="studio-section-sub">
              Ready-to-use animations sized for the controller display
            </p>
          </div>
          <span className="chip">{status?.catalog.length ?? 0} presets</span>
        </div>

        {!status || status.catalog.length === 0 ? (
          <div className="studio-surface lcd-catalog-empty">
            <div className="setting-info">
              <span className="setting-label">
                {loadingStatus
                  ? 'Loading screen catalog…'
                  : isWebHid
                    ? 'Requires local companion'
                    : 'No catalog animations loaded'}
              </span>
              <span className="setting-desc">
                {loadingStatus
                  ? 'Fetching presets from Flydigi’s official screen catalog.'
                  : isWebHid
                    ? 'Browsing and uploading presets from Flydigi’s official screen catalog runs through the local companion.'
                    : 'Unable to load Flydigi’s screen catalog right now. Refresh to try again, or choose any PNG, JPEG, or GIF above.'}
              </span>
            </div>
            {!loadingStatus &&
              (isWebHid ? (
                onOpenCompanionSetup && (
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() =>
                      onOpenCompanionSetup(
                        'Browse and upload animations from Flydigi’s official screen catalog',
                      )
                    }
                  >
                    <span>Install companion</span>
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadSimple size={14} aria-hidden="true" />
                  <span>Choose custom media</span>
                </button>
              ))}
          </div>
        ) : (
          <div className="grid-4" style={{ gap: 16 }}>
            {status.catalog.map((entry) => (
              <div
                key={entry.id}
                className="studio-surface"
                style={{ padding: 0, overflow: 'hidden', gap: 0 }}
              >
                <div className="lcd-catalog-thumb">
                  {entry.previewDataUrl ? (
                    <img
                      src={entry.previewDataUrl}
                      alt={entry.name}
                      className="media-outline lcd-preview-img"
                    />
                  ) : (
                    <Monitor size={18} aria-hidden="true" style={{ color: 'var(--oled-screen-muted)' }} />
                  )}
                </div>
                <div className="lcd-catalog-body">
                  <div className="lcd-catalog-head">
                    <span className="lcd-catalog-name">{entry.name}</span>
                    <span className="chip" style={{ flexShrink: 0 }}>
                      {entry.category}
                    </span>
                  </div>
                  <div className="mono num lcd-meta-text">
                    {entry.frames > 1
                      ? `${entry.frames} frames · ${entry.fps} FPS`
                      : entry.category === 'GIF'
                        ? `Animated · ${entry.fps} FPS`
                        : 'Static · 160×80'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    style={{ marginTop: 'auto' }}
                    disabled={uploading || activeUpload}
                    onClick={() => void handleUploadCatalog(entry.id, entry.name)}
                  >
                    <UploadSimple size={14} aria-hidden="true" />
                    <span>Upload to screen</span>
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
