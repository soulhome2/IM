import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1400, 800); const tok = await token(b);
const run = async (mode, tries) => {
  const p = await b.newPage();
  await p.goto(WCB + `?cams=${ap(1)},${ap(4)}&mode=${mode}${mode === 'arch' ? '&time=20261211T090140' : ''}&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  await sleep(12000);
  const cells = async () => (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title} ${c.size} ${c.time || '-'}`).join(' ; ');
  const btns = () => p.evaluate(() => [...document.querySelectorAll('[data-testid$="_button"][data-testid^="wc_top_panel-"]')].filter(e => e.getBoundingClientRect().width > 0).map(e => e.dataset.testid.replace('wc_top_panel-', '').replace('_button', '')).join(','));
  console.log(mode, 'start:', await cells(), '| buttons', await btns());
  for (const t of tries) {
    const box = (await p.$$('[data-testid="wc_layout_cells_panel-videocell"]'))[1]?.boundingBox ? await (await p.$$('[data-testid="wc_layout_cells_panel-videocell"]'))[1].boundingBox() : null;
    if (box) { await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 2 }); await sleep(1500); }
    console.log('  expanded:', await cells(), '| buttons', await btns());
    await p.click(`[data-testid="wc_top_panel-${t}"]`).catch(e => console.log('  no', t)); await sleep(2500);
    console.log('  after', t, ':', await cells());
  }
  await p.close();
};
await run('arch', ['archive_single_camera_button', 'archive_multi_camera_button', 'live_button']);
await run('live', ['live_button', 'archive_multi_camera_button']);
await b.close();
