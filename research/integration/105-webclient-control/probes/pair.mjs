import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1000, 600); const tok = await token(b);
const cases = [[[4, 1], 'live', null], [[1, 4], 'live', null], [[4, 1], 'live', null], [[4], 'arch', '20261211T083000'], [[4], 'arch', '20261211T090140'], [[4, 1], 'arch', '20261211T084700']];
for (const [cams, mode, time] of cases) {
  const p = await b.newPage(); await p.setViewport({ width: 1900, height: 1000 });
  await p.evaluateOnNewDocument(() => { const a = MediaSource.prototype.addSourceBuffer; MediaSource.prototype.addSourceBuffer = function (m) { console.log('MSE ' + m); return a.call(this, m); }; });
  let mse = 0; p.on('console', m => { if (m.text().startsWith('MSE')) mse++; });
  await p.goto(WCB + `?cams=${cams.map(ap).join(',')}&mode=${mode}${time ? '&time=' + time : ''}&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  await sleep(14000);
  console.log(cams, mode, time, (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title}|${c.time || '-'}|${c.cls.replace(/VideoCell--/g,'').replace('active ','')}|vid ${c.video ? c.video.w + 'x' + c.video.h + ' rs' + c.video.rs : '-'}|img ${c.img}`), 'MSE', mse);
  await p.screenshot({ path: `pair-${cams.join('')}-${mode}-${time ?? ''}.png` });
  await p.close();
}
await b.close();
