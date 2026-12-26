import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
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
        `${chip.label} image verification ${res.ok ? 'PASSED' : 'FAILED'} (${res.size} bytes).`,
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
      onToast('Select at least one firmware chip to verify or flash.', 'warn');
      return;
    }
    if (apply && !confirmed) {
      onToast('You must confirm the USB cable safety checkbox before live flashing.', 'warn');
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
          ? `Dry-run verification completed (Batch ${res.batchId}): ${res.status}`
          : `Verified flash batch ${res.batchId} finished: ${res.status}`,
        'ok',
      );
      if (!res.dryRun) {
        await onRefresh();
        await runCheck();
      }
    } catch (err) {
      onToast(
        `Firmware batch ${apply ? 'flash' : 'dry-run'} failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setFlashing(false);
    }
  };

  const isDryRun = checkData?.dryRun ?? overview?.dryRun ?? true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Safety Mode Banner */}
      {isDryRun ? (
        <div className="banner warn">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={16} />
            <div>
              <strong>DRY-RUN SAFE MODE ACTIVE</strong> — Daemon is running with{' '}
              <span className="mono">dryRun=true</span>. Firmware images, CRC16 checksums, and
              stage ordering are verified offline without writing to controller flash memory.
            </div>
          </div>
        </div>
      ) : (
        <div className="banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} />
            <div>
              <strong>LIVE FLASH ARMED</strong> — Daemon is running with{' '}
              <span className="mono">dryRun=false</span>. Executing a verified flash will write
              directly to controller / dongle flash memory. Keep USB wired and uninterrupted.
            </div>
          </div>
        </div>
      )}

      {/* Header & Dongle Version Check Bar */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <Cpu size={15} />
            <span className="panel-title">Multi-Chip Firmware Manager</span>
            <span className="panel-code">
              {checkData
                ? `${checkData.deviceModel} (${checkData.deviceCode})`
                : overview?.controller?.modelName || 'APEX 6 / GPA6'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`chip ${isDryRun ? 'chip-warn' : 'chip-err'}`}>
              {isDryRun ? 'DRY-RUN SAFE' : 'LIVE FLASH ARMED'}
            </span>
          </div>
        </div>

        <div
          className="panel-body tight"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <div className="field" style={{ width: 220 }}>
              <label className="field-hint">Optional Dongle Version (when unplugged)</label>
              <input
                type="text"
                className="mono"
                placeholder="e.g. 1.0.4.2"
                value={dongleVersion}
                onChange={(e) => setDongleVersion(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void runCheck()}
              disabled={checking}
            >
              <RefreshCw size={12} />
              {checking ? 'Checking Catalog…' : 'Check Firmware Updates'}
            </button>
          </div>

          <div className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
            Mandatory Stage Order: <strong>SI → RF → Screen → Main → Dongle</strong>
            {checkData?.checkedAt ? ` · Checked ${formatCheckedAt(checkData.checkedAt)}` : ''}
          </div>
        </div>
      </section>

      {/* Multi-Chip Firmware Matrix Table */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <Download size={14} />
            <span className="panel-title">Firmware Chip Matrix</span>
            <span className="panel-code">{sortedChips.length} MODULES</span>
          </div>
        </div>
        <div className="panel-body tight" style={{ overflowX: 'auto' }}>
          <table className="spec-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Chip / Module ID</th>
                <th>Current</th>
                <th>Latest Catalog</th>
                <th>Status</th>
                <th>Transport</th>
                <th>Changelog</th>
                <th>Offline Verify</th>
              </tr>
            </thead>
            <tbody>
              {sortedChips.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--ink-faint)' }}>
                    {checking
                      ? 'Querying firmware catalog…'
                      : 'Click "Check Firmware Updates" to inspect chip versions.'}
                  </td>
                </tr>
              ) : (
                sortedChips.map((chip) => {
                  const vr = verifyResults[chip.target];
                  const hasVersionData = Boolean(chip.currentVersion || chip.latestVersion);
                  const hasVerifiableImage = Boolean(chip.binUrl || chip.latestVersion);
                  const statusChipClass = !hasVersionData
                    ? 'chip-warn'
                    : chip.updateAvailable
                      ? 'chip-vermilion'
                      : 'chip-ok';
                  const statusLabel = !hasVersionData
                    ? 'NOT CONNECTED'
                    : chip.updateAvailable
                      ? 'UPDATE AVAILABLE'
                      : 'UP TO DATE';
                  return (
                    <tr key={chip.target}>
                      <td className="mono num" style={{ fontWeight: 700 }}>
                        #{chip.stageOrder}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{chip.label}</div>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                          {chip.target.toUpperCase()} · MOD 0x
                          {chip.chipModule.toString(16).padStart(2, '0').toUpperCase()}
                        </div>
                      </td>
                      <td className="mono num">{chip.currentVersion || '—'}</td>
                      <td className="mono num" style={{ fontWeight: 600 }}>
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
                      <td style={{ maxWidth: 260, fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {!hasVersionData
                          ? 'Connect 2.4G dongle or enter version above to query catalog'
                          : chip.changelog || '—'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleVerifyChip(chip)}
                            disabled={verifyingTarget === chip.target || !hasVerifiableImage}
                            title={
                              hasVerifiableImage
                                ? 'Download and verify firmware checksum offline'
                                : 'No catalog firmware image available for verification'
                            }
                          >
                            <CheckCircle2 size={12} />
                            {verifyingTarget === chip.target ? 'Verifying…' : 'Verify Image Offline'}
                          </button>
                          {vr && (
                            <span
                              className="mono"
                              style={{
                                fontSize: 10,
                                color: vr.ok ? 'var(--ok)' : 'var(--err)',
                              }}
                            >
                              {vr.ok ? 'OK' : 'FAIL'} · {vr.size}B
                              {vr.crc16 ? ` · CRC ${vr.crc16}` : ''}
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

      {/* Batch Flash Execution Panel */}
      <section className={`panel ${!isDryRun && confirmed ? 'armed' : ''}`}>
        <div className="panel-head">
          <div className="panel-head-left">
            <Zap size={14} />
            <span className="panel-title">Batch Flash Execution Panel</span>
            <span className="panel-code">AUTO-SORTED SAFE STAGE ORDER</span>
          </div>
          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
            {orderedSelectedChips.length} chip(s) selected
          </span>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Chip Selection Checkboxes */}
          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              Selectable Firmware Targets
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {sortedChips.map((chip) => {
                const checked = selectedTargets.includes(chip.target);
                return (
                  <label
                    key={chip.target}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 10px',
                      border: checked ? '1px solid var(--cobalt)' : '1px solid var(--rule)',
                      background: checked ? '#eff6ff' : 'var(--surface-subtle)',
                      borderRadius: 2,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTarget(chip.target)}
                    />
                    <span style={{ fontWeight: 600 }}>{chip.label}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      (#{chip.stageOrder})
                    </span>
                  </label>
                );
              })}
            </div>
            {orderedSelectedChips.length > 0 && (
              <div className="mono" style={{ marginTop: 8, fontSize: 11.5, color: 'var(--cobalt)' }}>
                Verified Execution Order:{' '}
                {orderedSelectedChips.map((c) => c.label).join(' → ')}
              </div>
            )}
          </div>

          {/* Automatic Pre-Flash RAM Backup Toggle */}
          <div className="field-row field-row-toggle" style={{ maxWidth: 640 }}>
            <div>
              <div className="field-label">Automatic Pre-Flash RAM Backup</div>
              <div className="field-hint">
                Captures RAM blocks 1/4/5/6 to local vault before flashing any chip (recommended).
              </div>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={autoBackup}
                onChange={(e) => setAutoBackup(e.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>

          {/* Explicit Safety Confirmation Checkbox */}
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '10px 12px',
              border: confirmed ? '1px solid var(--vermilion)' : '1px solid var(--rule)',
              background: confirmed ? '#fff3ee' : 'var(--surface-subtle)',
              borderRadius: 2,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>
              <strong>I confirm the controller is connected via reliable USB cable</strong> and
              will not be unplugged during flashing.
            </span>
          </label>

          {/* Action Buttons */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleBatchFlash(false)}
              disabled={flashing || orderedSelectedChips.length === 0}
            >
              <ShieldCheck size={14} />
              {flashing ? 'Running…' : 'Run Dry-Run Verification'}
            </button>
            <button
              type="button"
              className="btn btn-armed"
              onClick={() => void handleBatchFlash(true)}
              disabled={flashing || !confirmed || orderedSelectedChips.length === 0}
            >
              <Zap size={14} />
              {flashing ? 'Flashing…' : 'Execute Verified Flash'}
            </button>
          </div>

          {/* Active / Last Batch Execution Report */}
          {batchReport && (
            <div
              style={{
                border: '1px solid var(--rule)',
                borderRadius: 2,
                padding: 10,
                background: 'var(--surface-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                  Batch ID: {batchReport.batchId}
                </span>
                <span className={`chip ${batchReport.dryRun ? 'chip-warn' : 'chip-ok'}`}>
                  {batchReport.dryRun ? 'DRY-RUN' : 'LIVE FLASH'} · {batchReport.status.toUpperCase()}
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
