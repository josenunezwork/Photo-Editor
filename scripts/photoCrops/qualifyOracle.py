"""Local QA oracle: independent PNG decode, exhaustive legal origins, full linear tent pixels."""
import os
os.environ['OPENBLAS_NUM_THREADS'] = '1'
import sys
import json
import math
import hashlib
import time
from pathlib import Path
import numpy as np
from PIL import Image

render = Path(sys.argv[1]); destination = Path(sys.argv[2]); started = time.perf_counter()
plan = json.loads((render / 'plan.json').read_text())
job = json.loads((Path(plan['jobPath']) / 'plan.json').read_text())
photos = {p['id']: p for p in job['photos']}
frames = {p['id']: p for p in plan['framing']['photos']}
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def scalar_geometry(p, t, f):
    # Enumerate largest integer aspect size, then legal origins; no feasible-interval formula.
    sizes = [(w, w*t['height']//t['width']) for w in range(t['width'], p['width']+1)
             if w*t['height'] % t['width'] == 0 and w*t['height']//t['width'] <= p['height']]
    if not sizes: return None
    w,h = sizes[-1]; m=f['margin']; boxes=f['regions']; focus=f['focus']
    cx=focus['x'] if focus else (min(r['left'] for r in boxes)+max(r['right'] for r in boxes))/2
    cy=focus['y'] if focus else (min(r['top'] for r in boxes)+max(r['bottom'] for r in boxes))/2
    winner=None; score=None
    for y in range(p['height']-h+1):
        for x in range(p['width']-w+1):
            if any(x>r['left']-m or y>r['top']-m or x+w<r['right']+m or y+h<r['bottom']+m for r in boxes): continue
            if focus and not (x<=focus['x']<x+w and y<=focus['y']<y+h): continue
            cost=((x+w/2-cx)**2+(y+h/2-cy)**2,y,x)
            if score is None or cost<score: score=cost; winner={'left':x,'top':y,'right':x+w,'bottom':y+h}
    return winner

def axis(source, target):
    scale=target/source; radius=max(1,1/scale); result=[]
    for d in range(target):
        centre=(d+.5)/scale-.5
        indices=np.arange(max(0,math.ceil(centre-radius)),min(source-1,math.floor(centre+radius))+1)
        weights=np.maximum(0,1-np.abs(indices-centre)/radius); weights/=weights.sum()
        result.append((indices,weights))
    return result

def expected(source, w,h):
    s=source.astype(np.float64)/255
    linear=np.where(s<=.04045,s/12.92,((s+.055)/1.055)**2.4)
    sw=source.shape[1]; sh=source.shape[0]; xweights=axis(sw,w); yweights=axis(sh,h)
    intermediate=np.empty((h,sw,3),dtype=np.float64)
    for y,(idx,weights) in enumerate(yweights): intermediate[y]=np.sum(linear[idx]*weights[:,None,None],axis=0)
    result=np.empty((h,w,3),dtype=np.float64)
    for x,(idx,weights) in enumerate(xweights): result[:,x]=np.sum(intermediate[:,idx]*weights[None,:,None],axis=1)
    encoded=np.where(result<=.0031308,12.92*result,1.055*result**(1/2.4)-.055)
    return np.floor(np.clip(encoded,0,1)*255+.5).astype(np.uint8)

checks=[]; total=0; current=None; original=None
for row in plan['rows']:
    p=photos[row['photo']]; f=frames[row['photo']]; t=row['target']
    if p['status']!='admitted' or not f['grant']:
        assert row['status']=='held'; continue
    g=scalar_geometry(p,t,f)
    assert g==row['crop'], (row['id'],g,row['crop'])
    if g is None: assert row['status']=='held'; continue
    if current!=p['id']:
        src=Path(job['input'])/p['name']; assert sha(src)==p['sha256']
        with Image.open(src) as im:
            assert im.size==(p['width'],p['height']); original=np.array(im.convert('RGBA'))
        assert np.all(original[:,:,3]==255); current=p['id']
    cropped=original[g['top']:g['bottom'],g['left']:g['right'],:3]
    oracle=expected(cropped,t['width'],t['height'])
    file=render/row['file']; assert sha(file)==row['sha256']
    with Image.open(file) as im:
        assert im.format=='PNG' and im.mode=='RGBA' and im.size==(t['width'],t['height'])
        actual=np.array(im)
    assert np.all(actual[:,:,3]==255)
    difference=np.abs(actual[:,:,:3].astype(np.int16)-oracle.astype(np.int16)); maximum=int(difference.max()); assert maximum<=1
    total+=t['width']*t['height']
    checks.append({'id':row['id'],'crop':g,'dimensions':[t['width'],t['height']],'format':'PNG/RGBA','opaque':True,'pixels':t['width']*t['height'],
                   'maxChannelError':maximum,'nonzeroChannelDifferences':int(np.count_nonzero(difference)),
                   'nativeCornerSamples':[actual[y,x].tolist() for x,y in [(0,0),(t['width']-1,0),(0,t['height']-1),(t['width']-1,t['height']-1),(t['width']//2,t['height']//2)]]})
receipt={'kind':'separate-scalar-and-numpy-pillow-oracle','authorship':'implementation author; external independent evaluation remains separate',
         'renderPlanSha256':sha(render/'plan.json'),'oracleSha256':sha(Path(__file__)),'checkedPixels':total,'outputs':checks,'seconds':time.perf_counter()-started}
with destination.open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print(json.dumps({'outputs':len(checks),'pixels':total,'maxError':max((r['maxChannelError'] for r in checks),default=0),'seconds':receipt['seconds']}))
