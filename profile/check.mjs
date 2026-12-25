// Checks that every card is a valid, self-contained SVG and that README.md points at all of them.
import { readdir, readFile } from 'node:fs/promises';
import sharp from 'sharp';

const cardsDir = new URL('cards/', import.meta.url);
const files = (await readdir(cardsDir)).filter((f) => f.endsWith('.svg'));
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const problems = [];

for (const file of files) {
  const svg = await readFile(new URL(file, cardsDir), 'utf8');
  const fail = (why) => problems.push(`${file}: ${why}`);
  try {
    // librsvg parses strictly: malformed XML throws here.
    const { width, height } = await sharp(Buffer.from(svg)).metadata();
    const [, w, h] = svg.match(/viewBox="0 0 (\d+) (\d+)"/) ?? [];
    if (width !== +w || height !== +h) fail(`size ${width}x${height} does not match the viewBox`);
  } catch (error) {
    fail(`not a valid SVG (${error.message})`);
  }
  if (/<script|<foreignObject|<image|\son\w+=|:hover/i.test(svg)) fail('contains something GitHub blocks');
  if (/(?:href|src)=|url\((?!data:)|@import/i.test(svg)) fail('refers to an outside file');
  if (/NaN|undefined|Infinity/.test(svg.replace(/base64,[^)]*/g, ''))) fail('contains a broken number');
  if (!svg.includes('data:font/woff2;base64,')) fail('has no embedded font');
  if (!svg.includes('prefers-reduced-motion:no-preference')) fail('ignores reduced motion');
  const names = new Set([...svg.matchAll(/@keyframes (\w+)/g)].map((m) => m[1]));
  for (const [, classes] of svg.matchAll(/class="a ([^"]+)"/g)) {
    if (!names.has(classes.split(' ')[0])) fail(`no keyframes for ${classes}`);
  }
  if (!files.includes(file.replace(/-(light|dark)\.svg$/, (_, t) => `-${t === 'light' ? 'dark' : 'light'}.svg`))) fail('has no twin in the other theme');
  if (!readme.includes(`profile/cards/${file}"`)) fail('is not used in README.md');
}
for (const [, path] of readme.matchAll(/profile\/cards\/([^"]+)"/g)) if (!files.includes(path)) problems.push(`README.md: ${path} does not exist`);
for (const [tag] of readme.matchAll(/<img [^>]*>/g)) if (!/alt="[^"]+"/.test(tag)) problems.push(`README.md: no alt text on ${tag}`);
for (const [tag] of readme.matchAll(/<a [^>]*>/g)) if (!/href="(https|mailto):[^"]+" title="[^"]+"/.test(tag)) problems.push(`README.md: missing link or tooltip on ${tag}`);
if (!files.length) problems.push('no cards found: run profile/render.mjs first');

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${files.length} cards are valid.`);
