import { useState } from 'react';

// Previous / Next over server cursors. The stack holds the cursor that opened each visited page (null for
// the first), so Previous returns to an exact earlier page without offsets. It belongs to one set of
// query inputs (resetKey: run, filters, sort): when they change, the stack starts again at page 1 in the
// same render, so no cursor is ever sent with inputs it was not issued for.

export type CursorStack = { key: string; stack: (string | null)[] };
export type CursorAction = { type: 'next'; cursor: string } | { type: 'previous' } | { type: 'reset' };

/** The stack for these inputs: the stored one when it belongs to them, otherwise a fresh first page. */
export function currentStack(state: CursorStack, resetKey: string): (string | null)[] {
  return state.key === resetKey ? state.stack : [null];
}

export function stepCursor(state: CursorStack, resetKey: string, action: CursorAction): CursorStack {
  const stack = currentStack(state, resetKey);
  if (action.type === 'next') return { key: resetKey, stack: [...stack, action.cursor] };
  if (action.type === 'previous') return { key: resetKey, stack: stack.length > 1 ? stack.slice(0, -1) : stack };
  return { key: resetKey, stack: [null] };
}

export function useCursorPages(resetKey: string) {
  const [state, setState] = useState<CursorStack>({ key: resetKey, stack: [null] });
  const stack = currentStack(state, resetKey);
  return {
    cursor: stack[stack.length - 1],
    pageNumber: stack.length,
    next: (cursor: string) => setState((latest) => stepCursor(latest, resetKey, { type: 'next', cursor })),
    previous: () => setState((latest) => stepCursor(latest, resetKey, { type: 'previous' })),
    reset: () => setState((latest) => stepCursor(latest, resetKey, { type: 'reset' })),
  };
}

export type CursorPages = ReturnType<typeof useCursorPages>;
