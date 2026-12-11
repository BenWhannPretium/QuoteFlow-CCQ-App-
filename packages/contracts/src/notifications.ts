import { z } from 'zod';

// ── Notifications (B-18): the in-app feed and per-user email preferences ─────────────────────────

/**
 * FB-44 (N1204-25): where a notice opens, from the domain's one table (`notificationTaskTarget`, the same
 * one its email link uses): a quote tab at a section (`anchor`; a null tab opens the reader's own), the
 * Final Review screen, the KAM's rework, or To qualify with the quote's card open.
 */
export const NotificationTarget = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('quote'),
    tab: z
      .enum(['overview', 'engineering', 'capacity', 'quoting', 'commercial', 'attachments'])
      .nullable(),
    anchor: z.string().nullable(),
  }),
  z.object({ kind: z.literal('final_review') }),
  z.object({ kind: z.literal('rework') }),
  z.object({ kind: z.literal('qualify') }),
]);
export type NotificationTarget = z.infer<typeof NotificationTarget>;

export const NotificationItem = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  quoteNumber: z.string().nullable(),
  createdAt: z.string(),
  readAt: z.string().nullable(),
  /** FB-44: where opening it goes (with the notice's own facts, e.g. which part was submitted). */
  target: NotificationTarget,
});
export type NotificationItem = z.infer<typeof NotificationItem>;

/** GET /api/v1/notifications. Newest first; `cursor` is the previous page's `nextCursor`. */
export const NotificationListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
  /** `true` = unread only. */
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;

export const NotificationListResponse = z.object({
  /** Unread in-app notifications in total (the bell badge), not just on this page. */
  unread: z.number().int(),
  items: z.array(NotificationItem),
  nextCursor: z.string().nullable(),
});
export type NotificationListResponse = z.infer<typeof NotificationListResponse>;

export const NotificationIdParams = z.object({ id: z.uuid() });

export const MarkNotificationsReadResponse = z.object({ marked: z.number().int() });
export type MarkNotificationsReadResponse = z.infer<typeof MarkNotificationsReadResponse>;

export const MarkNotificationReadResponse = z.object({ unread: z.number().int() });
export type MarkNotificationReadResponse = z.infer<typeof MarkNotificationReadResponse>;

/** One notification type the user can opt out of email for. In-app cannot be switched off. */
export const EmailPreference = z.object({
  type: z.string(),
  label: z.string(),
  description: z.string(),
  /** `daily_digest` = one email at 7:00 AM Central, not one per item. */
  delivery: z.enum(['immediate', 'daily_digest']),
  enabled: z.boolean(),
});
export type EmailPreference = z.infer<typeof EmailPreference>;

/** GET /api/v1/me/preferences. */
export const PreferencesResponse = z.object({
  email: z.array(EmailPreference),
  /** False when the app sends no email at all (in-app only), so the page can say so. */
  emailAvailable: z.boolean(),
  /** FB-63 (N1210-26): screen preferences that follow the user to any device. */
  ui: z.object({
    /** Show the help under each field (true, the default) or behind an "i" (false). */
    showFieldDefinitions: z.boolean(),
  }),
});
export type PreferencesResponse = z.infer<typeof PreferencesResponse>;

/**
 * PUT /api/v1/me/preferences. Only the types sent change; an unknown type is a 422. FB-63: `ui` carries
 * the screen preferences; either part may be left out.
 */
export const UpdatePreferencesBody = z
  .object({
    email: z.record(z.string().max(80), z.boolean()).optional(),
    ui: z.object({ showFieldDefinitions: z.boolean().optional() }).strict().optional(),
  })
  .strict();
export type UpdatePreferencesBody = z.infer<typeof UpdatePreferencesBody>;

/**
 * FB-56 (N1210-17): GET /api/v1/admin/notifications, read-only. Every notice type, how it is emailed
 * (built in, and after `email_default_modes`), who receives it, and whether email is live. Counts only:
 * never an address or a body.
 */
export const EmailMode = z.enum(['immediate', 'daily_digest', 'none']);
export const NotificationTypeAdminView = z.object({
  type: z.string(),
  label: z.string(),
  /** Who receives it (the catalogue's description). */
  recipients: z.string(),
  builtIn: EmailMode,
  /** After `email_default_modes`. */
  effective: EmailMode,
  /** `email_default_modes` names the type. */
  overridden: z.boolean(),
  /** A system notice that stays in-app whatever the setting says. */
  locked: z.boolean(),
});
export type NotificationTypeAdminView = z.infer<typeof NotificationTypeAdminView>;
export const NotificationAdminResponse = z.object({
  mail: z.object({
    /** `MAIL_MODE`: fake (nothing leaves the server), smtp, or graph (the shared mailbox). */
    mode: z.enum(['fake', 'smtp', 'graph']),
    /** A sender mailbox is configured (`MAIL_FROM`); the address itself is not shown. */
    senderSet: z.boolean(),
    /** `email_notifications_enabled`. */
    emailEnabled: z.boolean(),
    lastSentAt: z.string().nullable(),
    sentLast30Days: z.number().int(),
    failedLast30Days: z.number().int(),
    waiting: z.number().int(),
  }),
  /** `email_default_modes` could be read (false: it is malformed and treated as empty). */
  overridesValid: z.boolean(),
  types: z.array(NotificationTypeAdminView),
  /** In-app-only types that "email everything" would turn on (for the business to approve). */
  everythingCandidates: z.array(z.string()),
});
export type NotificationAdminResponse = z.infer<typeof NotificationAdminResponse>;

export const NOTIFICATION_PROBLEM_CODES = {
  notFound: 'not_found',
  badCursor: 'bad_cursor',
  unknownType: 'unknown_notification_type',
} as const;
