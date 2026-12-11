import { launch, token, WCB, sleep, ap, cellsIn } from './lib.mjs';
const b = await launch(1400, 800); const tok = await token(b);
const p = await b.newPage();
await p.goto(WCB + `?cams=${ap(1)},${ap(4)}&mode=arch&time=20261211T090140&authToken=` + encodeURIComponent(tok), { waitUntil: 'domcontentloaded' });
await sleep(12000);
const cells = async () => (await p.evaluate(`(${cellsIn})(document)`)).map(c => `${c.title} ${c.time || '-'} ${c.cls.replace(/VideoCell--/g,'').replace('active ','')}`).join(' ; ');
const cursor = () => p.evaluate(() => [...document.querySelectorAll('[id^="at-archive-control"]')].map(e => e.id).join(','));
console.log('ids', await cursor());
console.log('t0', await cells());
await p.click('#at-archive-control-play-pause').catch(async () => { console.log('no play id'); });
for (const s of [3, 6, 10]) { await sleep(3500); console.log('t+' + s, await cells()); }
await p.screenshot({ path: 'sync.png' });
await b.close();
