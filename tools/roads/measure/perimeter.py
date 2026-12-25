# finds perimeter roads: unnamed service lanes that loop round a few buildings and lead nowhere else (issue 9)
import pickle
from blds import *
MAIN={'motorway','trunk','primary','secondary','tertiary'}
class UF(dict):
    def f(s,a):
        while s.setdefault(a,a)!=a: s[a]=s[s[a]];a=s[a]
        return a
    def u(s,a,b): s[s.f(a)]=s.f(b)
def run(city):
    S,J=load(city);B={k:v for k,v in blds(city).items() if len(v[0])>=3};ids=list(S);L=[LineString(curve(S[k])).simplify(.15) for k in ids];ix={k:i for i,k in enumerate(ids)};ln={k:L[ix[k]].length for k in ids}
    hw={k:sum(p['width'] for p in S[k]['parts'])/2 for k in ids};lt=shapely.STRtree(L);bk=list(B);bt=shapely.STRtree(shapely.points(np.array([B[k][0].mean(0) for k in bk])))
    serv={k for k,s in S.items() if s['cls']=='service' and not s.get('elevated') and not s.get('tunnel') and not s.get('locked')}
    noname={k for k in serv if not s_name(S[k])}
    mt=[ix[k] for k in ids if S[k]['cls'].replace('_link','') in MAIN];mtree=shapely.STRtree([L[i] for i in mt])
    def beside(k):       # a highway's own service road: runs along a main road for most of its length
        l=L[ix[k]];q=shapely.line_interpolate_point(l,np.linspace(.1,.9,7),normalized=True);n=0
        for p in q:
            for j in mtree.query(p.buffer(25)):
                g=L[mt[j]]
                if g.distance(p)>25: continue
                a=g.project(p);u=np.array(g.interpolate(min(a+3,g.length)).coords[0])-np.array(g.interpolate(max(a-3,0)).coords[0]);b=l.project(p);v=np.array(l.interpolate(min(b+3,l.length)).coords[0])-np.array(l.interpolate(max(b-3,0)).coords[0])
                if abs(u@v)>.92*np.hypot(*u)*np.hypot(*v): n+=1;break
        return n>=4 and l.length>60
    deg=collections.defaultdict(set);street=set()
    for k,s in S.items(): deg[s['a']].add(k);deg[s['b']].add(k)
    ring={};info=collections.Counter()
    pg=shapely.points(np.array([B[k][0].mean(0) for k in bk]));foot=np.array([Polygon(B[k][0]).area for k in bk]);polys=[Polygon(B[k][0]).buffer(0) for k in bk];pt=shapely.STRtree(polys)
    for f in polygonize(unary_union(L)):
        if not 150<f.area<25000: continue
        inn=bt.query(f,predicate='contains')
        if not 1<=len(inn)<=3: continue
        e=f.exterior;z=e.buffer(.3);q=[ids[i] for i in lt.query(z) if L[i].length>2 and L[i].intersection(z).length>.6*min(L[i].length,e.length)]
        loop=[k for k in q if k in noname or (S[k]['cls'] in SMALL and not s_name(S[k]) and not S[k].get('elevated') and not S[k].get('tunnel') and not S[k].get('locked'))]
        if not loop or sum(ln[k] for k in loop)<.55*sum(ln[k] for k in q): continue
        info['loops round 1-3 buildings']+=1
        if foot[inn].sum()<.25*f.area: info['left: building fills under a quarter']+=1;continue
        # other buildings that stand outside and have only this loop beside them
        own=set(inn);g=shapely.union_all([L[ix[k]] for k in loop]);Q={ix[k] for k in loop};dep=0
        for b in pt.query(g.buffer(15)):
            if b in own or polys[b].distance(g)>15 or foot[b]<25: continue
            if not any(m not in Q and L[m].distance(polys[b])<15 for m in lt.query(polys[b].buffer(15))): dep+=1
        if dep>1: info['left: other buildings depend on it']+=1;continue
        # streets: only a loop that comes back to one street
        if any(k not in noname for k in loop):
            o={k for k in {x for k in loop for n in(S[k]['a'],S[k]['b']) for x in deg[n]}-set(loop) if S[k]['cls']!='service'}
            if len({s_name(S[k]) or S[k]['cls'] for k in o})>1: info['left: street joining two others']+=1;continue
        info['perimeter loops']+=1
        info['perimeter loops, all service lanes' if all(k in noname for k in loop) else 'perimeter loops with a street in them']+=1
        for k in loop: ring[k]='1-3' if k in noname and all(q in noname for q in loop) else ring.get(k,'street')
    cand={k for k in ring if not beside(k)};info['left: runs along a main road']=len(ring)-len(cand)
    # nothing else may depend on it: every street and named road stays joined to what it was joined to
    def pick(tiers):
        C={k for k in cand if ring[k] in tiers};full=UF();cut=UF()
        for k,s in S.items():
            full.u(s['a'],s['b'])
            if k not in C: cut.u(s['a'],s['b'])
        # sections given back where taking them out cuts a street (or 150 m+ of other lanes) off
        grp=collections.defaultdict(float);st=collections.defaultdict(bool)
        for k,s in S.items():
            if k in C: continue
            r=cut.f(s['a']);grp[r]+=ln[k];st[r]|=k not in serv
        sizes=collections.defaultdict(float)
        for r,v in grp.items(): sizes[full.f(r)]=max(sizes[full.f(r)],v)
        need=0;need_len=0
        for k in sorted(C,key=lambda k:ln[k]):
            a,b=cut.f(S[k]['a']),cut.f(S[k]['b'])
            if a==b: continue
            def matters(r): return st[r] or grp[r]>150
            if matters(a) and matters(b): cut.u(a,b);r=cut.f(a);st[r]=st[a] or st[b];grp[r]=grp[a]+grp[b];C.discard(k);need+=1;need_len+=ln[k]
        # leftover stubs: lanes that now end nowhere
        stub=0;ch=True;alive=collections.Counter()
        for k,s in S.items():
            if k not in C: alive[s['a']]+=1;alive[s['b']]+=1
        touched={n for k in C for n in(S[k]['a'],S[k]['b'])}
        while ch:
            ch=False
            for n in list(touched):
                if alive[n]!=1: continue
                k=next(q for q in deg[n] if q not in C)
                if k in noname and ln[k]<80 and not beside(k):
                    C.add(k);stub+=1;ch=True
                    for m in(S[k]['a'],S[k]['b']): alive[m]-=1;touched.add(m)
        # the only way to a group of buildings: a pocket of lanes that more than 6 buildings have as their only road stays
        P=UF()
        for k in C: P.u(S[k]['a'],S[k]['b'])
        rest=[ix[k] for k in ids if k not in C];rt=shapely.STRtree([L[i] for i in rest]);mine=sorted(C);ct=shapely.STRtree([L[ix[k]] for k in mine]);only=collections.Counter();pg=shapely.points(np.array([B[k][0].mean(0) for k in bk]))
        far=rt.query_nearest(pg,return_distance=True,all_matches=False)[1];(b_,c_),dd=ct.query_nearest(pg,return_distance=True,all_matches=False)
        for b,c,d in zip(b_,c_,dd):
            if d<30 and far[b]>45: only[P.f(S[mine[c]]['a'])]+=1
        back={k for k in C if only[P.f(S[k]['a'])]>6};info['pockets kept, only way in']=sum(v>6 for v in only.values());C-=back
        info['pieces kept, only way in']=len(back);return C,need,stub
    print('==',city,dict(info),'service lanes in all: %.0f km'%(sum(ln[k] for k in serv)/1000))
    G=[k for k in ids if not S[k].get('elevated')];g=[L[ix[k]].buffer(hw[k],cap_style='flat') for k in G];tr=shapely.STRtree(g);out={}
    for nm,t in(('1-3 buildings',{'1-3'}),('with street loops',{'1-3','street'})):
        C,need,stub=pick(t);out[nm]=C;n=collections.Counter()
        gone={x for x in deg if deg[x]<=C}
        for bid,(r,h,name) in B.items():
            c=r.mean(0);m=np.vstack([r,(r+np.roll(r,-1,0))/2]);a,b=tr.query(shapely.points(np.vstack([c[None],m])),predicate='intersects')
            if not len(b): continue
            w={G[i] for i in b}
            if w&C: n['touched by them']+=1;n['fully freed']+=w<=C
        if nm=='1-3 buildings': number(city,'9 perimeter loops',info['perimeter loops, all service lanes']);number(city,'9 perimeter roads, km',sum(ln[k] for k in C)/1000);number(city,'9 perimeter roads, pieces',len(C));number(city,'9 junctions they make',len(gone))
        print(f"  {nm}: {len(C)} pieces, {sum(ln[k] for k in C)/1000:.0f} km; {len(gone)} junctions go; kept because something depends on them {need}; leftover stubs added {stub};",dict(n))
    print('  ',dict(info));pickle.dump((S,L,ids,B,out,ring),open(WORK+f'/perim-{city}.pkl','wb'))
def s_name(s): return (s.get('name') or '').strip()
for c in CITIES: run(c)
