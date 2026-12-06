import { revealCollapsed } from './collapse';

/**
 * FB-44 (N1204-25): land on a section of the page the way a task link means it. Shared, so other
 * "go to" links (Final Review's "Go to the field", later) can use it too.
 *
 * 1. Opens every collapsed section around it (and inside it).
 * 2. Scrolls it to the top of the view.
 * 3. Moves focus to the first control the person can act on in it: a control marked `data-anchor-focus`
 *    first (the payback upload button for Finance), else the first enabled, visible button, field or
 *    link outside a card's header (a section's collapse chevron is not the task), else the section's
 *    heading, else the section itself.
 *
 * A section marked `data-anchor-marked-only` (a Quoting step) takes only its marked control: when it has
 * none (the step is done, or not the reader's), its title (`data-anchor-heading`) takes the focus, not a
 * "Upload a new version" or a download that happens to come first.
 *
 * A link to one field (`data-field-anchor`, FB-41) focuses that field. A section made focusable on
 * purpose (`tabindex="-1"` in its markup: the lead's "Your decision", FB-22) takes focus itself, so it is
 * announced by name; its first control is one Tab away. Returns the element focused, or null when the
 * anchor is not on the page.
 */
export function focusAnchor(
  target: string | HTMLElement | null | undefined,
  { scroll = true }: { scroll?: boolean } = {},
): HTMLElement | null {
  const el = typeof target === 'string' ? document.getElementById(target) : (target ?? null);
  if (!el) return null;
  revealCollapsed(el);
  if (scroll) el.scrollIntoView?.({ block: 'start' });
  const focus = focusTarget(el);
  focus?.focus({ preventScroll: true });
  return focus;
}

/** Controls a person acts on. */
const CONTROLS = [
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'a[href]',
  '[tabindex]',
].join(', ');

const HEADINGS = 'h1, h2, h3, h4, [data-anchor-heading]';

/** A section whose landing is its marked control or else its heading (`chooseFocus`'s `markedOnly`). */
const MARKED_ONLY = 'data-anchor-marked-only';

/** Marks a `tabindex="-1"` this helper added (so a later visit still looks for a control first). */
const AUTO_LANDING = 'data-anchor-landing';

/** Could `el` take focus and be acted on now? */
function actionable(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute('tabindex') === '-1') return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  // Rendered: not in a `display: none` or `visibility: hidden` subtree (where the browser can tell).
  return typeof el.checkVisibility === 'function'
    ? el.checkVisibility({ visibilityProperty: true })
    : true;
}

/** One control inside a section, as `chooseFocus` weighs it. */
export interface FocusCandidate<T> {
  el: T;
  /** Marked `data-anchor-focus`: the control the section's task is about. */
  marked: boolean;
  /** In a card's header (the collapse chevron): never the task. */
  inHeader: boolean;
  /** Enabled, visible and reachable by keyboard. */
  actionable: boolean;
}

/**
 * The control a task link focuses, in document order: the first actionable marked one, else (unless
 * `markedOnly`) the first actionable one outside a card header; null when there is none (the heading
 * takes focus instead).
 */
export function chooseFocus<T>(
  candidates: readonly FocusCandidate<T>[],
  { markedOnly = false }: { markedOnly?: boolean } = {},
): T | null {
  const marked = candidates.find((c) => c.marked && c.actionable)?.el;
  if (marked !== undefined || markedOnly) return marked ?? null;
  return candidates.find((c) => !c.inHeader && c.actionable)?.el ?? null;
}

/** The element `focusAnchor` focuses inside `el`. */
export function focusTarget(el: HTMLElement): HTMLElement | null {
  if (el.hasAttribute('data-field-anchor')) {
    // FB-41 (N1204-07): a link to one field focuses it.
    if (el.matches('input, select, textarea, button')) return el;
    return (
      el.querySelector<HTMLElement>('input, select, textarea, button') ??
      (el.hasAttribute('tabindex') ? el : null)
    );
  }
  // A landing made focusable on purpose (not by the fallback below) takes focus itself.
  if (el.getAttribute('tabindex') === '-1' && !el.hasAttribute(AUTO_LANDING)) return el;
  const control = chooseFocus(
    [...el.querySelectorAll<HTMLElement>(CONTROLS)].map((c) => ({
      el: c,
      marked: c.hasAttribute('data-anchor-focus'),
      inHeader: c.closest('[data-slot="card-header"]') !== null,
      actionable: actionable(c),
    })),
    { markedOnly: el.hasAttribute(MARKED_ONLY) },
  );
  if (control) return control;
  const heading = el.matches(HEADINGS) ? el : el.querySelector<HTMLElement>(HEADINGS);
  const landing = heading ?? el;
  // A heading or a section is not focusable by itself: it takes focus from code only.
  if (!landing.hasAttribute('tabindex')) {
    landing.setAttribute('tabindex', '-1');
    landing.setAttribute(AUTO_LANDING, '');
  }
  return landing;
}
