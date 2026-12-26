import React from 'react';

interface StationLogoProps {
  size?: number;
  className?: string;
}

/**
 * Architectural Swiss-industrial emblem for Flydigi Open Stations.
 * Flat solid geometry in currentColor + single precision mint-teal telemetry node.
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
    <rect
      x="1.5"
      y="1.5"
      width="61"
      height="61"
      rx="8"
      fill="currentColor"
      fillOpacity="0.06"
      stroke="currentColor"
      strokeOpacity="0.16"
      strokeWidth="2.5"
    />
    <path
      d="M21 16H15V48H21"
      stroke="currentColor"
      strokeWidth="3.5"
      strokeLinecap="square"
      strokeOpacity="0.45"
    />
    <path
      d="M43 16H49V48H43"
      stroke="currentColor"
      strokeWidth="3.5"
      strokeLinecap="square"
      strokeOpacity="0.45"
    />
    <path
      d="M24 44V20H41L37.5 26H30.5V31H37.5L34.5 36.5H30.5V44H24Z"
      fill="currentColor"
    />
    <rect x="39" y="37" width="7" height="7" rx="1.5" fill="var(--accent)" />
  </svg>
);
