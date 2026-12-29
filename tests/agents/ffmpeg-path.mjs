// Shared helpers: locate ffmpeg/ffprobe across environments.
// Priority: $FFMPEG_DIR → /home/user/tools (sandbox static build) → system PATH.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

function resolve(tool) {
  const envDir = process.env.FFMPEG_DIR;
  if (envDir) return join(envDir, tool);
  try {
    const dir = '/home/user/tools';
    const entry = readdirSync(dir).find((n) => /^ffmpeg-.*-amd64-static$/.test(n));
    if (entry) return join(dir, entry, tool);
  } catch { /* not in sandbox */ }
  return tool; // assume on PATH (e.g. CI runners with apt ffmpeg)
}

export const findFfprobe = () => resolve('ffprobe');
export const findFfmpeg = () => resolve('ffmpeg');
