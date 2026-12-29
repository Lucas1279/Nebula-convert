/* ================================================================
   NebulaConvert — MKV / any video → PS5+Mac-ready MP4, 100% local
   Engine: mediabunny (MPL-2.0) · Theme: Nebula ISO2GOD
   ================================================================ */
import * as MB from './vendor/mediabunny.js?v=safari-opus-wasm-aac-20261024';
// Pure, testable helpers (unit-tested in Node by the test agents).
import {
  CODEC_LABEL, codecLabel, avcCompliance, hevcLevel, inferPs5VideoStatus,
  audioPolicyFor, cap4kHeight, compressPlan as pureCompressPlan, planFor as purePlanFor,
  classifyFile, isAudioContainer, summarizeAnalysis, parseMovieTitle,
  estimateVideoBitrate, stutterRisk, clampTrim, PRESETS, batchOutputName, cleanOutputName,
  mergeCoverImages,
  PS5_MAX_WIDTH, PS5_MAX_HEIGHT,
} from './engine-logic.js';
import { findCover, detectImageMime, listCoverCandidates, fetchCandidateImage } from './cover-art.js';

const $ = (id) => document.getElementById(id);

const els = {
  supportBadges: $('supportBadges'),
  drop: $('drop'), fileInput: $('fileInput'), browseBtn: $('browseBtn'), pickedName: $('pickedName'),
  errorBox: $('errorBox'),
  coverStrip: $('coverStrip'), coverThumb: $('coverThumb'), coverStatus: $('coverStatus'),
  coverTitle: $('coverTitle'), coverFindBtn: $('coverFindBtn'), coverAttachBtn: $('coverAttachBtn'),
  coverRemoveBtn: $('coverRemoveBtn'), coverInput: $('coverInput'),
  fileCard: $('fileCard'), fileDetails: $('fileDetails'), ps5Verdict: $('ps5Verdict'),
  modeRow: $('modeRow'), modeNote: $('modeNote'), compressOpts: $('compressOpts'),
  optRes: $('optRes'), optQuality: $('optQuality'), optCodec: $('optCodec'), optHevc: $('optHevc'), optFps: $('optFps'),
  estLine: $('estLine'),
  diskSetup: $('diskSetup'), dlSetup: $('dlSetup'), chooseFileBtn: $('chooseFileBtn'), chosenPath: $('chosenPath'),
  convertBtn: $('convertBtn'), resetBtn: $('resetBtn'),
  progressCard: $('progressCard'), progressStatus: $('progressStatus'), progressPct: $('progressPct'),
  progressBar: $('progressBar'), statSpeed: $('statSpeed'), statWritten: $('statWritten'),
  statElapsed: $('statElapsed'), statEta: $('statEta'), statMode: $('statMode'),
  cancelBtn: $('cancelBtn'), logEl: $('logEl'),
  doneCard: $('doneCard'), doneBanner: $('doneBanner'), doneStats: $('doneStats'),
  dlAgainBtn: $('dlAgainBtn'), convertAnotherBtn: $('convertAnotherBtn'),
  presetRow: $('presetRow'), trimRow: $('trimRow'), trimStart: $('trimStart'), trimEnd: $('trimEnd'),
  adjRow: $('adjRow'), optRotate: $('optRotate'), optFlip: $('optFlip'),
  queueStrip: $('queueStrip'), audioTracks: $('audioTracks'), candGrid: $('candGrid'),
  cleanNameChk: $('cleanNameChk'), outNamePreview: $('outNamePreview'), outNamePreviewName: $('outNamePreviewName'),
  candSearchRow: $('candSearchRow'), candSearchInput: $('candSearchInput'), candSearchGo: $('candSearchGo'), candStatus: $('candStatus'),
  fat32Note: $('fat32Note'), historyList: $('historyList'),
  freeStorageBtn: $('freeStorageBtn'), freeStorageNote: $('freeStorageNote'),
};

const hasSavePicker = typeof window.showSaveFilePicker === 'function';

const state = {
  file: null, input: null, analysis: null,
  mode: 'turbo', outMode: 'disk', handle: null,
  conversion: null, writable: null, opfsOutput: null, outputMethod: 'memory',
  blobUrl: null, blob: null, blobName: '',
  converting: false, cancelRequested: false,
  t0: 0, timer: 0, bytesWritten: 0, maxProgress: 0,
  discardedTracks: [], lastResult: null,
  parsedTitle: null, coverImage: null, sourceCover: null, skipSourceCover: false, autoCoverTried: false,
  opfsStaged: null, // { name, size, cleanup } — pending temp-copy release (auto + manual)
  // v2.1: batch queue, track chooser, candidates
  queue: [], queueStatus: [], batchMode: false, dirHandle: null,
  audioTrackRefs: [], enabledAudioTracks: null, // null = all tracks
  lastCandidates: [], wakeLock: null,
};

/* ---------------- helpers ---------------- */
const fmtBytes = (n) => {
  if (n == null || !isFinite(n)) return '—';
  if (n >= 1e12) return (n / 1e12).toFixed(2) + ' TB';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' GB';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + ' MB';
  if (n >= 1e3) return (n / 1e3).toFixed(0) + ' kB';
  return Math.round(n) + ' B';
};
const fmtClock = (sec) => {
  if (sec == null || !isFinite(sec)) return '—';
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtFps = (f) => (!f ? '—' : (Math.abs(f - Math.round(f)) < 0.02 ? Math.round(f) : f.toFixed(3)) + ' fps');
const prettyFPS = (f) => (!f ? null : (Math.abs(f * 1.001 - Math.round(f * 1.001)) < 0.05 && f > 5 ? (f * 1000 / 1001).toFixed(3) : f.toFixed(3)));

function showError(msg) {
  els.errorBox.hidden = false;
  els.errorBox.textContent = '⚠️ ' + msg;
}
function clearError() { els.errorBox.hidden = true; els.errorBox.textContent = ''; }

function log(msg) {
  const line = document.createElement('div');
  const t = new Date();
  line.textContent = `[${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}] ${msg}`;
  els.logEl.appendChild(line);
  while (els.logEl.childNodes.length > 240) els.logEl.removeChild(els.logEl.firstChild);
  els.logEl.scrollTop = els.logEl.scrollHeight;
}

let aacFallbackRegistered = false;

function isSafariWebKit() {
  const ua = navigator.userAgent || '';
  return navigator.vendor === 'Apple Computer, Inc.'
    && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Brave/i.test(ua);
}

async function ensureAudioFallbacks() {
  const tracks = state.analysis?.ainfos || [];
  const needsAac = tracks.some((a) => a.codec !== 'aac');
  if (!needsAac) return;

  const hasDolbyDigital = tracks.some((a) => a.codec === 'ac3' || a.codec === 'eac3');
  if (hasDolbyDigital) {
    log('Using bundled local AC-3/E-AC-3 decoder (WASM) for Dolby audio.');
  }
  if (tracks.some((a) => a.codec === 'opus')) {
    log('Opus audio detected; bundled local decoder will be checked (mono/stereo or standard 5.1 only).');
  }

  let nativeAac = false;
  try { nativeAac = await MB.canEncodeAudio('aac'); } catch { /* use fallback */ }
  const safariOpus51 = isSafariWebKit() && tracks.some((audio) => audio.codec === 'opus' && audio.channels === 6);
  const shouldUseBundledAac = safariOpus51 || !nativeAac;
  if (shouldUseBundledAac) {
    if (typeof MB.registerAacEncoder !== 'function') {
      throw new Error('This browser has no usable AAC-LC encoder and the local fallback could not load.');
    }
    if (!aacFallbackRegistered) {
      MB.registerAacEncoder();
      aacFallbackRegistered = true;
    }
    if (safariOpus51) {
      log('Safari + 5.1 Opus: using bundled local AAC-LC encoder (WASM) instead of native AAC to avoid the reproduced timestamp regression. This may be slower.');
    } else {
      log('Native AAC encoding is unavailable; using the bundled local AAC-LC encoder (WASM).');
    }
  }
}

/* ---------------- PS5 compatibility math ----------------
   avcCompliance() / hevcLevel() / inferPs5VideoStatus() now live in
   engine-logic.js so they can be unit-tested in Node. ---------------- */

/* ---------------- support badges ---------------- */
async function renderSupport() {
  const badges = [];
  badges.push(`<span class="badge ${hasSavePicker ? 'ok' : 'warn'}">${hasSavePicker ? '✅' : '⚠️'} Stream-save to a chosen file ${hasSavePicker ? '' : '(needs Chrome/Edge)'}</span>`);
  try {
    const avc = await MB.canEncodeVideo('avc');
    badges.push(`<span class="badge ${avc ? 'ok' : 'warn'}">${avc ? '✅' : '⚠️'} Hardware H.264 re-encode</span>`);
  } catch { /* ignore */ }
  try {
    const nativeAac = await MB.canEncodeAudio('aac');
    const fallback = typeof MB.registerAacEncoder === 'function';
    const available = nativeAac || fallback;
    const label = nativeAac ? 'AAC-LC audio encode' : (fallback ? 'AAC-LC audio encode (local WASM)' : 'AAC audio encode unavailable');
    badges.push(`<span class="badge ${available ? 'ok' : 'warn'}">${available ? '✅' : '⚠️'} ${label}</span>`);
    state.canAac = available;
  } catch {
    const fallback = typeof MB.registerAacEncoder === 'function';
    state.canAac = fallback;
    badges.push(`<span class="badge ${fallback ? 'ok' : 'warn'}">${fallback ? '✅ AAC-LC audio encode (local WASM)' : '⚠️ AAC audio encode unavailable'}</span>`);
  }
  badges.push('<span class="badge ok">✅ AC-3/E-AC-3 decode (local WASM)</span>');
  badges.push('<span class="badge ok" title="Mono/stereo and standard Matroska 5.1 channel layouts">✅ Opus decode (local WASM)</span>');
  try {
    const hevc = await MB.canEncodeVideo('hevc');
    state.canHevc = hevc;
    if (!hevc) { els.optHevc.disabled = true; els.optHevc.textContent += ' (encoder unavailable in this browser)'; }
  } catch { state.canHevc = false; }
  badges.push('<span class="badge">🛰️ Zero uploads · works offline</span>');
  els.supportBadges.innerHTML = badges.join('');
  state.canAvc = await MB.canEncodeVideo('avc').catch(() => false);
  // Hardware-specific encode probe: 'prefer-hardware' makes Mediabunny throw
  // on machines with no GPU encoder (e.g. headless Linux). Only ask for it
  // when the browser actually reports a hardware H.264 encoder.
  try {
    state.hwEncode = (await MB.canEncodeVideo('avc', { hardwareAcceleration: 'prefer-hardware' })) === true;
  } catch { state.hwEncode = false; }
}

/* ---------------- file import ---------------- */
function setFile(file) {
  if (!file) return;
  if (state.converting) { showError('A conversion is running — cancel it first.'); return; }
  clearError();
  resetAnalysis();
  state.batchMode = false;
  state.file = file;
  els.pickedName.textContent = `${file.name} · ${fmtBytes(file.size)}`;
  updateOutNamePreview();
  analyze(file);
}

/* ---------------- batch queue ---------------- */
function setFiles(files) {
  const list = [...files].filter(Boolean);
  if (!list.length) return;
  if (state.converting) { showError('A conversion is running — cancel it first.'); return; }
  if (list.length === 1) { setFile(list[0]); return; }
  clearError();
  resetAnalysis();
  state.batchMode = true;
  state.queue = list;
  state.queueStatus = list.map(() => 'pending');
  renderQueue();
  els.pickedName.textContent = `${list.length} files queued`;
  updateOutNamePreview();
  log(`[queue] ${list.length} files queued — settings apply to every file`);
}
function renderQueue() {
  const strip = els.queueStrip;
  if (!strip) return;
  strip.hidden = !state.batchMode;
  strip.innerHTML = state.queue.map((f, i) => {
    const st = state.queueStatus[i] || 'pending';
    const cls = st === 'done' ? 'done' : st === 'error' ? 'err' : st === 'active' ? 'active' : '';
    const label = st === 'done' ? '✅ done' : st === 'error' ? '❌ failed' : st === 'active' ? '⏳ converting…' : '⏸ pending';
    return `<div class="queue-item ${cls}"><span>${i + 1}. ${f.name}</span><span class="st muted">${fmtBytes(f.size)} · ${label}</span></div>`;
  }).join('');
}

async function convertQueue() {
  if (state.converting || !state.batchMode || !state.queue.length) return;
  clearError();
  state.queueStatus = state.queue.map(() => 'pending');
  // One folder pick for the whole queue (Chrome/Edge); download mode just downloads each.
  state.dirHandle = null;
  if (state.outMode === 'disk' && typeof window.showDirectoryPicker === 'function') {
    try {
      state.dirHandle = await window.showDirectoryPicker({ mode: 'create' });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showError(`Folder picker unavailable (${err?.message || err}) — falling back to browser downloads.`);
      $('outDownload').checked = true;
    }
  }
  els.progressCard.hidden = false;
  els.progressCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  let ok = 0, bad = 0;
  for (let i = 0; i < state.queue.length; i++) {
    const file = state.queue[i];
    state.queueStatus[i] = 'active';
    renderQueue();
    log(`[queue ${i + 1}/${state.queue.length}] ${file.name}`);
    try {
      await convertOne(file, state.dirHandle);
      state.queueStatus[i] = 'done'; ok++;
    } catch (e) {
      state.queueStatus[i] = 'error'; bad++;
      log(`[queue] ✗ ${file.name}: ${e?.message || e}`);
      console.warn(e);
    }
    renderQueue();
    if (state.cancelRequested) { log('[queue] canceled — remaining files skipped'); break; }
  }
  els.progressStatus.textContent = 'Queue finished!';
  els.progressPct.textContent = '100%';
  els.progressBar.style.width = '100%';
  els.convertBtn.disabled = false; els.cancelBtn.disabled = true;
  state.converting = false; state.conversion = null;
  releaseWakeLock();
  els.doneBanner.innerHTML = `Queue finished — <strong>${ok} converted${bad ? `, ${bad} failed` : ''}</strong>.` +
    (state.dirHandle ? ` Files were written into <strong>“${state.dirHandle.name}”</strong>.` : ' Each MP4 downloads separately.');
  els.doneCard.hidden = false;
  els.doneCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  log(`🌟 Queue done: ${ok} ok, ${bad} failed`);
}

els.browseBtn.addEventListener('click', () => els.fileInput.click());
els.drop.addEventListener('click', () => els.fileInput.click());
els.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); } });
els.fileInput.addEventListener('change', () => {
  const files = [...els.fileInput.files];
  els.fileInput.value = '';
  if (files.length > 1) setFiles(files);
  else setFile(files[0]);
});
for (const ev of ['dragenter', 'dragover']) {
  els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add('dragover'); });
}
for (const ev of ['dragleave', 'drop']) {
  els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove('dragover'); });
}
els.drop.addEventListener('drop', (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length > 1) setFiles(files);
  else if (files[0]) setFile(files[0]);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

/* ---------------- analysis ---------------- */
function resetAnalysis() {
  try { state.input?.dispose?.(); } catch { /* ignore */ }
  state.input = null; state.analysis = null; state.handle = null;
  state.enabledAudioTracks = null; state.audioTrackRefs = [];
  state.sourceCover = null; state.skipSourceCover = false; state.coverImage = null;
  clearCandidateGrid();
  els.chosenPath.textContent = '';
  els.fileCard.hidden = true; els.progressCard.hidden = true; els.doneCard.hidden = true;
  els.convertBtn.disabled = true;
  els.logEl.innerHTML = '';
  if (els.audioTracks) els.audioTracks.hidden = true;
  if (!state.batchMode && els.queueStrip) els.queueStrip.hidden = true;
}

async function analyze(file, opts = {}) {
  try {
    // Universal file-type triage: give an honest, specific message for the
    // containers a browser genuinely cannot read, instead of a generic failure.
    const fileType = classifyFile(file.name, file.type);
    if (fileType.unsupported) {
      throw new Error(`“${file.name}” is a ${fileType.container} file. Browsers can’t decode that container in-page (AVI, WMV, FLV and DVD VOB are the usual unsupported suspects). Supported inputs: MKV, WebM, MP4, MOV/M4V, M2TS/TS (AVCHD), OGG, AAC, MP3, FLAC, WAV, M4A, plus audio-only and 4K HDR.`);
    }
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    if (!(await input.canRead())) {
      throw new Error(`This ${fileType.container || 'file'} can’t be read in a browser. Supported: MKV, WebM, MP4, MOV/M4V, M2TS/TS (AVCHD), OGG, AAC, MP3, FLAC, WAV. Some codecs (MPEG-2, VC-1, MPEG-4 ASP, DRM) can’t be decoded in-page at all.`);
    }
    state.input = input;
    state.audioTrackRefs = await input.getAudioTracks().catch(() => []);

    const format = await input.getFormat().catch(() => null);
    const duration = await input.computeDuration().catch(() => null);
    const vtracks = await input.getVideoTracks().catch(() => []);
    const atracks = await input.getAudioTracks().catch(() => []);
    const allTracks = await input.getTracks().catch(() => []);
    const otherCount = Math.max(0, allTracks.length - vtracks.length - atracks.length); // subtitles & friends

    const v = vtracks[0] || null;
    let vinfo = null;
    if (v) {
      const codec = await v.getCodec();
      const param = await v.getCodecParameterString().catch(() => null);
      const w = await v.getCodedWidth().catch(() => 0);
      const h = await v.getCodedHeight().catch(() => 0);
      const dw = await v.getDisplayWidth().catch(() => w);
      const dh = await v.getDisplayHeight().catch(() => h);
      const rot = await v.getRotation().catch(() => 0);
      let fps = null;
      try { fps = (await v.computeFrameRateMetrics({ targetPacketCount: 400 })).bestGuessFrameRate; } catch { fps = null; }
      const avc = codec === 'avc' ? avcCompliance(param) : null;
      const hLevel = codec === 'hevc' ? hevcLevel(param) : null;
      let browserCanDecode = null, browserCanEncodeAvc = null;
      if (codec === 'av1') {
        browserCanDecode = await v.canDecode().catch(() => false);
        const encodeConfig = { width: dw || w, height: dh || h };
        if (fps) encodeConfig.frameRate = fps;
        browserCanEncodeAvc = await MB.canEncodeVideo('avc', encodeConfig).catch(() => false);
      }
      vinfo = { codec, param, w, h, dw, dh, rot, fps, avc, hLevel, browserCanDecode, browserCanEncodeAvc };
    }

    const ainfos = [];
    for (const a of atracks.slice(0, 8)) {
      ainfos.push({
        codec: await a.getCodec().catch(() => null),
        channels: await a.getNumberOfChannels().catch(() => null),
        sampleRate: await a.getSampleRate().catch(() => null),
        lang: await a.getLanguageCode().catch(() => null),
        name: await a.getName().catch(() => null),
      });
    }

    // PS5 verdict (pure function lives in engine-logic.js)
    const videoStatus = inferPs5VideoStatus(vinfo);
    const audioOk = ainfos.length === 0 || ainfos.every((a) => a.codec === 'aac');

    state.analysis = { file, format, duration, vinfo, ainfos, subCount: otherCount, videoStatus, audioOk };
    // Cover-art title (pure parser from engine-logic) — used by the poster lookup.
    state.parsedTitle = parseMovieTitle(file.name);
    state.autoCoverTried = false;
    // Embedded cover carried in the source (e.g. MKV attachments)? Use it
    // automatically — it is the real poster for this file. Auto-find stays off.
    try {
      const mdTags = await input.getMetadataTags();
      const src = (mdTags?.images || []).find((im) => im?.data?.length) || null;
      state.sourceCover = src ? {
        data: src.data,
        mimeType: src.mimeType || 'image/jpeg',
        kind: 'coverFront',
        source: 'source',
        label: src.name ? `Embedded cover: ${src.name}` : 'Embedded cover (source file)',
      } : null;
      state.skipSourceCover = false;
      if (state.sourceCover) state.coverImage = state.sourceCover;
    } catch { state.sourceCover = null; state.coverImage = null; }
    renderAnalysis();

    // Default to PS5-proof only when this browser can plausibly decode and re-encode AV1.
    // Otherwise Turbo is still a valid MP4 remux, but its AV1 video is not PS5-safe.
    if (videoStatus === 'incompatible') {
      const av1ProofUnavailable = vinfo?.codec === 'av1' && (!vinfo.browserCanDecode || !vinfo.browserCanEncodeAvc);
      setMode(av1ProofUnavailable ? 'turbo' : 'proof');
    } else setMode('turbo');

    els.fileCard.hidden = false;
    els.fileCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    showError(err?.message || String(err));
    if (opts?.throwErrors) throw err;
  }
}

function renderAnalysis() {
  const a = state.analysis;
  if (!a) return;
  const rows = [];
  rows.push(['File', `${a.file.name}`]);
  rows.push(['Size', fmtBytes(a.file.size)]);
  rows.push(['Container', a.format?.name || '—']);
  rows.push(['Duration', a.duration != null ? `${fmtClock(a.duration)} (${a.duration.toFixed(1)} s)` : 'unknown (stream)']);
  if (a.vinfo) {
    const v = a.vinfo;
    rows.push(['Video', `${codecLabel(v.codec)}${v.param ? ` · <code class="tiny">${v.param}</code>` : ''}`]);
    rows.push(['Resolution', `${v.dw}×${v.dh}${v.rot ? ` · rotated ${v.rot}°` : ''}`]);
    rows.push(['Frame rate', fmtFps(v.fps)]);
  }
  a.ainfos.forEach((au, i) => {
    rows.push([`Audio ${i + 1}${au.lang && au.lang !== 'und' ? ` (${au.lang})` : ''}${au.name ? ` — “${au.name}”` : ''}`,
      `${codecLabel(au.codec)}${au.channels ? ` · ${au.channels} ch` : ''}${au.sampleRate ? ` · ${(au.sampleRate / 1000).toFixed(1)} kHz` : ''}`]);
  });
  if (a.subCount) rows.push(['Subtitles / other', `${a.subCount} track${a.subCount > 1 ? 's' : ''} (will be dropped — the PS5 ignores subtitles from USB)`]);
  els.fileDetails.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // Verdict
  const vEl = els.ps5Verdict;
  vEl.hidden = false;
  const looksLikeVideoContainer = /\.(mkv|mp4|m4v|mov|ts|mts|m2ts|webm|ogv|avi|wmv|flv|vob|dv|mxf)$/i.test(a.file?.name || '');
  const formatLabel = (a.format && typeof a.format === 'object') ? (a.format.name || a.format.shortName || 'file') : (a.format ? String(a.format) : 'file');
  const noReadableVideo = !a.vinfo && a.videoStatus === 'none' && looksLikeVideoContainer;
  if (noReadableVideo) {
    vEl.className = 'verdict bad';
    vEl.innerHTML = `<b>🚫 No readable video track in this ${formatLabel}</b> The video codec is likely <strong>MPEG-2, VC-1 or Xvid</strong> — formats browsers cannot decode in-page. Converting would produce an <strong>audio-only MP4 with no video at all</strong>. To keep the picture, remux first outside the browser (e.g. ffmpeg <code>-c:v copy</code> / MKVToolNix), then drop that file here.`;
  } else if (a.videoStatus === 'none') {
    vEl.className = 'verdict ok';
    vEl.innerHTML = '<b>🎵 Audio-only file</b> Will be converted to AAC audio inside an MP4. (For PS5 music playback, MP3/FLAC/AAC audio files are the ones the Media Gallery lists.)';
  } else if (a.videoStatus === 'official' && a.audioOk) {
    vEl.className = 'verdict ok';
    vEl.innerHTML = '<b>✅ PS5-official streams inside!</b> Video is H.264 High Profile and audio is AAC — exactly Sony’s listed combination. Turbo remux can copy everything <strong>bit-for-bit</strong>: zero quality loss, speed limited only by your disk.';
  } else if (a.videoStatus === 'official' && !a.audioOk) {
    vEl.className = 'verdict ok';
    vEl.innerHTML = '<b>✅ Video is PS5-official (H.264)</b> Some audio track(s) aren’t AAC — Turbo remux copies the video untouched and re-encodes just the audio to AAC-LC (fast: audio-only work).';
  } else if (a.videoStatus === 'community') {
    vEl.className = 'verdict warn';
    const audioNote = a.audioOk ? '' : ' Non-AAC audio (such as E-AC-3) will still be transcoded to AAC-LC.';
    vEl.innerHTML = `<b>⚠️ Video is HEVC/H.265</b> HEVC MP4s are widely reported to play on PS5 (including 4K HDR) and QuickTime on Mac, but Sony doesn’t officially list HEVC for USB video. <strong>Turbo remux copies the video losslessly.</strong>${audioNote} If your PS5 refuses this HEVC file, use <em>PS5-proof</em> to rebuild the video as H.264; a full-length re-encode will take much longer.`;
  } else if (a.vinfo?.codec === 'av1') {
    const canProof = a.vinfo.browserCanDecode && a.vinfo.browserCanEncodeAvc;
    if (!canProof) {
      const missing = [];
      if (!a.vinfo.browserCanDecode) missing.push('an AV1 decoder for this stream');
      if (!a.vinfo.browserCanEncodeAvc) missing.push(`an H.264 encoder at ${a.vinfo.dw}×${a.vinfo.dh}`);
      vEl.className = 'verdict warn';
      vEl.innerHTML = `<b>🚫 AV1 video is not in Sony’s listed PS5 USB profile.</b> This browser did not report ${missing.join(' or ')}; Turbo is selected so you can still make an MP4, but it keeps AV1 and is <strong>not PS5-safe</strong>; Mac playback also depends on AV1 support. Opus audio will be rebuilt as AAC-LC. PS5-proof requires a full AV1-to-H.264 transcode on a browser/device with both codecs; for a two-hour 4K file, it is not expected to meet the under-one-minute goal.`;
    } else {
      vEl.className = 'verdict bad';
      vEl.innerHTML = '<b>🚫 AV1 video is not in Sony’s listed PS5 USB profile.</b> This browser reports AV1 decode and H.264 encode support at the source size, so <em>PS5-proof</em> is selected. The check is not a guarantee that a full 4K transcode will complete; expect far longer than a remux. Turbo can make an MP4 faster, but it retains AV1, is not PS5-safe, and Mac playback depends on AV1 support.';
    }
  } else {
    const why = a.vinfo ? `${codecLabel(a.vinfo.codec)}${a.vinfo.param ? ` (${a.vinfo.param})` : ''}` : 'This video codec';
    vEl.className = 'verdict bad';
    vEl.innerHTML = `<b>🚫 ${why} is outside the listed PS5 USB video profile</b> <em>PS5-proof</em> mode is selected to re-encode it to H.264. This is a full video transcode, not a quick remux; the time depends on your Mac and can be far longer than playback. Choose Turbo only if keeping the original video codec is acceptable.`;
  }
  // QuickTime (.mov) sources: the engine rebuilds even AAC audio as AAC-LC —
  // video is still copied bit-for-bit and A/V timing is untouched. Say so
  // up front instead of letting it pass silently.
  const movSource = /\.(mov|qt)$/i.test(a.file?.name || '') && (a.ainfos?.length || 0) > 0 && !(!a.vinfo && a.videoStatus === 'none' && looksLikeVideoContainer);
  if (movSource && vEl) {
    vEl.innerHTML += '<div class="tiny" style="margin-top:8px;opacity:.95">ℹ️ <strong>QuickTime (.mov) source:</strong> the in-browser engine rebuilds the audio as AAC-LC (the picture is still copied bit-for-bit and A/V timing stays locked). For a bit-exact audio remux, remux the .mov to .mp4 first and drop that here instead.</div>';
  }
  updatePlan();
  updateEstimate();
  renderAudioTracks();
  renderCover();
  maybeAutoCover();
  // Stutter guard: very high bitrate videos can stutter in the PS5 Media Gallery.
  if (a.vinfo && a.duration) {
    const vbps = estimateVideoBitrate(a.file.size, a.duration, a.ainfos);
    if (stutterRisk(vbps, a.vinfo.dh, a.vinfo.fps) === 'high') {
      const mbps = (vbps / 1e6).toFixed(0);
      els.modeNote.innerHTML += `<br><span style="color:var(--warn,#fbbf24)">⚠️ Video bitrate ≈ <strong>${mbps} Mbps</strong> is very high — the PS5 Media Gallery can stutter or buffer on files like this. The 🪶 preset (or Compress) caps it for smooth playback.</span>`;
    }
  }
}

/* ================================================================
   Cover art (movie posters / album artwork)
   ----------------------------------------------------------------
   The title is parsed from the filename (parseMovieTitle), then a
   poster is looked up from iTunes Search / Wikipedia (CORS-safe, no
   API key) and embedded into the MP4 'covr' atom at mux time — so it
   works on every output path, including streaming straight to disk.
   Privacy: only the parsed title is sent; the media file never is.
   ================================================================ */
const AUTO_COVER_KEY = 'nc_autoCover';

function autoCoverEnabled() {
  try { return localStorage.getItem(AUTO_COVER_KEY) !== 'off'; } catch { return true; }
}
function setAutoCover(on) {
  try { localStorage.setItem(AUTO_COVER_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

// Simplify the saved file name to just the movie title + year
// ("Avengers.Endgame.2019…-[YTS.MX].mkv" → "Avengers Endgame (2019).mp4").
// Default ON; persists across sessions.
const CLEAN_NAME_KEY = 'nc_cleanName';

function cleanNameEnabled() {
  try { return localStorage.getItem(CLEAN_NAME_KEY) !== 'off'; } catch { return true; }
}
function setCleanName(on) {
  try { localStorage.setItem(CLEAN_NAME_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

function renderCover() {
  const strip = els.coverStrip;
  if (!strip) return;
  const has = !!state.coverImage;
  strip.hidden = !state.analysis;
  els.coverTitle.textContent = state.parsedTitle?.title || '';
  const bytes = state.coverImage?.data?.length || 0;
  const srcLabel = state.coverImage?.source === 'source' ? 'from the source file' : state.coverImage?.source;
  els.coverStatus.textContent = has
    ? `${state.coverImage.label || 'image'} · ${srcLabel} · ${fmtBytes(bytes)} — embedded as MP4 cover art`
    : (state.parsedTitle?.query ? `looking up “${state.parsedTitle.query}”… will embed as cover art` : 'optional — embedded into the MP4 (covr atom)');
  if (has) {
    try {
      const blob = new Blob([state.coverImage.data], { type: state.coverImage.mimeType });
      els.coverThumb.src = URL.createObjectURL(blob);
      els.coverThumb.hidden = false;
      els.coverThumb.onerror = () => { els.coverThumb.hidden = true; };
    } catch { /* ignore preview failure */ }
  } else {
    els.coverThumb.removeAttribute('src');
    els.coverThumb.hidden = true;
  }
  els.coverThumb.alt = has ? 'Cover art preview' : 'No cover art attached';
  els.coverRemoveBtn.hidden = !has;
  els.coverFindBtn.disabled = state.coverBusy;
  els.coverFindBtn.textContent = state.coverBusy ? '🔎 Searching…' : '🔎 Find cover online';
}

async function findCoverOnline() {
  if (!state.parsedTitle?.title || state.coverBusy) return null;
  state.coverBusy = true;
  renderCover();
  try {
    const isAudio = !state.analysis?.vinfo;
    const res = await findCover(state.parsedTitle, { fetchImpl: fetch.bind(globalThis), isAudio });
    if (res.cover) {
      state.coverImage = res.cover;
      if (DEBUG) log(`[cover] found via ${res.cover.source}: ${res.cover.label} (${fmtBytes(res.cover.data.length)})`);
    } else {
      if (DEBUG) log(`[cover] ${res.error}`);
      // No poster found online — fall back to a real frame from the movie.
      if (state.analysis?.vinfo) await grabFrameCover();
    }
    // Show alternative posters when more than one candidate exists.
    if (state.lastCandidates.length === 0) showCoverCandidates(state.parsedTitle);
    return res;
  } catch (e) {
    if (DEBUG) log(`[cover] lookup failed: ${e?.message || e}`);
    if (state.analysis?.vinfo) await grabFrameCover();
    return { cover: null, candidates: [], error: String(e?.message || e) };
  } finally {
    state.coverBusy = false;
    renderCover();
  }
}

async function maybeAutoCover() {
  if (!state.parsedTitle?.title || state.autoCoverTried || state.coverImage) return;
  state.autoCoverTried = true;
  if (!autoCoverEnabled()) return;
  if (DEBUG) log(`[cover] auto lookup for “${state.parsedTitle.query}”`);
  await findCoverOnline();
}

function attachCoverFile(file) {
  if (!file) return;
  file.arrayBuffer().then((buf) => {
    let data = new Uint8Array(buf);
    let mime = detectImageMime(data);
    if (!mime && /image\/webp/i.test(file.type)) {
      // convert webp → jpeg via canvas so the MP4 covr atom stays compatible
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = Math.min(img.naturalWidth, 1000);
        c.height = Math.round(c.width * img.naturalHeight / img.naturalWidth);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => {
          b.arrayBuffer().then((jb) => {
            state.coverImage = { data: new Uint8Array(jb), mimeType: 'image/jpeg', source: 'manual', label: file.name };
            renderCover();
          });
        }, 'image/jpeg', 0.92);
      };
      img.src = URL.createObjectURL(file);
      return;
    }
    if (!mime) { showError(`“${file.name}” is not a JPEG or PNG image — cover art needs one of those (or WebP, which I convert automatically).`); return; }
    state.coverImage = { data, mimeType: mime, source: 'manual', label: file.name };
    if (DEBUG) log(`[cover] attached ${file.name} (${fmtBytes(data.length)})`);
    renderCover();
  });
}

function wireCoverUI() {
  if (!els.coverStrip) return;
  els.coverFindBtn.addEventListener('click', () => findCoverOnline());
  els.coverAttachBtn.addEventListener('click', () => els.coverInput.click());
  els.candSearchGo?.addEventListener('click', () => showCoverCandidates(state.parsedTitle, els.candSearchInput?.value));
  els.candSearchInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') showCoverCandidates(state.parsedTitle, e.target.value); });
  els.coverInput.addEventListener('change', () => { attachCoverFile(els.coverInput.files[0]); els.coverInput.value = ''; });
  els.coverRemoveBtn.addEventListener('click', () => { state.coverImage = null; state.skipSourceCover = true; clearCandidateGrid(); renderCover(); });
  // Editable title: fix a mis-parsed name, then re-search covers manually.
  const titleSpan = els.coverTitle;
  const titleInput = document.createElement('input');
  titleInput.id = 'coverTitle';
  titleInput.type = 'text';
  titleInput.style.cssText = 'background:rgba(4,8,24,.8); border:1px solid var(--line); border-radius:8px; color:var(--text); font:inherit; padding:4px 8px; width:min(240px,60vw)';
  titleInput.addEventListener('change', () => {
    if (!state.parsedTitle) state.parsedTitle = { title: '', year: null, query: '', cleaned: '' };
    state.parsedTitle.title = titleInput.value.trim();
    state.parsedTitle.query = state.parsedTitle.year ? `${state.parsedTitle.title} ${state.parsedTitle.year}` : state.parsedTitle.title;
    renderCover();
  });
  titleSpan.replaceWith(titleInput);
  els.coverTitle = titleInput;
  // tiny auto-lookup toggle lives in the strip's info line
  const toggle = document.createElement('label');
  toggle.className = 'tiny muted';
  toggle.style.cssText = 'display:inline-flex;gap:6px;align-items:center;margin-left:8px;cursor:pointer';
  toggle.innerHTML = `<input type="checkbox" id="autoCoverChk" ${autoCoverEnabled() ? 'checked' : ''}> auto-find`;
  els.coverTitle.after(toggle);
  toggle.querySelector('#autoCoverChk').addEventListener('change', (e) => setAutoCover(e.target.checked));
}

/** Conversion tags: keep the source's tags, add parsed title + cover image. */
function buildConversionTags() {
  return (inputTags) => {
    const tags = { ...(inputTags || {}) };
    const title = state.parsedTitle?.title;
    if (title) tags.title = title;
    // Cover preservation rules:
    //   explicit pick/find/frame/source cover → [chosen] (mediabunny writes only coverFront)
    //   else source-embedded images carried in the MKV/MP4 → preserved with kind coerced
    //   else user removed the cover → no covr written
    const img = state.coverImage || null;
    const carried = inputTags?.images || [];
    const merged = mergeCoverImages({ carried, chosen: img, skip: state.skipSourceCover });
    if (merged.length) tags.images = merged; else delete tags.images;
    return tags;
  };
}

/* ---------------- modes ---------------- */
const MODE_TEXT = {
  turbo: '<strong>🚀 Turbo remux:</strong> the MP4 is repacked from the original streams with <em>zero re-encoding of video</em>. AAC audio is copied; other audio (including AC-3/E-AC-3/Opus) is rebuilt as AAC-LC. This is the fastest option and can approach a minute on fast storage when little media needs transcoding, but converting a full-length audio track or moving several GB may take longer.',
  proof: '<strong>🛡️ PS5-proof:</strong> output uses Sony’s listed USB combination — H.264 High Profile video + AAC-LC audio in MP4. Compliant H.264 video is copied untouched; other video must be encoded frame-by-frame. A 2h25 movie cannot realistically be re-encoded in under a minute; AV1 sources also need browser AV1 decoding. Actual time depends on your Mac. HDR becomes SDR in this mode.',
  compress: '<strong>🗜️ Compress:</strong> video and audio are re-encoded to target size/quality. This takes real encode time, typically much longer than a remux; speed depends on the browser, codecs, and Mac hardware.',
  audio: '<strong>🎵 Extract audio:</strong> the video track is dropped and every enabled audio track is rebuilt as AAC inside an audio-only MP4 (<code>.m4a</code>) — great for podcasts, soundtracks and demos. Channel layouts (5.1/7.1) are preserved where possible.',
};

const MODE_LABEL = { turbo: 'Turbo remux', proof: 'PS5-proof', compress: 'Compress', audio: 'Extract audio' };

function setMode(mode) {
  state.mode = mode;
  updateOutNamePreview();
  for (const b of els.modeRow.querySelectorAll('.mode-btn')) b.classList.toggle('active', b.dataset.mode === mode);
  els.compressOpts.hidden = mode !== 'compress';
  els.modeNote.innerHTML = MODE_TEXT[mode];
  // Rotation controls matter only when the video gets re-encoded.
  if (els.adjRow) els.adjRow.hidden = !(state.analysis?.vinfo && mode !== 'turbo' && mode !== 'audio');
  if (mode === 'proof' && state.canAvc === false) {
    els.modeNote.innerHTML += '<br><span style="color:var(--err)">⚠️ This browser can’t encode H.264 with WebCodecs. Re-encode modes need a compatible browser and hardware encoder; Turbo can still copy compatible video.</span>';
  }
  const av1 = state.analysis?.vinfo?.codec === 'av1' ? state.analysis.vinfo : null;
  if (mode === 'proof' && av1) {
    const unsupported = [];
    if (!av1.browserCanDecode) unsupported.push('AV1 decoding');
    if (!av1.browserCanEncodeAvc) unsupported.push(`H.264 encoding at ${av1.dw}×${av1.dh}`);
    if (unsupported.length) {
      els.modeNote.innerHTML += `<br><span style="color:var(--err)">⚠️ Browser capability check did not report ${unsupported.join(' or ')}. PS5-proof may fail; Turbo preserves AV1 and is not PS5-safe.</span>`;
    }
  }
  updatePlan();
  updateEstimate();
  updateConvertEnabled();
}
for (const b of els.modeRow.querySelectorAll('.mode-btn')) b.addEventListener('click', () => setMode(b.dataset.mode));

function planFor(mode) {
  const a = state.analysis;
  if (!a) return null;
  const plan = { video: null, audio: [], subs: a.subCount ? 'drop' : null };
  const needAudioRe = a.ainfos.some((x) => x.codec !== 'aac');
  if (mode === 'turbo') {
    plan.video = a.vinfo ? { action: 'copy', label: a.videoStatus === 'incompatible' ? 'copy (⚠ won’t play on PS5!)' : 'copy — lossless' } : null;
    for (const au of a.ainfos) plan.audio.push(au.codec === 'aac' ? { action: 'copy', label: 'copy — lossless' } : { action: 'reencode', label: `re-encode → AAC-LC` });
  } else if (mode === 'proof') {
    if (a.vinfo) {
      const copyable = a.videoStatus === 'official';
      plan.video = copyable ? { action: 'copy', label: 'copy — lossless (already H.264 High)' } : { action: 'reencode', label: 're-encode → H.264 High + AAC (hardware)' };
    }
    for (const au of a.ainfos) plan.audio.push(au.codec === 'aac' ? { action: 'copy', label: 'copy — lossless' } : { action: 'reencode', label: 're-encode → AAC-LC' });
  } else {
    const c = compressPlan();
    if (a.vinfo) plan.video = { action: 'reencode', label: `re-encode → ${c.codec === 'hevc' ? 'HEVC' : 'H.264'} ${c.h ? `· ≤${c.h}p` : ''} · ${els.optQuality.selectedOptions[0].textContent.split(' —')[0].toLowerCase()}` };
    for (const au of a.ainfos) plan.audio.push({ action: 'reencode', label: `re-encode → AAC ${Math.round(c.abr / 1000)}k` });
  }
  return plan;
}

function updatePlan() {
  const a = state.analysis, plan = planFor(state.mode);
  if (!a || !plan) return;
  const pill = (p) => p.action === 'copy' ? `<span class="pill copy">copy</span>${p.label.replace('copy — ', '').replace('copy ', '')}` : p.action === 'reencode' ? `<span class="pill re">re-encode</span>${p.label.replace('re-encode → ', '→ ')}` : '';
  const items = [];
  if (a.vinfo && plan.video) items.push(`<li>🎬 <strong>Video</strong> — ${codecLabel(a.vinfo.codec)} ${a.vinfo.dw}×${a.vinfo.dh} · ${fmtFps(a.vinfo.fps)} &nbsp; ${pill(plan.video)}</li>`);
  a.ainfos.forEach((au, i) => {
    if (!plan.audio[i]) return;
    items.push(`<li>🔊 <strong>Audio ${i + 1}</strong>${au.lang && au.lang !== 'und' ? ` (${au.lang})` : ''} — ${codecLabel(au.codec)}${au.channels ? ` ${au.channels}ch` : ''} &nbsp; ${pill(plan.audio[i])}</li>`);
  });
  if (plan.subs) items.push(`<li>💬 <strong>Subtitles</strong> — ${a.subCount} track(s) &nbsp; <span class="pill drop">dropped</span> PS5 ignores embedded subtitles</li>`);
  const existing = $('planList');
  if (existing) existing.remove();
  const ul = document.createElement('ul');
  ul.className = 'tracklist'; ul.id = 'planList';
  ul.innerHTML = items.join('');
  els.modeNote.appendChild(ul);
}

function compressPlan() {
  // Delegates to the pure, unit-tested version in engine-logic.js so the runtime
  // estimate always matches what the test agents assert.
  return pureCompressPlan(
    {
      resCap: parseInt(els.optRes.value, 10) || 0,
      quality: els.optQuality.value,
      codecPref: els.optCodec.value,
      fpsCap: parseInt(els.optFps.value, 10) || 0,
      canHevc: state.canHevc !== false,
    },
    state.analysis,
  );
}

function updateEstimate() {
  if (state.mode !== 'compress' || !state.analysis) { els.estLine.hidden = true; return; }
  els.estLine.hidden = false;
  const c = compressPlan();
  const dur = state.analysis.duration;
  if (dur == null) { els.estLine.innerHTML = 'Estimated output size: <b>unknown until conversion</b> (stream duration not readable)'; return; }
  const est = (dur * (c.vbr + c.abr)) / 8 * 1.04;
  const pct = ((est / state.analysis.file.size) * 100).toFixed(0);
  els.estLine.innerHTML = `Estimated output: <b>≈ ${fmtBytes(est)}</b> (${pct}% of the original ${fmtBytes(state.analysis.file.size)}) · video ≈ ${Math.round(c.vbr / 1e6 * 10) / 10} Mbps ${c.codec === 'hevc' ? 'HEVC' : 'H.264'}${c.h ? ` · ≤${c.h}p` : ''} · audio ${Math.round(c.abr / 1000)}k AAC`;
}
for (const s of [els.optRes, els.optQuality, els.optCodec, els.optFps]) s.addEventListener('change', () => { updatePlan(); updateEstimate(); });

/* ---------------- output destination ---------------- */
function outModeFromUI() {
  state.outMode = $('outDownload').checked ? 'download' : 'disk';
  els.diskSetup.hidden = state.outMode !== 'disk';
  els.dlSetup.hidden = state.outMode !== 'download';
}
document.querySelectorAll('input[name="outMode"]').forEach((r) => r.addEventListener('change', outModeFromUI));
if (els.cleanNameChk) {
  els.cleanNameChk.checked = cleanNameEnabled();
  els.cleanNameChk.addEventListener('change', (e) => { setCleanName(e.target.checked); updateOutNamePreview(); });
}

if (!hasSavePicker) {
  $('outDisk').disabled = true;
  $('outDisk').closest('.radio-card').querySelector('.d').textContent = 'This browser does not expose a picker for saving to an arbitrary folder. Use Browser download below; NebulaConvert will stream through temporary site storage (OPFS) when available, then hand the MP4 to Downloads.';
  $('outDownload').checked = true;
}
outModeFromUI();

function suggestedName() {
  if (!state.file) return 'output.mp4';
  const base = state.file.name.replace(/\.[^.]+$/, '');
  const ext = (state.file.name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
  if (cleanNameEnabled()) return cleanOutputName(state.file.name, state.mode === 'audio' ? 'audio' : state.mode);
  if (state.mode === 'audio') return `${base}.m4a`;
  return ext === 'mp4' ? `${base}-converted.mp4` : `${base}.mp4`;
}

// Live preview of the resolved output name next to the toggle, so the user
// always sees exactly what the file will be called before converting — and can
// immediately spot (and fix) a disabled simplify checkbox.
function updateOutNamePreview() {
  if (!els.outNamePreview) return;
  if (state.batchMode && state.queue.length) {
    els.outNamePreviewName.textContent = `${cleanNameEnabled() ? cleanOutputName(state.queue[0].name, state.mode) : batchOutputName(state.queue[0].name, state.mode)}  (+ ${state.queue.length - 1} more — each named the same way)`;
    els.outNamePreview.hidden = false;
    return;
  }
  if (!state.file) { els.outNamePreview.hidden = true; return; }
  els.outNamePreviewName.textContent = suggestedName();
  els.outNamePreview.hidden = false;
}

// Safari does not expose a picker for an arbitrary user-selected destination. Use
// the Origin Private File System as a disk-backed staging area, then hand Safari
// a File object for its normal Downloads flow. Newer Safari has async createWritable;
// older versions can write through a synchronous access handle in a dedicated worker.
async function createOpfsOutput() {
  const storage = navigator.storage;
  if (typeof storage?.getDirectory !== 'function') return null;

  const root = await storage.getDirectory();
  const token = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const name = `nebulaconvert-${token}.mp4`;
  const handle = await root.getFileHandle(name, { create: true });

  if (typeof handle.createWritable === 'function') {
    const nativeStream = await handle.createWritable({ keepExistingData: false });
    const writer = nativeStream.getWriter();
    let closed = false;
    const writable = new WritableStream({
      write: (chunk) => writer.write(chunk),
      close: async () => { await writer.close(); closed = true; },
      abort: async (reason) => { try { await writer.abort(reason); } finally { closed = true; } },
    }, { highWaterMark: 1 });
    return {
      kind: 'opfs', name, handle, root, writable,
      abort: async () => {
        if (!closed) { try { await writer.abort(); } catch { /* ignore */ } }
        try { await root.removeEntry(name); } catch { /* ignore */ }
      },
      cleanup: async () => { try { await root.removeEntry(name); } catch { /* ignore */ } },
    };
  }

  if (typeof Worker !== 'function') {
    try { await root.removeEntry(name); } catch { /* ignore */ }
    return null;
  }

  const workerCode = `
    let root = null, access = null, path = null;
    self.onmessage = async (event) => {
      const m = event.data;
      try {
        if (m.type === 'init') {
          root = await navigator.storage.getDirectory();
          path = m.name;
          const file = await root.getFileHandle(path, { create: true });
          access = await file.createSyncAccessHandle();
          access.truncate(0);
          self.postMessage({ id: m.id, ok: true });
        } else if (m.type === 'write') {
          if (!access) throw new Error('Temporary OPFS file is not open.');
          const bytes = new Uint8Array(m.buffer);
          let offset = 0;
          while (offset < bytes.byteLength) {
            const count = access.write(bytes.subarray(offset), { at: m.position + offset });
            if (!count) throw new Error('Could not write to temporary browser storage.');
            offset += count;
          }
          self.postMessage({ id: m.id, ok: true });
        } else if (m.type === 'close') {
          if (access) { access.flush(); access.close(); access = null; }
          self.postMessage({ id: m.id, ok: true });
        } else if (m.type === 'abort') {
          if (access) { access.close(); access = null; }
          if (root && path) { try { await root.removeEntry(path); } catch { /* already removed */ } }
          self.postMessage({ id: m.id, ok: true });
        }
      } catch (error) {
        self.postMessage({ id: m.id, error: error && error.message ? error.message : String(error) });
      }
    };
  `;
  const workerUrl = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
  const worker = new Worker(workerUrl);
  let nextId = 0;
  let workerClosed = false;
  const pending = new Map();
  const request = (type, payload = {}, transfer = []) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    try { worker.postMessage({ id, type, ...payload }, transfer); }
    catch (error) { pending.delete(id); reject(error); }
  });
  worker.onmessage = (event) => {
    const { id, error } = event.data || {};
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    error ? job.reject(new Error(error)) : job.resolve();
  };
  worker.onerror = (event) => {
    const error = new Error(event.message || 'Temporary-storage worker failed.');
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  };
  const stopWorker = () => {
    if (workerClosed) return;
    workerClosed = true;
    worker.terminate();
    URL.revokeObjectURL(workerUrl);
  };

  try {
    await request('init', { name });
  } catch (error) {
    stopWorker();
    try { await root.removeEntry(name); } catch { /* ignore */ }
    throw error;
  }

  const writable = new WritableStream({
    write: (chunk) => {
      if (chunk?.type !== 'write' || !chunk.data || !Number.isFinite(chunk.position)) {
        throw new TypeError('Unexpected MP4 output chunk.');
      }
      const copy = chunk.data.slice();
      return request('write', { position: chunk.position, buffer: copy.buffer }, [copy.buffer]);
    },
    close: async () => { await request('close'); stopWorker(); },
    abort: async () => { try { await request('abort'); } finally { stopWorker(); } },
  }, { highWaterMark: 1 });

  return {
    kind: 'opfs', name, handle, root, writable,
    abort: async () => {
      if (!workerClosed) { try { await request('abort'); } catch { /* ignore */ } stopWorker(); }
      try { await root.removeEntry(name); } catch { /* ignore */ }
    },
    cleanup: async () => { try { await root.removeEntry(name); } catch { /* ignore */ } },
  };
}

async function cleanupStaleOpfsFiles() {
  if (typeof navigator.storage?.getDirectory !== 'function') return;
  try {
    const root = await navigator.storage.getDirectory();
    const staleBefore = Date.now() - 60 * 60 * 1000;
    for await (const [name, handle] of root.entries()) {
      if (!name.startsWith('nebulaconvert-') || handle.kind !== 'file') continue;
      try {
        const file = await handle.getFile();
        if (file.lastModified < staleBefore) await root.removeEntry(name);
      } catch { /* ignore an entry that is still open/in use */ }
    }
  } catch { /* OPFS cleanup is best-effort */ }
}
void cleanupStaleOpfsFiles();

els.chooseFileBtn.addEventListener('click', async () => {
  try {
    state.handle = await window.showSaveFilePicker({
      suggestedName: suggestedName(),
      types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
    });
    els.chosenPath.textContent = `✔ writing to “${state.handle.name}”`;
    updateConvertEnabled();
  } catch (err) {
    if (err?.name !== 'AbortError') showError(`Couldn’t open the save dialog: ${err?.message || err}. You can still use “Browser download” mode.`);
  }
});

function updateConvertEnabled() {
  els.convertBtn.disabled = !state.file || !state.analysis || state.converting;
}

/* ---------------- conversion ---------------- */
const DEBUG = new URLSearchParams(location.search).has('debug');

// Rotation/flip fixer — only meaningful when re-encoding (baked into pixels).
function applyRotationTo(video) {
  const val = els.optRotate?.value || 'auto';
  if (val !== 'auto') video.rotation = Number(val);
  if (els.optFlip?.checked) video.flip = true;
}

// Lossless trim (Conversion trim copies packets when it can).
function buildTrimOptions() {
  if (!state.analysis) return undefined;
  const t = clampTrim(els.trimStart?.value, els.trimEnd?.value, state.analysis.duration);
  return t ? { start: t.start, end: t.end } : undefined;
}

function buildTrackOptions() {
  const a = state.analysis;
  const mode = state.mode;
  const hasVideo = !!a.vinfo;

  // Per-track audio policy: AAC tracks get EMPTY options (pure copy — no accidental
  // re-encode); anything else (AC-3/E-AC-3, DTS, FLAC, Opus…) is rebuilt as AAC-LC.
  // Uses audioPolicyFor() from engine-logic so the channel LAYOUT is kept RICH
  // (5.1 / 7.1 preserved) and the bitrate scales with channel count, instead of
  // silently downmixing everything to stereo.
  const aacAudioPolicy = async (track, n) => {
    // Track chooser: unchecked audio tracks are discarded. The engine hands us
    // `n` as a 1-based audio track number (verified against the vendored
    // build); our UI checkboxes are 0-based, so shift by one.
    if (state.enabledAudioTracks && !state.enabledAudioTracks.has(n - 1)) return { discard: true };
    let codec = null, ch = 2;
    try { codec = await track.getCodec(); } catch { /* default */ }
    try { ch = await track.getNumberOfChannels(); } catch { /* default */ }
    const plan = audioPolicyFor({ codec, channels: ch });
    if (plan.action === 'copy') return {}; // copy bit-for-bit
    const opts = { codec: 'aac', quality: new MB.Quality({ bitrate: plan.bitrate }) };
    if (plan.channels > 2 && plan.channels <= 8) opts.numberOfChannels = plan.channels;
    return opts;
  };

  // Audio-only source → produce a valid audio-only MP4 (plays in QuickTime /
  // Media Gallery). No video track is added.
  if (!hasVideo || mode === 'audio') {
    if (DEBUG) log(mode === 'audio' && hasVideo ? 'Audio-extract mode — video track discarded.' : 'Audio-only source detected — producing an audio-only MP4 (no video track).');
    return { audio: aacAudioPolicy };
  }

  if (mode === 'turbo') {
    // video: copy as-is (no options → mediabunny copies when the MP4 supports it — it supports all)
    return { video: {}, audio: aacAudioPolicy };
  }
  if (mode === 'proof') {
    const video = {};
    if (a.videoStatus !== 'official') {
      video.codec = 'avc';
      video.forceTranscode = true;
      video.quality = new MB.Quality('very-high');
      video.hardwareAcceleration = state.hwEncode ? 'prefer-hardware' : 'no-preference';
      const cap = cap4kHeight(a.vinfo); // keep 4K within PS5's 4096×2160 envelope
      if (cap) video.height = cap;
    }
    applyRotationTo(video);
    return { video, audio: aacAudioPolicy };
  }
  // compress: always re-encode both
  const c = compressPlan();
  const video = {
    codec: c.codec,
    forceTranscode: true,
    quality: new MB.Quality({ bitrate: Math.round(c.vbr), bitrateMode: 'variable' }),
    hardwareAcceleration: state.hwEncode ? 'prefer-hardware' : 'no-preference',
  };
  applyRotationTo(video);
  if (c.h) video.height = c.h;
  if (c.fps) video.frameRate = c.fps;
  const audio = {
    codec: 'aac',
    forceTranscode: true,
    quality: new MB.Quality({ bitrate: c.abr }),
  };
  if ((a.ainfos[0]?.channels || 2) > 6) audio.numberOfChannels = 6;
  return { video, audio };
}

els.convertBtn.addEventListener('click', () => {
  if (state.batchMode && state.queue.length) { convertQueue(); return; }
  startConversion();
});

/* ---------------- wake lock (screen stays on while converting) ---------------- */
async function acquireWakeLock() {
  try {
    if ('wakeLock' in navigator && navigator.wakeLock?.request) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
    }
  } catch { /* wake lock is optional */ }
}
function releaseWakeLock() {
  try { state.wakeLock?.release?.(); } catch { /* already gone */ }
  state.wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.converting && !state.wakeLock) acquireWakeLock();
});

/* ---------------- per-file conversion used by the batch queue ---------------- */
async function convertOne(file, dirHandle) {
  resetAnalysis();
  els.progressCard.hidden = false;
  state.file = file;
  await analyze(file, { throwErrors: true });
  if (!state.analysis) throw new Error('analysis failed');
  els.progressCard.hidden = false;
  state.autoCoverTried = true; // skip network lookups inside batch (keep it fast)
  state.enabledAudioTracks = null;
  renderAudioTracks();
  renderCover();

  const mode = state.mode;
  const outName = cleanNameEnabled() ? cleanOutputName(file.name, mode) : batchOutputName(file.name, mode);

  await ensureAudioFallbacks();
  let writable = null;
  if (dirHandle) {
    const fh = await dirHandle.getFileHandle(outName, { create: true });
    writable = await fh.createWritable();
  } else if (state.outMode === 'disk' && hasSavePicker) {
    state.handle = await window.showSaveFilePicker({
      suggestedName: outName,
      types: [{ description: mode === 'audio' ? 'M4A audio' : 'MP4 video', accept: { 'video/mp4': ['.mp4', '.m4a'] } }],
    });
    writable = await state.handle.createWritable();
  }

  const target = writable ? new MB.StreamTarget(writable, { chunked: true }) : new MB.BufferTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target });
  const trackOpts = buildTrackOptions();
  const initOpts = { input: state.input, output, showWarnings: false, tags: buildConversionTags() };
  if (trackOpts.video) initOpts.video = trackOpts.video;
  else if (mode === 'audio') initOpts.video = { discard: true };
  if (trackOpts.audio) initOpts.audio = trackOpts.audio;
  const trim = buildTrimOptions();
  if (trim) initOpts.trim = trim;

  const conversion = await MB.Conversion.init(initOpts);
  if (!conversion.isValid) throw new Error('no compatible tracks for this output');
  state.converting = true; state.cancelRequested = false;
  state.bytesWritten = 0; state.maxProgress = 0; state.conversion = conversion;
  els.cancelBtn.disabled = false; els.convertBtn.disabled = true;
  await acquireWakeLock();

  const t0 = performance.now();
  conversion.onProgress = (p) => {
    if (!p) return;
    state.maxProgress = Math.max(state.maxProgress, p);
    els.progressBar.style.width = (p * 100).toFixed(1) + '%';
    els.progressPct.textContent = (p * 100).toFixed(1) + '%';
  };
  try {
    await conversion.execute();
    if (writable) {
      // StreamTarget closed the writable on finalize; nothing else to do.
    } else {
      const outSize = target.buffer?.byteLength || 0;
      const blobUrl = URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }));
      triggerDownload(blobUrl, outName);
      pushHistory(outName, outSize, performance.now() - t0, mode);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    }
    if (writable) pushHistory(outName, file.size, performance.now() - t0, mode);
  } finally {
    state.converting = false; state.conversion = null;
    els.cancelBtn.disabled = true; els.convertBtn.disabled = false;
    releaseWakeLock();
    try { state.input?.dispose?.(); } catch { /* */ }
    state.input = null;
    lastBytes = null;
  }
}

/* ---------------- conversion history (local only) ---------------- */
const HISTORY_KEY = 'nc_history';
function pushHistory(name, size, ms, mode) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { /* fresh */ }
  list.unshift({ name, size, ms: Math.round(ms), mode, at: Date.now() });
  list = list.slice(0, 10);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  renderHistory();
}
function renderHistory() {
  if (!els.historyList) return;
  let list = [];
  try { list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { /* fresh */ }
  if (!list.length) { els.historyList.innerHTML = '<p class="tiny muted">Nothing yet.</p>'; return; }
  els.historyList.innerHTML = list.map((h) => {
    const d = new Date(h.at).toLocaleString();
    return `<div class="queue-item"><span>${h.name}</span><span class="st muted">${fmtBytes(h.size)} · ${MODE_LABEL[h.mode] || h.mode} · ${d}</span></div>`;
  }).join('');
}

/* ---------------- preset chips ---------------- */
function renderPresets() {
  if (!els.presetRow) return;
  els.presetRow.innerHTML = PRESETS.map((p) => `<button class="chip" data-preset="${p.id}">${p.label}</button>`).join('');
  for (const btn of els.presetRow.querySelectorAll('.chip')) {
    btn.addEventListener('click', () => {
      const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
      if (!preset) return;
      applyPreset(preset);
      for (const c of els.presetRow.querySelectorAll('.chip')) c.classList.toggle('active', c === btn);
    });
  }
}
function applyPreset(preset) {
  const s = preset.settings;
  setMode(s.mode);
  if (els.optRes) els.optRes.value = String(s.res);
  if (els.optQuality) els.optQuality.value = s.quality;
  if (els.optCodec) els.optCodec.value = s.codec;
  if (els.optFps) els.optFps.value = String(s.fps);
  updatePlan(); updateEstimate();
}

/* ---------------- audio track chooser ---------------- */
function renderAudioTracks() {
  const wrap = els.audioTracks;
  if (!wrap) return;
  const ainfos = state.analysis?.ainfos || [];
  if (!ainfos.length) { wrap.hidden = true; wrap.innerHTML = ''; return; }
  if (ainfos.length === 1) { wrap.hidden = true; wrap.innerHTML = ''; return; }
  wrap.hidden = false;
  wrap.innerHTML = `<span class="tiny muted" style="width:100%">Audio tracks — uncheck the ones you don't need (saves encode time):</span>` +
    ainfos.map((au, i) => {
      const on = !state.enabledAudioTracks || state.enabledAudioTracks.has(i);
      const desc = `${codecLabel(au.codec)}${au.channels ? ` · ${au.channels} ch` : ''}${au.lang && au.lang !== 'und' ? ` · ${au.lang}` : ''}${au.name ? ` · “${au.name}”` : ''}`;
      return `<label><input type="checkbox" data-audio-idx="${i}" ${on ? 'checked' : ''}> Audio ${i + 1} — ${desc}</label>`;
    }).join('');
  for (const box of wrap.querySelectorAll('input[data-audio-idx]')) {
    box.addEventListener('change', () => {
      const idx = Number(box.dataset.audioIdx);
      if (!state.enabledAudioTracks) state.enabledAudioTracks = new Set(ainfos.map((_, i) => i));
      if (box.checked) state.enabledAudioTracks.add(idx); else state.enabledAudioTracks.delete(idx);
      if (state.enabledAudioTracks.size === ainfos.length) state.enabledAudioTracks = null;
      updateEstimate();
    });
  }
}

/* ---------------- poster candidates grid ---------------- */
function setCandStatus(msg) { if (els.candStatus) els.candStatus.textContent = msg || ''; }
function clearCandidateGrid() {
  state.lastCandidates = [];
  if (els.candGrid) { els.candGrid.hidden = true; els.candGrid.innerHTML = ''; }
  setCandStatus('');
}
async function showCoverCandidates(parsed, customQuery) {
  clearCandidateGrid();
  if (els.candSearchRow) els.candSearchRow.hidden = false;
  const isAudio = !state.analysis?.vinfo;
  const q = String(customQuery ?? parsed?.query ?? parsed?.title ?? '').trim();
  if (els.candSearchInput) els.candSearchInput.value = q;
  if (!q) { setCandStatus('Type a movie or album title to search.'); return; }
  setCandStatus(`🔍 Searching posters for “${q}”…`);
  const searchParsed = { title: parsed?.title || q, year: parsed?.year ?? null, query: q };
  const candidates = await listCoverCandidates(searchParsed, { fetchImpl: fetch.bind(globalThis), max: 12, isAudio });
  state.lastCandidates = candidates;
  if (!candidates.length || !els.candGrid) {
    setCandStatus('No posters found — try fewer words, e.g. just the title.');
    return;
  }
  els.candGrid.hidden = false;
  els.candGrid.innerHTML = candidates.map((c, i) => `<button data-cand="${i}" title="${c.label}"><img alt="${c.label}"><span>${c.source}: ${c.label}</span></button>`).join('');
  let loaded = 0, settled = 0;
  const buttons = [...els.candGrid.querySelectorAll('button[data-cand]')];
  const checkAllDone = () => {
    if (settled < buttons.length) return;
    if (!loaded) setCandStatus('Couldn’t load the poster images (the search service may be busy) — try again in a minute, or attach an image manually.');
    else setCandStatus(`Found ${loaded} poster${loaded > 1 ? 's' : ''} — click one to attach it.`);
  };
  for (const btn of buttons) {
    const cand = candidates[Number(btn.dataset.cand)];
    const img = btn.querySelector('img');
    fetchCandidateImage(cand, { fetchImpl: fetch.bind(globalThis) }).then((imgData) => {
      settled++;
      if (!imgData) { btn.remove(); checkAllDone(); return; }
      loaded++;
      cand.image = imgData;
      img.src = URL.createObjectURL(new Blob([imgData.data], { type: imgData.mimeType }));
      btn.addEventListener('click', () => {
        state.coverImage = { data: imgData.data, mimeType: imgData.mimeType, source: imgData.source, label: imgData.label };
        renderCover();
        log(`[cover] picked candidate from ${imgData.source}: ${imgData.label}`);
      });
      checkAllDone();
    });
  }
}

/* ---------------- frame-grab cover fallback ---------------- */
async function grabFrameCover() {
  if (!state.analysis?.vinfo || !state.input) return null;
  try {
    const vtrack = (await state.input.getVideoTracks())[0];
    if (!vtrack || typeof MB.CanvasSink !== 'function') return null;
    const at = Math.max(0.5, (state.analysis.duration || 10) * 0.1);
    const sink = new MB.CanvasSink(vtrack, { width: 640 });
    const wrapped = await sink.getCanvas(at);
    if (!wrapped?.canvas) return null;
    const blob = await new Promise((res) => wrapped.canvas.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) return null;
    const data = new Uint8Array(await blob.arrayBuffer());
    state.coverImage = { data, mimeType: 'image/jpeg', source: 'frame', label: `Frame @ ${at.toFixed(1)}s` };
    renderCover();
    if (DEBUG) log(`[cover] used a grabbed video frame as cover (${fmtBytes(data.length)})`);
    return state.coverImage;
  } catch (e) {
    if (DEBUG) log(`[cover] frame grab failed: ${e?.message || e}`);
    return null;
  }
}

// A video-container source whose video track is completely invisible to the
// in-browser demuxer (mediabunny can't even see it — MPEG-2/VC-1/Xvid inside
// .ts/.mkv are the usual cases). The analysis verdict warns about this; this
// guard stops the conversion from silently producing an audio-only file.
// .mp4/.m4v/.mov/.webm are excluded on purpose: audio-only files in those
// containers are legitimate (audio-only MP4, screen recordings, etc.).
const INVISIBLE_VIDEO_EXTS = /\.(ts|mts|m2ts|mkv|avi|wmv|flv|vob|dv|mxf)$/i;
function invisibleVideoSource(a, mode) {
  return !!a && mode !== 'audio' && !a.vinfo && a.videoStatus === 'none'
    && INVISIBLE_VIDEO_EXTS.test(a.file?.name || '');
}
function invisibleVideoError(a) {
  const ext = (a.file?.name.match(/\.([^.]+)$/) || [, ''])[1].toUpperCase();
  return `This ${ext} file has a video track this browser can’t read at all (likely MPEG-2, VC-1 or Xvid) — mediabunny can’t even see it, so converting would silently produce an audio-only MP4. Nothing was saved. If you only want the soundtrack, choose “Extract audio”; otherwise remux/transcode outside the browser first (e.g. ffmpeg -c:v copy), then drop that file here.`;
}

async function startConversion() {
  if (state.converting || !state.analysis) return;
  clearError();
  if (invisibleVideoSource(state.analysis, state.mode)) {
    showError(invisibleVideoError(state.analysis));
    return;
  }
  MB.resetOpusTimestampTrace?.();

  // resolve destination (user gesture — picker allowed here)
  let writable = null;
  if (state.outMode === 'disk') {
    if (!state.handle) {
      try {
        state.handle = await window.showSaveFilePicker({
          suggestedName: suggestedName(),
          types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
        });
        els.chosenPath.textContent = `✔ writing to “${state.handle.name}”`;
      } catch (err) {
        if (err?.name === 'AbortError') return;
        // iframe/permission problems → offer download fallback
        showError(`This browser context blocked the save dialog (${err?.message || err}). Switched to “Browser download”.`);
        $('outDownload').checked = true; outModeFromUI();
      }
    }
    if (state.handle) {
      try { writable = await state.handle.createWritable(); }
      catch (err) { showError(`Can’t open “${state.handle.name}” for writing: ${err?.message || err}`); return; }
    }
  }

  // If the user chose a browser download, use OPFS as a disk-backed staging area
  // when available. This is Safari's large-file path; Safari cannot expose a
  // user-picked save path, but it can download a File produced from OPFS.
  let opfsOutput = null;
  let opfsSpaceNote = '';
  if (!writable && state.outMode === 'download') {
    try { opfsOutput = await createOpfsOutput(); }
    catch (err) {
      if (state.file.size >= 1.5e9) {
        showError(`Could not open temporary browser storage (${err?.message || err}). This ${fmtBytes(state.file.size)} input is too large for the in-memory download fallback. Check browser storage/free disk space, or use Chrome/Edge for a direct-to-file save.`);
        return;
      }
      log(`Temporary browser storage unavailable; using memory for this smaller output (${err?.message || err}).`);
    }
    if (!opfsOutput && state.file.size >= 1.5e9) {
      showError(`This browser cannot stream to temporary storage, and the in-memory download is risky for a ${fmtBytes(state.file.size)} input. Update your browser or use Chrome/Edge’s direct-to-file save.`);
      return;
    }
    if (opfsOutput) {
      try {
        const estimate = await navigator.storage.estimate();
        if (estimate?.quota && Number.isFinite(estimate.usage)) {
          const free = Math.max(0, estimate.quota - estimate.usage);
          opfsSpaceNote = `Temporary browser storage: about ${fmtBytes(free)} available (output needs at least ${fmtBytes(state.file.size)}; re-encoding may need more).`;
        }
      } catch { /* storage estimates are optional */ }
    }
  }

  const toDisk = !!writable && !opfsOutput;
  const outputWritable = writable || opfsOutput?.writable || null;
  const streamed = !!outputWritable;
  const target = streamed ? new MB.StreamTarget(outputWritable, { chunked: true }) : new MB.BufferTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target });
  const trackOpts = buildTrackOptions();

  els.progressCard.hidden = false;
  els.doneCard.hidden = true;
  els.logEl.innerHTML = '';
  state.converting = true; state.cancelRequested = false;
  state.bytesWritten = 0; state.maxProgress = 0; state.writable = outputWritable;
  state.opfsOutput = opfsOutput;
  state.outputMethod = toDisk ? 'file' : (opfsOutput ? 'opfs' : 'memory');
  els.convertBtn.disabled = true; els.cancelBtn.disabled = false;
  els.progressCard.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const modeLabel = MODE_LABEL[state.mode] || state.mode;
  const destinationLabel = toDisk ? ' · streaming to chosen file' : opfsOutput ? ' · streaming to temporary storage' : ' · in-memory download';
  els.statMode.textContent = modeLabel + destinationLabel;
  log(`Loaded “${state.file.name}” (${fmtBytes(state.file.size)}) — mode: ${modeLabel}`);
  if (opfsSpaceNote) log(opfsSpaceNote);
  if (opfsOutput) log('Output is streaming to temporary site storage (OPFS); the finished MP4 will be sent to the browser Downloads flow.');

  try {
    await ensureAudioFallbacks();
    const initOpts = { input: state.input, output, showWarnings: false, tags: buildConversionTags() };
    if (trackOpts.video) initOpts.video = trackOpts.video;
    else if (state.mode === 'audio') initOpts.video = { discard: true }; // audio-extract: drop video
    if (trackOpts.audio) initOpts.audio = trackOpts.audio;
    const trim = buildTrimOptions();
    if (trim) initOpts.trim = trim;
    const conversion = await MB.Conversion.init(initOpts);
    state.conversion = conversion;

    const trackKind = (t) => (!t ? 'track' : ('getCodedWidth' in t ? 'video' : ('getNumberOfChannels' in t ? 'audio' : ('getCodec' in t ? 'media' : 'subtitle/other'))));
    let droppedVideo = 0, droppedAudio = 0, droppedSubs = 0;
    for (const d of conversion.discardedTracks || []) {
      const kind = trackKind(d.track);
      let codec = '';
      try { codec = await d.track?.getCodec?.() || ''; } catch { /* ignore */ }
      if (kind === 'video') droppedVideo++;
      else if (kind === 'audio') droppedAudio++;
      else droppedSubs++;
      log(`${kind} track dropped${codec ? ` (${codecLabel(codec)})` : ''} — ${d.reason === 'undecodable_source_codec' ? 'this browser cannot decode/rebuild it' : d.reason}`);
    }
    if (droppedSubs) log(`Note: the PS5’s Media Gallery ignores embedded subtitles — dropping them is normal.`);
  if (droppedVideo && state.mode !== 'audio') {
    throw new Error('The video track could not be produced here: this browser lacks a decoder/encoder for it, or the codec can’t be converted in a browser at all (MPEG-2, VC-1, MPEG-4 ASP/Xvid and DRM-protected content are the usual cases). Supported video: H.264, HEVC, VP8/VP9, AV1, ProRes. Turbo remux copies H.264/HEVC without needing any codec support.');
  }
    if (droppedAudio && state.analysis.ainfos.length && droppedAudio === state.analysis.ainfos.length) {
      const codecs = [...new Set(state.analysis.ainfos.map((a) => codecLabel(a.codec)))].join(', ');
      const hasOpus = state.analysis.ainfos.some((a) => a.codec === 'opus');
      const hint = hasOpus
        ? 'This build includes a local Opus decoder for mono/stereo and standard 5.1. If Opus is still dropped, confirm the complete latest package is deployed; the source may use a different Opus mapping/header.'
        : 'This build includes local AC-3/E-AC-3 decoders and an AAC-LC fallback. Confirm the complete latest package is deployed; the source may be damaged or use an unsupported profile.';
      throw new Error(`All audio tracks (${codecs || 'unknown codec'}) were dropped. ${hint}`);
    }
    if (!conversion.isValid) {
      const reasons = [...new Set((conversion.discardedTracks || []).map((d) => d.reason))].join(', ');
      throw new Error(`No playable tracks could be produced (reasons: ${reasons || 'unknown'}). The file may use a codec this browser can’t decode — try Chrome/Edge, or check the FAQ.`);
    }

    conversion.onProgress = (p) => { state.maxProgress = Math.max(state.maxProgress, p || 0); };
    target.on('write', ({ end }) => { state.bytesWritten = Math.max(state.bytesWritten, end); });

    state.t0 = performance.now();
    state.timer = setInterval(tickStats, 250);
    els.progressStatus.textContent = 'Converting…';

    await conversion.execute();

    clearInterval(state.timer); state.timer = 0;
    const elapsed = (performance.now() - state.t0) / 1000;

    let outSize = state.bytesWritten, blob = null;
    if (toDisk) {
      // StreamTarget owns the stream: it already closed (and thus committed) the
      // file when the output finalized. Do NOT close it again here.
      state.writable = null;
      const savedFile = await state.handle.getFile();
      outSize = savedFile.size;
      if (!outSize) throw new Error('The conversion finalized an empty output file; no usable MP4 was saved. Check the browser error log and retry.');
      log(`Finalized “${state.handle.name}” — ${fmtBytes(outSize)} written in ${fmtClock(elapsed)}`);
    } else if (opfsOutput) {
      // getFile() returns a disk-backed File; the browser download flow can read
      // it without building a second full-size JS ArrayBuffer.
      const file = await opfsOutput.handle.getFile();
      outSize = file.size;
      if (!outSize) throw new Error('The conversion finalized an empty output file; no download was started. Check Safari/browser storage and retry.');
      blob = file;
      state.blob = file; state.blobName = suggestedName();
      if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
      state.blobUrl = URL.createObjectURL(file);
      triggerDownload(state.blobUrl, state.blobName);
      state.writable = null;
      log(`MP4 staged in site storage (OPFS) and handed to Downloads — ${fmtBytes(outSize)} in ${fmtClock(elapsed)}`);
      // Track the temp copy and release it automatically: on the next conversion,
      // 10 minutes from now, or immediately when the user taps “Free storage”.
      state.opfsStaged = { name: opfsOutput.name, size: outSize, cleanup: () => opfsOutput.cleanup?.() };
      if (els.freeStorageBtn) { els.freeStorageBtn.hidden = false; els.freeStorageBtn.textContent = `🧹 Free ${fmtBytes(outSize)} of site storage`; }
      if (els.freeStorageNote) els.freeStorageNote.hidden = false;
      log(`Temporary copy auto-deletes in 10 minutes, on the next conversion, or now via “Free storage” — your Downloads file is never affected.`);
      setTimeout(() => { void releaseStagedOutput('temporary copy expired after 10 minutes'); }, 10 * 60 * 1000);
    } else {
      const buf = output.target.buffer;
      outSize = buf?.byteLength || 0;
      if (!outSize) throw new Error('The conversion finalized an empty output buffer; no download was started. Check the browser error log and retry.');
      blob = new Blob([buf], { type: 'video/mp4' });
      state.blob = blob; state.blobName = suggestedName();
      if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
      state.blobUrl = URL.createObjectURL(blob);
      triggerDownload(state.blobUrl, state.blobName);
      log(`MP4 ready in memory — ${fmtBytes(outSize)} in ${fmtClock(elapsed)}`);
    }

    finish(elapsed, outSize, toDisk, modeLabel);
  } catch (err) {
    clearInterval(state.timer); state.timer = 0;
    try { await state.writable?.abort(); } catch { /* stream may be locked by StreamTarget */ }
    try { await state.opfsOutput?.abort?.(); } catch { /* ignore */ }
    state.writable = null; state.opfsOutput = null; state.outputMethod = 'memory';
    if (err?.name === 'ConversionCanceledError' || state.cancelRequested) {
      els.progressStatus.textContent = 'Canceled.';
      log('Conversion canceled.' + (state.outMode === 'disk' ? ' A partially written file may remain at the destination — overwrite or delete it.' : ''));
    } else {
      console.error(err);
      els.progressStatus.textContent = 'Failed.';
      const errorMessage = err?.message || String(err);
      const hasOpusSource = state.analysis?.ainfos?.some((audio) => audio.codec === 'opus');
      let opusTraceMessage = '';
      if (hasOpusSource) {
        const traceData = MB.getOpusTimestampTrace?.() || { recent: [], regressions: [] };
        const recent = Array.isArray(traceData.recent) ? traceData.recent : [];
        const regressions = Array.isArray(traceData.regressions) ? traceData.regressions : [];
        const recentText = recent.slice(-12).map((entry) => {
          const pts = Number(entry.timestamp).toFixed(6);
          const duration = Number.isFinite(entry.duration) ? `+${Number(entry.duration).toFixed(4)}` : '';
          return `${pts}${duration}`;
        }).join(', ') || 'none captured';
        const regressionText = regressions.map((entry) => {
          const pts = Number(entry.timestamp).toFixed(6);
          const previous = Number.isFinite(entry.previousMaxTimestamp)
            ? Number(entry.previousMaxTimestamp).toFixed(6)
            : 'unknown';
          return `${pts} after ${previous}`;
        }).join('; ') || 'none recorded';
        opusTraceMessage = `Bundled Opus input trace (seconds): recent PTS/duration ${recentText}. Backward Opus PTS packets skipped by the existing guard: ${regressionText}.`;
      }
      log(`ERROR: ${errorMessage}`);
      if (opusTraceMessage) log(opusTraceMessage);
      showError(errorMessage + (opusTraceMessage ? `\n\n${opusTraceMessage}` : ''));
    }
    state.converting = false; state.conversion = null;
    els.convertBtn.disabled = false;
  }
}

function tickStats() {
  const elapsed = (performance.now() - state.t0) / 1000;
  const p = Math.max(state.maxProgress, state.analysis?.duration ? Math.min(0.99, state.bytesWritten / Math.max(1, state.file.size)) : 0);
  els.progressBar.style.width = (p * 100).toFixed(1) + '%';
  els.progressPct.textContent = (p * 100).toFixed(1) + '%';
  const speed = elapsed > 0.4 ? state.bytesWritten / elapsed : 0;
  els.statSpeed.textContent = speed > 0 ? fmtBytes(speed) + '/s' : '—';
  els.statWritten.textContent = fmtBytes(state.bytesWritten);
  els.statElapsed.textContent = fmtClock(elapsed);
  els.statEta.textContent = p > 0.02 && speed > 0 ? fmtClock((elapsed / p) * (1 - p)) : '—';
}

els.cancelBtn.addEventListener('click', async () => {
  if (!state.converting) return;
  state.cancelRequested = true;
  els.cancelBtn.disabled = true;
  els.progressStatus.textContent = 'Canceling…';
  log('Canceling…');
  try { await state.conversion?.cancel(); } catch (e) { console.warn(e); }
});

// Deletes this session's staged MP4 temp copy (idempotent). The file handed to
// the Downloads flow lives in the browser's download store — unaffected.
async function releaseStagedOutput(why) {
  const staged = state.opfsStaged;
  if (!staged) return false;
  state.opfsStaged = null;
  try { await staged.cleanup?.(); } catch { /* already gone */ }
  try { if (state.blobUrl) URL.revokeObjectURL(state.blobUrl); } catch { /* ignore */ }
  state.blobUrl = null; state.blob = null;
  if (els.dlAgainBtn) { els.dlAgainBtn.disabled = true; els.dlAgainBtn.title = 'Temporary copy deleted — the Downloads file is unaffected.'; }
  if (els.freeStorageBtn) els.freeStorageBtn.hidden = true;
  if (els.freeStorageNote) els.freeStorageNote.hidden = true;
  log(`🧹 Freed ${fmtBytes(staged.size)} of temporary browser storage (${why}). Your Downloads file is untouched.`);
  return true;
}

function triggerDownload(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

function finish(elapsed, outSize, toDisk, modeLabel) {
  state.converting = false; state.conversion = null;
  els.progressStatus.textContent = 'Done!';
  els.progressBar.style.width = '100%'; els.progressPct.textContent = '100%';
  els.convertBtn.disabled = false; els.cancelBtn.disabled = true;

  const avg = elapsed > 0 ? outSize / elapsed : 0;
  els.doneBanner.innerHTML = toDisk
    ? `Your MP4 has been streamed to <strong>“${state.handle.name}”</strong> — nothing was held in memory.`
    : state.outputMethod === 'opfs'
      ? `Your MP4 was streamed to temporary browser storage and handed to Downloads: <strong>${state.blobName}</strong>. Use “Download again” if your browser did not start it.`
      : `Your MP4 (<strong>${state.blobName}</strong>) should be downloading now.`;
  els.doneStats.innerHTML = `
    <div class="est"><div class="k">Output size</div><div class="v">${fmtBytes(outSize)}</div></div>
    <div class="est"><div class="k">Time</div><div class="v">${fmtClock(elapsed)}</div></div>
    <div class="est"><div class="k">Avg speed</div><div class="v">${fmtBytes(avg)}/s</div></div>
    <div class="est"><div class="k">Mode</div><div class="v">${modeLabel}</div></div>
    <div class="est"><div class="k">Source</div><div class="v">${fmtBytes(state.file.size)}</div></div>`;
  if (els.fat32Note) els.fat32Note.hidden = !(outSize > 4 * 1024 ** 3);
  els.dlAgainBtn.hidden = toDisk;
  if (els.dlAgainBtn) { els.dlAgainBtn.disabled = false; els.dlAgainBtn.title = ''; }
  if (!toDisk) { els.dlAgainBtn.href = state.blobUrl; els.dlAgainBtn.download = state.blobName; }
  els.doneCard.hidden = false;
  els.doneCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  log(`🌟 Finished in ${fmtClock(elapsed)} · ${fmtBytes(outSize)} · avg ${fmtBytes(avg)}/s`);
}

els.resetBtn.addEventListener('click', resetAll);
els.convertAnotherBtn.addEventListener('click', resetAll);
if (els.freeStorageBtn) els.freeStorageBtn.addEventListener('click', () => { void releaseStagedOutput('freed on your request'); });
function resetAll() {
  if (state.converting) return;
  void releaseStagedOutput('starting another conversion');
  try { state.input?.dispose?.(); } catch { /* ignore */ }
  if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
  state.file = null; state.input = null; state.analysis = null; state.handle = null;
  state.sourceCover = null; state.skipSourceCover = false; state.coverImage = null;
  state.blob = null; state.blobUrl = null; state.conversion = null; state.writable = null;
  state.opfsOutput = null; state.outputMethod = 'memory';
  els.pickedName.textContent = ''; els.chosenPath.textContent = '';
  updateOutNamePreview();
  els.fileCard.hidden = true; els.progressCard.hidden = true; els.doneCard.hidden = true;
  els.logEl.innerHTML = ''; clearError();
  els.progressBar.style.width = '0%'; els.progressPct.textContent = '0%';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('beforeunload', (e) => {
  if (state.converting) { e.preventDefault(); e.returnValue = ''; }
});

/* ---------------- space background (from Nebula ISO2GOD) ---------------- */
function initStarfield() {
  const canvas = $('stars');
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stars = [], shooting = [], w = 0, h = 0, raf = 0, last = 0;
  let parX = 0, parY = 0, targetX = 0, targetY = 0;
  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(420, Math.floor(w * h / 4200));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      z: 0.25 + Math.random() * 0.75,
      r: 0.4 + Math.random() * 1.5,
      tw: Math.random() * Math.PI * 2,
      twSpeed: 0.4 + Math.random() * 1.6,
      drift: 1.5 + Math.random() * 6,
      hue: [210, 230, 260, 190, 45][Math.floor(Math.random() * 5)],
    }));
    if (reduced) draw(0);
  }
  function spawnShooting() {
    shooting.push({
      x: Math.random() * w * 0.7 + w * 0.15, y: Math.random() * h * 0.3,
      vx: -(380 + Math.random() * 320), vy: 210 + Math.random() * 160,
      life: 0, ttl: 0.9 + Math.random() * 0.7,
    });
  }
  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    parX += (targetX - parX) * 0.03; parY += (targetY - parY) * 0.03;
    for (const s of stars) {
      const x = (s.x - parX * 18 * s.z + w) % w;
      const y = (s.y - parY * 12 * s.z + h) % h;
      const alpha = 0.35 + 0.65 * Math.abs(Math.sin(s.tw + t * 0.001 * s.twSpeed));
      ctx.beginPath();
      ctx.fillStyle = 'hsla(' + s.hue + ', 90%, 86%, ' + (alpha * s.z).toFixed(3) + ')';
      ctx.arc(x, y, s.r * s.z + 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = shooting.length - 1; i >= 0; i--) {
      const sh = shooting[i];
      const fade = Math.sin(Math.min(1, sh.life / sh.ttl) * Math.PI);
      const grad = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * 0.22, sh.y - sh.vy * 0.22);
      grad.addColorStop(0, 'rgba(255,255,255,' + (0.9 * fade) + ')');
      grad.addColorStop(1, 'rgba(150,200,255,0)');
      ctx.strokeStyle = grad; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sh.x, sh.y);
      ctx.lineTo(sh.x - sh.vx * 0.22, sh.y - sh.vy * 0.22);
      ctx.stroke();
    }
  }
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    for (const s of stars) { s.x -= s.drift * dt * 0.35; if (s.x < -4) s.x = w + 4; }
    for (let i = shooting.length - 1; i >= 0; i--) {
      const sh = shooting[i];
      sh.life += dt; sh.x += sh.vx * dt; sh.y += sh.vy * dt;
      if (sh.life > sh.ttl) shooting.splice(i, 1);
    }
    if (Math.random() < dt * 0.12 && shooting.length < 2) spawnShooting();
    draw(t);
    raf = requestAnimationFrame(frame);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => {
    targetX = (e.clientX / Math.max(1, w) - 0.5) * 2;
    targetY = (e.clientY / Math.max(1, h) - 0.5) * 2;
  }, { passive: true });
  resize();
  if (!reduced) raf = requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => {
    if (reduced) return;
    if (document.hidden) cancelAnimationFrame(raf);
    else { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
}

/* ---------------- boot ---------------- */
renderSupport().then(() => {
  if (state.analysis) updatePlan();
});
wireCoverUI();
renderPresets();
renderHistory();
initStarfield();

/* ---------------- PWA: installable + fully offline ---------------- */
// Skipped in ?debug mode so the test agents always exercise fresh code.
if (!DEBUG && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* offline install is optional */ });
}

/* ================================================================
   Test / debug API  (window.__nebula)
   ----------------------------------------------------------------
   Exposes the real analysis + conversion pipeline to automated test
   agents and to manual `?debug=1` inspection. `convertToBuffer` runs
   the SAME engine, options and fallbacks as the UI but always lands
   in an in-memory BufferTarget so a test can read the exact bytes and
   validate the MP4 with ffprobe. This is how the E2E agents prove the
   site actually converts (not just renders).
   ================================================================ */
async function runConversionToBuffer(file, { mode = 'turbo' } = {}) {
  if (DEBUG) log(`[test] convertToBuffer(${file?.name}, mode=${mode})`);
  state.discardedTracks = [];
  await analyze(file);
  if (!state.analysis) throw new Error('analysis produced no result');
  state.mode = mode;
  if (invisibleVideoSource(state.analysis, mode)) throw new Error(invisibleVideoError(state.analysis));

  // PS5-proof / Compress need a real re-encode; if the browser can't, Mediabunny
  // will report it. The test agent chooses the mode, so we just execute.
  await ensureAudioFallbacks();
  const target = new MB.BufferTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target });
  const trackOpts = buildTrackOptions();
  const initOpts = { input: state.input, output, showWarnings: false, tags: buildConversionTags() };
  if (trackOpts.video) initOpts.video = trackOpts.video;
  else if (state.mode === 'audio') initOpts.video = { discard: true };
  if (trackOpts.audio) initOpts.audio = trackOpts.audio;
  const trimT = buildTrimOptions();
  if (trimT) initOpts.trim = trimT;

  const conversion = await MB.Conversion.init(initOpts);
  for (const d of conversion.discardedTracks || []) {
    const t = d.track || {};
    const kind = ('getCodedWidth' in t) ? 'video' : ('getNumberOfChannels' in t) ? 'audio' : 'other';
    state.discardedTracks.push({ kind, reason: d.reason || 'unknown' });
    if (DEBUG) log(`[test] discarded ${kind} track: ${d.reason || 'unknown'}`);
  }
  const droppedVideoCount = state.discardedTracks.filter((d) => d.kind === 'video').length;
  const droppedAudioCount = state.discardedTracks.filter((d) => d.kind === 'audio').length;
  // Same honesty contract as the interactive path: never hand back a file
  // that silently lost its video (or its only audio) — fail loudly instead.
  // Exception: audio-extract mode deliberately discards the video track.
  if (droppedVideoCount && state.mode !== 'audio') {
    throw new Error('The video track could not be produced here: this browser lacks a decoder/encoder for it, or the codec can’t be converted in a browser at all (MPEG-2, VC-1, MPEG-4 ASP/Xvid and DRM-protected content are the usual cases). Turbo remux copies H.264/HEVC without needing any codec support.');
  }
  if (droppedAudioCount && state.mode !== 'audio' && state.analysis.ainfos?.length && droppedAudioCount === state.analysis.ainfos.length) {
    const codecs = [...new Set(state.analysis.ainfos.map((a) => codecLabel(a.codec)))].join(', ');
    throw new Error(`All audio tracks (${codecs || 'unknown codec'}) were dropped — producing a mute file would be wrong, so nothing was saved. This browser can’t decode that audio (DTS, TrueHD and some Opus layouts are the usual cases); try Chrome/Edge, or extract the audio with a desktop tool first.`);
  }
  if (!conversion.isValid) {
    const reasons = [...new Set(state.discardedTracks.map((d) => d.reason))].join(', ');
    throw new Error(`conversion invalid (${reasons || 'no playable tracks'})`);
  }
  await conversion.execute();
  const bytes = new Uint8Array(target.buffer);
  lastBytes = bytes;
  const summary = summarizeAnalysis(state.analysis);
  state.lastResult = { bytes: bytes.length, summary, discardedTracks: state.discardedTracks };
  if (DEBUG) log(`[test] produced ${bytes.length} bytes`);
  return { bytes, analysis: summary, discardedTracks: state.discardedTracks };
}

// Built-in self-test: asserts the pure logic the test agents also check.
function runSelfTest() {
  const checks = [];
  const expect = (name, cond, detail) => checks.push({ name, pass: !!cond, detail: detail ?? '' });

  expect('avcCompliance(High L5.2) ok', avcCompliance('avc1.64002A').ok === true, JSON.stringify(avcCompliance('avc1.64002A')));
  expect('avcCompliance(Baseline L4.0) ok', avcCompliance('avc1.420028').ok === true);
  expect('avcCompliance(High L6.0) not ok', avcCompliance('avc1.64003C').ok === false);
  expect('hevcLevel L153 => 5.1', hevcLevel('hvc1.1.6.L153.B0') === 5.1);
  expect('inferPs5VideoStatus 4K H.264 High => official',
    inferPs5VideoStatus({ codec: 'avc', avc: { ok: true }, dw: 3840, dh: 2160 }) === 'official');
  expect('inferPs5VideoStatus 4K HEVC => community',
    inferPs5VideoStatus({ codec: 'hevc', hLevel: 5.0 }) === 'community');
  expect('inferPs5VideoStatus AV1 => incompatible',
    inferPs5VideoStatus({ codec: 'av1' }) === 'incompatible');
  expect('inferPs5VideoStatus audio-only => none', inferPs5VideoStatus(null) === 'none');
  expect('audioPolicyFor AAC => copy', audioPolicyFor({ codec: 'aac', channels: 2 }).action === 'copy');
  expect('audioPolicyFor 5.1 => reencode 6ch 448k', (() => {
    const p = audioPolicyFor({ codec: 'eac3', channels: 6 }); return p.action === 'reencode' && p.channels === 6 && p.bitrate === 448000;
  })());
  expect('audioPolicyFor 7.1 => reencode 8ch 768k', (() => {
    const p = audioPolicyFor({ codec: 'truehd', channels: 8 }); return p.channels === 8 && p.bitrate === 768000;
  })());
  expect('cap4kHeight 4K => 2160', cap4kHeight({ dh: 3840, dw: 2160 }) === 2160);
  expect('cap4kHeight 1080 => 0', cap4kHeight({ dh: 1080, dw: 1920 }) === 0);
  expect('classifyFile .mkv video', classifyFile('a.mkv').kind === 'video');
  expect('classifyFile .mp3 audio', classifyFile('a.mp3').kind === 'audio');
  expect('classifyFile .avi unsupported', classifyFile('a.avi').unsupported === true);
  expect('compressPlan scales 4K up', (() => {
    const c = pureCompressPlan({ resCap: 0, quality: 'medium', codecPref: 'avc', fpsCap: 0, canHevc: false },
      { vinfo: { dh: 3840, dw: 2160, fps: 24 } });
    return c.vbr > 5e6;
  })());

  const passed = checks.filter((c) => c.pass).length;
  const failed = checks.length - passed;
  const report = { passed, failed, total: checks.length, checks };
  if (DEBUG || failed) console.log('[NebulaConvert self-test]', report);
  return report;
}

const __nebula = {
  version: '2.0.0',
  DEBUG,
  helpers: {
    avcCompliance, hevcLevel, inferPs5VideoStatus, audioPolicyFor, cap4kHeight,
    classifyFile, isAudioContainer, pureCompressPlan, purePlanFor, codecLabel,
    PS5_MAX_WIDTH, PS5_MAX_HEIGHT,
  },
  getState: () => ({
    mode: state.mode, outMode: state.outMode, converting: state.converting,
    file: state.file?.name || null,
    analysis: state.analysis ? summarizeAnalysis(state.analysis) : null,
    lastResult: state.lastResult,
    discardedTracks: state.discardedTracks,
    parsedTitle: state.parsedTitle,
    cover: state.coverImage ? { mimeType: state.coverImage.mimeType, source: state.coverImage.source, bytes: state.coverImage.data.length } : null,
  }),
  analyzeFile: async (file) => { await analyze(file); return state.analysis ? summarizeAnalysis(state.analysis) : null; },
  convertToBuffer: runConversionToBuffer,
  runSelfTest,
};

/* --- E2E byte-extraction bridge (chunked base64, keeps messages small) --- */
let lastBytes = null;
function u8ToB64(u8, start, len) {
  let s = '';
  const CH = 0x8000;
  const end = Math.min(u8.length, start + len);
  for (let i = start; i < end; i += CH) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + CH, end)));
  }
  return btoa(s);
}
Object.assign(__nebula, {
  getCurrentFile: () => state.file,
  // Name-simplify test hooks: resolved output name + the on/off toggle.
  suggestedName: () => (state.file ? suggestedName() : null),
  batchNameFor: (name, mode) => (cleanNameEnabled() ? cleanOutputName(name, mode) : (mode === 'audio' ? name.replace(/\.[^.]+$/, '') + '.m4a' : batchOutputName(name, mode))),
  cleanNameOn: () => cleanNameEnabled(),
  setCleanName: (on) => { setCleanName(!!on); },
  resultMeta: () => ({ size: lastBytes ? lastBytes.length : 0 }),
  resultChunk: (off, len) => (lastBytes ? u8ToB64(lastBytes, off, len) : null),
  // Free the retained output buffer (test agents pull bytes, then release —
  // prevents renderer memory pressure after very large conversions).
  releaseResult: () => { lastBytes = null; },
  // Release the analyzed source input too (test agents call this between
  // conversions so the renderer doesn't hold every fixture open).
  disposeInput: () => {
    try { state.input?.dispose?.(); } catch { /* already gone */ }
    state.input = null;
    lastBytes = null;
  },
  // v2.1 feature hooks for the E2E agents
  setEnabledAudioTracks: (idxs) => { state.enabledAudioTracks = idxs ? new Set(idxs) : null; },
  getEnabledAudioTracks: () => (state.enabledAudioTracks ? [...state.enabledAudioTracks].sort() : null),
  grabFrameCover,
  showCoverCandidates: () => showCoverCandidates(state.parsedTitle),
  getCandidateCount: () => state.lastCandidates.length,
  getHistory: () => { try { return JSON.parse(localStorage.getItem('nc_history') || '[]'); } catch { return []; } },
  applyPresetById: (id) => { const p = PRESETS.find((x) => x.id === id); if (p) applyPreset(p); return state.mode; },
  setTrim: (s, e) => { els.trimStart.value = s ?? ''; els.trimEnd.value = e ?? ''; },
  setAudioMode: () => setMode('audio'),
  isBatch: () => state.batchMode,
  getQueue: () => state.queue.map((f) => f.name),
  __inputForDebug: () => state.input,
  __MB: () => MB,
  // Cover-art test hooks
  getCover: () => state.coverImage ? { mimeType: state.coverImage.mimeType, source: state.coverImage.source, label: state.coverImage.label, bytes: state.coverImage.data.length } : null,
  getParsedTitle: () => state.parsedTitle,
  findCoverOnline,
  setCoverFromData: (b64, mimeType, source = 'manual', label = 'test') => {
    const bin = atob(b64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const mime = detectImageMime(data) || mimeType;
    if (!mime) throw new Error('not a jpeg/png image');
    state.coverImage = { data, mimeType: mime, source, label };
    state.skipSourceCover = false;
    renderCover();
    return { bytes: data.length, mimeType: mime };
  },
  clearCover: () => { state.coverImage = null; state.skipSourceCover = true; renderCover(); },
});

/* --- ?debug=1 live state overlay ------------------------------------------ */
if (DEBUG) {
  const panel = document.createElement('div');
  panel.id = 'debugPanel';
  panel.style.cssText = [
    'position:fixed', 'right:12px', 'bottom:12px', 'z-index:9999',
    'max-width:min(360px,86vw)', 'max-height:46vh', 'overflow:auto',
    'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace', 'color:#cfe6ff',
    'background:rgba(2,6,20,.94)', 'border:1px solid rgba(110,150,255,.35)',
    'border-radius:12px', 'padding:10px 12px', 'box-shadow:0 8px 30px rgba(0,0,0,.5)',
  ].join(';');
  const btn = 'cursor:pointer;font:inherit;color:#7dd3fc;background:rgba(110,150,255,.12);border:1px solid rgba(110,150,255,.4);border-radius:8px;padding:3px 8px';
  panel.innerHTML = `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
      <b style="color:#7dd3fc">🐞 debug</b>
      <span id="dbgState" style="opacity:.85"></span>
    </div>
    <pre id="dbgInfo" style="margin:0;white-space:pre-wrap;word-break:break-word"></pre>
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
      <button id="dbgSelfTest" style="${btn}">Self-test</button>
      <button id="dbgDump" style="${btn}">Dump state</button>
      <button id="dbgHide" style="${btn}">Hide</button>
    </div>`;
  document.body.appendChild(panel);
  const refresh = () => {
    try {
      const s = __nebula.getState();
      panel.querySelector('#dbgState').textContent = s.converting ? 'converting…' : (s.file || 'idle');
      panel.querySelector('#dbgInfo').textContent = JSON.stringify({ ...s, lastResult: s.lastResult ? { ...s.lastResult } : null }, null, 1).slice(0, 6000);
    } catch { /* pre-boot */ }
  };
  refresh();
  setInterval(refresh, 1200);
  panel.querySelector('#dbgSelfTest').addEventListener('click', () => {
    const r = runSelfTest();
    panel.querySelector('#dbgInfo').textContent = `self-test: ${r.passed}/${r.total} passed\n` +
      r.checks.filter((c) => !c.pass).map((c) => `✗ ${c.name} ${c.detail}`).join('\n');
  });
  panel.querySelector('#dbgDump').addEventListener('click', () => console.log('[nebula dump]', __nebula.getState()));
  panel.querySelector('#dbgHide').addEventListener('click', () => { panel.style.display = 'none'; });
}

window.__nebula = __nebula;

