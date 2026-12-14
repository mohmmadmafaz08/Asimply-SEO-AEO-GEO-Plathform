import { useEffect, useState } from 'react';
import { Input } from '@/src/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import type { SeoRange } from '@/src/lib/api/seoApi';
import type { SearchType } from '@/src/lib/api/seoSchemas';
import { addDays, formatRange } from '../dateRange';
import { MAX_CUSTOM_DAYS, RANGE_PRESETS, type RangePreset, SEARCH_TYPES } from '../seoParams';
import { ToggleChip } from './primitives';

const TYPE_LABELS: Record<SearchType, string> = { web: 'Web', image: 'Image', video: 'Video', news: 'News' };

export type RangeChange = { days?: RangePreset; compare?: boolean; type?: SearchType; from?: string | null; to?: string | null };

type Props = {
  days: RangePreset;
  compare: boolean;
  range: SeoRange | null;
  /** The custom range in the URL, or null when a preset is used. */
  custom: { from: string; to: string } | null;
  /** The last final day collected: a custom range cannot end later. */
  lastFinal: string | null;
  /** Shown only where the view supports other search types (Search Performance). */
  searchType?: SearchType;
  onChange: (change: RangeChange) => void;
};

/** Start and end of a custom range. Applied on change; the browser's date picker keeps both within the collected days. */
function CustomDates({ custom, lastFinal, onChange }: { custom: { from: string; to: string }; lastFinal: string; onChange: Props['onChange'] }) {
  const [from, setFrom] = useState(custom.from);
  const [to, setTo] = useState(custom.to);
  useEffect(() => { setFrom(custom.from); setTo(custom.to); }, [custom.from, custom.to]);
  const apply = (nextFrom: string, nextTo: string) => {
    if (nextFrom && nextTo && nextFrom <= nextTo && nextTo <= lastFinal && addDays(nextFrom, MAX_CUSTOM_DAYS - 1) >= nextTo) onChange({ from: nextFrom, to: nextTo });
  };
  const invalid = !from || !to || from > to || addDays(from, MAX_CUSTOM_DAYS - 1) < to;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Input type="date" aria-label="Range start" className="w-[150px]" value={from} max={to || lastFinal}
        onChange={(event) => { setFrom(event.target.value); apply(event.target.value, to); }} />
      <span className="text-xs text-muted" aria-hidden="true">to</span>
      <Input type="date" aria-label="Range end" className="w-[150px]" value={to} min={from} max={lastFinal}
        onChange={(event) => { setTo(event.target.value); apply(from, event.target.value); }} />
      {invalid && <span role="alert" className="text-xs text-critical">Choose a start before the end, at most {MAX_CUSTOM_DAYS} days.</span>}
    </div>
  );
}

/** Reporting range controls, one row above the content; the dates shown are the exact range queried. */
export function RangeBar({ days, compare, range, custom, lastFinal, searchType, onChange }: Props) {
  const choose = (value: string) => {
    if (value === 'custom') {
      if (range) onChange({ from: range.start, to: range.end });
      return;
    }
    onChange({ days: Number(value) as RangePreset, from: null, to: null });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Reporting range">
      <Select value={custom ? 'custom' : String(days)} onValueChange={choose}>
        <SelectTrigger className="w-[150px]" aria-label="Range length"><SelectValue /></SelectTrigger>
        <SelectContent>
          {RANGE_PRESETS.map((preset) => <SelectItem key={preset} value={String(preset)}>Last {preset} days</SelectItem>)}
          <SelectItem value="custom" disabled={!range}>Custom range</SelectItem>
        </SelectContent>
      </Select>
      {custom && lastFinal && <CustomDates custom={custom} lastFinal={lastFinal} onChange={onChange} />}
      <ToggleChip pressed={compare} onClick={() => onChange({ compare: !compare })}>Compare with previous period</ToggleChip>
      {searchType && (
        <Select value={searchType} onValueChange={(value) => onChange({ type: value as SearchType })}>
          <SelectTrigger className="w-[150px]" aria-label="Search type"><SelectValue /></SelectTrigger>
          <SelectContent>{SEARCH_TYPES.map((type) => <SelectItem key={type} value={type}>{TYPE_LABELS[type]} search</SelectItem>)}</SelectContent>
        </Select>
      )}
      {range && (
        <p className="text-xs text-muted">
          {formatRange(range.start, range.end)}
          {range.compareStart && range.compareEnd && <> vs {formatRange(range.compareStart, range.compareEnd)}</>}
          {searchType === undefined && ' · Web search'}
          {custom && range.end < custom.to && ' · ends at the last final day collected'}
        </p>
      )}
    </div>
  );
}
