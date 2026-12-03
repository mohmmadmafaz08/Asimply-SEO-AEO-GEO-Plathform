import { useEffect, useState } from 'react';

/**
 * The value once it has stopped changing for `ms` (the first render returns it at once). Typing in a
 * search box then sends one request when the user pauses, not one per keystroke.
 */
export function useDebounced<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
