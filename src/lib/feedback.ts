/**
 * The Google Form behind the Feedback button. Use the form's embed link: in Google Forms,
 * Send → the "<>" (embed HTML) tab, and copy the iframe's `src`, which ends in
 * `?embedded=true`. Until it's set, the pop-up shows a placeholder.
 * NEXT_PUBLIC_FEEDBACK_FORM_URL overrides it without a code change (baked in at build time).
 */
export const FEEDBACK_FORM_URL = process.env.NEXT_PUBLIC_FEEDBACK_FORM_URL || ''
