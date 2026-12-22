"""How the onset / soft / slide outputs separate the articulations.  python howstats.py MODEL.onnx"""
import numpy as np
from howcheck import *
from video_tabs import ear
M=sys.argv[1]; z=np.load(DATA/"synth/val2/labels.npz"); A=np.load(DATA/"synth/val2/audio.npy",mmap_mode="r"); P=[]
for i in range(0,48):
    r=[dict(t=float(n[0]),midi=int(n[3]),how="bend" if n[5]>.5 else KIND[int(n[4])]) for n in z["notes"][z["take"]==i] if n[4]!=4]
    if any(n["how"]!="pick" for n in r): P.append(("synth",r,ear.posteriors(A[i].astype("float32")/32000,ear.SR,M)))
for k in("killshot","reflections"):
    y,sr,r,sp=clip(k); P.append(("astra",[dict(n,how=sym(n["sym"])) for n in r],ear.posteriors(y,sr,M)))
D=[]
for g,r,p in P:
    n=ear.decode(p)
    for i,j in match(r,n):
        a=int(round(n[j]["t"]*ear.FPS)); m=n[j]["midi"]-38; w=slice(max(0,a-3),a+4)
        prev=any(abs(q["midi"]-n[j]["midi"])<=5 and q["midi"]!=n[j]["midi"] and q["t"]<n[j]["t"]-.03 and q["off"]>n[j]["t"]-.06 for q in n)
        D.append((g,r[i]["how"],p["onset"][w,m].max(),p["soft"][w,m].max(),p["slide"][w,m].max(),prev))
for g in("synth","astra"):
    for h in("pick","hammer","pull","slide"):
        q=[d for d in D if d[0]==g and d[1]==h]; v=np.array([[d[2],d[3],d[4],d[5]] for d in q],float)
        print(g,h,len(q),"median on/soft/slide",np.round(np.median(v,0)[:3],2),"has prev",v[:,3].mean().round(2),"| legato if soft>k*on:",{k:round(float(((v[:,1]>k*v[:,0])&(v[:,3]>0)).mean()),2) for k in(.3,.5,.7,.83,1,1.5)},"soft>.3",round(float((v[:,1]>.3).mean()),2))
