// 비교 기준: AI 없이 코드 후보만(대상은 항목 제목) 썼을 때
import fs from 'fs'; import * as C from '../core.js';
fs.mkdirSync(process.argv[3] || 'pred_regex', { recursive: true });
for (const f of fs.readdirSync(process.argv[2] || 'notices').sort()) {
  const s = C.splitSentences(fs.readFileSync((process.argv[2] || 'notices') + '/' + f, 'utf8'));
  const reqs = C.blocks(s).flatMap(b => C.hints(b).map(h => ({ ...h, target: b[0].text.slice(0, 30) })));
  fs.writeFileSync((process.argv[3] || 'pred_regex') + '/' + f.replace('.txt', '.json'), JSON.stringify(reqs));
}
