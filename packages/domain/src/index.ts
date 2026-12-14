/**
 * @ccq/domain: pure TypeScript business logic with NO I/O.
 * Never import fastify, drizzle, node:fs, fetch or any Azure SDK here, and never read the clock:
 * callers pass `now` in.
 */
export const DOMAIN_PACKAGE = '@ccq/domain' as const;

export * from './attachments';
export * from './commercial';
export * from './comments';
export * from './config';
export * from './config-admin';
export * from './engineering';
export * from './errors';
export * from './feedback';
export * from './field-flags';
export * from './flags';
export * from './help';
export * from './final-review';
export * from './intake';
export * from './lead-review';
export * from './like-item';
export * from './locks';
export * from './model-summary';
export * from './next-step';
export * from './offer-letter';
export * from './notifications';
export * from './outcome';
export * from './overrides';
export * from './policy';
export * from './pipeline';
export * from './pricing';
export * from './quote-number';
export * from './quoting-steps';
export * from './salesforce-writeback';
export * from './scoring';
export * from './time-budget';
export * from './timeline';
export * from './types';
export * from './workflow';
