import json, time
from playwright.sync_api import sync_playwright

import os
HERE = os.path.dirname(os.path.abspath(__file__))
SP = HERE
FAKE = open(SP + "/fake_claude.js").read()
MARKED = open(os.path.join(HERE, "vendor/marked/marked.min.js")).read()
PURIFY = open(os.path.join(HERE, "vendor/dompurify/dist/purify.min.js")).read()
URL = "http://127.0.0.1:8765/index.html"
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra)); print(("PASS " if cond else "FAIL ") + name + ("  " + str(extra) if extra else ""))

def route(page):
    page.route("**/cdnjs.cloudflare.com/**marked**", lambda r: r.fulfill(body=MARKED, content_type="application/javascript"))
    page.route("**/cdnjs.cloudflare.com/**purify**", lambda r: r.fulfill(body=PURIFY, content_type="application/javascript"))
    page.route("**/fonts.googleapis.com/**", lambda r: r.fulfill(body="", content_type="text/css"))

def click_in_text(page, locator, frac_x=0.5, line=0):
    """Click inside a block at a point that lands on text (uses the first client rect of the text)."""
    box = page.evaluate("""([el, fx, line]) => { el.scrollIntoView({block:'center'}); const r = document.createRange(); r.selectNodeContents(el);
        const byTop = {}; for (const x of r.getClientRects()) { if (x.width < 20) continue; const k = Math.round(x.top); if (!byTop[k] || byTop[k].width < x.width) byTop[k] = x; }
        const rs = Object.keys(byTop).map(Number).sort((a,b)=>a-b).map(k => byTop[k]); const q = rs[Math.min(line, rs.length-1)];
        return {x: q.left + q.width*fx, y: q.top + q.height/2}; }""", [locator.element_handle(), frac_x, line])
    page.mouse.click(box["x"], box["y"])

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1100, "height": 900})
    ctx.add_init_script(FAKE)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
    route(page)
    page.goto(URL); page.wait_for_timeout(600)

    # 1. example renders
    check("example: 2 open cards", page.locator(".card:visible").count() == 2, page.locator(".card:visible").count())
    check("example: folded chip for doubt 2", page.locator(".dnode[data-dnode=x2] .chip:visible").count() == 1)
    check("example: marks for all 3 doubts", all(page.locator(f"mark[data-node={i}]").count() > 0 for i in ["x1","x11","x2"]))
    check("example: footnote labels", page.locator("sup.fn").all_inner_texts() == ["1", "1.1", "2"], page.locator("sup.fn").all_inner_texts())
    check("example: nested card sits inside card 1", page.locator(".dnode[data-dnode=x1] .dnode[data-dnode=x11] .card:visible").count() == 1)

    # 1b. auto-fold on doubt 1: see its end, scroll past it; visible text must not jump
    page.evaluate("() => document.querySelector('.dnode[data-dnode=x1] > .card .endmark').scrollIntoView({block:'center'})")
    page.wait_for_timeout(200)
    check("end of card 1 marked as seen", page.evaluate("() => document.querySelector('.dnode[data-dnode=x1] > .card')._seenEnd") is True)
    page.evaluate("""() => { const c = document.querySelector('.dnode[data-dnode=x1] > .card'); const bar = document.getElementById('bar').getBoundingClientRect().bottom;
        window.scrollBy(0, c.getBoundingClientRect().bottom - bar + 30); }""")
    page.wait_for_timeout(60)
    ref_before = page.evaluate("""() => { const bar = document.getElementById('bar').getBoundingClientRect().bottom; const el = document.elementFromPoint(innerWidth/2, bar + 120).closest('.tok,[data-blk],.chip');
        el.dataset.probe = '1'; return el.getBoundingClientRect().top; }""")
    page.wait_for_timeout(600)
    after = page.evaluate("""() => ({ folded: document.querySelector('.dnode[data-dnode=x1] > .card').hidden, nestedKept: !document.querySelector('.dnode[data-dnode=x11] > .card').hidden,
        top: document.querySelector('[data-probe]').getBoundingClientRect().top })""")
    check("auto-fold after scrolling past", after["folded"] is True)
    check("nested doubt read inside it folds too", after["nestedKept"] is False)
    check("no visible jump on auto-fold", abs(after["top"] - ref_before) < 2, (round(ref_before,1), round(after["top"],1)))
    check("fold tip toast shown once", page.locator("#toast").is_visible())
    page.locator("mark[data-node=x1]").first.scroll_into_view_if_needed()
    page.locator("mark[data-node=x1]").first.click()
    page.wait_for_timeout(100)
    check("tapping a highlight reopens its doubt", page.locator(".dnode[data-dnode=x1] > .card").is_visible())
    page.locator("sup.fn[data-fn=x2]").scroll_into_view_if_needed()
    page.locator("sup.fn[data-fn=x2]").click()
    page.wait_for_timeout(100)
    check("tapping a footnote marker opens its doubt", page.locator(".dnode[data-dnode=x2] > .card").is_visible())

    # 2. tap a sentence in the Collisions paragraph → draft
    blk = page.locator('[data-blk="root|0|4"]')
    blk.scroll_into_view_if_needed()
    click_in_text(page, blk, 0.6, 1)
    page.wait_for_timeout(150)
    q = page.locator(".draft .draft-quote").inner_text() if page.locator(".draft").count() else ""
    check("tap opens draft", page.locator(".draft").count() == 1)
    check("draft quotes one sentence", q.startswith("“") and q.count(".") <= 2 and len(q) < 160, q)
    check("draft label is 3", page.locator(".draft .lbl").inner_text() == "3")
    check("draft highlight applied", page.locator("mark.draft-hl").count() >= 1)

    # 3. quick chip → card streams
    page.locator(".draft .qchip", has_text="Example").click()
    page.wait_for_timeout(100)
    newid = page.evaluate("() => [...document.querySelectorAll('.dnode')].map(d => d.dataset.dnode).find(id => id.startsWith('n'))")
    check("doubt card created", bool(newid), newid)
    check("thinking/streaming state shows Stop", page.locator(f".dnode[data-dnode={newid}] .card-f button:has-text('Stop')").is_visible())
    page.wait_for_function(f"() => !document.querySelector('.dnode[data-dnode={newid}] .card-f button:has-text(\"Stop\")')?.offsetParent", timeout=8000) if False else page.wait_for_timeout(1500)
    blocks = page.locator(f'[data-blk^="{newid}|0|"]').count()
    check("doubt answer rendered into tappable blocks", blocks >= 2, blocks)
    inp = page.evaluate("() => window.__inputs[window.__inputs.length-1]")
    first = inp[0]["content"]
    check("doubt prompt has rules + lesson + passage", "paused on one passage" in first and "<lesson>" in first and "I got stuck at this passage" in first)
    check("doubt prompt has text after anchor", "Right after it, the text says" in first)
    check("doubt prompt has the chip question", first.strip().endswith("Can you give me a concrete example of this?"))
    check("doubt uses quick tier, no cache", page.evaluate("() => window.__opts[window.__opts.length-1]") == {"modelTier": "quick", "cache": False})
    check("sibling tangents excluded from doubt context", "Why 31 specifically" not in first)

    # 4. nested doubt inside the new card (type a question)
    nb = page.locator(f'[data-blk="{newid}|0|1"]')
    click_in_text(page, nb, 0.3, 0)
    page.wait_for_timeout(150)
    check("nested draft label 3.1", page.locator(".draft .lbl").inner_text() == "3.1" if page.locator(".draft").count() else False)
    page.locator("#draft-q").fill("Why does that matter here?")
    page.locator("#draft-q").press("Enter")
    page.wait_for_timeout(1600)
    nested = page.evaluate(f"() => [...document.querySelectorAll('.dnode[data-dnode={newid}] .dnode')].map(d => d.dataset.dnode)")
    check("nested card inside parent card", len(nested) == 1, nested)
    inp = page.evaluate("() => window.__inputs[window.__inputs.length-1]")[0]["content"]
    check("nested prompt carries ancestor chain", '<side_question label="3"' in inp and "your answer to my side question 3" in inp)
    check("nested prompt question", inp.strip().endswith("My question: Why does that matter here?"))
    check("badge counts 5 doubts", page.locator("#n-doubts").inner_text() == "5", page.locator("#n-doubts").inner_text())

    # 5. Got it on nested → folds, chip placed near top fifth
    nid = nested[0]
    page.locator(f".dnode[data-dnode={nid}] .card-f button:has-text('Got it')").click()
    page.wait_for_timeout(120)
    st = page.evaluate(f"""() => {{ const dn = document.querySelector('.dnode[data-dnode={nid}]'); const chip = dn.querySelector('.chip');
        const bar = document.getElementById('bar').getBoundingClientRect().bottom;
        return {{ cardHidden: dn.querySelector('.card').hidden, chipTop: chip.getBoundingClientRect().top, bar, h: innerHeight }}; }}""")
    frac = (st["chipTop"] - st["bar"]) / (st["h"] - st["bar"])
    check("got it folds the card", st["cardHidden"])
    check("chip lands ~20% down the reading area", 0.1 < frac < 0.3, round(frac, 3))
    check("parent card still open", page.locator(f".dnode[data-dnode={newid}] > .card").is_visible())

    # 8. selection → floating button → draft with define chip
    page.evaluate("""() => { const p = document.querySelector('[data-blk="root|0|5"]'); p.scrollIntoView({block:'center'}); const t = [...p.querySelectorAll('*'), p].flatMap(e=>[...e.childNodes]).find(n => n.nodeType===3 && n.data.includes('bigger array'));
        const i = t.data.indexOf('bigger array'); const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 'bigger array'.length);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r); }""")
    page.wait_for_timeout(400)
    check("selection shows Ask button", page.locator("#selbtn").is_visible())
    page.locator("#selbtn").click()
    page.wait_for_timeout(150)
    chips = page.locator(".draft .qchip").all_inner_texts()
    check("selection draft offers a define chip", any("bigger array" in c for c in chips), chips)
    page.keyboard.press("Escape")
    page.wait_for_timeout(80)
    check("Escape closes draft and removes temp highlight", page.locator(".draft").count() == 0 and page.locator("mark.draft-hl").count() == 0)

    # 9. start a real topic
    page.evaluate("() => window.scrollTo(0,0)")
    page.locator("#start-q").fill("Test topic about caches")
    page.locator("#start-q").press("Enter")
    page.wait_for_timeout(200)
    check("session mode hides hero", not page.locator("#hero").is_visible())
    check("main answer shows Stop while writing", page.locator(".turn .status button:has-text('Stop')").count() >= 1)
    page.wait_for_timeout(3500)
    check("main answer done", page.locator(".turn .status:visible").count() == 0)
    check("table wrapped + anchorable", page.locator('.tablewrap[data-blk^="root|0|"]').count() == 1)
    check("code block anchorable", page.locator('pre[data-blk^="root|0|"]').count() == 1)
    inp0 = page.evaluate("() => window.__inputs[window.__inputs.length-1]")
    check("main prompt starts with tutor rules", inp0[0]["content"].startswith("You are a tutor teaching me a topic") and inp0[0]["content"].endswith("What I want to learn: Test topic about caches"))
    check("main uses default tier", page.evaluate("() => window.__opts[window.__opts.length-1].modelTier") == "default")

    # 10. tap the code block → line anchor; ask; check prompt
    pre = page.locator('pre[data-blk^="root|0|"]')
    click_in_text(page, pre, 0.3, 1)
    page.wait_for_timeout(120)
    dq = page.locator(".draft .draft-quote").inner_text() if page.locator(".draft").count() else ""
    check("tapping code anchors one line", "console.log(x);" in dq and "const x" not in dq, dq)
    page.locator(".draft .qchip", has_text="Why?").click()
    page.wait_for_timeout(1500)

    # 11. main follow-up includes doubt summary
    page.locator("#next-q").fill("What about write-back caches?")
    page.locator("#next-q").press("Enter")
    page.wait_for_timeout(200)
    inpF = page.evaluate("() => window.__inputs[window.__inputs.length-1]")
    last = inpF[-1]["content"]
    check("follow-up carries doubt summary", "side questions" in last and "console.log(x);" in last and last.endswith("My next question: What about write-back caches?"), last[:160])
    check("follow-up history alternates", [m["role"] for m in inpF] == ["user", "assistant", "user"], [m["role"] for m in inpF])
    page.wait_for_timeout(3500)

    # 12. persistence: reload, open from topics
    sid = page.evaluate("() => localStorage.getItem('ds.last')")
    stored = page.evaluate("() => Object.keys(JSON.parse(localStorage.getItem('fakedb')))")
    check("session meta + nodes saved", any(k.endswith("/" + json.loads(sid)) for k in stored) and any("/nodes/root" in k for k in stored), stored)
    page.reload(); page.wait_for_timeout(700)
    check("recent topics listed on start", page.locator("#recent .recent-b").count() == 1)
    page.locator("#b-topics").click(); page.wait_for_timeout(300)
    check("topics sheet lists session", page.locator(".trow").count() == 1)
    page.locator(".trow-main").click(); page.wait_for_timeout(400)
    check("reloaded session renders both turns", page.locator(".turn").count() == 2)
    check("reloaded doubt folded with mark", page.locator(".dnode .chip:visible").count() == 1 and page.locator("mark.hl[data-node]").count() >= 1)
    check("reloaded doubt answer intact", page.evaluate("() => [...document.querySelectorAll('.dnode .answer')].some(a => a.textContent.includes('depends on the passage'))"))

    # 13. doubts sheet + download
    page.locator("#b-doubts").click(); page.wait_for_timeout(200)
    check("doubts sheet lists the doubt", page.locator(".drow").count() == 1)
    page.locator(".sheet button:has-text('Download notes')").click(); page.wait_for_timeout(200)
    dl = page.evaluate("() => window.__download")
    check("download offers .md notes", dl and dl["filename"].endswith(".md") and dl["size"] > 200, dl)
    page.locator(".drow").click(); page.wait_for_timeout(250)
    check("revealing from sheet opens the card", page.locator(".dnode .card:visible").count() == 1)

    # 14. stop mid-answer
    page.evaluate("() => { window.__delay = 120; }")
    blk2 = page.locator('[data-blk="root|1|1"]')
    blk2.scroll_into_view_if_needed()
    click_in_text(page, blk2, 0.4, 0)
    page.wait_for_timeout(100)
    page.locator(".draft .qchip", has_text="Explain simpler").click()
    page.wait_for_timeout(500)
    page.locator(".card-f button:has-text('Stop'):visible").first.click()
    page.wait_for_timeout(300)
    check("stop shows Stopped + Try again", page.locator(".status:has-text('Stopped')").count() >= 1 and page.locator(".status button:has-text('Try again')").count() >= 1)

    # 15. header crumbs inside a card
    page.evaluate("() => { const c = [...document.querySelectorAll('.dnode > .card')].find(c => !c.hidden); const bar = document.getElementById('bar').getBoundingClientRect().bottom; window.scrollBy(0, c.getBoundingClientRect().top - bar + 30); }")
    page.wait_for_timeout(150)
    check("header shows breadcrumb + Done inside a doubt", page.locator("#where .crumb").count() >= 2 and page.locator("#where button:has-text('Done')").count() == 1, page.locator("#where").inner_text())

    check("no page errors", not errors, errors[:5])
    b.close()

fails = [r for r in results if not r[1]]
print(f"\n{len(results)-len(fails)}/{len(results)} passed")
if fails:
    raise SystemExit(1)
