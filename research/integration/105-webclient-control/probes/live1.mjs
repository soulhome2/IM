import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1000, 600); const tok = await token(b);
for (const cams of [[4], [1], [4, 1]]) {
  const p = await b.newPage();
  const logs = []; p.on('pageerror', e => logs.push('pageerror ' + (e.stack || e.message).slice(0, 300)));
  p.on('console', m => { if (m.type() === 'error' && !/manifest|404|401/.test(m.text())) logs.push('console ' + m.text().slice(0, 200)); });
  await p.evaluateOnNewDocument(() => { const a = MediaSource.prototype.addSourceBuffer; MediaSource.prototype.addSourceBuffer = function (m) { console.log('MSE ' + m); return a.call(this, m); }; });
  p.on('console', m => { if (m.text().startsWith('MSE')) logs.push(m.text()); });
  await p.goto(WCB + `?cams=${cams.map(ap).join(',')}&mode=live&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  await sleep(15000);
  console.log('cams', cams, (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title}|${c.cls}|video ${JSON.stringify(c.video)}|cv ${c.canvas}|img ${c.img}|${c.text.slice(-30)}`));
  console.log([...new Set(logs)].slice(0, 8).join('\n'));
  await p.screenshot({ path: `live1-${cams.join('')}.png` });
  await p.close();
}
await b.close();
