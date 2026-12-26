import type { Transition } from 'motion/react';

/**
 * Calibrated Apple-style physical spring curves for Flydigi Open Stations.
 * Strictly zero bounce on UI chrome transitions; gentle tactile settle on hardware stages.
 */
export const SPRING_PILL: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.85,
};

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 34,
  mass: 0.9,
};

export const SPRING_STAGE: Transition = {
  type: 'spring',
  stiffness: 340,
  damping: 32,
  mass: 1,
};

export const SPRING_OVERLAY: Transition = {
  type: 'spring',
  stiffness: 440,
  damping: 36,
  mass: 0.85,
};
