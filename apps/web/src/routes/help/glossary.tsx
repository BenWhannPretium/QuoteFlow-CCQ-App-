import { GLOSSARY_DEFINITION_TO_COME, parseGlossaryTerms, type GlossaryTerm } from '@ccq/domain';
import { createFileRoute } from '@tanstack/react-router';
import { InfoIcon, SearchIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';

import { ErrorState, PageHeader, SkeletonRows } from '@/components';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { usePublicConfig } from '@/config/public-config';
import { useDocumentTitle } from '@/shell/useDocumentTitle';

export const Route = createFileRoute('/help/glossary')({ component: GlossaryPage });

const matches = (t: GlossaryTerm, q: string) =>
  !q ||
  [t.term, t.plain, t.whenToUse, t.example ?? '', t.key].some((s) => s.toLowerCase().includes(q));

/**
 * FB-63 (N1210-26): the glossary, from the setting `glossary_terms` (provisional; Admins edit it in the
 * settings editor). Every signed-in role reads it (it comes with the public config); the filter is in the
 * page, no new API. Each term has an anchor (`#<key>`) that the fields' "i" links to.
 */
function GlossaryPage() {
  useDocumentTitle('Glossary');
  const config = usePublicConfig();
  const terms = useMemo(
    () =>
      parseGlossaryTerms(config.data?.settings.glossary_terms).sort((a, b) =>
        a.term.localeCompare(b.term),
      ),
    [config.data],
  );
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const shown = terms.filter((t) => matches(t, q));
  const byKey = new Map(terms.map((t) => [t.key, t]));
  const filterId = useId();

  // A link from a field's "i" opens at its term: scroll to it and move focus there once the terms load.
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (!key || terms.length === 0) return;
    const el = document.getElementById(key);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      el.focus({ preventScroll: true });
    }
  }, [terms.length]);

  return (
    <div className="grid max-w-3xl gap-4" data-testid="glossary-page">
      <PageHeader
        className="mb-0"
        title="Glossary"
        description="Plain words for the terms used in QuoteFlow, and when to use them."
      />
      <p
        role="note"
        className="bg-secondary text-secondary-foreground rounded-card flex gap-2 p-3 text-sm"
        data-testid="glossary-review-note"
      >
        <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Definitions are being reviewed; ask Bailey Schmitt if one is wrong.
      </p>
      <div className="relative">
        <label htmlFor={filterId} className="sr-only">
          Filter the glossary
        </label>
        <SearchIcon
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          id={filterId}
          type="search"
          placeholder="Filter terms"
          className="h-11 w-full pl-8 sm:w-80"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          data-testid="glossary-filter"
        />
      </div>
      {config.isPending ? (
        <SkeletonRows rows={6} />
      ) : config.isError ? (
        <ErrorState error={config.error} onRetry={() => void config.refetch()} />
      ) : (
        <>
          <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
            {terms.length === 0
              ? 'No terms yet.'
              : `${shown.length} of ${terms.length} ${terms.length === 1 ? 'term' : 'terms'}`}
          </p>
          <Card className="gap-0 p-2">
            <dl className="divide-y">
              {shown.map((t) => (
                <div
                  key={t.key}
                  id={t.key}
                  tabIndex={-1}
                  className="grid scroll-mt-20 gap-1 px-2 py-3 focus-visible:outline-none target:bg-accent/40"
                  data-testid="glossary-term"
                  data-term={t.key}
                >
                  <dt className="font-semibold">{t.term}</dt>
                  <dd
                    className={
                      t.plain === GLOSSARY_DEFINITION_TO_COME
                        ? 'text-muted-foreground text-sm italic'
                        : 'text-sm'
                    }
                  >
                    {t.plain}
                  </dd>
                  {t.whenToUse && (
                    <dd className="text-sm">
                      <span className="font-medium">When to use it: </span>
                      {t.whenToUse}
                    </dd>
                  )}
                  {t.example && (
                    <dd className="text-muted-foreground text-sm">
                      <span className="font-medium">Example: </span>
                      {t.example}
                    </dd>
                  )}
                  {t.relatedKeys.length > 0 && (
                    <dd className="text-sm">
                      <span className="text-muted-foreground">Related: </span>
                      {t.relatedKeys.map((k, i) => (
                        <span key={k}>
                          {i > 0 && ', '}
                          <a
                            href={`#${k}`}
                            className="text-emphasis underline underline-offset-4"
                            onClick={() => setFilter('')}
                          >
                            {byKey.get(k)?.term ?? k}
                          </a>
                        </span>
                      ))}
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          </Card>
        </>
      )}
    </div>
  );
}
