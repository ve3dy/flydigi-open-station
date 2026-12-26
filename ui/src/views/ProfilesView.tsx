import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowCounterClockwise,
  ArrowsClockwise,
  CaretDown,
  ClipboardText,
  DownloadSimple,
  FileArrowUp,
  HardDrives,
  Plus,
  Stack,
  Trash,
  UploadSimple,
  Warning,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { BackupMeta, LocalProfileMeta, StationOverview } from '../types/api';

export type ToastFn = (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;

export interface ProfilesViewProps {
  overview: StationOverview | null;
  activeSlot: number;
  onSwitchSlot: (slot: number) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onToast: ToastFn;
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'flydigi-profile'
  );
}

/**
 * Parses standard ISO-8601 strings and compact backup timestamps like
 * "20261226T110919Z" without returning "Invalid Date".
 */
function parseTimestamp(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const compact = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (compact) {
    const iso = `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}Z`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const direct = new Date(trimmed);
  return Number.isNaN(direct.getTime()) ? null : direct;
}

function formatDateLabel(raw?: string | null, fallbackId?: string): string {
  let dt = parseTimestamp(raw);
  if (!dt && fallbackId) {
    const idPrefix = fallbackId.match(/^(\d{8}T\d{6}Z)/);
    if (idPrefix) dt = parseTimestamp(idPrefix[1]);
  }
  if (!dt) return 'Unknown time';
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBackupTitle(backup: BackupMeta): string {
  const raw = (backup.label || backup.id).replace(/\.json$/i, '');
  if (/pre-flash-batch/i.test(raw)) return 'Pre-flash automatic backup';
  if (/pre-apply/i.test(raw)) return 'Before profile apply';
  if (/pre-reset/i.test(raw)) return 'Before factory reset';
  if (/^\d{8}T\d{6}Z-/.test(raw)) {
    const cleaned = raw
      .replace(/^\d{8}T\d{6}Z-/, '')
      .replace(/^[a-z]\d+-/i, '')
      .replace(/-[0-9a-f]{6,12}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (cleaned) return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    return 'Automatic hardware snapshot';
  }
  return raw;
}

function formatCrcSummary(crc: BackupMeta['crcSummary']): string {
  const parts: string[] = [];
  if (crc.global) parts.push(`G:${crc.global}`);
  if (crc.lighting) parts.push(`L:${crc.lighting}`);
  if (crc.mapping) parts.push(`M:${crc.mapping}`);
  if (crc.motors) parts.push(`V:${crc.motors}`);
  return parts.length > 0 ? parts.join(' · ') : '';
}

export const ProfilesView: React.FC<ProfilesViewProps> = ({
  overview,
  activeSlot,
  onSwitchSlot,
  onRefreshAll,
  onToast,
}) => {
  const [profiles, setProfiles] = useState<LocalProfileMeta[]>([]);
  const [backups, setBackups] = useState<BackupMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Collapsible Save Profile composer
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newTags, setNewTags] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  // Import SS5 JSON
  const [importText, setImportText] = useState('');
  const [showImportPaste, setShowImportPaste] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Guarded reset
  const [resetScope, setResetScope] = useState<'slot' | 'all'>('slot');
  const [resetConfirmed, setResetConfirmed] = useState(false);

  const connected = Boolean(overview?.controller?.connected);
  const slotNames = overview?.controller?.slotStatus.slotNames ?? [
    'Slot 1',
    'Slot 2',
    'Slot 3',
    'Slot 4',
  ];

  const loadList = useCallback(
    async (notify = false) => {
      setLoading(true);
      try {
        const res = await api.listProfiles();
        setProfiles(res.profiles);
        setBackups(res.backups);
        if (notify) {
          onToast('Profiles and backups refreshed', 'info');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onToast(`Failed to load profiles: ${msg}`, 'err');
      } finally {
        setLoading(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(msg, 'err');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = () =>
    void runAction('reset', async () => {
      if (!connected) {
        onToast('Controller offline — connect your controller to reset.', 'warn');
        return;
      }
      if (!resetConfirmed) return;
      const res = await api.resetController(resetScope);
      setResetConfirmed(false);
      onToast(
        `Reset (${resetScope === 'all' ? 'All Slots' : `Slot ${activeSlot + 1}`}) complete. Backup saved: ${res.backupId}`,
        'ok',
      );
      await Promise.all([loadList(), onRefreshAll()]);
    });

  const handleCreateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setNameError('Enter a name for this profile.');
      nameInputRef.current?.focus();
      return;
    }
    setNameError(null);
    void runAction('create', async () => {
      const tags = newTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await api.createProfile({
        name: trimmed,
        notes: newNotes.trim() || undefined,
        tags: tags.length > 0 ? tags : undefined,
        captureFromDevice: true,
      });
      setNewName('');
      setNewNotes('');
      setNewTags('');
      setShowCreateForm(false);
      onToast(`Saved current controller settings as "${trimmed}".`, 'ok');
      await loadList();
    });
  };

  const handleApplyProfile = (profile: LocalProfileMeta, saveToFlash: boolean) =>
    void runAction(`apply:${profile.id}`, async () => {
      if (!connected) {
        onToast('Controller offline — connect hardware to apply profile.', 'warn');
        return;
      }
      const res = await api.applyProfile(profile.id, saveToFlash);
      onToast(
        `Applied "${profile.name}"${saveToFlash ? ' and saved to flash' : ''} (backup ${res.backupId}).`,
        res.verified ? 'ok' : 'warn',
      );
      await Promise.all([loadList(), onRefreshAll()]);
    });

  const handleExportProfile = (profile: LocalProfileMeta) =>
    void runAction(`export:${profile.id}`, async () => {
      const payload = await api.exportProfile(profile.id);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugify(profile.name)}.gpa6-export.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(`Exported "${profile.name}" as Space Station 5 JSON.`, 'ok');
    });

  const handleDeleteProfile = (profile: LocalProfileMeta) =>
    void runAction(`delete:${profile.id}`, async () => {
      await api.deleteProfile(profile.id);
      onToast(`Deleted profile "${profile.name}".`, 'info');
      await loadList();
    });

  const importJsonPayload = async (raw: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      onToast('Invalid JSON syntax — check the exported profile file.', 'err');
      return;
    }
    const res = await api.importProfile(parsed);
    onToast(`Imported profile "${res.name}".`, 'ok');
    setImportText('');
    setShowImportPaste(false);
    await loadList();
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void runAction('import-file', async () => {
      const text = await file.text();
      await importJsonPayload(text);
    });
  };

  const handleImportPaste = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction('import-paste', async () => {
      if (!importText.trim()) {
        onToast('Paste a Space Station 5 profile JSON document first.', 'warn');
        return;
      }
      await importJsonPayload(importText);
    });
  };

  const handleCaptureBackup = () =>
    void runAction('capture-backup', async () => {
      if (!connected) {
        onToast('Controller offline — connect hardware to capture a backup.', 'warn');
        return;
      }
      const res = await api.captureBackup();
      onToast(`Captured live configuration snapshot (${res.id}).`, 'ok');
      await loadList();
    });

  const handleRestoreBackup = (backup: BackupMeta, saveToFlash: boolean) =>
    void runAction(`restore:${backup.id}`, async () => {
      if (!connected) {
        onToast('Controller offline — connect hardware to restore snapshot.', 'warn');
        return;
      }
      const res = await api.restoreBackup(backup.id, saveToFlash);
      onToast(
        `Restored "${formatBackupTitle(backup)}"${saveToFlash ? ' and saved to flash' : ''}.`,
        res.verified ? 'ok' : 'warn',
      );
      await onRefreshAll();
    });

  return (
    <div className="calm-stack">
      {/* 1. Onboard Hardware Slots (P1–P4) */}
      <section className="studio-section" aria-labelledby="onboard-slots-heading">
        <div className="studio-section-head">
          <div>
            <h2 id="onboard-slots-heading" className="studio-section-title">
              Onboard memory
            </h2>
            <p className="studio-section-sub">
              4 profiles stored directly on the controller
            </p>
          </div>
          {!connected && (
            <span className="status-inline">Connect controller to switch slots</span>
          )}
        </div>

        <div className="slot-card-grid" role="group" aria-label="Onboard controller slots">
          {[0, 1, 2, 3].map((slot) => {
            const isActive = activeSlot === slot;
            const customName = slotNames[slot];
            const displayName =
              customName && customName.trim() && customName.trim() !== `Slot ${slot + 1}`
                ? customName.trim()
                : `Slot ${slot + 1}`;
            return (
              <button
                key={slot}
                type="button"
                aria-pressed={isActive}
                className={`slot-card ${isActive ? 'active' : ''}`}
                disabled={!connected || busyAction !== null}
                onClick={() =>
                  void runAction(`slot:${slot}`, async () => {
                    await onSwitchSlot(slot);
                  })
                }
              >
                <div className="slot-card-top">
                  <span className="slot-keycap mono">P{slot + 1}</span>
                  {isActive && <span className="chip chip-cobalt">Active</span>}
                </div>
                <div className="slot-card-name">{displayName}</div>
                <div className="slot-card-meta">
                  {isActive ? 'Loaded now' : 'Switch slot'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Local Profile Library */}
      <section className="studio-section" aria-labelledby="profile-library-heading">
        <div className="studio-section-head">
          <div>
            <h2 id="profile-library-heading" className="studio-section-title">
              Saved profiles
            </h2>
            <p className="studio-section-sub">
              Store presets on this PC or import Space Station 5 JSON files
            </p>
          </div>
          <div className="inline-control-group">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              aria-label="Import Space Station 5 JSON file"
              onChange={handleImportFile}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm btn-icon-start"
              aria-expanded={showCreateForm}
              onClick={() => {
                setShowCreateForm((v) => !v);
                setShowImportPaste(false);
                setNameError(null);
              }}
            >
              {showCreateForm ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
              <span>{showCreateForm ? 'Cancel' : 'Save current'}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-icon-start"
              disabled={busyAction !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileArrowUp size={14} aria-hidden="true" />
              <span>Import file</span>
            </button>
            <button
              type="button"
              className="btn btn-icon-pill"
              aria-expanded={showImportPaste}
              aria-label="Paste profile JSON"
              title="Paste profile JSON"
              onClick={() => {
                setShowImportPaste((v) => !v);
                setShowCreateForm(false);
              }}
            >
              <ClipboardText size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-icon-pill"
              disabled={loading}
              onClick={() => void loadList(true)}
              aria-label="Refresh profiles"
              title="Refresh profiles"
            >
              <ArrowsClockwise size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="studio-surface">
          {showCreateForm && (
            <form className="inline-drawer-form" onSubmit={handleCreateProfile} noValidate>
              <div className="form-grid-3">
                <div className="form-field">
                  <label htmlFor="profile-name-input" className="field-label">
                    Profile name
                  </label>
                  <input
                    ref={nameInputRef}
                    id="profile-name-input"
                    name="profileName"
                    type="text"
                    required
                    aria-invalid={Boolean(nameError)}
                    aria-describedby={nameError ? 'profile-name-error' : undefined}
                    placeholder="e.g. FPS Competitive"
                    value={newName}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      if (nameError) setNameError(null);
                    }}
                  />
                  {nameError && (
                    <span id="profile-name-error" className="field-error" role="alert">
                      {nameError}
                    </span>
                  )}
                </div>

                <div className="form-field">
                  <label htmlFor="profile-notes-input" className="field-label">
                    Notes <span className="field-opt">(optional)</span>
                  </label>
                  <input
                    id="profile-notes-input"
                    name="profileNotes"
                    type="text"
                    placeholder="Deadzones, paddles, curve..."
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="profile-tags-input" className="field-label">
                    Tags <span className="field-opt">(optional)</span>
                  </label>
                  <input
                    id="profile-tags-input"
                    name="profileTags"
                    type="text"
                    placeholder="fps, gyro, paddles"
                    value={newTags}
                    onChange={(e) => setNewTags(e.target.value)}
                  />
                </div>
              </div>

              <div className="inline-drawer-foot">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setShowCreateForm(false);
                    setNameError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busyAction !== null}>
                  {busyAction === 'create' ? 'Saving…' : 'Save snapshot to library'}
                </button>
              </div>
            </form>
          )}

          {showImportPaste && (
            <form className="inline-drawer-form" onSubmit={handleImportPaste}>
              <div className="form-field">
                <label htmlFor="import-json-textarea" className="field-label">
                  Paste Space Station 5 profile JSON
                </label>
                <textarea
                  id="import-json-textarea"
                  rows={4}
                  className="mono"
                  placeholder='{"schema":"gpa6-pc-local-export","version":1,...}'
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />
              </div>
              <div className="inline-drawer-foot">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowImportPaste(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm btn-icon-start"
                  disabled={busyAction !== null}
                >
                  <UploadSimple size={14} aria-hidden="true" />
                  <span>{busyAction === 'import-paste' ? 'Importing…' : 'Import JSON'}</span>
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="setting-desc">Loading saved profiles…</div>
          ) : profiles.length === 0 ? (
            <div className="empty-inline">
              <span className="empty-inline-icon" aria-hidden="true">
                <Stack size={20} />
              </span>
              <div className="empty-inline-copy">
                <div className="setting-label">No local profiles yet</div>
                <div className="setting-desc">
                  Save your active slot as a reusable preset or import an existing Space Station 5 file.
                </div>
              </div>
            </div>
          ) : (
            <div className="record-list">
              {profiles.map((p) => (
                <div key={p.id} className="record-row">
                  <div className="record-main">
                    <div className="record-title-line">
                      <span className="record-title">{p.name}</span>
                      <span className="meta-tag">{p.source}</span>
                      {p.tags.map((tag) => (
                        <span key={tag} className="meta-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="record-meta">
                      {p.notes ? `${p.notes} · ` : ''}
                      Controls{p.hasLighting ? ', Lighting' : ''}
                      {p.hasMotors ? ', Motors' : ''} · Updated {formatDateLabel(p.updatedAt)}
                    </div>
                  </div>
                  <div className="record-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!connected || busyAction !== null}
                      onClick={() => handleApplyProfile(p, false)}
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!connected || busyAction !== null}
                      onClick={() => handleApplyProfile(p, true)}
                    >
                      Apply &amp; flash
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon-pill"
                      disabled={busyAction !== null}
                      onClick={() => handleExportProfile(p)}
                      aria-label={`Export ${p.name} as JSON`}
                      title="Export JSON"
                    >
                      <DownloadSimple size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-icon-pill"
                      disabled={busyAction !== null}
                      onClick={() => handleDeleteProfile(p)}
                      aria-label={`Delete ${p.name}`}
                      title="Delete profile"
                    >
                      <Trash size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. Automatic Safety Backups */}
      <section className="studio-section" aria-labelledby="backups-heading">
        <div className="studio-section-head">
          <div>
            <h2 id="backups-heading" className="studio-section-title">
              Automatic backups
            </h2>
            <p className="studio-section-sub">
              Created automatically before flashing, resetting, or applying profiles
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-icon-start"
            disabled={!connected || busyAction !== null}
            onClick={handleCaptureBackup}
          >
            <Archive size={14} aria-hidden="true" />
            <span>{busyAction === 'capture-backup' ? 'Capturing…' : 'Capture backup'}</span>
          </button>
        </div>

        <div className="studio-surface">
          {backups.length === 0 ? (
            <div className="setting-desc">
              No backups yet. One is captured automatically before any hardware write.
            </div>
          ) : (
            <div className="record-list">
              {backups.map((b) => {
                const crc = formatCrcSummary(b.crcSummary);
                return (
                  <div key={b.id} className="record-row">
                    <div className="record-main">
                      <div className="record-title-line">
                        <span className="record-title">{formatBackupTitle(b)}</span>
                        <span className="meta-tag">{b.deviceModel}</span>
                      </div>
                      <div className="record-meta">
                        <span>{formatDateLabel(b.createdAt, b.id)}</span>
                        {crc && <span className="mono">{crc}</span>}
                      </div>
                    </div>
                    <div className="record-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-icon-start"
                        disabled={!connected || busyAction !== null}
                        onClick={() => handleRestoreBackup(b, false)}
                      >
                        <HardDrives size={14} aria-hidden="true" />
                        <span>Restore</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!connected || busyAction !== null}
                        onClick={() => handleRestoreBackup(b, true)}
                      >
                        Restore &amp; flash
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 4. Factory Reset (Collapsed by default so destructive actions don't clutter everyday work) */}
      <details className="disclosure-card danger">
        <summary className="disclosure-summary">
          <span className="disclosure-summary-left">
            <Warning size={16} aria-hidden="true" className="disclosure-warn-icon" />
            <span>
              <span className="setting-label">Factory reset onboard memory</span>
              <span className="disclosure-sub">
                Restore one slot or all 4 slots to factory defaults (automatic backup runs first)
              </span>
            </span>
          </span>
          <CaretDown size={16} aria-hidden="true" className="disclosure-caret" />
        </summary>

        <div className="disclosure-body">
          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Reset scope</span>
              <span className="setting-desc">Choose whether to reset only the active slot or all 4</span>
            </div>
            <div className="seg" role="group" aria-label="Reset scope">
              <button
                type="button"
                aria-pressed={resetScope === 'slot'}
                className={`seg-btn ${resetScope === 'slot' ? 'active' : ''}`}
                onClick={() => {
                  setResetScope('slot');
                  setResetConfirmed(false);
                }}
              >
                Slot {activeSlot + 1} only
              </button>
              <button
                type="button"
                aria-pressed={resetScope === 'all'}
                className={`seg-btn ${resetScope === 'all' ? 'active' : ''}`}
                onClick={() => {
                  setResetScope('all');
                  setResetConfirmed(false);
                }}
              >
                All 4 slots
              </button>
            </div>
          </div>

          <div className="reset-confirm-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={resetConfirmed}
                onChange={(e) => setResetConfirmed(e.target.checked)}
              />
              <span>
                I understand this resets the selected onboard memory after saving an automatic backup.
              </span>
            </label>

            <button
              type="button"
              className="btn btn-danger btn-sm btn-icon-start"
              disabled={!connected || !resetConfirmed || busyAction !== null}
              onClick={handleReset}
            >
              <ArrowCounterClockwise size={14} aria-hidden="true" />
              <span>
                {busyAction === 'reset'
                  ? 'Resetting…'
                  : resetScope === 'all'
                    ? 'Reset all slots'
                    : `Reset slot ${activeSlot + 1}`}
              </span>
            </button>
          </div>
        </div>
      </details>
    </div>
  );
};
