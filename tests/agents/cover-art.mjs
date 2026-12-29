// Agent: cover-art
// Validates the poster pipeline end-to-end in Node (no browser):
//   1. Pure parser tests: iTunes/Wikipedia URL builders + response parsing,
//      artwork URL upgrade, magic-byte mime sniffing.
//   2. REAL embed round-trip: mediabunny remuxes a fixture with a poster
//      attached via Conversion `tags`, then ffprobe must report an
//      attached_pic stream (mjpeg/png) and the round-trip re-read must
//      return the same image bytes.
//   3. Live network lookup (tolerated skip when offline/blocked):
//      parseMovieTitle → findCover → poster bytes.
import { Input, Output, Mp4OutputFormat, Conversion, BufferTarget, BlobSource, ALL_FORMATS } from 'mediabunny';
import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join } from 'node:path';
import {
  upgradeArtworkUrl, itunesSearchUrl, parseItunesResponse,
  wikiSearchUrl, parseWikiSearchResponse, wikiSummaryUrl, parseWikiSummary,
  wikiImagesUrl, parseWikiImagesResponse, wikiImageInfoUrl, parseWikiImageInfoResponse,
  isPosterishFile, queryVariants, detectImageMime, findCover,
} from '../../docs/cover-art.js';
import { parseMovieTitle } from '../../docs/engine-logic.js';
import { findFfprobe, findFfmpeg } from './ffmpeg-path.mjs';

const execFileP = promisify(execFile);

/** Generates (once) a 600x900 test poster JPEG and returns its bytes. */
async function ensurePoster() {
  const outPath = new URL('../results/poster.jpg', import.meta.url).pathname;
  try { const b = await readFile(outPath); if (b.length > 1000) return new Uint8Array(b); } catch { /* generate */ }
  await execFileP(findFfmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=600x900:duration=1', '-frames:v', '1', '-q:v', '3', outPath]);
  return new Uint8Array(await readFile(outPath));
}

let passed = 0, failed = 0, skipped = 0;
const results = [];
function check(name, cond, detail = '') {
  const ok = !!cond;
  if (ok) passed++; else failed++;
  results.push({ name, pass: ok, detail: ok ? '' : String(detail).slice(0, 200) });
}
function skip(name) { skipped++; results.push({ name, pass: true, skip: true }); }

// ---------- 1. pure parsers ----------
const itunesSample = {
  resultCount: 2,
  results: [
    { trackName: 'The Matrix', kind: 'feature-movie', releaseDate: '1999-03-31T07:00:00Z', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music/xx.jpg/100x100bb.jpg' },
    { collectionName: 'The Matrix OST', wrapperType: 'collection', artworkUrl60: 'https://is1-ssl.mzstatic.com/image/thumb/Music/yy.jpg/60x60bb.jpg' },
  ],
};
const it = parseItunesResponse(itunesSample);
check('itunes: parsed 2 candidates', it.length === 2, it.length);
check('itunes: artwork upgraded to 600', it[0].url.includes('/600x600bb.'), it[0].url);
check('itunes: name+year', it[0].name === 'The Matrix' && it[0].year === 1999);
check('itunes: 60x60 upgraded too', it[1].url.includes('/600x600bb.'), it[1].url);
check('itunes: empty safe', parseItunesResponse({ resultCount: 0 }).length === 0);
check('itunes url: encoded query', itunesSearchUrl('The Matrix 1999').includes('term=The%20Matrix%201999'));
check('itunes url: entity param', itunesSearchUrl('x', 'album').includes('entity=album'));
check('itunes url: album uses media=music', itunesSearchUrl('x', 'album').includes('media=music'));
check('itunes url: movie uses media=movie', itunesSearchUrl('x', 'movie').includes('media=movie'));

const variants = queryVariants({ title: 'The Matrix', year: 1999, query: 'The Matrix 1999' });
check('variants: query first', variants[0] === 'The Matrix 1999');
check('variants: title included', variants.includes('The Matrix'));
check('variants: leading article stripped', variants.includes('Matrix 1999') && variants.includes('Matrix'));
check('variants: "film" suffix offered', variants.includes('The Matrix film'));
check('variants: no duplicates', new Set(variants).size === variants.length);
check('variants: empty safe', JSON.stringify(queryVariants(null)) === '[]');

check('wiki images url: prop=images + cache', wikiImagesUrl('Shrek').includes('prop=images') && wikiImagesUrl('Shrek').includes('maxage=86400'));
const imagesResp = parseWikiImagesResponse({ query: { pages: { 5: { images: [
  { title: 'File:Spider-Man (2002 film) poster.jpg' },
  { title: 'File:Shrek (2001 animated feature film).jpg' },
  { title: 'File:Commons-logo.svg' },
  { title: 'File:Wikiquote-logo.svg' },
  { title: 'File:Flag of the United States.svg' },
] } } } });
check('wiki images: svgs/flags/icons rejected, jpegs kept', imagesResp.length === 2 && imagesResp.every((t) => /\.(jpe?g|png)$/i.test(t)), JSON.stringify(imagesResp));
check('wiki images: poster-named files rank first', /poster/i.test(imagesResp[0] || ''), JSON.stringify(imagesResp));
check('wiki images: empty safe', parseWikiImagesResponse(null).length === 0 && parseWikiImagesResponse({ }).length === 0);
check('posterish: poster/theatrical/cover match, stills do not', isPosterishFile('File:Spider-Man (2002 film) poster.jpg') && isPosterishFile('Inception (2010) theatrical poster.jpg') && isPosterishFile('File:Greatest Hits (cover art).png') && !isPosterishFile('File:Shrek (2001 animated feature film).jpg') && !isPosterishFile('File:Blue iPod Nano.jpg'));

const infoUrl = wikiImageInfoUrl(['Spider-Man (2002 film) poster.jpg', 'Shrek (2001 animated feature film).jpg'], 600);
check('wiki imageinfo url: width param', infoUrl.includes('iiurlwidth=600') && infoUrl.includes('prop=imageinfo'));
const titlesParam = new URL(infoUrl).searchParams.get('titles');
const titlesParts = titlesParam.split('|');
check('wiki imageinfo url: both files encoded behind one pipe', titlesParts.length === 2 && titlesParts.every((t) => t.startsWith('File:')), titlesParam);
const infoResp = parseWikiImageInfoResponse({ query: { pages: {
  10: { imageinfo: [{ url: 'https://upload.wikimedia.org/full.jpg', thumburl: 'https://upload.wikimedia.org/thumb.jpg', thumbwidth: 600, thumbheight: 900, mime: 'image/jpeg' }] },
  11: { imageinfo: [{ url: 'https://upload.wikimedia.org/tiny.png', width: 48, height: 48 }] },
  12: { },
} } });
check('wiki imageinfo: thumburl preferred', infoResp.length === 1 && infoResp[0].url === 'https://upload.wikimedia.org/thumb.jpg' && infoResp[0].width === 600, JSON.stringify(infoResp));
check('wiki imageinfo: tiny rejected, missing tolerated', infoResp.every((i) => !i.url.includes('tiny')));
check('wiki imageinfo: null safe', parseWikiImageInfoResponse(null).length === 0);

const wikiSearchSample = { query: { search: [{ title: 'The Matrix', pageid: 30007 }, { title: 'The Matrix Reloaded' }, {}] } };
const titles = parseWikiSearchResponse(wikiSearchSample);
check('wiki search: 2 titles (empty dropped)', titles.length === 2 && titles[0] === 'The Matrix', JSON.stringify(titles));
check('wiki summary url: underscores', wikiSummaryUrl('The Matrix') === 'https://en.wikipedia.org/api/rest_v1/page/summary/The_Matrix');
const sum1 = parseWikiSummary({ originalimage: { source: 'https://upload.wikimedia.org/wikipedia/en/d/db/The_Matrix.png?utm=x', width: 300, height: 450 } });
check('wiki summary: picks originalimage + strips query', sum1?.url === 'https://upload.wikimedia.org/wikipedia/en/d/db/The_Matrix.png', JSON.stringify(sum1));
check('wiki summary: rejects tiny icons', parseWikiSummary({ thumbnail: { source: 'https://x/icon.png', width: 40, height: 40 } }) === null);
check('wiki summary: null safe', parseWikiSummary(null) === null);

check('artwork upgrade: non-url passthrough', upgradeArtworkUrl('not-a-url') === 'not-a-url');
check('artwork upgrade: null safe', upgradeArtworkUrl(null) === null);

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1]);
check('mime: jpeg magic', detectImageMime(jpeg) === 'image/jpeg');
check('mime: png magic', detectImageMime(png) === 'image/png');
check('mime: webp rejected (needs canvas convert)', detectImageMime(webp) === null);
check('mime: too short', detectImageMime(new Uint8Array(4)) === null);

// ---------- 2. real MP4 embed round-trip ----------
async function embedRoundTrip() {
  const ffprobe = findFfprobe();
  const FIX = new URL('../fixtures/', import.meta.url).pathname;
  const posterJpeg = await ensurePoster();
  if (posterJpeg.length < 1000) { skip('embed: poster missing'); return; }
  for (const fixture of ['1080p60.mp4', 'audio.mp3']) {
    try {
      const srcBytes = await readFile(join(FIX, fixture));
      const input = new Input({ source: new BlobSource(new Blob([srcBytes])), formats: ALL_FORMATS });
      const target = new BufferTarget();
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
      const conv = await Conversion.init({
        input, output,
        tags: { images: [{ data: posterJpeg, mimeType: 'image/jpeg', kind: 'coverFront', description: 'Poster — cover-art agent' }] },
      });
      await conv.execute();
      const outPath = join(await mkdtemp(join(tmpdir(), 'nc-cover-')), fixture + '.cover.mp4');
      await writeFile(outPath, Buffer.from(target.buffer));

      // ffprobe: exactly one attached_pic stream, codec mjpeg
      const { stdout } = await execFileP(ffprobe, ['-v', 'quiet', '-print_format', 'json', '-show_streams', outPath]);
      const streams = JSON.parse(stdout).streams || [];
      const pics = streams.filter((s) => s.disposition?.attached_pic === 1);
      check(`embed ${fixture}: exactly 1 attached_pic stream`, pics.length === 1, `got ${pics.length}: ${JSON.stringify(streams.map((s) => [s.codec_name, s.disposition?.attached_pic]))}`);
      check(`embed ${fixture}: pic is mjpeg`, pics[0]?.codec_name === 'mjpeg', pics[0]?.codec_name);

      // round-trip re-read: same bytes come back
      const outBytes = await readFile(outPath);
      const input2 = new Input({ source: new BlobSource(new Blob([outBytes])), formats: ALL_FORMATS });
      const tags2 = await input2.getMetadataTags();
      const img2 = tags2.images?.[0];
      check(`embed ${fixture}: cover re-read as coverFront`, img2?.kind === 'coverFront' && img2?.mimeType === 'image/jpeg', JSON.stringify(img2 && { kind: img2.kind, mime: img2.mimeType, len: img2.data?.length }));
      const sameBytes = img2 && img2.data.length === posterJpeg.length && img2.data.every((b, i) => b === posterJpeg[i]);
      check(`embed ${fixture}: byte-identical image round-trip`, sameBytes === true, `${img2?.data?.length} vs ${posterJpeg.length}`);
    } catch (e) {
      check(`embed ${fixture}`, false, e?.message || String(e));
    }
  }
}
await embedRoundTrip();

// ---------- 3. live lookup (network-tolerant) ----------
async function liveLookup() {
  const parsed = parseMovieTitle('The.Matrix.1999.1080p.BluRay.x264-YIFY.mkv');
  check('live: title parsed', parsed.title === 'The Matrix' && parsed.year === 1999, JSON.stringify(parsed));
  try {
    const t0 = Date.now();
    const res = await findCover(parsed, { fetchImpl: fetch.bind(globalThis) });
    if (res.cover) {
      check('live: found a poster', res.cover.data.length > 5000 && !!detectImageMime(res.cover.data), `${res.cover.source} ${res.cover.data.length}B ${res.cover.mimeType}`);
      console.log(`  ℹ live lookup via ${res.cover.source}: ${res.cover.label} (${res.cover.data.length}B, ${Date.now() - t0}ms)`);
    } else {
      skip('live: no network or no match — ' + res.error);
    }
  } catch (e) {
    skip('live lookup unavailable (offline): ' + (e?.message || e));
  }
}
await liveLookup();

console.log(`\n[cover-art] ${passed} passed, ${failed} failed, ${skipped} skipped, ${passed + failed + skipped} total`);
for (const r of results) if (!r.pass) console.log(`  ✗ ${r.name}  ${r.detail}`);
export const summary = { agent: 'cover-art', passed, failed, skipped, results };
if (failed > 0) process.exitCode = 1;
