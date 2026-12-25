# colour fingerprint, written the same way in the wall's like/worker.js: 48x48 -> Lab -> 5 x 7 x 7 boxes, square root
import numpy as np
def hist(im):   # im: PIL RGB
    from PIL import Image
    a=np.asarray(im.resize((48,48),Image.BOX),np.float64).reshape(-1,3)/255; a=np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4)
    x=(a@np.array([[.4124564,.2126729,.0193339],[.3575761,.7151522,.1191920],[.1804375,.0721750,.9503041]]))/np.array([.95047,1,1.08883]); f=np.where(x>.008856,np.cbrt(x),7.787*x+16/116)
    L=116*f[:,1]-16; A=500*(f[:,0]-f[:,1]); B=200*(f[:,1]-f[:,2]); i=np.clip((L/20).astype(int),0,4); j=np.clip(np.floor((A+98)/28).astype(int),0,6); k=np.clip(np.floor((B+98)/28).astype(int),0,6)
    return np.sqrt(np.bincount(i*49+j*7+k,minlength=245)/len(a)).astype(np.float32)
