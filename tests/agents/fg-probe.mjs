import { chromium } from 'playwright-core';
import { startServer } from '../serve.mjs';
import { join } from 'node:path';
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: '/home/user/chrome/linux-159.0.8154.112/chrome-linux64/chrome', args: ['--no-sandbox','--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('console', m => console.log('[page]', m.text().slice(0,200)));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__nebula);
await page.setInputFiles('#fileInput', join(process.cwd(), 'tests/fixtures/The.Matrix.1999.1080p.BluRay.x264-E2E.mov'));
await page.waitForFunction(() => window.__nebula.getState().analysis);
const r = await page.evaluate(async () => {
  const MB = window.__nebula.__MB();
  const input = window.__nebula.__inputForDebug();
  const vt = (await input.getVideoTracks())[0];
  const o = { hasVt: !!vt, hasSink: typeof MB.CanvasSink };
  try {
    const sink = new MB.CanvasSink(vt, { width: 640 });
    const s = await sink.getSample(1.0);
    o.sample = s ? { hasCanvas: !!s.canvas, ts: s.timestamp } : null;
    if (s) { const b = await new Promise(res => s.canvas.toBlob(res, 'image/jpeg', 0.9)); o.blob = b ? b.size : null; }
  } catch (e) { o.err = String(e).slice(0, 200); }
  return o;
});
console.log('PROBE', JSON.stringify(r));
await browser.close(); server.close(); process.exit(0);
