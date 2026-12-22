"""Development clips for heavy distortion: player 3's direct takes 1-6 through our own amp, high gain. (The exam uses another amp and other players.)"""
import json,numpy as np,soundfile as sf
from scipy.signal import resample_poly
from video_tabs.synth import amp; from video_tabs.notes import DATA
for i in range(1,7):
    y,sr=sf.read(DATA/f"audio/gt{i:02d}_di.wav",dtype="float32",always_2d=True); y=y.mean(1); y=resample_poly(y,44100,sr) if sr!=44100 else y; w,k=amp(np.random.default_rng(9000+i),y/np.abs(y).max(),3); sf.write(DATA/f"audio/gt{i:02d}_hg.wav",(w/np.abs(w).max()*.9).astype("float32"),44100,subtype="PCM_16"); print(i,k,round(len(w)/44100),"s",end="; ")
