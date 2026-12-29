// 제출 문지기 - 판정 핵심(브라우저·node 공용). 측정·대조는 모두 이 코드가 하고, LLM은 공지 해석과 의미 판정만 맡는다.
export const KINDS = {
  file_format: '파일 형식', file_name: '파일 이름', page_count: '쪽수', duration: '영상 길이', file_size: '파일 용량',
  char_count: '글자 수', bundle: '묶음 구성', required_sections: '필수 항목', resolution: '해상도', no_secrets: '민감정보 금지', deadline: '마감', other: '그 밖의 요건'
};

export const norm = s => (s || '').replace(/\s+/g, '').replace(/[“”"'‘’「」『』]/g, '');

// 1) 공지를 문장 단위로 나누고, 요건이 들어 있을 법한 문장(숫자+단위, 파일 형식, 파일명 등)을 고른다.
const CUE = /(\d+\s*(쪽|페이지|매|장|p\b|MB|GB|KB|분|초|자|글자|pt|포인트|px)|PDF|HWPX?|DOCX?|PPTX?|MP4|MOV|ZIP|JPG|PNG|파일\s*명|파일명|파일이름|제목|형식|용량|분량|이내|이상|이하|내외|해상도|압축|첨부|포함|목차|항목|구성|마감|까지)/i;
// 웹페이지에서 복사한 공지는 "③ / AI 서비스 소개자료 / PPT 또는 PDF" 처럼 한 문장이 여러 줄로 끊긴다. 짧은 줄·기호 줄·콜론 끝 줄은 다음 줄과 합친다.
export function splitSentences(text) {
  const lines = (text || '').split(/\r?\n/).map(l => l.trim());
  const out = []; let buf = '', start = 0;
  const flush = () => { if (buf) out.push({ line: start, text: buf }); buf = ''; };
  lines.forEach((l, i) => {
    if (!l) return flush();
    if (START.test(l)) flush(); // 새 항목 번호·기호로 시작하면 앞 문장과 끊는다
    if (!buf) start = i + 1;
    buf = buf ? buf + ' ' + l : l;
    const short = l.length <= 12 && !/[.다요]$/.test(l), joiner = /[:：·,\-–(]$|^[①-⑳○※\-•▶■□◦]$/.test(l);
    if (!(short || joiner) || buf.length > 160) flush();
  });
  flush();
  return out.map((s, i) => ({ ...s, id: i + 1, cue: CUE.test(s.text), isHead: HEAD.test(s.text) && !FILELINE.test(s.text) }));
}
const FILELINE = /\.[a-z][a-z0-9]{1,3}(\s*\(.*\))?$/i;
// 항목 제목부터 다음 제목 전까지를 한 덩어리로(목록형 요건 — 묶음 파일 목록·필수 목차 — 을 함께 보게). 단서·목록이 없는 덩어리는 뺀다.
export function blocks(sents, maxChars = 900) {
  const out = []; let cur = [];
  const push = () => { if (cur.length) out.push(cur); cur = []; };
  for (const s of sents) {
    if (s.isHead || cur.reduce((a, x) => a + x.text.length, 0) + s.text.length > maxChars) push();
    cur.push(s);
  }
  push();
  return out.filter(b => b.some(s => s.cue) || b.filter(s => /^[-–•]\s?|^[①-⑳]/.test(s.text)).length >= 3);
}
const START = /^([①-⑳○※•▶■□◦]|\d+\.\s|\[|[-–]\s)/, HEAD = /^([①-⑳]|\d+\.\s|\[[^\]]+\])/;
// 비교용: 글자·숫자만 남긴다(괄호·쉼표·물결표를 AI가 빼먹거나 더해도 같은 문장으로 본다).
export const bare = s => (s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

// 2) LLM이 낸 요건을 공지 원문과 대조한다. 틀리면 이유를 돌려주고 LLM이 다시 낸다.
const NUM = s => (String(s).replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || []).map(Number);
const FMT_ALIAS = { hwp: /한글|hwp/i, hwpx: /한글|hwp/i, docx: /워드|word|doc/i, doc: /워드|word|doc/i, pptx: /파워포인트|ppt/i, ppt: /파워포인트|ppt/i };
export function validateRequirement(r, noticeText) {
  const errs = [];
  if (!KINDS[r.kind]) errs.push(`kind "${r.kind}"는 없는 종류입니다. ${Object.keys(KINDS).join(', ')} 중 하나`);
  if (!r.quote || bare(r.quote).length < 2 || !bare(noticeText).includes(bare(r.quote))) errs.push('quote가 공지 원문에 글자 그대로 없습니다. 원문 문장을 그대로 옮기세요');
  let qn = NUM(r.quote);
  if (r.kind === 'duration') qn = [...qn, ...qn.map(n => n * 60), ...qn.map(n => n * 3600)]; // "3분~5분"은 초로 바꿔 둔다
  for (const k of ['min', 'max']) if (r[k] != null && r[k] !== '' && !qn.includes(Number(r[k]))) errs.push(`${k}=${r[k]}가 인용문 속 숫자 ${JSON.stringify(qn)}에 없습니다`);
  if (['page_count', 'duration', 'file_size', 'char_count'].includes(r.kind) && r.min == null && r.max == null) errs.push('min 또는 max 숫자가 필요합니다');
  const UNIT = { page_count: /쪽|페이지|매|장|p|页/i, duration: /분|초|시간|分钟|秒/, file_size: /[KMG]B|메가|기가/i, char_count: /자/, resolution: /\d{3,4}\s*[x×*X]\s*\d{3,4}|FHD|HD|4K|\d{3,4}p/i };
  if (UNIT[r.kind] && r.quote && !UNIT[r.kind].test(r.quote)) errs.push(`${KINDS[r.kind]} 요건인데 인용문에 그 단위가 없습니다. kind를 다시 고르세요`);
  if (r.kind === 'duration' && r.unit && !['초', '분', '시간', '分钟', '秒'].includes(r.unit)) errs.push('duration의 unit은 초·분·시간');
  if (r.kind === 'file_size' && r.unit && !/^(KB|MB|GB)$/i.test(r.unit)) errs.push('file_size의 unit은 KB·MB·GB');
  if (r.kind === 'file_format' && !(r.formats || []).length) errs.push('formats 배열(예: ["pdf"])이 필요합니다');
  if (r.kind === 'file_format' && (r.formats || []).some(f => !EXTS.includes(String(f).toLowerCase().replace('.', '')))) errs.push(`formats에는 확장자만 씁니다(${EXTS.slice(0, 12).join(', ')} 등)`);
  if (r.kind === 'file_format') for (const f of r.formats || []) { const e = String(f).toLowerCase().replace('.', ''); if (!norm(r.quote).toLowerCase().includes(e.replace(/(ppt|doc|hwp|xls)x$/, '$1')) && !FMT_ALIAS[e]?.test(r.quote)) errs.push(`형식 ${f}가 인용문에 없습니다`); }
  if (r.kind === 'file_name' && !r.pattern) errs.push('pattern(공지에 적힌 파일명 예시 그대로)이 필요합니다');
  if (r.kind === 'file_name' && r.pattern && !bare(noticeText).includes(bare(r.pattern))) errs.push('pattern이 공지에 글자 그대로 없습니다');
  if (['bundle', 'required_sections'].includes(r.kind) && !(r.items || []).length) errs.push('items 배열이 필요합니다');
  return errs;
}

// 3) "내외"는 ±20%를 허용 범위로 본다(공지 표현을 그대로 보여 주고 경고로 판정).
export function rangeOf(r) {
  const soft = /내외|정도|안팎|권장/.test(r.quote || '');
  return { min: r.min != null && r.min !== '' ? Number(r.min) : null, max: r.max != null && r.max !== '' ? Number(r.max) : null, soft };
}

export function toSeconds(v, unit) { return /분|分/.test(unit) ? v * 60 : unit === '시간' ? v * 3600 : v; }
export function toBytes(v, unit) { const u = (unit || 'MB').toUpperCase(); return v * (u === 'GB' ? 1024 ** 3 : u === 'KB' ? 1024 : 1024 ** 2); }

// 4) 파일명 예시("AI공모전_작품명_참가자명.zip")를 규칙으로 바꾼다: 고정 글자는 그대로, 자리표시(작품명·성명 등)는 아무 글자.
const PLACE = /(작품명|참가자명|성명|이름|팀명|학번|학과|소속|제목|과제명|대표자명|대표자|아이디어명|기관명|학교명|날짜|연월일|YYYYMMDD|OOO|○○○?|○○|ㅇㅇ|XXX|xxx|홍길동)/g;
export function nameRule(pattern) {
  const p = pattern.trim().replace(/\s+/g, '');
  const parts = p.split(PLACE);
  const re = parts.map((s, i) => (i % 2 ? '(.+?)' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
  return { regex: new RegExp('^' + re + '$', 'i'), fixed: parts.filter((_, i) => i % 2 === 0).join(''), slots: parts.filter((_, i) => i % 2) };
}
export function checkName(fileName, pattern) {
  const { regex, slots } = nameRule(pattern);
  const n = fileName.replace(/\s+/g, '');
  const m = n.match(regex);
  if (m) return { ok: true, detail: slots.map((s, i) => `${s}=${m[i + 1]}`).join(', ') };
  const ext = pattern.split('.').pop().toLowerCase(), fext = fileName.split('.').pop().toLowerCase();
  const why = ext !== fext && pattern.includes('.') ? `확장자가 .${fext}입니다(.${ext} 필요)` : `"${pattern}" 꼴과 다릅니다(구분 기호·고정 글자 확인)`;
  return { ok: false, detail: why };
}

// 5) 요건이 어느 파일에 해당하는지: 요건의 target 낱말·형식과 파일 이름·형식으로 고른다.
const KIND_EXT = { page_count: ['pdf', 'docx', 'pptx', 'hwpx'], duration: ['mp4', 'mov', 'webm', 'avi', 'mkv'], resolution: ['mp4', 'mov', 'webm', 'jpg', 'jpeg', 'png'], char_count: ['pdf', 'docx', 'hwpx', 'txt', 'md'], required_sections: ['pdf', 'docx', 'hwpx', 'pptx', 'txt', 'md'] };
const WORD_EXT = [[/영상|동영상|비디오|mp4|시연/i, ['mp4', 'mov', 'webm', 'avi', 'mkv']], [/pdf/i, ['pdf']], [/ppt|발표/i, ['pptx', 'pdf']], [/zip|압축/i, ['zip']], [/이미지|사진|jpg|png/i, ['jpg', 'jpeg', 'png']], [/hwp|한글/i, ['hwp', 'hwpx']], [/docx|워드/i, ['docx']]];
export function candidatesFor(r, files) {
  if (/^제출물 전체|접수|제출\s*방법|참가\s*방법|응모\s*방법|제출\s*서류|제출물$/.test(r.target || '')) { const top = files.filter(f => !f.isDir && f.depth === Math.min(...files.map(x => x.depth))); if (['file_format', 'file_size', 'file_name'].includes(r.kind)) return top; return files.filter(f => !f.isDir && (KIND_EXT[r.kind] || []).includes(f.ext)); }
  let exts = KIND_EXT[r.kind] || null;
  for (const [re, ex] of WORD_EXT) if (re.test(r.target || '')) { exts = exts ? exts.filter(e => ex.includes(e)) : ex; if (!exts.length) exts = ex; break; }
  if (r.kind === 'file_name' && r.pattern) exts = [extOf(r.pattern)].filter(Boolean);
  if (r.kind === 'file_format') exts = null;
  let c = files.filter(f => !f.isDir && (!exts || !exts.length || exts.includes(f.ext)));
  if (r.kind === 'file_name') { const d = Math.min(...c.map(f => f.depth)); return c.filter(f => f.depth === d); }
  // 요건 대상 이름과 파일 이름이 겹치는 글자 수로 고른다(가장 많이 겹치는 파일들).
  const words = (r.target || '').split(/[\s,·/()]+/).map(norm).filter(w => w.length >= 2 && !/^(파일|자료|제출|형식|제출물)$/.test(w));
  const score = f => { const n = norm(f.name); return words.reduce((a, w) => a + (n.includes(w) ? w.length : 0), 0) + (n.includes(norm(r.target || '#')) ? 10 : 0); };
  const best = Math.max(0, ...c.map(score));
  if (best > 0) return c.filter(f => score(f) === best);
  // 이름이 안 겹치면: 형식·용량·이름 요건은 맨 바깥(올린) 파일에, 나머지는 후보가 하나일 때만 적용.
  if (['file_format', 'file_size'].includes(r.kind)) { const d = Math.min(...c.map(f => f.depth)); return c.filter(f => f.depth === d); }
  return words.length && c.length > 1 ? [] : c;
}

// 묶음 구성: 공지가 적은 파일 목록과 실제 파일 이름을 맞춘다(① 같은 번호·괄호 설명은 빼고 비교).
export function bigram(a, b) {
  const g = s => { const o = []; for (let i = 0; i < s.length - 1; i++) o.push(s.slice(i, i + 2)); return o; };
  const A = g(a), B = g(b); if (!A.length || !B.length) return a === b ? 1 : 0;
  let hit = 0; const pool = [...B]; for (const x of A) { const k = pool.indexOf(x); if (k >= 0) { hit++; pool.splice(k, 1); } }
  return 2 * hit / (A.length + B.length);
}
export function matchBundle(items, files) {
  return items.map(it => {
    const clean = it.replace(/\(.*?\)/g, '').replace(/^[①-⑳\d.)\s]+/, '').trim();
    const e = extOf(clean), stem = bare(clean.replace(/\.[a-z0-9]+$/i, ''));
    let best = null, bs = 0;
    for (const f of files) {
      if (e && f.ext !== e) continue;
      const fs = bare(f.name.replace(/\.[a-z0-9]+$/i, ''));
      const sc = Math.max(bigram(stem, fs), fs.includes(stem) || stem.includes(fs) ? 0.9 : 0, ...clean.replace(/\.[a-z0-9]+$/i, '').split('/').map(bare).map(p => fs.includes(p) && p.length >= 3 ? 0.7 : 0));
      if (sc > bs) { bs = sc; best = f; }
    }
    return { item: it, file: bs >= 0.5 ? best : null, score: +bs.toFixed(2), exact: best && bs >= 0.99 };
  });
}

// 6) 판정: 측정값과 요건을 비교해 통과/위반/주의/확인 못 함.
export function judge(r, m) {
  if (!m || m.error) return { verdict: '확인 못 함', detail: m?.error || '측정할 파일이 없습니다' };
  const { min, max, soft } = rangeOf(r);
  const cmp = (val, show) => {
    const lo = min != null ? (soft ? min * 0.8 : min) : null, hi = max != null ? (soft ? max * 1.2 : max) : null;
    if ((lo != null && val < lo) || (hi != null && val > hi)) return { verdict: '위반', detail: show };
    if (soft && ((min != null && val < min) || (max != null && val > max))) return { verdict: '주의', detail: show + ' (공지의 "내외" 범위 밖이지만 ±20% 안)' };
    return { verdict: '통과', detail: show };
  };
  switch (r.kind) {
    case 'page_count': return m.pages == null ? { verdict: '확인 못 함', detail: m.note || '쪽수를 읽지 못했습니다' } : cmp(m.pages, `${m.pages}쪽`);
    case 'char_count': return m.chars == null ? { verdict: '확인 못 함', detail: '글자를 읽지 못했습니다' } : cmp(m.chars, `${m.chars.toLocaleString()}자(공백 포함)`);
    case 'duration': {
      if (m.seconds == null) return { verdict: '확인 못 함', detail: '영상 길이를 읽지 못했습니다' };
      const u = r.unit || '분'; const v = m.seconds;
      const rr = { ...r, min: r.min != null && r.min !== '' ? toSeconds(+r.min, u) : null, max: r.max != null && r.max !== '' ? toSeconds(+r.max, u) : null };
      return judge.call(null, { ...rr, kind: '_sec' }, { v });
    }
    case '_sec': { const s = m.v; const mm = Math.floor(s / 60), ss = Math.round(s % 60); return cmp(s, `${mm}분 ${ss}초`); }
    case 'file_size': {
      const u = r.unit || 'MB'; const b = m.bytes;
      const lim = r.max != null ? toBytes(+r.max, u) : null;
      const show = b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)}MB` : `${(b / 1024).toFixed(0)}KB`;
      return lim != null && b > lim ? { verdict: '위반', detail: show } : { verdict: '통과', detail: show };
    }
    case 'file_format': { const ok = (r.formats || []).map(f => f.toLowerCase().replace('.', '')).some(f => m.ext === f || m.ext === f + 'x' || (f === 'jpg' && m.ext === 'jpeg')); return { verdict: ok ? '통과' : '위반', detail: `.${m.ext}` }; }
    case 'file_name': { const c = checkName(m.name, r.pattern); return { verdict: c.ok ? '통과' : '위반', detail: `${m.name} — ${c.detail}` }; }
    case 'resolution': {
      if (!m.width) return { verdict: '확인 못 함', detail: '해상도를 읽지 못했습니다' };
      const [w, h] = (String(r.value || '').match(/(\d{3,5})\s*[x×*]\s*(\d{3,5})/) || []).slice(1).map(Number);
      if (!w) return { verdict: '확인 못 함', detail: '공지의 해상도 값을 읽지 못했습니다' };
      const ok = /\d{3,4}\s*[x×*X]\s*\d{3,4}/.test(r.quote || '') ? m.width >= w && m.height >= h : Math.max(m.width, m.height) >= Math.max(w, h) && Math.min(m.width, m.height) >= Math.min(w, h);
      return { verdict: ok ? '통과' : (/권장/.test(r.quote) ? '주의' : '위반'), detail: `${m.width}×${m.height}` };
    }
    default: return { verdict: '확인 못 함', detail: '자동으로 잴 수 없는 요건' };
  }
}

// 7) 필수 항목·묶음 구성: 먼저 코드로 낱말 대조, 남은 것만 LLM에 묻는다(LLM 답은 파일 속 원문 인용이 있어야 인정).
export function matchItems(items, haystackList) {
  const hs = haystackList.map(norm);
  return items.map(it => {
    const key = norm(it).replace(/^[①-⑳\d.)\s]+/, '');
    const words = key.split(/[\/·,및]/).filter(w => w.length >= 2);
    const ok = h => h.includes(key) || (words.length > 1 && words.every(w => h.includes(w)));
    // 제목처럼 짧은 줄만 본다. 본문 문장 속 낱말은 그 내용이 있다는 뜻이 아니므로 AI 판단으로 넘긴다.
    const lead = h => h.replace(/^[\d①-⑳.)\-–•·□■\s]+/, '');
    const hit = hs.findIndex(h => h.length <= 40 && ok(h) && (lead(h).startsWith(key) || lead(h).startsWith(words[0] || key)));
    return { item: it, found: hit >= 0 ? haystackList[hit] : null };
  });
}

// 8) "검사 안 한 문장": 요건 단서가 있는데 어떤 요건의 인용문에도 쓰이지 않은 문장(거짓 통과를 막기 위해 보여 준다).
export function uncovered(sentences, reqs) {
  const qs = reqs.flatMap(r => [r.quote, ...(r.items || [])].map(bare));
  return sentences.filter(s => s.cue && !qs.some(q => q && (bare(s.text).includes(q) || q.includes(bare(s.text)))));
}

// 민감정보 금지 요건: 코드·문서 글에서 키·비밀번호·주민번호 꼴을 찾는다(값은 앞 4글자만 보여 줌).
const SECRET = [[/sk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, 'OpenAI API 키'], [/AIza[0-9A-Za-z_-]{35}/g, 'Google API 키'], [/gh[pousr]_[A-Za-z0-9]{30,}/g, 'GitHub 토큰'], [/sk-ant-[A-Za-z0-9_-]{20,}/g, 'Anthropic API 키'],
  [/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g, '개인 키'], [/(?:password|passwd|pwd|secret|api_?key|token)\s*[:=]\s*["'][^"'\s]{6,}["']/gi, '코드에 적힌 비밀번호·키'],
  [/\b\d{6}-[1-4]\d{6}\b/g, '주민등록번호 꼴'], [/\b01[016789]-\d{3,4}-\d{4}\b/g, '휴대전화 번호']];
export function scanSecrets(text) {
  const hits = [];
  for (const [re, label] of SECRET) for (const m of text.matchAll(re)) hits.push({ label, sample: m[0].slice(0, 4) + '…', line: text.slice(0, m.index).split('\n').length });
  return hits;
}

// 코드가 먼저 찾는 요건 후보(작은 AI가 놓치지 않게). AI는 후보가 진짜 요건인지 가리고 대상을 정한다.
export const EXTS = ['pdf', 'hwp', 'hwpx', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'md', 'mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'mp3', 'wav', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'ai', 'psd', 'eps', 'zip', 'srt', 'csv', 'ipynb', 'py'];
const FMT = /(?<![a-z0-9.])(pdf|hwpx?|docx?|pptx?|xlsx?|mp4|mov|avi|mkv|webm|wmv|mp3|wav|jpe?g|png|gif|svg|psd|eps|zip|srt)(?![a-z0-9])/gi;
const CTX = { duration: /길이|분량|러닝|재생|상영|영상\s*시간/, page_count: /A4|분량|매수|페이지\s*수|쪽\s*수|장\s*수|이내|이하/, char_count: /글자|자\s*수|분량/ };
export function hints(block) {
  const out = [], sents = block.map(s => s.text);
  for (const t of sents) {
    let m;
    const range = (re, kind, unitIdx) => { const r = new RegExp(re, 'g'); while ((m = r.exec(t))) {
      const [q, a, b, u, w] = [m[0], m[1], m[2], m[unitIdx], m[unitIdx + 1] || ''];
      const h = { kind, quote: q, unit: u }, N = v => +String(v).replace(/,/g, '');
      if (b) { h.min = N(a); h.max = N(b); } else if (/이상|넘게|초과|以上/.test(w)) h.min = N(a); else if (/내외|정도|안팎|左右/.test(w)) h.min = h.max = N(a); else h.max = N(a);
      // 제한 표현·범위·분량 맥락이 없으면 요건 후보가 아니다(웹페이지의 '718KB', 행사 '1시간' 같은 잡음 제외).
      if (!b && !w && !CTX[kind].test(t)) continue;
      out.push(h); } };
    for (const x of t.matchAll(/(\d+)\s*(분|초)\s*(?:(?:부터|에서)?\s*[~∼\-]|이상\s*[~∼\-]?)\s*(\d+)\s*(분|초)(?:\s*(?:이내|이하|미만))?/g)) { const sec = (v, u) => u === '분' ? v * 60 : v; out.push({ kind: 'duration', quote: x[0], min: sec(+x[1], x[2]), max: sec(+x[3], x[4]), unit: '초' }); }
    if (!/(\d+)\s*(분|초)\s*(?:(?:부터|에서)?\s*[~∼\-]|이상\s*[~∼\-]?)\s*(\d+)\s*(분|초)/.test(t))
    range('(\\d+)\\s*(?:[~∼\\-]\\s*(\\d+))?\\s*(분|초|分钟|秒)\\s*(이내|이하|미만|내외|이상|넘지|정도|안팎|以内|以上|左右)?', 'duration', 3);
    range('(\\d+)\\s*(?:[~∼\\-]\\s*(\\d+))?\\s*(쪽|페이지|매|장|p|页)(?![가-힣a-z])\\s*(이내|이하|미만|내외|이상|정도|안팎|以内|以上)?', 'page_count', 3);
    range('(\\d[\\d,]*)\\s*(?:[~∼\\-]\\s*(\\d[\\d,]*))?\\s*(자)\\s*(이내|이하|미만|내외|이상)', 'char_count', 3);
    for (const x of t.matchAll(/(\d+(?:\.\d+)?)\s*(MB|GB|KB|메가)\s*(이내|이하|미만|까지)?/gi)) if (x[3] || /용량|크기|최대|제한|초과|넘지/.test(t)) out.push({ kind: 'file_size', quote: x[0], max: +x[1], unit: x[2].replace('메가', 'MB').toUpperCase() });
    for (const x of t.matchAll(/(\d{3,4})\s*[x×*X]\s*(\d{3,4})/g)) out.push({ kind: 'resolution', quote: /권장/.test(t) ? t : x[0], value: `${x[1]}×${x[2]}` }); // 권장이면 문장째 인용해 판정에서 '주의'로
    if (!/\d{3,4}\s*[x×*X]\s*\d{3,4}/.test(t)) { const r = t.match(/(FHD|Full\s*HD|1080\s*[pP]|UHD|4K|QHD|1440\s*[pP]|720\s*[pP])/i); if (r) out.push({ kind: 'resolution', quote: /권장/.test(t) ? t : r[0], value: /UHD|4K/i.test(r[0]) ? '3840×2160' : /QHD|1440/i.test(r[0]) ? '2560×1440' : /720/.test(r[0]) ? '1280×720' : '1920×1080' }); }
    // 문장형 묶음: "제출자료: A, B" / "제출 서류 - ① A, ② B"
    const bm = t.match(/(제출\s*(?:자료|서류|물|파일)|구비\s*서류|첨부\s*(?:자료|서류))\s*[)\]]?\s*[:：\-–]\s*(.+)/);
    if (bm) { const items = bm[2].split(/\s*(?:,|、|·|\/|및|[①-⑳]|\d\)\s)\s*/).map(x => x.replace(/\(.*?\)|（.*?）/g, '').trim()).filter(x => x.length >= 2 && x.length <= 30); if (items.length >= 2) out.push({ kind: 'bundle', quote: bm[0], items }); }
    if (/\.([a-z][a-z0-9]{1,3})(\s*\(|$)/i.test(t) && /[_\-]/.test(t) && /(파일\s*명|파일이름|예시|예\))/.test(t)) { const x = t.match(/([^\s:：]+\.[a-z][a-z0-9]{1,3})(?=\s|$|\()/i); if (x) out.push({ kind: 'file_name', quote: x[1], pattern: x[1] }); }
    const fm = [...new Set([...t.replace(/[^\s:：(]+\.[a-z][a-z0-9]{1,3}\b/gi, '').matchAll(FMT)].map(x => x[1].toLowerCase()))];
    if (/한글\s*(파일|문서|양식|또는|이나|[,/·])|아래아\s*한글|\(\s*한글\s*\)/.test(t)) fm.push('hwp');
    if (/워드|\bword\b|ms\s*word/i.test(t)) fm.push('docx', 'doc');
    if (/파워포인트|\bppt\b/i.test(t) && !fm.includes('ppt') && !fm.includes('pptx')) fm.push('pptx');
    if (fm.length) out.push({ kind: 'file_format', quote: t, formats: fm });
    if (/(개인정보|인증키|API\s*키|비밀번호|토큰)/i.test(t) && /(포함|노출|기재|삭제|주의)/.test(t)) out.push({ kind: 'no_secrets', quote: t });
  }
  const files = sents.filter(t => /^[①-⑳\d]?[.)]?\s*[^\s].*\.[a-z][a-z0-9]{1,3}(\s*\(.*\))?$/i.test(t) && !/예시/.test(t));
  if (files.length >= 2) out.push({ kind: 'bundle', quote: files[0], items: files });
  const secs = sents.map(t => t.match(/^[-–•·]\s*([^:：]{2,18})\s*[:：]/)).filter(Boolean).map(x => x[1].trim());
  const docCtx = /(자료|서|계획서|보고서|제안서|원고|양식|내용|항목|포함|작성|기재|목차|구성)/.test(sents[0]) && !/(일정|기간|접수|문의|방법|심사|시상|발표|안내|개요)/.test(sents[0]);
  if (secs.length >= 3 && docCtx && !secs.some(x => /기간|일시|장소|문의|제출처|마감|발표|접수|주제\s*\d/.test(x))) out.push({ kind: 'required_sections', quote: sents.find(t => t.includes(secs[0])), items: secs });
  return out;
}

// 요건 대상 보기: 공지의 항목 제목을 깔끔하게(번호·괄호·"제출 내용·형식" 뒤를 뗌). 0번은 제출물 전체.
export function targetOptions(sents) {
  const opts = ['제출물 전체(올린 파일·ZIP)'];
  for (const s of sents) if (s.isHead) {
    const t = s.text.replace(/^([①-⑳]|\d+\.|\[[^\]]+\])\s*/, '').replace(/\(.*?\)|（.*?）/g, '').replace(/제출\s*내용.*$/, '').replace(/[:：].*$/, '').trim().slice(0, 30);
    // 심사·시상·일정·문의 같은 제목은 제출물이 아니므로 대상 보기에서 뺀다.
    if (t.length >= 2 && !opts.includes(t) && !/^(심사|시상|상금|포상|일정|추진\s*일정|주요\s*일정|문의|발표|접수\s*기간|공모\s*기간|행사)/.test(t)) opts.push(t);
  }
  return opts.slice(0, 30);
}

// AI 판단 검토: 답이 빠진 후보, 숫자·파일 요건을 뺀 판단, 종류와 어긋난 대상(영상에 쪽수 등)을 찾는다.
export const CATS = ['요건', '상금·인원·일정', '예시·설명', '수상 후 제출', '웹페이지 잡문'];
const VIDEO = /영상|동영상|비디오|시연|숏폼|쇼츠|필름|video/i, DOC = /자료|서$|계획서|보고서|제안서|신청서|소개서|원고|논문|에세이|수기|PDF|PPT|문서/i;
// AI가 고른 대상이 그 항목 문장에 나오지 않으면 항목 제목(hi)으로 되돌린다(제출물 전체=0은 그대로).
export function fixTarget(t, hi, opts, blockText) {
  if (t == null || t === hi || t === 0 || !opts[t]) return opts[t] ? t : hi;
  // 여러 제출물에 흔한 낱말(AI·서비스·자료 등)은 빼고, 남은 낱말의 60% 이상이 문장에 있어야 그 대상을 가리킨 것으로 본다.
  const words = opts[t].split(/[\s,·/()]+/).map(bare).filter(w => w.length >= 2 && !/^(ai|서비스|제출|제출물|자료|파일|및|기반)$/.test(w));
  const bt = bare(blockText);
  return words.length && words.filter(w => bt.includes(w)).length / words.length >= 0.6 ? t : hi;
}
export function reviewDecisions(hs, dec, opts) {
  const out = [];
  hs.forEach((h, i) => {
    const x = dec.get(i + 1), n = i + 1;
    if (!x) return out.push({ hint: n, msg: '이 후보에 대한 판단이 없습니다. 판단해 주세요.' });
    const t = opts[x.target] || '';
    if (!x.keep && ['예시·설명'].includes(x.category) && ['page_count', 'duration', 'file_size', 'resolution', 'char_count', 'file_name', 'bundle', 'file_format'].includes(h.kind)) return out.push({ hint: n, msg: `[${KINDS[h.kind]}] "${h.quote.slice(0, 30)}"을(를) "${x.reason || '?'}"(으)로 분류했습니다. 문장을 다시 읽고 분류를 확인하세요. 응모 파일의 형식·분량·길이·이름·구성을 정한 문장이면 "요건", 웹페이지 잡문·상금·일정·수상 후 제출이면 그대로 둡니다.` });
    if (x.keep && ['page_count', 'char_count', 'required_sections'].includes(h.kind) && VIDEO.test(t) && !DOC.test(t)) out.push({ hint: n, msg: `${KINDS[h.kind]} 요건인데 대상 "${t}"는 영상입니다. 대상을 다시 고르세요.` });
    if (x.keep && x.target === 0 && ['page_count', 'duration', 'resolution', 'char_count', 'required_sections'].includes(h.kind) && opts.length > 2) out.push({ hint: n, msg: `${KINDS[h.kind]} 요건을 "제출물 전체"에 붙였습니다. 이 요건이 적용되는 구체적인 제출물(문서·영상 등)을 보기에서 고르세요.` });
    else if (x.keep && h.kind === 'duration' && !VIDEO.test(t)) out.push({ hint: n, msg: `영상 길이 요건인데 대상 "${t}"는 영상이 아닙니다. 대상을 다시 고르세요.` });
  });
  return out;
}

export function extOf(name) { const m = /\.([a-z0-9]+)$/i.exec(name); return m ? m[1].toLowerCase() : ''; }
