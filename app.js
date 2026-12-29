// 제출 문지기 - 흐름: ①코드가 요건 후보 찾기 ②AI가 후보 판정·대상 선택 ③코드가 의심 판정 되묻기→AI 재판정(후보 없는 항목은 AI 추출→원문 대조·반려) ④파일 실측(코드) ⑤판정·필수 항목(코드→AI 인용 확인)
// 사용자는 결과에서 요건을 빼거나, AI가 뺀 문장을 요건으로 더한 뒤 다시 검사할 수 있다.
import * as C from './core.js';
import { flatten, measure } from './measure.js';
import { MODELS, loadWebLLM, chatJSON } from './llm.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let files = [], state = { reqs: null, noticeKey: '', dismissed: [] };

const REQ_SCHEMA = { type: 'object', properties: { requirements: { type: 'array', items: { type: 'object', properties: {
  kind: { type: 'string', enum: Object.keys(C.KINDS) }, target: { type: 'string' }, quote: { type: 'string' },
  min: { type: 'number' }, max: { type: 'number' }, unit: { type: 'string' }, formats: { type: 'array', items: { type: 'string' } },
  pattern: { type: 'string' }, items: { type: 'array', items: { type: 'string' } }, value: { type: 'string' } }, required: ['kind', 'target', 'quote'] } },
  not_requirements: { type: 'array', items: { type: 'integer' } } }, required: ['requirements'] };

const SYS = `너는 공모전·과제·지원사업 공지에서 "제출물이 지켜야 할 요건"을 뽑는 검사관이다. 번호가 붙은 문장만 근거로 쓴다.
요건 하나마다 JSON 객체 하나. 반드시 지킬 것:
- quote: 근거 문장에서 요건 부분을 글자 그대로 복사한다. 요약·번역·띄어쓰기 수정 금지.
- target: 요건이 적용되는 제출물 이름(공지에 쓰인 이름 그대로, 예: "AI 서비스 소개자료"). 앞 문장의 제목에서 가져와도 된다.
- 숫자(min·max)는 quote 안에 있는 숫자만 쓴다. "5분 이내"는 max 5, unit "분". "5~10페이지"는 min 5, max 10.
kind 종류: file_format(형식, formats에 ["pdf","pptx"]처럼 확장자) / file_name(파일명 예시, pattern에 예시 그대로) / page_count(쪽·페이지·매·장) /
duration(영상 길이, unit 초·분) / file_size(용량, unit KB·MB·GB) / char_count(글자 수) / bundle(묶어 낼 파일 목록, items에 목록 각 줄 그대로) /
required_sections(문서에 꼭 들어갈 항목, items에 항목 이름) / resolution(해상도, value에 "1920×1080") / no_secrets(개인정보·인증키·비밀번호 포함 금지) /
deadline(마감) / other(그 밖에 제출물에 대한 요건).
행사 홍보·시상·문의처·심사 일정처럼 제출물과 관계없는 문장은 뽑지 않는다.`;

const EXAMPLE = `예) 문장 [7] "③ 결과 보고서 (PDF / 20쪽 이내)" →
{"requirements":[{"kind":"file_format","target":"결과 보고서","quote":"PDF / 20쪽 이내","formats":["pdf"]},{"kind":"page_count","target":"결과 보고서","quote":"PDF / 20쪽 이내","max":20,"unit":"쪽"}]}`;

// ---------- 화면 ----------
function log(msg, cls = '') { const li = document.createElement('li'); li.className = cls; li.innerHTML = msg; $('#log').append(li); li.scrollIntoView({ block: 'nearest' }); }
function setBusy(b) { $('#run').disabled = b; $('#recheck').disabled = b || !state.reqs; document.body.classList.toggle('busy', b); }

$('#model').innerHTML = MODELS.map(m => `<option value="${m.id}">${esc(m.label)}</option>`).join('');
document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = () => $('#apiBox').hidden = $('input[name=mode]:checked').value !== 'api');
$('#loadExample').onclick = async () => { $('#notice').value = await (await fetch('examples/공고_예시.txt')).text(); };
const loadEx = async path => { const n = path.split('/').pop(); files = [new File([await (await fetch('examples/' + path)).blob()], n)]; renderFiles(); };
$('#loadExampleFiles').onclick = () => loadEx('AI공모전_문지기_홍길동.zip');
$('#loadFixedFiles').onclick = () => loadEx('고친예시/AI공모전_문지기_홍길동.zip');
$('#noticeFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const [ff] = await flatten([f]); const m = await measure(ff);
  $('#notice').value = m.text || '';
  if (!m.text) alert(m.note || m.error || '글자를 읽지 못했습니다. 공지 내용을 복사해 붙여 넣어 주세요.');
};
const drop = $('#drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); files = [...files, ...e.dataTransfer.files]; renderFiles(); };
$('#filePick').onchange = e => { files = [...files, ...e.target.files]; renderFiles(); e.target.value = ''; };
$('#clearFiles').onclick = () => { files = []; renderFiles(); };
function renderFiles() { $('#fileList').innerHTML = files.map(f => `<li>${esc(f.name)} <small>${(f.size / 1048576).toFixed(1)}MB</small></li>`).join('') || '<li class="muted">아직 없음</li>'; }
renderFiles();

function cfg() {
  const mode = $('input[name=mode]:checked').value;
  if (mode === 'code') return { mode };
  return mode === 'api' ? { mode, base: $('#apiBase').value.trim(), key: $('#apiKey').value.trim(), model: $('#apiModel').value.trim() } : { mode, model: $('#model').value };
}

// ---------- ①~③ 요건 추출 ----------
async function extract(c, notice) {
  const sents = C.splitSentences(notice);
  const fmt = arr => arr.map(s => `[${s.id}] ${s.text}`).join('\n');
  const blks = C.blocks(sents), opts = C.targetOptions(sents);
  log(`공지를 문장 ${sents.length}개로 나눔 · 요건 단서(숫자+단위, 형식, 파일명, 목록)가 있는 항목 <b>${blks.length}개</b>를 하나씩 AI에게 보냄`);
  let reqs = []; const stats = { asked: 0, changed: 0, rejected: 0 };
  for (const [k, b] of blks.entries()) try {
    log(`${c.mode === 'code' ? '🔎 코드' : '🤖 AI'}: 항목 ${k + 1}/${blks.length} “${esc(b[0].text.slice(0, 28))}…” 읽는 중`);
    const hs = C.hints(b);
    const head = C.targetOptions([{ ...b[0], isHead: true }])[1];
    let hi = opts.indexOf(head); if (hi < 0) hi = Math.max(0, opts.findIndex((o, i) => i > 0 && C.bare(b[0].text).includes(C.bare(o))));
    if (c.mode === 'code') { reqs.push(...hs.map(h => ({ ...h, target: opts[hi] }))); if (hs.length) log(`<small>코드가 찾은 후보 ${hs.length}개를 모두 요건으로 둠(AI 없이 코드만)</small>`, 'sub'); continue; }
    const showH = (h, i) => `${i + 1}. [${C.KINDS[h.kind]}] "${h.quote.slice(0, 80)}"${h.items ? ' 목록: ' + h.items.join(' | ').slice(0, 160) : ''}`;
    if (hs.length) {
      // 코드가 찾은 후보: AI는 번호마다 요건인지(이유 포함)와 대상 제출물(보기 번호)만 답한다. 값은 코드가 채운다.
      log(`<small>코드가 찾은 후보 ${hs.length}개: ${esc(hs.map(h => C.KINDS[h.kind]).join(', '))} → AI가 요건인지·대상이 무엇인지 판단</small>`, 'sub');
      const base = `제출물 보기:\n${opts.map((o, i) => `${i}. ${o}`).join('\n')}\n\n문장(이 항목의 제목은 보기 ${hi}번. 대부분의 후보는 ${hi}번에 적용된다. 문장이 다른 제출물을 직접 가리킬 때만 다른 번호를 고른다):\n${fmt(b)}\n\n후보:\n${hs.map(showH).join('\n')}`;
      const DEC = { type: 'object', properties: { decisions: { type: 'array', items: { type: 'object', properties: { hint: { type: 'integer' }, category: { type: 'string', enum: C.CATS }, target: { type: 'integer' } }, required: ['hint', 'category', 'target'] } } }, required: ['decisions'] };
      const SYSD = `너는 공모전 공지를 읽고, 코드가 찾은 요건 후보를 분류하고 적용 대상 제출물을 보기에서 번호로 고른다. category는 다음 중 하나: ${C.CATS.join(' / ')}. 응모할 때 내는 파일의 형식·분량·길이·이름·구성에 관한 것이면 "요건"이다.`;
      let dec = new Map();
      ((await chatJSON(c, SYSD, base + '\n\n후보마다 {"hint":후보번호,"category":"분류","target":보기번호}를 decisions에 넣어라.', DEC)).decisions || []).forEach(x => dec.set(x.hint, { ...x, keep: x.category === '요건', reason: x.category }));
      // 코드가 AI 판단을 다시 본다: 빠진 후보, 숫자 요건을 뺀 판단, 종류와 맞지 않는 대상은 이유를 붙여 되묻는다.
      const issues = C.reviewDecisions(hs, dec, opts);
      if (issues.length) {
        log(`✋ 코드 검토: AI 판단 ${issues.length}건을 되물음`, 'warn'); stats.asked += issues.length;
        const before = new Map(issues.map(x => [x.hint, dec.get(x.hint)?.category]));
        issues.slice(0, 3).forEach(x => log(`<small>${esc(x.msg)}</small>`, 'sub'));
        ((await chatJSON(c, SYSD, `${base}\n\n앞선 판단 중 아래 항목을 코드가 되물었다. 다시 판단해 해당 후보만 decisions에 넣어라.\n${issues.map(x => `후보 ${x.hint}: ${x.msg}`).join('\n')}`, DEC)).decisions || []).forEach(x => dec.set(x.hint, { ...x, keep: x.category === '요건', reason: x.category }));
        const ch = issues.filter(x => dec.get(x.hint)?.category !== before.get(x.hint));
        stats.changed += ch.length;
        log(`<small>AI 재판정: 되물은 ${issues.length}건 중 ${ch.length}건을 바꿈${ch.length ? ' (' + esc(ch.map(x => `후보 ${x.hint} ${before.get(x.hint) || '답 없음'}→${dec.get(x.hint)?.category}`).join(', ')) + ')' : ''}</small>`, 'sub');
      }
      const btxt = b.map(s => s.text).join(' '); let fixedT = 0;
      hs.forEach((h, i) => { const x = dec.get(i + 1); if (!x?.keep) return; const t = C.fixTarget(x.target, hi, opts, btxt); if (t !== x.target) fixedT++; reqs.push({ ...h, target: opts[t], reason: x.reason }); });
      if (fixedT) log(`<small>코드 보정: 이 항목 문장에 나오지 않는 대상을 고른 ${fixedT}건을 항목 제목 “${esc(opts[hi])}”으로 되돌림</small>`, 'sub');
      const dropped = hs.filter((_, i) => !dec.get(i + 1)?.keep);
      if (dropped.length) log(`<small>AI가 요건 아님으로 뺀 후보: ${esc(dropped.map(h => `[${C.KINDS[h.kind]}] ${h.quote.slice(0, 24)} (${dec.get(hs.indexOf(h) + 1)?.reason || '답 없음'})`).join(' · '))}</small>`, 'sub');
    } else {
      // 코드 후보가 없는 항목: AI가 파일명·묶음·필수 항목 요건만 직접 찾고, 코드가 원문과 대조한다(틀리면 이유를 붙여 한 번 더).
      const FREE = ['file_name', 'bundle', 'required_sections'];
      const ask = extra => chatJSON(c, SYS, `${EXAMPLE}\n\n문장:\n${fmt(b)}\n\n${extra || '위 문장에 파일명 예시, 묶어 낼 파일 목록, 문서에 꼭 넣을 항목 목록이 있으면 JSON으로. 없으면 빈 배열.'}`, REQ_SCHEMA);
      let got = ((await ask()).requirements || []).filter(r => FREE.includes(r.kind));
      const bad = got.map(r => ({ r, errs: C.validateRequirement(r, notice) })).filter(x => x.errs.length);
      if (bad.length) {
        log(`✋ 코드 검증: ${bad.length}개 반려 → 이유를 붙여 다시 요청`, 'warn'); stats.rejected += bad.length;
        bad.slice(0, 3).forEach(x => log(`<small>반려: [${esc(C.KINDS[x.r.kind] || x.r.kind)}] “${esc((x.r.quote || '').slice(0, 40))}” — ${esc(x.errs[0])}</small>`, 'sub'));
        const fixed = ((await ask(`아래 요건은 원문 대조에서 반려됐다. 반려 이유대로 고쳐서 다시 내라. quote는 위 문장을 글자 그대로 복사한다. 근거가 없으면 빼라.\n${bad.map((x, j) => `${j + 1}. ${JSON.stringify(x.r)}\n   반려 이유: ${x.errs.join(' / ')}`).join('\n')}`)).requirements || []).filter(r => FREE.includes(r.kind));
        got = [...got.filter(r => !bad.some(x => x.r === r)), ...fixed];
      }
      got.forEach(r => { if (!opts.includes(r.target)) r.target = opts[hi]; });
      reqs.push(...got);
    }
  } catch (e) {
    // AI 답이 깨져도 다른 항목은 계속 본다. 이 항목 문장은 아래 '요건 아님으로 본 문장'에 남아 사용자가 더할 수 있다.
    stats.failed = (stats.failed || 0) + 1; log(`항목 ${k + 1}: ${esc(e.message.slice(0, 60))} → 이 항목은 건너뜀(문장은 아래 목록에 남김)`, 'err');
  }
  const dropped = reqs.filter(r => C.validateRequirement(r, notice).length);
  if (dropped.length) log(`끝내 원문과 맞지 않은 요건 ${dropped.length}개는 버림(거짓 요건 방지)`, 'warn');
  reqs = dedupe(reqs.filter(r => !dropped.includes(r)));
  const un = C.uncovered(sents, reqs);
  log(`요건 확정: <b>${reqs.length}개</b> · 코드가 되물음 ${stats.asked}건(AI가 바꿈 ${stats.changed}건) · 반려 ${stats.rejected}건 · AI가 요건 아님으로 본 문장 ${un.length}개(아래에 보여 줌)`, 'ok');
  window.__stats = stats;
  return { reqs, uncovered: un, sents, opts };
}
function dedupe(reqs) {
  const seen = new Set();
  return reqs.filter(r => { const k = [r.kind, C.bare(r.target), r.min, r.max, (r.formats || []).map(f => f.toLowerCase().replace(/x$/, '')).sort().join(), (r.items || []).map(C.bare).join(), C.bare(r.pattern)].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
}

// ---------- ④⑤ 실측·판정 ----------
async function check(c, reqs) {
  log(`📏 제출 파일 실측 시작 (${files.length}개 올림)`);
  const flat = await flatten(files, m => log(m, 'sub'));
  const meas = new Map();
  const M = async f => { if (!meas.has(f)) { const m = await measure(f); meas.set(f, m); log(`<small>${esc(f.path)} — ${desc(m)}</small>`, 'sub'); } return meas.get(f); };
  const rows = [];
  for (const r of reqs) {
    const row = { r, results: [] };
    if (['page_count', 'duration', 'file_size', 'char_count', 'file_format', 'file_name', 'resolution'].includes(r.kind)) {
      const cand = C.candidatesFor(r, flat);
      if (!cand.length) row.results.push({ verdict: '확인 못 함', detail: `"${r.target}"에 해당하는 파일을 찾지 못했습니다` });
      // 형식 요건은 대상 후보 가운데 형식이 맞는 파일이 있으면 그 파일이 대상이다(이름만 비슷한 다른 파일을 위반으로 잡지 않게).
      const okFmt = r.kind === 'file_format' ? cand.filter(f => C.judge(r, { ext: f.ext }).verdict === '통과') : [];
      for (const f of (okFmt.length ? okFmt : cand)) row.results.push({ file: f.path, ...C.judge(r, await M(f)) });
    } else if (r.kind === 'bundle') {
      const top = Math.min(...flat.map(f => f.depth)), inner = flat.filter(f => f.depth === top + 1).length ? flat.filter(f => f.depth === top + 1) : flat.filter(f => f.depth === top);
      for (const b of C.matchBundle(r.items, inner))
        row.results.push(b.file ? { file: b.file.path, verdict: b.score >= 0.8 ? '통과' : '주의', detail: `목록 "${b.item}" ↔ ${b.file.name}${b.score < 0.8 ? ' (이름이 다름, 같은 파일이 맞는지 확인)' : ''}` }
          : { verdict: '위반', detail: `목록 "${b.item}"에 해당하는 파일이 없습니다` });
    } else if (r.kind === 'required_sections') {
      const cand = C.candidatesFor(r, flat).filter(f => ['pdf', 'docx', 'pptx', 'hwpx', 'txt', 'md'].includes(f.ext));
      if (!cand.length) row.results.push({ verdict: '확인 못 함', detail: `"${r.target}" 문서를 찾지 못했습니다` });
      for (const f of cand) {
        const m = await M(f); if (!m.text) { row.results.push({ file: f.path, verdict: '확인 못 함', detail: m.note || m.error || '본문을 읽지 못함' }); continue; }
        const lines = m.text.split('\n').filter(l => l.trim());
        for (const hit of C.matchItems(r.items, lines)) {
          if (hit.found) { row.results.push({ file: f.path, verdict: '통과', detail: `"${hit.item}" ← 본문 "${hit.found.trim().slice(0, 50)}"` }); continue; }
          if (c.mode === 'code') { row.results.push({ file: f.path, verdict: '확인 못 함', detail: `"${hit.item}" 제목 줄이 없음(AI 없이 코드만 모드라 본문 판단은 하지 않음)` }); continue; }
          log(`🤖 AI: "${esc(hit.item)}" 항목이 ${esc(f.name)}에 있는지 본문을 읽고 판단 중…`);
          const ans = await chatJSON(c, '너는 문서에 특정 내용이 들어 있는지 확인한다. 있으면 그 내용을 담은 문장을 본문에서 글자 그대로 하나 복사하고, 없으면 found:false.',
            `찾을 항목: "${hit.item}"\n\n본문(쪽 구분 ===):\n${(m.pageTexts || [m.text]).map((t, i) => `=== ${i + 1}쪽\n${t.slice(0, 700)}`).join('\n').slice(0, 5000)}\n\nJSON: {"found":true/false,"quote":"본문 문장 그대로","page":쪽번호}`,
            { type: 'object', properties: { found: { type: 'boolean' }, quote: { type: 'string' }, page: { type: 'integer' } }, required: ['found'] });
          const real = ans.found && ans.quote && C.norm(ans.quote).length >= 6 && C.norm(m.text).includes(C.norm(ans.quote));
          row.results.push({ file: f.path, verdict: real ? '통과' : '위반', detail: real ? `"${hit.item}" ← AI가 찾은 본문 "${ans.quote.slice(0, 60)}" (${ans.page || '?'}쪽, 원문 대조 확인)` : `"${hit.item}" 항목을 본문에서 찾지 못했습니다${ans.found ? ' (AI가 있다고 했지만 인용문이 본문에 없어 인정 안 함)' : ''}` });
        }
      }
    } else if (r.kind === 'no_secrets') {
      const textual = flat.filter(f => /^(js|mjs|ts|py|ipynb|json|env|txt|md|html|css|java|kt|c|cpp|go|rs|yml|yaml|toml|cfg|ini|sh)$/.test(f.ext) || f.name === '.env');
      const docs = flat.filter(f => ['pdf', 'docx', 'pptx', 'hwpx'].includes(f.ext));
      let n = 0, seen = 0;
      for (const f of textual) { seen++; const hits = C.scanSecrets(await f.blob.text()); n += hits.length; hits.forEach(h => row.results.push({ file: f.path, verdict: '위반', detail: `${h.label} (${h.line}번째 줄, ${h.sample})` })); }
      for (const f of docs) { const m = await M(f); if (!m.text) continue; seen++; const hits = C.scanSecrets(m.text); n += hits.length; hits.forEach(h => row.results.push({ file: f.path, verdict: /전화|주민/.test(h.label) ? '직접 확인' : '위반', detail: `${h.label} (본문 ${h.line}번째 줄, ${h.sample})${/전화|주민/.test(h.label) ? ' — 신청서의 본인 연락처처럼 내야 하는 정보인지 확인' : ''}` })); }
      if (!seen) row.results.push({ verdict: '확인 못 함', detail: '글을 읽을 수 있는 코드·문서 파일이 없습니다' });
      else if (!n) row.results.push({ verdict: '통과', detail: `코드·문서 ${seen}개에서 키·비밀번호·주민번호·전화번호 꼴을 찾지 못함` });
    } else row.results.push({ verdict: '직접 확인', detail: '파일만으로는 잴 수 없는 요건입니다' });
    rows.push(row);
  }
  return rows;
}
function desc(m) {
  if (m.error) return m.error;
  const p = [];
  if (m.pages != null) p.push(`${m.pages}쪽`); if (m.seconds != null) p.push(`${Math.floor(m.seconds / 60)}분 ${Math.round(m.seconds % 60)}초`);
  if (m.width) p.push(`${m.width}×${m.height}`); if (m.chars != null) p.push(`${m.chars.toLocaleString()}자`);
  p.push(m.bytes >= 1048576 ? `${(m.bytes / 1048576).toFixed(1)}MB` : `${Math.ceil(m.bytes / 1024)}KB`);
  return p.join(' · ') + (m.note ? ` (${m.note})` : '');
}

// ---------- 결과 ----------
const ORDER = { '위반': 0, '주의': 1, '확인 못 함': 2, '직접 확인': 3, '통과': 4 };
function worst(rs) { return rs.map(x => x.verdict).sort((a, b) => ORDER[a] - ORDER[b])[0]; }
function render(rows, uncovered) {
  rows.sort((a, b) => ORDER[worst(a.results)] - ORDER[worst(b.results)]);
  const cnt = v => rows.filter(r => worst(r.results) === v).length;
  $('#summary').innerHTML = ['위반', '주의', '확인 못 함', '직접 확인', '통과'].map(v => `<span class="pill v${ORDER[v]}">${v} ${cnt(v)}</span>`).join('');
  $('#results').innerHTML = rows.map(({ r, results }) => `<article class="card v${ORDER[worst(results)]}">
    <header><span class="pill v${ORDER[worst(results)]}">${worst(results)}</span> <b>${esc(r.target)}</b> · ${esc(C.KINDS[r.kind])}${r.manual ? ' <small>(직접 더함)</small>' : ''} <button class="mini" data-del="${state.reqs.indexOf(r)}" title="요건이 아니면 빼고 다시 검사">빼기</button></header>
    <blockquote>공지: “${esc(r.quote)}”</blockquote>
    <ul>${results.map(x => `<li class="v${ORDER[x.verdict]}"><span>${x.verdict}</span> ${x.file ? `<code>${esc(x.file)}</code> ` : ''}${esc(x.detail)}</li>`).join('')}</ul></article>`).join('');
  $('#uncovered').innerHTML = uncovered.length ? `<h3>AI가 요건이 아니라고 본 문장 ${uncovered.length}개 <small>— 숫자·형식 단어가 있어 한 번 더 보여 드립니다. 요건이면 직접 확인하세요.</small></h3><ul>${uncovered.map(s => `<li><small>${s.line}행</small> ${esc(s.text)} <button class="mini" data-add="${s.id}">요건으로 더하기</button></li>`).join('')}</ul>` : '';
  $('#results').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { state.reqs.splice(+b.dataset.del, 1); run(false); });
  $('#uncovered').querySelectorAll('[data-add]').forEach(b => b.onclick = () => addFromSentence(+b.dataset.add));
  state.report = rows.map(({ r, results }) => `- [${worst(results)}] ${r.target} · ${C.KINDS[r.kind]} — 공지 “${r.quote}”\n${results.map(x => `  - ${x.verdict}: ${x.file ? x.file + ' ' : ''}${x.detail}`).join('\n')}`).join('\n');
  $('#copy').hidden = false; $('#resultBox').hidden = false;
}
// AI가 뺀 문장을 사용자가 요건으로 더한다: 코드 후보가 있으면 그 값으로, 없으면 '직접 확인' 요건으로. 대상은 그 문장이 속한 항목 제목.
function addFromSentence(id) {
  const { sents, opts } = state.ex, s = sents.find(x => x.id === id);
  const head = [...sents].reverse().find(x => x.id <= id && x.isHead);
  const t = head ? C.targetOptions([{ ...head, isHead: true }])[1] : null;
  const target = opts.includes(t) ? t : opts[0];
  const hs = C.hints([s]);
  state.reqs.push(...(hs.length ? hs : [{ kind: 'other', quote: s.text }]).map(h => ({ ...h, target, manual: true })));
  state.ex.uncovered = state.ex.uncovered.filter(x => x.id !== id);
  run(false);
}
$('#copy').onclick = () => navigator.clipboard.writeText('# 제출 문지기 점검 결과\n' + state.report).then(() => $('#copy').textContent = '복사됨');

async function run(reExtract) {
  const notice = $('#notice').value.trim();
  if (!notice) return alert('공지 내용을 넣어 주세요.');
  if (!files.length) return alert('제출할 파일(또는 ZIP)을 올려 주세요.');
  setBusy(true); $('#log').innerHTML = ''; const t0 = performance.now();
  try {
    const c = cfg();
    if (c.mode === 'webllm') { log('AI 모델 준비 중 (처음 한 번만 내려받고, 이후엔 브라우저에 저장된 것을 씁니다)…'); await loadWebLLM(c.model, (t, p) => { $('#progress').value = p; $('#progressText').textContent = t; }); }
    if (reExtract || state.noticeKey !== notice) { state.ex = await extract(c, notice); state.reqs = state.ex.reqs; state.noticeKey = notice; }
    else log('공지가 그대로여서 확정된 요건을 다시 씁니다 → 파일만 다시 잼');
    render(await check(c, state.reqs), state.ex.uncovered);
    log(`완료 · ${((performance.now() - t0) / 1000).toFixed(1)}초`, 'ok');
  } catch (e) { log('오류: ' + esc(e.message), 'err'); console.error(e); }
  setBusy(false);
}
$('#run').onclick = () => run(true);
$('#recheck').onclick = () => run(false);
window.__run = run; // 자동 시험용
window.__extract = async notice => { const c = cfg(); if (c.mode === 'webllm') await loadWebLLM(c.model); return (await extract(c, notice)).reqs; };
// 비교 실험용: 코드 후보·원문 대조 없이 AI만 요건을 뽑게 한다(정확도 비교에만 씀, 화면에는 안 씀).
window.__extractLLMOnly = async notice => {
  const c = cfg(); if (c.mode === 'webllm') await loadWebLLM(c.model);
  const sents = C.splitSentences(notice), out = [];
  for (const b of C.blocks(sents)) out.push(...((await chatJSON(c, SYS, `${EXAMPLE}\n\n문장:\n${b.map(s => `[${s.id}] ${s.text}`).join('\n')}\n\n위 문장에서 제출물 요건을 JSON으로. 없으면 빈 배열.`, REQ_SCHEMA)).requirements || []));
  return out;
};
