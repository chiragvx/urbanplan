# can every road still be reached? (every step: may not get worse)
from city import *
for city in CITIES:
    S,J=load(city);up={}
    def f(a):
        while up.setdefault(a,a)!=a: up[a]=up[up[a]];a=up[a]
        return a
    ln={k:float(np.hypot(*np.diff(curve(s),axis=0).T).sum()) for k,s in S.items()}
    for s in S.values(): up[f(s['a'])]=f(s['b'])
    g=collections.Counter()
    for k,s in S.items(): g[f(s['a'])]+=ln[k]
    number(city,'0 roads, pieces',len(S));number(city,'0 junctions and ends',len({n for s in S.values() for n in(s['a'],s['b'])}));number(city,'0 roads, km',sum(ln.values())/1000)
    number(city,'0 cut off from the rest, km',(sum(g.values())-max(g.values()))/1000);print(city,NUM[city])
