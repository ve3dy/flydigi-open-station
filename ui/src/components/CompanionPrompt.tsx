import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Cpu,
  DownloadSimple,
  FilmStrip,
  Record,
  Waves,
  X,
} from '@phosphor-icons/react';
import { EASE_EXIT, EASE_OUT } from '../utils/springs';

export interface CompanionPromptProps {
  variant?: 'inline' | 'panel';
  title: string;
  description: string;
  ctaLabel?: string;
  showFullFeatures?: boolean;
  onInstallCompanion: () => void;
}

const COMPANION_CAPABILITIES = [
  {
    icon: Cpu,
    title: 'Multi-chip firmware updates',
    detail: 'Official catalog checks, checksum verification, and pre-flash backups',
  },
  {
    icon: Waves,
    title: 'X-Haptics audio & telemetry',
    detail: 'Live system audio DSP and UDP racing telemetry feedback',
  },
  {
    icon: FilmStrip,
    title: 'Custom LCD & stock archives',
    detail: 'Upload custom GIFs over USB CDC and back up factory animations',
  },
  {
    icon: Record,
    title: 'Live macro recording',
    detail: 'Capture timed button sequences directly from your controller',
  },
] as const;

export const CompanionPrompt: React.FC<CompanionPromptProps> = ({
  variant = 'inline',
  title,
  description,
  ctaLabel = 'Install companion',
  showFullFeatures = false,
  onInstallCompanion,
}) => {
  if (variant === 'panel') {
    return (
      <div className="studio-surface companion-prompt-panel" role="region" aria-label={title}>
        <div className="companion-prompt-panel-head">
          <span className="companion-prompt-icon" aria-hidden="true">
            <DownloadSimple size={20} weight="bold" />
          </span>
          <div className="companion-prompt-copy">
            <h3 className="companion-prompt-title">{title}</h3>
            <p className="companion-prompt-desc">{description}</p>
          </div>
        </div>

        {showFullFeatures && (
          <div className="companion-feature-list">
            {COMPANION_CAPABILITIES.map(({ icon: Icon, title: featTitle, detail }) => (
              <div key={featTitle} className="companion-feature-item">
                <span className="companion-feature-icon" aria-hidden="true">
                  <Icon size={15} />
                </span>
                <div className="companion-feature-text">
                  <strong>{featTitle}</strong>
                  <span>{detail}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="companion-prompt-actions">
          <button
            type="button"
            className="btn btn-accent"
            onClick={onInstallCompanion}
          >
            <span>{ctaLabel}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
          <span className="companion-prompt-meta">
            Runs locally · Auto-connects when started · Linux, macOS &amp; Windows
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="companion-prompt-inline" role="region" aria-label={title}>
      <span className="companion-prompt-icon companion-prompt-icon-sm" aria-hidden="true">
        <DownloadSimple size={16} weight="bold" />
      </span>
      <div className="companion-prompt-copy">
        <strong className="companion-prompt-inline-title">{title}</strong>
        <span className="companion-prompt-inline-desc">{description}</span>
      </div>
      <button
        type="button"
        className="btn btn-accent btn-sm companion-prompt-cta"
        onClick={onInstallCompanion}
      >
        <span>{ctaLabel}</span>
        <ArrowRight size={13} aria-hidden="true" />
      </button>
    </div>
  );
};

export interface CompanionNudgeProps {
  open: boolean;
  placement: 'home' | 'studio';
  onInstall: () => void;
  onDismiss: () => void;
}

export const CompanionNudge: React.FC<CompanionNudgeProps> = ({
  open,
  placement,
  onInstall,
  onDismiss,
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          className={`companion-nudge companion-nudge-${placement}`}
          role="complementary"
          aria-label="Local companion recommendation"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } }}
          exit={
            reduceMotion
              ? { opacity: 0, transition: { duration: 0.14, ease: EASE_EXIT } }
              : { opacity: 0, y: 6, transition: { duration: 0.14, ease: EASE_EXIT } }
          }
        >
          <div className="companion-nudge-head">
            <span className="companion-prompt-icon companion-prompt-icon-sm" aria-hidden="true">
              <DownloadSimple size={15} weight="bold" />
            </span>
            <div className="companion-nudge-title-wrap">
              <strong className="companion-nudge-title">Install local companion</strong>
              <span className="companion-nudge-sub">Recommended for full features</span>
            </div>
            <button
              type="button"
              className="companion-nudge-close"
              aria-label="Dismiss companion notification"
              onClick={onDismiss}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <p className="companion-nudge-body">
            Adds firmware updates, X-Haptics audio and telemetry, custom LCD uploads, and 1000 Hz
            input monitoring.
          </p>
          <div className="companion-nudge-actions">
            <button type="button" className="btn btn-accent btn-sm" onClick={onInstall}>
              <span>Install companion</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>
              Not now
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
