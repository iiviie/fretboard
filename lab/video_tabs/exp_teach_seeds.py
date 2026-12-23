"""Is it luck? The taught sides made with several seeds, on the held-out player (resampled by performance: amp, mix and hg are the same playing) and the filmed clips.
python exp_teach_seeds.py side files..."""
import os; os.environ["OMP_NUM_THREADS"]="1"
from exp_teach_judge import *; from concurrent.futures import ProcessPoolExecutor
from evaluate import DEV,HG,TEST
GT=[k for k in DEV+HG+TEST if k[:2]=="gt" and not k.endswith("_di")]; FILM=["killshot","reflections","zeher_yt","zeher_ig"]
def one(a):
    k,fs=a; torch.set_num_threads(1); net=tn.load(str(DATA/"models/live/tab.pt")); c=feats(k)[0]; end=int(c["T"])/tn.FPS-.1; r=[x for x in load(DATA/f"ref/{k[:4] if k[:2]=='gt' else k}.json")["notes"] if x["t"]<end]; sp=(r[0]["t"]-.1,min(r[-1]["off"],end)); nt=json.loads((P/f"notes_{k}.json").read_text()); o=[]; finger.W["voice"]=1.2
    for f in ["",*fs]: p=hears(teach.load(f,net) if f else teach.Side(net,3).eval(),c); o.append((float(np.mean(names(p,r).argmax(1)==[x["string"] for x in r])),score(r,finger.assign([dict(x,voice=v) for x,v in zip(nt,voice(names(p,nt)))]),span=sp)["tab"]["f"]))
    return k,o
if __name__=="__main__":
    fs=sys.argv[1:]
    with ProcessPoolExecutor(2) as ex: R=dict(ex.map(one,[(k,fs) for k in GT+FILM]))
    json.dump(R,open(P/"judge_seeds.json","w")); rng=np.random.default_rng(0); W=sorted({k[:4] for k in GT})
    for z,t in ((0,"right string, told the notes"),(1,"finished tab, sound only")):
        for i,f in enumerate(["as it is (t2)",*fs]):
            d={w:[R[k][i][z]-R[k][0][z] for k in GT if k[:4]==w] for w in W}; bt=[np.mean(sum((d[w] for w in rng.choice(W,len(W))),[])) for _ in range(4000)]; m=[np.mean(d[w]) for w in W]
            print("%s | %-34s player %.3f (%+.3f, 95 %% %+.3f..%+.3f, performances better %d worse %d) | filmed %.3f  %s"%(t,Path(f).stem,np.mean([R[k][i][z] for k in GT]),np.mean([R[k][i][z]-R[k][0][z] for k in GT]),*np.percentile(bt,(2.5,97.5)),sum(x>.01 for x in m),sum(x<-.01 for x in m),np.mean([R[k][i][z] for k in FILM]),[round(R[k][i][z],2) for k in FILM]))
