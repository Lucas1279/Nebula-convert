# 🌌 NebulaConvert — any media → PS5-ready MP4, 100% local

**Website:** https://lucas1279.github.io/Nebula-convert/ · Sibling of [Nebula ISO2GOD](https://lucas1279.github.io/nebula-iso2god/)

Convert MKV, WebM, MOV, MPEG-TS/M2TS, MP4 — and audio files (MP3/FLAC/WAV/M4A/OGG) — into a
PS5-ready MP4 **entirely in your browser**. Nothing is uploaded; there is no server.

- **Turbo remux** — video copied bit-for-bit, incompatible audio rebuilt as AAC-LC
- **PS5-proof** — re-encodes anything to Sony's official combo (H.264 High ≤ L5.2 + AAC-LC)
- **Compress** — resolution/quality targets with live size estimates
- **4K end-to-end** — 4K H.264/HEVC remux and VP9→H.264 4K re-encode, capped to PS5's 4096×2160
- **Rich audio** — 5.1 (448 kbps) and 7.1 (768 kbps) AAC layouts preserved; mono/stereo copy
- **Cover art** — parses the title from the filename, finds the poster via iTunes/Wikipedia and embeds it in the MP4 `covr` atom (opt-out; only the title string is sent)
- **Audio sync** — duration drift asserted ≤ 0.3–0.6 s across the whole test matrix
- **Honest limits** — AVI/WMV/FLV/VOB and MPEG-2/VC-1 can't be decoded by browsers; the app says so immediately instead of failing mysteriously

## Run it offline (macOS, one command)

Download **`NebulaConvert.command`** (from the site footer, or `docs/downloads/`) and double-click it.
It is self-extracting — the entire website is embedded — starts a tiny local web server and opens
your browser at `http://127.0.0.1:8765`. No Python/Node knowledge needed; if no server runtime is
available it tells you. Works offline after download.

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
npm run test:unit      # 57 pure-logic assertions (instant)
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
