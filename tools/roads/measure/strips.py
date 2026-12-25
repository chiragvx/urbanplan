# one road drawn as three or more strips (issue 2)
from city import *
import sys,math,collections,pickle;
MAJ={'motorway','trunk','primary','secondary','tertiary'}
for city in CITIES:
    S,J=load(city);ks=[];X=[];T=[]
    def hw(s): return sum(p['width'] for p in s['parts'])/2
    def dirs(s): d={p['dir'] for p in s['parts'] if p['kind']=='lane'};return 2 if len(d)>1 else 1
    for k,s in S.items():
        if s.get('elevated') or s.get('tunnel'): continue
        c=s['cls'].replace('_link','')
        if c not in MAJ and c not in('service','residential','unclassified','living_street'): continue
        E=even(curve(s))
        if len(E)<4: continue
        t=np.gradient(E,axis=0);t/=np.hypot(*t.T)[:,None]+1e-9;X.append(E);T.append(t);ks+= [k]*len(E)
    X=np.vstack(X);T=np.vstack(T);tree=cKDTree(X);cl=[S[k]['cls'].replace('_link','') for k in ks]
    I=[i for i in range(0,len(X)) if cl[i] in MAJ];tot=collections.Counter();spots=collections.defaultdict(list)
    for i in I:
        near=tree.query_ball_point(X[i],45);best={}
        nx=np.array([-T[i][1],T[i][0]])
        for b in near:
            if abs(T[i]@T[b])<.96: continue
            d=X[b]-X[i]
            if abs(d@T[i])>3: continue
            o=float(d@nx)
            if ks[b] not in best or abs(d@T[i])<best[ks[b]][1]: best[ks[b]]=(o,abs(d@T[i]))
        R=sorted((o,k) for k,(o,_) in best.items());m=[k for _,k in R].index(ks[i]) if ks[i] in best else None
        if m is None: continue
        lo=hi=m;nm=S[ks[i]].get('name')
        ok=lambda k:(S[k].get('name') and S[k].get('name')==nm) or 'service' in (S[k].get('name') or '').lower() or (not S[k].get('name'))
        gapok=lambda a,b:R[b][0]-R[a][0]-hw(S[R[a][1]])-hw(S[R[b][1]])<10
        while lo>0 and gapok(lo-1,lo) and ok(R[lo-1][1]): lo-=1
        while hi<len(R)-1 and gapok(hi,hi+1) and ok(R[hi+1][1]): hi+=1
        G=R[lo:hi+1];n=len(G)
        if n<2: continue
        big=[k for _,k in G if S[k]['cls'].replace('_link','') in MAJ]
        w=STEP/len(big)      # each strip on a main road counts its share
        lab=min(n,5);tot[lab]+=w
        if n>=3 and nm: spots[(n,nm)].append((w,tuple(X[i].round())))
    print(city,'km of road by how many separate strips lie side by side:',{k:round(v/1000,1) for k,v in sorted(tot.items())},'of about',round(len(I)*STEP/1000),'km main road drawn')
    number(city,'2 road in 3+ strips, km',sum(v for k,v in tot.items() if k>2)/1000)
    for (n,nm),v in sorted(spots.items(),key=lambda q:-sum(a for a,_ in q[1]))[:9]: print('  ',n,'strips',round(sum(a for a,_ in v)),'m',nm,v[len(v)//2][1])
