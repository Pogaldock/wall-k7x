# The overnight feed. Runs on GitHub's free machines (this public repo), never on the phone.
#   1. gathers images from Tumblr, Flickr, Wellcome Collection and the Internet Archive (lists: taste/sources.json)
#   2. an image model (CLIP) compares each one with the picks already kept (taste/picks.npy: numbers only, no pictures)
#   No censoring, on purpose: nothing is blocked for nudity, symbols or subject. He hides what he does not want himself.
#   3. only close ones go in feed/pool/*.json, spread over the different kinds of picks; the wall just opens those files
# Work state (blog scores, numbers for each pooled image) lives on the "data" branch as one replaced commit, so the repo stays small.
import json,os,io,re,time,html,random,hashlib,collections,concurrent.futures as cf,urllib.request,urllib.parse as U,sys
import numpy as np
sys.path.insert(0,'tools'); from colour import hist
T0=time.time(); SRC=json.load(open("taste/sources.json")); P=np.load("taste/picks.npy").astype(np.float32); G=np.array(json.load(open("taste/groups.json")))
UA={"User-Agent":"Mozilla/5.0 (compatible; personal-image-wall/2.0)"}; POOL=6000; CHUNK=300
ST=json.load(open("state/state.json")) if os.path.exists("state/state.json") else {"blogs":{},"people":{},"seen":[]}
for b,v in SRC["tumblr"].items(): ST["blogs"].setdefault(b,v)
for p in SRC["flickr_people"]: ST["people"].setdefault(p,[0,0])
if ST.get("v")!=4: ST["v"]=4; ST["seen"]=[x["id"] for x in json.load(open("state/pool.json"))] if os.path.exists("state/pool.json") else []   # new pass marks: look at everything again
seen=set(ST["seen"]); H=lambda u:hashlib.md5(u.split("?")[0].encode()).hexdigest()[:12]
def g(u,t=25,n=3,raw=False):
    for a in range(n):
        try:
            r=urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=min(t,12)); end=time.time()+t; d=b""
            while True:   # a site that trickles data must not hold the job open: total time and size are both limited
                c=r.read1(65536)
                if not c: break
                d+=c
                if time.time()>end or len(d)>12_000_000: return None
            return d if raw else d.decode("utf8","replace")
        except Exception as e:
            c=getattr(e,"code",0)
            if c in(404,403,410): break
            time.sleep((8 if c==429 else 1.5)*(a+1))
    return None
def J(u):
    try: return json.loads(g(u) or "{}")
    except Exception: return {}
def pickw(d,k):   # sources that fitted before come up more, untested ones still get a chance
    ks=list(d); w=np.array([((d[x][1]+2)/(d[x][0]+5))**2 for x in ks]); k=min(k,len(ks)); return list(np.random.choice(ks,k,replace=False,p=w/w.sum())) if k else []
def item(src,img,thumb,page,credit="",title="",tags=(),sub="",gif=False,by="",lic="",cap=""): return {**{k:v for k,v in(("by",(by or "")[:140]),("lic",lic),("cap",re.sub(r"\s+"," ",html.unescape(re.sub(r"<[^>]+>"," ",cap or ""))).strip()[:400])) if v},"src":src,"img":img,"thumb":thumb,"page":page,"credit":(credit or "")[:80],"title":(title or "")[:120],"tags":[str(t)[:40] for t in list(tags)[:12]],"sub":sub,"gif":gif}
# ---- Tumblr: random places in each blog's whole archive
ROOT=collections.Counter()
def tumblr(b,pages=2,num=40):
    r=g(f"https://{b}.tumblr.com/api/read/json?num=1&type=photo"); out=[]
    try: tot=int(json.loads(r[r.index("{"):r.rindex("}")+1])["posts-total"])
    except Exception: return out
    for st in random.sample(range(0,max(1,tot-num//2)),min(pages,max(1,tot-num//2))):
        r=g(f"https://{b}.tumblr.com/api/read/json?num={num}&type=photo&start={st}")
        try: ps=json.loads(r[r.index("{"):r.rindex("}")+1])["posts"]
        except Exception: continue
        for p in ps:
            root=p.get("reblogged-root-name") or p.get("reblogged-from-name") or ""; c=root or b; url=p.get("url-with-slug") or p["url"]; L=[]
            for q in (p.get("photos") or [p])[:4]:
                big=q.get("photo-url-1280"); sm=q.get("photo-url-400") or q.get("photo-url-500")
                if big: gif=".gif" in big; L.append((big,(q.get("photo-url-250") if gif else sm) or big,gif))
            if not L:
                for m in re.findall(r'<img[^>]+>',p.get("regular-body") or "")[:4]:
                    s=re.search(r'src="([^"]+)"',m); ss=re.search(r'srcset="([^"]+)"',m)
                    if not s: continue
                    v=sorted([(int(w),u) for u,w in re.findall(r'(https?://\S+)\s+(\d+)w',html.unescape(ss[1]))]) if ss else []
                    big=v[-1][1] if v else s[1]; sm=next((u for w,u in v if w>=400),s[1]); L.append((big,sm,".gif" in big))
            for big,sm,gif in L: x=item("Tumblr",big,sm,url,c+".tumblr.com",p.get("slug","").replace("-"," "),p.get("tags") or [],b,gif,cap=p.get("photo-caption") or p.get("regular-body")); x["root"]=root; out.append(x)
        time.sleep(.4)
    return out
# ---- Flickr: newest uploads and favourites of the photographers already picked from
def flickr(n):
    out=[]
    for u in(f"photos_public.gne?id={n}",f"photos_faves.gne?nsid={n}"):
        for i in J("https://www.flickr.com/services/feeds/"+u+"&format=json&nojsoncallback=1").get("items",[]):
            m=i["media"]["m"]; a=re.search(r'\("(.*)"\)',i.get("author","")); out.append(item("Flickr",m.replace("_m.","_b."),m.replace("_m.","_n."),i["link"],a[1] if a else "",i.get("title"),(i.get("tags") or "").split(),n))
        time.sleep(.3)
    return out
CC=lambda l:"" if not l else "Public domain" if "pdm" in l else "CC0" if "cc0" in l else "CC "+l.replace("cc-","").upper()
def wellcome(q):
    b=f"https://api.wellcomecollection.org/catalogue/v2/images?query={U.quote(q)}&pageSize=40&include=source.contributors"; n=J(b).get("totalPages",1); out=[]
    for x in J(b+f"&page={random.randint(1,min(n,20))}").get("results",[]):
        t=x["thumbnail"]["url"].replace("/info.json",""); s=x.get("source") or {}
        out.append(item("Wellcome",t+"/full/max/0/default.jpg",t+"/full/400,/0/default.jpg",f"https://wellcomecollection.org/works/{s.get('id','')}/images?id={x['id']}","Wellcome Collection",s.get("title"),[q],q,by="; ".join(c["agent"]["label"] for c in (s.get("contributors") or [])[:3]),lic=CC((x["thumbnail"].get("license") or {}).get("id",""))))
    return out
def archive(q):
    b="https://archive.org/advancedsearch.php?q="+U.quote(f'mediatype:image AND ({q}) AND NOT collection:(arkivkopia OR no-preview OR stream_only)')+"&fl[]=identifier&fl[]=title&fl[]=creator&rows=12&output=json&sort[]=downloads+desc"
    n=J(b).get("response",{}).get("numFound",0); out=[]
    for d in J(b+f"&page={random.randint(1,max(1,min(12,n//12)))}").get("response",{}).get("docs",[])[:9]:
        I=J("https://archive.org/metadata/"+d["identifier"]); m=I.get("metadata",{}); T=lambda k:"; ".join(m[k]) if isinstance(m.get(k),list) else str(m.get(k) or ""); F=I.get("files",[]); by={f["name"]:f for f in F}
        L=[f for f in F if re.search(r"\.(jpe?g|png|gif)$",f["name"],re.I) and not re.search(r"(_thumb|__ia_thumb|_itemimage)",f["name"]) and 15_000<int(f.get("size") or 0)<15_000_000]
        for f in random.sample(L,min(5,len(L))):
            e=lambda s:f"https://archive.org/download/{d['identifier']}/"+U.quote(s); th=re.sub(r"\.\w+$","_thumb.jpg",f["name"]); small=int(f["size"])<450_000
            out.append(item("Internet Archive",e(f["name"]),e(f["name"] if small or th not in by else th),"https://archive.org/details/"+d["identifier"],T("creator"),str(d.get("title")),[q],q,f["name"].lower().endswith(".gif"),lic=T("licenseurl"),cap=T("description")))
        time.sleep(.2)
    return out
def run(f,L,w,limit=240):   # each source gets a time limit, so one slow site can never hold up the feed
    out=[]; t1=time.time()
    with cf.ThreadPoolExecutor(w) as ex:
        for x in ex.map(lambda a:(lambda:f(a))() if time.time()-t1<limit else [],L): out+=x or []
    return out
from PIL import Image
HI={}   # colour fingerprint of each new image
def fetch(x):
    d=g(x["thumb"],20,2,True)
    try:
        im=Image.open(io.BytesIO(d)); n=getattr(im,"n_frames",1); x["gif"]=n>1; im.seek(n//2); w,h=im.size; im=im.convert("RGBA"); im=Image.alpha_composite(Image.new("RGBA",im.size,(128,128,128,255)),im).convert("RGB")
        if min(w,h)<120 or max(w,h)/min(w,h)>3.2: return None
        im.thumbnail((256,256)); a=np.asarray(im.convert("L"),np.float32)
        if a.std()<9: return None                       # flat colour or empty
        x["ar"]=round(w/h,3); HI[x["id"]]=hist(im); return im
    except Exception: return None
import torch,open_clip
M,_,PRE=open_clip.create_model_and_transforms("ViT-B-32",pretrained="laion2b_s34b_b79k"); M.eval(); TOK=open_clip.get_tokenizer("ViT-B-32")
CL=["a pretty sunset photo","a typical photo of flowers in a garden","a tourist landscape postcard photo","a wildlife photo of a bird","a telescope photo of a galaxy","a photo of a pet","a plate of food photo","a family snapshot","a stock photo"]
NC=["an experimental photo","a blurry abstract photo","a strange close-up texture","a glitch image","a graphic poster","a surreal artwork","a scientific image","a vintage scan of an object","a portrait with coloured light","an eerie dark photo","a black and white pattern","typography"]
def tx(L):
    with torch.no_grad(): return torch.nn.functional.normalize(M.encode_text(TOK(L)),dim=-1).numpy()
def prob(E,a,b): z=E@np.concatenate([a,b]).T*100; z=np.exp(z-z.max(1,keepdims=True)); return z[:,:len(a)].sum(1)/z.sum(1)
T_=[tx(l) for l in(CL,NC)]
def cliche(E): return prob(E,T_[0],T_[1])
BARS={"Internet Archive":.94}   # how strict per source (1 = as close as your picks are to each other)
# the pass mark is set per kind of pick (posters and objects are naturally less alike than gradients): as close as a typical pick of that kind
SP=P@P.T; SP[SP>.97]=-1; own=np.sort(SP,1)[:,-8:].mean(1); BAR=np.array([np.quantile(own[G==k],.45) if (G==k).any() else 1 for k in range(G.max()+1)],np.float32); print("pass marks",BAR.round(2).tolist(),flush=True)
KEEP,KE,TH=[],[],{}; tally=collections.defaultdict(lambda:[0,0])
def judge(L):
    rnd=[]; 
    for x in L:
        h=H(x["img"])
        if h in seen: continue
        seen.add(h); x["id"]=h; rnd.append(x)
    ims=[]
    with cf.ThreadPoolExecutor(24) as ex: ims=list(ex.map(fetch,rnd))
    rnd=[(x,i) for x,i in zip(rnd,ims) if i is not None]; n=0
    for k in range(0,len(rnd),64):
        with torch.no_grad(): E=torch.nn.functional.normalize(M.encode_image(torch.stack([PRE(i) for _,i in rnd[k:k+64]])),dim=-1).numpy()
        S=E@P.T; near=G[np.argmax(S,1)]; dup=S.max(1)>.955; s=np.sort(S,1)[:,-8:].mean(1)/BAR[near]; cl=cliche(E)
        for j,(x,im) in enumerate(rnd[k:k+64]):
            fit=s[j]>=BARS.get(x["src"],1) and cl[j]<.5; t=tally[(x["src"],x["sub"])]; t[0]+=1; t[1]+=int(s[j]>=.95 and cl[j]<.5)
            if not fit or dup[j]: continue
            x["g"]=int(near[j]); x["s"]=round(float(s[j]),3); KEEP.append(x); KE.append(E[j]); TH[x["id"]]=im; n+=1
            if x.get("root"): ROOT[x["root"]]+=1
    print(f"  looked at {len(rnd)}, kept {n}, {time.time()-T0:.0f}s",flush=True)
OLD=(json.load(open("state/pool.json")),np.load("state/pool.npy").astype(np.float32)) if os.path.exists("state/pool.json") else None
def count():   # add this source's results to the running score of each blog and photographer
    for (s,sub),(a,b) in tally.items():
        d=ST["blogs"] if s=="Tumblr" else ST["people"] if s=="Flickr" else None
        if d is not None: o=d.setdefault(sub,[0,0]); o[0]+=a; o[1]+=b
    ST["blogs"]={b:v for b,v in ST["blogs"].items() if b in SRC["tumblr"] or v[0]<20 or v[1]/v[0]>=.25}
    ALL.update({k:v[:] for k,v in tally.items()}); tally.clear()
ALL={}
MP=np.load("taste/map-clip.npz")
def vec(L,E):
    b=open("feed/vec.bin","rb").read() if os.path.exists("feed/vec.bin") else b""; have={b[o:o+6].hex():b[o:o+134] for o in range(0,len(b),134)}; miss=[(x,e) for x,e in zip(L,E) if x["id"] not in have]
    with cf.ThreadPoolExecutor(16) as ex: list(ex.map(lambda t:fetch(dict(t[0])),[t for t in miss if t[0]["id"] not in HI][:400]))   # kept earlier without a colour fingerprint: fetched once more
    for x,e in miss:
        if x["id"] in HI: z=np.r_[e/np.linalg.norm(e),HI[x["id"]]]@MP["A"]+MP["b"]; have[x["id"]]=bytes.fromhex(x["id"])+np.clip(np.round(z/np.linalg.norm(z)*127),-127,127).astype(np.int8).tobytes()
    open("feed/vec.bin","wb").write(b"".join(have[x["id"]] for x in L if x["id"] in have)); print("numbers for more like this:",sum(x["id"] in have for x in L),"of",len(L),"new",len(miss),flush=True)
def publish():   # writes the feed and the work state; called after every source, so a stopped run still leaves its results
    global O,L
    K,Kv=list(KEEP),list(KE)
    # ---- merge with the existing pool, drop near-copies, spread over the kinds of picks
    if OLD:
        old,oe=[dict(x) for x in OLD[0]],OLD[1]; s2=np.sort(oe@P.T,1)[:,-8:].mean(1); ng=G[np.argmax(oe@P.T,1)]
        for x,a,b in zip(old,s2,ng): x["g"]=int(b); x["s"]=round(float(a/BAR[b]),3)
        K=K+old; Kv=Kv+list(oe)
    E=np.array(Kv,np.float32); v=cliche(E)>=.5; print("removed by the filters:",int(v.sum()))
    K=[x for x,b in zip(K,v) if not b]; E=E[~v]; score=np.array([x["s"] for x in K])*np.array([1.05 if x["src"]=="Internet Archive" else 1 for x in K]); share=np.bincount(G,minlength=G.max()+1)/len(G)
    want={gg:max(60,int(POOL*np.sqrt(share[gg])/np.sqrt(share).sum())) for gg in range(len(share))}; got=collections.Counter(); subs=collections.Counter(); sel=[]
    for j in np.argsort(-(score+np.random.rand(len(score))*.04)):
        x=K[j]; 
        if got[x["g"]]>=want[x["g"]] or subs[(x["src"],x["sub"])]>=120: continue
        if sel and float((E[sel]@E[j]).max())>.94: continue
        sel.append(int(j)); got[x["g"]]+=1; subs[(x["src"],x["sub"])]+=1
    E=E[sel]; L=[dict(K[j]) for j in sel]; SS=E@E.T; np.fill_diagonal(SS,-1)
    for i,x in enumerate(L): x.pop("root",None); x["sim"]=[L[j]["id"] for j in np.argsort(-SS[i])[:18]]
    os.makedirs("state",exist_ok=True); ST["seen"]=list(seen)[-400000:]; json.dump(ST,open("state/state.json","w")); json.dump(L,open("state/pool.json","w")); np.save("state/pool.npy",E.astype(np.float16))
    # every file is a fair mix: take turns between kinds of picks
    by=collections.defaultdict(list); [by[x["g"]].append(x) for x in L]; [random.shuffle(v) for v in by.values()]; pos=[((n+random.random())/len(v),id(x),x) for v in by.values() for n,x in enumerate(v)]; O=[x for *_,x in sorted(pos,key=lambda p:p[:2])]
    os.makedirs("feed/pool",exist_ok=True); [os.remove("feed/pool/"+f) for f in os.listdir("feed/pool")]
    n=0
    for k in range(0,len(O),CHUNK): json.dump(O[k:k+CHUNK],open(f"feed/pool/{n}.json","w"),separators=(",",":"),ensure_ascii=False); n+=1
    # "more like this" on the phone: 128 numbers per feed image (6 bytes name + 128 bytes), same kind as the library's like.bin (see like/README.md)
    vec(L,E)
    # what the phone uses to keep going forever, live: sources with how often they fitted (used by "for you"; "surprise" ignores it)
    rate=lambda v:round((v[1]+1)/(v[0]+4),2)
    json.dump({"tumblr":{b:rate(v) for b,v in ST["blogs"].items()},"flickr":{p:rate(v) for p,v in ST["people"].items()},"wellcome":SRC["wellcome"],"archive":SRC["archive"]},open("feed/live.json","w"),separators=(",",":"))
    R={"built":time.strftime("%Y-%m-%dT%H:%MZ",time.gmtime()),"n":len(O),"files":n,"new":len(TH),"gifs":sum(x["gif"] for x in O),"sources":dict(collections.Counter(x["src"] for x in O)),"blogs":len(ST["blogs"])}
    json.dump(R,open("feed/pool/index.json","w")); print(R)

FIRST=not os.path.exists("state/pool.json"); k=2 if FIRST or len(json.load(open("state/pool.json")))<4500 else 1
print("flickr"); judge(run(flickr,pickw(ST["people"],70*k),5)); count(); publish()
print("wellcome"); judge(run(wellcome,random.sample(SRC["wellcome"],min(len(SRC["wellcome"]),10*k)),4)); count(); publish()
print("archive"); judge(run(archive,random.sample(SRC["archive"],min(len(SRC["archive"]),20*k)),8)); count(); publish()
print("tumblr, known blogs"); judge(run(lambda b:tumblr(b,2*k),pickw(ST["blogs"],30*k),4)); count(); publish()
new=[b for b,_ in ROOT.most_common(200) if b not in ST["blogs"] and re.fullmatch(r"[a-z0-9-]{2,60}",b) and "deactivated" not in b][:30*k]
print("tumblr, newly found blogs:",len(new)); judge(run(lambda b:tumblr(b,1,30),new,4)); count(); publish()

os.makedirs("out",exist_ok=True); from PIL import ImageOps
for s in [None]+sorted({x["src"] for x in L}):
    a=[x for x in O if x["id"] in TH and (s is None or x["src"]==s)]; a=random.sample(a,min(48,len(a))); W=Image.new("RGB",(6*180,((len(a)+5)//6)*180))
    for i,x in enumerate(a): W.paste(ImageOps.fit(TH[x["id"]],(178,178)),(i%6*180,i//6*180))
    W.save(f"out/{(s or 'mix').replace(' ','_')}.jpg",quality=85)
print(sorted(((k[1],v) for k,v in ALL.items() if k[0]=="Tumblr" and v[0]>=15),key=lambda t:-t[1][1]/t[1][0])[:40])
