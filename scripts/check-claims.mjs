// Fails when a screen states something about banks, offers or regulators that Ficium cannot prove.
// Pages once claimed "14+ institutions", "MUR 2.3B in bids", "4.9 ★" and "bids within 24 hours" with no bank
// signed. A figure may be shown only when it is read from real data, never typed into a screen.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const WHO = "banks?|institutions?|providers?|lenders?";
const RULES = [
  { re: new RegExp(`\\b\\d+\\s*\\+\\s*(?:\\w+\\s+){0,2}(?:${WHO})\\b|\\ball (?:major|the major)\\b`, "i"), why: "how many banks are on Ficium" },
  { re: new RegExp(`\\b(?:bids?|offers?|respond|arrive|answer|approval|processing|${WHO})\\b[^.{}<]{0,60}\\b(?:with)?in\\b[^.{}<]{0,24}\\d+\\s*(?:h|hours?|days?)\\b`, "i"), why: "how fast offers come" },
  { re: /\b(?:usually|typically|on average)\b[^.{}<]{0,40}(?:\d+\s*(?:[–-]\s*\d+\s*)?(?:h|hours?|(?:business |working )?days?|bids?|offers?)\b)/i, why: "a typical time or number nobody measured" },
  { re: /\b(?:expect|qualify for|likely to (?:attract|receive|get))\b[^.{}<]{0,30}\b(?:offers?|bids?)\b/i, why: "the client's chances" },
  { re: new RegExp(`\\b(?:${WHO})\\b[^.{}<]{0,40}\\b(?:low|high|lower|higher)[- ]risk\\b|\\b(?:get|gets|bring|brings) (?:you )?better (?:offers?|rates?|bids?)\\b|\\b(?:${WHO}) (?:prefer|like)s?\\b|\\babout to compete\\b`, "i"), why: "how banks see the client" },
  { re: /★|\buser satisfaction\b/i, why: "a rating nobody gave" },
  { re: /\bMUR\s*[\d.,]+\s*(?:B|bn|billion)\b/i, why: "a volume of business" },
  { re: /\b(?:guaranteed|enhanced|real) (?:returns?|yields?)\b|\b(?:best|lowest) (?:mortgage |loan |interest )?rates\b|\bhigh[- ]interest savings\b/i, why: "a rate or return nobody promised" },
  { re: /\bFSC[- ](?:compliant|licen[sc]ed|approved|regulated by)\b|\bfully compliant\b/i, why: "a regulator's approval" },
];

/** Unproven claims in one file's text, as { line, text, why }. */
export function findClaims(source) {
  const out = [];
  source.split("\n").forEach((line, i) => {
    if (/^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(line)) return; // comments may quote an old claim
    for (const { re, why } of RULES) {
      const m = line.match(re);
      if (m) out.push({ line: i + 1, text: m[0].trim(), why });
    }
  });
  return out;
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)) yield p;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../src", import.meta.url));
  let bad = 0;
  for (const f of files(root)) {
    for (const c of findClaims(readFileSync(f, "utf8"))) {
      bad++;
      console.error(`${relative(process.cwd(), f)}:${c.line}  claims ${c.why}: "${c.text}"`);
    }
  }
  if (bad) {
    console.error(`\n${bad} claim(s) nobody can prove. Say what the product does, or show a figure read from real data.`);
    process.exit(1);
  }
  console.log("Claims: no screen states a figure about banks, offers or regulators.");
}
