# small lanes that make a full crossing on a main road (issue 3)
from city import *
import sys,math,collections;
RANK={'motorway':6,'trunk':5,'primary':4,'secondary':3,'tertiary':2}
rk=lambda s:RANK.get(s['cls'].replace('_link',''),1)
for city in CITIES:
    S,J=load(city);C={k:curve(s) for k,s in S.items()};E=collections.defaultdict(list)
    for k,s in S.items():
        c=C[k]
        if len(c)<2: continue
        n=min(6,len(c)-1);E[s['a']].append((k,math.atan2(*(c[n]-c[0])[::-1])));E[s['b']].append((k,math.atan2(*(c[-1-n]-c[-1])[::-1])))
    def info(k):
        L=[p for p in S[k]['parts'] if p['kind']=='lane'];d={p['dir'] for p in L};return len(L),len(d)>1,any(p['kind']=='median' for p in S[k]['parts'])
    n=collections.Counter()
    for j,A in E.items():
        if len(A)<3: continue
        n['junctions, 3+ arms']+=1
        best=None
        for i in range(len(A)):
            for m in range(i):
                t=abs(math.pi-abs((A[i][1]-A[m][1]+math.pi)%(2*math.pi)-math.pi));a,b=S[A[i][0]],S[A[m][0]]
                if t<.6 and rk(a)>=2 and rk(b)>=2:
                    q=(min(rk(a),rk(b)),min(info(A[i][0])[0],info(A[m][0])[0]),-t)
                    if best is None or q>best[0]: best=(q,i,m)
        if not best: continue
        _,i,m=best;la,two,_m=info(A[i][0]);lb,two2,_m2=info(A[m][0])
        rest=[A[q] for q in range(len(A)) if q not in(i,m)]
        div=_m or _m2;main=min(la,lb)
        if main<(4 if two else 2): continue
        n['on a main road (4+ lanes, or 2+ one-way)']+=1
        if not all(info(k)[0]<=2 and rk(S[k])<=1 for k,_ in rest): n['  bigger road joins: stays full']+=1;continue
        u=A[i][1];sides={math.sin(a-u)>0 for _,a in rest}
        tag='one side only' if len(sides)==1 else 'small lanes on both sides'
        n[f'  small only, {tag}']+=1
        n[f'     {"divided" if div else ("undivided" if two else "one-way half")}, {tag}']+=1
        if J[j].get('signals'): n['     with signals set']+=1
    number(city,'3 main road junctions',n['on a main road (4+ lanes, or 2+ one-way)']);number(city,'3 of them, only small lanes join',n['  small only, one side only']+n['  small only, small lanes on both sides'])
    print(city);[print('  ',k,v) for k,v in sorted(n.items(),key=lambda q:0)]
