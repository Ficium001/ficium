/**
 * @module advisor/lib/matchFaqs
 * @description
 *   Common questions that look like what is being typed. They are offered, never given as the answer: "Can I repay
 *   early?" and "Should I repay early?" share their words and need different answers.
 * @owner Ficium Engineering
 */

import type { Faq } from '../types'

const COMMON = new Set(('a about an and any are at be between can could do does for from get give have how i if in is it me mean ' +
  'much my need of on or should tell than that the them there this to want was what when which who why will with would you your').split(' '))

const words = (s: string): string[] =>
  [...new Set(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length > 2 && !COMMON.has(w)))]

/** "deposits" is "deposit", and "depos" is on its way to it. */
const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)))

/** The two closest, when most of what was typed is in the question. */
export function matchFaqs(typed: string, faqs: readonly Faq[]): Faq[] {
  const asked = words(typed)
  if (asked.length === 0) return []
  return faqs
    .map((faq) => {
      const has = words(faq.question)
      const found = asked.filter((w) => has.some((h) => same(w, h))).length
      return { faq, share: found / asked.length, rest: has.length - found }
    })
    .filter((m) => m.share >= 0.6)
    .sort((a, b) => b.share - a.share || a.rest - b.rest)
    .slice(0, 2)
    .map((m) => m.faq)
}
