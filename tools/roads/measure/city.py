# what the measuring scripts share: reading a baked city, the line of a road, and where numbers go
#   python tools/roads/measure/<script>.py [pune] [mumbai]        (all of them: npm run roads:measure)
# REGIONS=<folder> measures a trial bake instead of public/regions.
import atexit
import os
import sys,glob,gzip,json,math,collections
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import uniform_filter1d
STEP=4
REGIONS=os.environ.get('REGIONS','public/regions')
WORK='data/raw/roads/measure';os.makedirs(WORK,exist_ok=True)
CITIES=[a for a in sys.argv[1:] if not a.startswith('-')] or ['pune','mumbai']
NUM={}
def number(city,key,v): NUM.setdefault(city,{})[key]=round(float(v),1)
# (for run.py)
atexit.register(lambda:os.environ.get('NUMBERS') and json.dump(NUM,open(os.environ['NUMBERS'],'w')))
def load(city):
    S={};J={}
    for f in glob.glob(f'{REGIONS}/{city}/p/*.json.gz'):
        for o in json.load(gzip.open(f,'rt',encoding='utf8'))['objs']:
            if o['kind']=='section': S[o['id']]=o
            elif o['kind']=='junction': J[o['id']]=o
    return S,J
def curve(s):
    P=s['path'];out=[]
    for a,b in zip(P,P[1:]):
        p0=np.array([a['x'],a['z']]);p3=np.array([b['x'],b['z']]);p1=p0+[a.get('ox',0),a.get('oz',0)];p2=p3+[b.get('ix',0),b.get('iz',0)]
        t=np.linspace(0,1,max(2,int(np.hypot(*(p3-p0))/1.5)+2))[:-1,None]
        out.append((1-t)**3*p0+3*(1-t)**2*t*p1+3*(1-t)*t*t*p2+t**3*p3)
    out.append(np.array([[P[-1]['x'],P[-1]['z']]]));return np.vstack(out)
def even(P,step=STEP):
    d=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))];n=max(2,int(d[-1]/step)+1);q=np.linspace(0,d[-1],n)
    return np.c_[np.interp(q,d,P[:,0]),np.interp(q,d,P[:,1])]
