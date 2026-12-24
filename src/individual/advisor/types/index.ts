/**
 * @module advisor/types
 * @description Shared types for the advisor surface.
 * @owner Ficium Engineering
 */

import type { ElementType } from 'react'

/** Accent tones map to the design-token palette in AskRail. */
export type Tone = 'blue' | 'violet' | 'warn' | 'good'

type MessageRole = 'ai' | 'user'

/** An entry in Fixie's "remit" outline shown in the rail. */
export interface RemitItem {
  label: string
  icon:  ElementType
  tone:  Tone
}

/** A quick-ask prompt. */
export interface QuickAsk {
  label: string
}

/** A chat message in the advisor stream. */
export interface ChatMessage {
  id:       string
  role:     MessageRole
  text?:    string
  chips?:   string[]
}
