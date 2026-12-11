import type { MeResponse, PreferencesResponse } from '@ccq/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { useCurrentUser } from '@/auth/hooks';
import { meQueryKey } from '@/auth/permissions';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { toast } from '@/lib/toast';

import { FieldDefinitionsContext } from './context';

/**
 * FB-63 (N1210-26, Bailey Schmitt): "Show field definitions", a per-user preference saved on the server
 * (`ui.show_field_definitions`), so it follows the user to another device. On (the default, and outside
 * the signed-in app) the help under each field shows as today; off, it sits behind an "i".
 */

/** Reads the preference from the session (`GET /me`), so the first paint is right. */
export function FieldDefinitionsProvider({ children }: { children: ReactNode }) {
  const me = useCurrentUser();
  return (
    <FieldDefinitionsContext.Provider value={me.uiPreferences?.showFieldDefinitions ?? true}>
      {children}
    </FieldDefinitionsContext.Provider>
  );
}

export { useShowFieldDefinitions } from './context';

export const preferencesQueryKey = ['preferences'] as const;

/** Saves the switch; the screens change at once and go back if the save fails. */
export function useSetShowFieldDefinitions() {
  const queryClient = useQueryClient();
  const apply = (show: boolean) =>
    queryClient.setQueryData<MeResponse>(meQueryKey, (me) =>
      me ? { ...me, uiPreferences: { showFieldDefinitions: show } } : me,
    );
  return useMutation({
    mutationFn: (show: boolean) => api.updatePreferences({ ui: { showFieldDefinitions: show } }),
    onMutate: (show) => {
      const was =
        queryClient.getQueryData<MeResponse>(meQueryKey)?.uiPreferences?.showFieldDefinitions ??
        true;
      apply(show);
      return { was };
    },
    onSuccess: (next) => {
      queryClient.setQueryData<PreferencesResponse>(preferencesQueryKey, next);
      apply(next.ui.showFieldDefinitions);
    },
    onError: (err, _show, ctx) => {
      if (ctx) apply(ctx.was);
      const { title, message } = describeError(err);
      toast.error({ title, description: message, key: 'field-definitions-save' });
    },
  });
}
