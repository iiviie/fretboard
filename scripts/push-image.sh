#!/bin/sh
# Sends a container image, as `docker save` wrote it (.tar or .tar.gz), to Cloudflare's registry and
# prints the name with its digest, for the "images" of wrangler.video.jsonc or wrangler.songs.jsonc.
# No Docker needed: the images are built on GitHub's machines. Needs crane (brew install crane) and
# `wrangler login` on the account of the config.
#
#   scripts/push-image.sh video-reader.tar.gz video-reader:1
#   REGISTRY=localhost:5000/x scripts/push-image.sh …     # somewhere else, without signing in: to try it
set -eu
[ $# = 2 ] || { echo 'usage: scripts/push-image.sh <image.tar[.gz]> <name:tag>' >&2; exit 2; }
file=$1 name=$2
host=registry.cloudflare.com
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
# The password lasts minutes and stays in a folder that goes with this script.
export DOCKER_CONFIG="$work"

tar=$file
case $file in *.gz) tar=$work/image.tar; gzip -dc "$file" > "$tar" ;; esac

if [ -z "${REGISTRY:-}" ]; then
  account=$(sed -n 's|.*registry\.cloudflare\.com/\([0-9a-f]\{32\}\)/.*|\1|p' "$root/wrangler.video.jsonc" | head -1)
  [ -n "$account" ] || { echo 'no account in wrangler.video.jsonc' >&2; exit 1; }
  REGISTRY=$host/$account
  npx wrangler containers registries credentials "$host" --push --pull --json --expiration-minutes 60 > "$work/pass.json"
  user=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).username' "$work/pass.json")
  node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).password)' "$work/pass.json" |
    crane auth login "$host" --username "$user" --password-stdin >&2
fi

crane push "$tar" "$REGISTRY/$name" >&2
# What is there now, not what was meant to be sent.
echo "$REGISTRY/${name%%:*}@$(crane digest "$REGISTRY/$name")"
