"""A neck with the true frets, the pipeline's best numberings and our own eye's reading under it.   python neck_doubt.py OUTDIR FEATURES VOTES KEY..."""
import sys,json,pickle,cv2,numpy as np
from video_tabs import count,number
from video_tabs.notes import DATA
from exp_count import off
def main(out,feats,votes,*keys):
    N=DATA/"necks"; T=json.loads((N/"truth.json").read_text()); F=pickle.load(open(DATA/f"judge/{feats}.pkl","rb")); B=pickle.load(open(DATA/f"judge/board_votes_{votes}.pkl","rb"))
    for key in keys:
        k=[x for x in T if x.startswith(key)][0]; p=cv2.imread(str(DATA/f"necks2/{k}.sharp.png")); W=json.loads((N/f"{k}.json").read_text())["wires"]; fr=T[k]["frets"]; s=p.shape[1]/1000
        def row(name,pos,col):
            r=np.full((40,p.shape[1],3),255,"uint8"); cv2.putText(r,name,(2,12),0,.42,col,1)
            for n,x in pos:
                if 0<=x*s<p.shape[1]: cv2.line(r,(int(x*s),16),(int(x*s),40),col,1); cv2.putText(r,str(n),(int(x*s)+2,34),0,.45,col,1)
            return r
        rows=[p,row("truth",[(f,W[a]) for a,f in fr.items() if a in W],(0,120,0))]
        for j,c in enumerate(sorted(F[k],key=lambda x:number.total(x,number.W))[:3]):
            n=np.arange(0,25); X=count.law(c["law"],n); rows.append(row("%d. off %+.1f total %.2f ladder %.2f marks %.2f ends %.2f cost %.2f"%(j+1,off(c["law"],k,fr)[0],number.total(c,number.W),c["ladder"],c["marks"],c["ends"],c["cost"]),[(a,b) for a,b in zip(n,X) if np.isfinite(b)],(0,0,200)))
        g=np.arange(0,1000,50); e=[np.interp(g,np.sort(x),f[np.argsort(x)],left=np.nan,right=np.nan) for _,_,x,f in B.get(k,[])]
        if e: rows.append(row("our own eye, median of %d frames"%len(e),[("%.1f"%v,x) for v,x in zip(np.nanmedian(np.array(e),0),g) if np.isfinite(v)],(200,0,0)))
        cv2.imwrite(f"{out}/doubt_{key}.png",np.vstack(rows)); print(k,max(W.values()),T[k].get("note"),T[k].get("confidence"))
if __name__=="__main__": main(*sys.argv[1:])
