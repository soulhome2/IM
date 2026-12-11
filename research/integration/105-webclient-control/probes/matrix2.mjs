import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1000, 600); const tok = await token(b);
const cases = [['arch','20261211T090140'],['arch','20261211T090140'],['arch','20261211T083000'],['arch','20261211T083000'],['arch','20261211T070000'],['live',null],['live',null]];
for (const [mode, time] of cases) {
  const p = await b.newPage();
  const net = []; p.on('response', r => { if (r.status() >= 400) net.push(r.status() + ' ' + r.url().replace(/authToken=[^&]+/, '').slice(0, 90)); });
  p.on('requestfailed', r => net.push('FAILED ' + r.url().slice(0, 90) + ' ' + r.failure()?.errorText));
  const q = `cams=${ap(4)},${ap(1)}&mode=${mode}` + (time ? `&time=${time}` : '');
  const t0 = Date.now();
  await p.goto(WCB + '?' + q + '&authToken=' + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
  const row = { mode, time };
  for (const at of [5, 15, 40]) {
    if (mode === 'arch' && at === 40) break;
    await sleep(at * 1000 - (Date.now() - t0));
    row['t' + at] = (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title}|${c.time || '-'}|${c.cls.replace(/VideoCell--/g, '').replace('active ', '')}|${c.text.replace(c.title||'', '').trim().slice(0,40)}`);
  }
  if (mode === 'live') row.net = [...new Set(net)].filter(x => !/manifest|sw\.js|404/.test(x)).slice(0, 6);
  await p.screenshot({ path: `m2-${mode}-${time ?? 'live'}.png` });
  console.log(JSON.stringify(row));
  await p.close();
}
await b.close();
