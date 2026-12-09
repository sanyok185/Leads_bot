// Необов'язковий ШІ-фільтр (Google Gemini): відсіює те, що лише схоже на замовлення,
// і пише одне речення українською, що треба зробити. Без GEMINI_API_KEY бот працює й так.
//   GEMINI_API_KEY — ключ з aistudio.google.com (безкоштовний, можна той самий, що в Memo)
//   GEMINI_MODEL   — необов'язково, за замовчуванням gemini-flash-lite-latest

const TIMEOUT_MS = 8000;
const MAX_PER_RUN = 8;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    is_order: { type: 'BOOLEAN', description: 'true, якщо хтось шукає виконавця (фрилансера, студію чи працівника) для такої роботи.' },
    summary: { type: 'STRING', description: 'Одне коротке речення українською: що треба зробити і на чому (до 160 символів).' },
  },
  required: ['is_order', 'summary'],
};

const PROMPT = `Ти фільтруєш оголошення для веб-розробника, який робить сайти під ключ, лендінги, сайти на Webflow і верстку з Figma.
Скажи, чи це оголошення від людини чи компанії, яка ШУКАЄ виконавця для створення, редизайну чи верстки сайту/лендінгу або роботи у Webflow.
НЕ замовлення: резюме, самореклама фрилансера чи студії, курси, новини, статті, реклама сервісів, SEO-статті чи посилання, лише SMM, лише логотип.
Якщо шукають саме дизайнера сайту (UI/UX у Figma без розробки), це теж замовлення.`;

async function aiCheckOne(lead) {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const text = `${lead.title}\n\n${String(lead.text || '').slice(0, 2500)}`;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      console.error('Gemini error', r.status, data && data.error && data.error.message);
      return null;
    }
    const c = data.candidates && data.candidates[0];
    const raw = c && c.content && (c.content.parts || []).map((p) => p.text || '').join('');
    const out = JSON.parse(raw);
    return { isOrder: out.is_order !== false, summary: String(out.summary || '').trim().slice(0, 200) };
  } catch (e) {
    console.error('Gemini failed', e.name === 'AbortError' ? 'timeout' : e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function isForeign(s) {
  const t = String(s).slice(0, 600);
  const lat = (t.match(/[a-z]/gi) || []).length;
  const cyr = (t.match(/[а-яіїєґё]/gi) || []).length;
  return lat > cyr * 2;
}

// Перевіряє замовлення паралельно. Якщо ШІ не відповів — замовлення лишається (краще зайве, ніж пропустити).
async function aiFilter(leads) {
  if (!process.env.GEMINI_API_KEY || !leads.length) return { leads, dropped: [] };
  const checks = await Promise.all(leads.map((l, i) => (i < MAX_PER_RUN ? aiCheckOne(l) : null)));
  const kept = [], dropped = [];
  leads.forEach((l, i) => {
    const c = checks[i];
    if (c && !c.isOrder) return dropped.push(l);
    if (c && c.summary && isForeign(`${l.title} ${l.text}`)) l.summary = c.summary; // переклад-резюме — лише для іншомовних
    kept.push(l);
  });
  return { leads: kept, dropped };
}

module.exports = { aiFilter, aiCheckOne };
