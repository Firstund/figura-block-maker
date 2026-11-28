import json, os
from playwright.sync_api import sync_playwright
URL = os.environ.get('URL', 'http://localhost:4179/figura-block-maker/')
seen = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    pg = b.new_page(viewport={'width': 1400, 'height': 1000})
    pg.add_init_script("localStorage.setItem('figura-block-maker-settings', JSON.stringify({geminiKey:'TESTKEY', geminiModel:'gemini-2.5-flash'}))")
    def handle(route):
        u = route.request.url; seen.append(u.split('v1beta')[1])
        if '/models?' in u:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'models': [{'name': 'models/gemini-3.8-flash', 'supportedGenerationMethods': ['generateContent']}, {'name': 'models/gemini-3.9-flash', 'supportedGenerationMethods': ['generateContent']}]}))
        body = json.loads(route.request.post_data)
        assert body['contents'][0]['parts'][1]['inline_data']['mime_type'].startswith('image/')
        if 'gemini-3.9-flash:' in u:
            return route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'candidates': [{'content': {'parts': [{'text': json.dumps({'name': 'Yuki', 'hair': 'short silver hair', 'eyes': 'red', 'notes_ko': '꼬리가 얇아요'})}]}}]}))
        return route.fulfill(status=404, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'error': {'code': 404, 'message': 'This model models/gemini-3.8-flash is no longer available to new users.'}}))
    pg.route('https://generativelanguage.googleapis.com/**', handle)
    pg.goto(URL)
    print('model field after migrate:', pg.input_value('[data-testid=gemini-model]'))
    pg.set_input_files('[data-testid=file-front]', '/workspace/figura-samples/refs/front.png')
    pg.wait_for_selector('[data-testid=slot-front] .checks')
    pg.get_by_role('button', name='🤖 Gemini로 자동 채우기').click()
    pg.wait_for_function("document.querySelector('[data-testid=info-hair]').value.length > 0", timeout=10000)
    print('hair:', pg.input_value('[data-testid=info-hair]'))
    print('model field:', pg.input_value('[data-testid=gemini-model]'))
    print('stored:', pg.evaluate("localStorage.getItem('figura-block-maker-settings')"))
    print('msg:', pg.locator('.aibox .hint').first.inner_text())
    print('calls:', seen)
    pg.locator('.aibox').screenshot(path='/workspace/figura-shots/12_gemini_model.png')
    b.close()
