# finds perimeter roads: unnamed service lanes that loop round a few buildings and lead nowhere else (issue 9)
import heapq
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
    faces=[];ring={};info=collections.Counter()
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
        faces.append(loop)
        for k in loop: ring[k]='1-3' if k in noname and all(q in noname for q in loop) else ring.get(k,'street')
    cand={k for k in ring if not beside(k)};info['left: runs along a main road']=len(ring)-len(cand)
    # nothing else may depend on it: every street and named road stays joined to what it was joined to
    def pick(tiers):
        C={k for k in cand if ring[k] in tiers};full=UF();cut=UF()
        for k,s in S.items():
            full.u(s['a'],s['b'])
            if k not in C: cut.u(s['a'],s['b'])
        # given back: the shortest way to every road that taking them out cuts off
        need=0;need_len=0;kept=[k for k in S if k not in C];main=collections.defaultdict(collections.Counter);alive_={cut.f(S[k]['a']) for k in kept}
        for k in kept: main[full.f(S[k]['a'])][cut.f(S[k]['a'])]+=ln[k]
        near=collections.defaultdict(list)
        for k in C: near[S[k]['a']].append((k,S[k]['b']));near[S[k]['b']].append((k,S[k]['a']))
        for groups in main.values():
            if len(groups)<2: continue
            nodes=collections.defaultdict(set)
            for n in {n for k in C for n in(S[k]['a'],S[k]['b'])}: nodes[cut.f(n)].add(n)
            big=max(groups,key=groups.get)
            for g in sorted(groups,key=groups.get):
                if g==big or cut.f(g)==cut.f(big): continue
                here=cut.f(g);q=[(0,n,None,None) for n in nodes[here]];heapq.heapify(q);seen={}
                while q:
                    d,n,by,prev=heapq.heappop(q)
                    if n in seen: continue
                    seen[n]=(by,prev);r=cut.f(n)
                    if r!=here and r in alive_: break
                    for k,m in near[n]:
                        if m not in seen: heapq.heappush(q,(d+ln[k],m,k,n))
                else: continue
                while seen[n][0]:
                    k,m=seen[n];C.discard(k);need+=1;need_len+=ln[k];ra,rb=cut.f(n),cut.f(m);x=nodes[ra]|nodes[rb];cut.u(n,m);r=cut.f(n);nodes[r]=x;alive_.add(r);n=m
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
        info['pieces kept, only way in']=len(back);return spare(C),need,stub
    # groups that stay as they are: the lane grid of a colony or campus (4 loops or more side by side, or 5 with a street for an edge), one that carries a
    # street on to somewhere else, the two sides of a divided avenue, and what stands at a station or an airport
    def spare(C):
        P=UF();G=collections.defaultdict(list)
        for k in C: P.u(S[k]['a'],S[k]['b'])
        for k in C: G[P.f(S[k]['a'])].append(k)
        cl=sorted(k for k in C if {p['dir'] for p in S[k]['parts'] if p['kind']=='lane'}=={1});ct=shapely.STRtree([L[ix[k]] for k in cl])
        def way(l,p,e=3): a=l.project(p);return np.array(l.interpolate(min(a+e,l.length)).coords[0])-np.array(l.interpolate(max(a-e,0)).coords[0])
        def avenue(k):
            l=L[ix[k]]
            if l.length<40 or k not in cs: return False
            n=0
            for p in shapely.line_interpolate_point(l,np.linspace(.15,.85,6),normalized=True):
                u=way(l,p)
                for j in ct.query(p.buffer(20)):
                    m=L[ix[cl[j]]];q=m.interpolate(m.project(p))
                    if cl[j]==k or not 4<q.distance(p)<20: continue
                    v=way(m,q)
                    if u@v<-.94*np.hypot(*u)*np.hypot(*v) and not len(pt.query(LineString([p,q]),predicate='intersects')): n+=1;break
            return n>=4
        cs=set(cl);out=set(C);side=collections.Counter()
        for l in faces:
            for g in {P.f(S[k]['a']) for k in l if k in C}: side[g]+=1
        for g in G.values():
            N={n for k in g for n in(S[k]['a'],S[k]['b'])};why=None
            hold=[n for n in N if deg[n]-C];ends=[n for n in hold if len(deg[n]-C)==1 and any(S[k]['cls']!='service' for k in deg[n]-C)]
            if len(g)-len(N)+1>=4 or side[P.f(S[g[0]]['a'])]>=5: why='kept: grid of lanes'
            elif ends and len(hold)>1: why='kept: carries a street on'
            elif any(avenue(k) for k in g): why='kept: divided avenue'
            elif any(L[ix[k]].distance(q)<r for k in g for q,r in special): why='kept: at a station or airport'
            if why: info[why]+=1;info[why+', km']+=sum(ln[k] for k in g)/1000;out-=set(g)
        return out
    special=[]
    for f in('metro','railway'):
        p=f'{REGIONS}/{city}/{f}.json.gz'
        if os.path.exists(p):
            for q in json.load(gzip.open(p,'rt',encoding='utf8'))['stations']:
                if not q.get('under'): a=q['rot'];h=q['len']/2;d=np.array([math.cos(a),math.sin(a)]);special.append((LineString([(q['x'],q['z'])-d*h,(q['x'],q['z'])+d*h]),120))
                for e in q.get('ent') or []: special.append((shapely.Point(e[0],e[1]),40))
    p=f'{REGIONS}/{city}/airport.json.gz'
    if os.path.exists(p):
        for a in json.load(gzip.open(p,'rt',encoding='utf8'))['airports']:
            q=[np.array(v['r']).reshape(-1,2) for v in a['pave'] if len(v['r'])>=6]
            if q: special.append((shapely.MultiPoint(np.vstack(q)).convex_hull,60))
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
    print('  ',dict(info));json.dump(sorted(out['1-3 buildings']),open(WORK+f'/perim-{city}.json','w'));pickle.dump((S,L,ids,B,out,ring),open(WORK+f'/perim-{city}.pkl','wb'))
def s_name(s): return (s.get('name') or '').strip()
for c in CITIES: run(c)
