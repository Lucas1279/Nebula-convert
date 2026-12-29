/* ================================================================
   cover-art.js — poster lookup for NebulaConvert
   ----------------------------------------------------------------
   Pure, Node-testable helpers for finding movie/album cover art
   from a parsed title. The browser calls `findCover()` which injects
   `fetch`; no DOM or browser globals are required for the logic.

   Sources (both CORS-enabled, no API key):
     1. iTunes Search API      — great quality, movies region-dependent
     2. Wikipedia REST + action API — film/album articles, works everywhere

   Privacy: only the parsed TITLE string is sent to these search
   endpoints. The media file itself never leaves the device.
   ================================================================ */

/** Upgrade an iTunes artwork URL from 100x100 to ~600x600 (still small). */
export function upgradeArtworkUrl(url) {
  if (!url || typeof url !== 'string') return url;
  return url.replace(/\/(\d+)x(\d+)bb\./, '/600x600bb.');
}

/** iTunes Search API (https://performance-partners.apple.com/search-api). */
export function itunesSearchUrl(query, entity = 'movie', limit = 6) {
  return `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=movie&entity=${entity}&limit=${limit}`;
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

/** Wikipedia action-API search (CORS via origin=*). */
export function wikiSearchUrl(query, limit = 5) {
  return `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`;
}

/** @returns {string[]} page titles */
export function parseWikiSearchResponse(json) {
  const hits = json?.query?.search || [];
  return hits.map((h) => h.title).filter(Boolean);
}

/** Wikipedia REST summary (title must be exact). */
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

const JSONish = async (res) => {
  const text = (await res.text()).trim();
  // iTunes sometimes wraps JSON in callback junk when misconfigured — be forgiving.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return JSON.parse(start >= 0 ? text.slice(start, end + 1) : text);
};

/**
 * Full lookup pipeline. Never throws — returns { cover: null, error } on any
 * failure so the UI can degrade gracefully (offline, region, etc.).
 *
 * @param {{ title: string, year: number|null, query: string }} parsed
 * @param {object} opts { fetchImpl, isAudio, verbose }
 * @returns {Promise<{ cover: { data: Uint8Array, mimeType: string, source: string, label: string } | null, candidates: any[], error: string|null }>}
 */
export async function findCover(parsed, { fetchImpl = globalThis.fetch, isAudio = false } = {}) {
  const candidates = [];
  if (!parsed?.query && !parsed?.title) return { cover: null, candidates, error: 'no title parsed from filename' };
  const query = parsed.query || parsed.title;

  // --- 1) iTunes (movie posters / album artwork) ---
  try {
    const entity = isAudio ? 'album' : 'movie';
    const res = await timeoutFetch(itunesSearchUrl(query, entity), fetchImpl);
    const json = await JSONish(res);
    const found = parseItunesResponse(json);
    candidates.push(...found.map((c) => ({ ...c, via: 'itunes' })));
    // prefer a candidate whose year matches the parsed year
    const best = (parsed.year && found.find((c) => c.year === parsed.year)) || found[0];
    if (best) {
      const imgRes = await timeoutFetch(best.url, fetchImpl);
      const buf = new Uint8Array(await imgRes.arrayBuffer());
      const mime = detectImageMime(buf);
      if (mime) {
        return { cover: { data: buf, mimeType: mime, source: 'itunes', label: best.name || query }, candidates, error: null };
      }
    }
  } catch { /* fall through to Wikipedia */ }

  // --- 2) Wikipedia article image (film/album articles carry the poster) ---
  try {
    const res = await timeoutFetch(wikiSearchUrl(query), fetchImpl);
    const titles = parseWikiSearchResponse(await JSONish(res));
    for (const title of titles.slice(0, 3)) {
      candidates.push({ url: wikiSummaryUrl(title), name: title, kind: 'wiki', via: 'wikipedia' });
      try {
        const sumRes = await timeoutFetch(wikiSummaryUrl(title), fetchImpl);
        const img = parseWikiSummary(await JSONish(sumRes));
        if (!img) continue;
        const imgRes = await timeoutFetch(img.url, fetchImpl);
        const buf = new Uint8Array(await imgRes.arrayBuffer());
        const mime = detectImageMime(buf);
        if (!mime) continue; // e.g. SVG logo — skip
        return { cover: { data: buf, mimeType: mime, source: 'wikipedia', label: title }, candidates, error: null };
      } catch { /* try next title */ }
    }
  } catch { /* both sources failed */ }

  return { cover: null, candidates, error: 'no cover found (offline or no match) — you can attach one manually' };
}

/* ================================================================
   Candidate poster API — powers the poster-picker grid.
   ================================================================ */

/**
 * Lists candidate poster URLs (no image download) from iTunes + Wikipedia.
 * Never throws; returns [] when both sources fail.
 * @returns {Promise<{url: string, label: string, source: string, year: number|null}[]>}
 */
export async function listCoverCandidates(parsed, { fetchImpl = globalThis.fetch, max = 6, isAudio = false } = {}) {
  const out = [];
  if (!parsed?.query && !parsed?.title) return out;
  const query = parsed.query || parsed.title;
  try {
    const entity = isAudio ? 'album' : 'movie';
    const res = await timeoutFetch(itunesSearchUrl(query, entity), fetchImpl);
    for (const c of parseItunesResponse(await JSONish(res))) {
      out.push({ url: c.url, label: c.name || query, source: 'itunes', year: c.year });
      if (out.length >= max) return out;
    }
  } catch { /* wikipedia next */ }
  try {
    const res = await timeoutFetch(wikiSearchUrl(query), fetchImpl);
    for (const title of parseWikiSearchResponse(await JSONish(res)).slice(0, 3)) {
      out.push({ url: wikiSummaryUrl(title), label: title, source: 'wikipedia', year: null, indirect: true });
      if (out.length >= max) return out;
    }
  } catch { /* both failed */ }
  return out;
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
      const sum = parseWikiSummary(await JSONish(await timeoutFetch(url, fetchImpl)));
      if (!sum) return null;
      url = sum.url;
    }
    const imgRes = await timeoutFetch(url, fetchImpl);
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const mime = detectImageMime(buf);
    if (!mime) return null;
    return { data: buf, mimeType: mime, label, source: candidate.source || 'manual', url };
  } catch { return null; }
}
