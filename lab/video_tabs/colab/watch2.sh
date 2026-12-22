# watch2.sh REGEX : until the status shows it (or an error), then prints the status
cd "$(dirname "$0")"; export CELL=cell2
for i in $(seq 150); do o=$(python3 run.py s6.py 60 2>&1); echo "$o" | grep -qE "$1" && break; echo "$o" | grep -qE "OutOfMemory|RuntimeError|out of memory|ValueError|KeyError|TypeError" && break; sleep 90; done; echo "$o"
