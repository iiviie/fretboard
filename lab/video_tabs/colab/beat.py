"""python beat.py: keeps the notebook visibly at work, because Colab ends a machine whose cells are quiet, whatever runs behind them.
Prints a line when the machine changes state; ends when nobody could reach it for ten minutes."""
import re, sys, time
import cjob

last, lost, seen = None, None, time.time()
while True:
    try:
        said = cjob.cell('import os,time;time.sleep(20);print("BEAT",os.cpu_count(),os.path.exists("/content/weights/tab.onnx"),round(os.getloadavg()[0]))', 90)
    except (SystemExit, Exception) as problem:
        said = f"no answer: {type(problem).__name__}"
    found = re.search(r"BEAT (\d+) (\w+) (\d+)", said)
    now = f"{found[1]} cores, " + ("set up" if found[2] == "True" else "EMPTY: it was wiped") if found else "no answer"
    if now != last:
        print(time.strftime("%H:%M:%S"), now, flush=True)
        last = now
    if found:
        seen = time.time()
    elif time.time() - seen > 600:
        sys.exit("gone for ten minutes")
    time.sleep(15)
