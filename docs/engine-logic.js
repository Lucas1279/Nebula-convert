/* ================================================================
   engine-logic.js — NebulaConvert v2 pure helpers
   No DOM, no Mediabunny, no browser globals at module top level,
   so this file is importable by BOTH the browser app and Node test
   agents. Every function here is side-effect free and unit-testable.
   ================================================================ */

export const CODEC_LABEL = {
  avc: 'H.264/AVC', hevc: 'H.265/HEVC', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', prores: 'ProRes',
  mpeg2: 'MPEG-2', vc1: 'VC-1', mpeg4: 'MPEG-4 ASP',
  aac: 'AAC-LC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC',
  ac3: 'AC-3 (Dolby Digital)', eac3: 'E-AC-3 (Dolby Digital Plus)', dts: 'DTS', truehd: 'TrueHD',
  pcm: 'PCM', alac: 'ALAC', webvtt: 'WebVTT',
};
export const codecLabel = (c) => (c && CODEC_LABEL[c]) || (c ? String(c).toUpperCase() : 'unknown');

/* ---------------- PS5 compatibility math ---------------- */
// Sony's official PS5 USB list: MP4 = H.264 High Profile ≤ Level 5.2 + AAC-LC.
// Community-verified extra: HEVC Main/Main10 (incl. 4K HDR) also plays on PS5.
export function avcCompliance(paramStr, levelFallbackOk = true) {
  // e.g. 'avc1.64002A' → PP=0x64 (High), CC, LL=0x2A (4.2)
  const m = /^avc[13]\.([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec((paramStr || '').trim());
  if (!m) return { known: false, ok: levelFallbackOk };
  const profile = parseInt(m[1], 16), level = parseInt(m[3], 16);
  const goodProfiles = [66, 77, 88, 100]; // Baseline, Main, Extended, High (8-bit 4:2:0)
  return { known: true, ok: goodProfiles.includes(profile) && level <= 52, profile, level };
}
export function hevcLevel(paramStr) {
  // HEVC codec strings encode level_idc in decimal: L120 means 120/30 = level 4.0.
  // Example: 'hvc1.1.6.L153.B0' → 153/30 = level 5.1.
  const m = /\.L([0-9]{2,3})\./.exec(paramStr || '');
  if (!m) return null;
  return parseInt(m[1], 10) / 30;
}

export const PS5_MAX_WIDTH = 4096;
export const PS5_MAX_HEIGHT = 2160;

// Pure PS5 verdict from a vinfo object (no DOM, no IO).
export function inferPs5VideoStatus(vinfo) {
  if (!vinfo || !vinfo.codec) return 'none';
  if (vinfo.codec === 'avc' && vinfo.avc?.ok && vinfo.dw <= PS5_MAX_WIDTH && vinfo.dh <= PS5_MAX_HEIGHT) return 'official';
  if (vinfo.codec === 'hevc' && (!vinfo.hLevel || vinfo.hLevel <= 5.2)) return 'community';
  return 'incompatible';
}

/* ---------------- universal file-type classification ---------------- */
// Honest "can we do anything with this?" map. Keeps the UI from over-promising.
// category: 'video' | 'audio' | 'unknown'
// decode: 'engine' (Mediabunny + in-browser codecs) | 'audio-only' | 'unsupported'
const CONTAINER_HINTS = {
  '.mkv': { container: 'Matroska', kind: 'video' },
  '.webm': { container: 'WebM', kind: 'video' },
  '.mp4': { container: 'MP4', kind: 'video' },
  '.m4v': { container: 'MP4', kind: 'video' },
  '.mov': { container: 'QuickTime', kind: 'video' },
  '.m2ts': { container: 'MPEG-TS (AVCHD)', kind: 'video' },
  '.mts': { container: 'MPEG-TS (AVCHD)', kind: 'video' },
  '.ts': { container: 'MPEG-TS', kind: 'video' },
  '.ogv': { container: 'Ogg', kind: 'video' },
  '.ogg': { container: 'Ogg', kind: 'audio' },
  '.mp3': { container: 'MP3', kind: 'audio' },
  '.flac': { container: 'FLAC', kind: 'audio' },
  '.wav': { container: 'WAV', kind: 'audio' },
  '.aac': { container: 'ADTS/AAC', kind: 'audio' },
  '.m4a': { container: 'M4A/AAC', kind: 'audio' },
  '.aif': { container: 'AIFF', kind: 'audio' },
  '.aiff': { container: 'AIFF', kind: 'audio' },
  '.opus': { container: 'Opus', kind: 'audio' },
  '.wma': { container: 'WMA', kind: 'audio' },
  '.avi': { container: 'AVI', kind: 'video' },
  '.wmv': { container: 'WMV', kind: 'video' },
  '.flv': { container: 'Flash Video', kind: 'video' },
  '.vob': { container: 'DVD VOB', kind: 'video' },
  '.m4b': { container: 'M4B/AAC', kind: 'audio' },
  '.ac3': { container: 'AC-3', kind: 'audio' },
  '.eac3': { container: 'E-AC-3', kind: 'audio' },
  '.dts': { container: 'DTS', kind: 'audio' },
  '.mp2': { container: 'MPEG Audio', kind: 'audio' },
  '.3gp': { container: '3GPP', kind: 'video' },
};

// Codecs the in-browser engine cannot decode at all (no WASM fallback exists).
const UNDECODABLE_VIDEO = new Set(['mpeg2', 'vc1', 'mpeg4']); // MPEG-2, VC-1, MPEG-4 ASP/Xvid
const UNSUPPORTED_CONTAINERS = new Set(['.avi', '.wmv', '.flv', '.vob']);

export function classifyFile(name = '', type = '') {
  const lower = String(name).toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const hint = CONTAINER_HINTS[ext] || null;
  const kind = hint?.kind || (/^audio\//.test(type) ? 'audio' : /^video\//.test(type) ? 'video' : 'unknown');
  const container = hint?.container || (ext ? ext.slice(1).toUpperCase() : 'unknown');
  const unsupported = UNSUPPORTED_CONTAINERS.has(ext);
  return { ext, container, kind, unsupported, decodableInBrowser: !unsupported };
}

export function isAudioContainer(name = '') {
  return classifyFile(name).kind === 'audio';
}

/* ---------------- audio richness policy ---------------- */
// Given a source audio track, decide how to produce PS5-safe AAC-LC while
// keeping the audio AS RICH AS POSSIBLE (preserve 5.1 / 7.1 channel layouts).
// Returns { action:'copy' } for native AAC, or
// { action:'reencode', codec:'aac', channels, bitrate } for everything else.
export function audioPolicyFor({ codec, channels = 2 } = {}) {
  if (codec === 'aac') return { action: 'copy', codec: 'aac', channels, bitrate: 0 };
  const ch = channels > 0 ? channels : 2;
  // AAC-LC can carry 5.1 and 7.1 via standard extensions. Keep the layout when
  // present; only fall back to stereo when the source is genuinely 1–2 channels
  // or the channel count is beyond what AAC-LC cleanly maps.
  let outCh = ch;
  if (ch >= 8) outCh = 8;                     // preserve 7.1
  else if (ch >= 6) outCh = 6;               // preserve 5.1
  else if (ch >= 3) outCh = 6;               // odd 3–5ch layout → safe 5.1
  else if (ch === 2) outCh = 2;              // stereo
  else outCh = 1;                            // mono stays mono (AAC-LC supports it)
  const bitrate =
    outCh >= 8 ? 768_000 :
    outCh >= 6 ? 448_000 :
    outCh >= 3 ? 320_000 :
    192_000;
  return { action: 'reencode', codec: 'aac', channels: outCh, bitrate };
}

/* ---------------- 4K safety ---------------- */
// Returns the height cap to apply (0 = no cap) so output stays within PS5's
// 4096×2160 envelope. Used by PS5-proof and Compress modes.
export function cap4kHeight(vinfo) {
  if (!vinfo) return 0;
  return (vinfo.dh > PS5_MAX_HEIGHT || vinfo.dw > PS5_MAX_WIDTH) ? PS5_MAX_HEIGHT : 0;
}

/* ---------------- compress plan (pure) ---------------- */
// Refactored from the original app.js so it can be unit-tested in Node.
export function compressPlan(opts = {}, analysis = {}) {
  const { resCap = 0, quality = 'medium', codecPref = 'avc', fpsCap = 0, canHevc = false } = opts;
  const srcH = analysis?.vinfo?.dh || 1080;
  const srcW = analysis?.vinfo?.dw || 1920;
  let h = srcH, w = srcW;
  if (resCap && srcH > resCap) { h = resCap; w = Math.round(srcW * (resCap / srcH)); }
  const srcFps = analysis?.vinfo?.fps || 30;
  const fps = fpsCap && srcFps > fpsCap ? fpsCap : 0;
  const codec = codecPref === 'hevc' && canHevc ? 'hevc' : 'avc';
  const presets = { 'very-high': 12e6, high: 8e6, medium: 5e6, small: 2.5e6, tiny: 1.1e6 };
  const base = presets[quality] ?? 5e6;
  const effectiveFps = fps || srcFps;
  const scale = Math.min(4.2, Math.max(0.2, (w * h * Math.min(60, Math.max(10, effectiveFps))) / (1920 * 1080 * 30)));
  let vbr = Math.min(45e6, Math.max(400e3, base * scale));
  if (codec === 'hevc') vbr *= 0.65;
  const ch = analysis?.ainfos?.[0]?.channels || 2;
  const abr = ch > 2 ? 320e3 : 160e3;
  return { codec, h: resCap && srcH > resCap ? resCap : 0, w, fps, vbr, abr, ch };
}

/* ---------------- conversion plan (pure) ---------------- */
// Builds a human/agent-readable plan describing copy vs re-encode per track.
export function planFor(mode, analysis = {}, compressOpts = {}) {
  if (!analysis) return null;
  const plan = { video: null, audio: [], subs: analysis.subCount ? 'drop' : null };
  const ainfos = analysis.ainfos || [];
  const needAudioRe = ainfos.some((x) => x.codec !== 'aac');
  const vinfo = analysis.vinfo;
  if (mode === 'turbo') {
    plan.video = vinfo ? { action: 'copy', label: analysis.videoStatus === 'incompatible' ? 'copy (⚠ won’t play on PS5!)' : 'copy — lossless' } : null;
    for (const au of ainfos) plan.audio.push(audioPolicyFor(au).action === 'copy' ? { action: 'copy', label: 'copy — lossless' } : { action: 'reencode', label: 're-encode → AAC-LC' });
  } else if (mode === 'proof') {
    if (vinfo) {
      const copyable = analysis.videoStatus === 'official';
      plan.video = copyable ? { action: 'copy', label: 'copy — lossless (already H.264 High)' } : { action: 'reencode', label: 're-encode → H.264 High + AAC (hardware)' };
    }
    for (const au of ainfos) plan.audio.push(audioPolicyFor(au).action === 'copy' ? { action: 'copy', label: 'copy — lossless' } : { action: 'reencode', label: 're-encode → AAC-LC' });
  } else {
    const c = compressPlan(compressOpts, analysis);
    if (vinfo) plan.video = { action: 'reencode', label: `re-encode → ${c.codec === 'hevc' ? 'HEVC' : 'H.264'} ${c.h ? `· ≤${c.h}p` : ''}` };
    for (const au of ainfos) plan.audio.push({ action: 'reencode', label: `re-encode → AAC ${Math.round(c.abr / 1000)}k` });
  }
  return plan;
}

/* ---------------- tiny summary helper for agents ---------------- */
export function summarizeAnalysis(analysis) {
  if (!analysis) return null;
  return {
    container: analysis.format?.name || null,
    duration: analysis.duration ?? null,
    video: analysis.vinfo ? {
      codec: analysis.vinfo.codec,
      width: analysis.vinfo.dw,
      height: analysis.vinfo.dh,
      fps: analysis.vinfo.fps,
      ps5: analysis.videoStatus,
    } : null,
    audio: (analysis.ainfos || []).map((a) => ({ codec: a.codec, channels: a.channels, sampleRate: a.sampleRate })),
    subCount: analysis.subCount || 0,
  };
}

/* ================================================================
   Cover-art title parsing
   ----------------------------------------------------------------
   Extracts a clean movie/song title (and year) from a filename so
   the app can look up cover art automatically. Pure & unit-tested.
   ================================================================ */

// Release-scene junk that terminates the title portion of a filename.
// Ordered loosely; matched case-insensitively at word boundaries.
const RELEASE_TAG_RE = new RegExp([
  '2160p|1080[pis]|720p|576p|480p|4k|uhd',
  'hdr10\\+?|dolby.?vision|dv\b|atmos',
  'blu.?ray|bdrip|bdremux|remux|brrip|dvdrip|dvdr|hdrip|web.?dl|webrip|web-?cap|hdtv|pdtv|cam(rip)?|telesync|screener|dvdscr',
  'x264|x265|h\\.?264|h\\.?265|hevc|avc|xvid|divx|av1|vp9|mpeg\\d|mpegts',
  'aac(?:2\\.0|5\\.1|7\\.1)?|ac3|e-?ac-?3|dts(?:-hd|hd)?|dts-?ma|truehd|ddp?(?:5\\.1|7\\.1)?|dd5\\.1|flac|opus(?:5\\.1|7\\.1)?|mp3|lpcm|pcm',
  '5\\.1|7\\.1|2\\.0|10bit|8bit|hi10p',
  'dual.?audio|dubbed|subbed|multi|proper|repack|extended|unrated|remastered|uncut|imax|hybrid',
  'yify|rarbg|etrg|fgt|galaxyrg|evo|psa|ntb|amzn|nf|netflix|hmax|dsnp|disney\\+|itvhdx|playhd|telly|tilt|internal|vhs|v2',
  'season[ ._-]?\\d+|s\\d{1,2}e\\d{1,3}|\\d{1,2}x\\d{2}|complete|episode',
].join('|'), 'i');

const YEAR_RE = /(?:^|[ ._(\[])((19\d{2}|20[0-2]\d))(?:$|[ ._)\/\]-])/;

/**
 * Parses a media filename into a clean search-ready title.
 * @param {string} filename  e.g. "The.Matrix.1999.1080p.BluRay.x264-GRP.mkv"
 * @returns {{ title: string, year: number|null, query: string, cleaned: string }}
 */
export function parseMovieTitle(filename) {
  if (!filename || typeof filename !== 'string') return { title: '', year: null, query: '', cleaned: '' };
  // strip the extension: "movie.final.cut.mkv" → "movie.final.cut"
  let name = filename.replace(/\.[a-z0-9]{1,5}$/i, '');
  // separators → spaces (scene-style dashes split; human-style " - " survives)
  name = name.replace(/[._]+/g, ' ')
    .replace(/(\S)[-–—](?=\s|$)/g, '$1 ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // cut at the first release tag
  const m = RELEASE_TAG_RE.exec(name);
  let working = m && m.index > 0 ? name.slice(0, m.index) : name;

  // year extraction: use the LAST year found before any junk tail
  const yearMatches = [...working.matchAll(/(?:^|[ ._(\[])((?:19\d{2}|20[0-2]\d))(?=$|[ ._)\/\]-])/g)];
  let year = null;
  if (yearMatches.length) {
    const last = yearMatches[yearMatches.length - 1];
    year = Number(last[1]);
    const before = working.slice(0, last.index).trim();
    const after = working.slice(last.index + last[0].length).replace(/^[\s_)\/\]-]+/, '').trim();
    working = before || after; // "2012 (2009)" → title "2012", year 2009
  }

  // strip leftover bracket groups, lone year groups, dangling separators
  let title = working
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20[0-2]\d)\s*\)/g, ' ')
    .replace(/[\s)\](\-_]+$/, '')
    .replace(/^[)\](\s]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!title) { title = name.replace(/\[[^\]]*\]/g, ' ').replace(/\s{2,}/g, ' ').trim(); year = null; }
  const query = year ? `${title} ${year}` : title;
  return { title, year, query, cleaned: name };
}
