import sys,subprocess,numpy as np
S=sys.argv[1]
for name,f in (a.split('=',1) for a in sys.argv[2:]):
    x=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',f'{S}/{f}','-ac','1','-ar','16000','-f','s16le','-'],capture_output=True,check=True).stdout,np.int16).astype(float)/32768
    fr=160; n=len(x)//fr; e=20*np.log10(np.sqrt((x[:n*fr].reshape(n,fr)**2).mean(1))+1e-9); a=e>np.percentile(e,95)-30
    g=[];s=[];k=0;c=a[0]
    for j in range(1,n+1):
        if j==n or a[j]!=c: (s if c else g).append((j-k)*.01); 
        if j<n and a[j]!=c: c=a[j];k=j
    g=np.array([v for v in g if v>=.12]); b=np.histogram(g,[.12,.25,.4,.6,.9,3])[0]
    # speech stretches between pauses
    st=[];t=0
    on=0;gap=0
    for v in a:
        if v: on+=1+ (gap if gap<12 else 0); gap=0
        else:
            gap+=1
            if gap==12 and on: st.append(on*.01); on=0
    st=np.array(st); print(f'{name:12} {n/6000:.1f} min | pauses {len(g)} | share .12-.25/.25-.4/.4-.6/.6-.9/>.9: {np.round(b/len(g)*100).astype(int)} | pause spread (p90/p10) {np.percentile(g,90)/np.percentile(g,10):.1f} | stretch of speech median {np.median(st):.1f}s p90 {np.percentile(st,90):.1f}s')
