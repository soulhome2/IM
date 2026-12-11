import { launch, token, WCB, sleep, ap } from './lib.mjs';
const b = await launch(490, 320); const tok = await token(b);
const p = await b.newPage();
await p.goto(WCB + 'manifest/manifest.json', { waitUntil: 'domcontentloaded' }).catch(() => {});
await p.evaluate(() => { const v = JSON.parse(localStorage.getItem('preferences') || '{}'); v.timelinePosition = 'horizontal'; localStorage.setItem('preferences', JSON.stringify(v)); });
// Hide what IM hides, to see what the operator sees.
const trim = () => p.evaluate(() => {
  const cells = document.querySelector('[data-testid="wc_layout_cells_panel-cell_item"]'); if (!cells) return;
  for (const s of ['[data-testid="wc_top_panel-live_button"]', '[data-testid="wc_side_panel"]', '[data-testid="wc_hardware_panel-expand_button"]']) {
    let e = document.querySelector(s); if (!e) continue; while (e.parentElement && !e.parentElement.contains(cells)) e = e.parentElement; e.style.display = 'none'; }
});
for (const [w, h, cams, mode] of [[490, 320, [1, 4], 'arch'], [490, 320, [1], 'arch'], [490, 420, [1], 'arch'], [740, 520, [1], 'arch'], [490, 320, [1, 4], 'live']]) {
  await p.setViewport({ width: w, height: h });
  await p.goto(WCB + `?cams=${cams.map(ap).join(',')}&mode=${mode}${mode === 'arch' ? '&time=20261211T090140' : ''}&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  await sleep(11000); await trim(); await sleep(800);
  const tl = await p.evaluate(() => { const e = document.querySelector('#at-archive-controls'); let c = e; while (c && c.getBoundingClientRect().width < innerWidth * 0.9) c = c.parentElement; const r = c?.getBoundingClientRect(); return r ? `${Math.round(r.height)}px высота полосы из ${innerHeight}` : 'нет'; });
  const f = `cmp-${w}x${h}-${cams.join('')}-${mode}.png`; await p.screenshot({ path: f }); console.log(f, tl);
}
await b.close();
