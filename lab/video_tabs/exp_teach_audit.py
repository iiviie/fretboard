"""Look at the labels: for random certain labels, the neck at that moment (flattened), with the numbered wires and the spot the label names.
python exp_teach_audit.py SEED OUT.jpg [n]"""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from video_tabs import sharp,watch,frets; from video_tabs.notes import *
from exp_teach_labels import neck; from exp_teach import reels,certain,choices,NEVER
def frame(k,t):
    import subprocess; w,h=watch.probe(DATA/f"reels/{k}.mp4"); s=min(1,1280/max(w,h)); w,h=round(w*s/2)*2,round(h*s/2)*2; return w,h
if __name__=="__main__":
    r=np.random.default_rng(int(sys.argv[1])); n=int(sys.argv[3]) if len(sys.argv)>3 else 16; L=reels(); F=pickle.load(open(DATA/"judge/number_f.pkl","rb")); T=json.loads((DATA/"necks/truth.json").read_text()); out=[]; K=r.permutation([k for k in L if k not in NEVER])[:n//2]
    for k in K:
        ns=[x for x in L[k] if certain(x) and choices(x)>=2]; ns=[ns[i] for i in r.permutation(len(ns))[:2]]; Fr=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(Fr); seen=pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1]
        for x in ns:
            i=int(round((x["t"]+.05)*10))
            for c,(idx,d) in enumerate(seen):
                g=neck(f"{k}_{c}",F,T); j=np.flatnonzero(np.asarray(idx)==i)
                if not g or not len(j): continue
                im=sharp.cut(Fr[:,y0:y1,x0:x1],d,int(j[0])); med=im.mean(); im=np.clip(im*max(1,90/max(med,1)),0,255).astype("uint8"); s=im.shape[1]/d["strip"].shape[1]; law=g[0]["law"]; st=int(np.argmax(x["q"])); f=x["midi"]-OPEN[st]
                X=lambda q:float(frets.law(law,q))*s
                for q in range(0,23):
                    if 0<X(q)<im.shape[1]: cv2.line(im,(int(X(q)),18),(int(X(q)),30),(0,255,255),2); cv2.putText(im,str(q),(int(X(q))-8,14),0,.5,(0,255,255),1)
                a,b=X(max(0,f-1)),X(f); cv2.rectangle(im,(int(min(a,b)),32),(int(max(a,b)),156),(0,255,0),2); im=cv2.resize(im,(1200,120)); bar=np.zeros((20,1200,3),"uint8"); cv2.putText(bar,f"{k} t={x['t']:.2f} pitch {x['midi']} -> string {NAMES[st]} fret {f}  q={max(x['q']):.2f} other frets {[x['midi']-o for o in OPEN if 0<=x['midi']-o<=22]}",(4,15),0,.5,(255,255,255),1); out.append(np.vstack([bar,im])); break
    cv2.imwrite(sys.argv[2],np.vstack(out)); print(len(out))
