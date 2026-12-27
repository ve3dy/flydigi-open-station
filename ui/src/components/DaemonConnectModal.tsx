import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsClockwise,
  CaretDown,
  Check,
  CheckCircle,
  Copy,
  Desktop,
  DownloadSimple,
  GameController,
  TerminalWindow,
  Usb,
  X,
} from '@phosphor-icons/react';
import { EASE_EXIT, EASE_OUT } from '../utils/springs';

type PlatformId = 'windows' | 'macos' | 'linux';
type WizardStep = 1 | 2 | 3;

interface DaemonConnectModalProps {
  open: boolean;
  connecting: boolean;
  daemonReachable: boolean;
  statusNote: string | null;
  onClose: () => void;
  onRetry: () => void;
  onAutoProbe: () => Promise<boolean>;
}

const RELEASE_BASE =
  'https://github.com/ve3dy/flydigi-open-station/releases/latest/download';
const RELEASES_PAGE =
  'https://github.com/ve3dy/flydigi-open-station/releases/latest';

interface PlatformMeta {
  id: PlatformId;
  label: string;
  primaryLabel: string;
  primaryMeta: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  terminalLabel: string;
  terminalCommand: string;
  launchSteps: string[];
  trustHint: string;
}

const PLATFORMS: Record<PlatformId, PlatformMeta> = {
  windows: {
    id: 'windows',
    label: 'Windows',
    primaryLabel: 'Download Windows Setup (.exe)',
    primaryMeta: 'Guided installer · Windows 10 & 11 (64-bit) · Auto-starts quietly',
    primaryHref: `${RELEASE_BASE}/Flydigi-Open-Station-Setup-x64.exe`,
    secondaryLabel: 'Portable single-file .exe (no install)',
    secondaryHref: `${RELEASE_BASE}/flydigi-windows-x64.exe`,
    terminalLabel: 'PowerShell one-line install',
    terminalCommand: 'irm https://openflydigi.pages.dev/install.ps1 | iex',
    launchSteps: [
      'Open Flydigi-Open-Station-Setup-x64.exe from your browser downloads.',
      'Click Next → Install → Finish. Keep "Start Flydigi companion" checked.',
      'Return to this tab — it connects automatically within seconds.',
    ],
    trustHint:
      'If Windows SmartScreen appears for the open-source binary, choose More info → Run anyway.',
  },
  macos: {
    id: 'macos',
    label: 'macOS',
    primaryLabel: 'Download for Apple Silicon (.dmg)',
    primaryMeta: 'macOS 12+ · M1 / M2 / M3 / M4 · Includes Flydigi Open Station.app',
    primaryHref: `${RELEASE_BASE}/Flydigi-Open-Station-macOS-arm64.dmg`,
    secondaryLabel: 'Download for Intel Mac (.dmg)',
    secondaryHref: `${RELEASE_BASE}/Flydigi-Open-Station-macOS-x64.dmg`,
    terminalLabel: 'Terminal one-line install (auto-start)',
    terminalCommand: 'curl -fsSL https://openflydigi.pages.dev/install.sh | sh',
    launchSteps: [
      'Open the downloaded .dmg and drag Flydigi Open Station into Applications.',
      'Launch Flydigi Open Station — it starts the background hardware bridge silently.',
      'Return to this tab — it connects automatically once running.',
    ],
    trustHint:
      'First launch on macOS: right-click the app and select Open if Gatekeeper asks to confirm.',
  },
  linux: {
    id: 'linux',
    label: 'Linux',
    primaryLabel: 'Download Debian / Ubuntu (.deb)',
    primaryMeta: 'x86_64 · Installs companion, USB udev rules, and background service',
    primaryHref: `${RELEASE_BASE}/flydigi-open-station-linux-x64.deb`,
    secondaryLabel: 'Portable archive (.tar.gz)',
    secondaryHref: `${RELEASE_BASE}/flydigi-linux-x64.tar.gz`,
    terminalLabel: 'Arch, Fedora, SteamOS & universal one-line setup',
    terminalCommand: 'curl -fsSL https://openflydigi.pages.dev/install.sh | sh',
    launchSteps: [
      'Install the .deb package (double-click in Software Center / Discover) or run the universal installer.',
      'Open Flydigi Open Station from your app menu, or run `flydigi setup` once to enable auto-start.',
      'If your controller was already plugged in, unplug and reconnect the USB cable once.',
    ],
    trustHint:
      'Linux requires udev USB permissions once — both the .deb package and `flydigi setup` configure them automatically.',
  },
};

function detectPlatform(): PlatformId {
  if (typeof navigator === 'undefined') return 'windows';
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = `${nav.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (raw.includes('mac') || raw.includes('darwin')) return 'macos';
  if (raw.includes('linux') || raw.includes('x11')) return 'linux';
  return 'windows';
}

const STEP_LABELS: Array<{ step: WizardStep; label: string }> = [
  { step: 1, label: 'Get companion' },
  { step: 2, label: 'Start it' },
  { step: 3, label: 'Plug in hardware' },
];

export const DaemonConnectModal: React.FC<DaemonConnectModalProps> = ({
  open,
  connecting,
  daemonReachable,
  statusNote,
  onClose,
  onRetry,
  onAutoProbe,
}) => {
  const [platform, setPlatform] = useState<PlatformId>(() => detectPlatform());
  const [step, setStep] = useState<WizardStep>(1);
  const [downloaded, setDownloaded] = useState(false);
  const [showTerminal, setShowTerminal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const probingRef = useRef(false);
  const reduceMotion = useReducedMotion();

  // Initialize starting step when modal opens
  useEffect(() => {
    if (!open) return;
    setStep(daemonReachable ? 3 : 1);
    setShowTerminal(false);
  }, [open, daemonReachable]);

  // Auto-advance straight to Step 3 the instant the companion comes online
  useEffect(() => {
    if (open && daemonReachable && step < 3) {
      setStep(3);
    }
  }, [open, daemonReachable, step]);

  // Escape key closes modal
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

  // Automatic background polling while wizard is open so users never have to mash Retry
  useEffect(() => {
    if (!open) return;
    let active = true;
    const tick = async () => {
      if (!active || probingRef.current || document.visibilityState !== 'visible') return;
      probingRef.current = true;
      try {
        await onAutoProbe();
      } finally {
        probingRef.current = false;
      }
    };
    const interval = window.setInterval(() => {
      void tick();
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [open, onAutoProbe]);

  const currentPlatform = PLATFORMS[platform];

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
      })
      .catch(() => {});
  };

  const handleDownloadClick = () => {
    setDownloaded(true);
    window.setTimeout(() => {
      setStep((prev) => (prev === 1 ? 2 : prev));
    }, 260);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="connect-modal-backdrop"
          role="presentation"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.18, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.14, ease: EASE_EXIT } }}
        >
          <motion.div
            className="connect-modal connect-wizard"
            role="dialog"
            aria-modal="true"
            aria-labelledby="connect-modal-title"
            onClick={(e) => e.stopPropagation()}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: { duration: 0.22, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.14, ease: EASE_EXIT } }
                : { opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14, ease: EASE_EXIT } }
            }
          >
            {/* Header */}
            <div className="connect-modal-head">
              <div className="connect-wizard-title-group">
                <h2 id="connect-modal-title" className="connect-modal-title">
                  Connect your Flydigi hardware
                </h2>
                <p className="connect-wizard-sub">
                  Quick one-time setup — works locally with no account or cloud.
                </p>
              </div>
              <button
                type="button"
                className="connect-modal-close"
                aria-label="Close setup wizard"
                onClick={onClose}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {/* 3-Step Visual Stepper */}
            <nav className="wizard-stepper" aria-label="Setup steps">
              {STEP_LABELS.map((item) => {
                const isDone =
                  (item.step === 1 && (daemonReachable || downloaded || step > 1)) ||
                  (item.step === 2 && daemonReachable);
                const isCurrent = step === item.step;
                return (
                  <button
                    key={item.step}
                    type="button"
                    className={`wizard-step-pill${isCurrent ? ' active' : ''}${isDone ? ' done' : ''}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    onClick={() => setStep(item.step)}
                  >
                    <span className="wizard-step-num" aria-hidden="true">
                      {isDone ? <Check size={11} weight="bold" /> : item.step}
                    </span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* OS Selector on Steps 1 & 2 */}
            {step !== 3 && (
              <div className="wizard-os-bar" role="tablist" aria-label="Operating system">
                {(['windows', 'macos', 'linux'] as PlatformId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={platform === id}
                    className={`wizard-os-tab${platform === id ? ' active' : ''}`}
                    onClick={() => setPlatform(id)}
                  >
                    <Desktop size={13} aria-hidden="true" />
                    <span>{PLATFORMS[id].label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Step 1: Download Companion */}
            {step === 1 && (
              <div className="wizard-panel">
                <p className="connect-modal-body">
                  Browsers cannot read Flydigi USB &amp; 2.4 GHz receivers directly without prompts.
                  Install the lightweight local companion once, and Open Station connects
                  automatically every time.
                </p>

                <a
                  className="wizard-download-card"
                  href={currentPlatform.primaryHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleDownloadClick}
                >
                  <span className="wizard-download-icon" aria-hidden="true">
                    <DownloadSimple size={20} weight="bold" />
                  </span>
                  <span className="wizard-download-text">
                    <span className="wizard-download-title">{currentPlatform.primaryLabel}</span>
                    <span className="wizard-download-meta">{currentPlatform.primaryMeta}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden="true" className="wizard-download-arrow" />
                </a>

                <div className="wizard-secondary-links">
                  <a
                    className="wizard-text-link"
                    href={currentPlatform.secondaryHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={handleDownloadClick}
                  >
                    {currentPlatform.secondaryLabel}
                  </a>
                  <span className="wizard-dot" aria-hidden="true">
                    ·
                  </span>
                  <a
                    className="wizard-text-link"
                    href={RELEASES_PAGE}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    All downloads
                  </a>
                </div>

                {platform === 'linux' && (
                  <div className="wizard-quick-cmd">
                    <div className="wizard-quick-cmd-head">
                      <span>Arch, Fedora, SteamOS &amp; other distros</span>
                      <button
                        type="button"
                        className="wizard-copy-chip"
                        onClick={() => handleCopy('linux-sh', currentPlatform.terminalCommand)}
                      >
                        {copiedId === 'linux-sh' ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <Copy size={12} aria-hidden="true" />
                        )}
                        <span>{copiedId === 'linux-sh' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <pre className="connect-modal-code mono">{currentPlatform.terminalCommand}</pre>
                  </div>
                )}

                <div className="wizard-footer-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setStep(2)}
                  >
                    <span>Already installed? Continue</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Launch Companion (Live Auto-Detect) */}
            {step === 2 && (
              <div className="wizard-panel">
                <ol className="wizard-checklist">
                  {currentPlatform.launchSteps.map((line, idx) => (
                    <li key={idx} className="wizard-checklist-item">
                      <span className="wizard-check-badge">{idx + 1}</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>

                <p className="wizard-hint">{currentPlatform.trustHint}</p>

                {/* Collapsible Terminal / Power User Drawer */}
                <div className="wizard-disclosure">
                  <button
                    type="button"
                    className="wizard-disclosure-trigger"
                    aria-expanded={showTerminal}
                    onClick={() => setShowTerminal((v) => !v)}
                  >
                    <TerminalWindow size={14} aria-hidden="true" />
                    <span>Prefer terminal or already have the CLI?</span>
                    <CaretDown
                      size={13}
                      aria-hidden="true"
                      className={`wizard-caret${showTerminal ? ' open' : ''}`}
                    />
                  </button>
                  {showTerminal && (
                    <div className="wizard-disclosure-body">
                      <div className="wizard-cmd-block">
                        <div className="wizard-quick-cmd-head">
                          <span>{currentPlatform.terminalLabel}</span>
                          <button
                            type="button"
                            className="wizard-copy-chip"
                            onClick={() => handleCopy('install', currentPlatform.terminalCommand)}
                          >
                            {copiedId === 'install' ? (
                              <Check size={12} aria-hidden="true" />
                            ) : (
                              <Copy size={12} aria-hidden="true" />
                            )}
                            <span>{copiedId === 'install' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <pre className="connect-modal-code mono">
                          {currentPlatform.terminalCommand}
                        </pre>
                      </div>

                      <div className="wizard-cmd-block">
                        <div className="wizard-quick-cmd-head">
                          <span>Start installed CLI manually</span>
                          <button
                            type="button"
                            className="wizard-copy-chip"
                            onClick={() => handleCopy('daemon', 'flydigi daemon --live')}
                          >
                            {copiedId === 'daemon' ? (
                              <Check size={12} aria-hidden="true" />
                            ) : (
                              <Copy size={12} aria-hidden="true" />
                            )}
                            <span>{copiedId === 'daemon' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <pre className="connect-modal-code mono">flydigi daemon --live</pre>
                      </div>
                    </div>
                  )}
                </div>

                <div className="wizard-footer-row">
                  <button type="button" className="btn btn-sm" onClick={() => setStep(1)}>
                    <ArrowLeft size={13} aria-hidden="true" />
                    <span>Back to downloads</span>
                  </button>
                  <button type="button" className="btn btn-sm" disabled={connecting} onClick={onRetry}>
                    <ArrowsClockwise size={13} aria-hidden="true" />
                    <span>{connecting ? 'Checking…' : 'Check now'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Plug In Controller or Dock */}
            {step === 3 && (
              <div className="wizard-panel">
                {daemonReachable ? (
                  <div className="wizard-connected-banner">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" />
                    <div>
                      <strong>Companion is running</strong>
                      <span>Connected to this computer on 127.0.0.1:18757</span>
                    </div>
                  </div>
                ) : (
                  <div className="wizard-waiting-banner">
                    <span>Companion isn&apos;t running yet.</span>
                    <button
                      type="button"
                      className="wizard-inline-btn"
                      onClick={() => setStep(1)}
                    >
                      Get companion
                    </button>
                  </div>
                )}

                <div className="wizard-hw-list">
                  <div className="wizard-hw-item">
                    <span className="wizard-hw-icon" aria-hidden="true">
                      <Usb size={16} />
                    </span>
                    <div>
                      <strong>Connect via USB-C or 2.4 GHz receiver</strong>
                      <span>
                        Supports Apex 3–6, Vader 2–5, Direwolf 1–4, Dune Fox, and CD2 Charging
                        Dock.
                      </span>
                    </div>
                  </div>
                  <div className="wizard-hw-item">
                    <span className="wizard-hw-icon" aria-hidden="true">
                      <GameController size={16} />
                    </span>
                    <div>
                      <strong>Use PC / Dongle mode on mode-switch models</strong>
                      <span>
                        On Apex 4, Vader 4/3, and Direwolf models, switch away from Switch (NS) or
                        Bluetooth mode.
                      </span>
                    </div>
                  </div>
                </div>

                {statusNote && !daemonReachable && (
                  <p className="connect-modal-status" role="status">
                    {statusNote}
                  </p>
                )}

                <div className="wizard-footer-row">
                  {!daemonReachable ? (
                    <button type="button" className="btn btn-sm" onClick={() => setStep(2)}>
                      <ArrowLeft size={13} aria-hidden="true" />
                      <span>Back</span>
                    </button>
                  ) : (
                    <span className="wizard-auto-note">Auto-detects as soon as you plug in</span>
                  )}
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    disabled={connecting}
                    onClick={onRetry}
                  >
                    <ArrowsClockwise size={14} aria-hidden="true" />
                    <span>{connecting ? 'Scanning…' : 'Scan hardware'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Always-visible live auto-detection footer strip */}
            <div className="wizard-live-strip" role="status" aria-live="polite">
              <span
                className={`wizard-live-dot${daemonReachable ? ' ok' : ''}`}
                aria-hidden="true"
              />
              <span>
                {daemonReachable
                  ? 'Companion active — listening for Flydigi controller or dock…'
                  : 'Listening automatically for Flydigi companion on this computer…'}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
