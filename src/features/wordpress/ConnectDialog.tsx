import { type FormEvent, useState } from 'react';
import { Download } from 'lucide-react';
import { StatusText } from '@/src/components/shared/Dot';
import { FormField } from '@/src/components/shared/FormField';
import { Notice } from '@/src/components/shared/Notice';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import type { WpCheck, WpConnectResult } from '@/src/lib/api/wordpressSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { checkLabel, resultView } from './connectionModel';
import { useConnectWordpress } from './useWordpress';

export const CONNECTOR_DOWNLOAD = '/downloads/asimply-connector.zip';
export const EDITOR_ROLE_NOTE = 'The Editor role can edit every post and page in WordPress. Asimply’s connector limits what Asimply itself does: it reads and '
  + 'changes only the SEO title and meta description of posts and pages, through Yoast SEO or Rank Math, and only after an owner or admin approves the '
  + 'exact value. WordPress itself does not limit the Editor user this way, so keep the Application Password private and revoke it when you stop using Asimply.';

/** Every check of a connection test, with the server's message verbatim. */
export function CheckList({ checks }: { checks: WpCheck[] }) {
  if (checks.length === 0) return null;
  return (
    <ul className="divide-y divide-line border-y border-line" aria-label="Connection checks">
      {checks.map((check) => (
        <li key={check.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:gap-3">
          <StatusText tone={check.ok ? 'success' : 'critical'} className="sm:w-20">{check.ok ? 'Passed' : 'Failed'}</StatusText>
          <span className="min-w-0 text-sm">
            <span className="font-medium text-primary">{checkLabel(check.id)}</span>
            {check.message && <span className="block break-words text-xs text-secondary">{check.message}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SetupGuide() {
  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-2 pl-5 text-sm text-secondary">
        <li>
          <a href={CONNECTOR_DOWNLOAD} download className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />Download the Asimply Connector plugin
          </a>{' '}(a zip file).
        </li>
        <li>In WordPress, an administrator opens Plugins → Add New Plugin → Upload Plugin, uploads the zip file and activates it.</li>
        <li>Create a WordPress user only for Asimply (Users → Add New User) and give it the <span className="font-medium text-primary">Editor</span> role. Never use an administrator account.</li>
        <li>Signed in as that user, open Users → Profile → Application Passwords, enter the name <span className="font-medium text-primary">Asimply</span>, add it and copy the password. WordPress shows it only once.</li>
        <li>Enter that user’s username and the Application Password below.</li>
      </ol>
      <Notice tone="warning" role="note">{EDITOR_ROLE_NOTE}</Notice>
    </div>
  );
}

export function ConnectDialog({ projectId, siteUrl, open, onOpenChange, onConnected }: {
  projectId: string; siteUrl: string; open: boolean; onOpenChange: (open: boolean) => void; onConnected: (result: WpConnectResult) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [result, setResult] = useState<WpConnectResult | null>(null);
  const connect = useConnectWordpress(projectId);
  const failed = result && !result.connected ? resultView(result) : null;
  const close = (next: boolean) => {
    if (!next) {
      setPassword('');
      setResult(null);
      connect.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const applicationPassword = password;
    // The password leaves the form at once: it is sent once and never kept in the browser.
    setPassword('');
    setResult(null);
    connect.mutate({ username, applicationPassword }, {
      onSuccess: (answer) => {
        setResult(answer);
        if (answer.connected) {
          onConnected(answer);
          close(false);
        }
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Connect WordPress</DialogTitle>
          <DialogDescription>Asimply connects through its connector plugin and an Application Password. Connecting changes nothing on your site.</DialogDescription>
        </DialogHeader>
        <form className="space-y-6" onSubmit={submit}>
          <section className="space-y-2" aria-label="Setup guide">
            <h3 className="text-sm font-semibold text-primary">Before you connect</h3>
            <SetupGuide />
          </section>
          <div className="space-y-5">
            <FormField id="wp-site-url" label="Site URL" hint="The verified domain of this project. It cannot be changed here.">
              {(control) => <Input {...control} value={siteUrl} readOnly className="font-mono text-xs" />}
            </FormField>
            <FormField id="wp-username" label="WordPress username">
              {(control) => <Input {...control} value={username} maxLength={60} autoComplete="off" spellCheck={false} onChange={(event) => setUsername(event.target.value)} />}
            </FormField>
            <FormField id="wp-app-password" label="Application Password" hint="Sent once over HTTPS, stored encrypted on the server and never shown again.">
              {(control) => <Input {...control} type="password" value={password} maxLength={200} autoComplete="new-password" spellCheck={false}
                onChange={(event) => setPassword(event.target.value)} />}
            </FormField>
          </div>
          {connect.isError && <p role="alert" className="text-sm text-critical">{errorMessage(connect.error, 'Could not connect WordPress.')}</p>}
          {failed && result && (
            <div role="alert" className="space-y-2">
              <Notice tone="critical" title={`${failed.label}. Nothing was stored.`}>{failed.detail}</Notice>
              <CheckList checks={result.checks} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" loading={connect.isPending} disabled={!username.trim() || !password.trim()}>Connect WordPress</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
