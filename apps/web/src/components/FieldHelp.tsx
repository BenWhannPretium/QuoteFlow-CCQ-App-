import { glossaryHref } from '@ccq/domain';
import { InfoIcon } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/**
 * FB-63 (N1210-26): the glossary link a definition ends with. A new tab, so a form being filled in is
 * never left.
 */
export function GlossaryLink({ term, className }: { term: string; className?: string }) {
  return (
    <a
      href={glossaryHref(term)}
      target="_blank"
      rel="noopener"
      // Underlined: it often sits inside a line of text, so it must not rely on colour alone.
      className={cn('text-emphasis font-medium underline underline-offset-4', className)}
      data-testid="glossary-link"
      data-term={term}
    >
      More in the glossary<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/**
 * FB-63 (N1210-26): a field's definition one click away. An "i" button named "About <label>" (24 px at
 * least) opens the same help text in a popover: keyboard reachable, Escape closes it and focus returns
 * to the button. With a `term` the popover ends with the glossary link. No text and no term, no button.
 */
export function FieldHelpButton({
  label,
  text,
  term,
  className,
}: {
  label: string;
  text?: string | undefined;
  term?: string | undefined;
  className?: string;
}) {
  if (!text && !term) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* Named by hidden text, not aria-label: an aria-label is also a label, so the field's own label
            text would then find this button as well as the input (for assistive tech and getByLabel). */}
        <button
          type="button"
          data-testid="field-help-button"
          className={cn(
            'text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded-full align-middle focus-visible:ring-2 focus-visible:outline-none',
            className,
          )}
        >
          <InfoIcon className="size-4" aria-hidden="true" />
          <span className="sr-only">About {label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="grid gap-2 text-sm"
        aria-label={`Definition of ${label}`}
        data-testid="field-help-popover"
      >
        {text && <p>{text}</p>}
        {term && <GlossaryLink term={term} />}
      </PopoverContent>
    </Popover>
  );
}
