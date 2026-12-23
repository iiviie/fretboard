"""The sharp necks with the numbers the pipeline gives them, and how sure it is -> data/necks/show.png   python neck_show.py [KEY...]"""
import sys,json,pickle,cv2,numpy as np
from video_tabs import number,count; from video_tabs.notes import DATA
F=pickle.load(open(DATA/"judge/number_f.pkl","rb")); T=json.loads((DATA/"necks/truth.json").read_text()); o=[]; S=dict(sure=0,unsure=0,none=0)
for k in sys.argv[1:] or sorted(F):
    f=F[k]; im=cv2.resize(cv2.imread(str(DATA/f"necks/{k}.sharp.png")),(1500,110)); bar=np.zeros((24,1500,3),"uint8"); t="no neck"; c=(120,120,120)
    if not isinstance(f,str) and f:
        q=sorted(f,key=number.total); p=float(number.chances([number.total(x) for x in q])[0]); b=q[0]
        if b["ladder"]>=number.NECK:
            c=(90,230,90) if p>=number.SURE else (60,170,255); t="%.0f%%"%(100*p)
            for n in range(0,25):
                x=float(np.nan_to_num(count.law(b["law"],n),nan=-9))*1.5
                if 0<=x<1500: cv2.putText(bar,str(n),(int(x)-6,17),0,.45,c,1,cv2.LINE_AA)
            S["sure" if p>=number.SURE else "unsure"]+=1
        else: S["none"]+=1
    else: S["none"]+=1
    cv2.putText(im,f"{k} {t}",(6,104),0,.42,c,1,cv2.LINE_AA); o+=[bar,im]
cv2.imwrite(str(DATA/"necks/show.png"),np.vstack(o)); print(S,"of",len(F))
