"""Average what several big ears heard into one set of evidence.   python together.py OUT A B ... [clips from ladder's dev|rest|exam]"""
import sys,pickle,numpy as np; from ladder import D_,R_,X_,DATA
o,*S=sys.argv[1:]; K=dict(dev=D_,rest=R_,exam=X_)[S.pop()]
for k in K:
    d=[pickle.load(open(DATA/f"judge/three{s}_{k}.pkl","rb")) for s in S]; p=dict(d[0]["p"]); p["go"]=np.mean([x["p"]["go"].astype("float32") for x in d],0).astype("float16"); p["gn"]=np.mean([x["p"]["gn"].astype("float32") for x in d],0).astype("float16"); pickle.dump(dict(d[0],p=p),open(DATA/f"judge/three{o}_{k}.pkl","wb"))
print(o,"=",S,len(K),"clips")
