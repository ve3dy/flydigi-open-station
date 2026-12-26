import React, { useEffect, useState } from 'react';
import { ArrowsClockwise, Check, Copy, X } from '@phosphor-icons/react';

interface DaemonConnectModalProps {
  open: boolean;
  connecting: boolean;
  statusNote: string | null;
  onClose: () => void;
  onRetry: () => void;
}

const DAEMON_COMMAND = 'flydigi daemon --live';

export const DaemonConnectModal: React.FC<DaemonConnectModalProps> = ({
  open,
  connecting,
  statusNote,
  onClose,
  onRetry,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyCommand = () => {
    navigator.clipboard
      ?.writeText(DAEMON_COMMAND)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  return (
    <div className="connect-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="connect-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="connect-modal-head">
          <h2 id="connect-modal-title" className="connect-modal-title">
            Start local Flydigi daemon
          </h2>
          <button
            type="button"
            className="connect-modal-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className="connect-modal-body">
          Open Station talks to your controller and dock through the local Flydigi daemon on
          127.0.0.1:18757 so every browser and hardware feature works consistently.
        </p>

        <pre className="connect-modal-code mono">{DAEMON_COMMAND}</pre>

        {statusNote && (
          <p className="connect-modal-status" role="status">
            {statusNote}
          </p>
        )}

        <div className="connect-modal-actions">
          <button type="button" className="btn btn-accent" onClick={handleCopyCommand}>
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copied ? 'Command copied' : 'Copy command'}</span>
          </button>
          <button type="button" className="btn" disabled={connecting} onClick={onRetry}>
            <ArrowsClockwise size={15} aria-hidden="true" />
            <span>{connecting ? 'Checking…' : 'Retry'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
