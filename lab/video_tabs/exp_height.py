"""One height above the board for fingertips, tried on every clip: does a tip then stand on the played fret and string?"""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import eye,frets,watch
from video_tabs.notes import *
P={"killshot":(-279.5,167.2,-.67),"reflections":(702.2,287.2,.73),"zeher_yt":(-1735.7,475.8,3.0),"zeher_ig":(-301.1,579.2,.8)}
def f(k):
    p=P[k]; d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); lean=frets.profile(d["strip"],True)[1]; d["lean"]=lean; ed=frets.edges(d["strip"],lean); c=eye.camera(d,p); s=np.sign(p[1]); r=[n for n in load(DATA/f"ref/{k}.json")["notes"] if n["fret"]>0]; A=[];N=[]
    for n in r:
        i=int(round((n["t"]+.05)*watch.FPS))
        if i>=len(d["fingers"]): continue
        hs=[h for h in d["fingers"][i] if frets.inverse(p,np.array([np.nanmedian(h[:4,0])]))[0]<20]
        if hs: A.append(min(hs,key=lambda h:s*np.nanmedian(h[:4,0]))); N.append(n)
    A=np.array(A); x,y=A[:,:4,0],A[:,:4,1]; fx=frets.inverse(p,x-np.clip(lean[0]*x+lean[1],-1.25,1.25)*(y-48)); X=648*(1-2**(-fx/12)); v=(y-(ed[0][0]*x+ed[0][1]))/((ed[1][0]-ed[0][0])*x+ed[1][1]-ed[0][1]); w=43+13*X/485; Y=(v-.5)*w
    fr=np.array([n["fret"] for n in N]); st=np.array([n["string"] for n in N]); out=[f"{k} camera {np.round(c)} hands {len(N)}/{len(r)}"]
    for h in (0,6,10,14,18,22):
        X2=X+np.clip((c[0]-X)/c[2],-3,3)*h; Y2=Y+np.clip((c[1]-Y)/c[2],-3,3)*h; F=-12*np.log2(np.clip(1-X2/648,.2,1.1)); S=Y2/(w*.8)*5+2.5       # 0..5 across, strings 80 % of the board
        T=[]
        for flip in (0,1):
            dS=S-(5-st if flip else st)[:,None]; dF=F-(fr-.4)[:,None]; D=np.hypot(dF,dS*.6); j=np.nanargmin(np.where(np.isnan(D),99,D),1); m=np.arange(len(j)); T.append((np.mean(np.abs(dF[m,j])<.7),np.mean((np.abs(dF[m,j])<.7)&(np.abs(dS[m,j])<1.0)),np.median(dF[m,j]),np.median(dS[m,j])))
        out.append(f"   h {h:2d}: "+" | ".join("%s fret %.2f fret+string %.2f (off %+.1f fret %+.1f string)"%(nm,*t) for nm,t in zip(("top=e","top=E"),T)))
    return out
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex:
        for o in ex.map(f,P): print("\n".join(o))
