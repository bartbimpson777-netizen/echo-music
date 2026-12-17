"""Exercise the packaged Echo forms against an isolated mail service fixture."""
import json
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'echo-player/renderer/hub'
with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=shutil.which('chromium'))
    for width in (375, 1100):
        page = browser.new_page(viewport={'width': width, 'height': 720})
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script('window.echoCommand=()=>{}')
        user = dict(handle='test', role='listener', verified=False)
        email = 'test@example.com'
        code = '012345'
        def route(req):
            path = req.request.url.split('.site/')[1]
            data = json.loads(req.request.post_data or '{}')
            result = {}
            if path in ('register','password/request','email/verify') and not data.get('challenge'):
                if path == 'register':
                    assert data['version'] == 2
                result = {'challenge': 'a' * 64}
            elif path == 'me':
                result = user
            elif path == 'logout':
                pass
            else:
                assert data['challenge'] == 'a' * 64 and data['code'] == code
                if path == 'register':
                    result = {'session': 'fake', 'me': user}
                elif path == 'email/verify':
                    user['verified'] = True
                    result = {'verified': True}
                elif path == 'password/reset':
                    assert data['password'] == 'new-password' and data['email'] == email
                    result = {'changed': True}
                else:
                    raise ValueError(path)
            req.fulfill(json=result)
        page.route('https://echo-music-bart.roamingchime16.chatgpt.site/**',route)
        page.route('http://localhost:3123/**',lambda r:r.fulfill(path=assets/r.request.url.split('3123/')[-1]))
        page.goto('http://localhost:3123/index.html')
        page.evaluate("echoHub.open('profile','',null,false)")
        page.click('[data-key=register]')
        page.fill('[name=login]','test')
        page.fill('[name=email]',email)
        page.fill('[name=password]','test-password')
        submit='form button.hot'
        page.click(submit)
        page.fill('[name=code]',code)
        assert page.locator('[data-key=resend]').is_disabled()
        page.click(submit)
        page.click('[data-key=confirmmail]')
        page.click(submit)
        page.fill('[name=code]',code)
        page.click(submit)
        page.get_by_text('Почта подтверждена').wait_for()
        page.click('summary')
        page.click('[data-key=logout]')
        page.click('[data-key=forgot]')
        page.fill('[name=email]',email)
        page.click(submit)
        page.fill('[name=code]',code)
        page.fill('[name=password]','new-password')
        page.click(submit)
        page.get_by_text('Пароль обновлён. Войдите заново.').wait_for()
        assert not errors, errors
        print(width, 'passed')
        page.close()
