# parallel roads that sway against each other (issue 5)
from city import *
def run(city):
    S,J=load(city);C={k:curve(s) for k,s in S.items()}
    # join sections straight through junctions (same name, turn < 25 deg)
    ends=collections.defaultdict(list)
    for k,s in S.items():
        c=C[k]
        if len(c)<3: continue
        n=min(6,len(c)-1)
        for e,(p,q) in enumerate(((c[0],c[n]),(c[-1],c[-1-n]))): ends[s['a'] if e==0 else s['b']].append((k,e,math.atan2(*(q-p)[::-1])))
    link={}
    for j,L in ends.items():
        c=[]
        for i in range(len(L)):
            for m in range(i):
                if L[i][0]==L[m][0]: continue
                a,b=S[L[i][0]],S[L[m][0]]
                t=abs(math.pi-abs((L[i][2]-L[m][2]+math.pi)%(2*math.pi)-math.pi))
                if t<0.44 and a.get('name')==b.get('name'): c.append((t,L[i][:2],L[m][:2]))
        for t,a,b in sorted(c):
            if a not in link and b not in link: link[a]=b;link[b]=a
    done=set();chains=[]
    for k in S:
        if k in done or len(C[k])<3: continue
        cur=(k,0);seen={k}
        while cur in link and link[cur][0] not in seen: n=link[cur];seen.add(n[0]);cur=(n[0],1-n[1])
        pts=[];ids=[];cur=(cur[0],cur[1])
        while True:
            q,e=cur
            if q in done: break
            done.add(q);p=C[q] if e==0 else C[q][::-1];pts.append(p);ids+=[q]*len(p);n=link.get((q,1-e))
            if not n: break
            cur=n
        P=np.vstack(pts);keep=np.r_[True,np.hypot(*np.diff(P,axis=0).T)>.01];P=P[keep];ids=np.array(ids)[keep]
        if len(P)<3: continue
        E=even(P)
        if len(E)<20: continue
        t=cKDTree(P);chains.append((E,ids[t.query(E)[1]]))
    X=np.vstack([c[0] for c in chains]);who=np.concatenate([[i]*len(c[0]) for i,c in enumerate(chains)])
    IDS=np.concatenate([c[1] for c in chains])
    T=[np.gradient(c[0],axis=0) for c in chains];T=[t/np.hypot(*t.T)[:,None] for t in T];TT=np.vstack(T);tree=cKDTree(X)
    # each road's own sideways wobble: off its 100 m average
    def own(E):
        w=min(25,len(E)//2*2-1);m=np.c_[uniform_filter1d(E[:,0],w,mode='nearest'),uniform_filter1d(E[:,1],w,mode='nearest')];return E-m
    res=[]
    for i,(E,ids) in enumerate(chains):
        gap=collections.defaultdict(dict)
        for a,L in enumerate(tree.query_ball_point(E,40)):
            for b in L:
                w=who[b]
                if w==i: continue
                if abs(T[i][a]@TT[b])<0.94: continue
                d=X[b]-E[a]
                if abs(d@T[i][a])>STEP*.75: continue
                g=T[i][a][0]*d[1]-T[i][a][1]*d[0]
                if w not in gap or a not in gap[w] or abs(g)<abs(gap[w][a][0]): gap[w][a]=(g,b)
        for w,G in gap.items():
            if w<i: continue
            A=sorted(G);r=[A[0]]
            def flush(r):
                if len(r)<25: return            # beside each other for 100 m
                g=np.array([G[a][0] for a in r]);s=np.arange(len(g))*STEP
                if (np.sign(g)!=np.sign(g[0])).any(): return
                tr=np.polyval(np.polyfit(s,g,1 if len(g)<50 else 2),s);e=g-tr;rms=e.std()
                z=np.sign(np.where(abs(e)<.3*rms,0,e));z=z[z!=0];turns=int((np.diff(z)!=0).sum())
                drift=abs(tr[-1]-tr[0])/s[-1]
                res.append(dict(rms=rms,peak=abs(e).max(),turns=turns,per=turns/s[-1]*1000,len=float(s[-1]),gap=float(np.median(abs(g))),drift=drift,x=E[r[len(r)//2]][0],z=E[r[len(r)//2]][1],a=sorted(set(ids[r])),b=sorted(set(IDS[[G[k][1] for k in r]])) if rms>.6 else [],i=i,w=int(w)))
            for a in A[1:]:
                if a-r[-1]<=2: r.append(a)
                else: flush(r);r=[a]
            flush(r)
    km=sum(r['len'] for r in res)/1000
    par=[r for r in res if r['drift']<.06]
    print(f"{city}: {len(chains)} roads, {len(res)} pairs side by side >100 m ({km:.0f} km), {len(par)} keep an even gap overall ({sum(r['len'] for r in par)/1000:.0f} km)")
    r=np.array([p['rms'] for p in par]);print('  wobble m: median %.2f, 75%% %.2f, 90%% %.2f, 97%% %.2f'%tuple(np.percentile(r,[50,75,90,97])))
    W=[p for p in par if p['rms']>.6 and p['turns']>=3 and p['rms']<6]
    print(f"  WAVY (wobble >0.6 m, sways 3+ times): {len(W)} pairs, {sum(p['len'] for p in W)/1000:.0f} km")
    number(city,'5 swaying pairs',len(W));number(city,'5 swaying pairs, km',sum(p['len'] for p in W)/1000)
    W.sort(key=lambda p:-p['rms']*p['turns'])
    nm=lambda ids:next((S[k].get('name') for k in ids if S[k].get('name')),S[ids[0]].get('cls') or '-')
    for p in W[:14]: print(f"   {p['rms']:.1f} m, peak {p['peak']:.1f}, {p['turns']} sways in {p['len']:.0f} m, gap {p['gap']:.0f} | {nm(p['a'])} / {nm(p['b'])} | {p['x']:.0f},{p['z']:.0f}")
    json.dump([{**p,'a':list(map(str,p['a'])),'b':list(map(str,p['b']))} for p in W],open(WORK+f'/wavy-{city}.json','w'))
    import pickle;pickle.dump(([c[0] for c in chains],W),open(WORK+f'/wavy-{city}.pkl','wb'))
for c in CITIES: run(c)
