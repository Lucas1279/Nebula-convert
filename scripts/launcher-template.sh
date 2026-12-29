#!/bin/bash
# ============================================================
#  🌌 NebulaConvert — offline one-command launcher (macOS/.command)
#  Double-click me: Terminal opens, a tiny local server starts,
#  and your browser loads the full converter at http://127.0.0.1:PORT
#  The ENTIRE website is embedded below the payload marker — this
#  single file works fully offline after you download it.
#  (Linux/Windows-WSL: run with bash instead of double-click.)
# ============================================================
set -u
MARK="__NEBULA_PAYLOAD_MARKER__"
SRC="$HOME/.nebulaconvert-site"
SITE_DIR="$SRC/site"
LOG="$SRC/launcher.log"
mkdir -p "$SRC"

has() { command -v "$1" >/dev/null 2>&1; }

b64decode() { # macOS base64 uses -D, GNU uses -d; try both, then openssl
  base64 -d >/dev/null 2>&1 <<< 'aGk=' && { base64 -d; return; }
  base64 -D >/dev/null 2>&1 <<< 'aGk=' && { base64 -D; return; }
  openssl base64 -d -A
}

# ---- 1) extract the embedded website (or use ./site next to me) ----
if [ -f "$SITE_DIR/index.html" ]; then
  : # already extracted
elif [ -d "$(dirname "$0")/site" ]; then
  SITE_DIR="$(cd "$(dirname "$0")/site" && pwd)"
elif grep -q "^$MARK$" "$0" 2>/dev/null; then
  echo "🌌 Extracting NebulaConvert…"
  PLINE=$(grep -n -m1 "^$MARK$" "$0" | cut -d: -f1)
  tail -n "+$((PLINE+1))" "$0" | b64decode > "$SRC/site.tgz" 2>>"$LOG" \
    || { echo "✗ Payload decode failed — re-download this launcher."; exit 1; }
  mkdir -p "$SITE_DIR"
  tar -xzf "$SRC/site.tgz" -C "$SITE_DIR" 2>>"$LOG" \
    || { echo "✗ Extraction failed — see $LOG"; exit 1; }
else
  echo "✗ No embedded payload and no ./site folder next to this launcher — re-download it."
  exit 1
fi
if ! [ -f "$SITE_DIR/index.html" ]; then
  echo "✗ Could not find the website files — re-download this launcher."
  exit 1
fi

# ---- 2) pick a free port -----------------------------------
PORT="${NB_PORT:-8765}"
busy() { (command -v lsof >/dev/null 2>&1 && lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1) || (command -v nc >/dev/null 2>&1 && nc -z 127.0.0.1 "$1" >/dev/null 2>&1); }
i=0
while busy "$PORT" && [ "$i" -lt 20 ]; do PORT=$(( (RANDOM % 3000) + 9000 )); i=$((i+1)); done

# ---- 3) start the local server (whatever runtime exists) ----
cd "$SITE_DIR" || exit 1
if has python3; then
  python3 -m http.server "$PORT" --bind 127.0.0.1 >>"$LOG" 2>&1 &
  SERVER=$!
elif has python; then
  python -m SimpleHTTPServer "$PORT" >>"$LOG" 2>&1 &
  SERVER=$!
elif has ruby; then
  ruby -run -e httpd . -p "$PORT" >>"$LOG" 2>&1 &
  SERVER=$!
elif has node; then
  cat > "$SRC/server.cjs" <<'NODEEOF'
const http = require('http'), fs = require('fs'), path = require('path');
const root = process.argv[2] || process.cwd(), port = Number(process.argv[3] || 8765);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.md': 'text/markdown', '.txt': 'text/plain' };
http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    res.end(d);
  });
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
NODEEOF
  node "$SRC/server.cjs" "$SITE_DIR" "$PORT" >>"$LOG" 2>&1 &
  SERVER=$!
else
  echo "✗ No server runtime found (need python3, python, ruby or node)."
  echo "  Easiest fix: install Python from https://www.python.org/downloads/ and double-click again."
  exit 1
fi
sleep 1
if ! kill -0 "$SERVER" 2>/dev/null; then
  echo "✗ Local server failed to start — see $LOG"
  exit 1
fi

URL="http://127.0.0.1:$PORT/"
echo ""
echo "🌌  NebulaConvert is running:"
echo "    $URL"
echo "    (files: $SITE_DIR · log: $LOG)"
echo "    Close this window / press Ctrl-C to stop it."
echo ""

if [ "$(uname)" = "Darwin" ]; then
  open "$URL" || true
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL" >/dev/null 2>&1 || true
else
  echo "    → open that address in your browser"
fi

trap 'kill "$SERVER" 2>/dev/null; exit 0' INT TERM
wait "$SERVER"
