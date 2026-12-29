#!/usr/bin/env bash
# Generate test fixtures for NebulaConvert v2 test agents.
# Memory-safe: single-threaded encoders (sandbox has ~2GB RAM).
# 4K clips are 2s to keep x265 fast; others 5-8s.
set -uo pipefail
FF=$(ls -d /home/user/tools/ffmpeg-*-amd64-static/ffmpeg)
OUT=/home/user/nebulaconvert-v2/tests/fixtures
mkdir -p "$OUT"
cd "$OUT"
log(){ echo "[fix] $1"; }

# --- 4K HEVC MKV with E-AC-3 5.1 (flagship 4K audio-fallback test) ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=3840x2160:rate=24:duration=2 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=550:sample_rate=48000:duration=2" \
  -map 0:v -map 1:a -map 2:a -map 3:a -map 4:a -map 5:a \
  -c:v libx265 -preset ultrafast -threads 1 -x265-params pools=1:frame-threads=1 \
  -pix_fmt yuv420p -profile:v main -c:a eac3 -b:a 640k -ac 6 -ar 48000 -shortest \
  -metadata title="4K HEVC EAC3 Test" 4k-hevc-eac3.mkv && log "4k-hevc-eac3.mkv" || log "FAIL 4k-hevc-eac3"

# --- 4K HEVC with 7.1 audio (rich audio test) ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=3840x2160:rate=24:duration=2 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=550:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=660:sample_rate=48000:duration=2" \
  -f lavfi -i "sine=frequency=770:sample_rate=48000:duration=2" \
  -map 0:v -map 1:a -map 2:a -map 3:a -map 4:a -map 5:a -map 6:a -map 7:a \
  -c:v libx265 -preset ultrafast -threads 1 -x265-params pools=1:frame-threads=1 \
  -pix_fmt yuv420p -profile:v main -c:a eac3 -b:a 768k -ac 8 -ar 48000 -shortest 4k-hevc-71.mkv && log "4k-hevc-71.mkv" || log "FAIL 4k-hevc-71"

# --- 1080p H.264 MKV with AC-3 5.1 ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1920x1080:rate=24:duration=6 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=6" \
  -f lavfi -i "sine=frequency=660:sample_rate=48000:duration=6" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=6" \
  -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=6" \
  -f lavfi -i "sine=frequency=550:sample_rate=48000:duration=6" \
  -map 0:v -map 1:a -map 2:a -map 3:a -map 4:a -map 5:a \
  -c:v libx264 -preset ultrafast -threads 1 -profile:v high -pix_fmt yuv420p \
  -c:a ac3 -b:a 448k -ac 6 -ar 48000 -shortest 1080p-h264-ac3.mkv && log "1080p-h264-ac3.mkv" || log "FAIL 1080p-ac3"

# --- AV1 WebM with Opus 5.1 ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1280x720:rate=24:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=5" \
  -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=5" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=5" \
  -f lavfi -i "sine=frequency=550:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -map 2:a -map 3:a -map 4:a -map 5:a \
  -c:v libaom-av1 -cpu-used 8 -crf 40 -threads 1 -pix_fmt yuv420p \
  -c:a libopus -b:a 384k -ac 6 -ar 48000 -shortest av1-opus51.webm && log "av1-opus51.webm" || log "FAIL av1"

# --- VP9 WebM with Opus stereo ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1280x720:rate=30:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -c:v libvpx-vp9 -b:v 2M -threads 1 -pix_fmt yuv420p \
  -c:a libopus -b:a 128k -ac 2 -ar 48000 -shortest vp9-opus.webm && log "vp9-opus.webm" || log "FAIL vp9"

# --- Audio-only formats ---
"$FF" -y -v error -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=8" -c:a libmp3lame -b:a 320k -ar 44100 audio.mp3 && log "audio.mp3"
"$FF" -y -v error -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=6" -c:a flac -ar 48000 audio.flac && log "audio.flac"
"$FF" -y -v error -f lavfi -i "sine=frequency=220:sample_rate=44100:duration=5" -c:a pcm_s16le -ar 44100 audio.wav && log "audio.wav"
"$FF" -y -v error -f lavfi -i "sine=frequency=330:sample_rate=44100:duration=6" -c:a libvorbis -q:a 5 audio.ogg && log "audio.ogg"
"$FF" -y -v error -f lavfi -i "sine=frequency=550:sample_rate=44100:duration=6" -c:a aac -b:a 256k -ar 44100 audio.m4a && log "audio.m4a"

# --- M2TS / MOV ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1920x1080:rate=24:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -profile:v high -pix_fmt yuv420p \
  -c:a ac3 -b:a 384k -ac 2 -ar 48000 -shortest -f mpegts clip.m2ts && log "clip.m2ts" || log "FAIL m2ts"
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1280x720:rate=24:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -ar 48000 -shortest clip.mov && log "clip.mov" || log "FAIL mov"

# --- small-4k.mp4 (3s HEVC) ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=3840x2160:rate=24:duration=3 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
  -map 0:v -map 1:a -c:v libx265 -preset ultrafast -threads 1 -x265-params pools=1:frame-threads=1 \
  -pix_fmt yuv420p -profile:v main -c:a aac -b:a 192k -ac 2 -ar 48000 -shortest small-4k.mp4 && log "small-4k.mp4" || log "FAIL small-4k"

# --- long-1080p.mp4 (30s streaming/large-file test) ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1920x1080:rate=24:duration=30 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=30" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -ar 48000 -shortest long-1080p.mp4 && log "long-1080p.mp4" || log "FAIL long"

# --- DTS / TrueHD MKV ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1280x720:rate=24:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a dca -b:a 768k -ac 6 -ar 48000 -shortest dts.mkv && log "dts.mkv" || log "FAIL dts"
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1280x720:rate=24:duration=5 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=5" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a truehd -ac 6 -ar 48000 -shortest truehd.mkv && log "truehd.mkv" || log "FAIL truehd"

# --- portrait / 60fps ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1080x1920:rate=30:duration=4 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=4" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -ar 48000 -shortest portrait.mp4 && log "portrait.mp4" || log "FAIL portrait"
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=1920x1080:rate=60:duration=4 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=4" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -threads 1 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ac 2 -ar 48000 -shortest 1080p60.mp4 && log "1080p60.mp4" || log "FAIL 60fps"

# --- unsupported containers / codecs (honesty tests) ---
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=720x480:rate=30:duration=3 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
  -c:v mpeg2video -q:v 5 -c:a mp2 -b:a 192k mpeg2.ts && log "mpeg2.ts" || log "FAIL mpeg2"
"$FF" -y -v error -threads 1 -f lavfi -i testsrc2=size=640x360:rate=30:duration=3 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 128k h264.avi && log "h264.avi" || log "FAIL h264.avi"

# --- multichannel (7.1 FLAC inside MKV) — tiny on purpose; tests the 8-channel AAC policy path ---
"$FF" -y -v error -threads 2 -f lavfi -i testsrc2=size=320x180:rate=24:duration=2 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -map 0:v -map 1:a -c:v libx264 -preset ultrafast -tune fastdecode -pix_fmt yuv420p \
  -c:a flac -ac 8 -ar 48000 -shortest multichan-71.mkv && log "multichan-71.mkv" || log "FAIL multichan-71"

log "ALL DONE"
ls -lh "$OUT"
