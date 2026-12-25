# width jumps along a road (issue 6)
from city import *
import sys,math,collections,re;
MAJ=['motorway','trunk','primary','secondary','tertiary']
def desc(s):
    P=s['parts'];L=[p for p in P if p['kind'] in('lane','bus')];w=sum(p['width'] for p in P);med=sum(p['width'] for p in P if p['kind']=='median')
    return w,len(L),med,len({p['dir'] for p in L})>1
for city in CITIES:
    S,J=load(city);LN={k:float(np.hypot(*np.diff(curve(s),axis=0).T).sum()) for k,s in S.items()}
    print('=====',city)
    q=[k for k,s in S.items() if re.search(r'senapati\s*bapat',s.get('name') or '',re.I)]
    print('Senapati Bapat:',len(q),'pieces',collections.Counter((S[k]['name'],S[k].get('widthSrc')) for k in q))
    g=collections.defaultdict(float)
    for k in q:
        w,n,m,two=desc(S[k]);g[(round(w*2)/2,n,'two-way' if two else 'one-way',round(m,1),S[k].get('widthSrc'),S[k].get('reserve'))]+=LN[k]
    for a,b in sorted(g.items(),key=lambda t:-t[1])[:16]: print('   %5.0f m'%b,a)
    src=collections.defaultdict(lambda:[0,0]);cov=collections.defaultdict(lambda:[0,0])
    for k,s in S.items():
        c=s['cls'].replace('_link','')
        if c not in MAJ: continue
        src[s.get('widthSrc')][0]+=LN[k];cov[c][0]+=LN[k];cov[c][1]+=LN[k]*bool(s.get('reserve'))
    print('main roads by width source (km):',{str(a):round(b[0]/1000) for a,b in src.items()});print('DP reserve known:',{c:f'{round(b[1]/1000)} of {round(b[0]/1000)} km' for c,b in cov.items()})
    R=collections.defaultdict(list)
    for k,s in S.items():
        if s['cls'] in MAJ and s.get('name') and not s.get('elevated') and not s.get('tunnel'): R[(s['name'],desc(s)[3])].append(k)
    tot=0;n=0;var=0;st=collections.Counter();bad=[];ch=0;okr=0
    for (nm,two),ks in R.items():
        L=sum(LN[k] for k in ks)
        if L<500: continue
        n+=1;ws=collections.defaultdict(float)
        for k in ks: ws[round(desc(S[k])[0])]+=LN[k]
        W=sorted((desc(S[k])[0],LN[k]) for k in ks);c=0;med=W[-1][0]
        for w,l in W:
            c+=l
            if c>=L/2: med=w;break
        offl=sum(l for w,l in W if abs(w-med)>1.5);tot+=L;var+=offl
        ad=0;jn=collections.defaultdict(list)
        for k in ks: jn[S[k]['a']].append(k);jn[S[k]['b']].append(k)
        for v in jn.values():
            if len(v)==2 and abs(desc(S[v[0]])[0]-desc(S[v[1]])[0])>1: ad+=1
        ch+=ad;st['0' if ad==0 else '1-3' if ad<4 else '4-9' if ad<10 else '10+']+=1;bad.append((ad,nm,'two-way' if two else 'one-way',round(L),len(ws),W[0][0],W[-1][0],round(med,1)))
        rs=[(S[k]['reserve'],LN[k]) for k in ks if S[k].get('reserve')]
        if sum(l for _,l in rs)>L*.3: okr+=L
    print(f'named main roads 500 m+: {n}, {tot/1000:.0f} km; {ch} places where width jumps >1 m; {var/1000:.0f} km is >1.5 m off its road\'s usual width; roads by jumps {dict(st)}; DP width on a good share of {okr/1000:.0f} km')
    number(city,'6 width jumps',ch);number(city,'6 off the usual width, km',var/1000)
    for b in sorted(bad,reverse=True)[:12]: print('    %3d jumps  %s (%s) %d m, %d widths, %.1f to %.1f m, usual %.1f'%b)
