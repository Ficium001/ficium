import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { FormattedReply } from './FormattedReply'

const show = (text: string) => render(<FormattedReply text={text} />).container

describe('FormattedReply', () => {
  it('draws the reply from the bug report without a single code left', () => {
    const c = show([
      '**Mauritian banks typically allow total loan repayments up to 40–50% of gross income:**', '',
      '| Scenario | Max Monthly Payment | Available for New Loan |', '|----------|-------------------|-----------------------|',
      '| 40% rule | MUR 40,000 | **MUR 10,000/month** |', '| 50% rule | MUR 50,000 | **MUR 20,000/month** |', '', '---', '',
      '**What that translates to:**', '- MUR 10,000/month → **MUR 235,000** over 36 months', '- MUR 20,000/month', '', '1. First', '2. Second', '## Next step',
    ].join('\n'))
    expect(c.textContent).not.toMatch(/\*\*|\||---|##/)
    expect(c.querySelectorAll('th')).toHaveLength(3)
    expect(c.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(c.querySelectorAll('ul li')).toHaveLength(2)
    expect(c.querySelectorAll('ol li')).toHaveLength(2)
    expect(c.querySelectorAll('hr')).toHaveLength(1)
    expect(c.querySelector('td strong')?.textContent).toBe('MUR 10,000/month')
  })

  it('leaves ordinary text and sums alone', () => {
    expect(show('Rate 5% * 12 months = 3 * 4\nSecond line').textContent).toBe('Rate 5% * 12 months = 3 * 4\nSecond line')
  })

  it('hides half a pair when a reply is cut short', () => {
    expect(show('Your **liabilities').textContent).toBe('Your liabilities')
  })

  it('never makes HTML or a link from a reply', () => {
    const c = show('<img src=x onerror=alert(1)> [click](https://evil.test)')
    expect(c.querySelector('img, a')).toBeNull()
    expect(c.textContent).toBe('<img src=x onerror=alert(1)> click')
  })
})
