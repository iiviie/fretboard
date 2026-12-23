"""GuiFiR-Vid (kmu-ee-ailab, 2026; for non-commercial research): 1,030 clips of ten seconds from public lessons, frames labelled with the tab of the moment, the capo, the fretboard's corners and fingertips.
Its 100 test clips are the fresh exam: nothing here was set or trained on GuiFiR before 2026-12-24.   python guifir.py facts | show KEY:I... | board val|test [WEIGHTS]

RULES, written before the first run (2026-12-24 03:20). Everything is tried on `val` (30 clips) first; `test` is read once per finished version, and every reading is listed in the README.
board (one frame, our own eye): the true place of fret n is the corners' homography (nut to 20th fret, checked by eye on five frames) with the spacing law. A frame is `found` when the net answers with a board; `counted right` when the middle
      error over the frets 1..19 in the picture, half way across, is under half a fret; `every fret` when all of them are. A clip is counted right when the middle error of its frames is.
tab   (the whole pipeline on a clip, the sound as it is, no splitter: one guitar plays alone): a note is right when it starts within .10 s of a labelled column (labels are video frames, 24 to 30 a second; one constant lag for all clips, measured on val),
      with the same pitch (`notes`), and with the same string and fret too, capo counted (`tab`). F over each clip, mean over clips; beside it the same with the picture taken away. The tab printed in the video is not read by anything here."""
import sys,json,re; from pathlib import Path; import numpy as np
G=Path.home()/"datasets/guifir/x/GuiFiR"
def labels(part):
    """{clip: [dict(n frame number, tab six frets from the low or high string as given, capo, corners rt rb lb lt in pixels, tips)]}"""
    o={}
    for l in open(G/f"annotations/guifir_{part}_coco_anno_box.jsonl"):
        q=json.loads(l); k,f=q["filename"].split("/"); s=q["frame_width"]/640; P=q.get("frame_gt_pose") or {}
        o.setdefault(k,[]).append(dict(n=int(re.search(r"_(\d+)\.png",f)[1]),tab=q["frame_tab"],capo=q["frame_capo"],size=(q["frame_width"],q["frame_height"]),corners={c:np.array(P[c])*s for c in("rt","rb","lb","lt") if P.get(c) is not None},tips={int(c):np.array(P[c][:2])*s for c in("4","8","12","16","20") if P.get(c) is not None and P[c][2]>0}))
    for v in o.values(): v.sort(key=lambda q:q["n"])
    return o
def video(k): return G/f"raw_clips/{k}.mp4"
def place(q):
    """pixel of (fret, across) in this frame, by the labelled corners"""
    import cv2
    H,_=cv2.findHomography(np.float32([[0,0],[0,1],[1,1],[1,0]]),np.float32([q["corners"][x] for x in("rt","rb","lb","lt")])); return lambda n,v: cv2.perspectiveTransform(np.float32([[[(1-2**(-a/12))/(1-2**(-20/12)),b] for a,b in zip(np.broadcast_to(n,np.broadcast(n,v).shape),np.broadcast_to(v,np.broadcast(n,v).shape))]]),H)[0]
def board(part,weights):
    import cv2,time; from video_tabs import boardnet as bn
    net=bn.load(weights); L=labels(part); C=[]; t=time.time()
    for k,Q in L.items():
        c=cv2.VideoCapture(str(video(k))); at={q["n"]:q for q in Q}; i=0; R=[]
        while True:
            ok,f=c.read()
            if not ok: break
            if i in at:
                q=at[i]; w,h=q["size"]; f=cv2.resize(f,(w,h)) if f.shape[1]!=w else f; n=np.arange(1,20); p=place(q)(n,.5); inn=(p[:,0]>0)&(p[:,0]<w)&(p[:,1]>0)&(p[:,1]<h); b=bn.look(net,f); R.append(None if b is None else b.fret(p[inn])[:,0]-n[inn])
            i+=1
        C.append((k,R))
    F=[r for _,R in C for r in R]; ok=lambda r:r is not None and np.isfinite(r).any(); mid=lambda r:abs(np.nanmedian(r))<.5
    print("%s, %s: %d frames | found %.3f | counted right %.3f of all frames | every fret within half %.3f | %.0f s"%(part,Path(weights).stem,len(F),np.mean([ok(r) for r in F]),np.mean([ok(r) and mid(r) for r in F]),np.mean([ok(r) and np.nanmax(np.abs(r))<.5 for r in F]),time.time()-t))
    V=[(k,np.nanmedian([np.nanmedian(r) for r in R if ok(r)]) if any(map(ok,R)) else np.nan,np.mean([ok(r) for r in R])) for k,R in C]; print("clips counted right: %d of %d"%(sum(abs(v)<.5 for _,v,_ in V),len(V)),"| wrong:",[(k,round(float(v),1),round(float(a),2)) for k,v,a in V if not abs(v)<.5]); return C
if __name__=="__main__":
    import cv2,subprocess,pickle
    if sys.argv[1]=="board": from video_tabs.notes import DATA; w=sys.argv[3] if len(sys.argv)>3 else str(DATA/"models/live/board.pt"); C=board(sys.argv[2],w); pickle.dump(C,open(DATA/f"judge/guifir_board_{sys.argv[2]}_{Path(w).stem}.pkl","wb")); sys.exit()
    if sys.argv[1]=="facts":
        from collections import Counter
        for part in("train","val","test"):
            L=labels(part); fr=[q for v in L.values() for q in v]; print(part,len(L),"clips",len(fr),"frames | with four corners",sum(len(q["corners"])==4 for q in fr),"| capo",Counter(q["capo"] for q in fr).most_common(8),"| frame step",Counter(int(b["n"]-a["n"]) for v in L.values() for a,b in zip(v,v[1:])).most_common(4),"| clips missing",sum(not video(k).exists() for k in L)); print("  frets named",Counter(f for q in fr for f in q["tab"]).most_common(24))
        k=next(iter(labels("test"))); print(subprocess.run(["ffprobe","-v","error","-show_entries","stream=codec_type,codec_name,width,height,r_frame_rate,duration","-of","compact",str(video(k))],capture_output=True,text=True).stdout)
        n=0
        for k in labels("test"): n+="audio" in subprocess.run(["ffprobe","-v","error","-show_entries","stream=codec_type","-of","csv=p=0",str(video(k))],capture_output=True,text=True).stdout
        print("test clips with sound:",n)
    else:
        L={**labels("test"),**labels("train")}; R=[]
        for a in sys.argv[2:]:
            k,i=a.split(":"); q=L[k][int(i)]; c=cv2.VideoCapture(str(video(k))); c.set(1,q["n"]); ok,f=c.read(); f=cv2.resize(f,q["size"]); 
            for n,p in q["corners"].items(): cv2.circle(f,tuple(int(v) for v in p),9,(0,0,255),3); cv2.putText(f,n,tuple(int(v) for v in p+12),0,1.,(0,0,255),2)
            for n,p in q["tips"].items(): cv2.circle(f,tuple(int(v) for v in p),6,(0,255,0),-1)
            H,_=cv2.findHomography(np.float32([[0,0],[0,1],[1,1],[1,0]]),np.float32([q["corners"][x] for x in("rt","rb","lb","lt")]))
            for fr in range(21): u=(1-2**(-fr/12))/(1-2**(-20/12)); p=cv2.perspectiveTransform(np.float32([[[u,0],[u,1]]]),H)[0]; cv2.line(f,tuple(int(v) for v in p[0]),tuple(int(v) for v in p[1]),(255,200,0) if fr%12 else (0,255,255),2)
            cv2.putText(f,f"{k} #{q['n']} tab {q['tab']} capo {q['capo']}",(20,50),0,1.3,(255,255,255),3); R.append(cv2.resize(f,(960,int(960*f.shape[0]/f.shape[1]))))
        cv2.imwrite("/private/tmp/claude-503/s/030953949433/scratchpad/guifir.png",np.vstack(R))
