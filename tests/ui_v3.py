# v3 test (service-test/): App layout tiles, item popup, highlight, countdowns, search, new badge, share,
# back-to-top, 16px boxes, AND the old things that must keep working: friend ticks, claims, name switch,
# guest ticks, owner removes a claim, Plain text layout. Needs the emulators + a server on :8123 (see README).
import re, time, json, urllib.request
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:8123/service-test/index.html'
URL = BASE + '?emu=1'
SHOTS = '/tmp/emu/v3'
res = []
def ok(name, cond, extra=''):
    res.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, '' if cond else extra)
def txt(pg): return pg.inner_text('#app')
def clear():
    for u in ['http://127.0.0.1:8080/emulator/v1/projects/wishlist-service-39517/databases/(default)/documents',
              'http://127.0.0.1:9099/emulator/v1/projects/wishlist-service-39517/accounts']:
        urllib.request.urlopen(urllib.request.Request(u, method='DELETE'))
def google(ctx, url, name=None):
    pg = ctx.new_page(); pg.on('dialog', lambda d: d.accept())
    pg.errors = []; pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    pg.goto(url)
    if '?l=' in url or '&l=' in url:
        pg.wait_for_selector('button.pill'); pg.click('button.pill')
    pg.wait_for_selector('text=Continue with Google')
    with pg.expect_popup() as pop: pg.click('button:has-text("Continue with Google")')
    po = pop.value; po.wait_for_load_state(); po.click('text=Add new account'); po.click('text=Auto-generate user information'); po.click('button:has-text("Sign in with Google")')
    if name:
        pg.wait_for_selector('text=Pick a name', timeout=20000); pg.fill('input[name=name]', name); pg.click('button:has-text("Save name")')
    return pg
def add_item(pg, name, price='', pri='want', extra=None):
    pg.click('button:has-text("Add an item")'); pg.wait_for_selector('h1:has-text("Add an item")')
    pg.fill('input[name=name]', name)
    if price: pg.fill('input[name=price]', price)
    pg.select_option('select[name=priority]', pri)
    if extra: extra(pg)
    pg.click('button[type=submit]:has-text("Save")'); pg.wait_for_selector('text=Saved.', timeout=15000)
def tile(pg, name): return pg.locator(f'.tile:has(.tname:text-is("{name}"))')
def open_item(pg, name):
    tile(pg, name).locator('.open').click(); pg.wait_for_selector('.sheet')
def close_sheet(pg):
    pg.click('.sheet .sx'); pg.wait_for_selector('.sheet', state='detached')
def raw_list(pg):
    return pg.evaluate("""async () => { const id = new URL(location.href).searchParams.get('l');
      const r = await fetch('http://127.0.0.1:8080/v1/projects/wishlist-service-39517/databases/(default)/documents/lists/' + id, {headers:{Authorization:'Bearer owner'}});
      return await r.json(); }""")

import os; os.makedirs(SHOTS, exist_ok=True)
clear()
try:
  with sync_playwright() as p:
    b = p.chromium.launch()
    # ---------- owner ----------
    O = google(b.new_context(viewport={'width': 390, 'height': 844}), URL, 'mika')
    O.wait_for_selector('text=Create my list'); O.click('text=Create my list'); O.wait_for_selector('.apptitle')
    ok('1 App layout shows the big title', O.locator('.apptitle').count() == 1)
    add_item(O, 'Travel bag', '2400', 'should', lambda pg: (pg.fill('textarea[name=urls]', 'https://www.shopee.co.th/bag'), pg.check('input[name=hl]')))
    add_item(O, 'Laptop bag', '1890', 'must', lambda pg: pg.set_input_files('input[name=pic]', '/tmp/emu/big.jpg'))
    add_item(O, 'Cologne', '2900', 'want', lambda pg: pg.fill('textarea[name=note]', 'blue bottle'))
    add_item(O, 'Hoodie', '1200', 'want', lambda pg: pg.check('input[name=repeat]'))
    add_item(O, 'Gift A', '300', 'want')
    ok('2 five tiles in the grid', O.locator('.tile').count() == 5, O.locator('.tile').count())
    ok('3 sections in priority order', txt(O).index('Must have') < txt(O).index('Need this') < txt(O).index('Want'))
    ok('4 store name on tile', 'Shopee' in tile(O, 'Travel bag').inner_text(), tile(O, 'Travel bag').inner_text())
    ok('5 highlighted tile: class hl + star + Featured tab', tile(O, 'Travel bag').get_attribute('class').find('hl') >= 0 and O.locator('.tabs button:has-text("Featured")').count() == 1)
    ok('6 new badge on new items', O.locator('.newmark').count() == 5)
    ok('7 letter tile for items with no picture', tile(O, 'Cologne').locator('.ph.noimg .none').inner_text() == 'C')
    time.sleep(1)
    ok('8 uploaded picture shows on its tile', (O.evaluate("(() => { const i = [...document.querySelectorAll('.tile')].find(t => t.innerText.includes('Laptop bag')).querySelector('img'); return i ? i.src.length : 0 })()") or 0) > 1000)
    # highlight limit (2 per section, default)
    add_item(O, 'Shoes', '999', 'should', lambda pg: pg.check('input[name=hl]'))
    O.click('button:has-text("Add an item")'); O.wait_for_selector('h1:has-text("Add an item")')
    O.fill('input[name=name]', 'Third hl'); O.select_option('select[name=priority]', 'should'); O.check('input[name=hl]')
    ok('9 hl info shows 2 of 2 used', '2 of 2' in O.inner_text('.hlinfo'), O.inner_text('.hlinfo'))
    O.click('button[type=submit]:has-text("Save")'); O.wait_for_selector('text=already has 2 highlighted')
    ok('10 third highlight in a section is refused', True)
    O.click('text=‹ Back'); O.wait_for_selector('.apptitle')
    # edit keeps hl + added (the bug the rules alone could not catch)
    open_item(O, 'Travel bag'); O.click('.sheet button:has-text("Edit")'); O.wait_for_selector('h1:has-text("Edit item")')
    O.fill('input[name=price]', '2500'); O.click('button[type=submit]:has-text("Save")'); O.wait_for_selector('text=Saved.')
    ok('11 edit keeps highlight + new badge', 'hl' in tile(O, 'Travel bag').get_attribute('class') and tile(O, 'Travel bag').locator('.newmark').count() == 1)
    # owner star: tap ☆ to highlight, tap ★ to remove, limit shows a note
    ok('S1 owner sees a star on every tile', O.locator('.tile > .star').count() == O.locator('.tile').count())
    O.click('[aria-label="Remove highlight from Shoes"]'); O.wait_for_selector('[aria-label="Highlight Shoes"]', timeout=15000)
    ok('S2 tap ★ removes the highlight', 'hl' not in tile(O, 'Shoes').get_attribute('class'))
    O.click('[aria-label="Highlight Shoes"]'); O.wait_for_selector('[aria-label="Remove highlight from Shoes"]', timeout=15000)
    ok('S3 tap ☆ highlights', ' hl' in tile(O, 'Shoes').get_attribute('class'))
    add_item(O, 'Socks', '99', 'should')
    O.click('[aria-label="Highlight Socks"]'); O.wait_for_selector('#toast:not([hidden])')
    ok('S4 over the limit: note shows, nothing saved', 'already has 2' in O.inner_text('#toast') and ' hl' not in tile(O, 'Socks').get_attribute('class'))
    sec = lambda: O.eval_on_selector_all('.grid-list .grid', 'gs => gs.map(g => [...g.querySelectorAll(".tname")].map(t => t.textContent))')
    need = lambda: next(g for g in sec() if 'Socks' in g)
    O.click('[aria-label="Remove highlight from Travel bag"]'); O.wait_for_selector('[aria-label="Highlight Travel bag"]', timeout=15000)
    ok('S6 un-highlighted item drops back to its place', need() == ['Shoes', 'Travel bag', 'Socks'], need())
    O.click('[aria-label="Highlight Socks"]'); O.wait_for_selector('[aria-label="Remove highlight from Socks"]', timeout=15000)
    ok('S7 highlighted item moves to the top of its section', need() == ['Shoes', 'Socks', 'Travel bag'], need())
    O.click('[aria-label="Remove highlight from Socks"]'); O.wait_for_selector('[aria-label="Highlight Socks"]', timeout=15000)
    O.click('[aria-label="Highlight Travel bag"]'); O.wait_for_selector('[aria-label="Remove highlight from Travel bag"]', timeout=15000)
    ok('S8 back to the saved order when both are highlighted', need() == ['Travel bag', 'Shoes', 'Socks'], need())
    # back to the same spot after saving an edit
    O.set_viewport_size({'width': 390, 'height': 500}); time.sleep(.3)
    tile(O, 'Gift A').scroll_into_view_if_needed(); time.sleep(1); y0 = tile(O, 'Gift A').bounding_box()['y']; sy = O.evaluate('scrollY')
    open_item(O, 'Gift A'); O.click('.sheet button:has-text("Edit")'); O.wait_for_selector('h1:has-text("Edit item")')
    O.fill('input[name=price]', '350'); O.click('button[type=submit]:has-text("Save")'); O.wait_for_selector('text=Saved.'); time.sleep(.4)
    y1 = tile(O, 'Gift A').bounding_box()['y']
    ok('S5 after saving an edit, the item is back at the same spot on screen', sy > 200 and abs(y1 - y0) < 12, (y0, y1, sy))
    O.set_viewport_size({'width': 390, 'height': 844}); O.evaluate('scrollTo(0,0)')
    # search
    O.fill('input[name=q]', 'blue'); time.sleep(.3)
    ok('12 search finds by note', O.locator('.tile').count() == 1 and tile(O, 'Cologne').count() == 1, O.locator('.tile').count())
    O.type('input[name=q]', 'x'); time.sleep(.2)
    ok('13 typing keeps focus in the search box', O.evaluate("document.activeElement && document.activeElement.name") == 'q' and O.input_value('input[name=q]') == 'bluex')
    ok('14 no match message', 'No item matches that search.' in txt(O))
    O.fill('input[name=q]', ''); time.sleep(.2)
    # featured tab
    O.click('.tabs button:has-text("Featured")'); time.sleep(.2)
    ok('15 Featured tab shows only highlighted', O.locator('.tile').count() == 2, O.locator('.tile').count())
    O.click('.tabs button:has-text("All")')
    # countdowns: public warning the first time, then pills
    O.click('summary:has-text("List settings")'); O.click('button:has-text("Countdowns")'); O.wait_for_selector('h1:has-text("Countdowns")')
    O.check('.dialog input[type=checkbox] >> nth=0')
    O.fill('input[name=cdl0]', 'my birthday'); O.fill('input[name=cdd0]', '2030-01-05')
    O.click('.dialog button:has-text("Save")'); O.wait_for_selector('text=Countdowns are public')
    ok('16 public warning before the first save', True)
    O.click('button:has-text("OK, save them")'); O.wait_for_selector('text=Countdowns saved.')
    ok('17 countdown pill shows', O.locator('.cd:has-text("days until my birthday")').count() == 1)
    O.click('button:has-text("Countdowns")'); O.wait_for_selector('h1:has-text("Countdowns")')
    O.click('.dialog button:has-text("Add a countdown")'); O.fill('input[name=cdl1]', 'xmas'); O.fill('input[name=cdd1]', '2026-12-25')
    O.click('.dialog button:has-text("Save")'); O.wait_for_function("document.querySelectorAll('.cd').length === 2", timeout=15000)
    ok('18 second save: no warning again, soonest first', O.locator('text=Countdowns are public').count() == 0 and O.locator('.cd').first.inner_text().endswith('xmas'))
    # share (no share sheet in headless Chrome: falls back to copying)
    O.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin='http://localhost:8123')
    O.click('.ownerbar button:has-text("Share list")'); time.sleep(.3)
    link = O.evaluate('navigator.clipboard.readText()')
    ok('19 Share copies the link where no share sheet exists', '?l=' in link, link)
    O.click('button:has-text("Guests can tick without an account")'); time.sleep(1)
    O.screenshot(path=f'{SHOTS}/owner_390.png', full_page=True)
    # ---------- friend bob (name + password) ----------
    cb = b.new_context(viewport={'width': 390, 'height': 844}); B = cb.new_page(); B.on('dialog', lambda d: d.accept())
    B.errors = []; B.on('pageerror', lambda e: B.errors.append(str(e)))
    B.goto(link + '&emu=1'); B.wait_for_selector('.tile')
    ok('20 visitor sees tiles + countdowns, no owner tools', B.locator('.tile').count() == 7 and B.locator('.cd').count() == 2 and B.locator('text=Add an item').count() == 0)
    ok('21 visitor cannot see the highlight controls', B.locator('text=List settings').count() == 0)
    B.click('button.pill'); B.wait_for_selector('.overlay')
    B.click('text=Press here to create new account'); B.fill('input[name=name]', 'bob'); B.fill('input[name=pass]', 'secret1'); B.click('button:has-text("Create account")')
    B.wait_for_selector('text=in its popup', timeout=20000)
    # tick from the tile corner
    B.click('.tile [aria-label="Tick Travel bag"]'); B.wait_for_selector('.tile:has-text("Travel bag") .badge:has-text("you’re buying")', timeout=15000)
    ok('22 bob ticks from the tile', True)
    # tick from the popup
    open_item(B, 'Cologne'); B.click('.sheet button:has-text("I’ll buy this")')
    B.wait_for_selector('.sheet button:has-text("Untick")', timeout=15000)
    ok('24 bob ticks from the popup', True)
    # name switch in the popup
    B.click('.sheet .seg2 button:has-text("bob")'); time.sleep(2)
    close_sheet(B)
    # ---------- owner sees claims ----------
    O.reload(); O.wait_for_selector('.tile')
    ok('25 owner sees claimed badges', O.locator('.badge:has-text("claimed")').count() == 2, O.locator('.badge').all_inner_texts())
    open_item(O, 'Cologne')
    ok('26 owner sees bob (named) in the popup', 'bob is buying this' in O.inner_text('.sheet'))
    close_sheet(O); open_item(O, 'Travel bag')
    ok('27 owner sees someone (not named) for the other', 'Someone is buying this' in O.inner_text('.sheet') and 'bob' not in O.inner_text('.sheet'))
    close_sheet(O)
    # ---------- friend carl (Google) ----------
    C = google(b.new_context(viewport={'width': 390, 'height': 844}), link + '&emu=1', 'carl'); C.wait_for_selector('text=in its popup', timeout=20000)
    ok('28 carl sees Travel bag taken, no tick button for it', C.locator('.tile:has-text("Travel bag") .badge:has-text("taken")').count() == 1 and C.locator('[aria-label="Tick Travel bag"]').count() == 0)
    open_item(C, 'Travel bag')
    ok('29 carl popup says someone is buying, no buy button', 'Someone is buying this' in C.inner_text('.sheet') and C.locator('.sheet button:has-text("I’ll buy this")').count() == 0)
    close_sheet(C)
    ok('30 carl can tick the repeat item Hoodie', C.locator('[aria-label="Tick Hoodie"]').count() == 1)
    # race: both tick Gift A
    B.reload(); B.wait_for_selector('.tile')
    B.click('[aria-label="Tick Gift A"]'); time.sleep(1.5)
    C.click('[aria-label="Tick Gift A"]'); time.sleep(3)
    ok('31 carl cannot take what bob took', 'Someone just ticked that one.' in txt(C), txt(C)[-200:])
    # ---------- guest ----------
    G = b.new_context(viewport={'width': 390, 'height': 844}).new_page(); G.on('dialog', lambda d: d.accept())
    G.goto(link + '&emu=1'); G.wait_for_selector('.tile')
    G.click('[aria-label="Sign in to tick Hoodie"]'); G.wait_for_selector('text=Continue as guest')
    G.fill('input[name=gname]', 'Pim'); G.click('button:has-text("Continue as guest")'); G.wait_for_selector('text=You are a guest', timeout=20000)
    G.click('[aria-label="Tick Hoodie"]'); G.wait_for_selector('.tile:has-text("Hoodie") .badge:has-text("you’re buying")', timeout=15000)
    ok('32 guest ticks from a tile', True)
    # ---------- owner removes a claim ----------
    O.reload(); O.wait_for_selector('.tile'); open_item(O, 'Gift A')
    O.click('.sheet [aria-label="Remove the claim on Gift A"]'); O.wait_for_selector('text=Warning')
    O.check('input[name=sure]'); O.click('button:has-text("Remove the claim")'); O.wait_for_selector('text=was removed', timeout=15000)
    ok('33 owner removed a claim from the popup', O.locator('.tile:has-text("Gift A") .badge:has-text("claimed")').count() == 0)
    close_sheet(O)
    # ---------- owner marks got: confetti + got tab ----------
    open_item(O, 'Shoes'); O.click('.sheet button:has-text("Edit")'); O.wait_for_selector('h1:has-text("Edit item")')
    O.check('input[name=got]'); O.click('button[type=submit]:has-text("Save")'); O.wait_for_selector('text=Saved.')
    time.sleep(.15)
    ok('34 confetti when the owner marks got', O.locator('.confetti').count() == 1)
    ok('35 progress ticks: 1 of 6 filled', O.locator('.ticks i.on').count() == 1 and O.locator('.ticks i').count() == 7)
    # ---------- back to top ----------
    O.evaluate('window.scrollTo(0, 5000)'); O.set_viewport_size({'width': 390, 'height': 400}); O.evaluate('document.body.style.minHeight="4000px"; window.scrollTo(0, 2000)'); time.sleep(.3)
    ok('36 back-to-top shows after scrolling', O.locator('.totop').is_visible())
    O.click('.totop'); time.sleep(1.2)
    ok('37 back-to-top goes to the top', O.evaluate('window.scrollY') < 50, O.evaluate('window.scrollY'))
    O.evaluate('document.body.style.minHeight=""'); O.set_viewport_size({'width': 390, 'height': 844})
    # ---------- 16px boxes at Small text ----------
    O.click('text=Appearance'); O.click('.dialog button:has-text("Small")'); O.click('.dialog button:has-text("Done")')
    O.click('button:has-text("Add an item")'); O.wait_for_selector('h1:has-text("Add an item")')
    sizes = O.eval_on_selector_all('input, select, textarea', 'els => els.filter(e => e.type !== "checkbox" && e.type !== "file").map(e => parseFloat(getComputedStyle(e).fontSize))')
    ok('38 every text box is 16px or more at Small text (no iPhone zoom)', min(sizes) >= 16, sizes)
    O.click('text=‹ Back'); O.click('text=Appearance'); O.click('.dialog button:has-text("Medium")'); O.click('.dialog button:has-text("Done")')
    # ---------- the 8 themes x light/dark keep working; Plain text unchanged ----------
    O.click('text=Appearance'); O.click('.dialog button:has-text("Dark")'); O.click('.dialog button[aria-label="Ocean"]'); O.click('.dialog button:has-text("Done")'); time.sleep(.3)
    acc = O.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()")
    ok('39 theme + dark apply to the new look', acc.lower() == '#7ca6f0', acc)
    O.screenshot(path=f'{SHOTS}/owner_dark_ocean.png', full_page=True)
    O.click('text=Appearance'); O.click('.dialog button:has-text("Plain text")'); O.click('.dialog button:has-text("Done")'); time.sleep(.3)
    ok('40 Plain text: rows, no tiles', O.locator('.row.tx').count() >= 5 and O.locator('.tile').count() == 0, (O.locator('.row.tx').count(), O.locator('.tile').count()))
    B.click('text=Appearance'); B.click('.dialog button:has-text("Plain text")'); B.click('.dialog button:has-text("Done")'); time.sleep(.3)
    B.click('[aria-label="Tick Laptop bag"]'); B.wait_for_selector('.row:has-text("Laptop bag") >> text=You are buying', timeout=15000)
    ok('41 Plain text: a friend can still tick', True)
    O.screenshot(path=f'{SHOTS}/owner_text.png', full_page=True)
    O.click('text=Appearance'); O.click('.dialog button:has-text("App")'); O.click('.dialog button:has-text("Light")'); O.click('.dialog button:has-text("Reset to Rose")'); O.click('.dialog button:has-text("Done")')
    # ---------- three widths ----------
    for w, hgt in [(390, 844), (820, 1180), (1440, 900)]:
        C.set_viewport_size({'width': w, 'height': hgt}); C.reload(); C.wait_for_selector('.tile'); time.sleep(1.2)
        over = C.evaluate('document.documentElement.scrollWidth > innerWidth + 1')
        ok(f'42 {w}px: no sideways scroll', not over)
        C.evaluate("document.querySelectorAll('.tile.rv').forEach(t => t.classList.add('in'))"); time.sleep(.9)
        C.screenshot(path=f'{SHOTS}/friend_{w}.png', full_page=True)
        open_item(C, 'Laptop bag'); time.sleep(.4); C.screenshot(path=f'{SHOTS}/sheet_{w}.png'); close_sheet(C)
    # picture viewer from the popup
    open_item(C, 'Laptop bag'); C.click('.strip img'); C.wait_for_selector('#viewer')
    ok('43 tap a popup picture: full-screen viewer opens', True)
    C.keyboard.press('Escape'); time.sleep(.4)
    ok('44 Esc closes the viewer, popup stays', C.locator('#viewer').count() == 0 and C.locator('.sheet').count() == 1, (C.locator('#viewer').count(), C.locator('.sheet').count()))
    C.keyboard.press('Escape'); time.sleep(.3)
    ok('45 Esc closes the popup', C.locator('.sheet').count() == 0)
    errs = O.errors + B.errors + C.errors
    ok('46 no page errors', not errs, errs[:3])
    b.close()
finally:
    n = sum(1 for _, x in res if x); print(f'UI_V3 {n}/{len(res)} pass')
