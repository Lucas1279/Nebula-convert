// Debug: probe how the vendored engine calls audio/video option callbacks.
import { chromium } from 'playwright-core';
import { startServer } from '../serve.mjs';
import { join } from 'node:path';

const FIX = new URL('../fixtures/', import.meta.url).pathname;
const { server, url } = await startServer();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/home/user/chrome/linux-159.0.8154.112/chrome-linux64/chrome',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
page.on('console', (m) => console.log('[page]', m.text().slice(0, 220)));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__nebula);
await page.setInputFiles('#fileInput', join(FIX, '1080p-h264-ac3.mkv'));
await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, '1080p-h264-ac3.mkv');
const out = await page.evaluate(async () => {
  const mod = window.__nebula.__MB();
  const input = window.__nebula.__inputForDebug();
  const log = [];
  const target = new mod.BufferTarget();
  const output = new mod.Output({ format: new mod.Mp4OutputFormat(), target });
  const conv = await mod.Conversion.init({
    input, output,
    audio: async (track, n) => { log.push(`n=${n}`); return n === 0 ? {} : { discard: true }; },
  });
  await conv.execute();
  return { log, size: target.buffer.byteLength, discarded: (conv.discardedTracks || []).length };
});
console.log('RESULT', JSON.stringify(out));
await browser.close();
server.close();
process.exit(0);
