import { chromium } from 'playwright-core';
import { startServer } from '../serve.mjs';
const exe = process.env.CHROME_PATH || '/home/user/chrome/linux-159.0.8154.112/chrome-linux64/chrome';
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.goto(url, { waitUntil: 'load' });
const out = await page.evaluate(async () => {
  const cfgs = ['avc1.42001f','avc1.420028','avc1.4d0028','avc1.64001f','avc1.640028','avc1.64002a','vp09.00.10.08'];
  const res = {};
  for (const codec of cfgs) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: 1280, height: 720, bitrate: 5e6, framerate: 30 });
      if (r.supported) {
        // actually try configure to validate
        const enc = new VideoEncoder({ output: () => {}, error: () => {} });
        try { enc.configure({ codec, width: 1280, height: 720, bitrate: 5e6, framerate: 30 }); res[codec] = 'configure-ok'; }
        catch (e) { res[codec] = 'configure-fail: ' + e.message.slice(0, 80); }
        enc.close();
      } else res[codec] = 'unsupported';
    } catch (e) { res[codec] = 'probe-err ' + e.message.slice(0, 80); }
  }
  // audio: aac encode attempt
  const aa = {};
  for (const [codec, ch] of [['mp4a.40.2',2],['mp4a.40.2',6],['opus',2]]) {
    try {
      const r = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: ch, bitrate: 192000 });
      aa[`${codec}/${ch}ch`] = r.supported ? 'supported' : 'unsupported';
    } catch (e) { aa[`${codec}/${ch}ch`] = 'err ' + e.message.slice(0,60); }
  }
  return { video: res, audio: aa, ua: navigator.userAgent.slice(0, 90) };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
await browser.close(); server.close();
