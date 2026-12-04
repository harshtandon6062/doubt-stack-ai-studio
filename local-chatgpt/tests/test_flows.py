"""Local entry point E2E: actual Node persistence/stream adapter, test-only OAuth issuer.
Run from local-chatgpt with: npm run test:browser.
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent

def click_text(page, locator):
    locator.scroll_into_view_if_needed()
    point = locator.evaluate("""el => { const range = document.createRange(); range.selectNodeContents(el);
      const r = [...range.getClientRects()].find(r=>r.width>30); return {x:r.left+r.width*.35,y:r.top+r.height/2}; }""")
    page.mouse.click(point['x'], point['y'])

def run():
    checks = []
    def check(label, condition):
        assert condition, label
        checks.append(label)
        print('PASS local: ' + label, flush=True)
    with tempfile.TemporaryDirectory(prefix='ds-browser-') as directory:
        def start():
            proc = subprocess.Popen(['node', 'tests/fixture.mjs', directory, '3211'], cwd=ROOT, stdout=subprocess.PIPE, text=True)
            assert proc.stdout.readline().strip() == 'http://127.0.0.1:3211'
            return proc
        proc = start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch()
                context = browser.new_context(viewport={'width':1100,'height':900}, accept_downloads=True)
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto('http://127.0.0.1:3211')
                expect(page.get_by_role('dialog')).to_be_visible()
                page.get_by_role('dialog').get_by_role('button', name='Got it').click()
                expect(page.locator('#local-account')).to_contain_text('Using ChatGPT plan')
                check('account shown and first-use confirmation dismissed', True)
                page.locator('#b-settings').click()
                expect(page.locator('.sheet-p').get_by_label('Lesson model', exact=True)).to_have_value('test-gpt')
                check('catalog filters hidden models and explains Claude modes', page.locator('.sheet-p').get_by_label('Lesson model', exact=True).locator('option').count()==2 and 'no direct GPT equivalent' in page.locator('.sheet-p').inner_text())
                page.locator('.sheet-p').get_by_label('Doubt model', exact=True).select_option('test-careful')
                page.keyboard.press('Escape')
                page.locator('#local-file-input').set_input_files({'name':'cache-notes.txt','mimeType':'text/plain','buffer':b'LOCAL_FILE_TOKEN: A cache hit finds nearby data.'})
                expect(page.locator('#local-files')).to_contain_text('cache-notes.txt')
                check('attach file before a lesson', True)
                page.locator('#start-q').fill('Teach me how caches work')
                page.locator('#start-q').press('Enter')
                expect(page.locator('.turn .status').get_by_role('button',name='Stop')).to_be_visible()
                expect(page.locator('[data-blk="root|0|1"]')).to_be_visible()
                expect(page.locator('.turn > .status')).to_be_hidden(timeout=10000)
                check('new lesson streams into anchorable Markdown', page.locator('.tablewrap').count()==1 and page.locator('pre[data-blk]').count()==1)
                click_text(page, page.locator('[data-blk="root|0|1"]'))
                expect(page.locator('.draft')).to_be_visible()
                page.locator('#draft-q').fill('Why is nearby memory faster?')
                page.locator('#draft-q').press('Enter')
                card = page.locator('.dnode').first
                expect(card.locator('[data-blk]').first).to_be_visible()
                expect(card.locator('.card-f').get_by_role('button',name='Stop')).to_be_hidden()
                check('doubt sits directly under the selected lesson block', page.locator('[data-blk="root|0|1"] + .slot > .dnode').count()==1)
                parent_id = card.get_attribute('data-dnode')
                click_text(page, card.locator(f'[data-blk="{parent_id}|0|1"]'))
                page.locator('#draft-q').fill('How does the book analogy fit?')
                page.locator('#draft-q').press('Enter')
                expect(card.locator('.dnode .card-f').get_by_role('button',name='Stop')).to_be_hidden()
                nested = card.locator('.dnode').first
                expect(nested.locator('[data-blk]').first).to_be_visible()
                check('nested doubt streams inside its parent card', nested.count()==1)
                nested_id = nested.get_attribute('data-dnode')
                nested.locator('.card-f').get_by_role('button',name='Ask a follow-up').click()
                nested.get_by_role('textbox',name='Follow-up question').fill('Give another example')
                nested.get_by_role('textbox',name='Follow-up question').press('Enter')
                expect(nested.locator('.cturn')).to_have_count(2)
                expect(nested.locator('.card-f').get_by_role('button',name='Stop')).to_be_hidden()
                calls = json.loads(Path(directory, 'test-requests.json').read_text())
                check('separate account model selections are used', calls[0]['model']=='test-gpt' and all(c['model']=='test-careful' for c in calls[1:]))
                parts = calls[2]['input'][0]['content']
                prompt = parts[0]['text']
                check('attached source follows nested doubts and follow-ups', all(any('LOCAL_FILE_TOKEN' in part.get('text','') for part in call['input'][0]['content']) for call in calls))
                check('original nested context includes lesson, parent and quoted passage', '<lesson>' in prompt and '<side_question label="1"' in prompt and 'your answer to my side question 1' in prompt)
                check('card follow-up preserves alternating history', [m['role'] for m in calls[3]['input']]==['user','assistant','user'])
                nested.locator('.card-f').get_by_role('button',name='Got it',exact=True).click()
                expect(nested.locator(':scope > .chip')).to_be_visible()
                nested.locator(':scope > .chip').click()
                expect(nested.locator(':scope > .card')).to_be_visible()
                check('fold and reopen a nested card', True)
                # A selection in the last paragraph still creates the original passage draft.
                page.locator('[data-blk="root|0|5"]').evaluate("""el => {el.scrollIntoView({block:'center'}); const t=el.firstChild; const r=document.createRange(); r.setStart(t,0);r.setEnd(t,9);const s=getSelection();s.removeAllRanges();s.addRange(r);} """)
                expect(page.locator('#selbtn')).to_be_visible()
                page.locator('#selbtn').click()
                expect(page.locator('.draft')).to_be_visible()
                page.keyboard.press('Escape')
                check('text selection opens a passage draft', True)
                page.locator('#next-q').fill('SLOW follow-up about caches')
                page.locator('#next-q').press('Enter')
                expect(page.locator('.turn[data-turn="1"] > .answer')).to_contain_text('A lesson',timeout=10000)
                page.locator('.turn > .status').get_by_role('button',name='Stop').click()
                expect(page.locator('.turn > .status').filter(has_text='Stopped')).to_be_visible()
                check('stop retains partial lesson and offers retry', page.get_by_role('button',name='Try again').count()==1)
                expect(page.locator('#local-error')).to_have_count(0)
                page.locator('#b-doubts').click()
                with page.expect_download() as info:
                    page.get_by_role('button',name='Download notes').click()
                download = info.value
                target = Path(directory, 'notes.md'); download.save_as(target)
                check('Markdown export includes nested questions and follow-up', all(s in target.read_text() for s in ['How does the book analogy fit?', 'Give another example','Revision questions']))
                page.keyboard.press('Escape')
                # Wait for the final stopped turn to reach the actual server file.
                page.wait_for_function("""async () => { const r=await fetch('/api/db',{method:'POST',headers:{'X-Doubt-Stack':'1'},body:JSON.stringify({op:'list',path:'data/users/local'})});return (await r.json()).docs.length===1; }""")
                proc.terminate(); proc.wait(timeout=10); proc = start()
                # A new browser context proves this is server persistence, not the fake/localStorage DB.
                context.close(); context = browser.new_context(viewport={'width':390,'height':844})
                page = context.new_page(); page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto('http://127.0.0.1:3211')
                expect(page.get_by_role('dialog')).to_be_visible(); page.get_by_role('dialog').get_by_role('button',name='Got it').click()
                expect(page.locator('#recent .recent-b')).to_have_count(1)
                page.locator('#recent .recent-b').click()
                expect(page.locator('.turn')).to_have_count(2)
                expect(page.locator('.dnode')).to_have_count(2)
                check('server restart restores lesson, nested doubts and follow-ups in a fresh browser', page.locator(f'[data-dnode="{nested_id}"] .cturn').count()==2)
                expect(page.locator('#local-files')).to_contain_text('cache-notes.txt')
                check('attached file survives restart and reopening', True)
                page.get_by_role('button',name='Remove cache-notes.txt',exact=True).click()
                expect(page.locator('#local-files')).not_to_contain_text('cache-notes.txt')
                check('remove attached file', True)
                check('restored cards are folded', page.locator('.dnode > .card:visible').count()==0)
                check('390px layout has no horizontal scrolling', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                check('credentials never enter browser storage', 'access-test' not in page.evaluate('JSON.stringify(localStorage)') and 'refresh-test' not in page.content())
                check('no browser errors', not errors)
                browser.close()
        finally:
            proc.terminate(); proc.wait(timeout=10)
    print(f'\n{len(checks)}/{len(checks)} local browser checks passed',flush=True)

if __name__ == '__main__': run()
