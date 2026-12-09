// Спільний код бота «Замовлення» (файли з «_» Vercel не відкриває як адреси).
// Змінні середовища у Vercel:
//   LEADS_BOT_TOKEN   — токен нового бота від @BotFather (окремий, не Memo)
//   LEADS_SECRET      — довгий пароль лише з латинських літер і цифр (захищає адреси бота)
//   KV_REST_API_URL, KV_REST_API_TOKEN — база Upstash Redis (або UPSTASH_REDIS_REST_URL / _TOKEN).
//                        Можна підключити ту саму базу, що й у Memo: ключі бота починаються з «lead:».
//   OWNER_CHAT_ID     — необов'язково: твій chat id. Якщо порожньо, власником стане той, хто першим натисне /start
//   GEMINI_API_KEY    — необов'язково: ШІ відсіює зайве й пише коротке резюме українською
//   BOT_TZ            — необов'язково, за замовчуванням Europe/Kyiv

const TZ = process.env.BOT_TZ || 'Europe/Kyiv';
const K = { cfg: 'lead:cfg', state: 'lead:state', lock: 'lead:lock', queue: 'lead:queue' };

// ---------- Redis (Upstash REST, без бібліотек) ----------
function redisConf() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function redis(...command) {
  const c = redisConf();
  if (!c) throw new Error('Redis is not configured');
  const r = await fetch(c.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const data = await r.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

// Кілька команд одним запитом
async function pipeline(commands) {
  const c = redisConf();
  if (!c) throw new Error('Redis is not configured');
  const r = await fetch(`${c.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  const data = await r.json();
  if (!Array.isArray(data)) throw new Error((data && data.error) || 'Redis pipeline failed');
  return data.map((x) => (x.error ? null : x.result));
}

// ---------- Telegram ----------
async function tg(method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.LEADS_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return r.json();
}

const send = (chatId, text, keyboard) =>
  tg('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });

const edit = (chatId, messageId, text, keyboard) =>
  tg('editMessageText', {
    chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: keyboard || [] },
  });

const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

// ---------- Налаштування та стан ----------
// Публічні Telegram-канали, де часто бувають замовлення на сайти (перевірено 08.12.2026: живі й відкриті).
const DEFAULT_CHANNELS = [
  'seaofwork',             // Море роботи на фрилансі: Freelancehunt, Weblancer, freelance.ua (UA)
  'freelance_for_ukraine', // Український Freelance (UA)
  'allgigs',               // Mellow: зарубіжні фриланс-замовлення
  'designhunters',         // Design Hunters
  'designbirzha',          // Дизайн-біржа
  'digitaltender',         // DIGITAL Tender / freelance
  'FreeWorkFeed',          // FreeWorkFeed
  'FrWork3',               // Фриланс, віддалена робота
  'freegolup',             // Голубь на Фрилансе
  'tildajobs',             // Tilda / замовлення
  'frontend_remote',       // Frontend Remote / Engineering Jobs (англ.)
  'forfrontend',           // Job for Frontend (14 тис. підписників)
  // Дизайнерські канали — там часто шукають і дизайн сайту, і верстку чи Webflow
  'Visionisland',          // Vision Island: вакансії для дизайнерів
  'bbe_jobs',              // Точка входу: дизайн-вакансії
  'designer_ru',           // ИЩУ_ДИЗАЙНЕРА (81 тис.)
  'Vakansi_Rus',           // Creative Freelancer
  'fordesigner',           // Job for Designers
  'freelancetaverna',      // Фриланс Таверна
  'design_vacancy',        // Вакансії для дизайнерів (37 тис.)
  'designer_vacancies',    // Вакансії для дизайнерів (25 тис.)
  'designer_work',         // Design WORK
  'rabota_design',         // Шукаю дизайнера, фриланс
  'rabotadesign',          // Робота для дизайнерів
  'normrabota',            // Норм работа: діджитал-вакансії (144 тис.)
];
// Канали, додані в оновленнях: з'являються в списку один раз, навіть якщо налаштування вже збережені
const ADDED_CHANNELS = {
  2: ['frontend_remote', 'forfrontend'],
  3: ['Visionisland', 'bbe_jobs', 'designer_ru', 'Vakansi_Rus', 'fordesigner', 'freelancetaverna', 'design_vacancy', 'designer_vacancies', 'designer_work', 'rabota_design', 'rabotadesign', 'normrabota'],
};
const CFG_VERSION = 3;

// Стоп-слова: замовлення з ними не надсилаються (за замовчуванням відсіює ринок рф). Змінюється командою /stop.
const DEFAULT_STOP = [
  '₽', 'руб', 'рубл', 'москв', 'санкт-петербург', 'спб', 'россия', 'россии', 'рф',
  'wildberries', 'вайлдберриз', 'ozon', 'озон', 'вконтакте', 'vk.com',
];

const DEFAULT_CFG = {
  owner: null,
  paused: false,
  cats: { webflow: true, sites: true, layout: true, design: true },
  off: [],                 // вимкнені вбудовані джерела: fh, djinni, dou, jobicy
  channels: DEFAULT_CHANNELS,
  rss: [],                 // свої RSS-стрічки (наприклад, Google Alerts)
  words: [],               // свої ключові слова
  stop: DEFAULT_STOP,
  minBudget: 0,            // мінімальний бюджет у $ (0 — без обмеження)
  maxAgeH: 24,             // не надсилати замовлення, старші за стільки годин
  ai: true,                // використовувати ШІ, якщо є GEMINI_API_KEY
};

function normCfg(c) {
  const cfg = { ...DEFAULT_CFG, ...(c || {}) };
  cfg.cats = { ...DEFAULT_CFG.cats, ...((c && c.cats) || {}) };
  for (const k of ['off', 'channels', 'rss', 'words', 'stop']) if (!Array.isArray(cfg[k])) cfg[k] = DEFAULT_CFG[k].slice();
  if (c && (c.v || 1) < CFG_VERSION) {
    for (let v = (c.v || 1) + 1; v <= CFG_VERSION; v++) {
      for (const ch of ADDED_CHANNELS[v] || []) if (!cfg.channels.some((x) => x.toLowerCase() === ch.toLowerCase())) cfg.channels.push(ch);
    }
  }
  cfg.v = CFG_VERSION;
  return cfg;
}

function normState(s) {
  return {
    cur: {},      // останній номер на джерело (для джерел з наростаючими номерами)
    recent: {},   // останні ключі на джерело (для RSS)
    last: {},     // коли джерело перевіряли востаннє (мс)
    err: {},      // помилки джерел: { n, at, msg }
    ok: {},       // коли джерело востаннє відповіло нормально
    sent: [],     // ключі вже надісланих замовлень (щоб одне й те саме не прийшло двічі з різних джерел)
    total: 0,
    day: { d: '', n: 0 },
    queued: 0,
    lastRun: 0,
    ...(s || {}),
  };
}

function parseAll(pair) {
  const [c, s] = pair || [];
  return { cfg: normCfg(c ? JSON.parse(c) : null), state: normState(s ? JSON.parse(s) : null) };
}

async function loadAll() {
  if (!redisConf()) return { cfg: normCfg(null), state: normState(null), noRedis: true };
  return parseAll(await redis('MGET', K.cfg, K.state));
}

async function loadCfg() {
  if (!redisConf()) return normCfg(null);
  const c = await redis('GET', K.cfg);
  return normCfg(c ? JSON.parse(c) : null);
}

const saveCfg = (cfg) => redis('SET', K.cfg, JSON.stringify(cfg));

function ownerId(cfg) {
  return String(process.env.OWNER_CHAT_ID || cfg.owner || '');
}

// ---------- Час ----------
function wall(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute };
}

const z = (n) => String(n).padStart(2, '0');
function fmtTime(ms) {
  const w = wall(ms), n = wall(Date.now());
  const t = `${z(w.h)}:${z(w.mi)}`;
  return w.d === n.d && w.mo === n.mo && w.y === n.y ? `сьогодні о ${t}` : `${z(w.d)}.${z(w.mo)} о ${t}`;
}
function dayKey(ms = Date.now()) {
  const w = wall(ms);
  return `${w.y}-${z(w.mo)}-${z(w.d)}`;
}
function ago(ms) {
  if (!ms) return 'ще ні';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'щойно';
  if (m < 60) return `${m} хв тому`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} год тому`;
  return `${Math.round(h / 24)} дн тому`;
}

module.exports = {
  TZ, K, redis, pipeline, redisConf, tg, send, edit, escapeHtml, escapeAttr,
  DEFAULT_CFG, DEFAULT_CHANNELS, DEFAULT_STOP, normCfg, normState, parseAll, loadAll, loadCfg, saveCfg, ownerId,
  wall, fmtTime, dayKey, ago,
};
