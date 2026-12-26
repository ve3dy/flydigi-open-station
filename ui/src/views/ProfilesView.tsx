import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Download,
  FileUp,
  HardDrive,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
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

  // Guarded reset (0xAF)
  const [resetScope, setResetScope] = useState<'slot' | 'all'>('slot');
  const [resetConfirmed, setResetConfirmed] = useState(false);

  // Snapshot label
  const [backupLabel, setBackupLabel] = useState('');

  const connected = Boolean(overview?.controller?.connected);
  const slotNames = overview?.controller?.slotStatus.slotNames ?? ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'];

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listProfiles();
      setProfiles(res.profiles);
      setBackups(res.backups);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(`Failed to load profiles: ${msg}`, 'err');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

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
        onToast('Controller offline — cannot commit RAM to Flash (0xA7).', 'warn');
        return;
      }
      const res = await api.saveToFlash();
      const crcList = Object.entries(res.crc16)
        .map(([k, v]) => `${k}:${v}`)
        .join(' ');
      onToast(`Saved active RAM to Flash (0xA7)${crcList ? ` · ${crcList}` : ''}.`, res.verified ? 'ok' : 'warn');
      await onRefreshAll();
    });

  const handleReset = () =>
    void runAction('reset', async () => {
      if (!connected) {
        onToast('Controller offline — cannot send reset (0xAF).', 'warn');
        return;
      }
      if (!resetConfirmed) return;
      const res = await api.resetController(resetScope);
      setResetConfirmed(false);
      onToast(
        `Reset (${resetScope === 'all' ? 'Factory All Slots' : `Slot ${activeSlot + 1}`}) complete. Auto-backup: ${res.backupId}`,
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
      onToast(`Captured live controller state into profile "${trimmed}".`, 'ok');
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
        `Applied "${profile.name}"${saveToFlash ? ' + Flash' : ''} (backup ${res.backupId}).`,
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
      onToast(`Exported "${profile.name}" as Space Station 5 gpa6-pc-local-export v1 JSON.`, 'ok');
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
      onToast('Invalid JSON syntax — check Space Station 5 export payload.', 'err');
      return;
    }
    const res = await api.importProfile(parsed);
    onToast(`Imported SS5 profile "${res.name}" (${res.id}).`, 'ok');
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
        onToast('Paste a gpa6-pc-local-export JSON document first.', 'warn');
        return;
      }
      await importJsonPayload(importText);
    });

  const handleCaptureBackup = () =>
    void runAction('capture-backup', async () => {
      if (!connected) {
        onToast('Controller offline — cannot capture live RAM snapshot.', 'warn');
        return;
      }
      const res = await api.captureBackup(backupLabel.trim() || undefined);
      setBackupLabel('');
      onToast(`Captured live hardware RAM snapshot (${res.id}).`, 'ok');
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
        `Restored snapshot "${backup.label}"${saveToFlash ? ' + Flash' : ''}.`,
        res.verified ? 'ok' : 'warn',
      );
      await onRefreshAll();
    });

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <h2 className="panel-title">Onboard Hardware Slots (1–4)</h2>
            <span className="panel-code">FLASH 0xA7 · RESET 0xAF</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!connected || busyAction !== null}
              onClick={handleSaveToFlash}
            >
              <Save size={13} />
              {busyAction === 'flash' ? 'Committing…' : 'Save Active RAM to Flash (0xA7)'}
            </button>
          </div>
        </div>

        <div className="panel-body">
          <div className="grid-4">
            {[0, 1, 2, 3].map((slot) => {
              const isActive = activeSlot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={!connected || busyAction !== null}
                  onClick={() =>
                    void runAction(`slot:${slot}`, async () => {
                      await onSwitchSlot(slot);
                    })
                  }
                  style={{
                    appearance: 'none',
                    textAlign: 'left',
                    padding: '10px 12px',
                    background: isActive ? 'var(--cobalt-soft)' : 'var(--surface-subtle)',
                    border: `1px solid ${isActive ? 'var(--cobalt)' : 'var(--rule)'}`,
                    borderRadius: 'var(--radius-sm)',
                    boxShadow: isActive
                      ? 'inset 0 -3px 0 0 var(--cobalt), inset 0 -5px 0 0 #ffffff, inset 0 -6px 0 0 var(--cobalt)'
                      : 'none',
                    cursor: connected ? 'pointer' : 'not-allowed',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    color: 'var(--ink)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: isActive ? 'var(--cobalt)' : 'var(--ink-muted)' }}>
                      SLOT {slot + 1}
                    </span>
                    {isActive && <span className="chip chip-cobalt">ACTIVE</span>}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{slotNames[slot] ?? `Slot ${slot + 1}`}</div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                    {isActive ? 'Mounted in working RAM' : 'Click to switch active slot'}
                  </div>
                </button>
              );
            })}
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--rule-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--err)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <AlertTriangle size={13} />
                GUARDED RESET (0xAF)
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
                  Reset Active Slot ({activeSlot + 1})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${resetScope === 'all' ? 'active' : ''}`}
                  onClick={() => {
                    setResetScope('all');
                    setResetConfirmed(false);
                  }}
                >
                  Factory Reset All Slots
                </button>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-muted)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={resetConfirmed}
                  onChange={(e) => setResetConfirmed(e.target.checked)}
                />
                Confirm irreversible reset (auto-backup runs first)
              </label>
            </div>

            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!connected || !resetConfirmed || busyAction !== null}
              onClick={handleReset}
            >
              <RotateCcw size={13} />
              {busyAction === 'reset'
                ? 'Resetting…'
                : resetScope === 'all'
                  ? 'Factory Reset (0xAF)'
                  : `Reset Slot ${activeSlot + 1} (0xAF)`}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <h2 className="panel-title">Local Profile Library</h2>
            <span className="panel-code">GPA6-PC-LOCAL-EXPORT V1 · {profiles.length} SAVED</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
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
              <FileUp size={13} />
              Import SS5 File
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowImportPaste((v) => !v)}
            >
              Paste SS5 JSON
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void loadList()}
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <form
            onSubmit={handleCreateProfile}
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(160px, 1.2fr) minmax(160px, 1.5fr) minmax(120px, 1fr) auto',
              gap: 8,
              alignItems: 'center',
              padding: 10,
              background: 'var(--surface-subtle)',
              border: '1px solid var(--rule-subtle)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <input
              type="text"
              placeholder="New profile name (from live controller)"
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
              placeholder="Tags (comma-sep)"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busyAction !== null}>
              <Plus size={13} />
              {busyAction === 'create' ? 'Capturing…' : 'Create from Live'}
            </button>
          </form>

          {showImportPaste && (
            <div
              style={{
                padding: 10,
                background: 'var(--surface-subtle)',
                border: '1px solid var(--cobalt-border)',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--cobalt)' }}>
                  IMPORT SPACE STATION 5 (gpa6-pc-local-export v1) JSON
                </span>
                <button type="button" className="btn btn-sm" onClick={() => setShowImportPaste(false)}>
                  Close
                </button>
              </div>
              <textarea
                rows={5}
                className="mono"
                style={{ width: '100%', fontSize: 11 }}
                placeholder='{"schema":"gpa6-pc-local-export","version":1,...}'
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyAction !== null}
                  onClick={handleImportPaste}
                >
                  <Upload size={13} />
                  {busyAction === 'import-paste' ? 'Importing…' : 'Import JSON'}
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="field-hint">Loading local profile library…</div>
          ) : profiles.length === 0 ? (
            <div className="field-hint">No local profiles stored yet. Capture from the live controller or import an SS5 JSON file.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="spec-table">
                <thead>
                  <tr>
                    <th>Profile</th>
                    <th>Source</th>
                    <th>Blocks</th>
                    <th>Updated</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{p.name}</div>
                        {p.notes && <div className="field-hint">{p.notes}</div>}
                        {p.tags.length > 0 && (
                          <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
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
                      <td className="mono" style={{ fontSize: 11 }}>
                        XMUL{p.hasLighting ? ' · LGHT' : ''}
                        {p.hasMotors ? ' · VCM' : ''}
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {new Date(p.updatedAt).toLocaleString()}
                      </td>
                      <td>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5, flexWrap: 'wrap' }}>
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
                            Apply+Flash
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => handleExportProfile(p)}
                            title="Export Space Station 5 gpa6-pc-local-export v1 JSON"
                          >
                            <Download size={12} />
                            SS5 JSON
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => handleDeleteProfile(p)}
                            title="Delete profile"
                          >
                            <Trash2 size={12} />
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

      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <h2 className="panel-title">Automatic Hardware RAM Backups</h2>
            <span className="panel-code">{backups.length} SNAPSHOTS</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="text"
              placeholder="Snapshot label (optional)"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              style={{ width: 180 }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={!connected || busyAction !== null}
              onClick={handleCaptureBackup}
            >
              <Archive size={13} />
              {busyAction === 'capture-backup' ? 'Capturing…' : 'Capture Live RAM Snapshot Now'}
            </button>
          </div>
        </div>

        <div className="panel-body tight" style={{ overflowX: 'auto' }}>
          {backups.length === 0 ? (
            <div className="field-hint" style={{ padding: '6px 2px' }}>
              No RAM snapshots yet. Snapshots are captured automatically before profile apply, reset, or firmware flash.
            </div>
          ) : (
            <table className="spec-table">
              <thead>
                <tr>
                  <th>Snapshot Label</th>
                  <th>Model</th>
                  <th>CRC16 Register</th>
                  <th>Captured</th>
                  <th style={{ textAlign: 'right' }}>Restore</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.label}</div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                        {b.id}
                      </div>
                    </td>
                    <td className="mono">{b.deviceModel}</td>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {formatCrcSummary(b.crcSummary)}
                    </td>
                    <td className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {new Date(b.createdAt).toLocaleString()}
                    </td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!connected || busyAction !== null}
                          onClick={() => handleRestoreBackup(b, false)}
                        >
                          <HardDrive size={12} />
                          Restore Snapshot
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!connected || busyAction !== null}
                          onClick={() => handleRestoreBackup(b, true)}
                        >
                          Restore + Flash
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
    </>
  );
};
