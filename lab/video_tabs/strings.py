"""Ceiling check: correct pitches in, how many strings does playability alone get right?"""
import sys, re, numpy as np
from video_tabs.finger import assign
from video_tabs.notes import *
def how(n):
    s=n.get("sym",""); return "slide" if s[:1] in "/\\" else "hammer" if s[:1]=="h" else "pull" if s[:1]=="p" else "pick"
def acc(k,see=None,w=None):
    r=load(DATA/f"ref/{k}.json")["notes"]; e=assign([dict(t=n["t"],midi=n["midi"],how=how(n)) for n in r],see,w=w)
    return np.mean([a["string"]==b["string"] for a,b in zip(r,e)]),np.mean([a["fret"]-b["fret"] if b["fret"] is not None else 9 for a,b in zip(r,e)])
if __name__=="__main__":
    for k in ["killshot","reflections","zeher_yt","zeher_ig","avivi_g1","avivi_g2"]+[f"gt{i:02d}" for i in range(1,13)]:
        a,d=acc(k); print(f"{k:12s} right string {a:.2f}  mean fret offset {d:+.1f}")
