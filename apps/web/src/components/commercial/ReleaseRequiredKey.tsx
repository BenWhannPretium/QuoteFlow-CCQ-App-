import { cn } from '@/lib/utils';

/**
 * FB-41 (N1204-08; Bailey Schmitt, Dec 4: "put the asterisks in front of terms"): the one-line key for the
 * asterisks on the Commercial terms tab and on Final Review's Terms and Legal. The markers are the app's
 * one style (`RequiredLabel`), on exactly what Final Review needs (`required.ts`, from the same config the
 * G4 rule reads); this line says what they mean there. Nothing is refused earlier than before.
 *
 * Reads "Fields marked * are needed before Final Review can release the offer." (a screen reader hears
 * "marked with an asterisk").
 */
export function ReleaseRequiredKey({ className }: { className?: string }) {
  return (
    <p
      className={cn('text-muted-foreground text-xs', className)}
      data-testid="release-required-key"
    >
      Fields marked{' '}
      <span aria-hidden="true" className="text-destructive font-semibold">
        *
      </span>
      <span className="sr-only">with an asterisk</span> are needed before Final Review can release
      the offer.
    </p>
  );
}
