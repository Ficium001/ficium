/**
 * @component WhatItSees
 * @description That Fixie is an AI, and what it can and cannot see.
 * @owner Ficium Engineering
 */

import { ASSISTANT } from '../config/assistant'

export const WhatItSees = () => (
  <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
    {ASSISTANT.name} is an AI, {ASSISTANT.poweredBy}. It sees the financial profile you filled in, not your bank
    accounts, cards or insurance.
  </p>
)
