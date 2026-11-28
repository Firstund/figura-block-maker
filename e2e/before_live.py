"""배포된(이전) 버전으로 '전' 스크린샷. 사용: MODEL=... TAG=... python3 e2e/before_live.py"""
import os
from playwright.sync_api import sync_playwright
URL = os.environ.get('URL', 'https://firstund.github.io/figura-block-maker/')
MODEL = os.environ['MODEL']; TAG = os.environ['TAG']; YAW = int(os.environ.get('YAW', '180'))
OUT = '/workspace/figura-shots'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
    pg = b.new_page(viewport={'width': 1500, 'height': 950})
    pg.goto(URL + '#convert')
    pg.set_input_files('[data-testid=file]', MODEL)
    pg.wait_for_selector('[data-testid=stats]', timeout=180000)
    for _ in range(YAW // 90):
        pg.get_by_role('button', name='↻ 90° 돌리기').click(); pg.wait_for_timeout(5000)
    pg.wait_for_timeout(3000)
    print('BEFORE(live) stats:', pg.inner_text('[data-testid=stats]').replace('\n', ' / '))
    pg.get_by_role('button', name='블록', exact=True).click()
    pg.get_by_role('button', name='🎯 정면', exact=True).click()
    pg.wait_for_timeout(800)
    pg.screenshot(path=f'{OUT}/13_{TAG}_before_live_blocks.png')
    pg.evaluate("(() => { const v = window.__fbmView; if (!v) return; })()")
    pg.get_by_role('button', name='🚶 걷기 OFF').click()
    pg.wait_for_timeout(1300)
    pg.mouse.move(900, 400)
    pg.screenshot(path=f'{OUT}/13_{TAG}_before_live_walk.png')
    b.close()
