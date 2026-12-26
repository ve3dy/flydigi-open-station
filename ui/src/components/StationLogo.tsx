import React from 'react';

interface StationLogoProps {
  size?: number;
  className?: string;
}

/**
 * Two-color Open Source emblem for Flydigi Open Station.
 * Faithful Flydigi winged-V crest framed inside an Open Source Initiative
 * open-bottom keyhole ring, rendered strictly in background + brand accent.
 */
export const StationLogo: React.FC<StationLogoProps> = ({ size = 28, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M19.8 55.0 A26 26 0 1 1 44.2 55.0 L41.6 50.1 A20.5 20.5 0 1 0 22.4 50.1 Z"
      fill="var(--accent)"
    />
    <path
      d="M16.8 21.2 L29.4 26.0 L31.4 30.3 L28.0 32.2 L26.6 29.2 L22.9 27.8 L27.9 36.4 L24.8 38.2 Z"
      fill="var(--accent)"
    />
    <path
      d="M47.2 21.2 L39.2 38.2 L36.1 36.4 L41.1 27.8 L37.4 29.2 L29.8 40.9 L32.0 46.2 L34.2 40.9 L32.4 38.1 L34.4 35.2 L38.2 41.1 L32.0 53.0 L25.8 41.1 L34.6 26.0 Z"
      fill="var(--accent)"
    />
  </svg>
);
