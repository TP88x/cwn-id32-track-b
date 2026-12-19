#!/usr/bin/env bash
# Convert Playwright videos (webm) to GIF evidence within the limits of TEST-PLAN 2.4:
#   10 fps · width 960 px · ≤ 20 s · ≤ 3 MB per file · total ≤ 80 MB
# Usage (from app/):
#   test/e2e/tools/to-gif.sh                       # all test/e2e/test-results/videos/TC-*.webm → evidence/gif/
#   test/e2e/tools/to-gif.sh TC-R1-1 TC-R1-2        # only these ids
#   IN_DIR=… OUT_DIR=… test/e2e/tools/to-gif.sh     # override folders
# If a GIF exceeds 3 MB it is re-encoded with fewer colours, then trimmed (keeping the end,
# where the result banner is) until it fits.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/../../.." && pwd)"
IN_DIR="${IN_DIR:-$APP/test/e2e/test-results/videos}"
OUT_DIR="${OUT_DIR:-$APP/evidence/gif}"
MAX_BYTES=$((3 * 1024 * 1024))
TOTAL_MAX=$((80 * 1024 * 1024))
MAX_SEC=20
mkdir -p "$OUT_DIR"
TMP="$(mktemp -d /tmp/to-gif.XXXXXX)"; trap 'rm -rf "$TMP"' EXIT

dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" 2>/dev/null | awk '{printf "%.2f", ($1=="N/A"||$1=="")?0:$1}'; }

encode() { # in out colors start_sec len_sec
  ffmpeg -v error -y -ss "$4" -t "$5" -i "$1" \
    -vf "fps=10,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=$3:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
    -loop 0 "$2"
}

convert_one() {
  local in="$1" id out d start len size colors
  id="$(basename "$in" .webm)"; out="$OUT_DIR/$id.gif"
  # webm from Playwright often lacks duration metadata → remux first
  ffmpeg -v error -y -i "$in" -c copy "$TMP/$id.webm" 2>/dev/null || cp "$in" "$TMP/$id.webm"
  d="$(dur "$TMP/$id.webm")"; [ "$d" = "0.00" ] && d="$MAX_SEC"
  len="$MAX_SEC"; start=0
  if awk "BEGIN{exit !($d > $MAX_SEC)}"; then start="$(awk "BEGIN{printf \"%.2f\", $d - $MAX_SEC}")"; fi
  for colors in 64 32 16; do
    encode "$TMP/$id.webm" "$out" "$colors" "$start" "$len"
    size=$(stat -c %s "$out"); [ "$size" -le "$MAX_BYTES" ] && break
  done
  while [ "$size" -gt "$MAX_BYTES" ] && awk "BEGIN{exit !($len > 4)}"; do
    start="$(awk "BEGIN{printf \"%.2f\", $start + 2}")"; len="$(awk "BEGIN{printf \"%.2f\", $len - 2}")"
    encode "$TMP/$id.webm" "$out" 16 "$start" "$len"; size=$(stat -c %s "$out")
  done
  printf '%-14s %6.1fs → %7d bytes  %s\n' "$id" "$d" "$size" "$([ "$size" -le "$MAX_BYTES" ] && echo ok || echo 'OVER 3MB')"
}

if [ $# -gt 0 ]; then files=(); for id in "$@"; do files+=("$IN_DIR/$id.webm"); done
else shopt -s nullglob; files=("$IN_DIR"/TC-*.webm); fi
[ ${#files[@]} -eq 0 ] && { echo "no webm in $IN_DIR"; exit 1; }
for f in "${files[@]}"; do [ -f "$f" ] && convert_one "$f" || echo "missing $f"; done

total=$(find "$OUT_DIR" -name '*.gif' -printf '%s\n' | awk '{s+=$1} END{print s+0}')
echo "total $(find "$OUT_DIR" -name '*.gif' | wc -l) GIF = $total bytes ($(awk "BEGIN{printf \"%.1f\", $total/1048576}") MB · limit 80 MB)"
[ "$total" -le "$TOTAL_MAX" ] || { echo "TOTAL OVER 80 MB"; exit 3; }
