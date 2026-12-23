# watch_board.sh STEP : reports once the check at STEP is written, or when the run broke
cd "$(dirname "$0")"
for i in $(seq 400); do
  o=$(python3 run.py '!grep -vE "done, .* kept" /content/board.log | tail -n 24' 60 2>&1)
  echo "$o" | grep -qE "Traceback|out of memory|RuntimeError|stopped, going on" && { echo "BROKE"; echo "$o" | tail -14; exit 1; }
  n=$(echo "$o" | grep -oE "saved step [0-9]+" | tail -1 | grep -oE "[0-9]+"); [ -n "$n" ] && [ "$n" -ge "$1" ] && { echo "$o" | tail -9; exit 0; }
  sleep 90
done
