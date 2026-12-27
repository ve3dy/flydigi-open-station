import React from 'react';

interface GlyphProps {
  size?: number;
  className?: string;
}

/**
 * Bespoke 2.4 GHz USB Wireless Receiver Dongle icon.
 * Shows the metallic USB-A plug, chamfered receiver body, status LED slit,
 * and subtle RF emission arcs when live (or an unplugged slash when offline).
 */
export const DongleGlyph: React.FC<GlyphProps & { active?: boolean }> = ({
  size = 18,
  active = true,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
    className={className}
    style={{ display: 'block', flexShrink: 0 }}
  >
    {/* Metallic USB-A connector tip */}
    <path
      d="M2.5 7.5H6.5V12.5H2.5C2.22 12.5 2 12.28 2 12V8C2 7.72 2.22 7.5 2.5 7.5Z"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <line x1="4.1" y1="9.2" x2="4.1" y2="10.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />

    {/* Chamfered wireless dongle housing */}
    <path
      d="M6.5 6.2H13.4L14.8 7.6V12.4L13.4 13.8H6.5V6.2Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.12 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    {/* Dongle status slit */}
    <line
      x1="9.2"
      y1="10"
      x2="12.2"
      y2="10"
      stroke={active ? 'var(--ok)' : 'currentColor'}
      strokeWidth="1.6"
      strokeLinecap="round"
      opacity={active ? 1 : 0.45}
    />

    {active ? (
      <>
        {/* Live 2.4 GHz RF emission arcs */}
        <path
          d="M16.2 7.8C17.1 8.9 17.1 11.1 16.2 12.2"
          stroke="var(--ok)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M17.9 6.2C19.3 8.1 19.3 11.9 17.9 13.8"
          stroke="var(--ok)"
          strokeWidth="1.35"
          strokeLinecap="round"
          opacity="0.72"
        />
      </>
    ) : (
      /* Disconnected diagonal slash */
      <line
        x1="15.5"
        y1="6.5"
        x2="18.8"
        y2="13.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        opacity="0.55"
      />
    )}
  </svg>
);

/**
 * Bespoke Wired USB-C Cable Plug icon.
 */
export const UsbCableGlyph: React.FC<GlyphProps & { active?: boolean }> = ({
  size = 18,
  active = true,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
    className={className}
    style={{ display: 'block', flexShrink: 0 }}
  >
    {/* USB-C plug tip */}
    <rect
      x="2"
      y="8"
      width="4"
      height="4"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.4"
    />
    {/* Molded connector housing */}
    <path
      d="M6 6.8H12.2L13.5 8V12L12.2 13.2H6V6.8Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.12 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    {/* Strain relief & cable */}
    <path
      d="M13.5 10H18.2"
      stroke={active ? 'var(--ok)' : 'currentColor'}
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <line x1="15.2" y1="8.4" x2="15.2" y2="11.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

/**
 * Bespoke Bluetooth link glyph.
 */
export const BluetoothLinkGlyph: React.FC<GlyphProps & { active?: boolean }> = ({
  size = 16,
  active = true,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 18 18"
    fill="none"
    aria-hidden="true"
    className={className}
    style={{ display: 'block', flexShrink: 0 }}
  >
    <path
      d="M5.5 5.2L12.5 12L9 15.2V2.8L12.5 6L5.5 12.8"
      stroke={active ? 'var(--ok)' : 'currentColor'}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Auto-selects the real physical transport glyph (2.4 GHz Dongle / Wired USB-C / Bluetooth).
 */
export const ConnectionGlyph: React.FC<
  GlyphProps & { mode?: string | null; connected: boolean }
> = ({ mode, connected, size = 18, className }) => {
  const m = (mode ?? '').toLowerCase();
  if (m.includes('usb') || m.includes('wired') || m.includes('cable')) {
    return <UsbCableGlyph size={size} active={connected} className={className} />;
  }
  if (m.includes('bt') || m.includes('blue')) {
    return <BluetoothLinkGlyph size={size - 1} active={connected} className={className} />;
  }
  return <DongleGlyph size={size} active={connected} className={className} />;
};

/**
 * Bespoke Flydigi CD2 Charging Dock pedestal silhouette with 162-LED dot-matrix bar.
 */
export const DockBaseGlyph: React.FC<GlyphProps & { active?: boolean }> = ({
  size = 18,
  active = true,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
    className={className}
    style={{ display: 'block', flexShrink: 0 }}
  >
    {/* Angled CD2 dock housing */}
    <path
      d="M4.5 14.8L6.2 6.4C6.4 5.6 7.1 5 7.9 5H12.1C12.9 5 13.6 5.6 13.8 6.4L15.5 14.8H4.5Z"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.1 : 0}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    {/* Base plate */}
    <line x1="2.8" y1="15.2" x2="17.2" y2="15.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    {/* Mini dot-matrix LED cells on dock face */}
    <rect
      x="7.6"
      y="8.4"
      width="1.3"
      height="1.3"
      rx="0.3"
      fill={active ? 'var(--accent)' : 'currentColor'}
      opacity={active ? 1 : 0.35}
    />
    <rect
      x="9.5"
      y="8.4"
      width="1.3"
      height="1.3"
      rx="0.3"
      fill={active ? 'var(--ok)' : 'currentColor'}
      opacity={active ? 1 : 0.35}
    />
    <rect
      x="11.4"
      y="8.4"
      width="1.3"
      height="1.3"
      rx="0.3"
      fill={active ? 'var(--accent)' : 'currentColor'}
      opacity={active ? 1 : 0.35}
    />
    <rect
      x="8.5"
      y="10.8"
      width="3.2"
      height="1.3"
      rx="0.4"
      fill={active ? 'var(--ok)' : 'currentColor'}
      opacity={active ? 0.9 : 0.3}
    />
  </svg>
);

/**
 * Hardware digital square-wave pulse icon for polling rate / live HID stream.
 */
export const PollingWaveGlyph: React.FC<GlyphProps & { active?: boolean }> = ({
  size = 15,
  active = true,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 18 18"
    fill="none"
    aria-hidden="true"
    className={className}
    style={{ display: 'block', flexShrink: 0 }}
  >
    <path
      d="M1.5 10.5H4.2V5.5H7.2V12.5H10.5V5.5H13.5V10.5H16.5"
      stroke={active ? 'currentColor' : 'var(--ink-faint)'}
      strokeWidth="1.45"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
  </svg>
);

/**
 * Live-fill hardware battery meter SVG with proportional charge level and charging bolt.
 */
export const BatteryMeterGlyph: React.FC<
  GlyphProps & { percent: number | null; charging?: boolean }
> = ({ percent, charging = false, size = 18, className }) => {
  const known = typeof percent === 'number' && Number.isFinite(percent);
  const clamped = known ? Math.max(0, Math.min(100, percent)) : 0;
  const fillWidth = known ? Math.max(1.2, (clamped / 100) * 10.4) : 0;
  const fillColor = charging
    ? 'var(--ok)'
    : clamped <= 15
      ? 'var(--err)'
      : clamped <= 30
        ? 'var(--warn)'
        : 'var(--ok)';

  return (
    <svg
      width={size}
      height={Math.round(size * 0.72)}
      viewBox="0 0 20 14"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {/* Battery shell */}
      <rect
        x="1.5"
        y="2.5"
        width="14.5"
        height="9"
        rx="1.6"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      {/* Positive terminal nub */}
      <path
        d="M17.2 5.2V8.8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      {/* Proportional charge fill */}
      {known && (
        <rect
          x="3.5"
          y="4.5"
          width={fillWidth}
          height="5"
          rx="0.6"
          fill={fillColor}
        />
      )}
      {charging && (
        <path
          d="M9.6 3.4L7.4 7.3H9.2L8.4 10.6L11.2 6.5H9.3L9.6 3.4Z"
          fill="#ffffff"
          stroke="var(--ink)"
          strokeWidth="0.45"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};

/**
 * SMD Flash Memory IC glyph for onboard flash / unsaved slot indicator.
 */
export const FlashMemoryGlyph: React.FC<GlyphProps & { tone?: 'warn' | 'ok' | 'accent' }> = ({
  size = 15,
  tone = 'warn',
  className,
}) => {
  const color =
    tone === 'ok' ? 'var(--ok)' : tone === 'accent' ? 'var(--accent)' : 'var(--warn)';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0, color }}
    >
      <rect x="4.5" y="4.5" width="9" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="7" y="7" width="4" height="4" rx="0.5" fill="currentColor" opacity="0.28" />
      <path
        d="M7 2V4.5M11 2V4.5M7 13.5V16M11 13.5V16M2 7H4.5M2 11H4.5M13.5 7H16M13.5 11H16"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
};

/**
 * Audio-to-Haptics DSP bars glyph (running / paused / stopped).
 */
export const HapticsEngineGlyph: React.FC<
  GlyphProps & { state: 'running' | 'paused' | 'stopped' }
> = ({ size = 15, state, className }) => {
  const color =
    state === 'running' ? 'var(--ok)' : state === 'paused' ? 'var(--warn)' : 'var(--ink-faint)';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0, color }}
    >
      <line x1="3" y1="7" x2="3" y2="11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line
        x1="7"
        y1={state === 'running' ? '3.5' : '6.5'}
        x2="7"
        y2={state === 'running' ? '14.5' : '11.5'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <line
        x1="11"
        y1={state === 'running' ? '5' : '6.5'}
        x2="11"
        y2={state === 'running' ? '13' : '11.5'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <line x1="15" y1="7.5" x2="15" y2="10.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
};
