"""The clip with tabs scrolling under it: the reference on top, this pipeline below.   show.py <clip> <video>  -> data/show/<clip>.mp4"""
import sys,json,subprocess,cv2,numpy as np
from video_tabs.notes import *; from video_tabs.watch import probe
k,v=sys.argv[1:3]; g=sys.argv[3] if len(sys.argv)>3 else None                # a guitar's name: left or right
A=load(DATA/f"ref/{k}{dict(left='_g1',right='_g2').get(g,'')}.json")["notes"]; B=[n for n in json.load(open(DATA/f"tab/{k}/tab.json"))["notes"] if n.get("guitar")==g]
hit=lambda n,o:any(abs(n["t"]-x["t"])<=.08 and x["midi"]==n["midi"] for x in o); full=lambda n,o:any(abs(n["t"]-x["t"])<=.08 and x["midi"]==n["midi"] and x["string"]==n["string"] for x in o)
w,h=probe(v); H=720; Wv=int(w*H/h)//2*2; W=max(1000,Wv); FPS=30; LANE=190; PX=150; X0=260; (DATA/"show").mkdir(exist_ok=True); out=DATA/f"show/{k}{"_"+g if g else ""}.mp4"
r=subprocess.Popen(["ffmpeg","-v","error","-i",v,"-vf",f"fps={FPS},scale={Wv}:{H}","-pix_fmt","bgr24","-f","rawvideo","-"],stdout=subprocess.PIPE)
o=subprocess.Popen(["ffmpeg","-v","error","-y","-f","rawvideo","-pix_fmt","bgr24","-s",f"{W}x{H+2*LANE}","-r",str(FPS),"-i","-","-i",v,"-map","0:v","-map","1:a?","-c:v","h264_videotoolbox","-b:v","5M","-pix_fmt","yuv420p","-c:a","aac","-shortest",str(out)],stdin=subprocess.PIPE)
def lane(im,y,name,ns,t,colour):
    cv2.putText(im,name,(14,y+20),0,.5,(150,150,150),1,cv2.LINE_AA)
    for s in range(6): cv2.line(im,(0,y+38+s*24),(W,y+38+s*24),(62,62,62),1); cv2.putText(im,"eBGDAE"[s],(8,y+43+s*24),0,.42,(120,120,120),1,cv2.LINE_AA)
    for n in ns:
        x=int(X0+(n["t"]-t)*PX)
        if not 26<x<W-10 or n.get("string") is None: continue
        yy=y+38+n["string"]*24; on=n["t"]<=t<n["off"]; txt=str(n["fret"]); tw=cv2.getTextSize(txt,0,.55,1)[0][0]
        cv2.rectangle(im,(x-tw//2-3,yy-10),(x+tw//2+3,yy+10),(28,26,24),-1); cv2.putText(im,txt,(x-tw//2,yy+7),0,.55,colour(n),2 if on else 1,cv2.LINE_AA)
    cv2.line(im,(X0,y+30),(X0,y+166),(80,184,232),1)
i=0; white=(225,225,225)
col=lambda n: white if full(n,A) else (80,184,232) if hit(n,A) else (110,110,235)
while True:
    b=r.stdout.read(Wv*H*3)
    if len(b)<Wv*H*3: break
    im=np.full((H+2*LANE,W,3),(28,26,24),"uint8"); x=(W-Wv)//2; im[:H,x:x+Wv]=np.frombuffer(b,"uint8").reshape(H,Wv,3); t=i/FPS
    lane(im,H,"astra",A,t,lambda n:white); lane(im,H+LANE,"pipeline    white: same   amber: same note, other string   red: not in astra's",B,t,col); o.stdin.write(im.tobytes()); i+=1
o.stdin.close(); o.wait(); print(out,round(i/FPS,1),"s")
