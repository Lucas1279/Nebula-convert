// Agent: unit-logic
// Pure, fast, no-browser unit tests for the engine-logic.js helpers.
// These are the same assertions the in-browser self-test runs, plus a few extras.
import {
  avcCompliance, hevcLevel, inferPs5VideoStatus, audioPolicyFor, cap4kHeight,
  classifyFile, isAudioContainer, compressPlan, planFor, codecLabel, parseMovieTitle,
  estimateVideoBitrate, stutterRisk, clampTrim, PRESETS, batchOutputName, cleanOutputName,
  mergeCoverImages, rankWikiTitles,
  PS5_MAX_WIDTH, PS5_MAX_HEIGHT,
} from '../../site/engine-logic.js';

let passed = 0, failed = 0;
const results = [];
function check(name, cond, detail = '') {
  const ok = !!cond;
  if (ok) passed++; else failed++;
  results.push({ name, pass: ok, detail: ok ? '' : String(detail) });
}

// --- avcCompliance ---
check('avc High L5.2 ok', avcCompliance('avc1.64002A').ok === true, JSON.stringify(avcCompliance('avc1.64002A')));
check('avc Baseline L4.0 ok', avcCompliance('avc1.420028').ok === true);
check('avc High L6.0 not ok', avcCompliance('avc1.64003C').ok === false);
check('avc unknown string => fallback ok', avcCompliance('not-a-codec', true).ok === true);
check('avc unknown string => fallback false', avcCompliance('not-a-codec', false).ok === false);

// --- hevcLevel ---
check('hevc L153 => 5.1', hevcLevel('hvc1.1.6.L153.B0') === 5.1);
check('hevc L120 => 4.0', hevcLevel('hvc1.2.0.L120.B0') === 4.0);
check('hevc no level => null', hevcLevel('hvc1.1.6') === null);

// --- inferPs5VideoStatus ---
check('4K H.264 High => official', inferPs5VideoStatus({ codec: 'avc', avc: { ok: true }, dw: 3840, dh: 2160 }) === 'official');
check('1080p H.264 High => official', inferPs5VideoStatus({ codec: 'avc', avc: { ok: true }, dw: 1920, dh: 1080 }) === 'official');
check('H.264 >4096 width => not official', inferPs5VideoStatus({ codec: 'avc', avc: { ok: true }, dw: 7680, dh: 4320 }) === 'incompatible');
check('HEVC L5.1 => community', inferPs5VideoStatus({ codec: 'hevc', hLevel: 5.1 }) === 'community');
check('HEVC L6.0 => incompatible', inferPs5VideoStatus({ codec: 'hevc', hLevel: 6.0 }) === 'incompatible');
check('AV1 => incompatible', inferPs5VideoStatus({ codec: 'av1' }) === 'incompatible');
check('audio-only (null) => none', inferPs5VideoStatus(null) === 'none');

// --- audioPolicyFor (richness: preserve channels) ---
check('AAC => copy', audioPolicyFor({ codec: 'aac', channels: 2 }).action === 'copy');
check('AC-3 stereo => reencode 2ch 192k', (() => { const p = audioPolicyFor({ codec: 'ac3', channels: 2 }); return p.action === 'reencode' && p.channels === 2 && p.bitrate === 192000; })());
check('E-AC-3 5.1 => reencode 6ch 448k', (() => { const p = audioPolicyFor({ codec: 'eac3', channels: 6 }); return p.action === 'reencode' && p.channels === 6 && p.bitrate === 448000; })());
check('TrueHD 7.1 => reencode 8ch 768k', (() => { const p = audioPolicyFor({ codec: 'truehd', channels: 8 }); return p.channels === 8 && p.bitrate === 768000; })());
check('DTS 5.1 => reencode 6ch', audioPolicyFor({ codec: 'dts', channels: 6 }).channels === 6);
check('Opus mono => reencode 1ch', audioPolicyFor({ codec: 'opus', channels: 1 }).channels === 1);

// --- cap4kHeight ---
check('4K => 2160', cap4kHeight({ dh: 3840, dw: 2160 }) === 2160);
check('>4096 width => 2160', cap4kHeight({ dh: 2160, dw: 7680 }) === 2160);
check('1080p => 0', cap4kHeight({ dh: 1080, dw: 1920 }) === 0);
check('null => 0', cap4kHeight(null) === 0);

// --- classifyFile ---
check('classify .mkv => video', classifyFile('movie.mkv').kind === 'video');
check('classify .mp3 => audio', classifyFile('song.mp3').kind === 'audio');
check('classify .wav => audio', isAudioContainer('a.wav') === true);
check('classify .avi => unsupported', classifyFile('old.avi').unsupported === true);
check('classify .wmv => unsupported', classifyFile('old.wmv').unsupported === true);
check('classify .flv => unsupported', classifyFile('old.flv').unsupported === true);
check('classify .vob => unsupported', classifyFile('title.vob').unsupported === true);
check('PS5 max constants', PS5_MAX_WIDTH === 4096 && PS5_MAX_HEIGHT === 2160);

// --- compressPlan (pure) ---
const cp = compressPlan({ resCap: 0, quality: 'medium', codecPref: 'avc', fpsCap: 0, canHevc: false }, { vinfo: { dh: 3840, dw: 2160, fps: 24 } });
check('compressPlan 4K scales vbr above base', cp.vbr > 5e6, `vbr=${cp.vbr}`);
const cpHevc = compressPlan({ resCap: 0, quality: 'medium', codecPref: 'hevc', fpsCap: 0, canHevc: true }, { vinfo: { dh: 1920, dw: 1080, fps: 30 } });
check('compressPlan hevc chosen when canHevc', cpHevc.codec === 'hevc');
const cpCap = compressPlan({ resCap: 1080, quality: 'high', codecPref: 'avc', fpsCap: 30, canHevc: false }, { vinfo: { dh: 2160, dw: 3840, fps: 60 } });
check('compressPlan resCap => h=1080', cpCap.h === 1080, `h=${cpCap.h}`);
check('compressPlan fpsCap => fps=30', cpCap.fps === 30, `fps=${cpCap.fps}`);

// --- planFor (pure) ---
const a4k = { vinfo: { codec: 'hevc', hLevel: 5.0, dw: 3840, dh: 2160 }, ainfos: [{ codec: 'eac3', channels: 6 }], videoStatus: 'community', subCount: 0 };
const turboPlan = planFor('turbo', a4k);
check('planFor turbo copies 4K video', turboPlan.video?.action === 'copy');
check('planFor turbo re-encodes E-AC-3 audio', turboPlan.audio[0].action === 'reencode');
const proofPlan = planFor('proof', { vinfo: { codec: 'av1', dw: 1920, dh: 1080 }, ainfos: [{ codec: 'opus', channels: 2 }], videoStatus: 'incompatible', subCount: 0 });
check('planFor proof re-encodes AV1 video', proofPlan.video?.action === 'reencode');
check('planFor proof re-encodes opus audio', proofPlan.audio[0].action === 'reencode');
const audioOnly = { vinfo: null, ainfos: [{ codec: 'mp3', channels: 2 }], videoStatus: 'none', subCount: 0 };
const audioPlan = planFor('turbo', audioOnly);
check('planFor audio-only has no video', audioPlan.video === null && audioPlan.audio[0].action === 'reencode');

// --- codecLabel ---
check('codecLabel avc', codecLabel('avc') === 'H.264/AVC');
check('codecLabel unknown', codecLabel('zzz') === 'ZZZ');

// --- parseMovieTitle (cover-art filename parsing) ---
const t = (f) => parseMovieTitle(f);
const tj = (f) => JSON.stringify([t(f).title, t(f).year]);
check('parse: scene dots + group', tj('The.Matrix.1999.1080p.BluRay.x264-YIFY.mkv') === '["The Matrix",1999]', tj('The.Matrix.1999.1080p.BluRay.x264-YIFY.mkv'));
check('parse: parens + brackets', tj('Inception (2010) [1080p] [YTS.AM].mp4') === '["Inception",2010]');
check('parse: title containing a year-like number', tj('Blade.Runner.2049.2017.2160p.WEB-DL.mkv') === '["Blade Runner 2049",2017]');
check('parse: year in parens after title-year', tj('2012 (2009).mkv') === '["2012",2009]');
check('parse: plain name', tj('movie.mp4') === '["movie",null]');
check('parse: keeps human dash', t('Artist - Song Name (2021).flac').title === 'Artist - Song Name');
check('parse: 4K tag stripped', t('My.Cool.Video.4K.mp4').title === 'My Cool Video');
check('parse: multi-tag blob', t('Spider-Man.Across.the.Spider-Verse.2023.1080p.WEB-DL.DD5.1.Atmos.H.264-GalaxyRG.mkv').title === 'Spider-Man Across the Spider-Verse');
check('parse: query includes year', t('Oppenheimer.2023.1080p.mp4').query === 'Oppenheimer 2023');
check('parse: audio album folder style', t('Kind.of.Blue..Miles.Davis.flac').title === 'Kind of Blue Miles Davis');
check('parse: junk-free double ext', t('My.Home.Movie.final.cut.mkv').title === 'My Home Movie final cut');
check('parse: empty/null safe', t('').title === '' && t(null).title === '');
check('parse: TV episode marker', t('Show.S02E05.720p.WEB.x265.mkv').title === 'Show');

// --- trim / stutter / presets / batch naming (v2.1) ---
check('clampTrim: both empty → null', clampTrim('', '', 100) === null);
check('clampTrim: start only', (() => { const t = clampTrim('2', '', 100); return t.start === 2 && t.end === undefined; })());
check('clampTrim: end only', (() => { const t = clampTrim('', '50', 100); return t.end === 50 && t.start === undefined; })());
check('clampTrim: start>end → null', clampTrim('30', '10', 100) === null);
check('clampTrim: start≥duration → null', clampTrim('120', '', 100) === null);
check('clampTrim: clamps to duration', clampTrim('5', '999', 100).end === 100);
check('clampTrim: garbage input → null', clampTrim('abc', 'xyz', 100) === null);

check('stutterRisk: normal bitrate ok', stutterRisk(10e6, 1080, 30) === 'ok');
check('stutterRisk: 50Mbps 1080p → high', stutterRisk(50e6, 1080, 30) === 'high');
check('stutterRisk: 30Mbps 1080p ok', stutterRisk(30e6, 1080, 30) === 'ok');
check('stutterRisk: 4K 100Mbps ok', stutterRisk(100e6, 2160, 24) === 'ok');
check('stutterRisk: 4K 140Mbps → high', stutterRisk(140e6, 2160, 24) === 'high');
check('stutterRisk: 60fps relaxes cap', stutterRisk(45e6, 1080, 60) === 'ok');
check('stutterRisk: null bitrate ok', stutterRisk(null, 1080) === 'ok');

const vbps = estimateVideoBitrate(1e9, 500, [{ codec: 'aac', channels: 2 }]);
check('estimateVideoBitrate: sane ~16Mbps for 1GB/500s', vbps > 14e6 && vbps < 18e6, vbps);
check('estimateVideoBitrate: nulls → null', estimateVideoBitrate(0, 0, []) === null);
check('estimateVideoBitrate: audio share subtracted', (() => {
  const stereo = estimateVideoBitrate(1e9, 500, [{ codec: 'aac', channels: 2 }]);
  const surround = estimateVideoBitrate(1e9, 500, [{ codec: 'eac3', channels: 6 }]);
  return surround < stereo;
})());

check('presets: 4 chips with modes', PRESETS.length === 4 && PRESETS.every((p) => ['turbo', 'proof', 'compress'].includes(p.settings.mode)));
check('presets: ps5-1080 caps 1080', PRESETS.find((p) => p.id === 'ps5-1080').settings.res === 1080);
check('presets: smallest is 720 compress', PRESETS.find((p) => p.id === 'tiny').settings.mode === 'compress');

check('batchOutputName: mp4', batchOutputName('Movie.2020.mkv', 'turbo') === 'Movie.2020.mp4');
check('batchOutputName: m4a for audio mode', batchOutputName('Song.flac', 'audio') === 'Song.m4a');
check('batchOutputName: keeps dotted name', batchOutputName('My.Video.final.mp4', 'turbo') === 'My.Video.final.mp4');

// ---- mergeCoverImages: MP4 covr preservation rules ----
{
  const img = (n, kind = 'unknown') => ({ data: new Uint8Array([0xff, 0xd8, 0xff, n]), mimeType: 'image/jpeg', kind, name: kind === 'unknown' ? 'poster.jpg' : kind });
  const carried = [img(1), img(2, 'coverBack')];
  const chosen = { data: new Uint8Array([9, 9, 9]), mimeType: 'image/jpeg', source: 'itunes', label: 'The Matrix' };

  const carriedOnly = mergeCoverImages({ carried });
  check('cover: carried coerced to coverFront (covr only writes coverFront)', carriedOnly.length === 2 && carriedOnly.every((i) => i.kind === 'coverFront'));
  check('cover: carried name fallback when present', carriedOnly[0].name === 'poster.jpg');

  const chosenOnly = mergeCoverImages({ chosen });
  check('cover: chosen wins alone', chosenOnly.length === 1 && chosenOnly[0].data[0] === 9 && chosenOnly[0].kind === 'coverFront');

  const both = mergeCoverImages({ carried, chosen });
  check('cover: chosen suppresses carried (no duplicate covr)', both.length === 1 && both[0].data[0] === 9);

  check('cover: skip drops carried only', mergeCoverImages({ carried, skip: true }).length === 0);
  check('cover: chosen survives skip (user picks a new one after removing)', mergeCoverImages({ carried, chosen, skip: true }).length === 1);
  check('cover: nothing → []', mergeCoverImages({}).length === 0);
  check('cover: image without data dropped', mergeCoverImages({ carried: [{ data: new Uint8Array(0) }, img(3)] }).length === 1);
}


check('rankWikiTitles: exact punctuation-insensitive match wins', (() => {
  const r = rankWikiTitles(['Avengers Endgame: Encore', 'Avengers: Endgame', 'List of box office records set by Avengers'], 'Avengers Endgame');
  return r[0] === 'Avengers: Endgame';
})());
check('rankWikiTitles: List of… demoted below exact', (() => {
  const r = rankWikiTitles(['List of Shrek', 'Shrek', 'Shrek the Third'], 'Shrek');
  return r[0] === 'Shrek';
})());
check('rankWikiTitles: sequel stays after exact', (() => {
  const r = rankWikiTitles(['Shrek 2', 'Shrek'], 'Shrek');
  return r[0] === 'Shrek';
})());
check('rankWikiTitles: returns copy of input order for empty query', JSON.stringify(rankWikiTitles(['b', 'a'], '')) === '["b","a"]');
check('rankWikiTitles: handles non-array input safely', JSON.stringify(rankWikiTitles(null, 'x')) === '[]');
check('cleanOutputName: YTS dotted scene name simplifies to title (year)', cleanOutputName('Avengers.Endgame.2019.2160p.4K.BluRay.x265.10bit.AAC5.1-[YTS.MX].mkv', 'video') === 'Avengers Endgame (2019).mp4');
check('cleanOutputName: leading group tag is stripped', cleanOutputName('[YTS.AM]The.Lion.King.2019.1080p.YTS.AM.mkv', 'video') === 'The Lion King (2019).mp4');
check('cleanOutputName: all-hyphen scene name simplifies', cleanOutputName('Spider-Man-Into-the-Spider-Verse-2018-1080p.mkv', 'video') === 'Spider Man Into the Spider Verse (2018).mp4');
check('cleanOutputName: illegal colon removed from title', cleanOutputName('Spider-Man: Into the Spider-Verse.2018.1080p.WEB-DL.mkv', 'video') === 'Spider-Man Into the Spider-Verse (2018).mp4');
check('cleanOutputName: tidy name is left untouched', cleanOutputName('My Holiday.mp4', 'video') === 'My Holiday.mp4');
check('cleanOutputName: junk but no year gives title only', cleanOutputName('WALL-E.1080p.BluRay.mp4', 'video') === 'WALL-E.mp4');
check('cleanOutputName: REMASTERED tag dropped, year kept', cleanOutputName('Forrest.Gump.1994.REMASTERED.1080p.mkv', 'video') === 'Forrest Gump (1994).mp4');
check('cleanOutputName: audio simplifies audiobook/music junk too (artist – title kept)', cleanOutputName('Herbie.Hancock.-.Maiden.Voyage.FLAC.mp3', 'audio') === 'Herbie Hancock - Maiden Voyage.m4a');
check('cleanOutputName: user sample — Home Alone', cleanOutputName('Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mkv', 'video') === 'Home Alone (1990).mp4');
check('cleanOutputName: user sample — National Lampoons Christmas Vacation', cleanOutputName('National Lampoons Christmas Vacation 1989 Remastered 1080p BluRay HEVC x265 BONE.mkv', 'video') === 'National Lampoons Christmas Vacation (1989).mp4');
check('cleanOutputName: user sample — Christmas Vacation already .mp4 still strips release tags', cleanOutputName('National Lampoons Christmas Vacation 1989 Remastered 1080p BluRay HEVC x265 BONE.mp4', 'video') === 'National Lampoons Christmas Vacation (1989).mp4');
check('cleanOutputName: user sample — Home Alone audio extract keeps title+year as .m4a', cleanOutputName('Home Alone 1990 REMASTERED 1080p BluRay HEVC x265 5.1 BONE.mkv', 'audio') === 'Home Alone (1990).m4a');
check('cleanOutputName: audio-only scene name simplifies', cleanOutputName('Daft.Punk.-.Discovery.1997.FLAC.flac', 'audio') === 'Daft Punk - Discovery (1997).m4a');
check('cleanOutputName: empty input falls back safely', cleanOutputName('', 'video') === 'output.mp4');
check('rankWikiTitles: year disambiguates same-word titles (Her)', (() => {
  const r = rankWikiTitles(['H.E.R.', 'Her (2013 film)', 'Her (film)'], 'Her', 2013);
  return r[0] === 'Her (2013 film)';
})());
check('rankWikiTitles: year bonus ranks Blade Runner 2049 above 2099', (() => {
  const r = rankWikiTitles(['Blade Runner 2099', 'Blade Runner 2049'], 'Blade Runner 2049', 2017);
  return r[0] === 'Blade Runner 2049';
})());
check('parse: CJK full-width period separates and year is detected', (() => {
  const p = parseMovieTitle('君の名は。2016.MULTi.2160p.mkv');
  return p.title === '君の名は' && p.year === 2016;
})());

console.log(`\n[unit-logic] ${passed} passed, ${failed} failed, ${passed + failed} total`);
for (const r of results) if (!r.pass) console.log(`  ✗ ${r.name}  ${r.detail}`);

export const summary = { agent: 'unit-logic', passed, failed, total: passed + failed, results };
if (failed > 0) process.exitCode = 1;
