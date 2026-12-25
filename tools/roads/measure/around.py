# buildings that roads shrink or remove, as src/build/buildings.ts does (issue 8)
from blds import *
def run(city):
    S,J=load(city);B=blds(city);B={k:v for k,v in B.items() if len(v[0])>=3}
    print('==',city,len(B),'buildings')
    ids=[];G=[];L=[]
    for k,s in S.items():
        l=LineString(curve(s)).simplify(.15);L.append(l);ids.append(k)
        G.append(None if s.get('elevated') else l.buffer(sum(p['width'] for p in s['parts'])/2,cap_style='flat'))
    ok=[i for i,g in enumerate(G) if g is not None];tree=shapely.STRtree([G[i] for i in ok])
    res=collections.Counter();who=collections.Counter();gone=[];state={}
    for bid,(r,h,nm) in B.items():
        c=r.mean(0)
        def on(P): 
            a,b=tree.query(shapely.points(P),predicate='intersects');return [ok[q] for q in b]
        m=np.vstack([r,(r+np.roll(r,-1,0))/2]);h0=on(c[None]);st=None
        if h0: st='removed';w=h0
        else:
            w=on(m)
            if w:
                st='removed'
                for q in range(1,9):
                    if not on(c+(m-c)*(1-q*.06)): st='shrunk';break
        if st:
            state[bid]=(st,q if st=='shrunk' and w and not h0 else 0);kl=S[ids[w[0]]]['cls'].replace('_link','');res[st]+=1;who[(st,'small road' if kl in SMALL else 'main road')]+=1
            if st=='removed': gone.append((Polygon(r).area,h,nm,tuple(c.round()),S[ids[w[0]]]['cls'],S[ids[w[0]]].get('name')))
    print('  ',dict(res),dict(who));heavy=sum(1 for s,q in state.values() if s=='shrunk' and q>=4);print('   shrunk by a quarter or more:',heavy)
    gone.sort(key=lambda g:-g[0]);print('   biggest removed:',[(round(a),round(h),n,(int(c[0]),int(c[1])),cl) for a,h,n,c,cl,_ in gone[:12]]);print('   named removed:',sum(bool(g[2]) for g in gone),[g[2] for g in gone if g[2]][:14])
    number(city,'8 buildings removed',res['removed']);number(city,'8 buildings shrunk',res['shrunk']);number(city,'8 named buildings removed',sum(bool(g[2]) for g in gone))
    # small roads that close a ring round a few buildings
    F=list(polygonize(unary_union(L)));lt=shapely.STRtree(L);C=shapely.points(np.array([v[0].mean(0) for v in B.values()]));ar=np.array([shapely.area(Polygon(v[0])) for v in B.values()]);bt=shapely.STRtree(C);bk=list(B)
    n=collections.Counter();ex=[];rl=0;seen=set()
    for f in F:
        if not 150<f.area<12000: continue
        e=f.exterior;bs=bt.query(f,predicate='contains');q=[ i for i in lt.query(e.buffer(.3)) if L[i].intersection(e.buffer(.3)).length>.6*min(L[i].length,e.length) and L[i].length>2]
        if not q or any(S[ids[i]]['cls'] not in SMALL for i in q): continue
        serv=sum(L[i].length for i in q if S[ids[i]]['cls']=='service')/sum(L[i].length for i in q)
        if len(bs)==0: n['small ring, no building']+=1;continue
        if len(bs)>3: continue
        if serv<.5: n['1-3 buildings, ringed by streets']+=1;continue
        n['1-3 buildings, ringed by service lanes']+=1;h=[state[bk[i]][0] for i in bs if bk[i] in state]
        if 'removed' in h: n['   with a building removed']+=1
        elif h: n['   with a building shrunk']+=1
        for i in q:
            if i not in seen: seen.add(i);rl+=L[i].length
        ex.append((('removed' in h)*2+bool(h),f.area,(int(f.centroid.x),int(f.centroid.y)),len(bs),float(ar[bs].sum()/f.area),len(q),h))
    print('  ',dict(n),'service lanes in those rings: %.0f km, %d pieces'%(rl/1000,len(seen)))
    ex.sort(key=lambda t:(-t[0],-t[4]));[print('     ',e) for e in ex[:8]]
for c in CITIES: run(c)
