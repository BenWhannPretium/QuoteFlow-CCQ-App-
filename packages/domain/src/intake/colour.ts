import { parseCerLinkUrl } from '../outcome/requote';

/**
 * FB-48 (N1209-04, provisional): the colour match form a KAM fills in for a custom colour (the Power Portal
 * form Salesforce already links). Empty until Cait Catanzaro sends the link; then the intake shows "Fill in
 * the colour match form" beside a custom colour. Never put in a notification or a PDF.
 */
export const COLOR_MATCH_FORM_URL_SETTING = 'color_match_form_url';
export const COLOR_MATCH_FORM_URL_SEED = '';

/** `app_setting.color_match_form_url`: `''` (not set) or an https URL. Returns the trimmed value. */
export const parseColorMatchFormUrl = (input: unknown): string =>
  parseCerLinkUrl(input, COLOR_MATCH_FORM_URL_SETTING);

/**
 * The link to show beside a custom colour, or null (not set, or not an https URL: an Admin's value is
 * checked on save, this is the reader's guard).
 */
export function colorMatchFormLink(setting: unknown): string | null {
  try {
    return parseColorMatchFormUrl(setting) || null;
  } catch {
    return null;
  }
}
