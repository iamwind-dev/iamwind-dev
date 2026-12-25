// Draws every card (light and dark) into profile/cards/ and writes README.md.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';
import { pixels } from './font5x7.mjs';

const here = (path) => new URL(path, import.meta.url);
const config = JSON.parse(await readFile(here('config.json'), 'utf8'));
const data = await loadData();
const THEMES = ['light', 'dark'];
const FULL = 1280;
const HALF = 630;
const REST = 8; // seconds added to every loop, so a finished card stands still for about 10 seconds

// ---------------------------------------------------------------- helpers

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n = (v) => +v.toFixed(2);
const number = (v) => v.toLocaleString('en-US');
const plural = (v, word) => `${number(v)} ${word}${v === 1 ? '' : 's'}`;

function mix(a, b, t) {
  const part = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t).toString(16).padStart(2, '0')).join('');
}

/** Seeded random numbers, so the same config always draws the same card. */
function random(seed) {
  let a = createHash('sha1').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrap(text, max) {
  const lines = [''];
  for (const word of text.split(/\s+/)) {
    const line = lines.at(-1);
    if (line && line.length + 1 + word.length > max) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}

// ------------------------------------------------------------------- font

const require = createRequire(import.meta.url);
const CHAR = 0.6; // JetBrains Mono advance width, in em
const fontFiles = {};
async function fontFace(family, script, weight, chars) {
  const file = require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-${script}-${weight}-normal.woff2`);
  fontFiles[file] ??= await readFile(file);
  const font = await subsetFont(fontFiles[file], chars, { targetFormat: 'woff2' });
  return `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}`;
}

// ------------------------------------------------------------------- card

// Hidden state of each entrance. The visible state is always the plain element.
const ENTRANCES = {
  pop: { from: 'opacity:0;transform:scale(.4)' },
  fade: { from: 'opacity:0;transform:none' },
  rise: { from: 'opacity:0;transform:translateY(10px)' },
  flip: { from: 'opacity:0;transform:scaleX(0)' },
  draw: { from: 'opacity:1;transform:scaleY(0)' },
  spin: { from: 'opacity:0;transform:rotate(-90deg) scale(.3)' },
  push: { from: 'opacity:0;transform:translateX(-48px)' },
  // Falls, squashes on landing, recovers.
  land: {
    from: 'opacity:0;transform:translateY(-90px)',
    ease: 'cubic-bezier(.5,0,.9,.6)',
    middle: [[0.55, 'opacity:1;transform:none'], [0.72, 'opacity:1;transform:translateY(3px) scaleY(.72)']],
  },
};
const EASE = 'cubic-bezier(.23,1,.32,1)';
const SWAY = 'cubic-bezier(.45,0,.55,1)';
const STILL = 'transform:none';

class Card {
  constructor(theme, width, height, seconds, title) {
    const { text: ink, ...colors } = config.colors[theme];
    Object.assign(this, { theme, width, height, seconds: seconds + REST, title, ink, ...colors });
    this.accent = this.levels[4];
    this.body = [];
    this.css = new Map();
    this.chars = { 400: new Set(), 700: new Set() };
  }

  add(...parts) { this.body.push(...parts); return this; }

  pct(seconds) { return `${n((seconds / this.seconds) * 100)}%`; }

  /** Registers keyframes once per distinct animation and returns the class that plays them. */
  play(prefix, frames) {
    const key = prefix + createHash('sha1').update(frames).digest('hex').slice(0, 6);
    this.css.set(key, `@keyframes ${key}{${frames}}`);
    return `a ${key}`;
  }

  /**
   * Class for an element that builds at `start`, holds, then clears.
   * `kind` is a name from ENTRANCES or the CSS to start from; `exit` is how it leaves, `wait` (up to 0.6s) staggers that.
   */
  enter(kind, start, length = 0.4, { exit = 'opacity:0;transform:none', wait = 0.3 } = {}) {
    const { from, ease = EASE, middle = [] } = ENTRANCES[kind] ?? { from: kind };
    const at = Math.round(start * 25) / 25;
    const clear = this.seconds - 1.1 + Math.round(wait * 20) / 20;
    return this.play('e', `0%,${this.pct(at)}{${from};animation-timing-function:${ease}}`
      + middle.map(([part, css]) => `${this.pct(at + length * part)}{${css};animation-timing-function:ease-out}`).join('')
      + `${this.pct(at + length)},${this.pct(clear)}{opacity:1;transform:none;animation-timing-function:ease-in}`
      + `${this.pct(clear + 0.4)}{${exit}}${this.pct(clear + 0.41)},100%{${from}}`);
  }

  /** Class for a movement during the hold: `frames` are [seconds, css] pairs, and the element rests at `rest` around them. */
  move(frames, { rest = STILL, ease = SWAY } = {}) {
    const steps = frames.map(([at, css]) => `${this.pct(at)}{${css};animation-timing-function:${ease}}`).join('');
    const before = Math.max(0, frames[0][0] - 0.01);
    return this.play('m', `0%,${this.pct(before)}{${rest};animation-timing-function:${ease}}${steps}${this.pct(frames.at(-1)[0] + 0.01)},100%{${rest}}`);
  }

  /** Class for a small hop that starts at `at`. */
  hop(at, height = 6, length = 0.5) {
    return this.move([[at, STILL], [at + length * 0.4, `transform:translateY(${-height}px)`], [at + length, STILL]]);
  }

  /** Text that types itself from `start`, with a square cursor. Returns the markup and the moment it ends. */
  type(x, y, value, start, options = {}) {
    const { size = 22 } = options;
    const letters = [...value].length;
    const end = start + letters * 0.022;
    const clear = this.seconds - 0.8;
    const cls = this.play('t', `0%,${this.pct(start)}{opacity:1;clip-path:inset(-9% 100% -9% 0);animation-timing-function:steps(${letters})}`
      + `${this.pct(end)},${this.pct(clear)}{opacity:1;clip-path:inset(-9% 0 -9% 0);animation-timing-function:ease-in}`
      + `${this.pct(clear + 0.4)}{opacity:0;clip-path:inset(-9% 0 -9% 0)}${this.pct(clear + 0.41)},100%{opacity:0;clip-path:inset(-9% 100% -9% 0)}`);
    const width = letters * size * CHAR;
    const cursor = this.play('c', `0%,${this.pct(start - 0.01)}{opacity:0;transform:none}${this.pct(start)}{opacity:1;transform:none;animation-timing-function:steps(${letters})}`
      + `${this.pct(end)}{opacity:1;transform:translateX(${n(width)}px)}${this.pct(end + 0.15)},100%{opacity:0;transform:translateX(${n(width)}px)}`);
    return {
      end,
      markup: this.text(x, y, value, { ...options, cls }) + this.square(x + 2, y - size * 0.72, size * 0.8, this.accent, { cls: cursor, extra: 'opacity="0"' }),
    };
  }

  /** A short train of squares that runs once around the card's border. */
  runner(start, length = 2.4) {
    const [w, h] = [this.width - 14, this.height - 14];
    const total = 2 * (w + h);
    const shades = [this.accent, this.levels[3], this.levels[3], this.levels[2], this.levels[2], this.levels[1]];
    this.add(...shades.map((shade, i) => {
      const at = (distance) => start + ((i * 15) / total) * length + (distance / total) * length;
      const corner = (x, y) => `opacity:1;transform:translate(${x}px,${y}px)`;
      const cls = this.move([[at(0), corner(0, 0)], [at(w), corner(w, 0)], [at(w + h), corner(w, h)], [at(2 * w + h), corner(0, h)], [at(total), corner(0, 0)]],
        { rest: 'opacity:0;transform:none', ease: 'linear' });
      return this.square(2, 2, 10, shade, { cls, extra: 'opacity="0"' });
    }));
  }

  /** Class for an element seen only between two moments. Give it opacity="0": it is not part of the finished card. */
  flash(start, end, fade = 0.25) {
    const [a, b] = [start, end].map((s) => Math.round(s * 25) / 25);
    const key = `f${Math.round(a * 100)}_${Math.round(b * 100)}`;
    if (!this.css.has(key)) {
      this.css.set(key, `@keyframes ${key}{0%,${this.pct(a)}{opacity:0}${this.pct(a + fade)},${this.pct(Math.max(b, a + fade))}{opacity:1}`
        + `${this.pct(Math.max(b, a + fade) + fade)},100%{opacity:0}}`);
    }
    return `a ${key}`;
  }

  square(x, y, size, fill, { cls = '', radius = Math.max(1, size * 0.16), extra = '' } = {}) {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="${n(radius)}" fill="${fill}"${cls && ` class="${cls}"`}${extra && ` ${extra}`}/>`;
  }

  /** Many same-coloured squares as one path. The round-joined stroke gives the rounded corners. */
  squares(points, size, fill, attributes = '') {
    if (!points.length) return '';
    const r = size * 0.14;
    const side = n(size - 2 * r);
    const d = points.map(([x, y]) => `M${n(x + r)} ${n(y + r)}h${side}v${side}h-${side}z`).join('');
    return `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="${n(2 * r)}" stroke-linejoin="round"${attributes && ` ${attributes}`}/>`;
  }

  /** Text that shrinks to fit `max` pixels. */
  text(x, y, value, { size = 22, weight = 400, fill = this.ink, anchor = 'start', cls = '', max } = {}) {
    const string = String(value);
    const length = [...string].length;
    const fitted = max ? Math.min(size, max / (length * CHAR)) : size;
    if (max && fitted < 14) throw new Error(`"${string}" is too long for the ${this.title} card`);
    for (const char of string) this.chars[weight].add(char);
    return `<text x="${n(x)}" y="${n(y)}" font-size="${n(fitted)}" fill="${fill}"${weight === 700 ? ' font-weight="700"' : ''}`
      + `${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${cls && ` class="${cls}"`} xml:space="preserve">${esc(string)}</text>`;
  }

  heading(value, sample = false) {
    this.add(this.text(40, 56, value, { size: 26, weight: 700 }));
    if (sample) this.sampleLabel();
    return this;
  }

  sampleLabel() {
    if (!data.sample) return;
    this.add(
      `<rect x="${this.width - 172}" y="32" width="132" height="32" rx="5" fill="none" stroke="${this.muted}"/>`,
      this.text(this.width - 106, 54, 'Sample data', { size: 16, fill: this.muted, anchor: 'middle' }),
    );
  }

  async svg() {
    const fonts = [];
    for (const [weight, set] of Object.entries(this.chars)) {
      const chars = [...set].sort().join('');
      if (!chars) continue;
      fonts.push(await fontFace('JB', 'latin', weight, chars));
      if (/[^\u0000-\u00ff\u2010-\u2026]/.test(chars)) {
        fonts.push(await fontFace('JBV', 'vietnamese', weight, chars), await fontFace('JBX', 'latin-ext', weight, chars));
      }
    }
    const rules = [...this.css.keys()].map((key) => `.${key}{animation-name:${key}}`).join('');
    const style = `${fonts.join('')}text{font-family:JB,JBV,JBX,ui-monospace,monospace;font-variant-ligatures:none}`
      + `.a{transform-box:fill-box;transform-origin:center}.top{transform-origin:50% 0}`
      // Everything that moves lives in here, so reduced motion gets the finished card.
      + `@media (prefers-reduced-motion:no-preference){.a{animation:${this.seconds}s linear infinite both}${rules}${[...this.css.values()].join('')}}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}" role="img" aria-label="${esc(this.title)}">`
      + `<title>${esc(this.title)}</title><style>${style}</style>`
      + `<rect x="1" y="1" width="${this.width - 2}" height="${this.height - 2}" rx="14" fill="${this.card}" stroke="${this.border}" stroke-width="2"/>`
      + `${this.body.join('')}</svg>\n`;
  }
}

// ------------------------------------------------------------------ icons

// Line icons on a 24x24 grid for anything simple-icons does not have.
const LINE_ICONS = {
  csharp: 'M10.5 7.5A5.5 5.5 0 1 0 10.5 16.5M15.5 7.5l-1 9M20 7.5l-1 9M13 10.5h8.5M12.6 13.5h8.5',
  vscode: 'M3 4h18v16H3zM3 8.5h18M9.5 11.5 7 14l2.5 2.5M14.5 11.5 17 14l-2.5 2.5',
  linkedin: 'M3 3h18v18H3zM7.5 10.5V17M7.5 7v.2M11.5 17v-6.5M11.5 13.5c0-4 5-4 5 0V17',
  repo: 'M5 3h14v18H7a2 2 0 0 1-2-2zM5 19a2 2 0 0 1 2-2h12M9 7h6',
  email: 'M3 5h18v14H3zM3 6l9 7 9-7',
  link: 'M10 14 20 4M14 4h6v6M18 14v6H4V6h6',
  tool: 'M3 4h18v16H3zM7 9l3 3-3 3M12.5 15H17',
};

function icon(slug, x, y, size, color) {
  const brand = simpleIcons[`si${slug[0].toUpperCase()}${slug.slice(1)}`];
  const place = `transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})"`;
  if (brand) return `<path ${place} d="${brand.path}" fill="${color}"/>`;
  return `<path ${place} d="${LINE_ICONS[slug] ?? LINE_ICONS.tool}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// ------------------------------------------------------------------- data

async function loadData() {
  try {
    return JSON.parse(await readFile(here('data/github.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.log('No profile/data/github.json: drawing sample data, labelled as such.');
    return sampleData();
  }
}

function sampleData() {
  const next = random('sample');
  const start = Date.UTC(2025, 0, 5);
  const weeks = Array.from({ length: 53 }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const level = next() < 0.35 ? 0 : 1 + Math.floor(next() * 4);
    return { date: new Date(start + (w * 7 + d) * 864e5).toISOString().slice(0, 10), count: level * 2, level };
  }));
  return {
    sample: true, commits: 480, pullRequests: 36, issues: 12, stars: 25, repos: 18, followers: 10,
    languages: { JavaScript: 46, TypeScript: 25, HTML: 14, CSS: 9, Shell: 6 },
    calendar: { total: weeks.flat().reduce((sum, d) => sum + d.count, 0), weeks },
  };
}

function streaks(days) {
  let run = [];
  let longest = [];
  for (const day of days) {
    run = day.count > 0 ? [...run, day] : [];
    if (run.length > longest.length) longest = run;
  }
  // Today still counts as "not yet", so a streak that reached yesterday is alive.
  const past = days.at(-1)?.count === 0 ? days.slice(0, -1) : days;
  let i = past.length;
  while (i > 0 && past[i - 1].count > 0) i--;
  return { longest, current: past.slice(i) };
}

/** Whole percentages that add up to 100 (largest remainder). */
function percentages(languages) {
  const all = Object.entries(languages).sort((a, b) => b[1] - a[1]);
  const top = all.slice(0, 5);
  const rest = all.slice(5).reduce((sum, [, size]) => sum + size, 0);
  if (rest) top.push(['Other', rest]);
  const total = top.reduce((sum, [, size]) => sum + size, 0);
  if (!total) return [];
  const parts = top.map(([name, size]) => ({ name, exact: (size / total) * 100, squares: Math.floor((size / total) * 100) }));
  const missing = 100 - parts.reduce((sum, p) => sum + p.squares, 0);
  [...parts].sort((a, b) => (b.exact % 1) - (a.exact % 1)).slice(0, missing).forEach((p) => p.squares++);
  return parts;
}

// ------------------------------------------------------------------ photo

/** The photo as 40x40 cells: null for background, otherwise a brightness from 0 (dark) to 6. */
async function photoCells() {
  const { file, crop, outline } = config.photo;
  const source = await sharp(await readFile(here(file))).rotate().removeAlpha().toBuffer({ resolveWithObject: true });
  const { width, height } = source.info;
  const side = Math.round(Math.min(crop.size * width, width - crop.x * width, height - crop.y * height));
  const box = { left: Math.round(crop.x * width), top: Math.round(crop.y * height), width: side, height: side };
  const raw = async (input, channels) => {
    let image = sharp(input).extract(box).resize(40, 40, { kernel: 'lanczos3' });
    image = channels === 1 ? image.greyscale().sharpen({ sigma: 0.7, m2: 1.5 }).toColourspace('b-w') : image.toColourspace('srgb');
    return image.raw().toBuffer();
  };
  const grey = await raw(source.data, 1);

  let inside;
  if (outline) {
    // A busy background needs an outline of the person, in fractions of the whole photo.
    const points = outline.map(([x, y]) => `${x * width},${y * height}`).join(' ');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%"/><polygon points="${points}" fill="#fff"/></svg>`;
    const mask = await raw(await sharp(Buffer.from(svg)).removeAlpha().png().toBuffer(), 1);
    // Squares on the edge would mix in the background, so keep only those well inside.
    inside = [...mask].map((v) => v > 230);
  } else {
    // A plain background is whatever connects to the top corners with nearly the same colour.
    const rgb = await raw(source.data, 3);
    inside = Array(1600).fill(true);
    const queue = [0, 39];
    const near = (a, b) => Math.hypot(...[0, 1, 2].map((c) => rgb[a * 3 + c] - rgb[b * 3 + c])) < 26;
    for (const i of queue) inside[i] = false;
    while (queue.length) {
      const i = queue.pop();
      const x = i % 40;
      for (const j of [x > 0 && i - 1, x < 39 && i + 1, i > 39 && i - 40, i < 1560 && i + 40]) {
        if (j !== false && inside[j] && near(i, j)) { inside[j] = false; queue.push(j); }
      }
    }
  }

  // Shades split the face evenly between equal steps of brightness and equal numbers of squares.
  const sorted = [...grey].filter((_, i) => inside[i]).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.02)];
  const high = sorted[Math.floor(sorted.length * 0.98)];
  return [...grey].map((v, i) => {
    if (!inside[i]) return null;
    const linear = (v - low) / (high - low || 1);
    const rank = sorted.findIndex((s) => s >= v) / sorted.length;
    return Math.max(0, Math.min(6, Math.floor((linear * 0.6 + rank * 0.4) * 7)));
  });
}

/** Seven shades of the accent from dark to bright, whichever way round the theme's levels go. */
function photoShades({ theme, levels }) {
  const stops = theme === 'light'
    ? [mix(levels[4], '#000000', 0.5), levels[4], levels[3], levels[2], levels[1]]
    : [levels[1], levels[2], levels[3], levels[4], mix(levels[4], '#ffffff', 0.7)];
  return Array.from({ length: 7 }, (_, i) => {
    const at = (i / 6) * 4;
    const k = Math.min(3, Math.floor(at));
    return mix(stops[k], stops[k + 1], at - k);
  });
}

// ------------------------------------------------------------------ cards

const cells = await photoCells();

function header(theme) {
  const card = new Card(theme, FULL, 420, 14, `${config.name}, ${config.role}, ${config.location}`);

  // The name is Wind: squares blow in from the left, two gusts pass while the card holds, and the last one clears it.
  const gusts = [5.4, 9.2];
  const reach = (x) => (x / FULL) * 1.1; // seconds for a gust to get to x
  const gust = (x, push) => card.move(gusts.flatMap((start) => {
    const at = start + 0.2 + reach(x);
    return [[at, STILL], [at + 0.22, `transform:translateX(${push}px)`], [at + 0.55, `transform:translateX(${n(-push * 0.35)}px)`], [at + 0.95, STILL]];
  }));

  // Photo: empty squares stay, the face is blown together.
  const pitch = 9;
  const shades = photoShades(card);
  const jitter = random('photo');
  const at = (i) => [32 + (i % 40) * pitch, 30 + Math.floor(i / 40) * pitch];
  card.add(card.squares(cells.flatMap((v, i) => (v === null ? [at(i)] : [])), 7.6, card.levels[0]));
  const waves = new Map();
  cells.forEach((shade, i) => {
    if (shade === null) return;
    // Hair is the dark part above the glasses. It gets its own groups so the wind can move it.
    const hair = shade < 3 && i < 16 * 40;
    const wave = Math.floor(((i % 40) + Math.floor(i / 40)) / 2 + jitter() * 8) + (hair ? 100 : 0);
    if (!waves.has(wave)) waves.set(wave, new Map());
    const byShade = waves.get(wave);
    byShade.set(shade, [...(byShade.get(shade) ?? []), at(i)]);
  });
  for (const [key, byShade] of [...waves].sort((a, b) => a[0] - b[0])) {
    const wave = key % 100;
    const paths = [...byShade].map(([shade, points]) => card.squares(points, 7.6, shades[shade])).join('');
    const from = `opacity:0;transform:translate(${-50 - Math.round(jitter() * 60)}px,${Math.round(jitter() * 50 - 25)}px)`;
    const cls = card.enter(from, 0.1 + wave * 0.035, 0.7, { exit: `opacity:0;transform:translate(90px,${Math.round(jitter() * 50 - 30)}px)`, wait: wave * 0.012 });
    const group = `<g class="${cls}">${paths}</g>`;
    card.add(key < 100 ? group : `<g class="${gust(140 + wave * 4, 4)}">${group}</g>`);
  }

  // Name: a random graph first, then the letters light up column by column.
  const { lit, columns } = pixels(config.name);
  const left = 440;
  const width = FULL - 40 - left;
  const step = Math.min(width / (columns + 4), 240 / 9);
  const across = Math.floor(width / step + 0.01);
  const size = step * 0.84;
  const offset = Math.floor((across - columns) / 2);
  const name = new Set(lit.map(([c, r]) => `${c + offset},${r + 1}`));
  const next = random(config.name);
  const lights = (column) => 1.5 + (column / across) * 1.5;
  const quiet = [];
  const noise = [];
  const letters = [];
  const sweep = [];
  const leaves = random('leaves');
  for (let c = 0; c < across; c++) {
    const wave = [];
    const column = [];
    for (let r = 0; r < 9; r++) {
      const [x, y] = [left + c * step, 32 + r * step];
      quiet.push([x, y]);
      const level = next() < 0.4 ? 0 : 1 + Math.floor(next() * 3);
      if (level) noise.push(card.square(x, y, size, card.levels[level], { cls: card.flash(0.1 + next() * 0.8, lights(c), 0.2), extra: 'opacity="0"' }));
      if (name.has(`${c},${r}`)) {
        const exit = `opacity:0;transform:translate(${60 + Math.round(leaves() * 80)}px,${Math.round(leaves() * 60 - 35)}px) rotate(${Math.round(leaves() * 180)}deg)`;
        column.push(card.square(x, y, size, card.levels[3], { cls: card.enter('pop', lights(c) + r * 0.02, 0.4, { exit, wait: 0.1 + (c / across) * 0.5 }) }));
        wave.push([x, y]);
      }
    }
    if (column.length) letters.push(`<g class="${gust(left + c * step, 7)}">${column.join('')}</g>`);
    if (wave.length) sweep.push(card.squares(wave, size, mix(card.levels[3], '#ffffff', 0.55), `opacity="0" class="${card.flash(3.6 + (c / across) * 1.1, 3.6 + (c / across) * 1.1, 0.28)}"`));
  }
  card.add(card.squares(quiet, size, card.levels[0]), ...noise);
  // Loose squares carried by each gust, behind the name and the text.
  for (const start of gusts) {
    for (let i = 0; i < 16; i++) {
      const y = 50 + leaves() * 165; // stays above the role, so the text is always clear
      const at = start + leaves() * 0.7;
      const time = 1.2 + leaves() * 0.7;
      const lift = () => Math.round(leaves() * 70 - 35);
      const cls = card.move([
        [at, 'opacity:0;transform:none'],
        [at + time * 0.3, `opacity:.9;transform:translate(400px,${lift()}px) rotate(140deg)`],
        [at + time * 0.65, `opacity:.9;transform:translate(870px,${lift()}px) rotate(290deg)`],
        [at + time, `opacity:0;transform:translate(1290px,${lift()}px) rotate(450deg)`],
      ], { rest: 'opacity:0;transform:none', ease: 'linear' });
      card.add(card.square(-10, y, 6 + leaves() * 8, card.levels[1 + Math.floor(leaves() * 4)], { cls, extra: 'opacity="0"' }));
    }
  }
  card.add(...letters, ...sweep);

  const base = 32 + 9 * step;
  const role = wrap(config.role, Math.floor(width / (24 * CHAR)));
  if (role.length > 2) throw new Error('config.json: role is too long for the header (two lines at most)');
  const first = base + (420 - base - role.length * 34 - 34) / 2 + 22;
  role.forEach((line, i) => card.add(card.text(left, first + i * 34, line, { size: 24, weight: 700, cls: card.enter('rise', 2 + i * 0.15) })));
  const y = first + role.length * 34 + 2;
  card.add(
    card.square(left, y - 14, 14, card.levels[3], { cls: card.enter('pop', 2.4) }),
    card.text(left + 26, y, config.location, { size: 22, fill: card.muted, cls: card.enter('rise', 2.4) }),
  );
  return card;
}

function about(theme) {
  const rows = config.about.map((entry, i) => {
    const hash = createHash('sha1').update(entry.message).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const [first, ...rest] = wrap(head + entry.message, 70);
    return { ...entry, hash, head, lines: [first.slice(head.length), ...rest] };
  });
  let y = 122;
  for (const row of rows) { row.y = y; y += 56 + (row.lines.length - 1) * 32; }
  const card = new Card(theme, FULL, y - 14, 12, `About ${config.name}, as a git log`);
  card.heading('git log --graph');
  let start = 0.3;
  rows.forEach((row, i) => {
    const below = rows[i + 1];
    const cls = card.enter('rise', start + 0.08);
    const x = 184;
    const node = card.square(41, row.y - 17, 20, i === 0 ? card.levels[3] : card.levels[2], { cls: card.enter('spin', start) });
    // The travelling commit bumps every node it passes, from the oldest to HEAD.
    const passed = 6.2 + (rows.length - 1 - i) * 0.4;
    card.add(
      `<g class="${card.move([[passed, STILL], [passed + 0.12, 'transform:scale(1.35)'], [passed + 0.5, STILL]])}">${node}</g>`,
      card.text(80, row.y, row.hash, { fill: card.accent, cls }),
      row.head && card.text(x, row.y, row.head.trim(), { weight: 700, fill: card.accent, cls }),
    );
    let typed = start + 0.25;
    row.lines.forEach((line, k) => {
      const { markup, end } = card.type(k ? x : x + row.head.length * 22 * CHAR, row.y + k * 32, line, typed);
      card.add(markup);
      typed = end;
    });
    card.add(card.text(FULL - 40, row.y, row.date, { size: 20, fill: card.muted, anchor: 'end', cls }));
    if (below) {
      card.add(`<rect x="49" y="${row.y + 6}" width="4" height="${below.y - row.y - 12}" rx="2" fill="${card.levels[2]}" class="${card.enter('draw', start + 0.2)} top"/>`);
    }
    start += 0.45;
  });
  const oldest = rows.at(-1).y;
  const stops = rows.map((row, i) => [6.2 + (rows.length - 1 - i) * 0.4, `opacity:1;transform:translateY(${row.y - oldest}px)`]).reverse();
  card.add(card.square(45, oldest - 13, 12, card.accent, { cls: card.move(stops, { rest: 'opacity:0;transform:none' }), extra: 'opacity="0"' }));
  const arrived = 6.2 + (rows.length - 1) * 0.4;
  const ping = card.move([[arrived, 'opacity:.9;transform:scale(1)'], [arrived + 0.8, 'opacity:0;transform:scale(2.4)']], { rest: 'opacity:0;transform:none', ease: 'ease-out' });
  card.add(card.square(41, rows[0].y - 17, 20, 'none', { cls: ping, extra: `opacity="0" stroke="${card.accent}" stroke-width="2"` }));
  return card;
}

function stack(theme) {
  const tile = 136;
  const gap = 16;
  const rows = Math.ceil(config.stack.length / 8);
  const card = new Card(theme, FULL, 88 + rows * (tile + gap) + 24, 12, `Stack: ${config.stack.map((s) => s.name).join(', ')}`);
  card.heading('Stack');
  config.stack.forEach((tool, i) => {
    const [c, r] = [i % 8, Math.floor(i / 8)];
    const [x, y] = [40 + c * (tile + gap), 88 + r * (tile + gap)];
    const wave = [4.6, 8].map((at) => at + (c + r * 1.5) * 0.09);
    const roll = card.move(wave.flatMap((at) => [[at, STILL], [at + 0.2, 'transform:translateY(-9px)'], [at + 0.42, 'transform:translateY(2px)'], [at + 0.6, STILL]]));
    card.add(`<g class="${roll}"><g class="${card.enter('flip', 0.3 + i * 0.1, 0.4, { exit: 'opacity:0;transform:scaleX(0)', wait: i * 0.035 })}">`
      + card.square(x, y, tile, card.levels[0], { radius: 12 })
      + card.square(x + 1.5, y + 1.5, tile - 3, 'none', { radius: 11, cls: card.flash(wave[0], wave[0] + 0.2, 0.2), extra: `opacity="0" stroke="${card.accent}" stroke-width="3"` })
      + icon(tool.icon, x + (tile - 52) / 2, y + 26, 52, card.accent)
      + card.text(x + tile / 2, y + 112, tool.name, { size: 18, anchor: 'middle', max: tile - 12 })
      + '</g></g>');
  });
  return card;
}

function stats(theme) {
  const towers = [['Commits', data.commits], ['PRs', data.pullRequests], ['Issues', data.issues], ['Stars', data.stars], ['Repos', data.repos]];
  const card = new Card(theme, HALF, 400, 12, `Stats: ${towers.map(([label, value]) => `${number(value)} ${label}`).join(', ')}`);
  card.heading('Stats', true);
  card.add(card.text(134, 55, 'log scale, public only', { size: 16, fill: card.muted }));
  const most = Math.max(1, ...towers.map(([, value]) => value));
  const floor = 330;
  const pitch = 22;
  towers.forEach(([label, value], t) => {
    const x = 40 + t * 121;
    const height = value ? Math.max(1, Math.round((Math.log10(value + 1) / Math.log10(most + 1)) * 9)) : 0;
    // The bottom row of empty squares keeps a zero visible as a place, not a gap.
    card.add(card.squares([0, 1, 2].map((c) => [x + c * pitch, floor - pitch]), 19, card.levels[0]));
    for (let row = 0; row < height; row++) {
      const shade = card.levels[Math.min(4, 1 + Math.floor((row / 9) * 4))];
      const blocks = [0, 1, 2].map((c) => [x + c * pitch, floor - (row + 1) * pitch]);
      card.add(card.squares(blocks, 19, shade, `class="${card.enter('land', 0.2 + t * 0.15 + row * 0.14, 0.5, { exit: 'opacity:0;transform:translateY(-40px)', wait: (9 - row) * 0.06 })}"`));
      const glint = 5 + t * 0.35 + row * 0.07;
      card.add(card.squares(blocks, 19, mix(shade, '#ffffff', 0.6), `opacity="0" class="${card.flash(glint, glint, 0.14)}"`));
    }
    const done = 0.3 + t * 0.15 + height * 0.14 + 0.1;
    const middle = x + 1.5 * pitch - 1.5;
    card.add(
      `<g class="${card.hop(5 + t * 0.35 + height * 0.07, 9)}">${card.text(middle, floor - Math.max(1, height) * pitch - 14, number(value), { size: 26, weight: 700, anchor: 'middle', cls: card.enter('rise', done) })}</g>`,
      card.text(middle, floor + 32, label, { size: 18, fill: card.muted, anchor: 'middle' }),
    );
  });
  return card;
}

function languages(theme) {
  const parts = percentages(data.languages);
  const share = (p) => (p.exact < 1 ? '<1%' : `${Math.round(p.exact)}%`);
  const card = new Card(theme, HALF, 400, 13, `Languages: ${parts.map((p) => `${p.name} ${share(p)}`).join(', ') || 'none yet'}`);
  card.heading('Languages', true);
  const [, l1, l2, l3, l4] = card.levels;
  const colors = [l4, l3, l2, card.muted, l1, mix(card.muted, card.card, 0.55)];
  const order = parts.flatMap((p, i) => Array(p.squares).fill(i));
  const place = (i) => [40 + (i % 10) * 28, 88 + Math.floor(i / 10) * 28];
  card.add(card.squares(Array.from({ length: 100 }, (_, i) => place(i)), 24, card.levels[0]));
  const bow = (p) => 4.4 + p * 0.75;
  parts.forEach((_, p) => {
    const group = order.map((q, i) => (q === p ? card.square(...place(i), 24, colors[p], { cls: card.enter('spin', 0.3 + i * 0.022, 0.4, { exit: 'opacity:0;transform:rotate(90deg) scale(.3)', wait: (99 - i) * 0.006 }) }) : ''));
    card.add(`<g class="${card.hop(bow(p), 7, 0.6)}">${group.join('')}</g>`);
  });
  let filled = 0;
  parts.forEach((p, i) => {
    const y = 88 + i * 46;
    const cls = card.enter('rise', 0.3 + filled * 0.022);
    filled += p.squares;
    const nudge = card.move([[bow(i), STILL], [bow(i) + 0.24, 'transform:translateX(8px)'], [bow(i) + 0.6, STILL]]);
    card.add(`<g class="${nudge}">`, card.square(356, y + 2, 20, colors[i], { cls }), card.text(388, y + 19, p.name, { size: 20, max: 138, cls }), '</g>',
      card.text(HALF - 40, y + 19, share(p), { size: 20, fill: card.muted, anchor: 'end', cls }));
  });
  return card;
}

const longDate = (iso, year = false) => new Date(`${iso}T00:00:00Z`)
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }), timeZone: 'UTC' });
const range = (days) => {
  if (!days.length) return 'No streak right now';
  const [a, b] = [days[0].date, days.at(-1).date];
  return a === b ? longDate(a, true) : `${longDate(a, a.slice(0, 4) !== b.slice(0, 4))} - ${longDate(b, true)}`;
};

function streak(theme) {
  const { weeks, total } = data.calendar;
  const days = weeks.flat();
  const { longest, current } = streaks(days);
  const card = new Card(theme, FULL, 330, 14,
    `${plural(total, 'contribution')} in the last year. Current streak: ${plural(current.length, 'day')}. Longest streak: ${plural(longest.length, 'day')} (${range(longest)})`);
  card.heading('Contributions, last 12 months', true);

  const pitch = 850 / weeks.length;
  const size = pitch * 0.82;
  const top = 128;
  const glow = new Map(longest.map((day, i) => [day.date, i]));
  const lightStep = Math.min(0.12, 3 / Math.max(1, longest.length));
  const lit = [];
  const month = (w) => longDate(weeks[w][0].date).slice(0, 3);
  const starts = weeks.map((_, w) => w).filter((w) => w === 0 || month(w) !== month(w - 1));
  starts.forEach((w, i) => {
    // A month with under three visible weeks has no room for its label.
    if ((starts[i + 1] ?? weeks.length) - w > 2) card.add(card.text(40 + w * pitch, top - 14, month(w), { size: 16, fill: card.muted }));
  });
  const scan = (w) => 0.2 + w * 0.035;
  const shock = 2.4 + longest.length * lightStep + 0.5;
  const source = weeks.findIndex((week) => week.some((day) => day.date === longest.at(-1)?.date));
  weeks.forEach((week, w) => {
    const x = 40 + w * pitch;
    const cells = [];
    const rings = [];
    for (const day of week) {
      const row = new Date(`${day.date}T00:00:00Z`).getUTCDay();
      const y = top + row * pitch;
      card.add(card.square(x, y, size, card.levels[0]));
      if (day.level) cells.push(card.square(x, y, size, card.levels[day.level], { cls: card.enter('pop', scan(w) + row * 0.02, 0.4, { wait: (w / weeks.length) * 0.6 }) }));
      if (glow.has(day.date)) {
        rings.push(card.square(x + 1, y + 1, size - 2, 'none', { cls: card.enter('pop', 2.4 + glow.get(day.date) * lightStep), extra: `stroke="${card.ink}" stroke-width="2.4"` }));
      }
    }
    // The wave starts at the streak and weakens with distance.
    const far = Math.abs(w - source);
    const wave = longest.length ? card.hop(shock + far * 0.035, Math.max(2, 9 - far * 0.18)) : '';
    if (cells.length) card.add(`<g class="${wave}">${cells.join('')}</g>`);
    if (rings.length) lit.push(`<g class="${wave}">${rings.join('')}</g>`);
  });
  card.add(...lit);
  const crossing = card.move([[0.1, 'opacity:1;transform:none'], [scan(weeks.length), `opacity:1;transform:translateX(${n(weeks.length * pitch)}px)`]], { rest: 'opacity:0;transform:none', ease: 'linear' });
  card.add(`<rect x="36" y="${top - 4}" width="4" height="${n(7 * pitch + 5)}" rx="2" fill="${card.accent}" opacity="0" class="${crossing}"/>`);
  const today = [40 + (weeks.length - 1) * pitch, top + new Date(`${days.at(-1).date}T00:00:00Z`).getUTCDay() * pitch];
  const pings = [4.6, 7.4, 10.2].flatMap((at) => [[at - 0.01, 'opacity:0;transform:none'], [at, 'opacity:1;transform:none'], [at + 0.9, 'opacity:0;transform:scale(2.6)']]);
  card.add(card.square(...today, size, 'none', { cls: card.move(pings, { rest: 'opacity:0;transform:none', ease: 'ease-out' }), extra: `opacity="0" stroke="${card.accent}" stroke-width="2"` }));

  const legend = top + 7 * pitch + 26;
  if (longest.length) {
    card.add(
      card.square(41, legend - 13, 14, 'none', { extra: `stroke="${card.ink}" stroke-width="2.4"` }),
      card.text(66, legend, 'Longest streak', { size: 16, fill: card.muted }),
    );
  }
  card.add(card.text(740, legend, 'Less', { size: 16, fill: card.muted, anchor: 'end' }));
  card.levels.forEach((level, i) => card.add(card.square(750 + i * 18, legend - 13, 14, level)));
  card.add(card.text(846, legend, 'More', { size: 16, fill: card.muted }));

  const first = days[0]?.date;
  const facts = [
    [number(total), 'contributions', first ? `Since ${longDate(first, true)}` : ''],
    [number(current.length), current.length === 1 ? 'day, current streak' : 'days, current streak', range(current)],
    [number(longest.length), longest.length === 1 ? 'day, longest streak' : 'days, longest streak', range(longest)],
  ];
  facts.forEach(([value, label, dates], i) => {
    const y = 112 + i * 78;
    const cls = card.enter('rise', 0.6 + i * 0.2);
    card.add(
      card.text(930, y, value, { size: 34, weight: 700, fill: card.accent, cls }),
      card.text(930 + value.length * 34 * CHAR + 12, y, label, { size: 18, cls, max: 298 - value.length * 34 * CHAR }),
      card.text(930, y + 28, dates, { size: 17, fill: card.muted, cls, max: 310 }),
    );
  });
  return card;
}

function projectsHeading(theme) {
  const card = new Card(theme, FULL, 92, 12, 'Projects');
  card.heading('Projects');
  const next = random('projects');
  for (let c = 0; c < 38; c++) {
    const column = [];
    for (let r = 0; r < 2; r++) {
      const level = Math.min(4, Math.floor(next() * (1 + (c / 38) * 5)));
      const [x, y] = [FULL - 40 - (38 - c) * 24 + 4, 24 + r * 24];
      card.add(card.square(x, y, 20, card.levels[0]));
      if (level) column.push(card.square(x, y, 20, card.levels[level], { cls: card.enter('push', 0.2 + c * 0.04 + r * 0.06, 0.5, { exit: 'opacity:0;transform:translateX(48px)', wait: (c / 38) * 0.6 }) }));
    }
    const swell = [3.6, 6.4, 9].flatMap((start) => {
      const at = start + c * 0.03;
      return [[at, STILL], [at + 0.22, 'transform:translateY(-8px)'], [at + 0.5, 'transform:translateY(6px)'], [at + 0.8, STILL]];
    });
    if (column.length) card.add(`<g class="${card.move(swell)}">${column.join('')}</g>`);
  }
  return card;
}

const project = (item, index) => (theme) => {
  const card = new Card(theme, HALF, 250, 12, `${item.name}: ${item.description}`);
  // A mirrored 5x5 mark made from the repo name, like a GitHub identicon.
  const bits = createHash('sha1').update(item.name).digest();
  const mark = [];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const half = c < 3 ? c : 4 - c;
      const on = bits[r * 3 + half] % 2;
      const [x, y] = [HALF - 40 - 5 * 16 + c * 16 + 2, 32 + r * 16];
      card.add(card.square(x, y, 14, card.levels[0]));
      const fold = `opacity:0;transform:translateX(${(2 - c) * 16}px) scale(.4)`;
      if (on) mark.push(card.square(x, y, 14, card.levels[2 + (bits[r * 3 + half] >> 4) % 3], { cls: card.enter(fold, 0.2 + r * 0.12, 0.6, { exit: fold }) }));
    }
  }
  const march = [[0, 0], [-8, 0], [-8, -5], [0, 0], [8, 0], [8, -5], [0, 0]].map(([x, y], i) => [3.4 + index * 1.7 + i * 0.28, `transform:translate(${x}px,${y}px)`]);
  card.add(`<g class="${card.move(march, { ease: 'steps(1)' })}">${mark.join('')}</g>`);
  card.add(card.text(40, 62, item.name, { size: 28, weight: 700, max: 440, cls: card.enter('rise', 0.2) }));
  const lines = wrap(item.description, 36);
  if (lines.length > 3) throw new Error(`config.json: the description of ${item.name} is too long (about 100 characters fit)`);
  lines.forEach((line, i) => card.add(card.text(40, 102 + i * 28, line, { size: 20, fill: card.muted, cls: card.enter('rise', 0.4 + i * 0.12) })));

  const y = 214;
  card.add(
    card.square(40, y - 14, 16, card.levels[3], { cls: card.enter('pop', 0.9) }),
    card.text(66, y, item.language, { size: 18, cls: card.enter('rise', 0.9) }),
  );
  let right = HALF - 40;
  [...item.tags].reverse().forEach((tag, i) => {
    const width = tag.length * 17 * CHAR + 24;
    right -= width;
    card.add(`<g class="${card.enter('pop', 1.1 + (item.tags.length - 1 - i) * 0.12)}">`
      + `<rect x="${n(right)}" y="${y - 22}" width="${n(width)}" height="32" rx="6" fill="${card.levels[0]}"/>`
      + card.text(right + 12, y, tag, { size: 17 }) + '</g>');
    right -= 10;
  });
  card.runner(3.2 + index * 1.7, 2);
  if (right < 66 + item.language.length * 18 * CHAR) throw new Error(`config.json: the tags of ${item.name} do not fit`);
  return card;
};

const link = (item, index) => (theme) => {
  const card = new Card(theme, 296, 84, 10, item.name);
  // The turns share the hold, however many links there are.
  const turn = 3 + index * Math.min(1.3, 4.6 / Math.max(1, config.links.length - 1));
  const width = 32 + 16 + item.name.length * 22 * CHAR;
  const x = (296 - width) / 2;
  card.add(
    `<g class="${card.move([[turn, STILL], [turn + 0.2, 'transform:translateY(-8px) rotate(-10deg)'], [turn + 0.45, 'transform:rotate(8deg)'], [turn + 0.7, STILL]])}"><g class="${card.enter('spin', 0.2 + index * 0.08)}">${icon(item.icon, x, 26, 32, card.accent)}</g></g>`,
    card.text(x + 48, 50, item.name, { weight: 700, max: 210, cls: card.enter('rise', 0.35 + index * 0.08) }),
  );
  card.runner(turn, 1.3);
  return card;
};

function footer(theme) {
  const card = new Card(theme, FULL, 170, 11, 'git push origin main. Everything up-to-date');
  const count = 50;
  const command = card.type(66, 52, 'git push origin main', 0.2, { weight: 700 });
  card.add(card.text(40, 52, '$', { fill: card.accent, weight: 700 }), command.markup);
  const place = (i) => [40 + i * 24, 76];
  card.add(card.squares(Array.from({ length: count }, (_, i) => place(i)), 20, card.levels[0]));
  const comet = [];
  for (let i = 0; i < count; i++) {
    const shade = card.levels[1 + Math.floor((i / count) * 4)];
    card.add(card.square(...place(i), 20, shade, { cls: card.enter('push', 0.8 + i * 0.035, 0.45, { exit: 'opacity:0;transform:translateX(60px)', wait: (i / count) * 0.6 }) }));
    const at = 5.6 + i * 0.022;
    comet.push(card.square(...place(i), 20, mix(shade, '#ffffff', 0.65), { cls: card.flash(at, at, 0.16), extra: 'opacity="0"' }));
  }
  card.add(...comet);
  // The push lands: squares burst from the end of the bar.
  const spark = random('burst');
  for (const start of [3.05, 6.75]) {
    for (let i = 0; i < 12; i++) {
      const [dx, up] = [-20 - spark() * 190, 25 + spark() * 45];
      const cls = card.move([[start, 'opacity:1;transform:none'],
        [start + 0.35, `opacity:1;transform:translate(${n(dx * 0.55)}px,${n(-up)}px) rotate(90deg)`],
        [start + 0.95, `opacity:0;transform:translate(${n(dx)}px,${n(40 + spark() * 30)}px) rotate(260deg)`]], { rest: 'opacity:0;transform:none', ease: 'ease-out' });
      card.add(card.square(1216, 80, 7 + spark() * 6, card.levels[2 + Math.floor(spark() * 3)], { cls, extra: 'opacity="0"' }));
    }
  }
  card.add(card.type(40, 134, 'Everything up-to-date', 3.05, { fill: card.muted }).markup);
  return card;
}

// ----------------------------------------------------------------- output

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const profile = `https://github.com/${config.username}`;
const search = (query, type) => `https://github.com/search?q=${encodeURIComponent(query)}&type=${type}`;
const repositories = `${profile}?tab=repositories`;

/** Tooltip with the exact share of every language, including the ones grouped as Other. */
function languageTip() {
  const all = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  const total = all.reduce((sum, [, size]) => sum + size, 0);
  return all.slice(0, 12).map(([name, size]) => `${name} ${((size / total) * 100).toFixed(1)}%`).join(', ') + (all.length > 12 ? `, and ${all.length - 12} more` : '');
}

/** The month of the longest streak on the profile page. */
function streakUrl() {
  const last = streaks(data.calendar.weeks.flat()).longest.at(-1)?.date;
  if (data.sample || !last) return profile;
  const [year, month] = last.split('-').map(Number);
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return `${profile}?tab=overview&from=${end.slice(0, 8)}01&to=${end}`;
}

// GitHub strips :hover and scripts, so a link (url) and a tooltip (tip) are all a card can do with the mouse.
const cards = [
  { file: 'header', draw: header, width: '100%', url: repositories, tip: `See what ${config.name} is building` },
  { file: 'about', draw: about, width: '100%', url: search(`author:${config.username}`, 'commits'), tip: 'Read my public commits' },
  { file: 'stack', draw: stack, width: '100%', url: repositories, tip: 'See these tools in my repositories' },
  { file: 'stats', draw: stats, width: '49%', url: search(`author:${config.username} is:pr is:public`, 'pullrequests'), tip: 'See my public pull requests' },
  { file: 'languages', draw: languages, width: '49%', url: repositories, tip: languageTip() || 'See my repositories' },
  { file: 'streak', draw: streak, width: '100%', url: streakUrl(), tip: 'See the month of my longest streak' },
  { file: 'projects', draw: projectsHeading, width: '100%', url: repositories, tip: `See all ${number(data.repos)} public repositories` },
  ...config.projects.map((p, i) => ({ file: `project-${i + 1}-${slug(p.name)}`, draw: project(p, i), width: '49%', url: p.url, tip: `Open ${p.name}: ${p.tags.join(', ')}` })),
  ...config.links.map((l, i) => ({ file: `link-${i + 1}-${slug(l.name)}`, draw: link(l, i), width: '23%', url: l.url, tip: l.tip ?? l.name })),
  { file: 'footer', draw: footer, width: '100%', url: `${profile}/${config.username}`, tip: 'See the code that draws these cards' },
];

const outputs = new Map();
for (const card of cards) {
  for (const theme of THEMES) {
    const drawn = card.draw(theme);
    card.alt = drawn.title;
    outputs.set(`${card.file}-${theme}.svg`, await drawn.svg());
  }
}

await mkdir(here('cards/'), { recursive: true });
for (const old of await readdir(here('cards/'))) {
  if (old.endsWith('.svg') && !outputs.has(old)) await rm(here(`cards/${old}`));
}
for (const [file, svg] of outputs) await writeFile(here(`cards/${file}`), svg);

const picture = ({ file, alt, width, url, tip }) => `<a href="${esc(url)}" title="${esc(tip)}"><picture>`
  + `<source media="(prefers-color-scheme: dark)" srcset="profile/cards/${file}-dark.svg">`
  + `<img src="profile/cards/${file}-light.svg" width="${width}" alt="${esc(alt)}" title="${esc(tip)}"></picture></a>`;
const rows = [];
for (const card of cards) {
  // Narrow cards of the same width share a row: two at 49%, four at 23%.
  const last = rows.at(-1);
  const perRow = { '49%': 2, '23%': 4 }[card.width] ?? 1;
  if (last && last.width === card.width && last.cards.length < perRow) last.cards.push(card);
  else rows.push({ width: card.width, cards: [card] });
}
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->\n\n${rows
  .map((row) => `<p align="center">\n  ${row.cards.map(picture).join('\n  ')}\n</p>`).join('\n\n')}\n`;
await writeFile(here('../README.md'), readme);

const bytes = [...outputs.values()].reduce((sum, svg) => sum + Buffer.byteLength(svg), 0);
console.log(`Drew ${outputs.size} cards (${Math.round(bytes / 1024)} KB)${data.sample ? ' with sample data' : ''} and README.md.`);
