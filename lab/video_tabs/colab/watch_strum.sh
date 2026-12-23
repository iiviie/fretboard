# watch_strum.sh WORD : reports once WORD (a regex) stands in strum.log, or when something broke or stopped
cd "$(dirname "$0")"
for i in $(seq 500); do
  o=$(python3 run.py '!tail -n 40 /content/strum.log' 60 2>&1)
  echo "$o" | grep -qE "$1" && { echo "$o" | tail -14; exit 0; }
  echo "$o" | grep -qE "Traceback|out of memory|MISSING|failed its checks|No space" && { echo "LOOK"; echo "$o" | tail -16; exit 1; }
  sleep 150
done
