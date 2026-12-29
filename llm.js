// LLM 연결: 기본은 브라우저 안 WebLLM(파일·공지가 밖으로 나가지 않음), 선택으로 OpenAI 호환 주소(OpenAI·Ollama 등)+사용자 키.
let engine = null, engineModel = null;
export const MODELS = [
  { id: 'Qwen3.5-4B-q4f32_1-MLC', label: 'Qwen3.5 4B (권장, 처음 한 번 약 2.4GB 내려받음)' },
  { id: 'Qwen3.5-9B-q4f32_1-MLC', label: 'Qwen3.5 9B (큰 GPU, 약 5.0GB)' },
  { id: 'Qwen3.5-2B-q4f32_1-MLC', label: 'Qwen3.5 2B (작은 GPU, 약 1.1GB)' },
];

export async function loadWebLLM(model, onProgress) {
  if (engine && engineModel === model) return;
  if (!navigator.gpu) throw new Error('이 브라우저는 WebGPU를 지원하지 않습니다. 최신 Chrome·Edge를 쓰거나 아래 "API 주소" 방식을 고르세요.');
  const webllm = await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm');
  engine = await webllm.CreateMLCEngine(model, { initProgressCallback: p => onProgress?.(p.text, p.progress) }, { context_window_size: 8192 });
  engineModel = model;
}

// cfg: {mode:'webllm', model} | {mode:'api', base, key, model}
export async function chatJSON(cfg, system, user, schema, retry = 1) {
  const messages = [{ role: 'system', content: system + '\n답은 JSON 객체 하나로만 한다.' }, { role: 'user', content: user }];
  let text;
  if (cfg.mode === 'webllm') {
    const r = await engine.chat.completions.create({ messages, temperature: 0, max_tokens: 2500, response_format: { type: 'json_object', schema: JSON.stringify(schema) }, extra_body: { enable_thinking: false } });
    text = r.choices[0].message.content;
  } else {
    const res = await fetch(cfg.base.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {}) },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0, response_format: { type: 'json_object' } })
    });
    if (!res.ok) throw new Error(`API 오류 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    text = (await res.json()).choices[0].message.content;
  }
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const m = text.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch {
    if (retry > 0) return chatJSON(cfg, system, user, schema, retry - 1);
    throw new Error('AI 답을 JSON으로 읽지 못했습니다: ' + text.slice(0, 80));
  }
}
