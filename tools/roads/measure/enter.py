# where a road meets a building it removes or shrinks: does the centre line itself run through, or only its width? (issue 8)
from blds import *
for city in CITIES:
    S,J=load(city);B=blds(city);ids=[k for k,s in S.items() if not s.get('elevated')];L=[LineString(curve(S[k])) for k in ids];t=shapely.STRtree(L);n=collections.Counter()
    hw=[sum(p['width'] for p in S[k]['parts'])/2 for k in ids];big=[]
    for bid,(r,h,nm) in B.items():
        if len(r)<3: continue
        P=Polygon(r)
        if not P.is_valid: P=P.buffer(0)
        if P.is_empty: continue
        q=t.query(P.buffer(18));D=[(L[i].distance(P),i) for i in q if S[ids[i]] ]
        D=[(d,i) for d,i in D if d<hw[i]]
        if not D: continue
        thr=sum(L[i].intersection(P).length for d,i in D if d==0);c=shapely.Point(r.mean(0));gone=any(L[i].distance(c)<hw[i] for _,i in D)
        need=max(hw[i]-d for d,i in D)
        k='centre line runs through' if thr>3 else 'only the edge touches'
        n[k]+=1
        if k[0]=='o': n['   edge: under 1 m' if need<1 else '   edge: 1-2 m' if need<2 else '   edge: 2 m+']+=1
        if gone: n['  removed, '+k]+=1
    number(city,'8 road runs through the building',n['centre line runs through']);number(city,'8 only the edge touches',n['only the edge touches'])
    print(city,dict(n))
