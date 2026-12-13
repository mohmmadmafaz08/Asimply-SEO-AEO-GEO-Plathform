// SHA-256 helpers and the approval digest. The digest is the same bytes as wp_internal.approval_digest in the
// database, so the worker can check the approval it is about to act on independently of the database's own check.

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value) as BufferSource));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export type ApprovalParts = {
  projectId: string;
  connectionId: string;
  objectType: 'post' | 'page';
  objectId: number;
  field: 'title' | 'description';
  beforeHash: string;
  proposedValue: string;
  revision: number;
  approver: string;
};

export async function approvalDigest(parts: ApprovalParts): Promise<string> {
  return sha256Hex(['asimply-approval-v1', parts.projectId, parts.connectionId, parts.objectType, String(parts.objectId), parts.field,
    parts.beforeHash, await sha256Hex(parts.proposedValue), String(parts.revision), parts.approver].join('\n'));
}
