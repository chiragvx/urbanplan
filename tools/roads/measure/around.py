# buildings that roads cut or remove, as the viewer does it (buildings.ts here runs src/build/roadcut.ts; issue 8), and the
# small roads that go round one. (The starting line was counted by the rule before it: shrunk whole, or removed.)
import subprocess
from blds import *
subprocess.run('npm run -s roads:buildings -- '+' '.join(CITIES),shell=True,check=True,env={**os.environ,**({'BAKE_OUT':os.environ['REGIONS']} if os.environ.get('REGIONS') else {})})
def run(city):
    S,J=load(city);B=blds(city);B={k:v for k,v in B.items() if len(v[0])>=3}
    print('==',city,len(B),'buildings')
    n=json.load(open(f'data/raw/roads/measure/buildings-{city}.json'))
    number(city,'8 buildings removed',n['gone']);number(city,'8 buildings with a strip cut off',n['cut']);number(city,'8 named buildings removed',n['named gone'])
    ids=list(S);L=[LineString(curve(s)).simplify(.15) for s in S.values()]
    # small roads that close a ring round a few buildings
    F=list(polygonize(unary_union(L)));lt=shapely.STRtree(L);C=shapely.points(np.array([v[0].mean(0) for v in B.values()]));ar=np.array([shapely.area(Polygon(v[0])) for v in B.values()]);bt=shapely.STRtree(C)
    n=collections.Counter();ex=[];rl=0;seen=set()
    for f in F:
        if not 150<f.area<12000: continue
        e=f.exterior;bs=bt.query(f,predicate='contains');q=[ i for i in lt.query(e.buffer(.3)) if L[i].intersection(e.buffer(.3)).length>.6*min(L[i].length,e.length) and L[i].length>2]
        if not q or any(S[ids[i]]['cls'] not in SMALL for i in q): continue
        serv=sum(L[i].length for i in q if S[ids[i]]['cls']=='service')/sum(L[i].length for i in q)
        if len(bs)==0: n['small ring, no building']+=1;continue
        if len(bs)>3: continue
        if serv<.5: n['1-3 buildings, ringed by streets']+=1;continue
        n['1-3 buildings, ringed by service lanes']+=1;
        for i in q:
            if i not in seen: seen.add(i);rl+=L[i].length
        ex.append((f.area,(int(f.centroid.x),int(f.centroid.y)),len(bs),float(ar[bs].sum()/f.area),len(q)))
    print('  ',dict(n),'service lanes in those rings: %.0f km, %d pieces'%(rl/1000,len(seen)))
    ex.sort(key=lambda t:-t[3]);[print('     ',e) for e in ex[:8]]
for c in CITIES: run(c)
