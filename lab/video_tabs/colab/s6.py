import subprocess,os,re
for n in ("train","train_f1","train_d1","train_tab"):
    p=f"/content/{n}.log"
    if os.path.exists(p):
        s=[l for l in open(p).read().splitlines() if re.search(r"\d loss|th 0\.[345]|rror|out of mem|best|string",l)]; print("==",n); print("\n".join(("TRAINFAIL " if re.search("rror|out of mem",l) else "")+l[:170] for l in s[-5:]))
print("== boot",open("/content/boot.log").read().split("\n")[-2]); print("CKPT"," ".join(sorted(f for f in os.listdir("/content/lab/data/models") if re.match(r"(g3|f1|d1|t1)_",f)))); print(subprocess.run("nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader; tail -n 1 /content/split.log; grep -c "rror" /content/lab/amped.log /content/split.log | tr "\n" " "; for s in eg g sp; do echo -n \"$s $(ls /content/lab/data/synth/$s 2>/dev/null | wc -l)  \"; done",shell=True,capture_output=True,text=True).stdout)
