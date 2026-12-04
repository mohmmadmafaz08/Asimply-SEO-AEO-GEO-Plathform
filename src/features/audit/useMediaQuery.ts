import { useSyncExternalStore } from 'react';

/** Whether a media query matches; `fallback` where there is no window (server rendering, tests). */
export function useMediaQuery(query: string, fallback = true): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => (typeof window === 'undefined' || !window.matchMedia ? fallback : window.matchMedia(query).matches),
    () => fallback,
  );
}

/** Tailwind's md breakpoint: below it, secondary Overview sections start collapsed. */
export const WIDE_QUERY = '(min-width: 768px)';
