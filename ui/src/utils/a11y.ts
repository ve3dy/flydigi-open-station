import type React from 'react';

/**
 * ARIA APG keyboard navigation for horizontal role="tablist" containers.
 * Supports ArrowLeft / ArrowRight (RTL-aware), Home, and End with roving focus.
 */
export function handleTablistKeyDown<T>(
  e: React.KeyboardEvent<HTMLElement>,
  items: readonly T[],
  activeIndex: number,
  onSelect: (item: T, index: number) => void,
) {
  if (items.length <= 1) return;
  const isRtl =
    typeof document !== 'undefined' &&
    (document.documentElement.dir === 'rtl' ||
      getComputedStyle(e.currentTarget).direction === 'rtl');

  const nextKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
  const prevKey = isRtl ? 'ArrowRight' : 'ArrowLeft';

  let nextIdx: number | null = null;
  if (e.key === nextKey) {
    nextIdx = (activeIndex + 1) % items.length;
  } else if (e.key === prevKey) {
    nextIdx = (activeIndex - 1 + items.length) % items.length;
  } else if (e.key === 'Home') {
    nextIdx = 0;
  } else if (e.key === 'End') {
    nextIdx = items.length - 1;
  }

  if (nextIdx === null) return;
  e.preventDefault();
  onSelect(items[nextIdx], nextIdx);

  const tablist = e.currentTarget.closest('[role="tablist"]');
  const tabs = tablist?.querySelectorAll<HTMLElement>('[role="tab"]:not(:disabled)');
  const target = tabs?.[nextIdx];
  if (target) {
    target.focus();
  }
}
