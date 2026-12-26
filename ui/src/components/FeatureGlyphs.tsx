import React from 'react';
import type {
  GyroConfig,
  LightingEffect,
  StickConfig,
  TargetType,
  TriggerConfig,
  VibrationConfig,
} from '../types/api';

export interface FeatureGlyphProps {
  size?: number;
  className?: string;
  active?: boolean;
}

const baseSvgStyle: React.CSSProperties = {
  display: 'block',
  flexShrink: 0,
};

/* ============================================================================
 * 1. NAVIGATION & HARDWARE STUDIO GLYPHS
 * ========================================================================== */

/** Bespoke Apex 6 chamfered controller silhouette with offset sticks & ABXY diamond. */
export const ControllerFaceGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path
      d="M5.4 5.2H14.6C16.2 5.2 17.4 6.4 17.7 8L18.5 12.8C18.7 14.1 17.7 15.2 16.4 15.2C15.5 15.2 14.8 14.7 14.4 13.9L13.5 12.2H6.5L5.6 13.9C5.2 14.7 4.5 15.2 3.6 15.2C2.3 15.2 1.3 14.1 1.5 12.8L2.3 8C2.6 6.4 3.8 5.2 5.4 5.2Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinejoin="round"
    />
    {/* Left thumbstick */}
    <circle cx="6.2" cy="8.6" r="1.45" stroke="currentColor" strokeWidth="1.3" />
    {/* ABXY diamond */}
    <circle cx="13.8" cy="7.5" r="0.7" fill="currentColor" />
    <circle cx="13.8" cy="10.1" r="0.7" fill="currentColor" />
    <circle cx="12.5" cy="8.8" r="0.7" fill="currentColor" />
    <circle cx="15.1" cy="8.8" r="0.7" fill="currentColor" />
  </svg>
);

/** Precision thumbstick + calibration arc for Controls (Sticks / Triggers / Gyro). */
export const ControlsDialGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <circle
      cx="10"
      cy="10"
      r="7.2"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeDasharray="3.2 2.4"
      opacity="0.6"
    />
    <circle
      cx="10"
      cy="10"
      r="4.2"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.16 : 0}
      stroke="currentColor"
      strokeWidth="1.45"
    />
    <circle cx="10" cy="10" r="1.35" fill="currentColor" />
    <path d="M10 1.8V3.6M10 16.4V18.2M1.8 10H3.6M16.4 10H18.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
  </svg>
);

/** Tactile dual-motor haptic & lightbar resonance glyph for Haptics & RGB. */
export const HapticsPulseGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <rect
      x="6.4"
      y="4.2"
      width="7.2"
      height="11.6"
      rx="2.2"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth="1.45"
    />
    <path d="M8.8 10H11.2M10 7.6V12.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    <path d="M3.8 6.8C2.9 8.2 2.9 11.8 3.8 13.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M1.8 5.2C0.7 7.4 0.7 12.6 1.8 14.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.6" />
    <path d="M16.2 6.8C17.1 8.2 17.1 11.8 16.2 13.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M18.2 5.2C19.3 7.4 19.3 12.6 18.2 14.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.6" />
  </svg>
);

/** 160x80 wide-ratio Apex 6 Smart LCD Display bezel icon. */
export const SmartScreenGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <rect
      x="2"
      y="4.8"
      width="16"
      height="10.4"
      rx="2.4"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth="1.45"
    />
    <path
      d="M5.2 11.8L7.8 8.6L10.3 10.9L12.6 8.2L14.8 11.8"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="14.2" cy="7.4" r="0.85" fill="currentColor" />
  </svg>
);

/** Four-slot onboard memory cards glyph for Profiles & Macros. */
export const ProfileSlotsGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <rect
      x="3.2"
      y="3.2"
      width="13.6"
      height="8.8"
      rx="2"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth="1.45"
    />
    <path d="M5.8 6.4H11.5M5.8 9H9.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <circle cx="13.8" cy="7.6" r="1" fill="currentColor" />
    <path d="M5.2 14.6H14.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M7.2 17H12.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" opacity="0.65" />
  </svg>
);

/** Machined precision settings & MCU calibration glyph for Settings. */
export const HardwareSettingsGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path
      d="M8.7 2.5H11.3L11.8 4.4C12.3 4.6 12.8 4.9 13.3 5.2L15.1 4.6L16.4 6.8L15 8.1C15.1 8.7 15.1 9.3 15 9.9L16.4 11.2L15.1 13.4L13.3 12.8C12.8 13.1 12.3 13.4 11.8 13.6L11.3 15.5H8.7L8.2 13.6C7.7 13.4 7.2 13.1 6.7 12.8L4.9 13.4L3.6 11.2L5 9.9C4.9 9.3 4.9 8.7 5 8.1L3.6 6.8L4.9 4.6L6.7 5.2C7.2 4.9 7.7 4.6 8.2 4.4L8.7 2.5Z"
      transform="translate(0 1)"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.14 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <circle cx="10" cy="10" r="2.2" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

/** 162-LED triangular dot-matrix grid emblem for CD2 Dock Studio. */
export const MatrixGridGlyph: React.FC<FeatureGlyphProps> = ({
  size = 18,
  active = false,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path
      d="M10 2.6L17.4 15.8C17.6 16.2 17.3 16.8 16.8 16.8H3.2C2.7 16.8 2.4 16.2 2.6 15.8L10 2.6Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.13 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <circle cx="10" cy="7.6" r="1" fill="currentColor" />
    <circle cx="8.2" cy="10.8" r="1" fill="currentColor" />
    <circle cx="11.8" cy="10.8" r="1" fill="currentColor" />
    <circle cx="6.4" cy="13.8" r="1" fill="currentColor" />
    <circle cx="10" cy="13.8" r="1" fill="currentColor" />
    <circle cx="13.6" cy="13.8" r="1" fill="currentColor" />
  </svg>
);

/** Crisp upward-arrow firmware update available glyph (requested by user). */
export const FirmwareUpgradeGlyph: React.FC<FeatureGlyphProps> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <circle
      cx="10"
      cy="10"
      r="7.6"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M10 13.8V6.4M10 6.4L6.8 9.6M10 6.4L13.2 9.6"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/* ============================================================================
 * 2. BUTTONS STUDIO GLYPHS (FRONT/BACK VIEW & ASSIGNABLE ACTION TYPES)
 * ========================================================================== */

export const ControllerAngleGlyph: React.FC<FeatureGlyphProps & { face: 'front' | 'back' }> = ({
  face,
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path
      d="M5 5.4H15C16.4 5.4 17.5 6.4 17.8 7.8L18.4 12.2C18.6 13.5 17.6 14.6 16.3 14.6C15.5 14.6 14.8 14.1 14.4 13.4L13.6 12H6.4L5.6 13.4C5.2 14.1 4.5 14.6 3.7 14.6C2.4 14.6 1.4 13.5 1.6 12.2L2.2 7.8C2.5 6.4 3.6 5.4 5 5.4Z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    {face === 'front' ? (
      <>
        <circle cx="6.4" cy="8.8" r="1.3" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="13.6" cy="8.8" r="1.3" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1.2" />
      </>
    ) : (
      <>
        {/* Rear M1-M4 paddles + M5/M6 shoulder paddles */}
        <path d="M5.6 7.8L7.2 10.6M14.4 7.8L12.8 10.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M7.8 7.3H9.3M10.7 7.3H12.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
      </>
    )}
  </svg>
);

export const ActionTypeGlyph: React.FC<FeatureGlyphProps & { type: TargetType }> = ({
  type,
  size = 15,
  className,
}) => {
  switch (type) {
    case 'default':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6.5" stroke="currentColor" strokeWidth="1.45" />
          <circle cx="10" cy="10" r="2.1" fill="currentColor" />
        </svg>
      );
    case 'gamepad_button':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6.8" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.45" />
          <path d="M7.6 12.6L10 6.8L12.4 12.6M8.4 10.9H11.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'keyboard_key':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.6" y="4.2" width="14.8" height="11.6" rx="2.4" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="1.45" />
          <path d="M6.2 8.2H8.2M10 8.2H11.8M13.6 8.2H14.2M6.2 12H13.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case 'mouse_button':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="5.2" y="2.8" width="9.6" height="14.4" rx="4.8" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="1.45" />
          <line x1="10" y1="6" x2="10" y2="9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'mouse_move':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M4.2 3.4L15.6 9.8L10.4 11.4L8.2 16.4L4.2 3.4Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'macro':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.5" y="7.5" width="4.2" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
          <rect x="7.9" y="5.2" width="4.2" height="9.6" rx="1.1" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.35" />
          <rect x="13.3" y="7.5" width="4.2" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case 'layer_shift':
    case 'layer_toggle':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M10 3.2L17 7L10 10.8L3 7L10 3.2Z" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M3 10.8L10 14.6L17 10.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M3 14.2L10 18L17 14.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
        </svg>
      );
    case 'gyro_enable':
      return <GyroGimbalGlyph size={size} className={className} />;
    case 'stick_precision':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6.2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M10 2.5V5.2M10 14.8V17.5M2.5 10H5.2M14.8 10H17.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="10" cy="10" r="1.6" fill="currentColor" />
        </svg>
      );
    case 'media_key':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3.5 8.2H6.5L10.5 5V15L6.5 11.8H3.5V8.2Z" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M13.3 7.8C14.3 8.9 14.3 11.1 13.3 12.2M15.4 6C17.2 8 17.2 12 15.4 14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'system_shortcut':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="3" y="3" width="5.8" height="5.8" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="11.2" y="3" width="5.8" height="5.8" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="3" y="11.2" width="5.8" height="5.8" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="11.2" y="11.2" width="5.8" height="5.8" rx="1.2" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'profile_cycle':
      return <ProfileSlotsGlyph size={size} className={className} />;
    case 'combo_keys':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.6" y="4.5" width="7" height="6.8" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
          <rect x="10.4" y="8.7" width="7" height="6.8" rx="1.6" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.4" />
          <path d="M12.5 5.6H15.8M14.15 4V7.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'disabled':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.45" />
          <line x1="5.2" y1="5.2" x2="14.8" y2="14.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
  }
};

/* ============================================================================
 * 3. STICKS & TRIGGERS CURVE / GATE / VCM FORCE GLYPHS
 * ========================================================================== */

/** Miniature curve response shape for stick and trigger presets. */
export const CurvePresetGlyph: React.FC<
  FeatureGlyphProps & { preset: StickConfig['preset'] | TriggerConfig['preset'] }
> = ({ preset, size = 14, className }) => {
  let d = 'M3.2 16.2L16.8 3.8';
  if (preset === 'fast' || preset === 'hair') {
    d = 'M3.2 16.2C4.5 7.2 8.2 4.2 16.8 3.8';
  } else if (preset === 'precise') {
    d = 'M3.2 16.2C10.5 15.8 14.2 11.2 16.8 3.8';
  } else if (preset === 'delayed' || preset === 'progressive') {
    d = 'M3.2 16.2C9 16.2 11 4.8 16.8 3.8';
  } else if (preset === 'custom') {
    d = 'M3.2 16.2L7.5 11.2L12.5 9.2L16.8 3.8';
  }
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
      <path d="M3 17H17M3 3V17" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.4" />
      <path d={d} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      {preset === 'custom' && (
        <>
          <circle cx="7.5" cy="11.2" r="1.4" fill="currentColor" />
          <circle cx="12.5" cy="9.2" r="1.4" fill="currentColor" />
        </>
      )}
    </svg>
  );
};

export const GateShapeGlyph: React.FC<FeatureGlyphProps & { mode: 'circle' | 'square' }> = ({
  mode,
  size = 14,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    {mode === 'circle' ? (
      <circle cx="10" cy="10" r="6.6" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.5" />
    ) : (
      <rect x="3.4" y="3.4" width="13.2" height="13.2" rx="2.2" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.5" />
    )}
    <circle cx="10" cy="10" r="1.7" fill="currentColor" />
  </svg>
);

export const StickDomeGlyph: React.FC<FeatureGlyphProps & { side: 'L' | 'R' }> = ({
  side,
  size = 18,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <circle cx="10" cy="10" r="7.5" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.45" />
    <circle cx="10" cy="10" r="4.8" stroke="currentColor" strokeWidth="1.1" opacity="0.55" />
    <text
      x="10"
      y="12.9"
      textAnchor="middle"
      fontSize="7.5"
      fontWeight="700"
      fontFamily="var(--font-mono)"
      fill="currentColor"
    >
      {side}
    </text>
  </svg>
);

export const TriggerPaddleGlyph: React.FC<FeatureGlyphProps & { side: 'LT' | 'RT' }> = ({
  side,
  size = 18,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path
      d={
        side === 'LT'
          ? 'M4.5 4.2H14.5C15.6 4.2 16.4 5 16.4 6.1V13.4C16.4 14.8 15.2 15.8 13.8 15.8H6.5C4.8 15.8 3.6 14.4 3.6 12.6V5.1C3.6 4.6 4 4.2 4.5 4.2Z'
          : 'M5.5 4.2H15.5C16 4.2 16.4 4.6 16.4 5.1V12.6C16.4 14.4 15.2 15.8 13.5 15.8H6.2C4.8 15.8 3.6 14.8 3.6 13.4V6.1C3.6 5 4.4 4.2 5.5 4.2Z'
      }
      fill="currentColor"
      fillOpacity="0.12"
      stroke="currentColor"
      strokeWidth="1.45"
    />
    <text
      x="10"
      y="12.6"
      textAnchor="middle"
      fontSize="6.6"
      fontWeight="700"
      fontFamily="var(--font-mono)"
      fill="currentColor"
    >
      {side}
    </text>
  </svg>
);

export const AxisInvertGlyph: React.FC<FeatureGlyphProps & { axis: 'x' | 'y' }> = ({
  axis,
  size = 16,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    {axis === 'x' ? (
      <>
        <path d="M4 10H16M4 10L7 7M4 10L7 13M16 10L13 7M16 10L13 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="10" y1="4.5" x2="10" y2="15.5" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" opacity="0.55" />
      </>
    ) : (
      <>
        <path d="M10 4V16M10 4L7 7M10 4L13 7M10 16L7 13M10 16L13 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="4.5" y1="10" x2="15.5" y2="10" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" opacity="0.55" />
      </>
    )}
  </svg>
);

/** Bespoke VCM adaptive force waveform silhouette by VCM firmware mode (0-7). */
export const VcmForceGlyph: React.FC<FeatureGlyphProps & { mode: number; category?: string }> = ({
  mode,
  category,
  size = 16,
  className,
}) => {
  if (mode === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <line x1="3" y1="10" x2="17" y2="10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />
      </svg>
    );
  }
  if (mode === 3 || mode === 5) {
    // Cyclic recoil / rapid impact pulse
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <path
          d="M2.5 13H5.5L7.2 5.5L9.4 14.5L11.6 5.5L13.8 14.5L15.4 9.5H17.5"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (mode === 2 || mode === 4) {
    // Crisp detent snap / two-stage break wall
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <path
          d="M2.5 14.5H7.2V7.2L11.5 5.2V13.5H17.5"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="11.5" cy="5.2" r="1.4" fill="currentColor" />
      </svg>
    );
  }
  if (category === 'Melee' || mode === 1 || mode === 6) {
    // Elastic spring / progressive bow tension
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <path
          d="M3 15.2C6.5 14.8 9.2 12 11.5 8.5C13.1 6 15.1 4.8 17.2 4.8"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path d="M13.5 4.8H17.2V8.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  // Custom waveform
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
      <path d="M2.5 12C5 6 7.5 14 10 8C12.5 2 15 14 17.5 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
};

export const RapidTriggerGlyph: React.FC<FeatureGlyphProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <line x1="3" y1="15.5" x2="17" y2="15.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" opacity="0.45" />
    <path d="M10 13.5V4.5M10 4.5L6.5 8M10 4.5L13.5 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M7.2 11.2L10 8.6L12.8 11.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
  </svg>
);

/* ============================================================================
 * 4. GYRO & MOTION SENSOR GLYPHS
 * ========================================================================== */

export const GyroGimbalGlyph: React.FC<FeatureGlyphProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.4" />
    <ellipse cx="10" cy="10" rx="6.8" ry="2.8" stroke="currentColor" strokeWidth="1.25" opacity="0.7" />
    <ellipse cx="10" cy="10" rx="2.8" ry="6.8" stroke="currentColor" strokeWidth="1.25" opacity="0.7" />
    <circle cx="10" cy="10" r="1.5" fill="currentColor" />
  </svg>
);

export const GyroOutputGlyph: React.FC<FeatureGlyphProps & { mode: GyroConfig['outputMode'] }> = ({
  mode,
  size = 14,
  className,
}) => {
  if (mode === 'mouse') {
    return <ActionTypeGlyph type="mouse_button" size={size} className={className} />;
  }
  return <StickDomeGlyph side={mode === 'left_stick' ? 'L' : 'R'} size={size} className={className} />;
};

export const TiltAngleGlyph: React.FC<FeatureGlyphProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
    <path d="M3.5 14.5H16.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.45" />
    <path d="M4.2 12.2L15.8 7.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    <path d="M12.5 5.4A6.5 6.5 0 0 1 16.2 10.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    <circle cx="10" cy="10" r="1.5" fill="currentColor" />
  </svg>
);

/* ============================================================================
 * 5. RGB LIGHTING & 4-MOTOR VIBRATION GLYPHS
 * ========================================================================== */

export const LightEffectGlyph: React.FC<FeatureGlyphProps & { effect: LightingEffect }> = ({
  effect,
  size = 14,
  className,
}) => {
  switch (effect) {
    case 'off':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6" stroke="currentColor" strokeWidth="1.45" opacity="0.6" />
          <line x1="5.5" y1="5.5" x2="14.5" y2="14.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case 'solid':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="3" y="6.8" width="14" height="6.4" rx="3.2" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'breathing':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="2.8" fill="currentColor" />
          <circle cx="10" cy="10" r="5.6" stroke="currentColor" strokeWidth="1.35" opacity="0.7" />
          <circle cx="10" cy="10" r="8.1" stroke="currentColor" strokeWidth="1.15" strokeDasharray="2.5 2.5" opacity="0.45" />
        </svg>
      );
    case 'gradient':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.8" y="6.2" width="14.4" height="7.6" rx="2.4" stroke="currentColor" strokeWidth="1.4" />
          <rect x="4.5" y="7.8" width="3.2" height="4.4" rx="0.8" fill="currentColor" opacity="0.9" />
          <rect x="8.4" y="7.8" width="3.2" height="4.4" rx="0.8" fill="currentColor" opacity="0.52" />
          <rect x="12.3" y="7.8" width="3.2" height="4.4" rx="0.8" fill="currentColor" opacity="0.22" />
        </svg>
      );
    case 'streaming':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3 7.5H13.5M11.2 5L14 7.5L11.2 10" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6.5 13H17M14.7 10.5L17.5 13L14.7 15.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" opacity="0.65" />
        </svg>
      );
    case 'default':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M10 3.2L11.7 7.8L16.5 9.5L11.7 11.2L10 15.8L8.3 11.2L3.5 9.5L8.3 7.8L10 3.2Z" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
  }
};

/** Physical controller quadrant highlighting which of the 4 rumble motors is configured. */
export const MotorZoneGlyph: React.FC<
  FeatureGlyphProps & { zone: 'gripLeft' | 'gripRight' | 'triggerLeft' | 'triggerRight' }
> = ({ zone, size = 18, className }) => {
  const isLeft = zone === 'gripLeft' || zone === 'triggerLeft';
  const isTrigger = zone === 'triggerLeft' || zone === 'triggerRight';
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
      {/* Faint controller outline */}
      <path
        d="M5.5 5.4H14.5C15.9 5.4 17 6.4 17.3 7.8L18 12.6C18.2 13.8 17.3 14.9 16 14.9C15.2 14.9 14.5 14.4 14.1 13.6L13.3 12H6.7L5.9 13.6C5.5 14.4 4.8 14.9 4 14.9C2.7 14.9 1.8 13.8 2 12.6L2.7 7.8C3 6.4 4.1 5.4 5.5 5.4Z"
        stroke="currentColor"
        strokeWidth="1.25"
        opacity="0.45"
        strokeLinejoin="round"
      />
      {isTrigger ? (
        <rect
          x={isLeft ? 4.2 : 11.4}
          y="3.1"
          width="4.4"
          height="2.8"
          rx="1.1"
          fill="currentColor"
        />
      ) : (
        <ellipse
          cx={isLeft ? 4.8 : 15.2}
          cy="11.6"
          rx="1.8"
          ry="2.5"
          transform={isLeft ? 'rotate(12 4.8 11.6)' : 'rotate(-12 15.2 11.6)'}
          fill="currentColor"
        />
      )}
    </svg>
  );
};

export const TriggerBindGlyph: React.FC<
  FeatureGlyphProps & { mode: VibrationConfig['triggerBindMode'] }
> = ({ mode, size = 14, className }) => {
  if (mode === 'none') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <circle cx="10" cy="10" r="6" stroke="currentColor" strokeWidth="1.4" opacity="0.55" />
        <line x1="6" y1="6" x2="14" y2="14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (mode === 'native') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <path d="M3 10H6.2L8.2 5.5L11.6 14.5L13.8 10H17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (mode === 'follow_grip') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
        <path d="M6.5 13.5L13.5 6.5M8.5 6.5H13.5V11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="6.2" cy="13.8" r="2" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
      <path d="M10 4V13M10 13L6.8 9.8M10 13L13.2 9.8" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="4.5" y1="16" x2="15.5" y2="16" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
};

/* ============================================================================
 * 6. SEMANTIC SETTING ROW GLYPHS (GENERAL, DOCK, X-HAPTICS, SCREEN, PROFILES)
 * ========================================================================== */

export type SettingGlyphKind =
  | 'device_name'
  | 'sleep_timer'
  | 'polling_rate'
  | 'stick_bits'
  | 'takeover'
  | 'dock_wake'
  | 'dock_sync'
  | 'dock_sleep'
  | 'dock_charge'
  | 'brightness'
  | 'audio_source'
  | 'game_profile'
  | 'dsp_preset'
  | 'telemetry_udp'
  | 'auto_switch'
  | 'screen_power'
  | 'archive_vault'
  | 'backup_shield';

export const SettingRowGlyph: React.FC<FeatureGlyphProps & { kind: SettingGlyphKind }> = ({
  kind,
  size = 16,
  className,
}) => {
  switch (kind) {
    case 'device_name':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3 6.5C3 5.4 3.9 4.5 5 4.5H11.8L17 9.7L11.8 14.9H5C3.9 14.9 3 14 3 12.9V6.5Z" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="12.6" cy="9.7" r="1.2" fill="currentColor" />
        </svg>
      );
    case 'sleep_timer':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M14.8 12.6A5.8 5.8 0 0 1 7.4 5.2A6 6 0 1 0 14.8 12.6Z" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
        </svg>
      );
    case 'polling_rate':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M2.5 13H5.5V6.5H9.5V13H13V6.5H16.2V13H17.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'stick_bits':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.35" />
          <path d="M10 3.2V16.8M3.2 10H16.8" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
          <circle cx="10" cy="10" r="2.2" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case 'takeover':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3.5 7H14.5M12 4.5L14.8 7L12 9.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M16.5 13H5.5M8 10.5L5.2 13L8 15.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
        </svg>
      );
    case 'dock_wake':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M4 15.5H16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M10 12.5V4.2M10 4.2L6.8 7.4M10 4.2L13.2 7.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'dock_sync':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="7" cy="10" r="3.8" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="13" cy="10" r="3.8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'dock_sleep':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.8" y="4.2" width="14.4" height="9.4" rx="1.8" stroke="currentColor" strokeWidth="1.4" />
          <path d="M7.2 16.4H12.8M10 13.6V16.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M10 7.2V9.8M8.3 8.1A2.3 2.3 0 1 0 11.7 8.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case 'dock_charge':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="2.8" y="6.2" width="12.6" height="7.6" rx="1.8" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="1.4" />
          <path d="M16.8 8.6V11.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M9.6 7.7L7.6 10.2H9.6L8.8 12.3L11.2 9.6H9.2L9.6 7.7Z" fill="currentColor" />
        </svg>
      );
    case 'brightness':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <circle cx="10" cy="10" r="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.45" />
          <path d="M10 2.8V4.6M10 15.4V17.2M2.8 10H4.6M15.4 10H17.2M4.9 4.9L6.2 6.2M13.8 13.8L15.1 15.1M15.1 4.9L13.8 6.2M6.2 13.8L4.9 15.1" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
    case 'audio_source':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3.5 8.2H6.5L10.5 5V15L6.5 11.8H3.5V8.2Z" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M13.4 7.7C14.4 8.9 14.4 11.1 13.4 12.3M15.6 5.9C17.4 8 17.4 12 15.6 14.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'game_profile':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M4.5 15V9.5M8.2 15V5M11.8 15V7.8M15.5 15V11" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
    case 'dsp_preset':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M3.2 6.2H16.8M3.2 10H16.8M3.2 13.8H16.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" opacity="0.55" />
          <circle cx="7.2" cy="6.2" r="1.8" fill="var(--bg-card)" stroke="currentColor" strokeWidth="1.45" />
          <circle cx="13.2" cy="10" r="1.8" fill="var(--bg-card)" stroke="currentColor" strokeWidth="1.45" />
          <circle cx="8.8" cy="13.8" r="1.8" fill="var(--bg-card)" stroke="currentColor" strokeWidth="1.45" />
        </svg>
      );
    case 'telemetry_udp':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M4.2 14.5A6.8 6.8 0 1 1 15.8 14.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          <path d="M10 11.2L13.6 7.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="10" cy="11.2" r="1.4" fill="currentColor" />
        </svg>
      );
    case 'auto_switch':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M14.8 6.5A5.8 5.8 0 0 0 4.8 8.2M4.8 8.2V5.4M4.8 8.2H7.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M5.2 13.5A5.8 5.8 0 0 0 15.2 11.8M15.2 11.8V14.6M15.2 11.8H12.4" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'screen_power':
      return <SmartScreenGlyph size={size} className={className} />;
    case 'archive_vault':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <rect x="3" y="4.2" width="14" height="3.6" rx="1.2" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.4" />
          <path d="M4.4 7.8V14.5C4.4 15.3 5 16 5.8 16H14.2C15 16 15.6 15.3 15.6 14.5V7.8" stroke="currentColor" strokeWidth="1.4" />
          <path d="M8.2 11.2H11.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case 'backup_shield':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} style={baseSvgStyle}>
          <path d="M10 2.8L16 5.2V10C16 13.6 13.4 16.4 10 17.4C6.6 16.4 4 13.6 4 10V5.2L10 2.8Z" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
          <path d="M7.6 10L9.3 11.7L12.6 8.3" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
};
