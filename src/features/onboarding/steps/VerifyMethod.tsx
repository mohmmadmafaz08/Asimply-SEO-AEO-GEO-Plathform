import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/src/components/ui/button';
import type { Project, VerificationMethod } from '@/src/lib/types';
import { VERIFICATION_METHODS } from '@/src/lib/verificationMethods';

const METHOD_HINTS: Record<VerificationMethod, string> = {
  dns_txt: 'Add one record where you manage the DNS of your domain.',
  html_meta: 'Paste one tag into the head of your homepage.',
  file_upload: 'Upload one text file to the root of your website.',
};

/** Native radios, so arrow keys move between the methods. */
export function MethodPicker({ value, onChange, disabled }: {
  value: VerificationMethod; onChange: (method: VerificationMethod) => void; disabled: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Verification method" className="divide-y divide-line rounded-lg border border-line">
      {VERIFICATION_METHODS.map((option) => (
        <label key={option.id} className="flex items-start gap-3 px-4 py-3 transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-hover has-[:checked]:bg-accent-soft">
          <input type="radio" name="verification-method" value={option.id} checked={value === option.id} disabled={disabled}
            aria-label={option.label} aria-describedby={`method-${option.id}`} onChange={() => onChange(option.id)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-primary">{option.label}</span>
            <span id={`method-${option.id}`} className="block text-xs text-secondary">{METHOD_HINTS[option.id]}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function instructions(method: VerificationMethod, project: Project, token: string) {
  if (method === 'dns_txt') {
    return { text: <>Add this TXT record at <span className="break-all font-mono text-xs text-primary">_asimply-verify.{project.domain}</span></>, value: token };
  }
  if (method === 'html_meta') {
    return {
      text: <>Paste this tag inside the <span className="font-mono text-xs text-primary">&lt;head&gt;</span> of your homepage</>,
      value: `<meta name="asimply-site-verification" content="${token}" />`,
    };
  }
  return {
    text: <>Upload a file to <span className="break-all font-mono text-xs text-primary">{project.normalizedUrl.replace(/\/$/, '')}/asimply-verify.txt</span> containing</>,
    value: token,
  };
}

/** What to publish on the website, with the exact value to copy. */
export function TokenInstructions({ method, project, token }: { method: VerificationMethod; project: Project; token: string }) {
  const [copied, setCopied] = useState(false);
  const { text, value } = instructions(method, project, token);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the value and copy it yourself.');
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-sm text-secondary">{text}</p>
      <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-subtle py-2 pl-3 pr-2">
        <code className="min-w-0 break-all py-1 text-xs text-primary">{value}</code>
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </Button>
      </div>
      <p className="text-xs text-muted">Keep it published until the check succeeds. DNS changes can take a while to reach us.</p>
    </div>
  );
}
