import { StatusText, type Tone } from './Dot';

const STATUS_TONES: Record<string, Tone> = {
  connected: 'success', verified: 'success', completed: 'success', approved: 'success', active: 'success',
  failed: 'critical', error: 'critical', rejected: 'critical',
  pending: 'medium', partial: 'medium', awaiting_approval: 'medium', applied_not_verified: 'medium',
  running: 'accent', connecting: 'accent', in_progress: 'accent',
};

/** A stored status as words with a tone dot. An unknown status is shown as it is, in neutral. */
export function StatusBadge({ status }: { status: string }) {
  const words = status.replace(/_/g, ' ');
  return <StatusText tone={STATUS_TONES[status.toLowerCase()] ?? 'neutral'}>{words.charAt(0).toUpperCase() + words.slice(1)}</StatusText>;
}
