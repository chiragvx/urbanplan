# lanes before a flyover or underpass splits off, and after (issue 7)
from city import *
import sys,math,collections,pickle;
MAJ={'motorway','trunk','primary','secondary','tertiary'}
for city in CITIES:
    S,J=load(city);C={k:even(curve(s)) for k,s in S.items()};arms=collections.defaultdict(list)
    for k,s in S.items(): arms[s['a']].append((k,0));arms[s['b']].append((k,1))
    K=[];X=[];T=[]
    for k,s in S.items():
        c=s['cls'].replace('_link','')
        if c not in MAJ|{'service','residential','unclassified'} or len(C[k])<2: continue
        t=np.gradient(C[k],axis=0);t/=np.hypot(*t.T)[:,None]+1e-9;X.append(C[k]);T.append(t);K+=[k]*len(t)
    X=np.vstack(X);T=np.vstack(T);tree=cKDTree(X)
    def lanes(s): 
        L=[p['dir'] for p in s['parts'] if p['kind'] in('lane','bus')];return L.count(1),L.count(-1)
    hw={k:sum(p['width'] for p in s['parts'])/2 for k,s in S.items()}
    air=lambda s:bool(s.get('elevated') or s.get('tunnel'))
    def cut(p,h,must):
        """all roads crossing a line at p square to h, grouped side by side with `must`: lanes along h, against h"""
        n=np.array([-h[1],h[0]]);B={}
        for j in tree.query_ball_point(p,45):
            if abs(T[j]@h)<.9: continue
            d=X[j]-p;a=abs(d@h)
            if a>3.5: continue
            if K[j] not in B or a<B[K[j]][1]: B[K[j]]=(float(d@n),a,T[j]@h>0)
        if must not in B: return None
        G={must};nm=S[must].get('name');ch=True
        while ch:
            ch=False
            for k in B:
                if k in G: continue
                c=S[k]['cls'].replace('_link','')
                if c in('residential','unclassified') and S[k].get('name')!=nm: continue
                if any(abs(B[k][0]-B[g][0])-hw[k]-hw[g]<10 for g in G): G.add(k);ch=True
        f=b=0;par=[]
        for k in G:
            u,v=lanes(S[k]);u,v=(u,v) if B[k][2] else (v,u);f+=u;b+=v;par.append((k,'air' if air(S[k]) else 'ground',u,v))
        return f,b,par
    out=[];n0=0
    for j,A in arms.items():
        if abs(J[j]['lift'])>.6: continue
        up=[(k,e) for k,e in A if air(S[k]) and S[k]['cls'].replace('_link','') in MAJ];gr=[(k,e) for k,e in A if not air(S[k])]
        if len(up)!=1 or not gr: continue
        k,e=up[0];c=C[k] if e==0 else C[k][::-1]
        if len(c)<8: continue
        n0+=1;h=c[3]-c[0];h/=np.hypot(*h)
        best=None
        for g,ge in gr:
            q=C[g] if ge==0 else C[g][::-1]
            if len(q)<3: continue
            v=q[min(3,len(q)-1)]-q[0];v/=np.hypot(*v)
            if v@h<-.8 and (best is None or v@h<best[0]): best=(v@h,g,q)
        if not best: continue
        g,q=best[1],best[2];i=min(10,len(q)-2);tb=q[max(i-1,0)]-q[i+1];tb/=np.hypot(*tb)
        i2=min(18,len(c)-2);ta=c[i2+1]-c[i2-1];ta/=np.hypot(*ta)
        b=cut(q[i],tb,g);a=cut(c[i2],ta,k)
        if not a or not b: continue
        fl=sum(u+v for _,w,u,v in a[2] if w=='air');gd=sum(u+v for _,w,u,v in a[2] if w=='ground')
        out.append(dict(j=j,x=J[j]['x'],z=J[j]['z'],name=S[g].get('name') or S[k].get('name') or S[k]['cls'],fly=k,road=g,df=a[0]-b[0],db=a[1]-b[1],b=b[:2],a=a[:2],fl=fl,gd=gd,kind='under' if S[k].get('tunnel') else 'over',parts=a[2],pb=b[2]))
    use=[o for o in out if sum(o['b'])>=2]
    tot=[(sum(o['a'])-sum(o['b'])) for o in use]
    print(f"{city}: {n0} ends of flyovers / underpasses, {len(use)} on a road that carries on into them")
    print('  total lanes after minus before:',dict(sorted(collections.Counter(max(-6,min(6,t)) for t in tot).items())))
    one=[d for o in use for d,x in((o['df'],o['b'][0]),(o['db'],o['b'][1])) if x]
    print('  per direction: match %d, lanes missing after %d, extra after %d'%(sum(d==0 for d in one),sum(d<0 for d in one),sum(d>0 for d in one)))
    print('  no ground road beside the flyover at all: %d; '%sum(o['gd']==0 for o in use))
    pat=collections.Counter((sum(o['b']),o['fl'],o['gd']) for o in use);print('  commonest (road before -> flyover + ground):',[f'{a}->{f}+{g} x{c}' for (a,f,g),c in pat.most_common(14)])
    for o in sorted(use,key=lambda o:-abs(sum(o['a'])-sum(o['b'])))[:14]: print('    %d lanes -> %d %s + %d ground  %s  (%d,%d)'%(sum(o['b']),o['fl'],o['kind'],o['gd'],o['name'],o['x'],o['z']))
    six=[o for o in use if sum(o['b'])==6 and o['fl']==4];print('  six into a 4 lane flyover: ground lanes beside it',dict(collections.Counter(o['gd'] for o in six)),[(o['name'],int(o['x']),int(o['z']),o['gd']) for o in six[:8]])
    pickle.dump(use,open(WORK+f'/bal-{city}.pkl','wb'))
    # with a ground road beside the flyover
    U=[o for o in use if o['gd']>0]
    for l,f in(('match',lambda d:d==0),('lose lanes',lambda d:d<0),('gain lanes',lambda d:d>0)): number(city,'7 splits: '+l,sum(f(sum(o['a'])-sum(o['b'])) for o in U))
    print('==',city,'real splits (flyover with ground road beside it):',len(U))
    D=[]
    for o in U:
        for x,y in((o['b'][0],o['a'][0]),(o['b'][1],o['a'][1])):
            if x: D.append(y-x)
    print('  whole road: match %d, fewer after %d, more after %d'%tuple(sum(f(sum(o['a'])-sum(o['b'])) for o in U) for f in(lambda t:t==0,lambda t:t<0,lambda t:t>0)))
    print('  per direction diff:',dict(sorted(collections.Counter(max(-5,min(5,t)) for t in D).items())))
    small=[o for o in U if abs(sum(o['a'])-sum(o['b']))<=4 and sum(o['b'])<=12 and o['fl']>=2 and o['name'] not in('Service Road',)]
    for t,l in((-1,'FEWER'),(1,'MORE'),(0,'SAME')):
        L=[o for o in small if (sum(o['a'])-sum(o['b'])>0)-(sum(o['a'])-sum(o['b'])<0)==t]
        print('  ',l,len(L));[print('      %d -> %d %s + %d ground  %s (%d,%d)'%(sum(o['b']),o['fl'],o['kind'],o['gd'],o['name'],o['x'],o['z'])) for o in L[:9]]
