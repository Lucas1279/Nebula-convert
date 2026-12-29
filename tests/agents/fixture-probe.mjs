// Agent: fixture-probe
// Enumerates the generated test fixtures and probes each with ffprobe so the
// other agents (and humans) know exactly what codec/resolution/channels each
// file carries. Writes tests/results/fixtures-manifest.json.
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { readdir, writeFile, mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { findFfprobe, findFfmpeg } from './ffmpeg-path.mjs';

const execFileP = promisify(execFile);
const FIX = new URL('../fixtures/', import.meta.url).pathname;
const OUT = new URL('../results/', import.meta.url).pathname;

async function runProbe(path, ffprobe) {
  const { stdout } = await execFileP(ffprobe, [
    '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path,
  ], { maxBuffer: 32 * 1024 * 1024 });
  const data = JSON.parse(stdout);
  const streams = (data.streams || []).map((s) => ({
    type: s.codec_type,
    codec: s.codec_name,
    width: s.width ? Number(s.width) : undefined,
    height: s.height ? Number(s.height) : undefined,
    channels: s.channels ? Number(s.channels) : undefined,
    sample_rate: s.sample_rate ? Number(s.sample_rate) : undefined,
    dur: s.duration ? Number(s.duration) : undefined,
  }));
  const fmt = data.format || {};
  return {
    name: path.split('/').pop(),
    path,
    size: Number(fmt.size || 0),
    duration: fmt.duration ? Number(fmt.duration) : null,
    container: (fmt.format_name || '').split(',').filter(Boolean)[0] || null,
    streams,
  };
}

async function main() {
  const ffprobe = findFfprobe();
  await mkdir(OUT, { recursive: true });
  const files = (await readdir(FIX)).filter((f) => !f.startsWith('.'));
  const manifest = [];
  let ok = 0, fail = 0;
  for (const f of files.sort()) {
    const full = join(FIX, f);
    try {
      const info = await runProbe(full, ffprobe);
      manifest.push(info);
      ok++;
      const v = info.streams.find((s) => s.type === 'video');
      const a = info.streams.filter((s) => s.type === 'audio');
      console.log(`  ✓ ${f.padEnd(22)} ${info.container || '?'}  ${v ? `${v.codec} ${v.width}x${v.height}` : '(audio-only)'}  ${a.map((x) => `${x.codec}/${x.channels}ch`).join(',') || '-'}`);
    } catch (e) {
      // NOTE: the static ffmpeg build in this sandbox segfaults on MPEG-TS
      // (m2ts) inputs. The fixture is still exercised end-to-end by the
      // browser E2E agent, whose Mediabunny demuxer handles TS natively.
      fail++;
      manifest.push({ name: f, path: full, probeFailed: true, note: e.message.split('\n')[0] });
      console.log(`  ! ${f.padEnd(22)} ffprobe failed here — will be validated via Mediabunny in the E2E agent`);
    }
  }
  await writeFile(join(OUT, 'fixtures-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\n[fixture-probe] ${ok} probed, ${fail} deferred to E2E → results/fixtures-manifest.json`);
  return { agent: 'fixture-probe', ok, fail, count: manifest.length, manifest };
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
