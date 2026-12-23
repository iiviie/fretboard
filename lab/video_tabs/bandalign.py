"""Where do two reels of one song meet? Line up the band (everything but the guitar), then compare what the guitars play there.
python bandalign.py ID_A ID_B ..."""
import sys,numpy as np,soundfile as sf,librosa
from pathlib import Path
from pair import notes,agree; from video_tabs.notes import DATA,match
H=512; SR=22050; F=SR/H
def feat(k,part="no_guitar"):
    y,sr=sf.read(DATA/f"rsep/{k}/{part}.flac",dtype="float32",always_2d=True); y=librosa.resample(y.mean(1),orig_sr=sr,target_sr=SR); C=librosa.feature.chroma_cqt(y=y,sr=SR,hop_length=H); o=librosa.onset.onset_strength(y=y,sr=SR,hop_length=H)[:C.shape[1]]; M=librosa.power_to_db(librosa.feature.melspectrogram(y=y,sr=SR,hop_length=H,n_mels=40)+1e-6); M=np.maximum(0,np.diff(M,axis=1,prepend=M[:,:1])); X=np.concatenate([C-C.mean(0),M/(M.std()+1e-6)*.35]); return X
def meet(a,b):
    """best shift (s) of b onto a, tried at a few speeds; how much it stands out"""
    A=feat(a); best=(-9,)
    for sp in (1.,.94,1.06,.9,1.1,1.15,.87,1.25,.8):
        B=feat(b); 
        if sp!=1.: B=np.stack([np.interp(np.arange(0,B.shape[1],sp),np.arange(B.shape[1]),r) for r in B])
        n=A.shape[1]+B.shape[1]; L=2**int(np.ceil(np.log2(n))); X=np.fft.irfft((np.fft.rfft(A,L)*np.conj(np.fft.rfft(B,L))).sum(0),L); lag=np.arange(L); lag[lag>L//2]-=L; ov=np.minimum(A.shape[1],B.shape[1]+lag)-np.maximum(0,lag); ea=np.concatenate([[0],np.cumsum((A**2).sum(0))]); eb=np.concatenate([[0],np.cumsum((B**2).sum(0))]); ok=ov>5*F; lo=np.maximum(0,lag); hi=lo+np.maximum(ov,0); na=ea[np.clip(hi,0,A.shape[1])]-ea[np.clip(lo,0,A.shape[1])]; nb=eb[np.clip(hi-lag,0,B.shape[1])]-eb[np.clip(lo-lag,0,B.shape[1])]; s=np.where(ok,X/np.sqrt(na*nb+1e-6),-1); i=int(s.argmax()); z=(s[i]-np.median(s[ok]))/(s[ok].std()+1e-9)
        if s[i]>best[0]: best=(float(s[i]),sp,lag[i]/F,ov[i]/F,float(z))
    return best
if __name__=="__main__":
    for a,b in zip(sys.argv[1::2],sys.argv[2::2]):
        c,sp,o,ov,z=meet(a,b); print(f"{a} | {b}: bands alike {c:.2f} (stands out {z:.1f} sd), speed {sp}, shift {o:+.2f} s, together {ov:.0f} s",end="")
        try:
            A,B=notes("reel_"+a),notes("reel_"+b); B=[dict(n,t=n["t"]/sp) for n in B]; R=[(agree(A,B,o+d),d) for d in np.arange(-.12,.121,.02)]; (f,l,m),d=max(R,key=lambda r:r[0][0]); W=[agree(A,B,o+x)[0] for x in np.arange(-6,6.1,.37) if abs(x)>.3]; oc=max(agree([dict(n,midi=n["midi"]%12) for n in A],[dict(n,midi=n["midi"]%12) for n in B],o+e)[0] for e in np.arange(-.12,.121,.02)); print(f"  || same notes {f:.2f} ({m} notes in {l:.0f} s), any octave {oc:.2f}; at wrong shifts {np.mean(W):.2f}, best wrong {max(W):.2f}")
        except Exception as e: print("  ||",e)
