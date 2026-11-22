/**
 * The Google Form behind the Feedback button ("StridePlot feedback"). The pop-up opens it
 * embedded, with what the app already knows filled in: the device, the runner's latest request
 * and where the route starts. The runner can change any of it before sending.
 *
 * NEXT_PUBLIC_FEEDBACK_FORM_URL replaces the form without a code change (baked in at build
 * time); its question ids below must then match. Empty shows a placeholder.
 *
 * Question ids come from the form's pre-filled link (in Google Forms: ⋮ → Get pre-filled link,
 * answer the questions, Get link): each `entry.<number>` is one question. An empty id is
 * simply not filled in.
 */
export const FEEDBACK_FORM_URL =
  process.env.NEXT_PUBLIC_FEEDBACK_FORM_URL ??
  'https://docs.google.com/forms/d/e/1FAIpQLSdtLXeo6a8ucl7Sdu6mJOFYPWlzDF7FW_qHkVselCPd-O0HSg/viewform'

export const FEEDBACK_FIELDS = {
  /** "What were you using?": Phone · Computer · Tablet. */
  device: 'entry.1407354355',
  /** "What did you ask for?" */
  request: 'entry.1053689433',
  /** "Where were you planning a run?" */
  area: 'entry.1570238966',
}

export type FeedbackDevice = 'Phone' | 'Computer' | 'Tablet'

export interface FeedbackContext {
  device?: FeedbackDevice | null
  request?: string | null
  area?: string | null
}

/** Longest request copied into the form; the rest of a long prompt adds nothing. */
const MAX_REQUEST_CHARS = 500

/** The form's embed link, with whatever context it has a question for filled in. */
export function feedbackFormUrl(
  context: FeedbackContext,
  base: string = FEEDBACK_FORM_URL,
  fields: Partial<Record<keyof FeedbackContext, string>> = FEEDBACK_FIELDS
): string {
  if (!base) return ''
  const url = new URL(base)
  url.searchParams.set('embedded', 'true')
  const answers: [string | undefined, string | null | undefined][] = [
    [fields.device, context.device],
    [fields.request, context.request?.trim().slice(0, MAX_REQUEST_CHARS)],
    [fields.area, context.area?.trim()],
  ]
  let filled = false
  for (const [field, value] of answers) {
    if (!field || !value) continue
    url.searchParams.set(field, value)
    filled = true
  }
  if (filled) url.searchParams.set('usp', 'pp_url')
  return url.toString()
}

/**
 * Phone, tablet or computer, from the browser. iPads report themselves as a Mac, so a Mac
 * with a touch screen is a tablet.
 */
export function deviceFromBrowser(userAgent: string, maxTouchPoints = 0): FeedbackDevice {
  if (/iPad|Tablet|PlayBook|Silk/i.test(userAgent)) return 'Tablet'
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'Tablet'
  if (/Android/.test(userAgent) && !/Mobile/.test(userAgent)) return 'Tablet'
  if (/Mobi|iPhone|iPod|Android/i.test(userAgent)) return 'Phone'
  return 'Computer'
}
