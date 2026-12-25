# The 192 numbers of an image, the same way the phone makes them (like/worker.js). Used by tools/feed.py here and by pipeline/look/look.py in clip-fetch (same file in both).
import os,urllib.request,numpy as np
from colour import hist
from PIL import Image
D=192; REC=6+D; WEB="https://pogaldock.github.io/wall-k7x/like/"
_s=None
def _load():
    global _s
    import onnxruntime as ort
    d="like/" if os.path.exists("like/eye.onnx") else os.path.expanduser("~/.cache/eye2/"); os.makedirs(d,exist_ok=True)
    for f in("eye.onnx","map.bin"):
        if not os.path.exists(d+f): urllib.request.urlretrieve(WEB+f,d+f+".t"); os.replace(d+f+".t",d+f)
    m=np.fromfile(d+"map.bin","<f4"); assert len(m)==758*D,"the wall still has the old model files"; o=ort.SessionOptions(); o.intra_op_num_threads=1; _s=(ort.InferenceSession(d+"eye.onnx",o),m[:757*D].reshape(757,D),m[757*D:])
_mu,_sd=np.float32([.4815,.4578,.4082]),np.float32([.2686,.2613,.2758])
def look(im):
    if _s is None: _load()
    s,A,b=_s; im=im.convert("RGB"); x=((np.asarray(im.resize((224,224),Image.BOX),np.float32)/255-_mu)/_sd).transpose(2,0,1)[None]
    e=s.run(None,{"pixel_values":x})[0][0]; z=np.r_[e/np.linalg.norm(e),hist(im)]@A+b; return z
def record(i,im): z=look(im); return bytes.fromhex(i)+np.round(z/np.abs(z).max()*127).astype(np.int8).tobytes()
def read(p):
    b=open(p,"rb").read() if os.path.exists(p) else b""
    return {} if len(b)%REC else {b[o:o+6].hex():b[o:o+REC] for o in range(0,len(b),REC)}
