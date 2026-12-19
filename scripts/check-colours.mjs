// Fails when a screen hard-codes a colour instead of using a design token.
// Tokens live in src/index.css (@theme). Allowed in components: token
// classes (bg-primary, text-fg-muted…), var(--color-…), and plain white or
// black overlays (rgba(255,255,255,a) / rgba(0,0,0,a), bg-white/10…).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const FAMILIES =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";

const RULES = [
  { re: /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])|["'`]#[0-9a-fA-F]{3,4}["'`]/g, why: "hex colour" },
  { re: /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g, why: "rgb() colour", allow: (m) => /^(0,0,0|255,255,255)$/.test(`${m[1]},${m[2]},${m[3]}`) },
  { re: /hsla?\(/g, why: "hsl() colour" },
  { re: new RegExp(`(?<![\\w-])[a-z-]+-(?:${FAMILIES})-(?:50|[1-9]00|950)(?![\\w-])`, "g"), why: "Tailwind palette class" },
];

/** Problems in one file's text, as { line, text, why }. */
export function findHardCodedColours(source) {
  const out = [];
  source.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return; // comments may name colours
    for (const { re, why, allow } of RULES) {
      for (const m of line.matchAll(re)) {
        if (allow?.(m)) continue;
        out.push({ line: i + 1, text: m[0], why });
      }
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
    for (const p of findHardCodedColours(readFileSync(f, "utf8"))) {
      bad++;
      console.error(`${relative(process.cwd(), f)}:${p.line}  ${p.why}: ${p.text}`);
    }
  }
  if (bad) {
    console.error(`\n${bad} hard-coded colour(s). Use a token from src/index.css (e.g. bg-danger-soft, text-fg-muted, var(--color-primary)).`);
    process.exit(1);
  }
  console.log("Colours: every screen uses design tokens.");
}
