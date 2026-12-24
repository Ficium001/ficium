/**
 * @component FormattedReply
 * @description Shows Fixie's reply as formatted text: bold, lists, headings,
 *   tables and dividers. Everything is drawn as plain React text, so a reply
 *   can never inject HTML or a link. Unknown codes are shown as they are.
 * @owner Ficium Engineering
 */

import type { ReactNode } from 'react'

/** Bold, italic and code inside a line. A link shows its words only. */
function inline(text: string): ReactNode[] {
  const clean = text.replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
  return clean.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![*\w])\*[^*\s](?:[^*]*[^*\s])?\*(?![*\w]))/).map((part, i) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i} className="font-semibold text-ink">{part.slice(2, -2)}</strong>
    if (/^`[^`]+`$/.test(part)) return part.slice(1, -1)
    if (/^\*[^*]+\*$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>
    return part.replace(/\*\*/g, '')   // half a pair, when a reply is cut short
  })
}

const BULLET = /^\s*[-*•]\s+/
const NUMBER = /^\s*(\d+)[.)]\s+/
const HEADING = /^\s*#{1,6}\s+/
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/
const ROW = /^\s*\|.*\|\s*$/
const DIVIDER_ROW = /^\s*\|[\s|:-]+\|\s*$/
const cells = (line: string) => line.trim().slice(1, -1).split('|').map((c) => c.trim())

export function FormattedReply({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const out: ReactNode[] = []
  /** Takes the run of lines from i that match. */
  const run = (i: number, re: RegExp) => { let j = i; while (j < lines.length && re.test(lines[j])) j++; return lines.slice(i, j) }

  for (let i = 0; i < lines.length;) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (RULE.test(line)) { out.push(<hr key={i} className="border-line" />); i++; continue }
    if (HEADING.test(line)) {
      out.push(<p key={i} className="font-semibold text-ink">{inline(line.replace(HEADING, '').replace(/\*\*/g, ''))}</p>); i++; continue
    }
    if (ROW.test(line)) {
      const block = run(i, ROW)
      const hasHead = block.length > 1 && DIVIDER_ROW.test(block[1])
      const body = block.slice(hasHead ? 2 : 0).filter((r) => !DIVIDER_ROW.test(r))
      out.push(
        <div key={i} className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-[13px] leading-snug">
            {hasHead && <thead><tr className="bg-ink/4">{cells(block[0]).map((c, n) => <th key={n} className="px-2 first:pl-3 py-2 font-semibold text-ink">{inline(c)}</th>)}</tr></thead>}
            <tbody>{body.map((r, m) => (
              <tr key={m} className="border-t border-line first:border-t-0">{cells(r).map((c, n) => <td key={n} className="px-2 first:pl-3 py-2 align-top">{inline(c)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>)
      i += block.length; continue
    }
    if (BULLET.test(line)) {
      const block = run(i, BULLET)
      out.push(<ul key={i} className="list-disc pl-5 space-y-1">{block.map((l, n) => <li key={n}>{inline(l.replace(BULLET, ''))}</li>)}</ul>)
      i += block.length; continue
    }
    if (NUMBER.test(line)) {
      const block = run(i, NUMBER)
      out.push(<ol key={i} start={Number(NUMBER.exec(line)![1])} className="list-decimal pl-5 space-y-1">{block.map((l, n) => <li key={n}>{inline(l.replace(NUMBER, ''))}</li>)}</ol>)
      i += block.length; continue
    }
    let j = i + 1   // a paragraph: up to a blank line or the start of something else
    while (j < lines.length && lines[j].trim() && ![RULE, HEADING, ROW, BULLET, NUMBER].some((re) => re.test(lines[j]))) j++
    out.push(<p key={i} className="whitespace-pre-line">{inline(lines.slice(i, j).join('\n'))}</p>)
    i = j
  }
  return <div className="text-[15.5px] text-[var(--color-fg-2)] leading-[1.62] space-y-3 break-words">{out}</div>
}
