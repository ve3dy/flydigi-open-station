import React from 'react';

interface StationLogoProps {
  size?: number;
  className?: string;
}

/**
 * Custom architectural brand emblem for Flydigi Open Stations.
 * Uses currentColor for strokes/fills plus the hardware accent node so it adapts cleanly across dark and light modes.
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
      rx="15"
      fill="var(--logo-plate-bg)"
      stroke="var(--logo-plate-border)"
      strokeWidth="2"
    />
    <path
      d="M22 16H17.5C15.0147 16 13 18.0147 13 20.5V43.5C13 45.9853 15.0147 48 17.5 48H22"
      stroke="currentColor"
      strokeWidth="3.6"
      strokeLinecap="round"
    />
    <path
      d="M42 16H46.5C48.9853 16 51 18.0147 51 20.5V43.5C51 45.9853 48.9853 48 46.5 48H42"
      stroke="currentColor"
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeOpacity="0.38"
    />
    <path
      d="M24 44V21.5C24 20.6716 24.6716 20 25.5 20H41.5L37.5 26.5H30.5V31.5H38L34.5 37.5H30.5V44H24Z"
      fill="currentColor"
    />
    <circle cx="42.5" cy="40.5" r="4" fill="var(--accent)" />
  </svg>
);
