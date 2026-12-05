import { canSeeCommercialFields } from './can';
import { isCommercialKey, toSnakeCase } from './sensitivity';
import type { Actor } from '../types/actor';

function strip(value: unknown, ancestors: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => strip(item, ancestors));
  if (value === null || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value; // Date, Map, class instances: leave intact
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isCommercialKey(key, ancestors)) continue;
    out[key] = strip(child, [...ancestors, toSnakeCase(key)]);
  }
  return out;
}

/**
 * Returns a copy of `entity` without commercial fields, unless the actor holds `quote.read.commercialFields`.
 * Works on nested objects and arrays and never mutates the input. The result is typed as `T` for convenience,
 * but commercial properties may be absent, so DTO schemas should mark them optional.
 */
export function redact<T>(entity: T, actor: Actor): T {
  if (canSeeCommercialFields(actor)) return entity;
  return strip(entity, []) as T;
}

/** An override event's value keys: they hold the overridden field's value, named by `field`. */
const OVERRIDE_VALUE_KEYS = ['from', 'to', 'fromDisplay', 'toDisplay'] as const;

/**
 * FB-42 (N1204-11): an activity event's payload as the caller may read it on the quote timeline. The
 * commercial keys go as `redact` drops them (e.g. `capital_needed`'s `prelimCapitalUsd`), and an
 * override event's values go too when the overridden `field` is itself commercial (an Admin may add one
 * to `overridable_fields`). Unchanged for an actor who holds `quote.read.commercialFields`.
 */
export function redactEventPayload(
  payload: Record<string, unknown>,
  actor: Actor,
): Record<string, unknown> {
  if (canSeeCommercialFields(actor)) return payload;
  const out = redact(payload, actor);
  if (typeof out.field === 'string' && isCommercialKey(out.field, [])) {
    for (const key of OVERRIDE_VALUE_KEYS) delete out[key];
  }
  return out;
}
