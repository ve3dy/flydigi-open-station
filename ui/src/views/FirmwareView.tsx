import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { FirmwareCheckResponse, FirmwareChipCheck, StationOverview } from '../types/api';

interface FirmwareViewProps {
  overview: StationOverview | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
}

interface VerifyOutcome {
  ok: boolean;
  size: number;
  crc16?: string;
  detail: string;
}

interface BatchFlashReport {
  batchId: string;
  dryRun: boolean;
  stages: string[];
  status: string;
}

function formatCheckedAt(raw: string): string {
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) {
    return raw.replace(/\.\d+(?=[Z+-]|$)/, '').replace('T', ' ');
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())} UTC`;
}

export const FirmwareView: React.FC<FirmwareViewProps> = ({ overview, onToast, onRefresh }) => {
  const [checkData, setCheckData] = useState<FirmwareCheckResponse | null>(null);
  const [dongleVersion, setDongleVersion] = useState<string>(
    overview?.controller?.dongleVersion ?? '',
  );
  const [checking, setChecking] = useState(false);

  const [verifyingTarget, setVerifyingTarget] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, VerifyOutcome>>({});

  // Batch Flash Panel state
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [autoBackup, setAutoBackup] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [batchReport, setBatchReport] = useState<BatchFlashReport | null>(null);

  // Deduplicate concurrent catalog fetches (e.g. React.StrictMode mount replay)
  const checkInFlightRef = React.useRef(false);
  const checkReqSeqRef = React.useRef(0);

  const runCheck = useCallback(
    async (explicitDongle?: string) => {
      if (checkInFlightRef.current) return;
      checkInFlightRef.current = true;
      const reqId = ++checkReqSeqRef.current;
      setChecking(true);
      try {
        const dv = (explicitDongle ?? dongleVersion).trim();
        const res = await api.checkFirmware(dv || undefined);
        if (reqId !== checkReqSeqRef.current) return;
        setCheckData(res);
        // Auto-select chips that have updates available
        const updatable = res.chips
          .filter((c) => c.updateAvailable)
          .sort((a, b) => a.stageOrder - b.stageOrder)
          .map((c) => c.target);
        setSelectedTargets(updatable);
      } catch (err) {
        if (reqId === checkReqSeqRef.current) {
          onToast(
            `Firmware check failed: ${err instanceof Error ? err.message : String(err)}`,
            'err',
          );
        }
      } finally {
        checkInFlightRef.current = false;
        if (reqId === checkReqSeqRef.current) {
          setChecking(false);
        }
      }
    },
    [dongleVersion, onToast],
  );

  useEffect(() => {
    void runCheck(overview?.controller?.dongleVersion ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sortedChips: FirmwareChipCheck[] = useMemo(() => {
    if (!checkData) return [];
    return [...checkData.chips].sort((a, b) => a.stageOrder - b.stageOrder);
  }, [checkData]);

  // Selected targets auto-sorted in mandatory safe stage order (SI -> RF -> Screen -> Main -> Dongle)
  const orderedSelectedChips = useMemo(() => {
    return sortedChips.filter((c) => selectedTargets.includes(c.target));
  }, [sortedChips, selectedTargets]);

  const toggleTarget = (target: string) => {
    setSelectedTargets((prev) =>
      prev.includes(target) ? prev.filter((t) => t !== target) : [...prev, target],
    );
  };

  const handleVerifyChip = async (chip: FirmwareChipCheck) => {
    setVerifyingTarget(chip.target);
    try {
      const res = await api.verifyFirmware(chip.target, chip.binUrl ?? undefined);
      setVerifyResults((prev) => ({ ...prev, [chip.target]: res }));
      onToast(
        `${chip.label} verification ${res.ok ? 'passed' : 'failed'} (${res.size.toLocaleString()} bytes).`,
        res.ok ? 'ok' : 'err',
      );
    } catch (err) {
      onToast(
        `Verify failed for ${chip.label}: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setVerifyingTarget(null);
    }
  };

  const handleBatchFlash = async (apply: boolean) => {
    const targets = orderedSelectedChips.map((c) => c.target);
    if (targets.length === 0) {
      onToast('Select at least one component to verify or install.', 'warn');
      return;
    }
    if (apply && !confirmed) {
      onToast('Please confirm the USB cable safety checkbox before installing firmware.', 'warn');
      return;
    }

    setFlashing(true);
    try {
      const res = await api.flashFirmware({
        targets,
        apply,
        confirm: apply ? confirmed : false,
        skipBackup: !autoBackup,
      });
      setBatchReport(res);
      onToast(
        res.dryRun
          ? `Offline verification complete (${res.status}).`
          : `Firmware installation finished (${res.status}).`,
        'ok',
      );
      if (!res.dryRun) {
        await onRefresh();
        await runCheck();
      }
    } catch (err) {
      onToast(
        `Firmware ${apply ? 'installation' : 'verification'} failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setFlashing(false);
    }
  };

  const isDryRun = checkData?.dryRun ?? overview?.dryRun ?? true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Clean Safety Mode Notice */}
      {isDryRun ? (
        <div className="banner warn">
          <ShieldCheck size={18} style={{ flexShrink: 0, color: 'var(--warn)' }} />
          <div>
            <strong>Dry-Run Safe Mode Active</strong> — Firmware images, checksums, and install
            order are verified offline without writing to device memory.
          </div>
        </div>
      ) : (
        <div className="banner err">
          <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--err)' }} />
          <div>
            <strong>Live Updates Enabled</strong> — Installing firmware writes directly to your
            controller or receiver. Keep your USB cable connected throughout the update.
          </div>
        </div>
      )}

      {/* Chip Updates Section */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">
              Firmware Updates
              {checkData?.deviceModel
                ? ` · ${checkData.deviceModel}`
                : overview?.controller?.modelName
                  ? ` · ${overview.controller.modelName}`
                  : ''}
            </h2>
            <p className="studio-section-sub">
              {checkData?.checkedAt
                ? `Last checked ${formatCheckedAt(checkData.checkedAt)}`
                : 'Check for official controller, display, and wireless receiver updates.'}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="mono"
              placeholder="Dongle version (optional)"
              value={dongleVersion}
              onChange={(e) => setDongleVersion(e.target.value)}
              style={{ width: 232 }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void runCheck()}
              disabled={checking}
            >
              <RefreshCw size={13} />
              {checking ? 'Checking…' : 'Check for Updates'}
            </button>
          </div>
        </div>

        <div className="studio-surface" style={{ padding: '16px 20px', overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Component</th>
                <th>Installed</th>
                <th>Latest</th>
                <th>Status</th>
                <th>Connection</th>
                <th>Notes</th>
                <th style={{ textAlign: 'end' }}>Verify</th>
              </tr>
            </thead>
            <tbody>
              {sortedChips.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--ink-faint)' }}>
                    {checking
                      ? 'Checking firmware catalog…'
                      : 'Click "Check for Updates" to inspect installed component versions.'}
                  </td>
                </tr>
              ) : (
                sortedChips.map((chip) => {
                  const vr = verifyResults[chip.target];
                  const isRealVer = (v?: string | null) =>
                    Boolean(
                      v &&
                        v.trim() &&
                        v.trim() !== '—' &&
                        v.trim() !== '-' &&
                        v.trim() !== '--',
                    );
                  const hasVersionData =
                    isRealVer(chip.currentVersion) || isRealVer(chip.latestVersion);
                  const hasVerifiableImage =
                    Boolean(chip.binUrl) || isRealVer(chip.latestVersion);
                  const statusChipClass = !hasVersionData
                    ? 'chip-warn'
                    : chip.updateAvailable
                      ? 'chip-cobalt'
                      : 'chip-ok';
                  const statusLabel = !hasVersionData
                    ? 'Not Connected'
                    : chip.updateAvailable
                      ? 'Update Available'
                      : 'Up to Date';
                  return (
                    <tr key={chip.target}>
                      <td
                        className="mono num"
                        style={{ fontWeight: 600, color: 'var(--ink-muted)' }}
                      >
                        {chip.stageOrder}
                      </td>
                      <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{chip.label}</td>
                      <td className="mono num">{chip.currentVersion || '—'}</td>
                      <td className="mono num" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        {chip.latestVersion || '—'}
                      </td>
                      <td>
                        <span className={`chip ${statusChipClass}`}>{statusLabel}</span>
                      </td>
                      <td>
                        <span
                          className={`chip ${chip.transportRequired === 'wired' ? 'chip-cobalt' : 'chip-warn'}`}
                        >
                          {chip.transportRequired === 'wired' ? 'Wired USB' : '2.4G Wireless'}
                        </span>
                      </td>
                      <td style={{ maxWidth: 260, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                        {!hasVersionData
                          ? 'Connect 2.4G receiver or enter its version above'
                          : chip.changelog || '—'}
                      </td>
                      <td style={{ textAlign: 'end' }}>
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-end',
                            gap: 4,
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleVerifyChip(chip)}
                            disabled={verifyingTarget === chip.target || !hasVerifiableImage}
                            title={
                              hasVerifiableImage
                                ? 'Download and verify firmware checksum offline'
                                : 'No firmware image available to verify'
                            }
                          >
                            <CheckCircle2 size={12} />
                            {verifyingTarget === chip.target ? 'Verifying…' : 'Verify'}
                          </button>
                          {vr && (
                            <span className={`chip ${vr.ok ? 'chip-ok' : 'chip-err'} mono`}>
                              {vr.ok ? 'Verified' : 'Failed'} · {(vr.size / 1024).toFixed(1)} KB
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Install Updates Section */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Install Selected Updates</h2>
            <p className="studio-section-sub">
              Components are automatically ordered in safe hardware sequence.
            </p>
          </div>
          <span className="chip">{orderedSelectedChips.length} Selected</span>
        </div>

        <div
          className="studio-surface"
          style={{
            gap: 20,
            borderColor: !isDryRun && confirmed ? 'var(--accent-border)' : undefined,
          }}
        >
          {/* Target Selection Pills */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="setting-label">Select Components</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {sortedChips.map((chip) => {
                const checked = selectedTargets.includes(chip.target);
                return (
                  <button
                    key={chip.target}
                    type="button"
                    className={`btn btn-sm ${checked ? 'btn-accent' : ''}`}
                    onClick={() => toggleTarget(chip.target)}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            {orderedSelectedChips.length > 0 && (
              <div className="setting-desc">
                Install order:{' '}
                <strong style={{ color: 'var(--ink)' }}>
                  {orderedSelectedChips.map((c) => c.label).join(' → ')}
                </strong>
              </div>
            )}
          </div>

          {/* Automatic Pre-Flash Backup Toggle */}
          <div
            className="setting-list"
            style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 4 }}
          >
            <div className="setting-row toggle-row">
              <div className="setting-info">
                <span className="setting-label">Automatic Pre-Update Backup</span>
                <span className="setting-desc">
                  Save a full backup of your controller settings before installing updates
                  (recommended).
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoBackup}
                aria-label="Automatic Pre-Update Backup"
                className="switch"
                onClick={() => setAutoBackup((v) => !v)}
              />
            </div>
          </div>

          {/* USB Cable Safety Confirmation Checkbox */}
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '14px 16px',
              border: confirmed ? '1px solid var(--err-border)' : '1px solid var(--border-subtle)',
              background: confirmed ? 'var(--err-soft)' : 'var(--bg-well)',
              borderRadius: 'var(--radius-md)',
              fontSize: 13,
              cursor: 'pointer',
              transition: 'border-color var(--t-fast), background var(--t-fast)',
            }}
          >
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              style={{ marginTop: 2, flexShrink: 0 }}
            />
            <span style={{ color: 'var(--ink)' }}>
              <strong>I confirm the controller is connected via a reliable USB cable</strong> and
              will not be unplugged while firmware is installing.
            </span>
          </label>

          {/* Action Pill Buttons */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="btn"
              onClick={() => void handleBatchFlash(false)}
              disabled={flashing || orderedSelectedChips.length === 0}
            >
              <ShieldCheck size={14} />
              {flashing ? 'Verifying…' : 'Verify Offline'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleBatchFlash(true)}
              disabled={flashing || !confirmed || orderedSelectedChips.length === 0}
            >
              <Zap size={14} />
              {flashing ? 'Installing…' : 'Install Firmware'}
            </button>
          </div>

          {/* Batch Execution Report */}
          {batchReport && (
            <div
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '14px 16px',
                background: 'var(--bg-well)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                  Batch {batchReport.batchId}
                </span>
                <span className={`chip ${batchReport.dryRun ? 'chip-warn' : 'chip-ok'}`}>
                  {batchReport.dryRun ? 'Dry-Run' : 'Installed'} · {batchReport.status}
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {batchReport.stages.map((st, idx) => (
                  <span key={`${st}-${idx}`} className="chip chip-ok mono">
                    {idx + 1}. {st}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
