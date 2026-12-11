import type { NotificationAdminResponse } from '@ccq/contracts';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';

import { adminKey, BackToAdmin } from '@/admin/shared';
import { SkeletonRows } from '@/components';
import { ErrorState } from '@/components/ErrorState';
import { PageHeader } from '@/components/PageHeader';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { absoluteTime } from '@/lib/time';
import { useDocumentTitle } from '@/shell/useDocumentTitle';

export const Route = createFileRoute('/admin/notifications')({ component: NotificationsAdminPage });

type Mode = NotificationAdminResponse['types'][number]['effective'];

const MODE: Record<Mode, string> = {
  immediate: 'Email as it happens',
  daily_digest: 'One email each morning',
  none: 'In the app only',
};

const MAIL_MODE: Record<NotificationAdminResponse['mail']['mode'], string> = {
  graph: 'Microsoft 365 shared mailbox',
  smtp: 'SMTP relay',
  fake: 'Test mode: nothing leaves the server',
};

/**
 * FB-56 (N1210-17): one read-only page for "is email on?": every notice, who receives it, how it is
 * emailed (as built, and after the `email_default_modes` setting), and whether email is live. Change the
 * modes in App settings; each person switches their own email on their preferences page.
 */
function NotificationsAdminPage() {
  useDocumentTitle('Notifications');
  const view = useQuery({ queryKey: adminKey('notifications'), queryFn: api.notificationAdmin });
  return (
    <div className="grid max-w-5xl gap-4" data-testid="admin-notifications">
      <div>
        <BackToAdmin />
        <PageHeader
          className="mb-0"
          title="Notifications"
          description="Every notice QuoteFlow sends, who gets it and whether it is also emailed. In the app every notice always shows in the bell. To change which notices email, edit email_default_modes in App settings."
        />
      </div>
      {view.isPending ? (
        <SkeletonRows rows={6} />
      ) : view.isError ? (
        <ErrorState error={view.error} onRetry={() => void view.refetch()} />
      ) : (
        <>
          <Card className="grid gap-2 p-4" data-testid="email-live">
            <h2 className="font-display text-lg">Is email live?</h2>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted-foreground">Sending through</dt>
              <dd data-testid="mail-mode">{MAIL_MODE[view.data.mail.mode]}</dd>
              <dt className="text-muted-foreground">Sender mailbox</dt>
              <dd>{view.data.mail.senderSet ? 'Set' : 'Not set'}</dd>
              <dt className="text-muted-foreground">Email switch</dt>
              <dd>{view.data.mail.emailEnabled ? 'On' : 'Off: every notice is in the app only'}</dd>
              <dt className="text-muted-foreground">Last email sent</dt>
              <dd data-testid="last-sent">
                {view.data.mail.lastSentAt ? absoluteTime(view.data.mail.lastSentAt) : 'None yet'}
              </dd>
              <dt className="text-muted-foreground">Last 30 days</dt>
              <dd>
                {view.data.mail.sentLast30Days} sent, {view.data.mail.failedLast30Days} failed,{' '}
                {view.data.mail.waiting} waiting to send
              </dd>
            </dl>
            {!view.data.overridesValid && (
              <p role="status" className="text-destructive text-sm">
                The email_default_modes setting cannot be read, so every notice is emailed as built.
              </p>
            )}
          </Card>
          <Card className="gap-0 p-2">
            <ul className="divide-y" data-testid="notification-types">
              {view.data.types.map((t) => (
                <li
                  key={t.type}
                  className="grid gap-1 px-2 py-3 sm:grid-cols-[1fr_14rem]"
                  data-testid={`notification-type-${t.type}`}
                >
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium">{t.label}</span>
                    <span className="text-muted-foreground text-xs">{t.recipients}</span>
                    <code className="text-muted-foreground text-xs break-all">{t.type}</code>
                  </div>
                  <div className="grid content-start gap-0.5 text-sm">
                    <span>{MODE[t.effective]}</span>
                    {t.overridden && (
                      <span className="text-muted-foreground text-xs">
                        Changed in App settings (built as: {MODE[t.builtIn].toLowerCase()})
                      </span>
                    )}
                    {t.locked && (
                      <span className="text-muted-foreground text-xs">
                        System notice: always in the app only
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-muted-foreground text-sm">
            Your own email choices are on{' '}
            <Link to="/me/preferences" className="text-emphasis underline-offset-4 hover:underline">
              Email preferences
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}
