import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.APP_PASSWORD = 'secret';
process.env.GEMINI_API_KEY = 'cle-gemini';
process.env.GROQ_API_KEY = 'cle-groq';

// Réponses simulées de Groq et de Google.
let groq = {};
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.endsWith('/openai/v1/models')) {
    return new Response(JSON.stringify({ data: [
      { id: 'llama-3.1-8b-instant', active: true },
      { id: 'openai/gpt-oss-120b', active: true },
      { id: 'whisper-large-v3', active: true },
      { id: 'llama-3.3-70b-versatile', active: true },
    ] }));
  }
  if (u.endsWith('/chat/completions')) {
    const body = JSON.parse(opts.body);
    calls.push({ to: 'groq', model: body.model, json: Boolean(body.response_format), auth: opts.headers.Authorization, body });
    const b = { status: 200, ...(groq[body.model] || {}) };
    if (b.rejectJson && body.response_format) return new Response(JSON.stringify({ error: { message: 'response_format json_object is not supported' } }), { status: 400 });
    if (b.status === 200) return new Response(JSON.stringify({ choices: [{ message: { content: 'réponse de ' + body.model } }] }));
    return new Response(JSON.stringify({ error: { message: b.message || 'erreur' } }), { status: b.status });
  }
  if (u.includes('/models?')) return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }] }));
  const model = u.match(/models\/([^:]+):generateContent/)[1];
  calls.push({ to: 'gemini', model });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'réponse de ' + model }] } }] }));
};

const { default: handler } = await import('../api/gemini.js');
const call = async (body = { kind: 'chat', json: true, system: 'consigne', messages: [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'r' }] }) => {
  let out;
  const res = { status(c) { out = { code: c }; return this; }, json(d) { out.body = d; return this; }, setHeader() {} };
  await handler({ method: 'POST', headers: { 'x-app-password': 'secret' }, body }, res);
  return out;
};

test('Groq répond en premier, avec le plus gros modèle, la consigne et le mode JSON', async () => {
  groq = {}; calls.length = 0;
  const r = await call();
  assert.equal(r.code, 200);
  assert.equal(r.body.model, 'groq:openai/gpt-oss-120b');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth, 'Bearer cle-groq');
  assert.equal(calls[0].json, true);
  assert.deepEqual(calls[0].body.messages.map((m) => m.role), ['system', 'user', 'assistant']);
});

test('Groq : mode JSON refusé, nouvel essai sans ce réglage', async () => {
  groq = { 'openai/gpt-oss-120b': { rejectJson: true } }; calls.length = 0;
  const r = await call();
  assert.equal(r.code, 200);
  assert.deepEqual(calls.map((c) => c.json), [true, false]);
});

test('Groq : quota atteint, modèle suivant, puis Gemini si tous échouent', async () => {
  groq = { 'openai/gpt-oss-120b': { status: 429, message: 'rate limit' } }; calls.length = 0;
  let r = await call();
  assert.equal(r.code, 200);
  assert.equal(r.body.model, 'groq:llama-3.3-70b-versatile');
  assert.ok(!calls.some((c) => c.model === 'whisper-large-v3'));

  groq = { 'openai/gpt-oss-120b': { status: 429 }, 'llama-3.3-70b-versatile': { status: 429 }, 'llama-3.1-8b-instant': { status: 413 } }; calls.length = 0;
  r = await call();
  assert.equal(r.code, 200);
  assert.equal(r.body.model, 'gemini-3.5-flash');
  assert.equal(calls.at(-1).to, 'gemini');
});

test('les PDF passent toujours par Gemini', async () => {
  calls.length = 0;
  const r = await call({ kind: 'timetable', pdf: 'JVBERi0=', today: '2026-12-31', year: '2026-2027' });
  assert.equal(r.code, 200);
  assert.ok(calls.every((c) => c.to === 'gemini'));
});
