# one road drawn as two, one for each direction (issue 1)
from city import *
import sys,os,math,collections,json;
MAJ={'motorway','trunk','primary','secondary','tertiary'}
def work(city):
    S,J=load(city);K=[];X=[];T=[];off=[];two=0;tw_all=0
    for k,s in S.items():
        L=[p for p in s['parts'] if p['kind'] in('lane','bus')];d={p['dir'] for p in L}
        E=even(curve(s));ln=float(np.hypot(*np.diff(E,axis=0).T).sum());c=s['cls'].replace('_link','')
        if c in MAJ and len(d)>1 and any(p['kind']=='median' for p in s['parts']): two+=ln
        if len(d)!=1 or 0 in d or len(E)<2: continue
        if list(d)[0]<0: E=E[::-1]
        t=np.gradient(E,axis=0);t/=np.hypot(*t.T)[:,None]+1e-9;X.append(E);T.append(t);K+=[k]*len(E)
    X=np.vstack(X);T=np.vstack(T);tree=cKDTree(X);W={k:sum(p['width'] for p in S[k]['parts'])/2 for k in set(K)}
    AX=[];AK=[]
    for k,q in S.items():
        if q['cls'].replace('_link','') not in MAJ|{'residential','unclassified','service'}: continue
        E=even(curve(q));AX.append(E);AK+=[k]*len(E)
    AX=np.vstack(AX);AT=cKDTree(AX)
    def between(i,o,k,q):
        n=np.array([-T[i][1],T[i][0]])
        for j in AT.query_ball_point(X[i]+n*o/2,max(3,o/2)):
            if AK[j] in(k,q): continue
            d=AX[j]-X[i]
            if abs(d@T[i])<=2.5 and 2<d@n<o-2: return True
        return False
    lev=lambda s:'up' if s.get('elevated') else 'down' if s.get('tunnel') else 'ground'
    hit=collections.defaultdict(list);N=collections.Counter(K);step={}
    for i,L in enumerate(tree.query_ball_point(X,60)):
        k=K[i];s=S[k]
        if s['cls'].replace('_link','') not in MAJ and s['cls'] not in('residential','unclassified'): continue
        b=None
        for j in L:
            if K[j]==k or T[i]@T[j]>-.94: continue
            d=X[j]-X[i]
            if abs(d@T[i])>3: continue
            o=-T[i][1]*d[0]+T[i][0]*d[1]      # + = right of travel (x east, z south)
            if o<=0.5: continue
            if b is None or o<b[0]: b=(float(o),K[j])
        if b: hit[k].append((*b,i))
    SPOTS=[];tot=collections.Counter();ex=collections.defaultdict(collections.Counter);at={};pr=collections.defaultdict(list);used=0;allone=0;seen=0
    for k,H in hit.items():
        s=S[k];pt=STEP
        for o,q,i in H:
            r=S[q];g=o-W[k]-W[q];link='_link' in s['cls'] or '_link' in r['cls']
            same=s.get('name') and s.get('name')==r.get('name');nn=not s.get('name') or not r.get('name')
            cs=s['cls'].replace('_link','')==r['cls'].replace('_link','')
            if g<=25 and not link and lev(s)==lev(r) and between(i,o,k,q): why='w another road lies between them'
            elif link: why='z slip road or ramp (not a pair)'
            elif lev(s)!=lev(r): why='y different level'
            elif not cs and not same: why='x different kind of road (service etc.)'
            elif g>25: why='d wide gap (25 m+ between edges)'
            elif not same and not nn: why='c names differ'
            elif nn and not same: why='b a name is missing'
            elif g<=8: why='a same name, close (under 8 m)'
            else: why='a2 same name, 8-25 m apart'
            m='main' if s['cls'].replace('_link','') in MAJ else 'small'
            tot[(why,m)]+=pt/2/1000
            if why[0] in 'abc': SPOTS.append((why,m,k,q,round(g,1),float(X[i][0]),float(X[i][1])))
            if m=='main' and why[0]=='c': pr[tuple(sorted((s['name'],r['name'])))].append((g,tuple(int(v) for v in X[i])))
            if m=='main': ex[why][s.get('name') or s['cls']]+=pt/2;at.setdefault((why,s.get('name') or s['cls']),tuple(int(v) for v in X[i]))
    print(city,'main roads already one divided road: %.0f km'%(two/1000))
    for w in sorted({a for a,_ in tot}): print('   %-42s main %5.1f km, small %5.1f km'%(w,tot[(w,'main')],tot[(w,'small')]), [(n,round(v),at[(w,n)]) for n,v in ex[w].most_common(4)] if w[0] in 'abc' else '')
    for w in sorted({a for a,_ in tot}):
        if w[0] in 'abc': number(city,'1 split by direction, km: '+w.split(' ',1)[1],tot[(w,'main')]+tot[(w,'small')])
    import pickle;pickle.dump(SPOTS,open(WORK+f'/dual-{city}.pkl','wb'))
    tot2=sum(len(v) for v in pr.values());print('   name pairs:',len(pr))
    for n,v in sorted(pr.items(),key=lambda q:-len(q[1]))[:22]: print('     %5.0f m  gap %4.1f  %s  |  %s  %s'%(len(v)*STEP/2,np.median([g for g,_ in v]),*n,v[len(v)//2][1]))
for c in CITIES: work(c)
