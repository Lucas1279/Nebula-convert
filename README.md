# 🌌 NebulaConvert — any media → PS5-ready MP4, 100% local

## ⬇️ [Download the one-command offline app](https://lucas1279.github.io/Nebula-convert/downloads/NebulaConvert-mac.zip) — macOS

**One click:** `https://lucas1279.github.io/Nebula-convert/downloads/NebulaConvert-mac.zip` → unzip → double-click `NebulaConvert.command`. The entire converter runs on your Mac with **no internet and no install** — the file is self-extracting; it starts a tiny local server and opens your browser. (If macOS asks, right-click → Open once. The launcher keeps your executable bit — don't use the raw `.command` link, browsers strip it.)

**Website:** https://lucas1279.github.io/Nebula-convert/ · Sibling of [Nebula ISO2GOD](https://lucas1279.github.io/nebula-iso2god/)

Convert MKV, WebM, MOV, MPEG-TS/M2TS, MP4 — and audio files (MP3/FLAC/WAV/M4A/OGG) — into a
PS5-ready MP4 **entirely in your browser**. Nothing is uploaded; there is no server.

- **Turbo remux** — video copied bit-for-bit, audio that can't be copied in place rebuilt as AAC-LC (incl. AAC from QuickTime .mov sources; AAC in MP4/MKV copies untouched)
- **PS5-proof** — re-encodes anything to Sony's official combo (H.264 High ≤ L5.2 + AAC-LC)
- **Compress** — resolution/quality targets with live size estimates
- **4K end-to-end** — 4K H.264/HEVC remux and VP9→H.264 4K re-encode, capped to PS5's 4096×2160
- **Rich audio** — 5.1 (448 kbps) and 7.1 (768 kbps) AAC layouts preserved; mono/stereo copy
- **Cover art** — parses the title from the filename, finds the poster via iTunes/Wikipedia and embeds it in the MP4 `covr` atom (opt-out; only the title string is sent). No poster online? A frame is grabbed from the video itself, or pick any local image.
- **Audio sync** — duration drift asserted ≤ 0.3–0.6 s across the whole test matrix
- **Auto temp-cleanup** — the staged copy in browser storage (OPFS) deletes itself when you start another conversion, after 10 minutes, or via a “Free storage” button — never touching your Downloads file
- **Clean file names** — scene-style junk in the filename is stripped; the output keeps just “Movie Title (Year).mp4” (toggleable)
- **Honest limits** — AVI/WMV/FLV/VOB and MPEG-2/VC-1 can't be decoded by browsers; the app says so immediately instead of failing mysteriously. DTS/TrueHD sources are refused (no mute output), and AAC inside QuickTime (.mov) files is rebuilt as AAC-LC (video stays bit-for-bit); AAC inside MP4/MKV sources copies untouched

### v2.1 additions

- **Batch queue** — drop in many files, see per-file status, outputs named per input
- **Lossless trim** — set start/end on the timeline; packets are copied, not re-encoded
- **Rotate / flip bake** — rotation from the phone metadata is baked into the MP4
- **Audio track chooser** — pick which audio tracks survive (5.1 source → stereo, or keep the commentary track)
- **Audio-extract mode** — turn any video into a clean `.m4a` (AAC) or keep audio-only
- **Presets** — one-click `PS5 1080p`, `PS5 4K`, `Turbo`, `Tiny`
- **Convert history** — recent conversions listed in-page (device-local)
- **Installable offline PWA** — install from the browser and it works with no network
- **Stutter guard + FAT32 tips** — warns when bitrate caps may stutter over USB, and when the output may exceed FAT32's 4 GB limit

## Run it offline (macOS, one command)

Download **`NebulaConvert-mac.zip`** (the “⬇️ Run offline” button on the site, or `docs/downloads/`),
unzip it, and double-click **`NebulaConvert.command`** inside. It is self-extracting — the entire
website is embedded — starts a tiny local web server and opens your browser at
`http://127.0.0.1:8765`. No Python/Node knowledge needed; if no server runtime is available it
tells you. Works offline after download.

Why a ZIP? Browsers strip the executable bit from a bare `.command` download, and macOS then
refuses to run it (“could not be executed because you do not have appropriate access privileges” —
allowing it in System Settings does not fix that). The ZIP preserves the bit, so unzip →
double-click just works. If Gatekeeper asks on first run, right-click → Open once. The raw
`NebulaConvert.command` is also in `docs/downloads/`; to use it directly, run
`chmod +x NebulaConvert.command` in Terminal first (the launcher also self-heals the bit if you
run it once via `bash NebulaConvert.command`).

Linux/Windows(WSL): run `NebulaConvert.command` in a terminal (bash) — it detects `python3`, `python`, `ruby` or `node`.

## Deploy to GitHub Pages

The website lives in `docs/` (GitHub Pages can serve `main` + `/docs` directly):

1. Upload everything in this folder to your repo's `main` branch (see `START-HERE.txt`).
2. Settings → Pages → Branch `main`, Folder `/docs` → Save.
3. No build step — it's a static site. Prefer a `gh-pages` branch? Run `./scripts/publish-ghpages.sh` (mirrors `docs/` → `ghpages/`) and deploy that instead.

## Develop

```
npm install
npm run serve          # http://127.0.0.1:<port>/  (serves site/)
```

Engine code lives in `docs/` (`app.js` + pure logic in `engine-logic.js` + `cover-art.js`),
vendored engine in `docs/vendor/` (Mediabunny 1.62.1 + local WASM AAC/AC-3/Opus codecs).

## Test suite (6 agents, all green)

```
npm test               # everything: unit → cover → probe → engine remux → browser E2E
node tests/run-all.mjs --no-e2e   # skip the browser suite
npm run test:unit      # 105 pure-logic assertions (instant)
npm run test:cover     # poster parsers + real MP4 covr embed round-trip
```

First time, generate the synthetic fixtures (~260 MB, needs ffmpeg):
```
./scripts/make-fixtures.sh
```

| Suite | What it proves |
|---|---|
| unit-logic | codec/level/PS5-status/audio-policy/4K/title parsing helpers |
| cover-art | iTunes/Wikipedia parsers, mime sniffing, **covr embed round-trip (ffprobe-verified)**, live lookup |
| fixture-probe | fixture manifest via ffprobe |
| node-remux | the real Mediabunny engine in Node: every fixture → MP4, duration-drift checks |
| e2e-convert | real Chrome (Chrome for Testing): full UI flow per fixture, bytes pulled out and validated, PS5 spec + honesty checks, cover-art flow |
| ps5-validate | formal PS5 USB spec validator (standalone CLI) |

CI runs the Node suites on every push (`.github/workflows/ci.yml`); the browser suite runs
wherever Chrome for Testing is available (`CHROME_PATH=… node tests/agents/e2e-convert.mjs`).

## Repository layout

```
docs/                 the website (GitHub Pages serves this folder)
  app.js              UI + conversion pipeline
  engine-logic.js     pure, unit-tested helpers (no DOM)
  cover-art.js        poster lookup (pure, fetch-injected)
  vendor/             Mediabunny + WASM codec bundles + licenses
tests/
  agents/*.mjs        the six test agents
  fixtures/           synthetic media (regenerate: scripts/make-fixtures.sh)
  serve.mjs           static server for browser tests
  run-all.mjs         orchestrator
scripts/
  make-fixtures.sh    regenerate fixtures with ffmpeg
  publish-ghpages.sh  mirror docs/ → ghpages/
  build-launcher.mjs  rebuild the self-extracting NebulaConvert.command
```

## License

Site code: MIT. Media engine: [Mediabunny](https://mediabunny.dev/) MPL-2.0 (bundled, with WASM
AAC encoder / AC-3 + Opus decoders — see `site/vendor/THIRD-PARTY-LICENSES.md`).
