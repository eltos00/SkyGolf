# 選角原圖局部修補：移除烤入的晴羽、球桿、球袋、可可（原圖保留不覆寫，輸出衍生背景）
import cv2, numpy as np
from PIL import Image
src=np.asarray(Image.open('assets/art_batch02/select_wide.png').convert('RGB'))
H,W=src.shape[:2]
mh=cv2.imread('/tmp/v33/mask_haneu.png',0); mb=cv2.imread('/tmp/v33/mask_bag.png',0); mc=cv2.imread('/tmp/v33/mask_cat.png',0)
club=np.zeros((H,W),np.uint8)
cv2.line(club,(1028,162),(1222,520),255,14); cv2.ellipse(club,(1228,530),(40,30),25,0,360,255,-1)
bagtop=np.zeros((H,W),np.uint8); cv2.fillPoly(bagtop,[np.array([(745,335),(850,335),(855,440),(740,440)],np.int32)],255)
m=cv2.bitwise_or(mh,cv2.bitwise_or(mb,cv2.bitwise_or(mc,cv2.bitwise_or(club,bagtop))))
extra=np.zeros((H,W),np.uint8)
cv2.fillPoly(extra,[np.array([(1020,290),(1100,300),(1100,400),(1030,410)],np.int32)],255)   # 裙擺右緣殘留
cv2.fillPoly(extra,[np.array([(1035,485),(1195,485),(1200,675),(1035,680)],np.int32)],255)  # 可可（含護目鏡、尾巴）
m=cv2.bitwise_or(m,extra)
m=cv2.dilate(m,np.ones((11,11),np.uint8))
# 禁止作為取樣來源的固定美術（城堡、燈塔、懸崖瀑布、左右箭頭）：修補時視為未知，但最後只貼回人物遮罩範圍
nosrc=np.zeros((H,W),np.uint8)
for r in [(1095,10,210,180),(1262,180,60,80),(1090,235,245,120),(688,312,64,90),(1248,312,64,90)]:
    x,y,w,h=r; nosrc[y:y+h,x:x+w]=255
cv2.imwrite('/tmp/v33/inpaint_mask.png',m)
# 依區域分段修補：只從中央場景取樣（避免取到左右 UI 面板），天空海面／欄杆／地面分帶處理
X0,X1=668,1332
bands=[(0,250),(240,450),(440,575),(565,760)]
res=src.copy()
for y0,y1 in bands:
    sub=cv2.cvtColor(np.ascontiguousarray(res[y0:y1,X0:X1]),cv2.COLOR_RGB2BGR)
    mm=np.ascontiguousarray(m[y0:y1,X0:X1])
    if mm.max()==0: continue
    unk=np.ascontiguousarray(np.maximum(mm,nosrc[y0:y1,X0:X1]))
    d=np.zeros_like(sub); cv2.xphoto.inpaint(sub,255-unk,d,cv2.xphoto.INPAINT_SHIFTMAP)
    d=cv2.cvtColor(d,cv2.COLOR_BGR2RGB)
    sel=mm>0; blk=res[y0:y1,X0:X1]; blk[sel]=d[sel]; res[y0:y1,X0:X1]=blk
Image.fromarray(res).save('/tmp/v33/select_clean_raw.png')
Image.fromarray(res[0:760,640:1360]).save('/tmp/v33/clean_center.jpg')

# ---- 補洞：Shift-map 無法填滿的像素改用 Telea ----
hole=((res.sum(-1)<30)&(m>0)).astype(np.uint8)*255
hole=cv2.dilate(hole,np.ones((5,5),np.uint8))
bgr=cv2.cvtColor(res,cv2.COLOR_RGB2BGR); bgr=cv2.inpaint(bgr,hole,6,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)

# ---- 右側資料面板：移除會隨人物變動的文字與數值（面板外框、能力圖示與英文標籤保留） ----
txt=np.zeros((H,W),np.uint8)
for x,y,w,h in [(1362,52,165,62),(1372,118,335,100),(1512,228,196,136),(1464,408,248,88)]:
    sub=res[y:y+h,x:x+w].astype(int)
    lum=sub.mean(-1); bright=(lum>165)|(sub[...,0]-sub[...,2]>40)|(sub[...,1]-sub[...,2]>25)  # 白字、彩色能力條
    mk=np.zeros((h,w),np.uint8); mk[bright]=255
    txt[y:y+h,x:x+w]=cv2.dilate(mk,np.ones((5,5),np.uint8))
bgr=cv2.cvtColor(res,cv2.COLOR_RGB2BGR); bgr=cv2.inpaint(bgr,txt,5,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)

# ---- 左側頭像：晴羽卡片的金色選中框改為一般藍框（取用星奈卡片外框），選中框改由程式繪製 ----
c0=(148,200,118,155); c1=(275,200,117,155)
ring=np.zeros((155,117),bool); ring[:9,:]=True; ring[-9:,:]=True; ring[:,:9]=True; ring[:,-9:]=True
a=res[200:355,148:265].copy(); b=src[200:355,275:392]
a[ring]=b[ring]; res[200:355,148:265]=a
# 名牌：以星奈名牌底色覆蓋後清除文字，名稱改由程式顯示
plate=src[318:352,275:392].copy(); res[318:352,148:265]=plate
pm=np.zeros((H,W),np.uint8); sub=res[320:350,160:255].astype(int); pm[320:350,160:255]=np.where(sub.mean(-1)>150,255,0).astype(np.uint8)
pm=cv2.dilate(pm,np.ones((5,5),np.uint8))
bgr=cv2.cvtColor(res,cv2.COLOR_RGB2BGR); bgr=cv2.inpaint(bgr,pm,4,cv2.INPAINT_TELEA); res=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
Image.fromarray(res).save('/tmp/v33/select_clean.png')
Image.fromarray(res[0:760,640:1360]).save('/tmp/v33/clean_center.jpg')
Image.fromarray(res[30:700,1340:1730]).save('/tmp/v33/clean_panel.jpg')
Image.fromarray(res[180:380,130:420]).save('/tmp/v33/clean_card.jpg')

# 卡片外圍金色光暈：金黃色像素改為星奈卡同位置（左側用右側鏡像）的藍色外框
x0,y0,w,h=148,200,118,155; E=10
for yy in range(y0-E,y0+h+E):
    for xx in range(x0-E,x0+w+E):
        inside=(x0+9<=xx<x0+w-9) and (y0+9<=yy<y0+h-9)
        if inside: continue
        r,g,b=[int(v) for v in res[yy,xx]]
        if r>b+40 and g>b+10:
            sx=xx+127 if xx>=x0+w//2 else (x0+w-1-(xx-x0))+127
            sx=min(max(sx,0),W-1); res[yy,xx]=src[yy,sx] if not (r>b+40 and int(src[yy,sx][0])>int(src[yy,sx][2])+40) else (90,140,220)
Image.fromarray(res).save('/tmp/v33/select_clean.png')
Image.fromarray(res[180:380,130:420]).save('/tmp/v33/clean_card.jpg')
Image.fromarray(res).save('public/art/screens/select_bg.webp',quality=92)
