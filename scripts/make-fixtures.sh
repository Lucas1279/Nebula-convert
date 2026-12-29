#!/bin/bash
# NebulaConvert — regenerate the synthetic test fixtures (tests/fixtures/).
# Requires ffmpeg (v7+) with libx264, libx265, libvpx-vp9, libaom-av1, libopus.
#   FFMPEG_DIR=/path/to/dir ./scripts/make-fixtures.sh   # custom ffmpeg dir
#   FORCE=1 ./scripts/make-fixtures.sh                   # overwrite existing
# Total size ≈ 260 MB. Idempotent: existing fixtures are skipped unless FORCE=1.
set -euo pipefail
cd "$(dirname "$0")/.."
FIX=tests/fixtures
mkdir -p "$FIX"

if [ -n "${FFMPEG_DIR:-}" ]; then FF="$FFMPEG_DIR/ffmpeg"; else FF="${FFMPEG:-ffmpeg}"; fi
echo "using: $($FF -version 2>/dev/null | head -1 || echo MISSING)"

gen() { # gen <file> <args...> — skips when file exists (unless FORCE=1)
  local out="$FIX/$1"; shift
  if [ -s "$out" ] && [ -z "${FORCE:-}" ]; then echo "  = $out (exists)"; return; fi
  echo "  + $out"
  "$FF" -y -v error "$@" "$out"
}

V1080="testsrc2=duration=6:size=1920x1080:rate=30"
V1080P60="testsrc2=duration=4:size=1920x1080:rate=60"
V720="testsrc2=duration=5:size=1280x720:rate=30"
V4K="testsrc2=duration=2:size=3840x2160:rate=24"
VPORT="testsrc2=duration=4:size=1080x1920:rate=30"

gen 1080p-h264-ac3.mkv  -f lavfi -i "$V1080" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=6" \
  -f lavfi -i "aevalsrc=0.5*sin(2*PI*300*t)|0.5*sin(2*PI*400*t)|0.4*sin(2*PI*500*t)|0.4*sin(2*PI*700*t)|0.3*sin(2*PI*200*t)|0.3*sin(2*PI*150*t):s=5.1:d=6" \
  -map 0:v -map 1:a -map 2:a -c:v libx264 -profile:v high -preset veryfast -pix_fmt yuv420p \
  -c:a ac3 -b:a 448k -t 6

gen 1080p60.mp4 -f lavfi -i "$V1080P60" -f lavfi -i "sine=frequency=440:duration=4" \
  -c:v libx264 -profile:v high -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 192k -t 4

gen 4k-h264-aac.mp4 -f lavfi -i "$V4K" -f lavfi -i "sine=frequency=523:duration=2" \
  -c:v libx264 -profile:v high -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 192k -t 2

gen 4k-hevc.mp4 -f lavfi -i "$V4K" -f lavfi -i "sine=frequency=523:duration=2" \
  -c:v libx265 -preset ultrafast -pix_fmt yuv420p -tag:v hvc1 -c:a aac -b:a 192k -t 2

gen 4k-hevc-51.mkv -f lavfi -i "$V4K" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=2" \
  -map 0:v -map 1:a -c:v libx265 -preset ultrafast -pix_fmt yuv420p -c:a eac3 -b:a 448k -t 2

gen 4k-hevc-eac3.mkv -f lavfi -i "$V4K" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=2" \
  -f lavfi -i "aevalsrc=0.5*sin(2*PI*300*t)|0.5*sin(2*PI*400*t)|0.4*sin(2*PI*500*t)|0.4*sin(2*PI*700*t)|0.3*sin(2*PI*200*t)|0.3*sin(2*PI*150*t):s=5.1:d=2" \
  -map 0:v -map 1:a -map 2:a -c:v libx265 -preset ultrafast -pix_fmt yuv420p -c:a eac3 -b:a 448k -t 2

gen small-4k.mp4 -f lavfi -i "testsrc2=duration=3:size=3840x2160:rate=24" -f lavfi -i "sine=frequency=440:duration=3" \
  -c:v libx265 -preset ultrafast -pix_fmt yuv420p -tag:v hvc1 -c:a aac -b:a 160k -t 3

gen small-4k-vp9.webm -f lavfi -i "$V4K" -f lavfi -i "sine=frequency=523:duration=2" \
  -c:v libvpx-vp9 -b:v 12M -deadline realtime -cpu-used 8 -row-mt 1 -pix_fmt yuv420p \
  -c:a libopus -b:a 128k -t 2

gen av1-opus51.webm -f lavfi -i "$V720" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=5" \
  -map 0:v -map 1:a -c:v libaom-av1 -cpu-used 8 -pix_fmt yuv420p -c:a libopus -b:a 448k -t 5

gen vp9-opus.webm -f lavfi -i "$V720" -f lavfi -i "sine=frequency=440:duration=5" \
  -c:v libvpx-vp9 -b:v 2M -deadline realtime -cpu-used 8 -row-mt 1 -pix_fmt yuv420p \
  -c:a libopus -b:a 128k -t 5

gen clip.mov -f lavfi -i "$V720" -f lavfi -i "sine=frequency=440:duration=5" \
  -c:v libx264 -profile:v high -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 192k -t 5

gen clip.m2ts -i "$FIX/clip.mov" -c:v copy -c:a ac3 -b:a 448k -muxdelay 0 -f mpegts -t 5

gen dts.mkv -f lavfi -i "$V720" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=3" \
  -map 0:v -map 1:a -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a dca -strict -2 -b:a 768k -t 3

gen truehd.mkv -f lavfi -i "$V720" \
  -f lavfi -i "aevalsrc=0.6*sin(2*PI*440*t)|0.6*sin(2*PI*550*t)|0.5*sin(2*PI*660*t)|0.5*sin(2*PI*880*t)|0.4*sin(2*PI*330*t)|0.4*sin(2*PI*220*t):s=5.1:d=3" \
  -map 0:v -map 1:a -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a truehd -strict -2 -t 3

gen portrait.mp4 -f lavfi -i "$VPORT" -f lavfi -i "sine=frequency=440:duration=4" \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 192k -t 4

gen long-1080p.mp4 -f lavfi -i "testsrc2=duration=30:size=1920x1080:rate=30" -f lavfi -i "sine=frequency=440:duration=30" \
  -c:v libx264 -profile:v high -preset veryfast -pix_fmt yuv420p -g 60 -c:a aac -b:a 192k -t 30

gen large-1080p.mp4 -f lavfi -i "testsrc2=duration=60:size=1920x1080:rate=30" -f lavfi -i "sine=frequency=440:duration=60" \
  -c:v libx264 -profile:v high -level 4.2 -b:v 18M -maxrate 20M -bufsize 40M -preset veryfast -pix_fmt yuv420p -g 60 \
  -c:a aac -b:a 192k -t 60

gen audio-71.wav -f lavfi -i "aevalsrc=0.5*sin(2*PI*440*t)|0.5*sin(2*PI*550*t)|0.4*sin(2*PI*660*t)|0.4*sin(2*PI*880*t)|0.3*sin(2*PI*330*t)|0.3*sin(2*PI*220*t)|0.2*sin(2*PI*110*t)|0.2*sin(2*PI*90*t):s=7.1:d=3" -t 3

gen audio.flac -f lavfi -i "sine=frequency=440:duration=6" -c:a flac -t 6
gen audio.m4a  -f lavfi -i "sine=frequency=440:duration=6" -c:a aac -b:a 128k -t 6
gen audio.mp3  -f lavfi -i "sine=frequency=440:duration=8" -c:a libmp3lame -q:a 4 -t 8
gen audio.ogg  -f lavfi -i "sine=frequency=440:duration=6" -c:a libvorbis -q:a 4 -t 6
gen audio.wav  -f lavfi -i "sine=frequency=440:duration=5" -c:a pcm_s16le -t 5

echo "fixtures ready in $FIX/"
