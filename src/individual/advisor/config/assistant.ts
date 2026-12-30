/**
 * @module advisor/config/assistant
 * @description
 *   Who the assistant is. To rename it, change shared/lib/assistantName.ts.
 *
 * @owner Ficium Engineering
 */

import { ASSISTANT_NAME } from '@/shared/lib/assistantName'

export const ASSISTANT = {
  name: ASSISTANT_NAME,
  poweredBy: 'powered by Claude',
} as const

/** Time-of-day greeting, e.g. "Good evening". */
export function greetingFor(date = new Date()): string {
  const h = date.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
