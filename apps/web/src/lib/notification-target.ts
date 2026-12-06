import type { NotificationTarget } from '@ccq/contracts';
import { notificationTaskTarget, taskTarget, type TaskKey, type TaskTarget } from '@ccq/domain';

import type { QuoteTab } from './quote-tabs';

/**
 * FB-44 (N1204-25): where a notice or a task link opens. The target comes from the domain's one table
 * (`notificationTaskTarget`: the API sends it with each notice, and the email link is built from the same
 * table), so the bell, the email and a dashboard or queue row for the same task land in the same place:
 * the tab and the section where the reader acts. On arrival the quote page opens the tab, reveals the
 * section, scrolls to it and moves focus to its first control (`focusAnchor`).
 */
export type TaskLink =
  | { to: '/quotes/$quoteNumber/review'; params: { quoteNumber: string } }
  | { to: '/intake/new'; search: { rework: string } }
  | { to: '/approvals'; search: { tab: 'to-qualify'; quote: string } }
  | {
      to: '/quotes/$quoteNumber';
      params: { quoteNumber: string };
      search: { tab?: QuoteTab };
      hash?: string;
    };

/** The link props for `target` on one quote (spread into a router `<Link>`). */
export function taskLink(target: TaskTarget | NotificationTarget, quoteNumber: string): TaskLink {
  const params = { quoteNumber };
  switch (target.kind) {
    case 'final_review':
      return { to: '/quotes/$quoteNumber/review', params };
    case 'rework':
      return { to: '/intake/new', search: { rework: quoteNumber } };
    case 'qualify':
      return { to: '/approvals', search: { tab: 'to-qualify', quote: quoteNumber } };
    case 'quote':
      return {
        to: '/quotes/$quoteNumber',
        params,
        search: target.tab ? { tab: target.tab } : {},
        ...(target.anchor ? { hash: target.anchor } : {}),
      };
  }
}

/** The address a `taskLink` goes to: the same string the email link is (a test checks every type). */
export function taskLinkHref(link: TaskLink): string {
  const path =
    'params' in link
      ? link.to.replace('$quoteNumber', encodeURIComponent(link.params.quoteNumber))
      : link.to;
  const search = new URLSearchParams(
    Object.entries('search' in link ? link.search : {}).filter(
      (e): e is [string, string] => typeof e[1] === 'string',
    ),
  ).toString();
  const hash = 'hash' in link && link.hash ? `#${link.hash}` : '';
  return `${path}${search ? `?${search}` : ''}${hash}`;
}

/** Where a notice of `type` opens (for a notice the API did not send a target with). */
export const notificationTarget = (type: string, payload: Record<string, string> = {}) =>
  notificationTaskTarget(type, payload);

/** A dashboard or queue row opening a quote for a known task (an assignment, a capacity request…). */
export const taskLinkFor = (task: TaskKey, quoteNumber: string): TaskLink =>
  taskLink(taskTarget(task), quoteNumber);
