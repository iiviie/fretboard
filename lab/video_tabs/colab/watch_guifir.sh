# reports when a training of guifir.sh ends, fails, or the page is gone (the machine is switched off soon after): bash watch_guifir.sh PATTERN
cd "$(dirname "$0")"; miss=0
for i in $(seq 400); do
  o=$(python3 run.py 'import subprocess
print(subprocess.run("tail -n 400 /content/guifir.log",shell=True,capture_output=True,text=True).stdout)' 50 2>&1)
  echo "$o" | grep -qE "training|loss" && miss=0 || miss=$((miss+1)); [ $miss -ge 3 ] && { echo "PAGE GONE: $(echo "$o" | tail -2 | cut -c1-200)"; exit 1; }
  echo "$o" | grep -qE "$1" && { echo "$o" | grep -E "STEP|before|training|ALL|FAILED"; exit 0; }
  echo "$o" | grep -qE "Traceback|FAILED|out of memory" && { echo "LOOK"; echo "$o" | tail -15; exit 1; }
  sleep 100
done
