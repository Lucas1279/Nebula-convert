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
  // scene-style "All-Hyphen-Name-2019-1080p-x264" (hyphens are the ONLY separators) → hyphens are spaces.
  // (Names that already use dots/underscores/spaces keep intra-token hyphens: "Spider-Man", "web-dl".)
  if (!/[\s._。！？：；、]/.test(name) && (name.match(/-/g) || []).length >= 2) name = name.replace(/-/g, ' ');
  // separators → spaces (scene-style dashes split; human-style " - " survives)
  name = name.replace(/[._。！？：；、]+/g, ' ')
    .replace(/(\S)[-–—](?=\s|$)/g, '$1 ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // cut at the first release tag
  const m = RELEASE_TAG_RE.exec(name);
  let working = m && m.index > 0 ? name.slice(0, m.index) : name;

  // year extraction: use the LAST year found before any junk tail
  const yearMatches = [...working.matchAll(/(?:^|[ ._([\-。：、])((?:19\d{2}|20[0-2]\d))(?=$|[ ._)\/\]-。）」])/g)];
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

/* ================================================================
   v2.2 feature helpers: cover-art preservation
   ================================================================ */

/**
 * Rank Wikipedia search hits for poster relevance.
 * Exact title matches (punctuation-insensitive, e.g. "Avengers: Endgame" ≡
 * "Avengers Endgame") rank first; "List of…", filmography and disambiguation
 * pages are pushed down; shorter, closer matches win ties.
 * @param {string[]} titles
 * @param {string}   rawQuery - the parsed title (not with the year)
 * @param {number|string|null} [year] - parsed year; articles that carry it
 *   (e.g. "Her (2013 film)") get a disambiguation bonus
 * @returns {string[]} reranked titles
 */
export function rankWikiTitles(titles, rawQuery, year = null) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const q = norm(rawQuery);
  const tokens = String(rawQuery || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const yearStr = year ? String(year) : null;
  if (!q || !Array.isArray(titles)) return Array.isArray(titles) ? [...titles] : [];
  const score = (t) => {
    const nt = norm(t);
    if (!nt) return -Infinity;
    let s = 0;
    if (nt === q) s += 100;
    else if (nt.startsWith(q) || nt.includes(q)) s += 60;
    else if (q.startsWith(nt) && nt.length >= 4) s += 35;
    const hits = tokens.filter((tok) => nt.includes(tok)).length;
    s += (hits / Math.max(1, tokens.length)) * 30;
    if (yearStr && nt.includes(yearStr)) s += 45; // film-year disambiguation ("Her (2013 film)") should beat a same-word non-year match ("H.E.R.")
    if (/^list of/i.test(t)) s -= 80;
    if (/filmography|songs featured/i.test(t)) s -= 60;
    if (/\((?:disambiguation|franchise)\)/i.test(t)) s -= 15;
    if (/:\s/.test(t) && !/:/.test(String(rawQuery || ''))) s -= 10; // "X: Encore" vs "X"
    s -= Math.max(0, nt.length - q.length) * 0.3;
    return s;
  };
  return [...titles].sort((a, b) => score(b) - score(a));
}

/**
 * Merge the source file's embedded images with an explicitly chosen cover
 * for the output MP4's 'covr' atom.
 *
 * Rules:
 *   - chosen cover                    → [chosen]     (wins; no duplicates)
 *   - skip (user removed the cover)   → []           (no covr written)
 *   - otherwise                       → carried, with kind coerced to
 *                                       'coverFront' (mediabunny only
 *                                       writes covr for coverFront)
 *   - nothing                         → []
 *
 * @param {{ carried?: {data: Uint8Array, mimeType?: string, kind?: string, name?: string}[],
 *           chosen?: { data: Uint8Array, mimeType?: string, source?: string, label?: string } | null,
 *           skip?: boolean }} arg
 * @returns {{ data: Uint8Array, mimeType: string, kind: 'coverFront', name: string, description?: string }[]}
 */
export function mergeCoverImages({ carried, chosen, skip } = {}) {
  const chosenImg = chosen?.data?.length ? chosen : null;
  if (chosenImg) {
    return [{
      data: chosenImg.data,
      mimeType: chosenImg.mimeType || 'image/jpeg',
      kind: 'coverFront',
      name: chosenImg.label || 'cover',
      description: `Cover art via ${chosenImg.source || 'manual'} — added by NebulaConvert`,
    }];
  }
  if (skip) return [];
  const list = Array.isArray(carried) ? carried : [];
  return list
    .filter((img) => img?.data?.length)
    .map((img) => ({
      data: img.data,
      mimeType: img.mimeType || 'image/jpeg',
      kind: 'coverFront',
      name: img.name || 'Embedded cover',
      description: 'Embedded cover from the source file — preserved by NebulaConvert',
    }));
}

/* ================================================================
   v2.1 feature helpers: trim, stutter guard, presets, batch naming
   ================================================================ */

/** Rough video bitrate estimate in bits/s (total minus audio tracks). */
export function estimateVideoBitrate(fileSize, duration, ainfos = []) {
  if (!fileSize || !duration || duration <= 0) return null;
  const totalBps = (fileSize * 8) / duration;
  const audioBps = ainfos.reduce((sum, a) => sum + (estimateAudioBitrate(a) || 0), 0);
  return Math.max(0, totalBps - audioBps);
}

function estimateAudioBitrate(a) {
  const ch = a?.channels || 2;
  const per = { aac: 64_000, ac3: 96_000, eac3: 96_000, dts: 128_000, truehd: 128_000, opus: 48_000, flac: 120_000, pcm_s16le: 768_000 };
  return (per[a?.codec] ?? 96_000) * Math.max(1, ch / 2);
}

/**
 * PS5 Media Gallery can stutter on very-high-bitrate files.
 * Returns 'ok' | 'high' (suggest Compress) given an estimated video bitrate.
 */
export function stutterRisk(videoBps, displayHeight, fps = 30) {
  if (!videoBps) return 'ok';
  const caps = displayHeight > 1440 ? 110e6 : displayHeight > 720 ? 40e6 : 25e6;
  const fpsFactor = fps > 45 ? 1.4 : 1;
  return videoBps > caps * fpsFactor ? 'high' : 'ok';
}

/** Normalizes trim inputs to a valid {start,end} or null (whole file). */
export function clampTrim(startS, endS, duration) {
  let s = Number.parseFloat(startS), e = Number.parseFloat(endS);
  const hasS = Number.isFinite(s) && s > 0, hasE = Number.isFinite(e) && e > 0;
  if (!hasS && !hasE) return null;
  const dur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  if (hasS && s >= dur) return null; // start beyond the end of the file
  if (hasS && !hasE) return { start: Math.max(0, Math.min(s, dur - 0.1)), end: undefined };
  if (!hasS && hasE) return { start: undefined, end: Math.min(e, dur) };
  if (s >= e) return null;
  return { start: Math.max(0, s), end: Math.min(e, dur) };
}

/** One-tap presets shown as chips above the mode row. */
export const PRESETS = [
  { id: 'ps5-1080', label: '🎯 PS5 1080p', settings: { mode: 'proof', res: 1080, quality: 'high', codec: 'avc', fps: 0 } },
  { id: 'ps5-4k', label: '📺 PS5 4K', settings: { mode: 'proof', res: 0, quality: 'very-high', codec: 'avc', fps: 0 } },
  { id: 'turbo', label: '⚡ Turbo lossless', settings: { mode: 'turbo', res: 0, quality: 'high', codec: 'avc', fps: 0 } },
  { id: 'tiny', label: '🪶 Smallest file', settings: { mode: 'compress', res: 720, quality: 'tiny', codec: 'avc', fps: 0 } },
];

/** Output filename for a converted source (respects audio-only outputs).
    Strips exactly ONE extension so "Movie.2020.mkv" keeps its year. */
export function batchOutputName(sourceName, mode) {
  const base = (sourceName || 'output').replace(/\.[a-z0-9]{1,5}$/i, '');
  const ext = mode === 'audio' ? '.m4a' : '.mp4';
  return base + ext;
}

/**
 * Simplify a scene-style filename to just the movie title (and year) for the
 * output file: "Avengers.Endgame.2019.2160p.4K.BluRay.x265.AAC5.1-[YTS.MX].mkv"
 *   → "Avengers Endgame (2019).mp4".
 * Keeps already-tidy names untouched, keeps audio names untouched, and falls
 * back to the original stem when no movie title can be parsed. The result is
 * safe for macOS, Windows and PS5 USB sticks (path-illegal chars removed).
 */
export function cleanOutputName(sourceName, mode) {
  const fallbackBase = (sourceName || 'output').replace(/\.[a-z0-9]{1,5}$/i, '');
  const isAudio = mode === 'audio';
  const ext = isAudio ? '.m4a' : '.mp4';
  try {
    const p = parseMovieTitle(sourceName);
    const tidy = (s) => String(s || '')
      .replace(/[\\/:*?"<>|]+/g, '')   // illegal on macOS / Windows
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s.\-]+|[\s.\-]+$/g, '')
      .trim();
    const title = tidy(p.title).slice(0, 90).replace(/[\s.\-]+$/g, '').trim();
    if (!title || title.length < 2) return `${fallbackBase}${ext}`;
    const hasJunk = /(19\d{2}|20[0-2]\d|2160|1080|720|480|uhd|hdr|web[- ]?dl|bluray|brrip|dvdrip|x264|x265|h\.?264|h\.?265|hevc|aac|dts|flac|opus|remastered|extended|director|proper|yts|rargb|galaxyrg)/i.test(fallbackBase);
    if (!hasJunk && !p.year) return `${fallbackBase}${ext}`; // don't touch already-tidy names
    return p.year ? `${title} (${p.year})${ext}` : `${title}${ext}`;
  } catch { return `${fallbackBase}${ext}`; }
}
