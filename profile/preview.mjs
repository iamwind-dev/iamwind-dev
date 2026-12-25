// Local preview of README.md in light and dark at GitHub's README width: node profile/preview.mjs
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT) || 4173;
const README_WIDTH = 846; // content width of a profile README on a desktop screen
const cards = new URL('cards/', import.meta.url);

/** The README with one theme forced, instead of following the system setting. */
const themed = (html, theme) => html
  .replace(/<source[^>]*>/g, '')
  .replace(/-light\.svg"/g, `-${theme}.svg"`)
  .replace(/<a /g, '<a target="_blank" rel="noopener" ');

const page = (readme) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Profile README preview</title>
<style>
  body { margin: 0; display: flex; flex-wrap: wrap; font: 16px/1.5 -apple-system, "Segoe UI", sans-serif; }
  section { flex: 1 0 min(${README_WIDTH + 48}px, 100%); box-sizing: border-box; padding: 24px; }
  .light { background: #fff; color: #1f2328; } .dark { background: #0d1117; color: #f0f6fc; }
  h1 { font-size: 16px; } h1, article { width: min(${README_WIDTH}px, 100%); margin: 0 auto 16px; }
  p { margin: 0 0 16px; } img { max-width: 100%; box-sizing: content-box; }
</style></head><body>
${['light', 'dark'].map((t) => `<section class="${t}"><h1>${t === 'light' ? 'Light' : 'Dark'}</h1><article>${themed(readme, t)}</article></section>`).join('\n')}
</body></html>`;

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = pathname.match(/^\/profile\/cards\/([\w-]+\.svg)$/)?.[1];
  try {
    const body = file
      ? await readFile(new URL(file, cards))
      : pathname === '/' && page(await readFile(new URL('../README.md', import.meta.url), 'utf8'));
    if (!body) throw new Error('not found');
    res.writeHead(200, { 'content-type': file ? 'image/svg+xml' : 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Preview: http://localhost:${PORT}`));
