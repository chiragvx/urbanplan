# the fixed places (places.json) from above: before on the left, now on the right
#   python tools/roads/measure/draw.py [pune] [mumbai]      -> data/raw/roads/measure/places-<city>.png
# before = WAS (the backup made before step 1), now = REGIONS (public/regions, or a trial bake)
from blds import *
from PIL import Image,ImageDraw,ImageFont
WAS=os.environ.get('WAS','data/raw/backup/2026-12-25-before-road-plan/regions')
COL={'motorway':(60,60,64),'trunk':(60,60,64),'primary':(80,80,86),'secondary':(100,100,108),'tertiary':(120,120,128),'service':(178,196,214)}
font=ImageFont.truetype('arial.ttf',18);W,H=800,460
places=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'places.json'),encoding='utf8'))

def side(P,l,r):
    """the line P moved to the right of travel by l and by r, as one band"""
    t=np.gradient(P,axis=0);t/=np.hypot(*t.T)[:,None]+1e-9;n=np.c_[-t[:,1],t[:,0]];return np.vstack([P+n*l,(P+n*r)[::-1]])
def read(root,city):
    import city as K,blds as B
    K.REGIONS=B.REGIONS=root;return (*K.load(city),B.blds(city))
def draw(D,x,z,R):
    S,_,B=D;im=Image.new('RGB',(W,H),(246,246,244));d=ImageDraw.Draw(im);s=W/2/R;rz=R*H/W;T=lambda P:[(W/2+(a-x)*s,H/2+(b-z)*s) for a,b in P]
    for r,_,nm in B.values():
        c=r.mean(0)
        if len(r)>2 and abs(c[0]-x)<R+60 and abs(c[1]-z)<rz+60: d.polygon(T(r),fill=(226,222,214),outline=(150,146,140))
    L=[]
    for q in S.values():
        P=curve(q)
        if P[:,0].max()<x-R-30 or P[:,0].min()>x+R+30 or P[:,1].max()<z-rz-30 or P[:,1].min()>z+rz+30: continue
        L.append((1 if q.get('elevated') else -1 if q.get('tunnel') else 0,q['cls']!='service',q,P))
    for lev,_,q,P in sorted(L,key=lambda t:t[:2]):
        w=sum(p['width'] for p in q['parts']);d.polygon(T(side(P,-w/2,w/2)),fill=(200,140,70) if lev>0 else (150,110,170) if lev<0 else COL.get(q['cls'].replace('_link',''),(150,152,160)))
        o=-w/2;last=None
        for p in q['parts']:
            if p['kind']=='median': d.polygon(T(side(P,o,o+max(p['width'],.6))),fill=(120,170,110))
            elif p['kind']=='lane' and last=='lane': d.line(T(side(P,o,o)[:len(P)]),fill=(235,235,235),width=1)
            o+=p['width'];last=p['kind']
    return im
if __name__=='__main__':
    for city in CITIES:
        now=REGIONS;A,B=read(WAS,city),read(now,city);L=places[city];im=Image.new('RGB',(W*2+30,(H+40)*len(L)),'white');d=ImageDraw.Draw(im)
        for i,p in enumerate(L):
            y=i*(H+40);d.text((10,y+10),f"{i+1}. {p['name']} ({p['x']}, {p['z']}): {p['why']}",fill='black',font=font)
            for k,D in enumerate((A,B)): im.paste(draw(D,p['x'],p['z'],p.get('r',130)),(10+k*(W+10),y+36))
        im.save(f'{WORK}/places-{city}.png');print(f'{WORK}/places-{city}.png',len(L),'places')
