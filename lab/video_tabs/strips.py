from look import *
cv2.imwrite(str(DATA/"fr/strips.png"),np.vstack([cv2.copyMakeBorder(x:=cv2.imread(str(DATA/f"fr/strip_{k}.png")),0,4,0,max(0,1000-x.shape[1]),cv2.BORDER_CONSTANT)[:,:1000] for k in ("av1","killshot","reflections","zeher_yt","zeher_ig")]))
