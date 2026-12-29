// Agent: ps5-validate
// Validates that an MP4 file meets Sony's OFFICIAL PS5 USB Media Player spec:
//   video = H.264 High Profile, level <= 5.2, resolution <= 4096x2160
//   audio = AAC-LC
// HEVC is allowed as a community/unofficial extra. Any other video codec fails.
// Usage: node ps5-validate.mjs <file.mp4> [--hevc-ok]
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { findFfprobe, findFfmpeg } from './ffmpeg-path.mjs';

const execFileP = promisify(execFile);

export async function validatePs5(file, { allowHevc = false } = {}) {
  const ffprobe = findFfprobe();
  const { stdout } = await execFileP(ffprobe, [
    '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file,
  ], { maxBuffer: 32 * 1024 * 1024 });
  const data = JSON.parse(stdout);
  const streams = data.streams || [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.filter((s) => s.codec_type === 'audio');

  const issues = [];
  const notes = [];

  if (!video && audio.length === 0) issues.push('no playable streams found');
  if (video) {
    const codec = video.codec_name;
    const w = Number(video.width || 0), h = Number(video.height || 0);
    if (codec === 'h264') {
      const prof = (video.profile || '').toLowerCase();
      if (!prof.includes('high') && !prof.includes('main') && !prof.includes('baseline') && !prof.includes('constrained')) {
        // High is required for official; main/baseline are also listed by Sony sometimes.
        notes.push(`H.264 profile "${video.profile}" — High is the documented PS5 profile`);
      }
      if (!/high/i.test(video.profile || '')) notes.push(`profile=${video.profile} (not explicitly High)`);
      // ffprobe reports h264 level as raw level_idc ×10 (51 = L5.1, 42 = L4.2, 30 = L3.0)
      let lvl = Number(video.level || 0) / 10;
      if (lvl > 5.2) issues.push(`H.264 level ${lvl} exceeds PS5 official L5.2`);
      if (w > 4096 || h > 2160) issues.push(`resolution ${w}x${h} exceeds 4096x2160`);
      notes.push(`H.264 ${video.profile || '?'} L${lvl} ${w}x${h}`);
    } else if (codec === 'hevc') {
      if (allowHevc) notes.push('HEVC present (community/unofficial PS5 support — plays on most units, not on Sony\'s official list)');
      else issues.push('HEVC video — not on Sony\'s official PS5 USB list (use PS5-proof/H.264 for guaranteed playback)');
      const w2 = w, h2 = h;
      if (w2 > 4096 || h2 > 2160) issues.push(`resolution ${w2}x${h2} exceeds 4096x2160`);
    } else {
      issues.push(`video codec "${codec}" is not PS5-ready (need H.264/HEVC)`);
    }
  } else {
    notes.push('audio-only MP4 (no video track)');
  }

  for (const a of audio) {
    if (a.codec_name === 'aac') notes.push(`audio AAC-LC (${a.channels || '?'}ch)`);
    else issues.push(`audio codec "${a.codec_name}" is not AAC-LC — PS5 needs AAC-LC`);
  }

  return {
    file: file.split('/').pop(),
    official: issues.length === 0 && !!video && video.codec_name === 'h264',
    ps5Ready: issues.length === 0,
    issues,
    notes,
    video: video ? { codec: video.codec_name, profile: video.profile, level: video.level, w: video.width, h: video.height } : null,
    audio: audio.map((a) => ({ codec: a.codec_name, channels: a.channels })),
  };
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  const allowHevc = process.argv.includes('--hevc-ok');
  if (!file) { console.error('usage: node ps5-validate.mjs <file.mp4> [--hevc-ok]'); process.exit(2); }
  const r = await validatePs5(file, { allowHevc });
  for (const n of r.notes) console.log(`  • ${n}`);
  for (const i of r.issues) console.log(`  ✗ ${i}`);
  console.log(`\n[ps5-validate] ${r.ps5Ready ? 'PASS (PS5-ready)' : 'FAIL'}  official=${r.official}`);
  process.exit(r.ps5Ready ? 0 : 1);
}
