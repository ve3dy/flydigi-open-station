import type { Transition } from 'motion/react';

/**
 * Unified strong ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`),
 * shared verbatim with `--ease-out` in tokens.css. Zero bouncy overshoot.
 */
export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_PILL: Transition = {
  duration: 0.18,
  ease: EASE_OUT,
};

export const SPRING_SNAPPY: Transition = {
  duration: 0.15,
  ease: EASE_OUT,
};

export const SPRING_STAGE: Transition = {
  duration: 0.24,
  ease: EASE_OUT,
};
