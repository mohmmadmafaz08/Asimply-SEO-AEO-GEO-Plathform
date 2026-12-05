import { CircleAlert, CircleCheck, CircleDashed, CircleDot } from 'lucide-react';
import type { ComparisonClass } from '@/src/lib/api/auditComparisonApi';
import type { Comparison } from '@/src/lib/api/auditLinkSchemas';
import { cn } from '@/src/lib/utils';
import { CLASS_COPY, type ClassTone, classCounts, COMPARISON_CLASSES, limitationText } from '../comparisonModel';
import { Notice } from './states';

const TONE_ICON: Record<ClassTone, { icon: typeof CircleCheck; colour: string }> = {
  positive: { icon: CircleCheck, colour: 'text-[var(--success)]' },
  negative: { icon: CircleAlert, colour: 'text-[var(--high)]' },
  caution: { icon: CircleDot, colour: 'text-[var(--medium)]' },
  neutral: { icon: CircleDashed, colour: 'text-[var(--text-secondary)]' },
};

const number = (value: number) => value.toLocaleString('en');

/** A comparison class as an icon and its label (the label, not the colour, carries the meaning). */
export function ClassLabel({ cls, className }: { cls: ComparisonClass; className?: string }) {
  const { icon: Icon, colour } = TONE_ICON[CLASS_COPY[cls].tone];
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]', className)}>
      <Icon className={cn('h-3.5 w-3.5 shrink-0', colour)} aria-hidden="true" />{CLASS_COPY[cls].label}
    </span>
  );
}

/** What the comparison could assess: pages of the baseline re-examined, extractor, partial crawls, missing versions. */
function Coverage({ coverage }: { coverage: Comparison['coverage'] }) {
  return (
    <div className="space-y-2 text-[13px]">
      <p className="text-[var(--text-primary)]">
        <span className="font-semibold tabular-nums">{number(coverage.base_pages_reassessed)}</span> of {number(coverage.base_pages)} pages fetched in the
        baseline were fetched again in the current analysis ({number(coverage.compared_pages)} pages fetched).
      </p>
      {!coverage.extractor_compatible && <Notice>The page extractor differs between the analyses.</Notice>}
      {coverage.limitations.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]" aria-label="Comparison limitations">
          {coverage.limitations.map((code) => <li key={code}>{limitationText(code).text}</li>)}
        </ul>
      )}
    </div>
  );
}

type TilesProps = { counts: Record<string, number> | undefined; selected: ComparisonClass[]; onToggle?: (cls: ComparisonClass) => void };

/** Exact counts of all seven classes under the active filters (all but class); a tile toggles its class filter. */
function ClassTiles({ counts, selected, onToggle }: TilesProps) {
  const values = classCounts(counts);
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="Findings by comparison class">
      {COMPARISON_CLASSES.map((cls) => {
        const body = (
          <>
            <ClassLabel cls={cls} className="text-[12px]" />
            <span className="mt-1 block text-[22px] font-semibold tabular-nums leading-7 text-[var(--text-primary)]">{number(values[cls])}</span>
            <span className="mt-0.5 block text-[12px] leading-4 text-[var(--text-secondary)]">{CLASS_COPY[cls].summary}</span>
          </>
        );
        const frame = 'block h-full w-full rounded-[8px] border bg-[var(--bg)] px-3.5 py-3 text-left';
        return (
          <li key={cls}>
            {onToggle ? (
              <button type="button" aria-pressed={selected.includes(cls)} onClick={() => onToggle(cls)}
                className={cn(frame, 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
                  selected.includes(cls) ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)] hover:border-[var(--border-strong)]')}>
                {body}
              </button>
            ) : <div className={cn(frame, 'border-[var(--border)]')}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

type Props = { comparison: Comparison; selected: ComparisonClass[]; onToggle?: (cls: ComparisonClass) => void };

export function ComparisonSummary({ comparison, selected, onToggle }: Props) {
  const all = comparison.counts.by_class;
  const total = Object.values(all).reduce((sum, value) => sum + value, 0);
  return (
    <div className="space-y-4">
      <section aria-labelledby="compare-coverage" className="space-y-2">
        <h2 id="compare-coverage" className="text-[14px] font-semibold text-[var(--text-primary)]">Comparison coverage</h2>
        <Coverage coverage={comparison.coverage} />
      </section>
      <section aria-labelledby="compare-classes" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="compare-classes" className="text-[14px] font-semibold text-[var(--text-primary)]">How findings changed</h2>
          <span className="text-[12px] text-[var(--text-secondary)]">
            Counts follow the filters below. Without filters: {number(total)} compared findings, including analysis limitations.
          </span>
        </div>
        <ClassTiles counts={comparison.counts.matched_by_class ?? all} selected={selected} onToggle={onToggle} />
        <Notice>Resolved needs affirmative evidence from the current analysis. Superseded and not reassessed findings are not resolved.</Notice>
      </section>
    </div>
  );
}
