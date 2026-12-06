import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import type { SeoRange } from '@/src/lib/api/seoApi';
import type { SearchType } from '@/src/lib/api/seoSchemas';
import { formatRange } from '../dateRange';
import { RANGE_PRESETS, type RangePreset, SEARCH_TYPES } from '../seoParams';
import { ToggleChip } from './primitives';

const TYPE_LABELS: Record<SearchType, string> = { web: 'Web', image: 'Image', video: 'Video', news: 'News' };

type Props = {
  days: RangePreset;
  compare: boolean;
  range: SeoRange | null;
  /** Shown only where the view supports other search types (Search Performance). */
  searchType?: SearchType;
  onChange: (change: { days?: RangePreset; compare?: boolean; type?: SearchType }) => void;
};

/** Reporting range controls, one row above the content; the dates shown are the exact range queried. */
export function RangeBar({ days, compare, range, searchType, onChange }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Reporting range">
      <Select value={String(days)} onValueChange={(value) => onChange({ days: Number(value) as RangePreset })}>
        <SelectTrigger className="h-8 w-[150px]" aria-label="Range length"><SelectValue /></SelectTrigger>
        <SelectContent>{RANGE_PRESETS.map((preset) => <SelectItem key={preset} value={String(preset)}>Last {preset} days</SelectItem>)}</SelectContent>
      </Select>
      <ToggleChip pressed={compare} onClick={() => onChange({ compare: !compare })}>Compare with previous period</ToggleChip>
      {searchType && (
        <Select value={searchType} onValueChange={(value) => onChange({ type: value as SearchType })}>
          <SelectTrigger className="h-8 w-[150px] whitespace-nowrap" aria-label="Search type"><SelectValue /></SelectTrigger>
          <SelectContent>{SEARCH_TYPES.map((type) => <SelectItem key={type} value={type}>{TYPE_LABELS[type]} search</SelectItem>)}</SelectContent>
        </Select>
      )}
      {range && (
        <p className="text-[12px] text-[var(--text-secondary)]">
          {formatRange(range.start, range.end)}
          {range.compareStart && range.compareEnd && <> vs {formatRange(range.compareStart, range.compareEnd)}</>}
          {searchType === undefined && ' · Web search'}
        </p>
      )}
    </div>
  );
}
