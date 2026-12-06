"""Exercise deep cards through the real reader with isolated saved topics."""
import json
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
DEPTH = 30
PASSAGE = 'The audit middleware records what happened to a request and keeps the decision for later.'


def saved_chain(kind='paragraph'):
    path = f'data/users/local/sdeep-{kind}'
    prefix = {'paragraph': '', 'list': '- ', 'blockquote': '> '}[kind]
    docs = {path: {'title': f'Deep {kind}', 'created': 1, 'updated': 1, 'doubts': DEPTH, 'v': 1}}
    for depth in range(DEPTH + 1):
        node_id = f'n{depth}' if depth else 'root'
        docs[f'{path}/nodes/{node_id}'] = {
            'id': node_id, 'parent': f'n{depth-1}' if depth > 1 else 'root' if depth else None,
            'seq': 8 if depth == 1 else 1, 'created': depth,
            'anchor': {'turn': 0, 'block': 0, 'start': 0, 'end': len(PASSAGE), 'quote': PASSAGE} if depth else None,
            'turns': [{'q': f'Explain audit middleware at depth {depth}',
                       'a': prefix + PASSAGE + '\n\n```python\n' + 'request.state.decision = (decision, reason) # ' * 5 + '\n```',
                       'st': 'done', 'err': None}],
        }
    return docs


def run():
    with tempfile.TemporaryDirectory(prefix='ds-deep-layout-') as directory:
        docs = {}
        for kind in ['paragraph', 'list', 'blockquote']:
            docs.update(saved_chain(kind))
        Path(directory, 'topics.json').write_text(json.dumps(docs))
        proc = subprocess.Popen(['node', 'tests/fixture.mjs', directory, '0'], cwd=ROOT,
                                stdout=subprocess.PIPE, text=True)
        origin = proc.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch()
                page = browser.new_page(viewport={'width': 1796, 'height': 922})
                page.add_init_script("localStorage.setItem('ds.local.settings', JSON.stringify({autoFold:false}))")
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                failures = []
                full_label = '8' + '.1' * (DEPTH - 1)
                for kind in ['paragraph', 'list', 'blockquote']:
                    page.goto(origin)
                    if kind == 'paragraph':
                        page.get_by_role('dialog').get_by_role('button', name='Got it').click()
                    page.locator('#recent .recent-b').filter(has_text=f'Deep {kind}').click()
                    expect(page.locator('.dnode')).to_have_count(DEPTH)
                    page.locator(f'[data-dnode="n{DEPTH}"] > .chip').evaluate('el => el.click()')
                    deepest = page.locator(f'[data-dnode="n{DEPTH}"] > .card')
                    expect(deepest).to_be_visible()
                    for width in [1796, 768, 390, 1796]:
                        page.set_viewport_size({'width': width, 'height': 922})
                        deepest.evaluate('el => el.scrollIntoView({block:"start"})')
                        expect(page.locator('.where .crumb.last .lbl')).to_have_attribute('title', 'Doubt ' + full_label)
                        metrics = page.evaluate('''() => {
                          const card = document.querySelector('[data-dnode="n30"] > .card');
                          const answer = card.querySelector('.answer');
                          const width = el => Math.round(el.getBoundingClientRect().width);
                          const level3 = document.querySelector('[data-dnode="n3"] > .card > .card-turns .answer');
                          const pre = answer.querySelector('pre');
                          return {viewport:innerWidth, page:document.documentElement.scrollWidth,
                            main:width(document.querySelector('main')), card:width(card), answer:width(answer),
                            heading:width(card.querySelector('.card-q')), level3:width(level3),
                            codeScrolls:pre.scrollWidth > pre.clientWidth,
                            breadcrumbs:document.querySelectorAll('.where .crumb').length};
                        }''')
                        print(kind, json.dumps(metrics), flush=True)
                        minimum = 800 if width > 1000 else 600 if width > 600 else 280
                        if metrics['answer'] < minimum:
                            failures.append(f'{kind} {width}px: deep answer shrank to {metrics["answer"]}px (minimum {minimum}px)')
                        if metrics['page'] > width:
                            failures.append(f'{kind} {width}px: page overflows horizontally to {metrics["page"]}px')
                        if metrics['heading'] < (250 if width > 1000 else 120):
                            failures.append(f'{kind} {width}px: long doubt label crowds question down to {metrics["heading"]}px')
                        assert abs(metrics['level3'] - metrics['answer']) <= 1, 'Indentation must stop accumulating'
                        assert metrics['codeScrolls'], 'Wide code should scroll inside its block'
                        assert metrics['breadcrumbs'] <= 4, 'Keep the breadcrumb trail bounded'
                    # Collapsing breadcrumbs must retain access to every ancestor.
                    page.get_by_role('button', name='Show all parent doubts').click()
                    expect(page.locator('.sheet-p .drow')).to_have_count(DEPTH)
                    assert page.locator('.sheet-p').evaluate('el => el.scrollWidth <= el.clientWidth')
                    page.locator('.sheet-p .drow').filter(has_text=f'at depth {DEPTH}').click()
                    expect(page.locator('#sheet')).to_be_hidden()
                    expect(deepest).to_be_visible()
                    deepest.get_by_role('button', name='Fold this doubt', exact=True).click()
                    chip = page.locator(f'[data-dnode="n{DEPTH}"] > .chip')
                    expect(chip).to_be_visible()
                    chip.click()
                    expect(deepest).to_be_visible()
                    expect(deepest.locator(':scope > .card-h > .lbl')).to_have_attribute('title', 'Doubt ' + full_label)
                assert not errors, errors
                browser.close()
                assert not failures, '\n'.join(failures)
                print('PASS local: 30 nested doubts on paragraphs, lists and blockquotes; responsive widths, navigation, folding and reopening', flush=True)
        finally:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == '__main__':
    run()
