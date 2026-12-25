# slip lanes that are roads of their own (issue 4)
from city import *
def lanes(s): return [p['dir'] for p in s['parts'] if p['kind']=='lane']
for city in CITIES:
    S,J=load(city);C={k:curve(s) for k,s in S.items()};adj=collections.defaultdict(list)
    for k,s in S.items():
        if s['a']!=s['b']: adj[s['a']].append((k,s['b']));adj[s['b']].append((k,s['a']))
    n=collections.Counter();ex=[];seen=set()
    L=lambda k:float(np.hypot(*np.diff(C[k],axis=0).T).sum())
    for k,s in S.items():
        d=lanes(s)
        if not d or len(set(d))>1 or len(d)>2 or s['a']==s['b']: continue
        ln=L(k)
        if ln>160: continue
        hit=None
        for ka,m in adj[s['a']]:
            if ka==k: continue
            for kb,m2 in adj[s['b']]:
                if m2!=m or kb in(k,ka): continue
                if m in(s['a'],s['b']): continue
                la,lb=L(ka),L(kb)
                if max(la,lb)>130 or la+lb<ln*.95: continue
                A,B,M=(np.array([J[q]['x'],J[q]['z']]) for q in (s['a'],s['b'],m))
                u=(M-A);v=(B-M);turn=math.degrees(math.atan2(u[0]*v[1]-u[1]*v[0],u@v))*(1 if d[0]>0 else -1)
                # x east, z south: clockwise positive = right turn
                if k in seen: continue
                seen.add(k);n['triangle']+=1
                if any(S[q].get('elevated') or S[q].get('tunnel') for q in(k,ka,kb)): n['off ground']+=1;continue
                if abs(turn)<30: n['not a turn']+=1;continue
                if turn>0: n['right turn']+=1;continue
                n['free left']+=1
                da,db=len(adj[s['a']]),len(adj[s['b']])
                if da==3 and db==3: n['  clean: both ends only serve the slip']+=1
                else: n['  something else also joins at an end']+=1
                ex.append((s.get('name') or s['cls'],round(ln),tuple(M.round()),da,db))
    number(city,'4 free-left lanes',n['free left']);number(city,'4 of them, simple',n['  clean: both ends only serve the slip'])
    print(city,len(S),'sections',len(J),'junctions',dict(n));print('  ',ex[:6])
