/**
 * @module advisor/config/assistant
 * @description
 *   Single source of truth for the AI relationship manager's identity.
 *   Re-scope it here and the whole advisor surface follows (hero, composer
 *   placeholder, footnote). To rename it, change shared/lib/assistantName.ts.
 *
 * @owner Ficium Engineering
 */

import { ASSISTANT_NAME } from '@/shared/lib/assistantName'

export const ASSISTANT = {
  /** Display name of the assistant. */
  name: ASSISTANT_NAME,
  /** One-line positioning shown under the name in the hero. */
  role: 'Your private relationship manager — across your whole financial life',
  /** Attribution shown in the footnote. */
  poweredBy: 'powered by Claude',
} as const

/** Time-of-day greeting, e.g. "Good evening". */
export function greetingFor(date = new Date()): string {
  const h = date.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
