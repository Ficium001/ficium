/**
 * @module advisor/config/prompts
 * @description
 *   What the client can tap to ask Fixie, and the topics she covers.
 *
 *   Fixie sees the financial profile the client filled in, and rates offered on Ficium when there
 *   are enough of them (api/chat.ts). Prompts ask only about that: not bank accounts, exchange
 *   rates or insurance policies, which she cannot see and would have to guess.
 *
 *   No figure is ever written here. One that is about the client must come from their data.
 *
 * @owner Ficium Engineering
 */

import {
  Building2, PiggyBank, TrendingUp, ArrowLeftRight,
  CreditCard, ShieldCheck, Wallet,
} from 'lucide-react'
import type { QuickAsk, RemitItem } from '../types'

/** Quick-ask prompts, in the side rail. */
export const QUICK_ASKS: QuickAsk[] = [
  { label: 'Review my income and spending' },
  { label: 'Should I refinance my home loan?' },
  { label: 'How much could I borrow?' },
  { label: 'How can I pay off my debts faster?' },
  { label: 'Help me grow my savings' },
  { label: 'Improve my credit health' },
  { label: 'What will a bank look at?' },
]

/** Short prompt chips, under the opening message and on mobile. */
export const QUICK_CHIPS: string[] = [
  'Review my income and spending',
  'Refinance my home loan',
  'How much could I borrow?',
  'Pay off my debts faster',
  'Grow my savings',
  'Improve my credit health',
]

/** Fixie's remit: the topics she can talk through. */
export const REMIT: RemitItem[] = [
  { label: 'Accounts & everyday banking', icon: Wallet,        tone: 'blue'   },
  { label: 'Cards & credit',              icon: CreditCard,    tone: 'violet' },
  { label: 'Home & property finance',     icon: Building2,     tone: 'blue'   },
  { label: 'Savings & deposits',          icon: PiggyBank,     tone: 'warn'   },
  { label: 'FX & transfers',              icon: ArrowLeftRight, tone: 'blue'  },
  { label: 'Investments & wealth',        icon: TrendingUp,    tone: 'good'   },
  { label: 'Insurance & protection',      icon: ShieldCheck,   tone: 'violet' },
]
