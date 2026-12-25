# every number of docs/plans/road-fix.md for a city, beside the starting line (start.json)
#   npm run roads:measure -- [pune] [mumbai] [--start]        --start: these are the starting line from now on
# Details of each script go to data/raw/roads/measure/<script>.log. The fault count is that of the last npm run roads:faults.
import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
here=os.path.dirname(os.path.abspath(__file__));work='data/raw/roads/measure';os.makedirs(work,exist_ok=True)
cities=[a for a in sys.argv[1:] if not a.startswith('-')] or ['pune','mumbai'];start=os.path.join(here,'start.json')
def one(n):
    t=time.time();f=f'{work}/{n}.numbers.json'
    if os.path.exists(f): os.remove(f)
    with open(f'{work}/{n}.log','w',encoding='utf8') as log: c=subprocess.run([sys.executable,os.path.join(here,n+'.py'),*cities],stdout=log,stderr=log,env={**os.environ,'NUMBERS':f,'PYTHONIOENCODING':'utf8'}).returncode
    print(f'  {n}: {time.time()-t:.0f} s'+('' if not c else f' FAILED, see {work}/{n}.log'),flush=True);return n,c,json.load(open(f)) if not c else {}
now={c:{} for c in cities}
with ThreadPoolExecutor(3) as ex: R=list(ex.map(one,['perimeter','around','enter','wavy','balance','dual','strips','side','slips','width','reach']))
for _,_,d in R:
    for c in cities: now[c].update(d.get(c,{}))
for c in cities:
    f=f'data/raw/faults/{c}-list.json'
    if os.path.exists(f) and not os.environ.get('REGIONS'): P=json.load(open(f,encoding='utf8'))['places'];now[c]['0 places with faults']=len(P);now[c]['0 fault score']=round(sum(p['score'] for p in P))
was=json.load(open(start)) if os.path.exists(start) else {}
for c in cities:
    print('\n'+c);b=was.get(c,{})
    for k in sorted(now[c]): print(f'  {k:<62}{now[c][k]:>10g}'+(f'   start {b[k]:g}'+(f' ({now[c][k]-b[k]:+g})' if now[c][k]!=b[k] else '') if k in b else ''))
bad=[n for n,c,_ in R if c]
if bad: sys.exit('failed: '+', '.join(bad))
if '--start' in sys.argv: json.dump({**was,**now},open(start,'w',newline='\n'),indent=1,sort_keys=True);print('\nsaved as the starting line')
