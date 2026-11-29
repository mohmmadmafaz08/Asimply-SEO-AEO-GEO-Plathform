import { z } from 'zod';

// Browser-local UI preferences only. Workspace data always comes from Supabase.
const STORAGE_KEY = 'searchos_client_state_v1';
export const CLIENT_STATE_EVENT = 'searchos-state-changed';

const clientStateSchema = z.object({
  darkMode: z.boolean().catch(false),
  activeOrgId: z.string().nullable().catch(null),
  activeProjectId: z.string().nullable().catch(null),
});

export type ClientAppState = z.infer<typeof clientStateSchema>;

export const DEFAULT_STATE: ClientAppState = {
  darkMode: false,
  activeOrgId: null,
  activeProjectId: null,
};

export function loadClientState(): ClientAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = clientStateSchema.safeParse({ ...DEFAULT_STATE, ...JSON.parse(raw) });
    return parsed.success ? parsed.data : { ...DEFAULT_STATE };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function updateClientState(
  updater: (previous: ClientAppState) => ClientAppState,
): ClientAppState {
  const next = updater(loadClientState());
  try {
    // Saving only the known keys also drops data stored by earlier versions.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable (private mode, quota); preferences then last for the session.
  }
  window.dispatchEvent(new CustomEvent(CLIENT_STATE_EVENT, { detail: next }));
  return next;
}
