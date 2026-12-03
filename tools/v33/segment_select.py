# 選角原圖：以 GrabCut 分離晴羽、球袋、可可，產生遮罩（供修補與抽出球袋）
import cv2, numpy as np
from PIL import Image
im=cv2.cvtColor(np.asarray(Image.open('assets/art_batch02/select_wide.png').convert('RGB')),cv2.COLOR_RGB2BGR)
H,W=im.shape[:2]
def gc(rect, fg_polys=(), bg_polys=(), it=6):
    m=np.zeros((H,W),np.uint8); m[:]=cv2.GC_BGD
    x,y,w,h=rect; m[y:y+h,x:x+w]=cv2.GC_PR_FGD
    for p in fg_polys: cv2.fillPoly(m,[np.array(p,np.int32)],cv2.GC_FGD)
    for p in bg_polys: cv2.fillPoly(m,[np.array(p,np.int32)],cv2.GC_BGD)
    bg=np.zeros((1,65),np.float64); fg=np.zeros((1,65),np.float64)
    cv2.grabCut(im,m,None,bg,fg,it,cv2.GC_INIT_WITH_MASK)
    return np.where((m==cv2.GC_FGD)|(m==cv2.GC_PR_FGD),255,0).astype(np.uint8)
# 晴羽（含球桿）：核心身體多邊形為確定前景
haneu=gc((690,15,560,700),
  fg_polys=[[(900,120),(960,110),(1040,180),(1050,250),(1020,330),(990,420),(1010,560),(1050,640),(1040,690),(960,690),(910,640),(890,560),(930,420),(900,330)],
            [(880,60),(940,40),(970,90),(940,150),(890,140)]],
  bg_polys=[[(690,700),(1260,700),(1260,720),(690,720)],
            # 球桿線（手 1030,170 → 桿頭 1235,545）右上方的天空、城堡
            [(990,15),(1260,15),(1260,500),(1225,500),(1060,180),(1040,120),(990,90)],
            # 球桿線左下、雙腳右側的海與欄杆
            [(1075,300),(1190,500),(1190,520),(1060,520),(1060,330)],
            [(690,15),(840,15),(820,60),(760,110),(690,140)],
            [(690,330),(745,330),(745,700),(690,700)]])
bag=gc((715,335,145,305), fg_polys=[[(760,450),(830,450),(835,600),(765,600)]])
cat=gc((1020,500,175,175), fg_polys=[[(1070,560),(1150,560),(1150,640),(1080,650)]])
for n,m in [('haneu',haneu),('bag',bag),('cat',cat)]:
    cv2.imwrite(f'/tmp/v33/mask_{n}.png',m)
vis=im.copy(); vis[haneu>0]=(vis[haneu>0]*0.3+np.array([0,0,255])*0.7).astype(np.uint8)
vis[bag>0]=(vis[bag>0]*0.3+np.array([0,255,0])*0.7).astype(np.uint8); vis[cat>0]=(vis[cat>0]*0.3+np.array([255,0,0])*0.7).astype(np.uint8)
cv2.imwrite('/tmp/v33/seg_vis.jpg',vis[0:760,640:1360])
