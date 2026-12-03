# 第02批：晴羽推桿/反應圖集、可可動作圖集 → 與揮桿圖集同規格(460x444、腳底 176,434)合併
import numpy as np, json
from PIL import Image
from scipy import ndimage
SRC='assets/art_batch02/'
def frames(path, n, scale, mode):
    im=Image.open(path).convert('RGBA'); a=np.asarray(im); al=a[...,3]>24
    lab,k=ndimage.label(al); cw=im.width/n
    objs=ndimage.find_objects(lab); cells=[[] for _ in range(n)]
    for i,sl in enumerate(objs):
        m=(lab[sl]==i+1); ys,xs=np.nonzero(m); 
        if len(xs)<30: continue
        cx=xs.mean()+sl[1].start; cells[min(n-1,int(cx//cw))].append(i+1)
    ground=max(np.nonzero(al.any(1))[0])
    out=[]
    for c in range(n):
        mask=np.isin(lab,cells[c]); ys,xs=np.nonzero(mask)
        x0,x1,y0,y1=xs.min(),xs.max()+1,ys.min(),ys.max()+1
        crop=a[y0:y1,x0:x1].copy(); crop[...,3]=np.where(mask[y0:y1,x0:x1],crop[...,3],0)
        bot=ys.max(); feet=xs[ys>=bot-int(10)] if mode=='feet' else xs
        out.append(dict(img=Image.fromarray(crop),x0=x0,y0=y0,bot=bot,footx=feet.mean(),cx=xs.mean()))
    return out,ground
def place(fr,ground,scale,foot=(176,434),W=460,H=444,anchor='feet',ref=None):
    cells=[]
    for i,f in enumerate(fr):
        im=f['img']; im=im.resize((max(1,round(im.width*scale)),max(1,round(im.height*scale))),Image.LANCZOS)
        if anchor=='feet': ax=f['footx']
        else: ax=f['cx']+(ref['footx']-ref['cx'])
        px=foot[0]-(ax-f['x0'])*scale; py=foot[1]-(ground-f['y0'])*scale
        cell=Image.new('RGBA',(W,H)); cell.alpha_composite(im,(int(round(px)),int(round(py)))) if px>=0 and py>=0 else cell.paste(im,(int(round(px)),int(round(py))),im)
        cells.append(cell)
    return cells
sw=Image.open('public/art/char/haneu/swing.png').convert('RGBA')
putt,pg=frames(SRC+'haneu_putt.png',8,0,'feet')
react,rg=frames(SRC+'haneu_react.png',8,0,'center')
SP,SR=0.66,0.629
pc=place(putt,pg,SP); rc=place(react,rg,SR,anchor='center',ref=react[0])
atlas=Image.new('RGBA',(3680,444*3)); atlas.paste(sw,(0,0))
for i,c in enumerate(pc): atlas.alpha_composite(c,(i*460,444))
for i,c in enumerate(rc): atlas.alpha_composite(c,(i*460,888))
atlas.save('public/art/char/haneu/haneu.png',optimize=True)
# 推桿桿頭位置（接觸格 4：雙腳右側、地面附近的金屬）
c4=np.asarray(pc[4])[...,3]>60; ys,xs=np.nonzero(c4[380:440,200:]); 
print('putt head', xs.mean()+200 if len(xs) else None, ys.mean()+380 if len(ys) else None)
c0=np.asarray(pc[0])[...,3]>60; ys,xs=np.nonzero(c0[380:440,200:]); print('putt address head', xs.mean()+200 if len(xs) else None, ys.mean()+380 if len(ys) else None)
# 可可 4 格 320x400，腳底 (160,392)
coco,cg=frames(SRC+'caddie_coco.png',4,0,'center')
hs=[ (f['bot']-f['y0']) for f in coco]; sc=380/max(hs)
cc=place(coco,cg,sc,foot=(160,392),W=320,H=400,anchor='center',ref=coco[0])
ca=Image.new('RGBA',(1280,400))
for i,c in enumerate(cc): ca.alpha_composite(c,(i*320,0))
ca.save('public/art/caddie/coco.png',optimize=True)
sheet=Image.new('RGBA',(3680,1332),(90,120,160,255)); sheet.alpha_composite(atlas); sheet.convert('RGB').resize((1840,666)).save('/tmp/haneu_atlas.jpg')
s2=Image.new('RGBA',(1280,400),(90,120,160,255)); s2.alpha_composite(ca); s2.convert('RGB').save('/tmp/coco_atlas.jpg')
