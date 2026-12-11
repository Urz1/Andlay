"""Render the Andlay logo (yellow rounded square, navy front-view bus) to the PNG/WebP icons the apps need."""
from PIL import Image, ImageDraw
import os
Y=(255,194,14,255); N=(11,31,58,255)

def logo(size, rounded=True, round_icon=False):
    S=size*4; k=S/40
    im=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    if round_icon: d.ellipse([0,0,S-1,S-1],fill=Y)
    elif rounded: d.rounded_rectangle([0,0,S-1,S-1],radius=int(9*k),fill=Y)
    else: d.rectangle([0,0,S-1,S-1],fill=Y)
    def rr(x,y,w,h,r,c): d.rounded_rectangle([x*k,y*k,(x+w)*k,(y+h)*k],radius=r*k,fill=c)
    def dot(cx,cy,r,c): d.ellipse([(cx-r)*k,(cy-r)*k,(cx+r)*k,(cy+r)*k],fill=c)
    rr(7,8,26,22,5,N); rr(10.5,11.5,19,9,2.5,Y)
    dot(13.5,25,2.2,Y); dot(26.5,25,2.2,Y)
    rr(10,29,5,5,1.5,N); rr(25,29,5,5,1.5,N)
    return im.resize((size,size),Image.LANCZOS)

m='apps/mobile'
logo(512,rounded=False).save(f'{m}/assets/icon.png')
logo(64).save(f'{m}/assets/favicon.png')
res=f'{m}/android/app/src/main/res'
if os.path.isdir(res):
    for dpi,px in {'mdpi':48,'hdpi':72,'xhdpi':96,'xxhdpi':144,'xxxhdpi':192}.items():
        for name,kw in [('ic_launcher',{}),('ic_launcher_round',{'round_icon':True})]:
            logo(px,**kw).save(f'{res}/mipmap-{dpi}/{name}.webp',quality=95)
        # adaptive foreground: logo glyph on yellow, kept inside the safe zone
        fg=Image.new('RGBA',(px*2,px*2),Y); g=logo(int(px*1.2),rounded=False); fg.paste(g,(int(px*0.4),int(px*0.4)))
        fg.save(f'{res}/mipmap-{dpi}/ic_launcher_foreground.webp',quality=95)

# launch splash: same yellow as the in-app intro, bus mark in the middle
logo(512,rounded=False).save(f'{m}/assets/splash-icon.png')
if os.path.isdir(res):
    for dpi,px in {'mdpi':96,'hdpi':144,'xhdpi':192,'xxhdpi':288,'xxxhdpi':384}.items():
        logo(px,rounded=False).save(f'{res}/drawable-{dpi}/splashscreen_logo.png')
