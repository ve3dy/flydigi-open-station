import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsClockwise,
  Check,
  CheckCircle,
  Copy,
  Desktop,
  DownloadSimple,
  GameController,
  Usb,
  X,
} from '@phosphor-icons/react';
import { StationLogo } from './StationLogo';
import { EASE_EXIT, EASE_OUT } from '../utils/springs';
import { isWebHidSupported } from '../webhid/types';

type PlatformId = 'windows' | 'macos' | 'linux';
type LinuxMode = 'deb' | 'universal';
type MacArch = 'arm64' | 'x64';
type WizardStage = 'webhid' | 'intro' | 'download' | 'launch' | 'hardware';

interface DaemonConnectModalProps {
  open: boolean;
  connecting: boolean;
  daemonReachable: boolean;
  alreadyConnectedWebHid?: boolean;
  initialStage?: 'auto' | 'download';
  upgradeReason?: string | null;
  statusNote: string | null;
  onClose: () => void;
  onConnectWebHid: () => Promise<void>;
  onRetry: () => void;
  onAutoProbe: () => Promise<boolean>;
}

const RELEASE_BASE =
  'https://github.com/ve3dy/flydigi-open-station/releases/latest/download';

function detectPlatform(): PlatformId {
  if (typeof navigator === 'undefined') return 'windows';
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = `${nav.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();
  if (raw.includes('mac') || raw.includes('darwin')) return 'macos';
  if (raw.includes('linux') || raw.includes('x11')) return 'linux';
  return 'windows';
}

const COMPANION_STEPS: Array<{ id: Extract<WizardStage, 'download' | 'launch' | 'hardware'>; label: string }> = [
  { id: 'download', label: 'Install' },
  { id: 'launch', label: 'Start' },
  { id: 'hardware', label: 'Connect' },
];

export const DaemonConnectModal: React.FC<DaemonConnectModalProps> = ({
  open,
  connecting,
  daemonReachable,
  alreadyConnectedWebHid = false,
  initialStage = 'auto',
  upgradeReason = null,
  statusNote,
  onClose,
  onConnectWebHid,
  onRetry,
  onAutoProbe,
}) => {
  const webHidAvailable = isWebHidSupported();
  const [platform, setPlatform] = useState<PlatformId>(() => detectPlatform());
  const [linuxMode, setLinuxMode] = useState<LinuxMode>('deb');
  const [macArch, setMacArch] = useState<MacArch>('arm64');
  const resolveStartStage = (): WizardStage => {
    if (daemonReachable) return 'hardware';
    if (initialStage === 'download') return 'download';
    return webHidAvailable ? 'webhid' : 'intro';
  };
  const [stage, setStage] = useState<WizardStage>(resolveStartStage);
  const [webHidBusy, setWebHidBusy] = useState(false);
  const [webHidError, setWebHidError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const probingRef = useRef(false);
  const downloadTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();

  const clearTimers = () => {
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = null;
    }
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      clearTimers();
      setCopied(false);
      return;
    }
    setWebHidError(null);
    setStage(
      daemonReachable
        ? 'hardware'
        : initialStage === 'download'
          ? 'download'
          : webHidAvailable
            ? 'webhid'
            : 'intro',
    );
    return clearTimers;
  }, [open, daemonReachable, initialStage, webHidAvailable]);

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

  // Live automatic daemon / hardware detection while wizard is open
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
    }, 1800);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [open, onAutoProbe]);

  const handleDirectWebHid = async () => {
    setWebHidBusy(true);
    setWebHidError(null);
    try {
      await onConnectWebHid();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('no flydigi device selected') && !msg.toLowerCase().includes('abort')) {
        setWebHidError(msg);
      }
    } finally {
      setWebHidBusy(false);
    }
  };

  const handleDownloadStarted = () => {
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
    }
    downloadTimerRef.current = window.setTimeout(() => {
      downloadTimerRef.current = null;
      setStage('launch');
    }, 240);
  };

  const handleCopyLinuxCmd = () => {
    const cmd = 'curl -fsSL https://openflydigi.pages.dev/install.sh | sh';
    navigator.clipboard
      ?.writeText(cmd)
      .then(() => {
        setCopied(true);
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = window.setTimeout(() => {
          copiedTimerRef.current = null;
          setCopied(false);
        }, 1800);
      })
      .catch(() => {});
  };

  const showStepper = stage === 'download' || stage === 'launch' || stage === 'hardware';
  const currentStepIndex =
    stage === 'download' ? 0 : stage === 'launch' ? 1 : stage === 'hardware' ? 2 : -1;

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
            <div
              className={`connect-modal-head${
                stage === 'download' && upgradeReason ? '' : ' connect-modal-head-single'
              }`}
            >
              <div className="wizard-brand-row">
                <StationLogo size={24} />
                <div className="connect-wizard-title-group">
                  <h2 id="connect-modal-title" className="connect-modal-title">
                    {stage === 'webhid'
                      ? 'Connect hardware'
                      : stage === 'intro'
                        ? 'Connect hardware'
                        : stage === 'download'
                          ? 'Download companion'
                          : stage === 'launch'
                            ? 'Start companion'
                            : 'Plug in your hardware'}
                  </h2>
                  {stage === 'download' && upgradeReason && (
                    <p className="connect-wizard-sub">{upgradeReason}</p>
                  )}
                </div>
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

            {/* Linear Progress Stepper (only during Companion Next -> Next flow) */}
            {showStepper && (
              <div className="wizard-stepper" aria-label="Setup progress">
                {COMPANION_STEPS.map((item, idx) => {
                  const isDone = idx < currentStepIndex || (item.id === 'launch' && daemonReachable);
                  const isCurrent = idx === currentStepIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`wizard-step-pill${isCurrent ? ' active' : ''}${isDone ? ' done' : ''}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      onClick={() => setStage(item.id)}
                    >
                      <span className="wizard-step-num" aria-hidden="true">
                        {isDone ? <Check size={11} weight="bold" /> : idx + 1}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* SCREEN A: WebHID Direct 1-Click Connect (Chrome / Edge / Brave / Opera / Vivaldi) */}
            {stage === 'webhid' && (
              <div className="wizard-panel">
                <div className="wizard-hero-card">
                  <div className="wizard-hero-icon" aria-hidden="true">
                    <Usb size={20} />
                  </div>
                  <div className="wizard-hero-copy">
                    <strong>Plug in your controller or dock</strong>
                    <span>Connect over USB or 2.4 GHz receiver</span>
                  </div>
                </div>

                {(webHidError || statusNote) && (
                  <p className="connect-modal-status" role={webHidError ? 'alert' : 'status'}>
                    {webHidError ?? statusNote}
                  </p>
                )}

                <button
                  type="button"
                  className="wizard-primary-cta"
                  disabled={webHidBusy}
                  onClick={() => void handleDirectWebHid()}
                >
                  <Usb size={16} aria-hidden="true" />
                  <span>{webHidBusy ? 'Waiting for browser picker…' : 'Connect'}</span>
                </button>

                <div className="wizard-footer-row wizard-footer-spaced">
                  <button type="button" className="wizard-ghost-btn" onClick={onClose}>
                    Not now
                  </button>
                  <button
                    type="button"
                    className="wizard-ghost-link"
                    onClick={() => setStage('download')}
                  >
                    <DownloadSimple size={14} aria-hidden="true" />
                    <span>Install companion</span>
                  </button>
                </div>
              </div>
            )}

            {/* SCREEN B: Intro for non-WebHID browsers (Zen / Firefox / Safari) */}
            {stage === 'intro' && (
              <div className="wizard-panel">
                <p className="connect-modal-body">
                  This browser does not support WebHID USB access. Connect using either option below.
                </p>

                <div className="wizard-choice-list">
                  <div className="wizard-choice-item recommended">
                    <span className="wizard-hw-icon" aria-hidden="true">
                      <DownloadSimple size={16} />
                    </span>
                    <div>
                      <strong>Install local companion</strong>
                      <span>
                        Works in this browser and adds firmware updates, X-Haptics, custom LCD
                        uploads, and macro recording.
                      </span>
                    </div>
                  </div>
                  <div className="wizard-choice-item">
                    <span className="wizard-hw-icon" aria-hidden="true">
                      <Usb size={16} />
                    </span>
                    <div>
                      <strong>Open in a Chromium-based browser</strong>
                      <span>Connects over USB directly in the browser</span>
                    </div>
                  </div>
                </div>

                <div className="wizard-footer-row wizard-footer-spaced">
                  <button type="button" className="btn btn-sm" onClick={onClose}>
                    Not now
                  </button>
                  <button
                    type="button"
                    className="btn btn-accent"
                    onClick={() => setStage('download')}
                  >
                    <span>Install companion</span>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* SCREEN C: Companion Step 1 — Single focused download per OS */}
            {stage === 'download' && (
              <div className="wizard-panel">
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
                      <span>{id === 'windows' ? 'Windows' : id === 'macos' ? 'macOS' : 'Linux'}</span>
                    </button>
                  ))}
                </div>

                {platform === 'windows' && (
                  <>
                    <p className="connect-modal-body">
                      Download the Windows installer. It installs in the background and connects
                      this page automatically.
                    </p>
                    <a
                      className="wizard-download-card"
                      href={`${RELEASE_BASE}/Flydigi-Open-Station-Setup-x64.exe`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={handleDownloadStarted}
                    >
                      <span className="wizard-download-icon" aria-hidden="true">
                        <DownloadSimple size={20} weight="bold" />
                      </span>
                      <span className="wizard-download-text">
                        <span className="wizard-download-title">Download Windows installer (.exe)</span>
                        <span className="wizard-download-meta">Windows 10 &amp; 11 · 64-bit</span>
                      </span>
                      <ArrowRight size={16} aria-hidden="true" className="wizard-download-arrow" />
                    </a>
                  </>
                )}

                {platform === 'macos' && (
                  <>
                    <div className="wizard-sub-toggle">
                      <span>Mac chip:</span>
                      <button
                        type="button"
                        className={`wizard-mini-pill${macArch === 'arm64' ? ' active' : ''}`}
                        onClick={() => setMacArch('arm64')}
                      >
                        Apple Silicon
                      </button>
                      <button
                        type="button"
                        className={`wizard-mini-pill${macArch === 'x64' ? ' active' : ''}`}
                        onClick={() => setMacArch('x64')}
                      >
                        Intel
                      </button>
                    </div>
                    <a
                      className="wizard-download-card"
                      href={`${RELEASE_BASE}/Flydigi-Open-Station-macOS-${macArch}.dmg`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={handleDownloadStarted}
                    >
                      <span className="wizard-download-icon" aria-hidden="true">
                        <DownloadSimple size={20} weight="bold" />
                      </span>
                      <span className="wizard-download-text">
                        <span className="wizard-download-title">Download macOS app (.dmg)</span>
                        <span className="wizard-download-meta">
                          {macArch === 'arm64' ? 'Apple Silicon · macOS 12+' : 'Intel Mac · macOS 12+'}
                        </span>
                      </span>
                      <ArrowRight size={16} aria-hidden="true" className="wizard-download-arrow" />
                    </a>
                  </>
                )}

                {platform === 'linux' && (
                  <>
                    <div className="wizard-sub-toggle">
                      <span>Distro:</span>
                      <button
                        type="button"
                        className={`wizard-mini-pill${linuxMode === 'deb' ? ' active' : ''}`}
                        onClick={() => setLinuxMode('deb')}
                      >
                        Ubuntu / Debian (.deb)
                      </button>
                      <button
                        type="button"
                        className={`wizard-mini-pill${linuxMode === 'universal' ? ' active' : ''}`}
                        onClick={() => setLinuxMode('universal')}
                      >
                        Arch / Fedora / SteamOS
                      </button>
                    </div>

                    {linuxMode === 'deb' ? (
                      <a
                        className="wizard-download-card"
                        href={`${RELEASE_BASE}/flydigi-open-station-linux-x64.deb`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={handleDownloadStarted}
                      >
                        <span className="wizard-download-icon" aria-hidden="true">
                          <DownloadSimple size={20} weight="bold" />
                        </span>
                        <span className="wizard-download-text">
                          <span className="wizard-download-title">Download Debian / Ubuntu package (.deb)</span>
                          <span className="wizard-download-meta">
                            Includes USB udev rules &amp; background service
                          </span>
                        </span>
                        <ArrowRight size={16} aria-hidden="true" className="wizard-download-arrow" />
                      </a>
                    ) : (
                      <div className="wizard-quick-cmd">
                        <div className="wizard-quick-cmd-head">
                          <span>Run once to install USB rules &amp; start companion</span>
                          <button
                            type="button"
                            className="wizard-copy-chip"
                            onClick={handleCopyLinuxCmd}
                          >
                            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                            <span>{copied ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <pre className="connect-modal-code mono">
                          curl -fsSL https://openflydigi.pages.dev/install.sh | sh
                        </pre>
                      </div>
                    )}
                  </>
                )}

                <div className="wizard-footer-row wizard-footer-spaced">
                  {alreadyConnectedWebHid ? (
                    <button type="button" className="btn btn-sm" onClick={onClose}>
                      Keep using WebHID
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setStage(webHidAvailable ? 'webhid' : 'intro')}
                    >
                      <ArrowLeft size={13} aria-hidden="true" />
                      <span>Back</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => setStage('launch')}
                  >
                    <span>Next</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* SCREEN D: Companion Step 2 — Launch & Auto-Detect */}
            {stage === 'launch' && (
              <div className="wizard-panel">
                <ol className="wizard-checklist">
                  {platform === 'windows' && (
                    <>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">1</span>
                        <span>Open <strong>Flydigi-Open-Station-Setup-x64.exe</strong> from your Downloads.</span>
                      </li>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">2</span>
                        <span>Click <strong>Next → Install → Finish</strong> (if SmartScreen appears, choose <em>More info → Run anyway</em>).</span>
                      </li>
                    </>
                  )}
                  {platform === 'macos' && (
                    <>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">1</span>
                        <span>Open the <strong>.dmg</strong> and drag <strong>Flydigi Open Station</strong> into Applications.</span>
                      </li>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">2</span>
                        <span>Right-click → <strong>Open</strong> once to launch the companion silently.</span>
                      </li>
                    </>
                  )}
                  {platform === 'linux' && (
                    <>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">1</span>
                        <span>
                          {linuxMode === 'deb'
                            ? 'Double-click the downloaded .deb package to install it.'
                            : 'Paste the copied command into your terminal and press Enter.'}
                        </span>
                      </li>
                      <li className="wizard-checklist-item">
                        <span className="wizard-check-badge">2</span>
                        <span>
                          Launch <strong>Flydigi Open Station</strong> from your app menu. This
                          page connects automatically.
                        </span>
                      </li>
                    </>
                  )}
                </ol>

                {statusNote && (
                  <p className="connect-modal-status" role="status">
                    {statusNote}
                  </p>
                )}

                <div className="wizard-footer-row wizard-footer-spaced">
                  <button type="button" className="btn btn-sm" onClick={() => setStage('download')}>
                    <ArrowLeft size={13} aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    disabled={connecting}
                    onClick={onRetry}
                  >
                    <ArrowsClockwise size={13} aria-hidden="true" />
                    <span>{connecting ? 'Checking…' : 'Check connection'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* SCREEN E: Step 3 — Plug in controller or dock */}
            {stage === 'hardware' && (
              <div className="wizard-panel">
                <div className="wizard-connected-banner">
                  <CheckCircle size={18} weight="fill" aria-hidden="true" />
                  <div>
                    <strong>Companion is running</strong>
                    <span>Connected locally on 127.0.0.1:18757</span>
                  </div>
                </div>

                <div className="wizard-hw-list">
                  <div className="wizard-hw-item">
                    <span className="wizard-hw-icon" aria-hidden="true">
                      <GameController size={16} />
                    </span>
                    <div>
                      <strong>Plug in your controller or CD2 dock</strong>
                      <span>
                        Connect via USB-C or 2.4 GHz receiver. If your controller has a mode switch,
                        set it to PC or Dongle mode.
                      </span>
                    </div>
                  </div>
                </div>

                <div className="wizard-footer-row wizard-footer-spaced">
                  <span className="wizard-auto-note">Auto-detects as soon as you plug in</span>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    disabled={connecting}
                    onClick={onRetry}
                  >
                    <ArrowsClockwise size={14} aria-hidden="true" />
                    <span>{connecting ? 'Scanning…' : 'Scan now'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Live auto-detect strip on Companion steps */}
            {showStepper && (
              <div className="wizard-live-strip" role="status" aria-live="polite">
                <span
                  className={`wizard-live-dot${daemonReachable ? ' ok' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {daemonReachable
                    ? 'Companion active. Waiting for your controller or dock…'
                    : 'Waiting for the companion to start…'}
                </span>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
