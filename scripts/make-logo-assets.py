"""Render the Andlay logo (yellow rounded square, navy rider) to the PNG/WebP icons the apps need."""
from PIL import Image, ImageDraw
import os
Y=(255,194,14,255); N=(11,31,58,255)

def logo(size, rounded=True, round_icon=False):
    S=size*4; k=S/40
    im=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    if round_icon: d.ellipse([0,0,S-1,S-1],fill=Y)
    elif rounded: d.rounded_rectangle([0,0,S-1,S-1],radius=int(9*k),fill=Y)
    else: d.rectangle([0,0,S-1,S-1],fill=Y)
    def line(p,q): d.line([(p[0]*k,p[1]*k),(q[0]*k,q[1]*k)],fill=N,width=int(3*k))
    def cap(p): r=1.5*k; d.ellipse([p[0]*k-r,p[1]*k-r,p[0]*k+r,p[1]*k+r],fill=N)
    r=3.5*k; d.ellipse([20*k-r,9*k-r,20*k+r,9*k+r],fill=N)
    for a,b in [((20,14),(20,23)),((20,23),(15,32)),((20,23),(26,32)),((12,18),(28,18))]:
        line(a,b); cap(a); cap(b)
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
