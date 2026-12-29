// LLM 연결: 기본은 브라우저 안 WebLLM(파일·공지가 밖으로 나가지 않음), 선택으로 OpenAI 호환 주소(OpenAI·Ollama 등)+사용자 키.
let engine = null, engineModel = null;
export const MODELS = [
  { id: 'Qwen2.5-3B-Instruct-q4f32_1-MLC', label: 'Qwen2.5 3B (권장, 약 2.5GB 내려받기)' },
  { id: 'Qwen2.5-7B-Instruct-q4f32_1-MLC', label: 'Qwen2.5 7B (정확, 약 5.5GB)' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC', label: 'Qwen2.5 1.5B (빠름, 약 1.6GB)' },
];

export async function loadWebLLM(model, onProgress) {
  if (engine && engineModel === model) return;
  if (!navigator.gpu) throw new Error('이 브라우저는 WebGPU를 지원하지 않습니다. 최신 Chrome·Edge를 쓰거나 아래 "API 주소" 방식을 고르세요.');
  const webllm = await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm');
  engine = await webllm.CreateMLCEngine(model, { initProgressCallback: p => onProgress?.(p.text, p.progress) }, { context_window_size: 8192 });
  engineModel = model;
}

// cfg: {mode:'webllm', model} | {mode:'api', base, key, model}
export async function chatJSON(cfg, system, user, schema) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  let text;
  if (cfg.mode === 'webllm') {
    const r = await engine.chat.completions.create({ messages, temperature: 0, max_tokens: 1500, response_format: { type: 'json_object', schema: JSON.stringify(schema) } });
    text = r.choices[0].message.content;
  } else {
    const res = await fetch(cfg.base.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {}) },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0, response_format: { type: 'json_object' } })
    });
    if (!res.ok) throw new Error(`API 오류 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    text = (await res.json()).choices[0].message.content;
  }
  const m = text.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch { return { _raw: text }; }
}
