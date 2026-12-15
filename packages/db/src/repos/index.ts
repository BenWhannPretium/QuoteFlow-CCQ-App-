/**
 * Thin typed repositories used by the API services. They read and write rows; they do not decide.
 * Every function takes a `DbOrTx`, so services compose them inside `withRequestContext`.
 */
export * from './admin-config';
export * from './analytics';
export * from './audit';
export * from './config';
export * from './dashboards';
export * from './engineering';
export * from './events';
export * from './intake';
export * from './items';
export * from './lead-review';
export * from './model-summary';
export * from './integration';
export * from './notifications';
export * from './offer-letter';
export * from './outcome';
export * from './overrides';
export * from './pipeline';
export * from './pricing';
export * from './pricing-history';
export * from './quote-read';
export * from './quotes';
export * from './records';
export * from './scoring';
export * from './timeline';
export * from './transitions';
export * from './users';
export * from './feedback';
export * from './field-flags';
export * from './terms';
export * from './requote';
// MCP-04 (P0-4): where each assistant-filled intake answer came from.
export * from './intake-field-sources';
// FB-47 (N1208-07): what the stalled-item reminder job reads.
export * from './stalled-reminders';
// FB-56 (N1210-18): offers generated and not yet recorded as sent.
export * from './offer-sent';
export * from './capacity-load';
export * from './requote-copy';
// FB-57 (N1210-19): the time budget's reads and "I need more time".
export * from './time-budget';
