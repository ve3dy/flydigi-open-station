import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowCounterClockwise,
  ArrowsClockwise,
  DownloadSimple,
  FileArrowUp,
  FloppyDisk,
  HardDrives,
  Plus,
  Trash,
  UploadSimple,
  Warning,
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

function formatCrcSummary(crc: BackupMeta['crcSummary']): string {
  const parts: string[] = [];
  if (crc.global) parts.push(`G:${crc.global}`);
  if (crc.lighting) parts.push(`L:${crc.lighting}`);
  if (crc.mapping) parts.push(`M:${crc.mapping}`);
  if (crc.motors) parts.push(`V:${crc.motors}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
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

  // Create profile form
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newTags, setNewTags] = useState('');

  // Import SS5 JSON
  const [importText, setImportText] = useState('');
  const [showImportPaste, setShowImportPaste] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Guarded reset
  const [resetScope, setResetScope] = useState<'slot' | 'all'>('slot');
  const [resetConfirmed, setResetConfirmed] = useState(false);

  // Snapshot label
  const [backupLabel, setBackupLabel] = useState('');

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

  const handleSaveToFlash = () =>
    void runAction('flash', async () => {
      if (!connected) {
        onToast('Controller offline — connect your controller to save to onboard memory.', 'warn');
        return;
      }
      const res = await api.saveToFlash();
      onToast(
        res.verified
          ? 'Saved active configuration to onboard flash memory.'
          : 'Saved to onboard flash memory (verification pending).',
        res.verified ? 'ok' : 'warn',
      );
      await onRefreshAll();
    });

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
        `Reset (${resetScope === 'all' ? 'Factory All Slots' : `Slot ${activeSlot + 1}`}) complete. Backup saved: ${res.backupId}`,
        'ok',
      );
      await Promise.all([loadList(), onRefreshAll()]);
    });

  const handleCreateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      onToast('Enter a profile name first.', 'warn');
      return;
    }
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

  const handleImportPaste = () =>
    void runAction('import-paste', async () => {
      if (!importText.trim()) {
        onToast('Paste a Space Station 5 profile JSON document first.', 'warn');
        return;
      }
      await importJsonPayload(importText);
    });

  const handleCaptureBackup = () =>
    void runAction('capture-backup', async () => {
      if (!connected) {
        onToast('Controller offline — connect hardware to capture a backup.', 'warn');
        return;
      }
      const res = await api.captureBackup(backupLabel.trim() || undefined);
      setBackupLabel('');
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
        `Restored "${backup.label}"${saveToFlash ? ' and saved to flash' : ''}.`,
        res.verified ? 'ok' : 'warn',
      );
      await onRefreshAll();
    });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Onboard Slots (1–4) */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Onboard Slots</h2>
            <p className="studio-section-sub">
              Switch between the 4 hardware memory slots stored directly on your controller
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!connected || busyAction !== null}
            onClick={handleSaveToFlash}
          >
            <FloppyDisk size={14} />
            {busyAction === 'flash' ? 'Saving…' : 'Save to Flash'}
          </button>
        </div>

        <div className="grid-4" style={{ gap: 14 }}>
          {[0, 1, 2, 3].map((slot) => {
            const isActive = activeSlot === slot;
            return (
              <button
                key={slot}
                type="button"
                className={`scene-card ${isActive ? 'active' : ''}`}
                disabled={!connected || busyAction !== null}
                onClick={() =>
                  void runAction(`slot:${slot}`, async () => {
                    await onSwitchSlot(slot);
                  })
                }
                style={{
                  padding: '16px 18px',
                  gap: 10,
                  cursor: connected ? 'pointer' : 'not-allowed',
                  opacity: connected ? 1 : 0.65,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    gap: 8,
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      color: isActive ? 'var(--accent-text)' : 'var(--ink-muted)',
                    }}
                  >
                    Slot {slot + 1}
                  </span>
                  {isActive && <span className="chip chip-cobalt">Active</span>}
                </div>
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: 'var(--ink)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    width: '100%',
                  }}
                >
                  {slotNames[slot] ?? `Slot ${slot + 1}`}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {isActive ? 'Loaded on controller' : 'Click to activate'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Local Profile Library */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Local Profile Library</h2>
            <p className="studio-section-sub">
              Save, organize, and import Space Station 5 compatible controller profiles
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyAction !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileArrowUp size={14} />
              Import SS5
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowImportPaste((v) => !v)}
            >
              Paste JSON
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={loading}
              onClick={() => void loadList(true)}
              aria-label="Refresh profiles"
            >
              <ArrowsClockwise size={14} />
            </button>
          </div>
        </div>

        <div className="studio-surface" style={{ gap: 18 }}>
          <form
            onSubmit={handleCreateProfile}
            style={{
              display: 'grid',
              gridTemplateColumns:
                'minmax(160px, 1.2fr) minmax(160px, 1.5fr) minmax(120px, 1fr) auto',
              gap: 10,
              alignItems: 'center',
            }}
          >
            <input
              type="text"
              placeholder="New profile name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              placeholder="Notes (optional)"
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
            />
            <input
              type="text"
              placeholder="Tags (comma-separated)"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busyAction !== null}>
              <Plus size={14} />
              {busyAction === 'create' ? 'Saving…' : 'Create from Live'}
            </button>
          </form>

          {showImportPaste && (
            <div
              style={{
                padding: 16,
                background: 'var(--bg-well)',
                border: '1px solid var(--accent-border)',
                borderRadius: 'var(--radius-md)',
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
                  gap: 10,
                }}
              >
                <span className="setting-label" style={{ fontSize: 13 }}>
                  Paste Space Station 5 Profile JSON
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowImportPaste(false)}
                >
                  Close
                </button>
              </div>
              <textarea
                rows={5}
                className="mono"
                style={{ width: '100%', fontSize: 12 }}
                placeholder='{"schema":"gpa6-pc-local-export","version":1,...}'
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyAction !== null}
                  onClick={handleImportPaste}
                >
                  <UploadSimple size={14} />
                  {busyAction === 'import-paste' ? 'Importing…' : 'Import JSON'}
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="setting-desc">Loading saved profiles…</div>
          ) : profiles.length === 0 ? (
            <div className="setting-desc">
              No saved profiles yet. Capture your current controller settings above or import an SS5
              JSON file.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Profile</th>
                    <th>Source</th>
                    <th>Includes</th>
                    <th>Updated</th>
                    <th style={{ textAlign: 'end' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{p.name}</div>
                        {p.notes && <div className="setting-desc">{p.notes}</div>}
                        {p.tags.length > 0 && (
                          <div style={{ display: 'flex', gap: 5, marginTop: 4, flexWrap: 'wrap' }}>
                            {p.tags.map((tag) => (
                              <span key={tag} className="chip">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className="chip chip-cobalt">{p.source}</span>
                      </td>
                      <td style={{ fontSize: 12.5 }}>
                        Controls{p.hasLighting ? ' · Lighting' : ''}
                        {p.hasMotors ? ' · Motors' : ''}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {new Date(p.updatedAt).toLocaleString()}
                      </td>
                      <td>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'flex-end',
                            gap: 6,
                            flexWrap: 'wrap',
                          }}
                        >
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
                            Apply &amp; Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => handleExportProfile(p)}
                            title="Export as Space Station 5 JSON"
                          >
                            <DownloadSimple size={14} />
                            Export
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => handleDeleteProfile(p)}
                            title="Delete profile"
                          >
                            <Trash size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Automatic Backups */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Automatic Backups</h2>
            <p className="studio-section-sub">
              Snapshots are captured automatically before applying profiles, resetting, or updating
              firmware
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="Snapshot label (optional)"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              style={{ width: 190 }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!connected || busyAction !== null}
              onClick={handleCaptureBackup}
            >
              <Archive size={14} />
              {busyAction === 'capture-backup' ? 'Capturing…' : 'Capture Snapshot'}
            </button>
          </div>
        </div>

        <div className="studio-surface" style={{ padding: '16px 20px', overflowX: 'auto' }}>
          {backups.length === 0 ? (
            <div className="setting-desc">
              No backups yet. Capture a snapshot above or make a change to create one automatically.
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Snapshot</th>
                  <th>Model</th>
                  <th>Checksums</th>
                  <th>Captured</th>
                  <th style={{ textAlign: 'end' }}>Restore</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{b.label}</div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                        {b.id}
                      </div>
                    </td>
                    <td className="mono">{b.deviceModel}</td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {formatCrcSummary(b.crcSummary)}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {new Date(b.createdAt).toLocaleString()}
                    </td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!connected || busyAction !== null}
                          onClick={() => handleRestoreBackup(b, false)}
                        >
                          <HardDrives size={14} />
                          Restore
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!connected || busyAction !== null}
                          onClick={() => handleRestoreBackup(b, true)}
                        >
                          Restore &amp; Save
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Guarded Factory Reset */}
      <section className="studio-section">
        <div className="studio-section-head">
          <div>
            <h2 className="studio-section-title">Factory Reset</h2>
            <p className="studio-section-sub">
              Restore a single slot or all onboard slots back to factory defaults. An automatic
              backup runs first.
            </p>
          </div>
        </div>

        <div className="studio-surface" style={{ gap: 16 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  color: 'var(--err)',
                }}
              >
                <Warning size={15} />
                Reset Scope
              </span>
              <div className="seg">
                <button
                  type="button"
                  className={`seg-btn ${resetScope === 'slot' ? 'active' : ''}`}
                  onClick={() => {
                    setResetScope('slot');
                    setResetConfirmed(false);
                  }}
                >
                  Active Slot ({activeSlot + 1})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${resetScope === 'all' ? 'active' : ''}`}
                  onClick={() => {
                    setResetScope('all');
                    setResetConfirmed(false);
                  }}
                >
                  All Onboard Slots
                </button>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-danger"
              disabled={!connected || !resetConfirmed || busyAction !== null}
              onClick={handleReset}
            >
              <ArrowCounterClockwise size={14} />
              {busyAction === 'reset'
                ? 'Resetting…'
                : resetScope === 'all'
                  ? 'Factory Reset All Slots'
                  : `Reset Slot ${activeSlot + 1}`}
            </button>
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              color: 'var(--ink-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={resetConfirmed}
              onChange={(e) => setResetConfirmed(e.target.checked)}
            />
            I understand this resets the selected onboard memory (an automatic backup is saved
            first).
          </label>
        </div>
      </section>
    </div>
  );
};
