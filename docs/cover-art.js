/* ================================================================
   cover-art.js — poster lookup for NebulaConvert
   ----------------------------------------------------------------
   Pure, Node-testable helpers for finding movie/album cover art
   from a parsed title. The browser calls `findCover()` which injects
   `fetch`; no DOM or browser globals are required for the logic.

   Sources (CORS-enabled, no API key):
     1. iTunes Search API      — great quality; movies are
                                 region/storefront dependent
     2. Wikipedia REST summary — the lead image of film/album articles
                                 is almost always the poster (works with
                                 fair-use posters)
     3. Wikipedia file lookup  — prop=images on the article, filtered to
                                 poster-named files, then imageinfo gives
                                 a direct thumb URL
     4. Wikipedia with query variants (title+year, title, "title film",
                                 title without the leading article) so
                                 misses get more than one shot

   Rate limits: Wikipedia 429s are common — every wiki call goes through
   a retry-with-backoff helper instead of failing straight away.

   Privacy: only the parsed TITLE string is sent to these search
   endpoints. The media file itself never leaves the device.
   ================================================================ */
import { rankWikiTitles } from './engine-logic.js';

/** Upgrade an iTunes artwork URL from 100x100 to ~600x600 (still small). */
export function upgradeArtworkUrl(url) {
  if (!url || typeof url !== 'string') return url;
  return url.replace(/\/(\d+)x(\d+)bb\./, '/600x600bb.');
}

/** iTunes Search API. Movies: media=movie/entity=movie. Albums: media=music/entity=album. */
export function itunesSearchUrl(query, entity = 'movie', limit = 6) {
  const isAudio = entity === 'album' || entity === 'song' || entity === 'music';
  const media = isAudio ? 'music' : 'movie';
  const ent = isAudio ? 'album' : 'movie';
  return `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=${media}&entity=${ent}&limit=${limit}`;
}

/**
 * Parses an iTunes search response into candidate posters.
 * @returns {{ url: string, name: string, kind: string, year: number|null }[]}
 */
export function parseItunesResponse(json) {
  const results = Array.isArray(json?.results) ? json.results : [];
  const out = [];
  for (const r of results) {
    const url = upgradeArtworkUrl(r.artworkUrl100 || r.artworkUrl60 || r.artworkUrl);
    if (!url) continue;
    const name = r.trackName || r.collectionName || r.longDescription?.split(' ').slice(0, 8).join(' ') || '';
    const yr = r.releaseDate ? Number(String(r.releaseDate).slice(0, 4)) : null;
    out.push({ url, name, kind: r.kind || r.wrapperType || '', year: yr && !Number.isNaN(yr) ? yr : null });
  }
  return out;
}

/** Search query variants — different spellings of the same film find different catalog entries. */
export function queryVariants(parsed) {
  const out = [];
  const add = (q) => { const s = String(q || '').trim(); if (s && !out.includes(s)) out.push(s); };
  add(parsed?.query);
  add(parsed?.title);
  const title = (parsed?.title || '').trim();
  if (title) {
    const noArticle = title.replace(/^(the|a|an)\s+/i, '').trim();
    if (noArticle !== title) {
      add(parsed?.year ? `${noArticle} ${parsed.year}` : noArticle);
      add(noArticle);
    }
    add(`${title} film`);
  }
  return out;
}

/** Wikipedia action-API search (CORS via origin=*). maxage/smaxage hit edge caches, easing 429s. */
export function wikiSearchUrl(query, limit = 5) {
  return `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&maxage=86400&smaxage=86400&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`;
}

/** @returns {string[]} page titles */
export function parseWikiSearchResponse(json) {
  const hits = json?.query?.search || [];
  return hits.map((h) => h.title).filter(Boolean);
}

/** Wikipedia REST summary (title must be exact; redirects are followed server-side). */
export function wikiSummaryUrl(title) {
  return `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

/**
 * Picks a usable poster image from a REST summary payload.
 * Prefers originalimage, falls back to thumbnail; rejects tiny icons.
 * @returns {{ url: string, width: number, height: number } | null}
 */
export function parseWikiSummary(json) {
  const cand = json?.originalimage || json?.thumbnail;
  if (!cand?.source) return null;
  const width = Number(cand.width || 0), height = Number(cand.height || 0);
  if (width < 200 || height < 200) return null; // icons/maps are not posters
  // strip tracking params; upload.wikimedia serves with CORS *
  const url = cand.source.replace(/\?.*$/, '');
  return { url, width, height };
}

/** action=query&prop=images — lists every file used on the article page. */
export function wikiImagesUrl(title, limit = 'max') {
  return `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=images&imlimit=${limit}&format=json&origin=*&maxage=86400&smaxage=86400`;
}

/** poster-ish filenames: theatrical/one-sheet/poster/cover. Other assets (SVGs, logos) rejected. */
const POSTER_FILE_RE = /poster|theatrical|one[\s-]?sheet|cover|key[\s-]?art/i;
const IMAGE_EXT_RE = /\.(jpe?g|png)$/i;
const SAFE_EXCLUDE_RE = /icon|logo|flag|symbol|class=|stub|edit|lock/i;

/** True when a File: title looks like a poster/cover rather than an article decoration. */
export function isPosterishFile(title) {
  return POSTER_FILE_RE.test(title || '');
}

/**
 * Extracts image files from a prop=images response, JPEG/PNG only.
 * Poster-named files first; remaining jpg/png files (production stills, etc.)
 * follow as lower-priority fallbacks.
 * @returns {string[]} File: titles.
 */
export function parseWikiImagesResponse(json) {
  const pages = json?.query?.pages || {};
  const all = [];
  for (const p of Object.values(pages)) {
    for (const img of Array.isArray(p?.images) ? p.images : []) {
      if (img?.title) all.push(img.title);
    }
  }
  const usable = all.filter((t) => IMAGE_EXT_RE.test(t) && !SAFE_EXCLUDE_RE.test(t));
  const posterish = usable.filter((t) => POSTER_FILE_RE.test(t));
  const rest = usable.filter((t) => !POSTER_FILE_RE.test(t));
  return [...posterish, ...rest];
}

/** action=query&prop=imageinfo — resolves a File: title to a 600px thumbnail URL. */
export function wikiImageInfoUrl(fileTitles, width = 600) {
  const list = Array.isArray(fileTitles) ? fileTitles : [fileTitles];
  // encode each title but keep the '|' separator literal
  const titles = list.map((t) => encodeURIComponent(`File:${String(t).replace(/^File:/i, '')}`)).join('|');
  return `https://en.wikipedia.org/w/api.php?action=query&titles=${titles}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=${width}&format=json&origin=*&maxage=86400&smaxage=86400`;
}

/**
 * Parses an imageinfo response into direct thumb URLs.
 * @returns {{ url: string, width: number, height: number }[]}
 */
export function parseWikiImageInfoResponse(json) {
  const pages = json?.query?.pages || {};
  const out = [];
  for (const p of Object.values(pages)) {
    const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
    const src = info?.thumburl || info?.url;
    if (!src) continue;
    const width = Number(info?.thumbwidth || info?.width || 0);
    const height = Number(info?.thumbheight || info?.height || 0);
    if (width && width < 200) continue; // icons are not posters
    out.push({ url: src, width, height });
  }
  return out;
}

/** Magic-byte sniffing for the mime types the MP4 'covr' atom likes. */
export function detectImageMime(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

const timeoutFetch = async (url, fetchImpl, ms = 8000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally { clearTimeout(t); }
};

/**
 * Retry wrapper for Wikipedia — it answers 429 aggressively.
 * Retries on 429/5xx/network errors with small backoffs.
 */
const backoffFetch = async (url, fetchImpl, { tries = 4, delays = [800, 2000, 4000] } = {}) => {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await timeoutFetch(url, fetchImpl, 9000);
    } catch (e) {
      lastErr = e;
      const retryable = /HTTP (429|5\d\d)/.test(String(e?.message || e)) || /abort|network|fetch/i.test(String(e?.message || e));
      if (!retryable || i === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, delays[Math.min(i, delays.length - 1)]));
    }
  }
  throw lastErr;
};

const JSONish = async (res) => {
  const text = (await res.text()).trim();
  // iTunes sometimes wraps JSON in callback junk when misconfigured — be forgiving.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return JSON.parse(start >= 0 ? text.slice(start, end + 1) : text);
};

const downloadPoster = async (url, fetchImpl) => {
  const imgRes = await timeoutFetch(url, fetchImpl, 15000);
  const buf = new Uint8Array(await imgRes.arrayBuffer());
  const mime = detectImageMime(buf);
  return mime ? { data: buf, mimeType: mime } : null;
};

/**
 * Fetch poster-named files for a Wikipedia article and resolve them to
 * direct thumb URLs. When `includeFallback` is set, non-poster jpg/png
 * article files are also returned (lower priority) — the auto-pick ladder
 * uses this as a last resort; the picker grid does not, to avoid junk.
 * Never throws.
 * @returns {Promise<{url: string, width: number, height: number, name: string}[]>}
 */
export async function wikiPosterCandidates(articleTitle, { fetchImpl = globalThis.fetch, includeFallback = false } = {}) {
  try {
    const res = await backoffFetch(wikiImagesUrl(articleTitle), fetchImpl);
    const all = parseWikiImagesResponse(await JSONish(res));
    const files = (includeFallback ? all : all.filter(isPosterishFile)).slice(0, 4);
    if (!files.length) return [];
    // one imageinfo call resolves all files at once
    const infoRes = await backoffFetch(wikiImageInfoUrl(files, 600), fetchImpl);
    return parseWikiImageInfoResponse(await JSONish(infoRes)).map((img) => ({ ...img, name: articleTitle }));
  } catch {
    return [];
  }
}

/**
 * Full lookup pipeline. Never throws — returns { cover: null, error } on any
 * failure so the UI can degrade gracefully (offline, region, etc.).
 *
 * Ladder: iTunes (variants) → Wikipedia REST summary per hit title
 *         → Wikipedia poster-named files per hit title.
 *
 * @param {{ title: string, year: number|null, query: string }} parsed
 * @param {object} opts { fetchImpl, isAudio }
 * @returns {Promise<{ cover: { data: Uint8Array, mimeType: string, source: string, label: string } | null, candidates: any[], error: string|null }>}
 */
export async function findCover(parsed, { fetchImpl = globalThis.fetch, isAudio = false } = {}) {
  const candidates = [];
  const variants = queryVariants(parsed);
  if (!variants.length) return { cover: null, candidates, error: 'no title parsed from filename' };
  const query = parsed.query || parsed.title;

  // --- 1) iTunes (movie posters / album artwork) ---
  try {
    const entity = isAudio ? 'album' : 'movie';
    let found = [];
    for (const v of variants.slice(0, 3)) {
      try {
        const res = await timeoutFetch(itunesSearchUrl(v, entity), fetchImpl);
        found = parseItunesResponse(await JSONish(res));
      } catch { /* try next variant */ }
      if (found.length) break;
    }
    candidates.push(...found.map((c) => ({ ...c, via: 'itunes' })));
    // prefer a candidate whose year matches the parsed year
    const best = (parsed.year && found.find((c) => c.year === parsed.year)) || found[0];
    if (best) {
      const img = await downloadPoster(best.url, fetchImpl);
      if (img) {
        return { cover: { ...img, source: 'itunes', label: best.name || query }, candidates, error: null };
      }
    }
  } catch { /* fall through to Wikipedia */ }

  // --- 2) Wikipedia: search → REST summary per hit title ---
  // Search both the full query and the bare title, then re-rank so the actual
  // film article outranks near-misses ("Avengers Endgame: Encore", "List of…").
  let titles = [];
  try {
    const res = await backoffFetch(wikiSearchUrl(query), fetchImpl);
    titles = parseWikiSearchResponse(await JSONish(res));
    if (parsed.title && parsed.title !== query) {
      try {
        const resBare = await backoffFetch(wikiSearchUrl(parsed.title), fetchImpl);
        titles = [...new Set([...titles, ...parseWikiSearchResponse(await JSONish(resBare))])];
      } catch { /* bare-title search is a bonus, not required */ }
    }
    titles = rankWikiTitles(titles, parsed.title || query, parsed.year || null);
  } catch { /* 3) below may still work on the bare title */
    titles = [query];
  }
  // Exact-article probes are the highest-probability shots: the page named
  // exactly like the parsed title (redirects followed) is almost always the
  // film — try it first, plus the "(YYYY film)" disambiguated form, which
  // resolves collisions like "Her" (musician) vs "Her (2013 film)".
  const probes = [];
  if (parsed.title) probes.push(parsed.title);
  if (parsed.title && parsed.year) probes.push(`${parsed.title} (${parsed.year} film)`);
  if (parsed.title && parsed.year && /^the\s/i.test(parsed.title)) probes.push(`${parsed.title.replace(/^the\s+/i, '')} (${parsed.year} film)`);
  titles = [...new Set([...probes, ...titles])];
  for (const title of titles.slice(0, 4)) {
    candidates.push({ url: wikiSummaryUrl(title), name: title, kind: 'wiki', via: 'wikipedia', indirect: true });
    try {
      const sumRes = await backoffFetch(wikiSummaryUrl(title), fetchImpl);
      const img = parseWikiSummary(await JSONish(sumRes));
      if (!img) continue;
      const poster = await downloadPoster(img.url, fetchImpl);
      if (poster) {
        return { cover: { ...poster, source: 'wikipedia', label: title }, candidates, error: null };
      }
    } catch { /* try next title */ }
  }

  // --- 3) Wikipedia: poster-named files used on the article (direct thumbs) ---
  // last-ditch rung of the ladder: non-poster article images allowed as fallback
  for (const title of titles.slice(0, 4)) {
    const posters = await wikiPosterCandidates(title, { fetchImpl, includeFallback: true });
    for (const p of posters) {
      candidates.push({ url: p.url, name: p.name, kind: 'wiki-poster', via: 'wikipedia' });
      const poster = await downloadPoster(p.url, fetchImpl);
      if (poster) {
        return { cover: { ...poster, source: 'wikipedia', label: `${p.name} (poster)` }, candidates, error: null };
      }
    }
  }

  return { cover: null, candidates, error: 'no cover found (offline, rate-limited or no match) — you can attach one manually' };
}

/* ================================================================
   Candidate poster API — powers the poster-picker grid.
   ================================================================ */

/**
 * Lists candidate poster URLs (no image download) from iTunes + Wikipedia
 * (REST-summary thumbs, plus direct poster-named file thumbs).
 * Never throws; returns [] when all sources fail.
 * @returns {Promise<{url: string, label: string, source: string, year: number|null}[]>}
 */
export async function listCoverCandidates(parsed, { fetchImpl = globalThis.fetch, max = 12, isAudio = false } = {}) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    if (!item?.url || seen.has(item.url)) return;
    seen.add(item.url);
    out.push(item);
  };
  const variants = queryVariants(parsed);
  if (!variants.length) return out;
  const query = parsed.query || parsed.title;

  // --- iTunes, best variant first ---
  try {
    const entity = isAudio ? 'album' : 'movie';
    for (const v of variants.slice(0, 3)) {
      try {
        const res = await timeoutFetch(itunesSearchUrl(v, entity), fetchImpl);
        for (const c of parseItunesResponse(await JSONish(res))) {
          push({ url: c.url, label: c.name || query, source: 'itunes', year: c.year });
        }
      } catch { /* next variant */ }
      if (out.filter((c) => c.source === 'itunes').length >= 6) break;
    }
  } catch { /* wikipedia next */ }

  // --- Wikipedia: search → lead image + poster-named file thumbs ---
  let titles = [];
  let searchOk = false;
  try {
    const res = await backoffFetch(wikiSearchUrl(query), fetchImpl);
    titles = parseWikiSearchResponse(await JSONish(res));
    if (parsed.title && parsed.title !== query) {
      try {
        const resBare = await backoffFetch(wikiSearchUrl(parsed.title), fetchImpl);
        titles = [...new Set([...titles, ...parseWikiSearchResponse(await JSONish(resBare))])];
      } catch { /* optional */ }
    }
    titles = rankWikiTitles(titles, parsed.title || query, parsed.year || null).slice(0, 4);
    const probes = [parsed.title];
    if (parsed.title && parsed.year) probes.push(`${parsed.title} (${parsed.year} film)`);
    titles = [...new Set([...probes.filter(Boolean), ...titles])].slice(0, 4);
    searchOk = true;
  } catch { titles = [query]; }
  for (const title of titles) {
    if (searchOk) push({ url: wikiSummaryUrl(title), label: title, source: 'wikipedia', year: null, indirect: true });
    const posters = await wikiPosterCandidates(title, { fetchImpl });
    for (const p of posters) {
      push({ url: p.url, label: `${title} — poster`, source: 'wikipedia', year: null });
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Resolves one candidate to actual image bytes. For `indirect` (Wikipedia
 * search-result) candidates it fetches the summary JSON first and uses its
 * poster image. Returns { data, mimeType, label, source } | null.
 */
export async function fetchCandidateImage(candidate, { fetchImpl = globalThis.fetch } = {}) {
  if (!candidate?.url) return null;
  try {
    let url = candidate.url, label = candidate.label;
    if (candidate.indirect) {
      const sum = parseWikiSummary(await JSONish(await backoffFetch(url, fetchImpl)));
      if (!sum) return null;
      url = sum.url;
    }
    const imgRes = await timeoutFetch(url, fetchImpl, 15000);
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const mime = detectImageMime(buf);
    if (!mime) return null;
    return { data: buf, mimeType: mime, label, source: candidate.source || 'manual', url };
  } catch { return null; }
}
