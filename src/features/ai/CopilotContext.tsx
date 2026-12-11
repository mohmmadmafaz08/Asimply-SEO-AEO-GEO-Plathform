import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { CopilotDrawer } from './CopilotDrawer';

type CopilotControl = { open: (question?: string) => void };

const CopilotContext = createContext<CopilotControl | null>(null);

/** One Copilot drawer per project workspace; any screen can open it, optionally with a question to edit. */
export function CopilotProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; draft: string; nonce: number }>({ open: false, draft: '', nonce: 0 });
  const open = useCallback((question?: string) => setState((current) => ({ open: true, draft: question ?? '', nonce: current.nonce + 1 })), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <CopilotContext.Provider value={value}>
      {children}
      <CopilotDrawer key={projectId} projectId={projectId} open={state.open} draft={state.draft} draftNonce={state.nonce}
        onOpenChange={(next) => setState((current) => ({ ...current, open: next }))} />
    </CopilotContext.Provider>
  );
}

/** Null outside a project workspace (for example in isolated component tests). */
export function useCopilot(): CopilotControl | null {
  return useContext(CopilotContext);
}
