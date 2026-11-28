"""T포즈 GLB: 팔 내리기 + 색 정리 전/후 스크린샷. 사용: URL=... MODEL=... python3 e2e/pose.py"""
import os, re, time
from playwright.sync_api import sync_playwright
URL = os.environ.get('URL', 'http://localhost:4179/figura-block-maker/')
MODEL = os.environ.get('MODEL', '/workspace/figura-samples/vroid_tpose_static.glb')
TAG = os.environ.get('TAG', 'static')
YAW = int(os.environ.get('YAW', '180'))
OUT = '/workspace/figura-shots'

def wait_stats(pg, prev=None, timeout=180000):
    t0 = time.time()
    while time.time() - t0 < timeout / 1000:
        busy = pg.locator('.busy').count()
        txt = pg.inner_text('[data-testid=stats]') if pg.locator('[data-testid=stats]').count() else ''
        if not busy and txt and txt != prev:
            pg.wait_for_timeout(400)
            if not pg.locator('.busy').count():
                return pg.inner_text('[data-testid=stats]')
        pg.wait_for_timeout(250)
    raise TimeoutError('stats')

def settle(pg):
    pg.wait_for_timeout(700)
    for _ in range(600):
        if not pg.locator('.busy').count():
            break
        pg.wait_for_timeout(250)
    pg.wait_for_timeout(500)
    return pg.inner_text('[data-testid=stats]')

def parts(pg):
    return pg.inner_text('table.parts').replace('\n', ' | ')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
    pg = b.new_page(viewport={'width': 1500, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL + '#convert')
    pg.set_input_files('[data-testid=file]', MODEL)
    s = wait_stats(pg)
    for _ in range(YAW // 90):
        pg.get_by_role('button', name='↻ 90° 돌리기').click()
        s = settle(pg)
    print('loaded:', pg.inner_text('[data-testid=loaded]'))
    print('pose:', pg.inner_text('[data-testid=pose-text]'))
    print('armfix default:', pg.is_checked('[data-testid=armfix]'))
    print('hint:', pg.locator('.posebox .hint').all_inner_texts())
    print('AFTER stats:', s.replace('\n', ' / '))
    print('AFTER parts:', parts(pg))
    after_stats = s
    # --- 후: 기본값 (팔 내리기 + 색 정리)
    pg.get_by_role('button', name='🎯 정면', exact=True).click()
    pg.get_by_role('button', name='블록', exact=True).click()
    pg.wait_for_timeout(600)
    pg.screenshot(path=f'{OUT}/13_{TAG}_after_blocks.png')
    pg.get_by_role('button', name='부위 색').click()
    pg.wait_for_timeout(400)
    pg.screenshot(path=f'{OUT}/13_{TAG}_after_parts.png')
    pg.get_by_role('button', name='블록', exact=True).click()
    pg.get_by_role('button', name=re.compile('걷기')).click()
    pg.evaluate('window.__fbmView.walkPhase = Math.PI / 2')
    pg.get_by_role('button', name='👉 옆').click()
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'{OUT}/13_{TAG}_after_walk_side.png')
    pg.get_by_role('button', name='🎯 정면', exact=True).click()
    pg.evaluate("(() => { const v = window.__fbmView; v.camera.position.set(-45, 24, -62); v.controls.update() })()")
    pg.wait_for_timeout(400)
    pg.screenshot(path=f'{OUT}/13_{TAG}_after_walk.png')
    pg.get_by_role('button', name=re.compile('걷기')).click()
    pg.evaluate('window.__fbmView.walkPhase = null')
    # --- 원본
    pg.get_by_role('button', name='원본').click()
    pg.get_by_role('button', name='🎯 정면', exact=True).click()
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'{OUT}/13_{TAG}_source.png')
    # --- 전: 팔 내리기 끔 + 예전 색 (32색 median cut, 얼룩 없애기 끔, 조각 그대로)
    pg.uncheck('[data-testid=armfix]')
    s = settle(pg)
    pg.locator('.seg').nth(1).get_by_role('button', name='32', exact=True).click()
    s = settle(pg)
    pg.fill('[data-testid=despeckle]', '0')
    s = settle(pg)
    pg.uncheck('[data-testid=dropsmall]')
    s = settle(pg)
    print('BEFORE stats:', s.replace('\n', ' / '))
    print('BEFORE parts:', parts(pg))
    pg.get_by_role('button', name='블록', exact=True).click()
    pg.get_by_role('button', name='🎯 정면', exact=True).click()
    pg.wait_for_timeout(600)
    pg.screenshot(path=f'{OUT}/13_{TAG}_before_blocks.png')
    pg.get_by_role('button', name=re.compile('걷기')).click()
    pg.evaluate('window.__fbmView.walkPhase = Math.PI / 2')
    pg.evaluate("(() => { const v = window.__fbmView; v.camera.position.set(-45, 24, -62); v.controls.update() })()")
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'{OUT}/13_{TAG}_before_walk.png')
    print('errors:', errs)
    b.close()
