/**
 * @module advisor/types
 * @description Shared types for the advisor surface.
 * @owner Ficium Engineering
 */

export interface ChatMessage {
  id:   string
  role: 'ai' | 'user'
  text: string
  /** When it was said, in milliseconds. */
  at:   number
}

/** A chat as this device has it. */
export interface Chat {
  messages: ChatMessage[]
  /** The last question has no answer yet, or got none. */
  state?:   'waiting' | 'failed'
  /** Why it got none, in words for the client. */
  why?:     string
}

/** A chat in the history. */
export interface ChatSummary {
  id:     string
  /** Its first question. */
  title:  string
  lastAt: string
}

/** A common question with its ready answer, the same for everybody. */
export interface Faq {
  id:       string
  topic:    string
  question: string
  answer:   string
}
