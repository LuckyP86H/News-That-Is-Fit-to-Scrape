# usage: render.py S run lang voiceA voiceB [--go]   Two-host dialogue on one request per section; without --go only the plan is printed.
import json,re,sys,os,hashlib,subprocess,urllib.request,urllib.error
S,run,lang,va,vb=sys.argv[1:6]; go='--go' in sys.argv; T=json.load(open(f'{S}/{run}/turns.json')); V=dict(zip(('Mia','Leo') if lang=='en' else ('小雨','阿哲'),(va,vb))); SR=24000
def say(t):
    t=re.sub(r'\s*\|[^|]*\|\s*',' ' if lang=='en' else '',t)          # listening sounds: the engine shapes the listener itself
    t=re.sub(r'<short pause>','[short pause]',t); t=re.sub(r'<long pause>','[pause]',t); t=re.sub(r'<laugh>','[laughs]',t); t=re.sub(r'<chuckle>','[chuckles]',t); t=re.sub(r'<sigh>','[sighs]',t)
    assert '<' not in t,t
    return re.sub(r'\s+',' ',t).strip()
MAX=1900 if lang=='en' else 950   # Mandarin says about three times as much per character
L=[(t['seg'],t['speaker'],say(t['text'])) for t in T]
# sections: whole story segments, joined while they fit; a longer one splits at a turn that is not a question's answer
secs=[];cur=[]
size=lambda c:sum(len(x[2]) for x in c)
for seg in dict.fromkeys(x[0] for x in L):
    part=[x for x in L if x[0]==seg]
    if cur and size(cur)+size(part)>MAX: secs.append(cur);cur=[]
    for x in part:
        if size(cur)+len(x[2])>MAX:
            k=len(cur)
            while k>1 and cur[k-1][2][-1] in '?？': k-=1
            secs.append(cur[:k]);cur=cur[k:]
        cur.append(x)
secs.append(cur)
n=sum(map(size,secs)); print(run,'sections',[ (len(c),size(c)) for c in secs],'chars',n,'list price $%.2f'%(n*.08/1000)); assert [x for c in secs for x in c]==L
if not go: sys.exit()
os.makedirs(S+'/el/cache',exist_ok=True); ids=[]; pcm=[]
for k,c in enumerate(secs):
    body={'model_id':'eleven_v4','language_code':lang,'seed':7,'inputs':[{'text':t,'voice_id':V[s]} for _,s,t in c]}
    if k: body['previous_text']=secs[k-1][-1][2][-100:]
    if k+1<len(secs): body['future_text']=secs[k+1][0][2][:100]
    f=f"{S}/el/cache/{hashlib.sha256(json.dumps(body,sort_keys=True).encode()).hexdigest()[:20]}.pcm"
    if not os.path.exists(f):   # paid audio is never bought twice
        r=urllib.request.Request('https://api.elevenlabs.io/v1/text-to-dialogue?output_format=pcm_24000',json.dumps(body).encode(),{'Content-Type':'application/json'})
        try: d=urllib.request.urlopen(r,timeout=300); b=d.read(); print('section',k+1,'seconds',round(len(b)/2/SR,1),'cost header',d.headers.get('character-cost'),flush=True)
        except urllib.error.HTTPError as e: sys.exit(f'section {k+1}: HTTP {e.code} {e.read()[:400]}')
        open(f,'wb').write(b)
    pcm.append(open(f,'rb').read())
raw=(b'\0'*int(SR*.7)*2).join(pcm); out=f'{S}/el/dialogue-{lang}'
open(out+'.pcm','wb').write(raw)
subprocess.run(['ffmpeg','-y','-v','error','-f','s16le','-ar',str(SR),'-ac','1','-i',out+'.pcm','-af','loudnorm=I=-16:TP=-1.5:LRA=11','-ar','44100','-b:a','96k',out+'.mp3'],check=True); print(out+'.mp3',round(len(raw)/2/SR),'s')
