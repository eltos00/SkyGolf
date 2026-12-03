# 從原始選角圖抽出球袋（含袋口球桿），作為可依人數移動的獨立圖層
import cv2, numpy as np
from PIL import Image
src=np.asarray(Image.open('assets/art_batch02/select_wide.png').convert('RGB'))
im=cv2.cvtColor(src,cv2.COLOR_RGB2BGR); H,W=im.shape[:2]
m=np.full((H,W),cv2.GC_BGD,np.uint8); m[330:645,712:862]=cv2.GC_PR_FGD
cv2.fillPoly(m,[np.array([(760,450),(830,450),(835,600),(765,600)],np.int32)],cv2.GC_FGD)
for (x,y) in [(752,370),(768,352),(790,346),(815,352),(838,365),(785,395),(812,392)]: cv2.circle(m,(x,y),4,cv2.GC_FGD,-1)
bg=np.zeros((1,65)); fg=np.zeros((1,65)); cv2.grabCut(im,m,None,bg,fg,8,cv2.GC_INIT_WITH_MASK)
a=np.where((m==1)|(m==3),255,0).astype(np.uint8)
a=cv2.morphologyEx(a,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); a=cv2.GaussianBlur(a,(3,3),0)
rgba=np.dstack([src,a])[330:645,705:870]
Image.fromarray(rgba).save('public/art/screens/select_bag.png')
bgv=Image.new('RGBA',(165,315),(40,40,40,255)); bgv.alpha_composite(Image.fromarray(rgba)); bgv.convert('RGB').resize((330,630)).save('/tmp/v33/bag.jpg')
# 袋口上方：去除被一併選入的天空/海面（藍色系），只留球桿
r=rgba.copy().astype(int); top=r[:105]
blue=(top[...,2]>top[...,0]+35)&(top[...,2]>140)
top[...,3]=np.where(blue,0,top[...,3]); r[:105]=top
al=r[...,3].astype(np.uint8); al[:105]=cv2.morphologyEx(al[:105],cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); r[...,3]=al
out=Image.fromarray(r.astype(np.uint8)); out.save('public/art/screens/select_bag.png')
bgv=Image.new('RGBA',out.size,(40,40,40,255)); bgv.alpha_composite(out); bgv.convert('RGB').resize((330,630)).save('/tmp/v33/bag.jpg')
