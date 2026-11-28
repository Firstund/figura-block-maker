import os, zipfile, io
from playwright.sync_api import sync_playwright
URL = os.environ.get('URL', 'http://localhost:4179/figura-block-maker/')
OUT = '/workspace/figura-shots'
R = '/workspace/figura-samples/refs'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
    ctx = b.new_context(viewport={'width': 1400, 'height': 1000}, accept_downloads=True, permissions=['clipboard-read', 'clipboard-write'])
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_selector('[data-testid=guide]')
    for k in ['illust', 'front', 'side', 'back']:
        pg.set_input_files(f'[data-testid=file-{k}]', f'{R}/{k}.png')
        pg.wait_for_selector(f'[data-testid=slot-{k}] .checks')
    pg.wait_for_timeout(500)
    for k in ['illust', 'front', 'side', 'back']:
        print(k, '|', pg.inner_text(f'[data-testid=slot-{k}] .checks').replace('\n', ' / '))
    pg.screenshot(path=f'{OUT}/11_tripo_guide_upload.png')
    pg.get_by_role('button', name='🧽 전부 정리 (흰 배경 · 가운데 · 정사각형 · 같은 크기)').click()
    pg.wait_for_selector('[data-testid=align]', timeout=20000)
    pg.wait_for_timeout(800)
    pg.locator('[data-testid=align]').scroll_into_view_if_needed()
    pg.screenshot(path=f'{OUT}/11_tripo_guide_cleaned.png')
    with pg.expect_download() as d:
        pg.get_by_test_id('dl-all').click()
    d.value.save_as(f'{OUT}/tripo_images.zip')
    z = zipfile.ZipFile(f'{OUT}/tripo_images.zip')
    print('zip:', z.namelist())
    from PIL import Image
    for n in z.namelist():
        if n.endswith('.png'):
            im = Image.open(io.BytesIO(z.read(n))); print(n, im.size, im.getpixel((2, 2)))
    pg.fill('[data-testid=info-hair]', 'short silver hair, fox ears')
    pg.fill('input[placeholder="예: Miru"]', 'Yuki')
    pg.fill('[data-testid=info-eyes]', 'red')
    pg.fill('[data-testid=info-outfit]', 'dark navy long coat, black pants, red boots')
    pg.fill('[data-testid=info-colors]', 'navy, silver, red')
    pg.fill('[data-testid=info-accessories]', 'red scarf')
    pg.fill('[data-testid=info-extra]', 'fluffy silver fox tail')
    pg.get_by_role('button', name='치비(3등신)').click()
    pg.get_by_role('button', name='카툰').click()
    pg.set_viewport_size({'width': 1400, 'height': 2400})
    pg.evaluate("document.querySelector('header') && (document.querySelector('header').style.position='static')")
    box = pg.locator('section.card').nth(1).bounding_box()
    pg.screenshot(path=f'{OUT}/11_tripo_guide_prompt.png', full_page=True, clip={'x': 0, 'y': box['y'] - 10, 'width': 1400, 'height': box['height'] + 20})
    print('PROMPT:', pg.locator('.copybox pre').nth(1).inner_text())
    print('NEG:', pg.locator('.copybox pre').nth(2).inner_text())
    print('INSTR:', pg.locator('.copybox pre').nth(0).inner_text())
    pg.locator('.copybox button').nth(1).click()
    print('clipboard ok:', pg.evaluate('navigator.clipboard.readText()')[:40])
    steps = pg.locator('section.card').nth(2)
    steps.locator('.stephead button').first.click()
    steps.scroll_into_view_if_needed()
    steps.screenshot(path=f'{OUT}/11_tripo_guide_steps.png')
    print('route:', steps.locator('.pill').inner_text())
    pg.set_viewport_size({'width': 1400, 'height': 1000})
    pg.get_by_test_id('go-convert').click()
    pg.wait_for_timeout(500)
    print('convert visible:', pg.get_by_text('① 모델 불러오기').is_visible(), pg.url)
    # 이미지 1장 경로
    pg.goto(URL + '#tripo'); pg.reload()
    pg.wait_for_selector('[data-testid=guide]')
    pg.set_input_files('[data-testid=file-illust]', f'{R}/illust.png')
    pg.wait_for_timeout(800)
    print('route1:', pg.locator('section.card').nth(2).locator('.pill').inner_text())
    print('errors:', errs)
    b.close()
