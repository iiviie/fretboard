import gdown,os,time
from concurrent.futures import ThreadPoolExecutor
D="/root/datasets/egdb"; r=gdown.download_folder(url="https://drive.google.com/drive/folders/1h9DrB4dk4QstgjNaHh7lL7IMeKdYw82_",skip_download=True,quiet=True)
o=["audio_label","RealData","audio_Marshall","audio_Mesa","audio_Plexi","audio_Ftwin","audio_JCjazz","audio_DI"]; r=sorted((x for x in r if x.path and "." in str(x.path)),key=lambda x:next((i for i,k in enumerate(o) if str(x.path).startswith(k)),9)); bad=[]
def get(x):
    p=f"{D}/{x.path}"; os.makedirs(os.path.dirname(p),exist_ok=True)
    if os.path.exists(p) and os.path.getsize(p)>100: return 1
    for k in range(4):
        try:
            if gdown.download(id=x.id,output=p,quiet=True): return 1
        except Exception as e: err=str(e)[:200]
        time.sleep(3*(k+1))
    bad.append((str(x.path),err if "err" in dir() else "")); return 0
with ThreadPoolExecutor(8) as ex:
    n=0
    for i,k in enumerate(ex.map(get,r)):
        n+=k
        if i%100==0: print(i,n,len(bad),bad[-1:] ,flush=True)
print("done",n,"of",len(r),bad[:3],flush=True)
