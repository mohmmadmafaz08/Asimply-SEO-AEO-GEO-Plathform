import { type FormEvent, useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Send } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { Textarea } from '@/src/components/ui/textarea';
import { aiSourceSchema, copilotOutputSchema, type AiMessage } from '@/src/lib/api/aiSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { aiGate } from './links';
import { useAiStatus, useAskCopilot, useConversation, useConversations } from './useAi';
import { AiLabel, GateNote, Limitations, UsageText } from './components/AiMeta';
import { EvidenceChips, withLabels } from './components/Evidence';
import { RecommendationCard } from './components/RecommendationCard';

const STARTERS = ['What should I fix first on this website, and why?', 'Which pages best match my main services, and what is missing?',
  'Why might my site get few impressions in Google search?'];

function Answer({ message, projectId }: { message: AiMessage; projectId: string }) {
  const output = copilotOutputSchema.safeParse(message.payload);
  const sources = aiSourceSchema.array().catch([]).parse(message.payload?.sources ?? []);
  if (!output.success) return <p className="whitespace-pre-line text-[13px] leading-5 text-[var(--text-primary)]">{message.content}</p>;
  const data = output.data;
  return (
    <div className="space-y-3">
      <p className="whitespace-pre-line text-[13px] leading-5 text-[var(--text-primary)]">{withLabels(data.answer, sources)}</p>
      {data.points.length > 0 && (
        <ul className="space-y-2">
          {data.points.map((point, index) => (
            <li key={index} className="space-y-1 border-l-2 border-[var(--border)] pl-2.5 text-[13px] text-[var(--text-primary)]">
              <p>{withLabels(point.text, sources)}</p>
              <EvidenceChips projectId={projectId} refs={point.evidence} sources={sources} />
            </li>
          ))}
        </ul>
      )}
      {data.next_steps.map((step, index) => <RecommendationCard key={index} item={step} sources={sources} projectId={projectId} />)}
      {data.unavailable.length > 0 && (
        <div className="text-[12px] text-[var(--text-secondary)]">
          <p className="font-medium">Not answerable from the available data</p>
          <ul className="list-disc pl-5">{data.unavailable.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
      <Limitations items={data.limitations} />
      {data.validation.rejected > 0 && (
        <p className="text-[12px] text-[var(--text-secondary)]">{data.validation.rejected} unsupported item(s) were removed from this answer.</p>
      )}
    </div>
  );
}

/** The project-aware SEO Copilot: answers questions from this project's evidence only. History is private to the user. */
export function CopilotDrawer({ projectId, open, draft, draftNonce, onOpenChange }: {
  projectId: string; open: boolean; draft: string; draftNonce: number; onOpenChange: (open: boolean) => void;
}) {
  const status = useAiStatus(projectId);
  const conversations = useConversations(projectId, open);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(projectId, conversationId);
  const ask = useAskCopilot(projectId);
  const [question, setQuestion] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const gate = aiGate(status.data);

  useEffect(() => { if (draftNonce > 0) setQuestion(draft); }, [draft, draftNonce]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [conversation.data?.messages.length, ask.isPending]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!gate.canRun || ask.isPending || question.trim().length < 2) return;
    ask.mutate({ question, conversationId }, { onSuccess: (data) => { setConversationId(data.conversationId); setQuestion(''); } });
  };
  const messages = conversation.data?.messages ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined} className="max-w-2xl">
        <SheetHeader className="space-y-2">
          <div className="flex flex-wrap items-center gap-2"><SheetTitle>SEO Copilot</SheetTitle><AiLabel /></div>
          <p className="text-[12px] text-[var(--text-secondary)]">Answers come from this project's audit, Search Console data and business context, with the evidence linked. Check before acting.</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="copilot-conversation">Conversation</label>
            <select id="copilot-conversation" value={conversationId ?? ''} onChange={(event) => setConversationId(event.target.value || null)}
              className="h-8 max-w-[280px] rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[12px] text-[var(--text-primary)]">
              <option value="">New conversation</option>
              {(conversations.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.title.slice(0, 60)} · {formatDateTime(item.updatedAt)}</option>)}
            </select>
            <Button size="sm" variant="ghost" onClick={() => { setConversationId(null); setQuestion(''); }}>
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />New
            </Button>
            {status.data && <UsageText status={status.data} />}
          </div>
        </SheetHeader>
        <SheetBody className="space-y-4">
          <GateNote reason={gate.reason} />
          {conversationId && conversation.isPending ? <InlineLoading label="Loading conversation" />
            : conversation.isError ? <InlineError message={errorMessage(conversation.error, 'Could not load the conversation.')} onRetry={() => void conversation.refetch()} />
            : messages.length === 0 && !ask.isPending ? (
              <div className="space-y-2">
                <p className="text-[13px] text-[var(--text-secondary)]">Ask about this website's SEO. For example:</p>
                <ul className="space-y-1.5">
                  {STARTERS.map((starter) => (
                    <li key={starter}>
                      <button type="button" onClick={() => setQuestion(starter)}
                        className="rounded-[6px] border border-[var(--border)] px-2.5 py-1.5 text-left text-[13px] text-[var(--text-primary)] hover:border-[var(--accent)]">
                        {starter}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <ol className="space-y-4" aria-label="Conversation">
                {messages.map((message) => (
                  <li key={message.id} className={message.role === 'user' ? 'ml-8 rounded-[8px] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--text-primary)]' : ''}>
                    <span className="sr-only">{message.role === 'user' ? 'You asked:' : 'Copilot answered:'}</span>
                    {message.role === 'user' ? message.content : <Answer message={message} projectId={projectId} />}
                  </li>
                ))}
                {ask.isPending && <li role="status" className="text-[13px] text-[var(--text-secondary)]">Reading the project evidence…</li>}
              </ol>
            )}
          {ask.isError && <p role="alert" className="text-[13px] text-[var(--critical)]">{errorMessage(ask.error, 'The Copilot could not answer.')}</p>}
          <div ref={end} />
        </SheetBody>
        <form onSubmit={submit} className="space-y-2 border-t border-[var(--border)] px-6 py-4">
          <label htmlFor="copilot-question" className="sr-only">Your question</label>
          <Textarea id="copilot-question" value={question} maxLength={1000} rows={3} placeholder="Ask about this website's SEO…"
            onChange={(event) => setQuestion(event.target.value)} disabled={!gate.canRun}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(); }} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">{question.length}/1000 · Ctrl+Enter to send · each question uses one AI request</span>
            <Button type="submit" size="sm" disabled={!gate.canRun || ask.isPending || question.trim().length < 2}>
              <Send className="h-3.5 w-3.5" aria-hidden="true" />{ask.isPending ? 'Asking…' : 'Ask'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
