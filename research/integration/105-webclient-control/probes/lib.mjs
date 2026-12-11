// Пробы вебклиента VMS для research/integration/105-webclient-control.md.
// Стенд https://axxonnet.test, домен 3 (ключ 3_0_rbltaf). Токен облака берётся при запуске через
// временную страницу стенда dev-login.html; в файлах токенов нет. puppeteer-core — со стенда.
import puppeteer from '/home/slava/Work/stand/ui-check/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
export const B = 'https://axxonnet.test';
export const WCB = B + '/arpserver/3_0_rbltaf/webclient/';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function launch(w = 1400, h = 800) {
  return puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--ignore-certificate-errors', '--no-first-run', '--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: w, height: h } });
}
export async function token(browser) {
  const p = await browser.newPage();
  await p.goto(B + '/dev-login.html?to=' + encodeURIComponent('/dev-login.html#done'), { waitUntil: 'networkidle0' });
  await sleep(1500);
  const t = await p.evaluate(() => localStorage.getItem('accessToken'));
  await p.close();
  return t;
}
export const ap = n => `hosts/NAS/DeviceIpint.${n}/SourceEndpoint.video:0:0`;
/** State of each cell: title, time, classes, video element facts. */
export const cellsIn = doc => [...doc.querySelectorAll('[data-testid="wc_layout_cells_panel-cell_item"]')].map(c => {
  const r = c.getBoundingClientRect();
  const vc = c.querySelector('[data-testid="wc_layout_cells_panel-videocell"]') || c;
  const cls = [...c.querySelectorAll('[class*="VideoCell--"]')].flatMap(e => [...e.classList].filter(x => x.startsWith('VideoCell--'))).join(' ');
  const v = c.querySelector('video'); const cv = c.querySelector('canvas'); const img = c.querySelector('img');
  return { title: c.querySelector('[data-testid="at-camera-title"]')?.textContent, time: c.querySelector('[data-testid="at-camera-time"]')?.textContent,
    size: Math.round(r.width) + 'x' + Math.round(r.height), cls,
    video: v ? { w: v.videoWidth, h: v.videoHeight, t: +v.currentTime.toFixed(2), paused: v.paused, rs: v.readyState } : null,
    canvas: cv ? cv.width + 'x' + cv.height : null, img: img ? (img.naturalWidth + 'x' + img.naturalHeight) : null,
    text: vc.innerText.replace(/\s+/g, ' ').slice(0, 120) };
});
