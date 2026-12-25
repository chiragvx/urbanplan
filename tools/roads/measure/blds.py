# the buildings of a baked city
from city import *
import shapely
from shapely.geometry import LineString,Polygon
from shapely.ops import polygonize,unary_union
SMALL={'service','residential','unclassified','living_street','track'}
def blds(city):
    out={}
    for f in glob.glob(f'{REGIONS}/{city}/p/*.json.gz'):
        d=json.load(gzip.open(f,'rt',encoding='utf8'));raw=gzip.open(f.replace('.json.gz','.bin.gz')).read();A={}
        T={'Float32Array':'<f4','Uint32Array':'<u4','Uint16Array':'<u2','Uint8Array':'u1'}
        for s in d['sections']:
            if s['name'].startswith('bld'): A[s['name']]=np.frombuffer(raw,T[s['type']],s['length'],s['offset'])
        if 'bldPoly' not in A: continue
        P=A['bldPts'].reshape(-1,2);po=A['bldPoly'].reshape(-1,2);rs=A['bldRingStart'];rc=A['bldRingCount']
        div=1 if rs.max(initial=0)+3<=len(P) else 2
        for i,(a,n) in enumerate(po): 
            r=P[rs[a]//div:rs[a]//div+rc[a]//(1 if div==1 else 1)]
            out[d['bldIds'][i],i if d['bldIds'][i]==0 else 0]=(r,float(A['bldHeight'][i]),d['bldNames'][i])
    return out
