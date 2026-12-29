// node test/core.test.mjs
import assert from 'assert/strict';
import * as C from '../core.js';
const N = '③ AI 서비스 소개자료 (PPT 또는 PDF / 5~10페이지 내외)\n④ AI 서비스 시연 동영상 (MP4 / 5분 이내)\n파일명 예시 :\nAI공모전_작품명_참가자명.zip';
// 요건 검증: 원문에 없는 인용·숫자는 반려
assert.equal(C.validateRequirement({ kind: 'duration', target: '시연 동영상', quote: 'MP4 / 5분 이내', max: 5, unit: '분' }, N).length, 0);
assert.ok(C.validateRequirement({ kind: 'duration', target: '시연 동영상', quote: 'MP4 / 3분 이내', max: 3 }, N).length > 0);
assert.ok(C.validateRequirement({ kind: 'page_count', target: '소개자료', quote: '5~10페이지 내외', max: 12 }, N).length > 0);
assert.equal(C.validateRequirement({ kind: 'file_format', target: '소개자료', quote: 'PPT 또는 PDF', formats: ['pptx', 'pdf'] }, N).length, 0);
// 문장 합치기: "파일명 예시 :" 다음 줄과 붙는다
assert.ok(C.splitSentences(N).some(s => s.text.includes('파일명 예시 : AI공모전_작품명_참가자명.zip')));
// 파일명 규칙
assert.equal(C.checkName('AI공모전_문지기_홍길동.zip', 'AI공모전_작품명_참가자명.zip').ok, true);
assert.equal(C.checkName('AI공모전-문지기-홍길동.zip', 'AI공모전_작품명_참가자명.zip').ok, false);
assert.equal(C.checkName('AI공모전_문지기_홍길동.7z', 'AI공모전_작품명_참가자명.zip').ok, false);
// 판정: 내외는 ±20%까지 주의, 넘으면 위반
const pc = { kind: 'page_count', quote: '5~10페이지 내외', min: 5, max: 10 };
assert.equal(C.judge(pc, { pages: 10 }).verdict, '통과');
assert.equal(C.judge(pc, { pages: 12 }).verdict, '주의');
assert.equal(C.judge(pc, { pages: 13 }).verdict, '위반');
const du = { kind: 'duration', quote: '5분 이내', max: 5, unit: '분' };
assert.equal(C.judge(du, { seconds: 299 }).verdict, '통과');
assert.equal(C.judge(du, { seconds: 320 }).verdict, '위반');
assert.equal(C.judge({ kind: 'resolution', quote: '권장 해상도는 1920×1080(FHD) 이상', value: '1920×1080' }, { width: 1280, height: 720 }).verdict, '주의');
assert.equal(C.judge({ kind: 'file_format', formats: ['ppt', 'pdf'] }, { ext: 'pptx' }).verdict, '통과');
// 묶음 대조
const files = ['참가신청서_작품소개서.pdf', 'AI서비스소개자료.pdf', 'AI서비스시연영상.mp4'].map(n => ({ name: n, ext: C.extOf(n) }));
const b = C.matchBundle(['① 참가신청서/작품소개서/개인정보동의서/저작물동의서.pdf', '② AI서비스소개자료.pdf', '③ AI서비스시연영상.mp4', '④ AI서비스구현결과물.zip (또는 구현 자료·링크 안내 파일)'], files);
assert.deepEqual(b.map(x => !!x.file), [true, true, true, false]);
assert.equal(C.matchBundle(['① 참가신청서/작품소개서/개인정보동의서/저작물동의서.pdf'], [{ name: '참가신청서_작품소개서_개인정보동의서_저작물동의서.pdf', ext: 'pdf' }])[0].score, 1);
assert.deepEqual(C.candidatesFor({ kind: 'file_format', target: '참가 및 접수 방법', formats: ['zip'] }, [{ name: 'a.zip', ext: 'zip', depth: 0 }, { name: '참가신청서.pdf', ext: 'pdf', depth: 1 }]).map(f => f.name), ['a.zip']);
// 대상 파일 고르기: 소개자료 쪽수 요건은 신청서가 아닌 소개자료 PDF에
const flat = files.map(f => ({ ...f, depth: 1, path: f.name }));
assert.deepEqual(C.candidatesFor({ kind: 'page_count', target: 'AI 서비스 소개자료' }, flat).map(f => f.name), ['AI서비스소개자료.pdf']);
// 민감정보
assert.equal(C.scanSecrets('const api_key = "abcdef123456"').length, 1);
assert.equal(C.scanSecrets('const x = 1').length, 0);
// 권장 해상도는 위반이 아니라 주의
{ const h = C.hints([{ text: '※ 권장 해상도는 1920×1080(FHD) 이상입니다.' }]).find(x => x.kind === 'resolution');
  assert.equal(h.value, '1920×1080');
  assert.equal(C.judge({ kind: 'resolution', value: h.value, quote: h.quote }, { width: 1280, height: 720 }).verdict, '주의');
  assert.equal(C.judge({ kind: 'resolution', value: '1920×1080', quote: '1920×1080' }, { width: 1280, height: 720 }).verdict, '위반'); }
// 평가에서 지적된 결함 회귀 시험
{ const H = t => C.hints([{ text: t }]);
  const cc = H('원고는 1,000자 이내로 작성').find(h => h.kind === 'char_count'); assert.equal(cc.max, 1000); assert.deepEqual(C.validateRequirement({ ...cc, target: 'x' }, '원고는 1,000자 이내로 작성'), []);
  const d1 = H('영상 길이 3분~5분')[0]; assert.deepEqual([d1.min, d1.max], [180, 300]); assert.deepEqual(C.validateRequirement({ ...d1, target: 'x' }, '영상 길이 3분~5분'), []);
  const d2 = H('영상은 10초 이상~1분 이내').filter(h => h.kind === 'duration'); assert.equal(d2.length, 1); assert.deepEqual([d2[0].min, d2[0].max], [10, 60]);
  const d3 = H('20초 내외의 영상')[0]; assert.deepEqual([d3.min, d3.max], [20, 20]);
  assert.equal(C.judge({ ...d3, kind: 'duration' }, { seconds: 3 }).verdict, '위반');
  const ff = H('제출 형식: PDF 또는 한글 파일').find(h => h.kind === 'file_format'); assert.deepEqual(C.validateRequirement({ ...ff, target: 'x' }, '제출 형식: PDF 또는 한글 파일'), []);
  assert.equal(C.hints([{ text: '1차 심사 2027.01.18 ~' }, { text: '최종 발표 2027.01.24' }]).filter(h => h.kind === 'bundle').length, 0);
  assert.equal(C.judge({ kind: 'resolution', value: '1920×1080', quote: '1920×1080' }, { width: 1080, height: 1920 }).verdict, '위반');
  assert.equal(C.judge({ kind: 'resolution', value: '1920×1080', quote: 'FHD' }, { width: 1080, height: 1920 }).verdict, '통과');
  assert.equal(C.matchItems(['서비스 소개'], ['이 문서는 실제 서비스 소개 내용을 담지 않은 예시 설명 문장입니다. 길게 이어지는 본문입니다.'])[0].found, null);
  assert.equal(C.matchItems(['서비스 소개'], ['2. 서비스 소개'])[0].found, '2. 서비스 소개');
  const files = [{ name: 'a.zip', path: 'a.zip', depth: 0, ext: 'zip' }, { name: 'v.mp4', path: 'a.zip/v.mp4', depth: 1, ext: 'mp4' }];
  assert.deepEqual(C.candidatesFor({ kind: 'duration', target: '제출물 전체(올린 파일·ZIP)' }, files).map(f => f.name), ['v.mp4']);
  assert.deepEqual(C.candidatesFor({ kind: 'file_format', target: '제출물 전체(올린 파일·ZIP)' }, files).map(f => f.name), ['a.zip']);
  const un = C.uncovered([{ text: '② 소개자료.pdf', cue: true }], [{ kind: 'bundle', quote: '① 신청서.pdf', items: ['① 신청서.pdf', '② 소개자료.pdf'] }]); assert.equal(un.length, 0); }
{ const o = ['제출물 전체', 'AI 서비스 소개자료', '시상 내용'];
  assert.equal(C.fixTarget(2, 1, o, 'AI 서비스 소개자료 5~10페이지 내외'), 1);
  assert.equal(C.fixTarget(0, 1, o, '아무 문장'), 0);
  assert.equal(C.fixTarget(2, 1, ['제출물 전체', 'AI 서비스 소개자료', 'AI 서비스 시연 동영상'], 'AI 서비스 소개자료 5~10페이지'), 1);
  assert.equal(C.fixTarget(2, 1, ['제출물 전체', 'AI 서비스 소개자료', 'AI 서비스 시연 동영상'], '시연 동영상은 5분 이내'), 2);
  assert.ok(!C.targetOptions([{ text: '6. 시상 내용', isHead: true }, { text: '3. 제출 서류', isHead: true }]).some(x => /시상/.test(x))); }
console.log('core 시험 통과');
