"""Predictions of the old and the new numbering for necks whose truth nobody has read yet -> data/judge/frozen_<tag>.json   python freeze.py TAG KEY..."""
import os,sys,json,subprocess,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2
from concurrent.futures import ProcessPoolExecutor
from video_tabs import eye,number; from video_tabs.notes import DATA; from exp_number import study
def one(a):
    k,how=a; cv2.setNumThreads(1)
    try:
        d,ns=study(k,"old")
        if how=="old": R=eye.number_frets(d,ns); return k,how,dict(law=[float(v) for v in R[0][5]],margin=float(R[1][0]-R[0][0]) if len(R)>1 else 9.) if R else dict(none=1)
        F=sorted(number.features(d,ns,cv2.imread(str(DATA/f"necks/{k}.sharp.png"))),key=number.total)
        return k,how,dict(law=[float(v) for v in F[0]["law"]],margin=float(number.total(F[1])-number.total(F[0])) if len(F)>1 else 9.,ladder=float(F[0]["ladder"]),marks=float(F[0]["marks"])) if F else dict(none=1)
    except Exception as e: return k,how,dict(error=repr(e))
if __name__=="__main__":
    tag,K=sys.argv[1],sys.argv[2:]; o={}
    with ProcessPoolExecutor(3) as ex:
        for k,h,r in ex.map(one,[(k,h) for h in ("new","old") for k in K]): o.setdefault(k,{})[h]=r
    f=DATA/f"judge/frozen_{tag}.json"; f.write_text(json.dumps(dict(commit=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),necks=o),indent=1)); print(len(o),"necks frozen;",sum("law" in r["new"] and r["new"]["ladder"]>=number.NECK for r in o.values()),"taken for necks,",sum("law" in r["new"] and r["new"]["ladder"]>=number.NECK and r["new"]["margin"]>=number.SURE for r in o.values()),"sure")
