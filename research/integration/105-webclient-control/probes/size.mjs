import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1000, 600); const tok = await token(b);
for (const [cams, w, h] of [[[4], 500, 350], [[4], 1400, 900], [[4, 1], 1900, 1000], [[4, 1], 700, 400]]) {
  const p = await b.newPage(); await p.setViewport({ width: w, height: h });
  await p.evaluateOnNewDocument(() => { const a = MediaSource.prototype.addSourceBuffer; MediaSource.prototype.addSourceBuffer = function (m) { console.log('MSE ' + m); return a.call(this, m); }; });
  const mse = []; p.on('console', m => { if (m.text().startsWith('MSE')) mse.push(m.text()); });
  await p.goto(WCB + `?cams=${cams.map(ap).join(',')}&mode=live&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  await sleep(14000);
  console.log(cams, `${w}x${h}`, (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title} ${c.size}|${c.cls.replace(/VideoCell--/g,'')}|vid ${c.video ? c.video.w + 'x' + c.video.h + ' rs' + c.video.rs : '-'}|${c.text.slice(-26)}`), mse);
  await p.close();
}
await b.close();
