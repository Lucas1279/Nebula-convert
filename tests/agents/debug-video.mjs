// Debug: probe video: {discard:true} inside the real page + check convertToBuffer wiring.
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
page.on('console', (m) => console.log('[page]', m.text().slice(0, 200)));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__nebula);
const fixtureName = process.argv[2] || '1080p60.mp4';
await page.setInputFiles('#fileInput', join(FIX, fixtureName));
await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, fixtureName);
const out = await page.evaluate(async () => {
  const mod = window.__nebula.__MB();
  const input = window.__nebula.__inputForDebug();
  const target = new mod.BufferTarget();
  const output = new mod.Output({ format: new mod.Mp4OutputFormat(), target });
  const conv = await mod.Conversion.init({ input, output, video: { discard: true } });
  await conv.execute();
  const outIn = new mod.Input({ source: new mod.BlobSource(new Blob([target.buffer])), formats: mod.ALL_FORMATS });
  const types = (await outIn.getTracks()).map((t) => t.type);
  // now check what convertToBuffer does internally
  const st = window.__nebula.getState();
  return { engineResult: types, mode: st.mode, cover: st.cover };
});
console.log('ENGINE video discard →', JSON.stringify(out.engineResult));
const conv = await page.evaluate(async () => {
  const r = await window.__nebula.grabFrameCover();
  return { got: !!r, len: r?.data?.length || 0, src: r?.source || null };
});
console.log('frame-grab →', JSON.stringify(conv));
await browser.close();
server.close();
process.exit(0);
