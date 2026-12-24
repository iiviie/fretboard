"""GuiFiR-Vid (kmu-ee-ailab, 2026; for non-commercial research): 1,030 clips of ten seconds from public lessons, frames labelled with the tab of the moment, the capo, the fretboard's corners and fingertips.
Its 100 test clips are the fresh exam: nothing here was set or trained on GuiFiR before 2026-12-24.   python guifir.py facts | show KEY:I... | board val|test [WEIGHTS]

RULES, written before the first run (the commits show the order). Everything is tried on `val` (30 clips) first; `test` is read once per finished version, and every reading is listed in the README.
board (one frame, our own eye): the true place of fret n is the corners' homography (nut to 20th fret) with the spacing law, for a board that widens from 43 to 56 mm at its last fret (added after looking at val: the first version took it for a rectangle; then which fret is the last, and how wide it is there, is read off the wires of each clip, `rulers`, and all 100 test clips were checked by eye; test not yet read by any model). A frame is `found` when the net answers with a board; `counted right` when the middle
      error over the frets 1..19 in the picture, half way across, is under half a fret; `every fret` when all of them are. A clip is counted right when the middle error of its frames is.
tab   (the whole pipeline on a clip, the sound as it is, no splitter: one guitar plays alone): a note is right when it starts within .10 s of a labelled column with the same pitch (`notes`), and with the same string and fret too (`tab`). F over each
      clip, mean over clips. Labels skip whole stretches of some clips, and open strings are often left out even at labelled moments (no label with open strings only exists in any file): so only notes of ours within .10 s of a labelled moment count, and an open
      string of ours that no label names counts neither way. Beside it, over whole clips, the same without any note at an open string's pitch: this one sees false notes between labels. One delay per song (at most .2 s) is found from the notes heard without the
      picture, for all methods alike. With and without the picture on the same clips, the difference per song with its 95 % range. The tab printed in the video is not read by anything here.
      Two thirds of the notes missed on val are heard .10 to .25 s off the label (it follows a cursor drawn in the video): the same with .2 s of slack is printed beside the rule, which stays.
      Clips whose channel (player, guitar, room, camera) was in a training are never counted for that training.
All of this was settled on val and by a review of the key on 2026-12-24, before the pipeline read test."""
import sys,json,re; from pathlib import Path; import numpy as np
G=Path.home()/"datasets/guifir/x/GuiFiR"
OUT={"CinnamonGirl_2"}                                                       # board only: the labelled corners do not follow the neck there (seen while checking all 100 straightened necks by eye, before any reading)
CAPO_IN={"CinnamonGirl_2"}                                                    # test clips whose written frets already include the capo (the tab printed in the picture and the pitch both say so)
OWN={"classic_StarWars_1":30.}                                               # clocks that no label number proves; the rest follows from the numbers, see labels()
TUNED={"acoustic_YourName":(-1,)*6,"acoustic_MindOverTime":(-2,-2,0,0,-2,-4)}      # strings that sound otherwise than written, in semitones, high e first (spectra of the clips, without our ears): only pitches move, not strings and frets
SERIES=dict(W="DeathBed JustTheWayYouAre Nandemonaiya TakeMeHomeCountryRoads YlangYlang acoustic_CanonD acoustic_Champions acoustic_Ditto AllOfMe BeatIT Breakeven DieWithASmile HeyJude Minecraft ShapeOfYou Titanium Unstoppable UpsideDown acoustic_Aerosmith acoustic_GoldenHour acoustic_NovemberRain acoustic_RewriteTheStars acoustic_attention acoustic_bad acoustic_lemon",
    Y="CinnamonGirl CantHelpFallingInLove GoldenHour Interstella OceanEyes WeDontTalkAnymore idontwannabeyouanymore",V="acoustic_April acoustic_DemonSlayer acoustic_Mephisto acoustic_Unholy acoustic_YourName acoustic_BlingBang AoNoWaltz ClassroomoftheElite DanDaDan IReallyWanttoStayatYourHouse Rokudenashi SpyFamilyComedy",
    B="TooGoodAtGoodbyes acoustic_TokyoGhoul",S="StudyInAMinor StudyInCMajor Christmas DingDong SilentNight",N="classic_StarWars classic_Neighbor Gladiator KungFuPanda MerryGoRound Metallica Mohicans OnePiece Pirates Pokemon Pokemons Tetris Undertale",
    U="PrincessKaguya Tangled classic_FlyMeToTheMoon acoustic_BunBun acoustic_CloseDoor classic_Nocturne",M="acoustic_OnePage acoustic_OnlyYou acoustic_MindOverTime acoustic_Roses",J="classic_BohemianRapsody classic_Chopin classic_FutureBoy classic_Yesterday",P="Ponyo acoustic_rollin acoustic_Hiroshi",A="acoustic_always classic_ShesGone")
FOLD=dict(first="WYBM",second="VSNUJ")                                       # two trainings, each without one half of the channels; judged only on the half it never saw
def song(k): return k.rsplit("_",1)[0]
def series(k):
    """the channel a clip comes from: one player, guitar, room and camera under many song names (told apart by eye from one picture a song); a song in no list is its own"""
    return next((s for s,v in SERIES.items() if song(k) in v.split()),song(k))
def labels(part):
    """{clip: [dict(n frame number, t when it sounds, shown when its picture is on, tab: six frets counted from the NUT, the high e first, 20 = not written, capo, corners rt rb lb lt in pixels, tips)]}
    The test file counts frets from the capo (22 of its 24 songs with one say so by fingertips and pitch), val from the nut (an open string is written as the capo's fret), train as the song likes.
    Labels are numbered from 0 in test and train, from 1 in val, thirty a second where a number passes the clip's own count of frames, else at the clip's own rate."""
    import cv2; from video_tabs.notes import DATA
    o={}
    for l in open(G/f"annotations/guifir_{part}_coco_anno_box.jsonl"):
        q=json.loads(l); k,f=q["filename"].split("/"); s=q["frame_width"]/640; P=q.get("frame_gt_pose") or {}; up=q["frame_capo"]*(part=="test" and k not in CAPO_IN)
        o.setdefault(k,[]).append(dict(n=int(re.search(r"_(\d+)\.png",f)[1]),tab=[f if f==20 else f+up for f in q["frame_tab"]],capo=q["frame_capo"],size=(q["frame_width"],q["frame_height"]),corners={c:np.array(P[c])*s for c in("rt","rb","lb","lt") if P.get(c) is not None},tips={int(c):np.array(P[c][:2])*s for c in("4","8","12","16","20") if P.get(c) is not None and P[c][2]>0}))
    f=DATA/f"judge/guifir_late_{part}.json"; late=json.loads(f.read_text()) if f.exists() else {}
    for k,v in o.items():
        v.sort(key=lambda q:q["n"])
        if part=="train":                                                      # which clock and which way of counting: guifir_auto.decide
            for q in v: q["shown"]=q["t"]=q["n"]/30
            continue
        c=cv2.VideoCapture(str(video(k))); r,N=c.get(5),int(c.get(7)); first=int(part=="val"); r=OWN.get(k,30. if max(q["n"] for q in v)-first>=N or abs(r-30)<.2 else r)
        for q in v: q["shown"]=(q["n"]-first)/r; q["t"]=q["shown"]+late.get(song(k),0.)
    return o
def frames(k,Q):
    """[(label, its picture)]"""
    import cv2
    c=cv2.VideoCapture(str(video(k))); r=c.get(5); N=int(c.get(7)); W={}; o=[]
    for q in Q: W.setdefault(min(N-1,int(round(q["shown"]*r+1e-6))),[]).append(q)
    for i in range(N):
        ok,f=c.read()
        if not ok: break
        for q in W.get(i,[]): w,h=q["size"]; o.append((q,cv2.resize(f,(w,h)) if f.shape[1]!=w else f))
    assert len(o)==len(Q),(k,len(o),len(Q)); return o
def video(k): return G/f"raw_clips/{k}.mp4"
def place(q,nut=43.,wide=56.,last=20):
    """pixel of (fret, across) in this frame, by the labelled corners. A board is no rectangle: 43 mm wide at the nut, some 56 where it ends (fret 19 on many classical guitars, 20 else); taken for one it gives a perspective that is not there (first tried so, up to 1.5 frets wrong)"""
    import cv2
    X=lambda n:650*(1-2**(-np.asarray(n,float)/12)); E=X(last); half=lambda x:(nut+(wide-nut)*x/E)/2
    H,_=cv2.findHomography(np.float32([[0,-nut/2],[0,nut/2],[E,wide/2],[E,-wide/2]]),np.float32([q["corners"][x] for x in("rt","rb","lb","lt")]))
    def at(n,v): n,v=np.broadcast_arrays(np.asarray(n,float),np.asarray(v,float)); x=X(n); return cv2.perspectiveTransform(np.float32(np.stack([x,(2*v-1)*half(x)],1))[None],H)[0]
    return at
def fret(q,p,U):
    """(fret, across) of pixels, by the labelled corners: place() backwards"""
    import cv2
    X=lambda n:650*(1-2**(-n/12)); last,wide=U[:2]; H,_=cv2.findHomography(np.float32([[0,-21.5],[0,21.5],[X(last),wide/2],[X(last),-wide/2]]),np.float32([q["corners"][x] for x in("rt","rb","lb","lt")])); z=cv2.perspectiveTransform(np.float32(p)[None],np.linalg.inv(H))[0]
    x=np.clip(z[:,0],-60,600); return -12*np.log2(1-x/650),.5+z[:,1]/(43+(wide-43)*x/X(last))
def rulers(part):
    """{clip: (last fret, width there, how clearly the law lands on wires, runner-up)}: which board the corners belong to, read off the wires of the clip itself (up to eight frames), without our own eye"""
    import cv2; from video_tabs.notes import DATA; f=DATA/f"judge/guifir_rulers_{part}.json"
    if f.exists(): return {k:((20,56.,*v[2:]) if k=="TooGoodAtGoodbyes_1" else v) for k,v in json.loads(f.read_text()).items()}          # a coin toss there (.56 to .52); the double dot stands at 12 only with 20 frets, as in the test clips of the same song
    O={}
    for k,Q in labels(part).items():
        F=[(q,cv2.cvtColor(f,cv2.COLOR_BGR2GRAY)) for q,f in frames(k,[Q[i] for i in np.unique(np.linspace(0,len(Q)-1,min(8,len(Q))).astype(int))])]
        R=[]
        for last in (18,19,20,21,22):
            for wide in (50.,53.,56.,59.,62.):
                n=np.arange(0,last+1e-6,1/16); v=np.linspace(.12,.88,24); S=[]
                for q,g in F:
                    p=place(q,43.,wide,last)(np.repeat(n,24),np.tile(v,len(n))); z=cv2.remap(g,p[:,0].reshape(len(n),24).astype("float32"),p[:,1].reshape(len(n),24).astype("float32"),cv2.INTER_LINEAR).astype("float32"); S.append(z)
                z=np.median(np.stack(S),0); e=np.abs(z-cv2.blur(z,(1,13))); e=np.minimum(e,40).mean(1); e=(e-cv2.blur(e[:,None],(1,33))[:,0])/(e.std()+1e-6)   # thin lines right across the board
                w=[e[max(0,int(m*16)-2):int(m*16)+3].max() for m in range(1,last)]; h=[e[int((m+.5)*16)-2:int((m+.5)*16)+3].max() for m in range(1,last)]; R.append((float(np.mean(np.minimum(w,3))-np.mean(np.minimum(h,3))),last,wide))
        O[k]=R
    songs={}
    for k in O: songs.setdefault(k.rsplit("_",1)[0],[]).append(k)
    for K in songs.values():                                                                      # one song, one guitar: its clips choose the last fret together
        m={n:float(np.mean([max(x[0] for x in O[k] if x[1]==n) for k in K])) for n in (18,19,20,21,22)}; a,b=sorted(m,key=lambda n:-m[n])[:2]
        for k in K: x=max(x for x in O[k] if x[1]==a); O[k]=(a,x[2],round(m[a],2),(b,round(m[b],2)))
    f.write_text(json.dumps(O)); return O
def board(part,weights):
    import cv2,time; from video_tabs import boardnet as bn
    net=bn.load(weights); L=labels(part); U=rulers(part); C=[]; t=time.time()
    for k,Q in L.items():
        if k in OUT: continue
        R=[]
        for q,f in frames(k,Q): w,h=q["size"]; n=np.arange(1,min(20,U[k][0]+1)); p=place(q,43.,U[k][1],U[k][0])(n,.5); inn=(p[:,0]>0)&(p[:,0]<w)&(p[:,1]>0)&(p[:,1]<h); b=bn.look(net,f); R.append(None if b is None else b.fret(p[inn])[:,0]-n[inn])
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
            P=place(q)
            for fr in range(21): p=P(np.array([fr,fr]),np.array([0.,1.])); cv2.line(f,tuple(int(v) for v in p[0]),tuple(int(v) for v in p[1]),(255,200,0) if fr%12 else (0,255,255),1)
            cv2.putText(f,f"{k} #{q['n']} tab {q['tab']} capo {q['capo']}",(20,50),0,1.3,(255,255,255),3); R.append(cv2.resize(f,(960,int(960*f.shape[0]/f.shape[1]))))
        cv2.imwrite("/private/tmp/claude-503/s/030953949433/scratchpad/guifir.png",np.vstack(R))
