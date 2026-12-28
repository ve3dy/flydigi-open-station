import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  DownloadSimple,
  Lightning,
  ShieldCheck,
  Warning,
} from '@phosphor-icons/react';
import { api, isWebHidOverview } from '../api/client';
import { CompanionPrompt } from '../components/CompanionPrompt';
import { FirmwareUpgradeGlyph, SettingRowGlyph } from '../components/FeatureGlyphs';
import { FlashMemoryGlyph } from '../components/HardwareGlyphs';
import type {
  CompanionUpdateStatus,
  ControllerCapabilities,
  FirmwareCheckResponse,
  FirmwareChipCheck,
  StationOverview,
} from '../types/api';

interface FirmwareViewProps {
  overview: StationOverview | null;
  capabilities?: ControllerCapabilities | null;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
  onRefresh: () => Promise<void>;
  onUpdatesCountChange?: (count: number) => void;
  onOpenCompanionSetup?: (reason?: string) => void;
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

function formatReleaseNote(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '--';
  const trimmed = raw.trim();
  const mainMatch = trimmed.match(/配合主控\s*([0-9.]+)\s*使用/);
  if (mainMatch) {
    return `Requires Main MCU ${mainMatch[1]}+`;
  }
  return trimmed;
}

export const FirmwareView: React.FC<FirmwareViewProps> = ({
  overview,
  capabilities,
  onToast,
  onRefresh,
  onUpdatesCountChange,
  onOpenCompanionSetup,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const protocolSupportsOta = capabilities ? capabilities.supportsOtaFlash : true;
  const supportsOtaFlash = !isWebHid && protocolSupportsOta;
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

  // Local companion auto-update state
  const [companionUpdate, setCompanionUpdate] = useState<CompanionUpdateStatus | null>(null);
  const [companionBusy, setCompanionBusy] = useState(false);

  // Deduplicate concurrent catalog fetches (e.g. React.StrictMode mount replay)
  const checkInFlightRef = React.useRef(false);
  const checkReqSeqRef = React.useRef(0);

  const runCheck = useCallback(
    async (explicitDongle?: string, notifyUser = false) => {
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
        const updatableChips = res.chips
          .filter((c) => c.updateAvailable)
          .sort((a, b) => a.stageOrder - b.stageOrder);
        setSelectedTargets(updatableChips.map((c) => c.target));
        onUpdatesCountChange?.(updatableChips.length);

        if (notifyUser) {
          if (isWebHid) {
            onToast(
              'Installed firmware versions refreshed · Install the local companion to check for official updates',
              'info',
            );
          } else if (updatableChips.length === 0) {
            onToast(`Firmware catalog checked · All ${res.chips.length} components up to date`, 'ok');
          } else if (updatableChips.length === 1) {
            const c = updatableChips[0];
            onToast(
              `1 update available · ${c.label} (${c.currentVersion || 'unknown'} → ${c.latestVersion || 'latest'})`,
              'info',
            );
          } else {
            onToast(
              `${updatableChips.length} firmware updates available (${updatableChips.map((c) => c.label).join(', ')})`,
              'info',
            );
          }
        }
      } catch (err) {
        if (reqId === checkReqSeqRef.current && notifyUser) {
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
    [dongleVersion, isWebHid, onToast, onUpdatesCountChange],
  );

  useEffect(() => {
    void runCheck(overview?.controller?.dongleVersion ?? '', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWebHid]);

  useEffect(() => {
    if (isWebHid || !overview?.daemonVersion) {
      setCompanionUpdate(null);
      return;
    }
    let cancelled = false;
    api
      .getCompanionUpdate()
      .then((st) => {
        if (!cancelled) setCompanionUpdate(st);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isWebHid, overview?.daemonVersion]);

  const handleCheckCompanionUpdate = async () => {
    setCompanionBusy(true);
    try {
      const st = await api.checkCompanionUpdate();
      setCompanionUpdate(st);
      if (st.error) {
        onToast(`Companion update check failed: ${st.error}`, 'err');
      } else if (st.updateAvailable && st.latestVersion) {
        onToast(`Companion v${st.latestVersion} is available`, 'info');
      } else {
        onToast(`Companion v${st.currentVersion} is up to date`, 'ok');
      }
    } catch (err) {
      onToast(
        `Companion update check failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setCompanionBusy(false);
    }
  };

  const handleToggleCompanionAutoUpdate = async () => {
    if (!companionUpdate) return;
    const next = !companionUpdate.autoUpdateEnabled;
    try {
      const st = await api.setCompanionAutoUpdate(next);
      setCompanionUpdate(st);
      onToast(
        next ? 'Automatic companion updates enabled' : 'Automatic companion updates paused',
        'ok',
      );
    } catch (err) {
      onToast(
        `Unable to save update setting: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    }
  };

  const handleApplyCompanionUpdate = async () => {
    setCompanionBusy(true);
    try {
      const st = await api.applyCompanionUpdate();
      setCompanionUpdate(st);
      const targetVer = st.latestVersion ?? 'latest';
      onToast(`Updating companion to v${targetVer} and restarting…`, 'info');
      // Wait for the companion daemon to restart and respond again.
      const deadline = Date.now() + 20_000;
      let reconnected = false;
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, 800));
        try {
          const nextSt = await api.getCompanionUpdate();
          if (nextSt.state !== 'restarting') {
            setCompanionUpdate(nextSt);
            reconnected = true;
            await onRefresh();
            onToast(`Companion updated to v${nextSt.currentVersion}`, 'ok');
            break;
          }
        } catch {
          // Daemon is mid-restart; keep polling until it comes back.
        }
      }
      if (!reconnected) {
        onToast('Companion is restarting. Refresh if it does not reconnect automatically.', 'warn');
      }
    } catch (err) {
      onToast(
        `Companion update failed: ${err instanceof Error ? err.message : String(err)}`,
        'err',
      );
    } finally {
      setCompanionBusy(false);
    }
  };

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
        `${chip.label} verification ${res.ok ? 'passed' : 'failed'} (${res.size.toLocaleString()} bytes)`,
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
      onToast('Select at least one component to verify or install', 'warn');
      return;
    }
    if (apply && !confirmed) {
      onToast('Confirm the USB cable safety checkbox before installing firmware', 'warn');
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
          ? `Offline verification complete (${res.status})`
          : `Firmware installation finished (${res.status})`,
        'ok',
      );
      if (!res.dryRun) {
        await onRefresh();
        await runCheck(undefined, false);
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Local Companion Auto-Update Section */}
      {!isWebHid && companionUpdate && (
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">
                Local companion · v{companionUpdate.currentVersion}
              </h2>
              <p className="studio-section-sub">
                {companionUpdate.checkedAt
                  ? `Last checked ${formatCheckedAt(companionUpdate.checkedAt)}`
                  : 'Checks GitHub Releases with SHA-256 verification'}
              </p>
            </div>

            <div className="inline-control-group">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleCheckCompanionUpdate()}
                disabled={companionBusy || companionUpdate.state === 'restarting'}
              >
                <ArrowsClockwise size={14} />
                <span>{companionBusy ? 'Checking…' : 'Check for updates'}</span>
              </button>
              {companionUpdate.updateAvailable && companionUpdate.canSelfUpdate && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleApplyCompanionUpdate()}
                  disabled={companionBusy || companionUpdate.state === 'restarting'}
                >
                  <DownloadSimple size={14} />
                  <span>
                    {companionUpdate.state === 'restarting'
                      ? 'Restarting…'
                      : `Update to v${companionUpdate.latestVersion}`}
                  </span>
                </button>
              )}
              {companionUpdate.updateAvailable &&
                !companionUpdate.canSelfUpdate &&
                (companionUpdate.downloadUrl || companionUpdate.releaseUrl) && (
                  <a
                    className="btn btn-primary btn-sm"
                    href={companionUpdate.downloadUrl ?? companionUpdate.releaseUrl ?? '#'}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <DownloadSimple size={14} />
                    <span>Download v{companionUpdate.latestVersion}</span>
                  </a>
                )}
            </div>
          </div>

          <div className="bezel-tray">
            <div
              className="studio-surface bezel-inner"
              style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 20px' }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <span
                  className={`status-inline ${
                    companionUpdate.error
                      ? 'err'
                      : companionUpdate.updateAvailable
                        ? 'warn'
                        : 'ok'
                  }`}
                >
                  {companionUpdate.error ? (
                    <Warning size={14} />
                  ) : companionUpdate.updateAvailable ? (
                    <FirmwareUpgradeGlyph size={14} />
                  ) : (
                    <CheckCircle size={14} />
                  )}
                  {companionUpdate.state === 'restarting'
                    ? 'Restarting companion into updated version…'
                    : companionUpdate.state === 'downloading'
                      ? 'Downloading verified release…'
                      : companionUpdate.state === 'verifying'
                        ? 'Verifying SHA-256 checksum…'
                        : companionUpdate.state === 'installing'
                          ? 'Replacing companion binaries…'
                          : companionUpdate.error
                            ? companionUpdate.error
                            : companionUpdate.updateAvailable && companionUpdate.latestVersion
                              ? `Update v${companionUpdate.latestVersion} available`
                              : companionUpdate.checkedAt
                                ? 'Up to date'
                                : 'Automatic updates ready'}
                </span>
                {!companionUpdate.canSelfUpdate && (
                  <span className="setting-desc">
                    Installed as a system package; download new releases to upgrade.
                  </span>
                )}
              </div>

              <div
                className="setting-list"
                style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 4 }}
              >
                <div className="setting-row toggle-row">
                  <div className="setting-lead">
                    <span className="setting-glyph">
                      <SettingRowGlyph kind="backup_shield" size={16} />
                    </span>
                    <div className="setting-info">
                      <span className="setting-label">Automatic companion updates</span>
                      <span className="setting-desc">
                        Download, verify, and install new companion releases automatically while no
                        firmware flash is running
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={companionUpdate.autoUpdateEnabled}
                    aria-label="Automatic companion updates"
                    className="switch"
                    disabled={!companionUpdate.canSelfUpdate}
                    onClick={() => void handleToggleCompanionAutoUpdate()}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Safety Mode Notice (only in local companion mode) */}
      {isWebHid ? null : isDryRun ? (
        <div className="banner warn">
          <ShieldCheck size={16} style={{ flexShrink: 0, color: 'var(--warn)' }} />
          <div>
            <strong>Dry-run safe mode active.</strong> Firmware images, checksums, and install
            order are verified offline without writing to device memory.
          </div>
        </div>
      ) : (
        <div className="banner err">
          <Warning size={16} style={{ flexShrink: 0, color: 'var(--err)' }} />
          <div>
            <strong>Live updates enabled.</strong> Installing firmware writes directly to your
            controller or receiver. Keep your USB cable connected throughout the update.
          </div>
        </div>
      )}

      {/* Chip Updates Section */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">
              Firmware updates
              {checkData?.deviceModel
                ? ` · ${checkData.deviceModel}`
                : overview?.controller?.modelName
                  ? ` · ${overview.controller.modelName}`
                  : ''}
            </h2>
            <p className="studio-section-sub">
              {checkData?.checkedAt
                ? `Last checked ${formatCheckedAt(checkData.checkedAt)}`
                : 'Official controller, display, and wireless receiver versions'}
            </p>
          </div>

          <div className="inline-control-group">
            {!isWebHid && (
              <>
                <label htmlFor="dongle-ver-input" className="inline-field-label">
                  2.4G dongle
                </label>
                <input
                  id="dongle-ver-input"
                  type="text"
                  className="mono"
                  placeholder="0.4.9.8"
                  value={dongleVersion}
                  onChange={(e) => setDongleVersion(e.target.value)}
                  style={{ width: 136 }}
                />
              </>
            )}
            <button
              type="button"
              className={`btn ${isWebHid ? '' : 'btn-primary '}btn-sm`}
              onClick={() => void runCheck(undefined, true)}
              disabled={checking}
            >
              <ArrowsClockwise size={14} />
              <span>
                {checking
                  ? 'Checking…'
                  : isWebHid
                    ? 'Refresh versions'
                    : 'Check for updates'}
              </span>
            </button>
          </div>
        </div>

        <div className="bezel-tray">
          <div className="studio-surface bezel-inner" style={{ padding: '12px 20px', overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Component</th>
                  <th>Installed</th>
                  {!isWebHid && <th>Latest</th>}
                  {!isWebHid && <th>Status</th>}
                  <th>Connection</th>
                  {!isWebHid && <th>Notes</th>}
                  {!isWebHid && <th style={{ textAlign: 'end' }}>Verify</th>}
                </tr>
              </thead>
              <tbody>
                {sortedChips.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isWebHid ? 4 : 8}
                      style={{ textAlign: 'center', color: 'var(--ink-faint)' }}
                    >
                      {checking
                        ? 'Checking firmware catalog…'
                        : overview?.controller?.connected
                          ? isWebHid
                            ? 'Select Refresh versions to read installed component versions'
                            : 'Select Check for updates to inspect installed component versions'
                          : 'Connect a Flydigi controller, then check for updates'}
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
                    const statusTone = !hasVersionData
                      ? 'warn'
                      : chip.updateAvailable
                        ? 'accent'
                        : 'ok';
                    const statusLabel = !hasVersionData
                      ? 'Not connected'
                      : chip.updateAvailable
                        ? 'Update available'
                        : 'Up to date';
                    return (
                      <tr key={chip.target}>
                        <td
                          className="mono num"
                          style={{ fontWeight: 500, color: 'var(--ink-muted)' }}
                        >
                          {chip.stageOrder}
                        </td>
                        <td style={{ fontWeight: 500, color: 'var(--ink)' }}>{chip.label}</td>
                        <td className="mono num">{chip.currentVersion || '--'}</td>
                        {!isWebHid && (
                          <td className="mono num" style={{ fontWeight: 500, color: 'var(--ink)' }}>
                            {chip.latestVersion || '--'}
                          </td>
                        )}
                        {!isWebHid && (
                          <td>
                            <span className={`status-inline ${statusTone}`}>
                              {statusTone === 'ok' ? (
                                <CheckCircle size={14} aria-hidden="true" />
                              ) : statusTone === 'warn' ? (
                                <Warning size={14} aria-hidden="true" />
                              ) : (
                                <FirmwareUpgradeGlyph size={15} />
                              )}
                              {statusLabel}
                            </span>
                          </td>
                        )}
                        <td>
                          <span className="meta-tag mono">
                            {chip.transportRequired === 'wired' ? 'Wired USB' : '2.4G wireless'}
                          </span>
                        </td>
                        {!isWebHid && (
                          <td style={{ maxWidth: 260, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                            {!hasVersionData
                              ? 'Connect 2.4G receiver or enter version above'
                              : formatReleaseNote(chip.changelog)}
                          </td>
                        )}
                        {!isWebHid && (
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
                                <CheckCircle size={14} />
                                <span>{verifyingTarget === chip.target ? 'Verifying…' : 'Verify'}</span>
                              </button>
                              {vr && (
                                <span className={`status-inline ${vr.ok ? 'ok' : 'err'} mono`} style={{ fontSize: 11.5 }}>
                                  {vr.ok ? 'Verified' : 'Failed'} · {(vr.size / 1024).toFixed(1)} KB
                                </span>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Install Updates Section (or Companion Upgrade Wizard prompt in WebHID mode) */}
      {isWebHid ? (
        <section className="studio-section">
          <CompanionPrompt
            variant="panel"
            title="Install the local companion for firmware updates"
            description="Browser WebHID reads your installed versions. Checking the official Flydigi catalog, verifying checksums, and flashing multi-chip OTA updates run through the local companion."
            showFullFeatures
            onInstallCompanion={() =>
              onOpenCompanionSetup?.(
                'Check official Flydigi firmware versions, verify checksums, and flash multi-chip updates',
              )
            }
          />
        </section>
      ) : (
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Install selected updates</h2>
            <p className="studio-section-sub">
              Components are automatically ordered in safe hardware sequence
            </p>
          </div>
          <span className="meta-tag mono num">{orderedSelectedChips.length} selected</span>
        </div>

        <div className="bezel-tray">
          <div
            className="studio-surface bezel-inner"
            style={{
              gap: 20,
              borderColor: !isDryRun && confirmed ? 'var(--accent-border)' : undefined,
            }}
          >
            {/* Target Selection Buttons */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="setting-label">Select components</span>
              {!protocolSupportsOta && (
                <div className="banner warn" role="status">
                  <Warning size={16} />
                  <span>
                    Live OTA firmware flashing is disabled for this controller generation ({capabilities?.protocol}) to
                    protect against flash bricking. Version inspection and offline verification remain available.
                  </span>
                </div>
              )}
              {sortedChips.length === 0 ? (
                <span className="setting-desc">
                  Connect a supported Flydigi controller and check for updates to choose components
                </span>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {sortedChips.map((chip) => {
                    const checked = selectedTargets.includes(chip.target);
                    return (
                      <button
                        key={chip.target}
                        type="button"
                        aria-pressed={checked}
                        className={`btn btn-sm ${checked ? 'btn-accent' : ''}`}
                        onClick={() => toggleTarget(chip.target)}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              )}
              {orderedSelectedChips.length > 0 && (
                <div className="setting-desc">
                  Install order:{' '}
                  <strong style={{ color: 'var(--ink)', fontWeight: 500 }}>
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
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <SettingRowGlyph kind="backup_shield" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Automatic pre-update backup</span>
                    <span className="setting-desc">
                      Save a full backup of your controller settings before installing updates
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoBackup}
                  aria-label="Automatic pre-update backup"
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
                padding: '12px 16px',
                border: confirmed ? '1px solid var(--err-border)' : '1px solid var(--border-subtle)',
                background: confirmed ? 'var(--err-soft)' : 'var(--bg-well)',
                borderRadius: 'var(--radius-sm)',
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
                <strong style={{ fontWeight: 500 }}>
                  I confirm the controller is connected via a reliable USB cable
                </strong>{' '}
                and will not be unplugged while firmware is installing.
              </span>
            </label>

            {/* Action Buttons */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                className="btn"
                onClick={() => void handleBatchFlash(false)}
                disabled={isWebHid || flashing || orderedSelectedChips.length === 0}
              >
                <ShieldCheck size={15} />
                <span>{flashing ? 'Verifying…' : 'Verify offline'}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleBatchFlash(true)}
                disabled={!supportsOtaFlash || flashing || !confirmed || orderedSelectedChips.length === 0}
              >
                <Lightning size={15} />
                <span>{flashing ? 'Installing…' : 'Install firmware'}</span>
              </button>
            </div>

            {/* Batch Execution Report */}
            {batchReport && (
              <div className="bench-well">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span className="mono" style={{ fontSize: 12, fontWeight: 500 }}>
                    Batch {batchReport.batchId}
                  </span>
                  <span className={`status-inline ${batchReport.dryRun ? 'warn' : 'ok'}`}>
                    <FlashMemoryGlyph tone={batchReport.dryRun ? 'warn' : 'ok'} size={14} />
                    {batchReport.dryRun ? 'Dry-run' : 'Installed'} · {batchReport.status}
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {batchReport.stages.map((st, idx) => (
                    <span key={`${st}-${idx}`} className="meta-tag mono">
                      {idx + 1}. {st}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
      )}
    </div>
  );
};
