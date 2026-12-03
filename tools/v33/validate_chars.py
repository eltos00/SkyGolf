# 十二名人物自動驗收：資源路徑、圖集尺寸與格數、透明通道、動畫事件、能力資料
import json, re, os
import numpy as np
from PIL import Image
src=open('src/data/gameData.ts',encoding='utf-8').read()
rows=re.findall(r"C\('(\w+)', '([^']+)', '([FM])', '([^']+)', '(#[0-9a-f]+)'.*?\[(\d+), (\d+), (\d+), (\d+), (\d+)\], '(\w+)'",src,re.S)
ok=True; out=[]
for cid,name,g,typ,col,*st in rows:
    stats=list(map(int,st[:5])); skill=st[5]; errs=[]
    d=json.load(open(f'public/data/characters/{cid}.json'))
    at=Image.open('public/'+d['atlas']); 
    if d.get('rows',1)==1 and at.size!=(3680,444): errs.append(f'atlas size {at.size}')
    a=np.asarray(at.convert('RGBA'))[:444]
    for f in range(8):
        cell=a[:,f*460:(f+1)*460,3]
        if (cell>40).sum()<5000: errs.append(f'frame{f} empty')
        if (cell<10).mean()<0.3: errs.append(f'frame{f} no alpha')
    sw=d['anims'].get('swing',{})
    if len(sw.get('frames',[]))!=8: errs.append('swing frames != 8')
    if sw.get('loop'): errs.append('swing loops')
    if sw.get('events',{}).get('5')!='contact': errs.append('contact event not on frame 5')
    for k in ['address','putt','puttAddress','cheer','sad']:
        if k not in d['anims']: errs.append(f'missing anim {k}')
    for p in [f'public/art/char/{cid}/portrait.webp',f'public/art/char/{cid}/avatar.webp']:
        if not os.path.exists(p): errs.append('missing '+p)
    if sum(stats)!=35: errs.append(f'stat total {sum(stats)}')
    if max(stats)>9: errs.append('stat > 9')
    out.append((cid,name,g,typ,stats,skill,d['foot'],d['contact'],round(sum(sw['durations'])),errs)); ok&=not errs
for r in out: print(*r[:9], 'OK' if not r[9] else r[9])
print('ALL PASS' if ok and len(out)==12 else f'FAIL ({len(out)} chars)')
