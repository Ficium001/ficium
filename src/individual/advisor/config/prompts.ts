/**
 * @module advisor/config/prompts
 * @description
 *   Questions a client can tap to start a chat. Few, so they are read. The last one has the same answer for
 *   everybody: it makes room for the common questions once there are any.
 *
 *   Fixie sees the financial profile the client filled in, and rates offered on Ficium when there
 *   are enough of them (api/chat.ts). These ask only about that: not bank accounts, exchange
 *   rates or insurance policies, which it cannot see and would have to guess.
 *
 *   No figure is ever written here. One that is about the client must come from their data.
 *
 * @owner Ficium Engineering
 */

export const SUGGESTIONS = [
  'How much could I borrow?',
  'How can I pay off my debts faster?',
  'Help me grow my savings',
  'What will a bank look at?',
] as const
