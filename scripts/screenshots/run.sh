#!/bin/sh
# Retakes the pictures in .github/screenshots from the current build, with invented sessions.
# usage: scripts/screenshots/run.sh [name ...]     all of them without names, such as desktop-session or mobile-list
#
# The daemon and the browser run in namespaces of their own: no network, no other processes, and a /home that holds
# only the demo's /home/alex. The running claudio service and your own sessions are never touched.
# Needs pnpm build to have run, python3 with Pillow, openssl, pngquant and optipng.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
export DEMO=/tmp/claudio-demo
export PLAYWRIGHT_BROWSERS_PATH="$DEMO/browsers"

rm -rf "$DEMO/home" "$DEMO/shots"
mkdir -p "$DEMO/home/.local/bin" "$DEMO/shots" "$DEMO/app"
if [ ! -f "$DEMO/tls.crt" ]; then
  npm install --silent --prefix "$DEMO" playwright-core@1.58
  "$DEMO/node_modules/.bin/playwright-core" install chromium-headless-shell
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=claudio.example.com -keyout "$DEMO/tls.key" -out "$DEMO/tls.crt" 2>/dev/null
fi
cp "$HERE/claude" "$DEMO/home/.local/bin/claude"
env -i HOME="$DEMO/home" PATH=/usr/bin:/bin node "$REPO/packages/daemon/dist/cli.js" init https://claudio.example.com >/dev/null
python3 "$HERE/demo.py" "$DEMO"

# Everything started in there ends with it: the shell is the first process of its own process namespace.
unshare --map-root-user --mount --net --pid --fork --kill-child --mount-proc sh -eu -c '
  repo=$1; shift
  ip link set lo up
  mount --bind "$repo" "$DEMO/app"
  mount -t tmpfs tmpfs /home
  mkdir /home/alex
  mount --bind "$DEMO/home" /home/alex
  cd /home/alex

  # A live process on record as the terminal that holds the Redis session.
  sleep infinity &
  start=$(sed "s/.*) //" /proc/$!/stat | cut -d " " -f 20)
  session=$(python3 -c "import json, os; print(json.load(open(os.environ[\"DEMO\"] + \"/sessions.json\"))[\"redis\"])")
  printf "{\"pid\":%s,\"procStart\":\"%s\",\"sessionId\":\"%s\",\"cwd\":\"/home/alex/code/weather-api\",\"status\":\"busy\"}" \
    $! "$start" "$session" > ".claude/sessions/$!.json"

  env -i HOME=/home/alex USER=alex SHELL=/bin/bash LANG=en_US.UTF-8 PATH=/home/alex/.local/bin:/usr/bin:/bin \
    node "$DEMO/app/packages/daemon/dist/cli.js" daemon > "$DEMO/daemon.log" 2>&1 &
  timeout 30 sh -c "until curl -s -o /dev/null http://127.0.0.1:8799/; do sleep 0.1; done" || { cat "$DEMO/daemon.log"; exit 1; }
  timeout 180 node "$DEMO/app/scripts/screenshots/shoot.mjs" "$@" || { cat "$DEMO/daemon.log"; exit 1; }
' sh "$REPO" "$@"

for shot in "$DEMO"/shots/*.png; do
  out="$REPO/.github/screenshots/$(basename "$shot")"
  pngquant --quality 85-98 --speed 1 --strip --force -o "$out" "$shot"
  optipng -quiet -o2 "$out"
done
