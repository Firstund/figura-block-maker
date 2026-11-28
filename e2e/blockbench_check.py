import sys, json
from playwright.sync_api import sync_playwright
path = sys.argv[1]
shot = sys.argv[2]
text = open(path).read()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1400, 'height': 900})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('https://web.blockbench.net/', timeout=90000)
    pg.wait_for_function('typeof Codecs !== "undefined" && typeof loadModelFile === "function"', timeout=90000)
    pg.wait_for_timeout(3000)
    res = pg.evaluate('''(text) => {
        loadModelFile({content: text, path: 'model.bbmodel', name: 'model.bbmodel'});
        const groups = Group.all.map(g => ({name: g.name, origin: g.origin, n: g.children.length}));
        const cubes = Cube.all.length;
        const tex = Texture.all.map(t => ({name: t.name, w: t.width, h: t.height, err: t.error}));
        let disabled = 0, faces = 0;
        Cube.all.forEach(c => { for (const k in c.faces) { faces++; if (c.faces[k].texture === null) disabled++; } });
        return {format: Format.id, groups, cubes, tex, faces, disabled, ver: Blockbench.version};
    }''', text)
    print(json.dumps(res, ensure_ascii=False))
    pg.wait_for_timeout(2500)
    # 정면 보기
    try:
        pg.evaluate('''() => { const pv = Preview.selected; pv.setProjectionMode(false); pv.camera.position.set(-28, 26, -58); pv.controls.target.set(0, 15, 0); pv.controls.update(); }''')
    except Exception as e:
        print('preset fail', e)
    pg.wait_for_timeout(1500)
    pg.screenshot(path=shot)
    print('errors:', errs[:5])
    b.close()
