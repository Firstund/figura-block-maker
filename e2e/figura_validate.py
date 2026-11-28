# Figura 0.1.4~0.1.6 파서(BlockbenchParser2 / BlockbenchModelParser)가 요구하는 조건을 그대로 확인
import sys, json, zipfile, base64, struct
PARENT = ['Head','Body','LeftArm','RightArm','LeftLeg','RightLeg']
KEYWORDS = ['None','NONE','Model','MODEL','Head','HEAD','Body','BODY','LeftArm','LEFT_ARM','RightArm','RIGHT_ARM','LeftLeg','LEFT_LEG','RightLeg','RIGHT_LEG',
 'LeftLeggingPivot','RightLeggingPivot','LEFT_LEGGING_PIVOT','RIGHT_LEGGING_PIVOT','LeftElytra','RightElytra','Cape','CAPE','World','WORLD','Hud','HUD','Gui','GUI','Camera','CAMERA','Billboard','Skull','SKULL','Portrait','Arrow','Trident','Item','ITEM','LeftItemPivot','RightItemPivot','HelmetPivot','ChestplatePivot','LeggingsPivot','LeftBootPivot','RightBootPivot','Helmet','Chestplate','Leggings']
def check(zpath):
    z = zipfile.ZipFile(zpath)
    names = z.namelist()
    assert 'avatar.json' in names, 'avatar.json 이 zip 최상위에 있어야 함 (LocalAvatarFetcher.isAvatar)'
    meta = json.loads(z.read('avatar.json'))
    assert isinstance(meta.get('authors', []), list)
    bbs = [n for n in names if n.endswith('.bbmodel')]
    assert bbs, 'bbmodel 없음'
    m = json.loads(z.read(bbs[0]))
    fv = m['meta']['format_version']; mf = m['meta']['model_format']
    assert fv.startswith('4.'), fv
    assert mf == 'free' or 'figura' in mf, mf
    res = m['resolution']; assert res['width'] > 0 and res['height'] > 0
    texs = m['textures']
    for t in texs:
        rp = t.get('relative_path')
        ok_file = rp is not None and rp in names
        ok_src = t.get('source','').startswith('data:image/png;base64,')
        assert ok_file or ok_src, '텍스처 데이터 없음'
        png = base64.b64decode(t['source'].split(',',1)[1])
        w, h = struct.unpack('>II', png[16:24])
        assert (w, h) == (t['width'], t['height']), 'PNG 크기 불일치'
        assert t['uv_width'] == res['width']
        assert w <= 2048
    uuids = {e['uuid']: e for e in m['elements']}
    faces = 0
    for e in m['elements']:
        assert e['type'] == 'cube'
        assert not any(e['name'].startswith(k) for k in KEYWORDS), f'큐브 이름이 부모 키워드로 시작: {e["name"]}'
        for d in ['north','south','west','east','up','down']:
            f = e['faces'][d]
            if f['texture'] is None: continue
            assert isinstance(f['texture'], int) and 0 <= f['texture'] < len(texs)
            u1,v1,u2,v2 = f['uv']
            assert 0 <= u1 < u2 <= res['width'] and 0 <= v1 < v2 <= res['height'], f['uv']
            faces += 1
        for k in range(3): assert e['from'][k] < e['to'][k]
    groups = [g for g in m['outliner'] if isinstance(g, dict)]
    gnames = [g['name'] for g in groups]
    for g in groups:
        assert g['name'] in PARENT
        for c in g['children']: assert c in uuids
    used = sum(len(g['children']) for g in groups)
    assert used == len(m['elements'])
    lua = z.read('script.lua').decode() if 'script.lua' in names else ''
    return {'zip': zpath, 'files': names, 'groups': gnames, 'cubes': len(m['elements']), 'faces(complexity)': faces, 'texture': (texs[0]['width'], texs[0]['height']), 'avatar.json': meta, 'lua_lines': len(lua.splitlines())}
for p in sys.argv[1:]:
    print(json.dumps(check(p), ensure_ascii=False))
print('OK')
