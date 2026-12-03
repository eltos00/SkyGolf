# 大廳 lobby_clean：移除烤入的晴羽與球桿（保留球袋、可可），輸出 lobby_bg.webp，人物改為動態立繪
import cv2, numpy as np
from PIL import Image
src=np.asarray(Image.open('assets/art_batch02/lobby_clean.png').convert('RGB')); H,W=src.shape[:2]
im=cv2.cvtColor(src,cv2.COLOR_RGB2BGR)
m=np.full((H,W),cv2.GC_BGD,np.uint8); m[8:805,330:800]=cv2.GC_PR_FGD
fg=[[(590,180),(660,170),(700,260),(690,330),(640,420),(660,520),(700,700),(760,760),(700,790),(640,700),(600,560),(560,420),(560,330)],
    [(520,60),(620,50),(660,120),(620,170),(560,150)]]
for p in fg: cv2.fillPoly(m,[np.array(p,np.int32)],cv2.GC_FGD)
bgp=[[(350,360),(515,360),(515,720),(350,720)],[(700,515),(905,515),(905,750),(700,750)],[(800,8),(1100,8),(1100,200),(800,200)]]
for p in bgp: cv2.fillPoly(m,[np.array(p,np.int32)],cv2.GC_BGD)
bg=np.zeros((1,65)); fgm=np.zeros((1,65)); cv2.grabCut(im,m,None,bg,fgm,6,cv2.GC_INIT_WITH_MASK)
mh=np.where((m==1)|(m==3),255,0).astype(np.uint8)
club=np.zeros((H,W),np.uint8); cv2.line(club,(700,185),(960,600),255,14); cv2.ellipse(club,(945,610),(45,35),30,0,360,255,-1)
mask=cv2.dilate(cv2.bitwise_or(mh,club),np.ones((11,11),np.uint8))
# 保護球袋與可可（不修補）
keep=np.zeros((H,W),np.uint8)
for p in bgp[:2]: cv2.fillPoly(keep,[np.array(p,np.int32)],255)
mask[keep>0]=0
nosrc=np.zeros((H,W),np.uint8); nosrc[360:720,350:515]=255; nosrc[515:750,700:905]=255
res=src.copy(); X0,X1=200,1150
for y0,y1 in [(0,330),(320,560),(550,841)]:
    sub=cv2.cvtColor(np.ascontiguousarray(res[y0:y1,X0:X1]),cv2.COLOR_RGB2BGR); mm=np.ascontiguousarray(mask[y0:y1,X0:X1])
    if mm.max()==0: continue
    unk=np.ascontiguousarray(np.maximum(mm,nosrc[y0:y1,X0:X1]))
    d=np.zeros_like(sub); cv2.xphoto.inpaint(sub,255-unk,d,cv2.xphoto.INPAINT_SHIFTMAP); d=cv2.cvtColor(d,cv2.COLOR_BGR2RGB)
    sel=mm>0; blk=res[y0:y1,X0:X1]; blk[sel]=d[sel]; res[y0:y1,X0:X1]=blk
hole=((res.sum(-1)<30)&(mask>0)).astype(np.uint8)*255
bgr=cv2.inpaint(cv2.cvtColor(res,cv2.COLOR_RGB2BGR),cv2.dilate(hole,np.ones((5,5),np.uint8)),6,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
Image.fromarray(res).save('public/art/screens/lobby_bg.webp',quality=90)
Image.fromarray(res[0:841,250:1100]).save('/tmp/v33/lobby_clean_center.jpg')
# 殘留細部（球桿末段、髮梢、鞋尖）以小範圍 Telea 修補
fix=np.zeros((H,W),np.uint8)
cv2.line(fix,(868,478),(918,570),255,12)
for (x,y,w,h) in [(500,4,70,40),(712,172,52,52),(690,708,48,56),(860,470,70,30)]: fix[y:y+h,x:x+w]=np.where(mask[y:y+h,x:x+w]>0,255,fix[y:y+h,x:x+w])
fix[478:575,860:925]=np.maximum(fix[478:575,860:925],((np.abs(src[478:575,860:925].astype(int)-res[478:575,860:925].astype(int)).sum(-1)>9999)*255).astype(np.uint8))
bgr=cv2.inpaint(cv2.cvtColor(res,cv2.COLOR_RGB2BGR),fix,5,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
Image.fromarray(res).save('public/art/screens/lobby_bg.webp',quality=90)
Image.fromarray(res[0:841,250:1100]).save('/tmp/v33/lobby_clean_center.jpg')
fix2=np.zeros((H,W),np.uint8)
for (x,y,w,h) in [(505,2,70,30),(712,176,46,46),(690,708,44,50)]: fix2[y:y+h,x:x+w]=255
bgr=cv2.inpaint(cv2.cvtColor(res,cv2.COLOR_RGB2BGR),fix2,7,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
Image.fromarray(res).save('public/art/screens/lobby_bg.webp',quality=90)
Image.fromarray(res[0:841,250:1100]).save('/tmp/v33/lobby_clean_center.jpg')
