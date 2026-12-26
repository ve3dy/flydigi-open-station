import type { Transition } from 'motion/react';

/**
 * Swiss-industrial ease-out transitions matching Logi Options+ (`cubic-bezier(0.16, 1, 0.3, 1)`).
 * Zero bouncy overshoot; crisp damped glide across chrome, tabs, and overlays.
 */
const EASE_SWISS: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const SPRING_PILL: Transition = {
  duration: 0.18,
  ease: EASE_SWISS,
};

export const SPRING_SNAPPY: Transition = {
  duration: 0.16,
  ease: EASE_SWISS,
};

export const SPRING_STAGE: Transition = {
  duration: 0.24,
  ease: EASE_SWISS,
};

export const SPRING_OVERLAY: Transition = {
  duration: 0.18,
  ease: EASE_SWISS,
};
