import json,sys,re,urllib.request
from concurrent.futures import ThreadPoolExecutor
S,run,lang=sys.argv[1:4]; T=json.load(open(f'{S}/{run}/turns.json'))
words=lambda t:re.findall(r'[\w]',re.sub(r'<[^<>]*>',' ',t).lower())
A,B=('Mia','Leo') if lang=='en' else ('小雨','阿哲')
P=f'''You direct two people, {A} and {B}, who are talking to each other on a weekly AI news podcast ({'English' if lang=='en' else 'Mandarin'}). The voice engine reads each line alone, evenly, and with every pause the same length. You decide the rhythm, from what each line MEANS and what was just said to it.

Return one entry for every numbered turn:
- "why": first, at most ten words: what this line does to the other person, given what was just said.
- "text": the same words in the same order, nothing added, removed or respelled. Keep every <tag> and |sound| that is there. You may take out commas nobody would breathe at, and you may put in one of these marks:
  <beat>  the speaker stops to choose the next words, or makes the listener wait for one word (about half a second)
  <hold>  what was just said is left standing (about a second)
- "pace": "quick" (a reaction, something both know, an aside, impatience), "plain", or "slow" (doubt, a hard fact, the point itself).
- "comes_in": how the line starts after the one before it:
  "over"   cuts in on the last syllable: a reaction, an interruption, an easy yes
  "at once" the answer was ready
  "easy"   ordinary turn
  "thinks" the speaker needs a moment: a hard question, disagreeing, a guess
  "lands"  nobody speaks for a second after something striking, or a new story begins
- "open": true only when the thought is left hanging and the other person finishes it.

Direct it like a scene, not line by line. First find the two or three moments that matter in this stretch: the surprise, the disagreement, the thing one of them did not know. Those get the beats, the slow lines and the silences. Everything else is plain and moves along: most turns have NO mark, "plain" pace and "easy" or "at once". A run of quick exchanges, then one slow line, is worth more than a mark in every line. Marks go before the word that matters, never at a random comma.
Answer with JSON only: {{"turns":[{{"n":1,"why":"...","text":"...","pace":"plain","comes_in":"easy","open":false}}]}}'''
PACE={'quick':11,'plain':0,'slow':-11}; IN={'over':-130,'at once':40,'easy':230,'thinks':620,'lands':950}
def faults(o,idx):
    n=len(idx); m=sum(bool(re.search('<beat>|<hold>',o[i]['text'])) for i in idx); f=[]
    ch=[i for i in idx if words(o[i]['text'])!=words(T[i]['text'])]
    if ch: f.append(f'turns {ch} changed the words')
    if m>max(2,round(n*.3)): f.append(f'{m} of {n} turns have a mark; keep only the {max(2,round(n*.25))} that matter most')
    if any(len(re.findall('<beat>|<hold>',o[i]['text']))>1 for i in idx): f.append('at most one mark in a turn')
    if n>5 and sum(o[i]['pace']!='plain' for i in idx)<2: f.append('every line has the same pace; which are quick, which slow?')
    if sum(o[i]['pace']!='plain' for i in idx)>n*.6: f.append('most lines should be plain')
    if n>5 and len({o[i]['comes_in'] for i in idx})<3: f.append('every line comes in the same way')
    return f
def ask(seg):
    idx=[i for i,t in enumerate(T) if t['seg']==seg]; pre=T[max(0,idx[0]-3):idx[0]]
    u=('Just before this:\n'+'\n'.join(f"{t['speaker']}: {t['text']}" for t in pre)+'\n\n' if pre else 'This opens the show.\n\n')+'Direct these turns:\n'+'\n'.join(f"{i}. {T[i]['speaker']}: {T[i]['text']}" for i in idx)
    msgs=[{"role":"system","content":P},{"role":"user","content":u}]; best={}
    for n in range(4):
        try:
            r=json.load(urllib.request.urlopen(urllib.request.Request('https://api.deepseek.com/chat/completions',json.dumps({"model":"deepseek-flash","temperature":0.6,"response_format":{"type":"json_object"},"messages":msgs}).encode(),{"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}),timeout=100))
            o={int(x['n']):x for x in json.loads(r['choices'][0]['message']['content'])['turns']}
            if all(i in o for i in idx):
                f=faults(o,idx); best=o
                if not f: return o
                print('seg',seg,'try',n,f); msgs+=[{"role":"assistant","content":r['choices'][0]['message']['content']},{"role":"user","content":"Direct it again: "+"; ".join(f)}]
        except Exception as e: print('retry',seg,repr(e)[:120])
    return best
segs=sorted({t['seg'] for t in T}); D={}
with ThreadPoolExecutor(6) as ex:
    for o in ex.map(ask,segs): D.update(o)
import zlib
bad=0; out=[]
for i,t in enumerate(T):
    d=D.get(i,{}); txt=d.get('text',''); j=lambda a,k:(zlib.crc32(f'{i}{k}{t["text"]}'.encode())%1000/1000-.5)*2*a
    if words(txt)!=words(t['text']) or txt.count('|')!=t['text'].count('|'): bad+=1; txt=t['text']
    txt=txt.replace('<beat>',f'<{.52+j(.12,"b"):.2f}>').replace('<hold>',f'<{.95+j(.15,"h"):.2f}>')
    # Mandarin sentence ends vanish in this engine: write the stop a speaker would make
    if lang=='zh': txt=re.sub(r'([。？！])(?=\s*[^\s<|”])',lambda m:f'{m[1]}<{.34+j(.1,m.start()):.2f}>',txt)
    out.append({**{k:t[k] for k in('seg','segKind','speaker','kind')},'text':txt,'orig':t['text'],'pace':round(PACE.get(d.get('pace'),0)+j(3,'p')),'before':round(IN.get(d.get('comes_in'),230)*(1+j(.25,'g'))),'open':bool(d.get('open')),'why':d.get('why','')})
json.dump(out,open(f'{S}/dir/{run}.json','w'),ensure_ascii=False,indent=1)
import collections
print(run,'turns',len(out),'kept original:',bad,'| beats/holds',sum('<beat>' in D[i]['text'] for i in D),sum('<hold>' in D[i]['text'] for i in D),'| open',sum(t['open'] for t in out),collections.Counter(D[i]['pace'] for i in D),collections.Counter(D[i]['comes_in'] for i in D))
for i,t in enumerate(out[3:26],3): print(f"  {D[i]['comes_in']:8}{D[i]['pace']:6}{'~' if t['open'] else ' '} {t['speaker']}: {t['text'][:170]}  [{t['why']}]")
