import type { Transition } from 'motion/react';

/**
 * Unified strong ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`),
 * shared verbatim with `--ease-out` in tokens.css. Zero bouncy overshoot.
 */
export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const EASE_EXIT: [number, number, number, number] = [0.4, 0, 1, 1];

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

/** Asymmetric stage hero choreography: fast clean exit, slight lead-in for crisp arrival without muddy overlap. */
export const STAGE_HERO_ENTER: Transition = {
  duration: 0.28,
  delay: 0.05,
  ease: EASE_OUT,
};

export const STAGE_HERO_EXIT: Transition = {
  duration: 0.12,
  ease: EASE_EXIT,
};

/** Anchored UI copy & controls crossfade (composite-only opacity + small y-glide, never scaled). */
export const STAGE_CONTENT_ENTER: Transition = {
  duration: 0.22,
  delay: 0.04,
  ease: EASE_OUT,
};

export const STAGE_CONTENT_EXIT: Transition = {
  duration: 0.11,
  ease: EASE_EXIT,
};
