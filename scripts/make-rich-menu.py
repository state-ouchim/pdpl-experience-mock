from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
root=Path(__file__).resolve().parents[1]
font='/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc'
im=Image.new('RGB',(2500,843),'#173f35');d=ImageDraw.Draw(im)
d.rounded_rectangle((55,55,2445,788),radius=36,fill='#205646',outline='#3b6c55',width=3)
def text(y,value,size,color):
 f=ImageFont.truetype(font,size);box=d.textbbox((0,0),value,font=f);d.text(((2500-(box[2]-box[0]))/2,y),value,font=f,fill=color)
text(150,'PDPL  検証用',46,'#a9cbb5')
text(320,'申込状況・審査結果を見る',90,'#ffffff')
text(520,'店舗ごとの結果を、ここから確認',44,'#c1d9c8')
im.save(root/'assets/rich-menu.png')
