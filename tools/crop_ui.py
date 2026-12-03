# Crops UI pieces from the user's reference art (no redrawing).
from PIL import Image, ImageDraw, ImageFilter
import shutil, sys
U='/mnt/user-data/uploads/'
TITLE,LOBBY,GAME,SELECT=U+'f69a459c-image.png',U+'430fd0c3-image.png',U+'814b36b5-image.png',U+'8bfccf9b-image.png'
O='public/art/'
for src,name in [(TITLE,'title'),(LOBBY,'lobby'),(SELECT,'select')]:
    Image.open(src).convert('RGB').save(O+'screens/'+name+'.webp',quality=92)
g=Image.open(GAME).convert('RGBA')
def circ(img,cx,cy,r,name,feather=2):
    box=(cx-r,cy-r,cx+r,cy+r); c=img.crop(box)
    m=Image.new('L',c.size,0); ImageDraw.Draw(m).ellipse((feather,feather,2*r-feather,2*r-feather),fill=255)
    m=m.filter(ImageFilter.GaussianBlur(feather)); c.putalpha(m); c.save(O+'ui/'+name+'.png')
def rect(img,box,name): img.crop(box).save(O+'ui/'+name+'.png')
circ(g,1500,806,106,'btn_shot',3)
circ(g,1340,850,50,'btn_view')
circ(g,1626,866,48,'btn_skip')
circ(g,84,503,56,'btn_skill',3)
circ(g,86,620,56,'btn_item',3)
circ(g,115,822,98,'club_badge')
circ(g,42,873,33,'arrow_l')
circ(g,186,873,33,'arrow_r')
for i,(x,n) in enumerate([(1407,'icon_camera'),(1486,'icon_chat'),(1560,'icon_emote'),(1633,'icon_settings')]):
    circ(g,x,45,33,n)
for i,(y,n) in enumerate([(140,'av_haneu'),(196,'av_seina'),(252,'av_kain'),(308,'av_leo')]):
    circ(g,64 if n=='av_haneu' else 80,y,38 if n=='av_haneu' else 31,n)
rect(g,(18,2,285,88),'logo_small')
rect(g,(1500,92,1662,492),'minimap_h1')
print('ok')
# club badge without the baked arrow buttons (arrows are separate HUD buttons)
cx,cy,r=115,822,98
c=g.crop((cx-r,cy-r,cx+r,cy+r)); m=Image.new('L',c.size,0); d=ImageDraw.Draw(m); d.ellipse((2,2,2*r-2,2*r-2),fill=255)
for ax,ay in [(42,873),(186,873)]: d.ellipse((ax-cx+r-38, ay-cy+r-38, ax-cx+r+38, ay-cy+r+38), fill=0)
c.putalpha(m.filter(ImageFilter.GaussianBlur(2)))
bg=Image.new('RGBA',c.size,(0,0,0,0)); ImageDraw.Draw(bg).ellipse((4,4,2*r-4,2*r-4),fill=(22,34,72,255)); bg.alpha_composite(c); bg.save(O+'ui/club_badge.png')
