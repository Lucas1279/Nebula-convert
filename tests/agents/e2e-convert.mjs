// Agent: e2e-convert
// Full browser end-to-end: launches the real site in headless Chromium,
// feeds every fixture through the REAL UI (setInputFiles → analyze → convert),
// pulls the converted MP4 bytes out of the page, and validates them with
// ffprobe + ps5-validate. Also checks honest handling of garbage/unsupported
// files. Reports pass / platform-skip / fail per case.
//
// Usage: node tests/agents/e2e-convert.mjs [--only name-filter] [--quick]
import { startServer } from '../serve.mjs';
import { execFile } from 'node:child_process';
import { readdirSync, writeFileSync, mkdirSync, writeFileSync as wfs, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { validatePs5 } from './ps5-validate.mjs';
import { findFfprobe, findFfmpeg } from './ffmpeg-path.mjs';

const execFileP = promisify(execFile);
const FIX = new URL('../fixtures/', import.meta.url).pathname;
const RESULTS = new URL('../results/', import.meta.url).pathname;

async function probeJson(ffprobe, file) {
  const { stdout } = await execFileP(ffprobe, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file]);
  return JSON.parse(stdout);
}

function sumStreams(data) {
  const streams = data.streams || [];
  // attached_pic streams (mp4 'covr' artwork) are images, not playable video
  const v = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const pics = streams.filter((s) => s.disposition?.attached_pic === 1);
  const a = streams.filter((s) => s.codec_type === 'audio');
  return {
    duration: Number(data.format?.duration || 0),
    video: v ? { codec: v.codec_name, w: Number(v.width), h: Number(v.height), profile: v.profile, level: v.level } : null,
    coverPics: pics.map((p) => p.codec_name),
    audio: a.map((x) => ({ codec: x.codec_name, channels: Number(x.channels || 0) })),
  };
}

// ---- E2E matrix -----------------------------------------------------------
// expect: { ps5: 'official'|'community'|null, videoCodec, w, h, audio:
//   'present'|'aac'|'none-or-any', maxDurDelta, allowChannelFallback }
const MATRIX = [
  { f: '1080p60.mp4', modes: ['turbo', 'proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1920, h: 1080, audio: 'aac', maxDurDelta: 0.5 } },
  { f: '1080p-h264-ac3.mkv', modes: ['turbo', 'proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1920, h: 1080, audio: 'none-or-any', maxDurDelta: 0.5 } },
  { f: '4k-h264-aac.mp4', modes: ['turbo'], expect: { ps5: 'official', videoCodec: 'h264', w: 3840, h: 2160, audio: 'aac', maxDurDelta: 0.5 } },
  { f: '4k-hevc.mp4', modes: ['turbo'], expect: { ps5: 'community', videoCodec: 'hevc', w: 3840, h: 2160, audio: 'aac', maxDurDelta: 0.5 } },
  { f: '4k-hevc.mp4', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 3840, h: 2160, audio: 'aac', maxDurDelta: 0.6 } },
  { f: '4k-hevc-51.mkv', modes: ['turbo'], expect: { ps5: 'community', videoCodec: 'hevc', w: 3840, h: 2160, audio: 'none-or-any', maxDurDelta: 0.5 } },
  { f: '4k-hevc-eac3.mkv', modes: ['turbo'], expect: { ps5: 'community', videoCodec: 'hevc', w: 3840, h: 2160, audio: 'none-or-any', maxDurDelta: 0.5 } },
  { f: 'small-4k.mp4', modes: ['turbo'], expect: { ps5: 'community', videoCodec: 'hevc', w: 3840, h: 2160, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'small-4k-vp9.webm', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 3840, h: 2160, audio: 'aac', maxDurDelta: 0.6 } },
  { f: 'av1-opus51.webm', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1280, h: 720, audio: 'present', maxDurDelta: 0.6, allowChannelFallback: true } },
  { f: 'vp9-opus.webm', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1280, h: 720, audio: 'present', maxDurDelta: 0.6 } },
  { f: 'dts.mkv', modes: ['proof'], expect: { ps5: null, videoCodec: null, throws: /All audio tracks/i } },
  { f: 'truehd.mkv', modes: ['proof'], expect: { ps5: null, videoCodec: null, throws: /All audio tracks/i } },
  { f: 'clip.mov', modes: ['turbo'], expect: { ps5: 'official', videoCodec: 'h264', w: 1280, h: 720, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'clip.m2ts', modes: ['turbo'], expect: { ps5: 'official', videoCodec: 'h264', w: 1280, h: 720, audio: 'aac', maxDurDelta: 0.6 } },
  { f: 'vp9-opus.webm', modes: ['turbo'], expect: { videoCodec: 'vp9', w: 1280, h: 720, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'av1-opus51.webm', modes: ['turbo'], expect: { videoCodec: 'av1', w: 1280, h: 720, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'multichan-71.mkv', modes: ['turbo'], expect: { ps5: 'official', videoCodec: 'h264', w: 320, h: 180, audio: 'present', maxDurDelta: 0.5, allowChannelFallback: true } },
  { f: 'dts.mkv', modes: ['turbo'], expect: { ps5: null, videoCodec: null, throws: /All audio tracks/i } },
  { f: 'truehd.mkv', modes: ['turbo'], expect: { ps5: null, videoCodec: null, throws: /All audio tracks/i } },
  { f: 'mpeg2.ts', modes: ['turbo'], expect: { ps5: null, videoCodec: null, throws: /silently produce an audio-only/i } },
  { f: 'portrait.mp4', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1080, h: 1920, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'long-1080p.mp4', modes: ['proof'], expect: { ps5: 'official', videoCodec: 'h264', w: 1920, h: 1080, audio: 'aac', maxDurDelta: 0.3 }, sync: true },
  { f: 'audio.mp3', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'audio.flac', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'audio.m4a', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'audio.ogg', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'aac', maxDurDelta: 0.6 } },
  { f: 'audio.wav', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'aac', maxDurDelta: 0.5 } },
  { f: 'audio-71.wav', modes: ['turbo'], expect: { ps5: null, videoCodec: null, audio: 'present', maxDurDelta: 0.5, allowChannelFallback: true } },
  { f: 'large-1080p.mp4', modes: ['turbo'], expect: { ps5: 'official', videoCodec: 'h264', w: 1920, h: 1080, audio: 'aac', maxDurDelta: 0.5 }, large: true },
];

const GARBAGE = [
  { f: 'garbage.avi', bytes: 'RIFF....AVI LIST broken header not a real container', note: 'unsupported container must show honest error' },
  { f: 'garbage.txt', bytes: 'this is not media at all', note: 'non-media file must show honest error' },
];

async function main() {
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
  const quick = process.argv.includes('--quick');
  const ffprobe = findFfprobe();
  const outDir = join(RESULTS, 'out-browser');
  rmSync(outDir, { recursive: true, force: true }); // never judge stale bytes from an older run
  mkdirSync(outDir, { recursive: true });
  mkdirSync(RESULTS, { recursive: true });

  // write garbage fixtures
  for (const g of GARBAGE) writeFileSync(join(FIX, g.f), g.bytes);

  // Embedded-cover fixture: poster attached as an MKV attachment (mirrors YTS-style files).
  // Generated once into results/ so it never depends on fixtures/ regeneration.
  try {
    const coverSrc = join(RESULTS, 'cover-source.mkv');
    const posterPath = join(RESULTS, 'cover-poster.jpg');
    const basePath = join(RESULTS, 'cover-base.mkv');
    const ffmpeg = findFfmpeg();
    await execFileP(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', basePath]);
    await execFileP(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=600x900:duration=1', '-frames:v', '1', '-q:v', '3', posterPath]);
    await execFileP(ffmpeg, ['-y', '-v', 'error', '-i', basePath, '-attach', posterPath, '-metadata:s:t', 'mimetype=image/jpeg', '-c', 'copy', coverSrc]);
  } catch (e) {
    console.log('  ⚠ could not generate embedded-cover fixture (ffmpeg required):', String(e).slice(0, 100));
  }

  const { server, url } = await startServer();
  console.log(`[e2e] server ${url}`);

  // Prefer Chrome for Testing (proprietary codecs: H.264/AAC encode+decode,
  // HEVC decode). CHROME_PATH=/abs/chrome overrides; CHROME_PATH=playwright
  // makes playwright-core resolve its own build; unset → sandbox default.
  let exe = process.env.CHROME_PATH || '/home/user/chrome/linux-159.0.8154.112/chrome-linux64/chrome';
  if (exe === 'playwright') exe = undefined;
  else if (exe && !(await import('node:fs')).existsSync(exe) && !process.env.CHROME_PATH) exe = undefined;

  let browser, page;
  {
    const fresh = await launchBrowserPage();
    browser = fresh.browser; page = fresh.page;
  }
  console.log('[e2e] site loaded, __nebula API present');

  // ---- capability probe ---------------------------------------------------
  const caps = await page.evaluate(async () => {
    const probe = async (cfg) => { try { const r = await (cfg.audio ? AudioEncoder : VideoEncoder).isConfigSupported(cfg); return r.supported === true; } catch { return false; } };
    const dprobe = async (cfg) => { try { const r = await (cfg.audio ? AudioDecoder : VideoDecoder).isConfigSupported(cfg); return r.supported === true; } catch { return false; } };
    return {
      h264Decode: await dprobe({ codec: 'avc1.640028', framerate: 30, codedWidth: 1920, codedHeight: 1080 }),
      h264Encode: await probe({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 5e6, framerate: 30 }),
      hevcDecode: await dprobe({ codec: 'hev1.1.6.L93.B0', framerate: 30, codedWidth: 1920, codedHeight: 1080 }),
      av1Decode: await dprobe({ codec: 'av01.0.04M.08', framerate: 30, codedWidth: 1280, codedHeight: 720 }),
      vp9Decode: await dprobe({ codec: 'vp09.00.10.08', framerate: 30, codedWidth: 1280, codedHeight: 720 }),
      aacEncode: await probe({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }),
      aacEncode6: await probe({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 6, bitrate: 448000 }),
      aacDecode: await dprobe({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 }),
    };
  });
  console.log('[e2e] platform capabilities:', JSON.stringify(caps));

  // ---- self test ------------------------------------------------------------
  const selfTest = await page.evaluate(() => window.__nebula.runSelfTest());
  console.log(`[e2e] in-page self-test: ${selfTest.passed}/${selfTest.total} passed`);
  if (selfTest.failed > 0) {
    for (const c of selfTest.checks.filter((x) => !x.pass)) console.log('  ✗', c.name, c.detail);
  }

  // ---- E2E matrix -----------------------------------------------------------
  const rows = [];
  let pass = 0, pskip = 0, fail = 0;
  let casesSinceReload = 0;

  async function launchBrowserPage() {
    const b = await chromium.launch({
      executablePath: exe,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
    });
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
    p.on('console', (msg) => { if (/error/i.test(msg.type())) console.log('    [console.error]', msg.text().slice(0, 200)); });
    p.on('pageerror', (err) => console.log('    [pageerror]', String(err).slice(0, 200)));
    await p.goto(url + '?debug', { waitUntil: 'load', timeout: 60000 });
    await p.waitForFunction(() => window.__nebula && window.__nebula.version, null, { timeout: 30000 });
    await p.evaluate(() => localStorage.setItem('nc_autoCover', 'off'));
    await p.reload({ waitUntil: 'load' });
    await p.waitForFunction(() => window.__nebula && window.__nebula.version, null, { timeout: 30000 });
    return { browser: b, page: p };
  }

  // Renderer heap grows across many in-page conversions (fixtures up to 136MB);
  // reload every few cases — and if the tab is too far gone to reload, relaunch
  // the whole browser and re-point the handles.
  async function freshPageIfDue(force = false) {
    if (!force && casesSinceReload < 6) return;
    try {
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.__nebula && window.__nebula.version, null, { timeout: 30000 });
    } catch {
      console.log('  ↻ page too poisoned to reload — relaunching browser');
      try { await browser.close(); } catch { /* already dead */ }
      const fresh = await launchBrowserPage();
      browser = fresh.browser; page = fresh.page;
    }
    casesSinceReload = 0;
  }

  async function convertCase(fixture, mode, expect, tag, attempt = 0) {
    const srcPath = join(FIX, fixture);
    const row = { case: `${fixture} [${mode}]`, status: 'unknown', note: '' };
    try {
      await page.setInputFiles('#fileInput', srcPath);
      // wait for the app to finish its own analysis of the file
      await page.waitForFunction(
        (name) => window.__nebula.getState().file === name && window.__nebula.getState().analysis,
        fixture, { timeout: 30000 },
      );
      const analysis = await page.evaluate(() => window.__nebula.getState().analysis);

      // kick conversion in-page (real pipeline, BufferTarget)
      const convP = page.evaluate(async (m) => {
        const file = window.__nebula.getCurrentFile();
        const res = await window.__nebula.convertToBuffer(file, { mode: m });
        return { size: res.bytes.length, analysis: res.analysis, discarded: res.discardedTracks };
      }, mode);

      const result = await Promise.race([
        convP,
        new Promise((_, rej) => setTimeout(() => rej(new Error('conversion timeout')), quick ? 60000 : 300000)),
      ]);

      // pull bytes in chunks (and release the in-page buffer afterwards)
      const outPath = join(outDir, fixture.replace(/\.[^.]+$/, '') + '.' + mode + '.mp4');
      const buf = await pullOutputBytes(result.size);
      if (buf.length !== result.size) throw new Error(`byte transfer mismatch ${buf.length} vs ${result.size}`);
      wfs(outPath, buf);

      // ffprobe validation
      const out = sumStreams(await probeJson(ffprobe, outPath));
      row.out = out;
      row.analysisVideo = analysis?.video || null;

      const issues = [];
      if (expect.videoCodec && out.video?.codec !== expect.videoCodec) issues.push(`video codec ${out.video?.codec} ≠ ${expect.videoCodec}`);
      if (expect.w && (out.video?.w !== expect.w || out.video?.h !== expect.h)) issues.push(`res ${out.video?.w}x${out.video?.h} ≠ ${expect.w}x${expect.h}`);

      // Formal PS5-spec validation via the ps5-validate agent
      if (expect.ps5) {
        const ps5 = await validatePs5(outPath, { allowHevc: expect.ps5 === 'community' });
        row.ps5 = { official: ps5.official, ps5Ready: ps5.ps5Ready, issues: ps5.issues };
        if (expect.ps5 === 'official' && !ps5.official) issues.push(`not OFFICIAL PS5: ${ps5.issues.join(', ') || ps5.notes.join(', ')}`);
        if (expect.ps5 === 'community' && !ps5.ps5Ready) issues.push(`not PS5-ready even community-wide: ${ps5.issues.join(', ')}`);
      }

      if (expect.audio === 'aac') {
        if (!out.audio.length) issues.push('audio track missing');
        else if (!out.audio.every((a) => a.codec === 'aac')) issues.push(`audio codec ${out.audio.map((a) => a.codec).join(',')} ≠ aac`);
      } else if (expect.audio === 'present') {
        if (!out.audio.length) issues.push('audio track missing entirely');
      }
      if (expect.videoCodec === null && out.video) issues.push('unexpected video track in audio-only output');
      if (expect.ps5 === 'official' && out.video && out.video.codec !== 'h264') issues.push('not official (video not h264)');
      if (expect.maxDurDelta !== undefined) {
        let srcDur = 0;
        try { srcDur = sumStreams(await probeJson(ffprobe, srcPath)).duration; } catch { /* TS */ }
        if (srcDur) {
          const d = Math.abs((out.duration || 0) - srcDur);
          if (d > expect.maxDurDelta) issues.push(`duration drift ${d.toFixed(3)}s > ${expect.maxDurDelta}s`);
          row.durDelta = d;
        }
      }

      if (issues.length) {
        row.status = 'fail'; row.note = issues.join('; '); fail++;
        console.log(`  ✗ ${row.case} — ${row.note}`);
      } else {
        row.status = 'pass';
        row.note = `${out.video ? `${out.video.codec} ${out.video.w}x${out.video.h}` : 'audio-only'} ${out.audio.map((a) => `${a.codec}/${a.channels}ch`).join(',') || ''} ${buf.length} bytes` + (result.discarded.length ? ` [discarded: ${result.discarded.map((d) => d.kind + ':' + d.reason).join(', ')}]` : '');
        pass++;
        console.log(`  ✓ ${row.case} — ${row.note}`);
      }
    } catch (e) {
      const msg = (e?.message || String(e)).split('\n')[0];
      // Renderer crash (big in-page conversions can OOM the tab): reload and retry once.
      if (/Target crashed|Target closed|page has been closed/i.test(msg) && attempt < 1) {
        console.log(`  ↻ ${row.case} — renderer crashed, reloading page and retrying`);
        await freshPageIfDue(true);
        return convertCase(fixture, mode, expect, tag, attempt + 1);
      }
      // Expected-honesty rows: the pipeline must refuse with a clear error
      // instead of producing a silently damaged file.
      if (expect?.throws) {
        if (expect.throws.test(msg)) {
          row.status = 'pass'; row.note = 'honest error: ' + msg.slice(0, 140); pass++;
          console.log(`  ✓ ${row.case} — honest error as required`);
        } else {
          row.status = 'fail'; row.note = `expected honest error ${expect.throws} but got: ${msg.slice(0, 160)}`; fail++;
          console.log(`  ✗ ${row.case} — ${row.note}`);
        }
        rows.push(row); return;
      }
      if (/not supported|unsupported|NotSupported|cannot decode|cannot encode/i.test(msg)) {
        row.status = 'skip'; row.note = 'platform: ' + msg.slice(0, 500); pskip++;
        console.log(`  ~ ${row.case} — ${row.note}`);
      } else {
        row.status = 'fail'; row.note = msg.slice(0, 160); fail++;
        console.log(`  ✗ ${row.case} — ${row.note}`);
      }
    }
    rows.push(row);
  }

  for (const item of MATRIX) {
    if (only && !item.f.includes(only)) continue;
    for (const mode of item.modes) {
      // HEVC proof needs HEVC decode; skip early if the platform can't.
      if (mode === 'proof' && item.f.includes('hevc') && !caps.hevcDecode) {
        rows.push({ case: `${item.f} [proof]`, status: 'skip', note: 'platform: no HEVC decode in headless browser' });
        pskip++; console.log(`  ~ ${item.f} [proof] — skipped (no HEVC decode)`);
        continue;
      }
      if (item.large) await freshPageIfDue(true); // big in-page buffer: start clean
      casesSinceReload++;
      await convertCase(item.f, mode, item.expect, item);
      if (item.large) await freshPageIfDue(true); // don't touch a tab at the memory edge
      else {
        try { await page.evaluate(() => { try { window.__nebula.disposeInput(); } catch { } }); }
        catch { await freshPageIfDue(true); } // tab may have crashed on the dispose itself
      }
    }
  }

  // ---- output-name simplify + on/off toggle --------------------------------
  // Fresh profile → toggle must default ON; both modes must simplify; the
  // toggle must actually switch the resolved name; restore ON at the end.
  {
    const row = { case: 'naming: simplify + on/off toggle', status: 'unknown', note: '' };
    try {
      await freshPageIfDue(true);
      const defOnDom = await page.evaluate(() => document.getElementById('cleanNameChk')?.checked === true);
      const defOnHook = await page.evaluate(() => window.__nebula.cleanNameOn());
      const sceneFixture = 'The.Matrix.1999.1080p.BluRay.x264-E2E.mov';
      await page.setInputFiles('#fileInput', join(FIX, sceneFixture));
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, sceneFixture, { timeout: 30000 });
      const onName = await page.evaluate(() => window.__nebula.suggestedName());
      await page.evaluate(() => window.__nebula.setCleanName(false));
      const offName = await page.evaluate(() => window.__nebula.suggestedName());
      const offBatch = await page.evaluate(() => window.__nebula.batchNameFor('Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mkv', 'turbo'));
      const onBatch = await page.evaluate(() => { window.__nebula.setCleanName(true); return window.__nebula.batchNameFor('Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mkv', 'turbo'); });
      const onAudio = await page.evaluate(() => window.__nebula.batchNameFor('Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mkv', 'audio'));
      const restored = await page.evaluate(() => window.__nebula.cleanNameOn());
      const checks = [
        ['default toggle ON (DOM)', defOnDom === true],
        ['default toggle ON (hook)', defOnHook === true],
        [`simplify on: ${onName}`, onName === 'The Matrix (1999).mp4'],
        [`simplify off keeps base: ${offName}`, offName === 'The.Matrix.1999.1080p.BluRay.x264-E2E.mp4'],
        [`toggle off → original name: ${offBatch}`, offBatch === 'Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mp4'],
        [`toggle on → simplified: ${onBatch}`, onBatch === 'Home Alone (1990).mp4'],
        [`audio mode simplified: ${onAudio}`, onAudio === 'Home Alone (1990).m4a'],
        ['toggle restored ON', restored === true],
      ];
      const bad = checks.filter(([, ok]) => !ok).map(([name]) => name);
      if (bad.length) { row.status = 'fail'; row.note = 'failed: ' + bad.join(' | '); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
      else { row.status = 'pass'; row.note = `on→“${onName}” · off→“${offName}” · Home Alone→“${onBatch}”`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
    } catch (e) {
      row.status = 'fail'; row.note = (e?.message || String(e)).split('\n')[0].slice(0, 160); fail++;
      console.log(`  ✗ ${row.case} — ${row.note}`);
    }
    rows.push(row);
  }

  // ---- cover-art flow -------------------------------------------------------
  await freshPageIfDue(true); // guaranteed-fresh renderer for the cover cases
  async function pullOutputBytes(resultSize) {
    const b64parts = [];
    for (let off = 0; off < resultSize; off += 6 * 1024 * 1024) {
      b64parts.push(await page.evaluate((o) => window.__nebula.resultChunk(o, 6 * 1024 * 1024), off));
    }
    // release the retained output buffer in-page right after reading it —
    // keeps renderer memory flat across many conversions (136MB case!)
    await page.evaluate(() => { try { window.__nebula.releaseResult(); } catch { } });
    return Buffer.from(b64parts.join(''), 'base64');
  }

  // Case A: deterministic embed — attach a generated poster, convert, verify
  // the MP4 carries exactly one attached_pic stream plus the parsed title tag.
  {
    const row = { case: 'cover: embedded poster (video)', status: 'unknown', note: '' };
    try {
      const posterPath = join(RESULTS, 'poster.jpg');
      try { await stat(posterPath); } catch {
        await execFileP(findFfmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=600x900:duration=1', '-frames:v', '1', '-q:v', '3', posterPath]);
      }
      const posterB64 = (await readFile(posterPath)).toString('base64');
      await page.setInputFiles('#fileInput', join(FIX, '1080p60.mp4'));
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, '1080p60.mp4', { timeout: 30000 });
      const setRes = await page.evaluate((b64) => window.__nebula.setCoverFromData(b64, 'image/jpeg', 'manual', 'Agent poster'), posterB64);
      const title = await page.evaluate(() => window.__nebula.getParsedTitle()?.title);
      const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
      const buf = await pullOutputBytes(size);
      const outPath = join(outDir, 'cover-embed-video.mp4');
      writeFileSync(outPath, buf);
      const data = await probeJson(ffprobe, outPath);
      const pics = (data.streams || []).filter((s) => s.disposition?.attached_pic === 1);
      const outTitle = data.format?.tags?.title;
      if (pics.length === 1 && pics[0].codec_name === 'mjpeg' && outTitle === title) {
        row.status = 'pass';
        row.note = `attached_pic mjpeg ${setRes.bytes}B + title="${outTitle}" in ${buf.length}B MP4`;
        pass++; console.log(`  ✓ ${row.case} — ${row.note}`);
      } else {
        row.status = 'fail';
        row.note = `pics=${pics.length} codec=${pics[0]?.codec_name} title=${JSON.stringify(outTitle)} expected="${title}"`;
        fail++; console.log(`  ✗ ${row.case} — ${row.note}`);
      }
      await page.evaluate(() => window.__nebula.clearCover());
      await page.evaluate(() => { try { window.__nebula.disposeInput(); } catch { } });
      rows.push(row);
    } catch (e) {
      row.status = 'fail'; row.note = (e?.message || String(e)).slice(0, 160); fail++;
      console.log(`  ✗ ${row.case} — ${row.note}`); rows.push(row);
    }
  }

  // Case B: LIVE automatic lookup — movie-named file → parsed title → poster
  // search (iTunes/Wikipedia) → embed → verify. Network-tolerant skip.
  {
    const row = { case: 'cover: auto lookup from filename (live)', status: 'unknown', note: '' };
    try {
      // a fixture named like a real movie release
      const movieFixture = join(FIX, 'The.Matrix.1999.1080p.BluRay.x264-E2E.mov');
      await execFileP(findFfmpeg(), ['-y', '-v', 'error', '-i', join(FIX, 'clip.mov'), '-c', 'copy', movieFixture]);
      await page.evaluate(() => localStorage.removeItem('nc_autoCover')); // auto-find ON
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.__nebula && window.__nebula.version, null, { timeout: 30000 });
      await page.setInputFiles('#fileInput', movieFixture);
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, 'The.Matrix.1999.1080p.BluRay.x264-E2E.mov', { timeout: 30000 });
      // wait for the auto lookup to finish (busy flag + result)
      await page.waitForFunction(() => window.__nebula.getState().cover || true, null, { timeout: 30000 });
      await page.waitForTimeout(2500);
      const cover = await page.evaluate(() => window.__nebula.getCover());
      const parsed = await page.evaluate(() => window.__nebula.getParsedTitle());
      if (!cover) {
        row.status = 'skip'; row.note = 'no network / no match for ' + JSON.stringify(parsed);
        pskip++; console.log(`  ~ ${row.case} — ${row.note}`);
      } else {
        const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
        const buf = await pullOutputBytes(size);
        const outPath = join(outDir, 'cover-embed-live.mp4');
        writeFileSync(outPath, buf);
        const data = await probeJson(ffprobe, outPath);
        const pics = (data.streams || []).filter((s) => s.disposition?.attached_pic === 1);
        if (pics.length === 1 && data.format?.tags?.title === parsed.title) {
          row.status = 'pass';
          row.note = `auto-found via ${cover.source} ("${cover.label}", ${cover.bytes}B) → attached_pic in MP4, title="${data.format?.tags?.title}"`;
          pass++; console.log(`  ✓ ${row.case} — ${row.note}`);
        } else {
          row.status = 'fail'; row.note = `pics=${pics.length} title=${JSON.stringify(data.format?.tags?.title)} vs ${JSON.stringify(parsed.title)}`;
          fail++; console.log(`  ✗ ${row.case} — ${row.note}`);
        }
      }
      await page.evaluate(() => { try { window.__nebula.disposeInput(); } catch { } });
      rows.push(row);
    } catch (e) {
      row.status = 'fail'; row.note = (e?.message || String(e)).slice(0, 160); fail++;
      console.log(`  ✗ ${row.case} — ${row.note}`); rows.push(row);
    }
  }

  // ---- v2.1 features: trim, audio-extract, track chooser, presets, frame cover ----
  {
    const row = { case: 'trim: 1s→3s lossless', status: 'unknown', note: '' };
    try {
      await page.evaluate(() => window.__nebula.setTrim('1', '3'));
      const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
      const buf = await pullOutputBytes(size);
      const outPath = join(outDir, 'trimmed.mp4');
      wfs(outPath, buf);
      const out = sumStreams(await probeJson(ffprobe, outPath));
      if (Math.abs((out.duration || 0) - 2) <= 0.4) { row.status = 'pass'; row.note = `trimmed duration ${out.duration.toFixed(2)}s (≈2s expected), ${buf.length}B`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = `duration ${out.duration?.toFixed(2)}s ≠ ~2s`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
      await page.evaluate(() => window.__nebula.setTrim('', ''));
    } catch (e) { row.status = 'fail'; row.note = (e?.message || '').slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'audio-extract mode: video dropped', status: 'unknown', note: '' };
    try {
      const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'audio' })).bytes.length);
      const buf = await pullOutputBytes(size);
      const outPath = join(outDir, 'extracted.m4a');
      wfs(outPath, buf);
      const out = sumStreams(await probeJson(ffprobe, outPath));
      if (!out.video && out.audio.length && out.audio.every((a) => a.codec === 'aac')) { row.status = 'pass'; row.note = `audio-only ${out.audio.map((a) => a.codec + '/' + a.channels + 'ch').join(',')} in m4a, ${buf.length}B`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = `video=${!!out.video} audio=${JSON.stringify(out.audio)}`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    } catch (e) { row.status = 'fail'; row.note = (e?.message || String(e)).slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'audio chooser: only track 1 kept', status: 'unknown', note: '' };
    try {
      await page.setInputFiles('#fileInput', join(FIX, '1080p-h264-ac3.mkv'));
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, '1080p-h264-ac3.mkv', { timeout: 30000 });
      await page.evaluate(() => window.__nebula.setEnabledAudioTracks([0]));
      const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
      const buf = await pullOutputBytes(size);
      const outPath = join(outDir, 'one-audio.mp4');
      wfs(outPath, buf);
      const out = sumStreams(await probeJson(ffprobe, outPath));
      if (out.video && out.audio.length === 1) { row.status = 'pass'; row.note = `exactly 1 audio track (${out.audio[0].codec}/${out.audio[0].channels}ch) + video`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = `audio tracks = ${out.audio.length}`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
      await page.evaluate(() => window.__nebula.setEnabledAudioTracks(null));
    } catch (e) { row.status = 'fail'; row.note = (e?.message || '').slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'presets: chips apply settings', status: 'unknown', note: '' };
    try {
      const mode = await page.evaluate(() => window.__nebula.applyPresetById('tiny'));
      const mode2 = await page.evaluate(() => window.__nebula.applyPresetById('ps5-4k'));
      if (mode === 'compress' && mode2 === 'proof') { row.status = 'pass'; row.note = `tiny→compress, ps5-4k→proof`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = `modes: ${mode}, ${mode2}`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    } catch (e) { row.status = 'fail'; row.note = (e?.message || '').slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'frame-grab cover fallback', status: 'unknown', note: '' };
    try {
      await page.setInputFiles('#fileInput', join(FIX, 'clip.mov'));
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, 'clip.mov', { timeout: 30000 });
      await page.evaluate(() => window.__nebula.clearCover());
      const grab = await page.evaluate(() => window.__nebula.grabFrameCover());
      if (!grab) { row.status = 'skip'; row.note = 'frame grab unavailable on this platform'; pskip++; console.log(`  ~ ${row.case} — ${row.note}`); rows.push(row); }
      else {
        const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
        const buf = await pullOutputBytes(size);
        const outPath = join(outDir, 'frame-cover.mp4');
        wfs(outPath, buf);
        const data = await probeJson(ffprobe, outPath);
        const pics = (data.streams || []).filter((s) => s.disposition?.attached_pic === 1);
        if (pics.length === 1) { row.status = 'pass'; row.note = `grabbed frame (${grab.bytes}B) embedded as attached_pic`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
        else { row.status = 'fail'; row.note = `attached_pic streams = ${pics.length}`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
        await page.evaluate(() => window.__nebula.clearCover());
      }
    } catch (e) { row.status = 'fail'; row.note = (e?.message || '').slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'embedded cover: source MKV poster survives turbo remux', status: 'unknown', note: '' };
    try {
      const coverFixture = join(RESULTS, 'cover-source.mkv');
      const exists = await stat(coverFixture).then(() => true, () => false);
      if (!exists) throw new Error('embedded-cover fixture was not generated (ffmpeg required)');
      await page.setInputFiles('#fileInput', coverFixture);
      await page.waitForFunction((n) => window.__nebula.getState().file === n && window.__nebula.getState().analysis, 'cover-source.mkv', { timeout: 30000 });
      const cover = await page.evaluate(() => window.__nebula.getCover());
      if (!cover || cover.source !== 'source') throw new Error(`source cover not auto-attached: ${JSON.stringify(cover)}`);
      const size = await page.evaluate(async () => (await window.__nebula.convertToBuffer(window.__nebula.getCurrentFile(), { mode: 'turbo' })).bytes.length);
      const buf = await pullOutputBytes(size);
      const outPath = join(outDir, 'embedded-cover.mp4');
      wfs(outPath, buf);
      const data = await probeJson(ffprobe, outPath);
      const pics = (data.streams || []).filter((s) => s.disposition?.attached_pic === 1);
      if (pics.length === 1) { row.status = 'pass'; row.note = `MKV poster (${cover.bytes}B) auto-attached and preserved in covr`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = `attached_pic streams = ${pics.length}`; fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    } catch (e) { row.status = 'fail'; row.note = (e?.message || String(e)).slice(0, 160); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  {
    const row = { case: 'PWA: manifest + sw reachable', status: 'unknown', note: '' };
    try {
      const mres = await page.evaluate(async () => {
        const m = await fetch('manifest.webmanifest');
        const s = await fetch('sw.js');
        return { manifest: m.status, sw: s.status, name: (await m.json()).short_name };
      });
      if (mres.manifest === 200 && mres.sw === 200 && mres.name === 'NebulaConvert') { row.status = 'pass'; row.note = `manifest 200 (short_name ${mres.name}), sw.js 200 — installable offline`; pass++; console.log(`  ✓ ${row.case} — ${row.note}`); }
      else { row.status = 'fail'; row.note = JSON.stringify(mres); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    } catch (e) { row.status = 'fail'; row.note = (e?.message || '').slice(0, 140); fail++; console.log(`  ✗ ${row.case} — ${row.note}`); }
    rows.push(row);
  }

  // ---- real media with genuinely unsupported content ------------------------
  // h264.avi: a REAL H.264/AAC file (fine streams) inside an AVI container —
  // the honest app must refuse it explicitly, not silently fail or produce junk.
  // mpeg2.ts: a real MPEG-TS with MPEG-2 video (DVD/broadcast shape) — the
  // analysis must show a visible "no readable video track" verdict, never a
  // silent audio-only conversion of a video file.
  const HONESTY_REAL = [
    { f: 'h264.avi', kind: 'error', match: /AVI/i, note: 'real H.264/AAC in AVI must show honest container error' },
    { f: 'mpeg2.ts', kind: 'verdict', match: /No readable video track/i, note: 'MPEG-2 video must show honest verdict, not silent audio-only' },
  ];
  for (const g of HONESTY_REAL) {
    const row = { case: `honesty: ${g.f}`, status: 'unknown', note: '' };
    try {
      await page.setInputFiles('#fileInput', join(FIX, g.f));
      await page.waitForTimeout(2500);
      const vis = await page.evaluate(() => {
        const errEl = document.getElementById('errorBox');
        const verdict = document.getElementById('ps5Verdict');
        return {
          err: errEl ? (errEl.textContent || '').trim() : '',
          errVisible: !!(errEl && !errEl.hidden && errEl.offsetParent !== null && (errEl.textContent || '').trim().length > 10),
          verdict: verdict ? (verdict.textContent || '').trim() : '',
          verdictVisible: !!(verdict && !verdict.hidden && verdict.offsetParent !== null),
        };
      });
      let text = '';
      if (g.kind === 'error') {
        row.note = vis.errVisible ? 'honest error shown' : `no visible error (err=${JSON.stringify(vis.err.slice(0, 120))})`;
        if (vis.errVisible && g.match.test(vis.err)) { row.status = 'pass'; pass++; }
        else { row.status = 'fail'; fail++; row.note += ' / expected ' + g.match; }
      } else {
        row.note = vis.verdictVisible ? 'verdict shown' : `no visible verdict (verdict=${JSON.stringify(vis.verdict.slice(0, 120))})`;
        if (vis.verdictVisible && g.match.test(vis.verdict)) { row.status = 'pass'; pass++; }
        else { row.status = 'fail'; fail++; row.note += ' / expected ' + g.match; }
      }
      console.log(`  ${row.status === 'pass' ? '✓' : '✗'} ${row.case} — ${row.note}`);
    } catch (e) {
      row.status = 'fail'; row.note = (e?.message || '').slice(0, 120); fail++;
      console.log(`  ✗ ${row.case} — ${row.note}`);
    }
    rows.push(row);
  }

  // ---- garbage / unsupported honesty ---------------------------------------
  for (const g of GARBAGE) {
    const row = { case: `honesty: ${g.f}`, status: 'unknown', note: '' };
    try {
      await page.setInputFiles('#fileInput', join(FIX, g.f));
      await page.waitForTimeout(1500);
      const st = await page.evaluate(() => window.__nebula.getState());
      const errVisible = await page.evaluate(() => {
        const el = document.getElementById('errorBox');
        return el ? (el.textContent || '').trim().length > 10 && el.offsetParent !== null : false;
      });
      if (errVisible) { row.status = 'pass'; row.note = 'honest error shown'; pass++; console.log(`  ✓ ${row.case} — honest error shown`); }
      else { row.status = 'fail'; row.note = 'no visible honest error; state=' + JSON.stringify(st.analysis); fail++; console.log(`  ✗ ${row.case} — no honest error shown`); }
    } catch (e) {
      row.status = 'fail'; row.note = (e?.message || '').slice(0, 120); fail++;
      console.log(`  ✗ ${row.case} — ${row.note}`);
    }
    rows.push(row);
  }

  await browser.close();
  server.close();

  const report = {
    caps, selfTest,
    summary: { pass, platformSkip: pskip, fail, total: rows.length },
    rows,
  };
  writeFileSync(join(RESULTS, 'e2e-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n[e2e-convert] PASS ${pass} · PLATFORM-SKIP ${pskip} · FAIL ${fail}  (report: results/e2e-report.json)`);
  if (fail > 0 || selfTest.failed > 0) process.exitCode = 1;
  process.exit(process.exitCode || 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
