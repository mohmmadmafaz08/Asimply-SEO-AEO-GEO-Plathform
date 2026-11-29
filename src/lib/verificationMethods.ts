import type { VerificationMethod } from '@/src/lib/types';

export const VERIFICATION_METHODS: { id: VerificationMethod; label: string }[] = [
  { id: 'dns_txt', label: 'DNS TXT record' },
  { id: 'html_meta', label: 'HTML meta tag' },
  { id: 'file_upload', label: 'Verification file' },
];

export function verificationMethodLabel(method: VerificationMethod): string {
  return VERIFICATION_METHODS.find((option) => option.id === method)?.label ?? method;
}
