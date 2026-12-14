import type {
  LikeItemCandidate,
  LikeItemSources,
  LikeItemSuggestionsResponse,
  LikeItemTargetField,
  LikeItemUseSection,
} from '@ccq/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { useCan } from '@/auth/hooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePublicConfig } from '@/config/public-config';
import { api } from '@/lib/api';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { likeItemFinderEnabled, likeItemSpecsQuery, type LikeItemFinderSpecs } from './model';

/**
 * FB-60 (N1210-23, also N1209-11 and N1209-01 to -04; Ben's brief 2026-12-14): the like-item finder under
 * the like item (intake) and the like-item note (Engineering tab).
 *
 * 1. A search: the KAM types part of an item name, item number, description or mold number and sees
 *    ranked results as they type (about 250 ms after the last key, at least two characters, up to ten).
 *    A different resin or size is never hidden: the row says how it differs from what was entered.
 * 2. "Suggested from what you entered": same resin, same neck when known, sizes within the tolerances;
 *    "Enter … to get suggestions" until the must-haves are in. Never a guess.
 *
 * Both use the same "Use this item" button: it copies the item into the field (the person may still edit
 * it) and records an audit row with the source. Suggestions, never decisions. Hidden while
 * `like_item_finder_enabled` is off and for a role without commercial fields (Finance); the API is the
 * control (403 / 409).
 */

/** The brief: about 250 ms after the last keystroke. */
export const LIKE_ITEM_DEBOUNCE_MS = 250;
const MIN_CHARS = 2;

export const LIKE_ITEM_DISCLAIMER =
  'These are suggestions. You are still responsible for choosing the right item.';

const SOURCE_LABEL: Record<LikeItemCandidate['source'], string> = {
  pricing_history: 'Pricing history',
  salesforce: 'Salesforce products',
};

const ATTRIBUTE_WORD: Record<string, string> = {
  resin: 'resin',
  neckFinish: 'neck',
  capacity: 'capacity',
  heightMm: 'height',
  widthOrDiameterMm: 'width or diameter',
  depthMm: 'depth',
  gramWeightG: 'gram weight',
};

export interface LikeItemFinderProps {
  /** What has been entered for the item (intake) or the item on screen (Engineering). */
  specs: LikeItemFinderSpecs;
  /** Where the used suggestion goes, for the audit row (intake: `draftId`; Engineering: `quoteNumber`). */
  field: LikeItemTargetField;
  draftId?: string | null | undefined;
  quoteNumber?: string | null | undefined;
  itemId?: string | null | undefined;
  /** Copy the chosen item into the field. */
  onUse: (value: string) => void;
}

/** The settled specs, as `likeItemSpecsQuery` built them (kept as a string so the query key is stable). */
function parseSpecs(json: string): Record<string, string | number | null | undefined> {
  return JSON.parse(json) as Record<string, string | number | null | undefined>;
}

/** The finder, or nothing while it is switched off or the role reads no commercial fields. */
export function LikeItemFinder(props: LikeItemFinderProps) {
  const { data: config } = usePublicConfig();
  const canRead = useCan('quote.read.commercialFields');
  if (!canRead || !likeItemFinderEnabled(config?.settings)) return null;
  return <LikeItemFinderPanel {...props} />;
}

function LikeItemFinderPanel({
  specs,
  field,
  draftId,
  quoteNumber,
  itemId,
  onUse,
}: LikeItemFinderProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [used, setUsed] = useState<string | null>(null);
  const q = useDebouncedValue(text.trim(), LIKE_ITEM_DEBOUNCE_MS);
  const specsQuery = likeItemSpecsQuery(specs);
  const settledSpecs = useDebouncedValue(JSON.stringify(specsQuery), LIKE_ITEM_DEBOUNCE_MS);

  const search = useQuery({
    queryKey: ['like-item', 'search', q, settledSpecs],
    queryFn: () => api.likeItemSearch({ q, ...parseSpecs(settledSpecs) }),
    enabled: q.length >= MIN_CHARS,
    staleTime: 30_000,
  });
  const suggested = useQuery({
    queryKey: ['like-item', 'suggestions', settledSpecs],
    queryFn: () => api.likeItemSuggestions(parseSpecs(settledSpecs)),
    staleTime: 30_000,
  });

  const use = (c: LikeItemCandidate, section: LikeItemUseSection) => {
    onUse(c.useValue);
    setUsed(c.useValue);
    // The audit row: best effort, it never blocks the copy (the field is saved by the normal save).
    const body = { value: c.useValue, source: c.source, section, ...(itemId ? { itemId } : {}) };
    const audit =
      field === 'like_item_ref'
        ? draftId
          ? api.likeItemUse({ ...body, draftId })
          : null
        : quoteNumber
          ? api.likeItemEngUse(quoteNumber, body)
          : null;
    void audit?.catch(() => undefined);
  };

  const sources: LikeItemSources | undefined = search.data?.sources ?? suggested.data?.sources;
  const typing = text.trim() !== q;
  const searchId = `${id}-search`;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="border-line bg-muted/30 grid gap-4 rounded-md border p-3 sm:p-4"
      data-testid="like-item-finder"
    >
      <div className="grid gap-1">
        <h3 id={`${id}-title`} className="text-sm font-semibold">
          Find a like item
        </h3>
        <p className="text-muted-foreground text-xs" data-testid="like-item-disclaimer">
          {LIKE_ITEM_DISCLAIMER}
        </p>
        {sources && !sources.historyImported && (
          <p className="text-muted-foreground text-xs" data-testid="like-item-no-history">
            No pricing history has been imported yet.
          </p>
        )}
      </div>

      <div className="grid gap-2">
        <label htmlFor={searchId} className="text-sm font-medium">
          Search by item name, item number, description or mold number
        </label>
        <Input
          id={searchId}
          type="search"
          autoComplete="off"
          maxLength={100}
          placeholder="e.g. 16 oz boston round"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${searchId}-status`}
          data-testid="like-item-search"
        />
        <p id={`${searchId}-status`} className="text-muted-foreground text-xs" aria-live="polite">
          {text.trim().length > 0 && text.trim().length < MIN_CHARS
            ? `Type at least ${MIN_CHARS} characters.`
            : q.length >= MIN_CHARS && !typing
              ? search.isPending
                ? 'Searching…'
                : search.isError
                  ? 'The search did not work. Try again.'
                  : search.data && search.data.results.length === 0
                    ? 'No items match.'
                    : search.data
                      ? `${search.data.results.length} ${search.data.results.length === 1 ? 'item' : 'items'} found.`
                      : ''
              : ''}
        </p>
        {q.length >= MIN_CHARS && search.data && search.data.results.length > 0 && (
          <CandidateList
            label="Search results"
            testId="like-item-search-results"
            rows={search.data.results}
            onUse={(c) => use(c, 'search')}
          />
        )}
      </div>

      <div className="grid gap-2">
        <h4 className="text-sm font-medium">Suggested from what you entered</h4>
        <SuggestedBody
          data={suggested.data}
          pending={suggested.isPending}
          error={suggested.isError}
        />
        {suggested.data && suggested.data.results.length > 0 && (
          <CandidateList
            label="Suggested items"
            testId="like-item-suggestions"
            rows={suggested.data.results}
            onUse={(c) => use(c, 'suggested')}
          />
        )}
      </div>

      <p className="sr-only" aria-live="polite" data-testid="like-item-used">
        {used ? `Copied ${used} into the field. Check it before you save.` : ''}
      </p>
    </section>
  );
}

function SuggestedBody({
  data,
  pending,
  error,
}: {
  data: LikeItemSuggestionsResponse | undefined;
  pending: boolean;
  error: boolean;
}) {
  let message: string | null = null;
  if (pending) message = 'Looking for close items…';
  else if (error) message = 'Suggestions did not load. Try again.';
  else if (data?.status === 'needs') message = data.message;
  else if (data && data.results.length === 0) {
    message =
      !data.sources.historyHasSizes && !data.sources.salesforceEnabled
        ? 'No suggestions yet: the pricing history does not record sizes, and the Salesforce product search is not switched on. Use the search above.'
        : 'No close match. Use the search above.';
  }
  if (!message) return null;
  return (
    <p
      className="text-muted-foreground text-xs"
      aria-live="polite"
      data-testid="like-item-suggest-status"
    >
      {message}
    </p>
  );
}

function CandidateList({
  label,
  testId,
  rows,
  onUse,
}: {
  label: string;
  testId: string;
  rows: LikeItemCandidate[];
  onUse: (c: LikeItemCandidate) => void;
}) {
  return (
    <ul aria-label={label} className="divide-line grid divide-y" data-testid={testId}>
      {rows.map((c, i) => (
        <li
          key={`${c.source}:${c.itemNumber ?? c.description ?? i}:${c.requestNumber ?? ''}`}
          className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start sm:justify-between"
          data-testid="like-item-row"
        >
          <div className="grid min-w-0 gap-1 text-sm">
            <p className="break-words">
              {c.itemNumber && <span className="font-semibold">{c.itemNumber}</span>}
              {c.itemNumber && c.description ? ' · ' : ''}
              {c.description}
            </p>
            <p className="text-muted-foreground text-xs break-words">
              {[
                SOURCE_LABEL[c.source],
                c.requestNumber,
                c.moldNumber ? `mold ${c.moldNumber}` : null,
                c.plant,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {c.matched.length > 0 && (
              <p className="text-xs break-words">
                <span className="text-muted-foreground">Matches: </span>
                {c.matched.map((m) => m.text).join(', ')}
              </p>
            )}
            {c.differed.length > 0 && (
              <p className="text-xs break-words" data-testid="like-item-differs">
                <span className="text-muted-foreground">Differs: </span>
                {c.differed.map((d) => d.text).join(', ')}
              </p>
            )}
            {c.unknown.length > 0 && (
              <p className="text-muted-foreground text-xs break-words">
                Not known: {c.unknown.map((a) => ATTRIBUTE_WORD[a] ?? a).join(', ')}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            aria-label={`Use this item: ${c.useValue}`}
            onClick={() => onUse(c)}
          >
            Use this item
          </Button>
        </li>
      ))}
    </ul>
  );
}
