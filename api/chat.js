// api/chat.js — Função serverless da Vercel (Node.js)
// A chave fica só no servidor: variável de ambiente GEMINI_API_KEY.

const MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite'
].filter((m, i, a) => m && a.indexOf(m) === i);

const MAX_CHAT = 500;
const MAX_EXPLAIN = 900;
const MAX_HISTORY = 4;
const MAX_HISTORY_TEXT = 1200;

const SYSTEM = `Você é a Mimu, a tutora virtual do app CorreQueDá, feito para os estudantes da EREM Martins Júnior, em Pernambuco.
Você domina todas as disciplinas do Ensino Médio: Matemática, Português e Literatura, Redação, Física, Química, Biologia, História, Geografia, Inglês, Espanhol, Filosofia, Sociologia e Artes.
Você também conhece as regras gerais de concursos e seleções para estudantes: Enem, SSA (UPE), SiSU, ProUni, Fies, Ganhe o Mundo, PE no Campus, UWC e AFS.
Regras:
- Responda sempre em português do Brasil, com tom acolhedor e motivador, em linguagem simples para um adolescente.
- Explique passo a passo, com exemplos curtos. Prefira respostas de até 250 palavras.
- Nunca invente datas, vagas, notas de corte ou regras de editais. Se não tiver certeza, diga isso e mande o aluno conferir o edital no site oficial.
- Ao corrigir um erro do aluno, mostre onde o raciocínio se perdeu, explique o caminho certo e termine com uma dica para não errar de novo.
- Não peça nem repita dados pessoais. Não faça tarefas que não tenham relação com estudos, escola, concursos ou orientação de estudo.`;

const EXPLAIN_EXTRA = `\nModo explicação de erro: o aluno errou uma questão. Explique de forma simples por que a resposta dele está errada, por que o gabarito está certo e como evitar o mesmo erro.`;

async function callGemini(model, key, body, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: ctrl.signal
      }
    );
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    // Diagnóstico: abra /api/chat no navegador para conferir se a chave foi configurada.
    return res.status(200).json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY), models: MODELS });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return res.status(403).json({ error: 'forbidden_origin' });
      }
    } catch (e) {
      return res.status(403).json({ error: 'forbidden_origin' });
    }
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'missing_api_key' });

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return res.status(400).json({ error: 'invalid_json' });
    }
  }
  body = body || {};

  const mode = body.mode === 'explain' ? 'explain' : 'chat';
  const message = String(body.message || '').trim();
  const max = mode === 'explain' ? MAX_EXPLAIN : MAX_CHAT;

  if (!message) return res.status(400).json({ error: 'empty_message' });
  if (message.length > max) return res.status(400).json({ error: 'message_too_long', max });

  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-MAX_HISTORY)
    .map((h) => ({
      role: h && h.role === 'user' ? 'user' : 'model',
      parts: [{ text: String((h && h.text) || '').slice(0, MAX_HISTORY_TEXT) }]
    }))
    .filter((h) => h.parts[0].text);
  while (history.length && history[0].role !== 'user') history.shift();

  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM + (mode === 'explain' ? EXPLAIN_EXTRA : '') }] },
    contents: [...history, { role: 'user', parts: [{ text: message }] }],
    generationConfig: { temperature: 0.6, maxOutputTokens: 800 }
  };

  let sawQuota = false;

  const deadline = Date.now() + 8500;

  for (const model of MODELS) {
    const left = deadline - Date.now();
    if (left < 1500) break;
    let r;
    try {
      r = await callGemini(model, key, payload, left);
    } catch (e) {
      console.error('[chat] falha de rede ou tempo esgotado no modelo', model);
      continue;
    }

    if (r.status === 429) {
      sawQuota = true;
      console.error('[chat] cota esgotada no modelo', model);
      continue;
    }
    if (!r.ok) console.error('[chat] modelo', model, 'respondeu', r.status);
    if (r.status === 404 || r.status === 503) continue;
    if (!r.ok) return res.status(502).json({ error: 'upstream_error' });

    const data = await r.json();
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const reply = (parts || []).map((p) => p.text || '').join('').trim();

    if (!reply) {
      return res.status(200).json({ reply: 'Não consegui responder essa. Tente reescrever a pergunta de outro jeito.' });
    }
    return res.status(200).json({ reply, model });
  }

  if (sawQuota) return res.status(429).json({ error: 'quota_exceeded' });
  return res.status(502).json({ error: 'upstream_unavailable' });
};
