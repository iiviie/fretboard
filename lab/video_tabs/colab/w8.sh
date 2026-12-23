# w8.sh CELLFILE LOG REGEX : until LOG on the machine shows REGEX or an error
cd "$(dirname "$0")"; export CELL=$1; [ -f $1 ] || python3 run.py 'print(1)' 30 > /dev/null
for i in $(seq 120); do o=$(python3 run.py "print(chr(10).join(l[:230] for l in open('/content/$2').read().splitlines() if 'Warn' not in l)[-3000:])" 40 2>&1); echo "$o" | grep -qE "$3|rror|STOPPED" && break; sleep 75; done; echo "$o"
