// 파일 실측: 쪽수·길이·해상도·용량·본문 글자를 브라우저 안에서 잰다(서버로 보내지 않음). ZIP은 안쪽 ZIP까지 펼친다.
import { extOf } from './core.js';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/';
let pdfjs = null, JSZip = null;
async function libs() {
  if (!pdfjs) { pdfjs = await import(PDFJS + 'pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs'; }
  if (!JSZip) JSZip = (await import('https://cdn.jsdelivr.net/npm/jszip@3.10.2/+esm')).default;
}

// 올린 파일들을 평평한 목록으로: {name, path, depth, ext, bytes, blob}
export async function flatten(fileList, onLog) {
  await libs();
  const out = [];
  async function add(blob, name, path, depth) {
    const ext = extOf(name);
    out.push({ name, path, depth, ext, bytes: blob.size, blob });
    if (ext === 'zip' && depth < 3) {
      try {
        const z = await JSZip.loadAsync(blob, { decodeFileName: b => decodeName(b) });
        const entries = Object.values(z.files).filter(e => !e.dir && !/(^|\/)(__MACOSX|\.DS_Store)/.test(e.name));
        onLog?.(`ZIP 펼침: ${name} 안에 파일 ${entries.length}개`);
        for (const e of entries) await add(await e.async('blob'), e.name.split('/').pop(), path + '/' + e.name, depth + 1);
      } catch (err) { out[out.length - 1].error = 'ZIP을 열지 못했습니다: ' + err.message; }
    }
  }
  for (const f of fileList) await add(f, f.name, f.name, 0);
  return out;
}
// 윈도에서 만든 ZIP은 파일명이 CP949인 경우가 많다.
function decodeName(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

const xmlText = s => s.replace(/<\/(w:p|a:p|hp:p)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export async function measure(f) {
  const m = { name: f.name, ext: f.ext, bytes: f.bytes, path: f.path };
  try {
    if (f.ext === 'pdf') {
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.blob.arrayBuffer()) }).promise;
      m.pages = doc.numPages; m.pageTexts = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        m.pageTexts.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join(''));
      }
      m.text = m.pageTexts.join('\n');
      if (m.text.replace(/\s/g, '').length < 20 * m.pages) m.note = '글자가 거의 없는 PDF(그림으로 된 쪽). 필수 항목 판정이 부정확할 수 있습니다';
    } else if (['docx', 'pptx', 'hwpx'].includes(f.ext)) {
      const z = await JSZip.loadAsync(f.blob);
      const names = Object.keys(z.files);
      const parts = f.ext === 'docx' ? ['word/document.xml'] : f.ext === 'pptx' ? names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/\d+/) - +b.match(/\d+/)) : names.filter(n => /^Contents\/section\d+\.xml$/.test(n)).sort();
      m.text = (await Promise.all(parts.map(p => z.file(p).async('string')))).map(xmlText).join('\n');
      if (f.ext === 'pptx') m.pages = parts.length;
      if (f.ext === 'docx') { const app = z.file('docProps/app.xml'); const p = app && (await app.async('string')).match(/<Pages>(\d+)<\/Pages>/); if (p) { m.pages = +p[1]; m.note = '쪽수는 Word가 마지막 저장 때 기록한 값입니다'; } }
      if (f.ext === 'hwpx') m.note = 'HWPX는 쪽수를 파일에 기록하지 않아 쪽수는 잴 수 없습니다(한글에서 PDF로 저장해 올리면 잴 수 있음)';
    } else if (['txt', 'md', 'csv'].includes(f.ext)) {
      m.text = await f.blob.text();
    } else if (['mp4', 'mov', 'webm', 'm4v', 'mkv', 'avi'].includes(f.ext)) {
      Object.assign(m, await mediaInfo(f.blob, 'video'));
    } else if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(f.ext)) {
      const bmp = await createImageBitmap(f.blob); m.width = bmp.width; m.height = bmp.height;
    } else if (f.ext === 'hwp') {
      m.note = 'HWP(옛 한글 형식)는 브라우저에서 본문·쪽수를 읽을 수 없습니다';
    }
    if (m.text != null) m.chars = m.text.replace(/\n/g, '').length;
  } catch (e) { m.error = `${f.name}을(를) 읽지 못했습니다: ${e.message}`; }
  return m;
}

function mediaInfo(blob, tag) {
  return new Promise(res => {
    const v = document.createElement(tag), url = URL.createObjectURL(blob);
    const done = o => { URL.revokeObjectURL(url); res(o); };
    v.preload = 'metadata'; v.muted = true;
    v.onloadedmetadata = () => done({ seconds: isFinite(v.duration) ? v.duration : null, width: v.videoWidth || null, height: v.videoHeight || null });
    v.onerror = () => done({ error: '영상 정보를 읽지 못했습니다(브라우저가 이 코덱을 못 엶)' });
    setTimeout(() => done({ error: '영상 정보 읽기 시간 초과' }), 15000);
    v.src = url;
  });
}
