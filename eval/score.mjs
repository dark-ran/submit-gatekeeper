// 사용: node score.mjs <예측폴더>  — gold/와 비교해 요건 재현율·정밀도를 낸다(마감·기타는 제외).
import fs from 'fs'; import path from 'path';
import * as C from '../core.js';
import { fileURLToPath } from 'url'; const here = path.dirname(fileURLToPath(import.meta.url)), pd = process.argv[2], GD = process.argv[3] || 'gold';
const SKIP = new Set(['deadline', 'other']);
const fmts = r => new Set((r.formats || []).map(f => f.toLowerCase().replace('.', '').replace(/(ppt|doc|hwp|xls)x$/, '$1').replace('jpeg', 'jpg')));
const num = (v, k, u) => v == null || v === '' ? null : k === 'duration' ? C.toSeconds(+v, u || '분') : k === 'file_size' ? C.toBytes(+v, u) : +v;
function same(g, p) {
  if (g.kind !== p.kind) return false;
  switch (g.kind) {
    case 'page_count': case 'char_count': case 'duration': case 'file_size':
      return num(g.min, g.kind, g.unit) === num(p.min, p.kind, p.unit) && num(g.max, g.kind, g.unit) === num(p.max, p.kind, p.unit);
    case 'file_format': { const a = fmts(g), b = fmts(p); return [...a].some(x => b.has(x)); }
    case 'file_name': return C.bigram(C.norm(g.pattern), C.norm(p.pattern || '')) >= 0.8;
    case 'resolution': return [].concat(g.value).some(v => String(v).match(/\d+/g)?.join() === String(p.value || '').match(/\d+/g)?.join());
    case 'bundle': case 'required_sections': {
      const hit = (g.items || []).filter(i => (p.items || []).some(j => C.bigram(C.norm(i), C.norm(j)) >= 0.6)).length;
      return hit / Math.max(1, (g.items || []).length) >= 0.6;
    }
    default: return true;
  }
}
// 대상까지 맞음: 값이 맞은 요건 가운데 적용 대상 이름도 정답과 겹치는 것(글자쌍 유사도 0.5 이상 또는 한쪽이 다른 쪽을 포함)
const sameTarget = (g, p) => { const a = C.norm(g.target || ''), b = C.norm(p.target || ''); return !!a && !!b && (a.includes(b) || b.includes(a) || C.bigram(a, b) >= 0.5); };
let G = 0, P = 0, TP = 0, TT = 0; const rows = [];
for (const f of fs.readdirSync(path.join(here, GD)).filter(f => f.endsWith('.json')).sort()) {
  const gold = JSON.parse(fs.readFileSync(path.join(here, GD, f)));
  const predF = path.join(pd, f); const pred = fs.existsSync(predF) ? JSON.parse(fs.readFileSync(predF)).filter(r => !SKIP.has(r.kind)) : [];
  const used = new Set(); let tp = 0; const miss = [];
  for (const g of gold) {
    const cand = pred.map((p, i) => ({ p, i })).filter(x => !used.has(x.i) && same(g, x.p)).sort((a, b) => C.bigram(C.norm(b.p.target), C.norm(g.target)) - C.bigram(C.norm(a.p.target), C.norm(g.target)));
    if (cand.length) { used.add(cand[0].i); tp++; if (sameTarget(g, cand[0].p)) TT++; } else miss.push(`${g.kind}:${g.target}`);
  }
  const extra = pred.filter((_, i) => !used.has(i)).map(p => `${p.kind}:${p.target}`);
  G += gold.length; P += pred.length; TP += tp;
  rows.push(`${f}\t정답 ${gold.length}\t예측 ${pred.length}\t맞음 ${tp}\t놓침 [${miss.join(', ')}]\t더함 [${extra.join(', ')}]`);
}
console.log(rows.join('\n'));
console.log(`\n합계: 정답 ${G} · 예측 ${P} · 맞음 ${TP} · 재현율 ${(100 * TP / G).toFixed(1)}% · 정밀도 ${(100 * TP / Math.max(1, P)).toFixed(1)}% · 대상까지 맞음 ${TT}/${TP}`);
