// 정확도 측정 실행기: 로컬 서버로 앱을 띄우고 공고마다 window.__extract(또는 FN=__extractLLMOnly)를 불러 예측 JSON을 저장한다.
// 사용: SVC=저장소폴더 node eval/run_browser.cjs <모델id> <notices폴더> <출력폴더>  (playwright 필요: npm i playwright, Chrome WebGPU)
const { chromium } = require(process.env.PW || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.env.SVC; const [model, nd, od] = process.argv.slice(2); fs.mkdirSync(od, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript' };
const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); r.end(d); }); }).listen(8767);
(async () => {
  const ctx = await chromium.launchPersistentContext(process.env.PROFILE || 'chrome-profile', { headless: false, executablePath: process.env.CHROME || '/opt/google/chrome/chrome', args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=vulkan', '--ignore-gpu-blocklist'] });
  const page = await ctx.newPage(); page.on('pageerror', e => console.log('PAGEERR', e.message));
  await page.goto('http://localhost:8767/index.html');
  if (model.startsWith('api:')) { await page.check('input[value=api]'); await page.fill('#apiModel', model.slice(4)); } else await page.selectOption('#model', model);
  for (const f of fs.readdirSync(nd).filter(f => f.endsWith('.txt')).sort()) {
    const t0 = Date.now();
    try { const reqs = await page.evaluate(([fn, n]) => window[fn](n), [process.env.FN || '__extract', fs.readFileSync(path.join(nd, f), 'utf8')]); fs.writeFileSync(path.join(od, f.replace('.txt', '.json')), JSON.stringify(reqs, null, 1)); const st = await page.evaluate(() => window.__stats || null); if (st) fs.appendFileSync(path.join(od, '_stats.jsonl'), JSON.stringify({ notice: f, ...st }) + '\n'); console.log(f, reqs.length, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }
    catch (e) { console.log(f, 'ERR', e.message.slice(0, 200)); }
  }
  await ctx.close(); srv.close();
})();
