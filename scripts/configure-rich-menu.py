"""開発用公式アカウントだけにリッチメニューを設定。メッセージは送信しない。"""
from pathlib import Path
import urllib.request,json,re
root=Path(__file__).resolve().parents[1]
values=dict(x.split('=',1) for x in (root/'.env.local').read_text().splitlines() if '=' in x)
# 設定先の公式アカウントとLIFFは src/config.ts の値を使う
source=(root/'src/config.ts').read_text()
account=re.search(r'officialAccount:\s*"([^"]+)"',source).group(1)
liff_id=re.search(r'liffId:\s*"([^"]+)"',source).group(1)
headers={'Authorization':'Bearer '+values['LINE_CHANNEL_ACCESS_TOKEN']}
def api(path,body=None,method=None,host='https://api.line.me',content_type='application/json'):
 data=json.dumps(body).encode() if isinstance(body,dict) else body
 request=urllib.request.Request(host+path,data=data,method=method,headers={**headers,'Content-Type':content_type})
 with urllib.request.urlopen(request) as response:
  payload=response.read();return json.loads(payload) if payload else {}
assert api('/v2/bot/info')['basicId']==account,'src/config.ts の officialAccount と違う公式アカウントには設定しません'
name='PDPL センター連携デモ 20260917'
menus=api('/v2/bot/richmenu/list')['richmenus']
found=next((m for m in menus if m['name']==name),None)
body={'size':{'width':2500,'height':843},'selected':True,'name':name,'chatBarText':'申込状況・審査結果','areas':[{'bounds':{'x':0,'y':0,'width':2500,'height':843},'action':{'type':'uri','label':'申込状況・審査結果','uri':'https://liff.line.me/'+liff_id+'/'}}]}
menu_id=found['richMenuId'] if found else api('/v2/bot/richmenu',body,'POST')['richMenuId']
api('/v2/bot/richmenu/'+menu_id+'/content',(root/'assets/rich-menu.png').read_bytes(),'POST','https://api-data.line.me','image/png')
api('/v2/bot/user/all/richmenu/'+menu_id,b'','POST')
assert api('/v2/bot/user/all/richmenu')['richMenuId']==menu_id
print('開発用デフォルトリッチメニューを設定・検証済み:',menu_id)
