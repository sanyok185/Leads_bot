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
const K = { cfg: 'lead:cfg', state: 'lead:state', lock: 'lead:lock', queue: 'lead:queue', history: 'lead:history' };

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

// Кнопка «Кабінет» біля поля вводу — відкриває кабінет усередині Telegram (міні-застосунок)
async function setCabinetButton(chatId, host) {
  if (!chatId || !host || !process.env.LEADS_SECRET) return null;
  return tg('setChatMenuButton', {
    chat_id: chatId,
    menu_button: { type: 'web_app', text: 'Кабінет', web_app: { url: `https://${host}/api/cabinet?key=${encodeURIComponent(process.env.LEADS_SECRET)}` } },
  });
}

const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

// ---------- Налаштування та стан ----------
// Публічні Telegram-канали, де часто бувають замовлення на сайти (перевірено 08.12.2026: живі й відкриті).
const DEFAULT_CHANNELS = [
  'seaofwork',             // Море роботи на фрилансі: Freelancehunt, Weblancer, freelance.ua (UA)
  'freelance_for_ukraine', // Український Freelance (UA)
  'DesJobUa',              // DezJob: робота для UX, UI, Web та Graph дизайнерів
  'cresume',               // Крезюме: вакансії в креативних індустріях
  'freelance_work_Ukraine',// Фріланс IT/Design/Marketing
  'digital_masons',        // Digital masons: діджитал-вакансії
  'prjctr',                // Projector: дизайн, маркетинг, продакт
  'happymonday',           // Happy Monday: креативні індустрії
  'bazuwork',              // Базу збирає вакансії
  'lobbyx',                // Lobby X
  'freelancerinua',        // Фрілансер UA
  'freelance_in_ukraine',  // Фріланс в Україні
  'FreelancehuntJobs',     // Вакансії Freelancehunt (лендінги, верстка, фронтенд)
  'wannaworkua',           // Wanna Work: вакансії IT / Digital
];
// Канали, додані в оновленнях: з'являються в списку один раз, навіть якщо налаштування вже збережені
const ADDED_CHANNELS = {
  2: ['frontend_remote', 'forfrontend'],
  3: ['Visionisland', 'bbe_jobs', 'designer_ru', 'Vakansi_Rus', 'fordesigner', 'freelancetaverna', 'design_vacancy', 'designer_vacancies', 'designer_work', 'rabota_design', 'rabotadesign', 'normrabota'],
};
// Канали, прибрані в оновленнях (російськомовні): зникають і з уже збережених налаштувань
const REMOVED_CHANNELS = {
  4: ['allgigs', 'designhunters', 'designbirzha', 'digitaltender', 'FreeWorkFeed', 'FrWork3', 'freegolup', 'tildajobs',
    'frontend_remote', 'forfrontend', 'Visionisland', 'bbe_jobs', 'designer_ru', 'Vakansi_Rus', 'fordesigner',
    'freelancetaverna', 'design_vacancy', 'designer_vacancies', 'designer_work', 'rabota_design', 'rabotadesign', 'normrabota'],
};
ADDED_CHANNELS[5] = ['DesJobUa', 'cresume', 'freelance_work_Ukraine', 'digital_masons', 'prjctr', 'happymonday', 'bazuwork', 'lobbyx', 'freelancerinua', 'freelance_in_ukraine'];
ADDED_CHANNELS[6] = ['FreelancehuntJobs', 'wannaworkua'];
const CFG_VERSION = 6;

// Стоп-слова: замовлення з ними не надсилаються (за замовчуванням відсіює ринок рф). Змінюється командою /stop.
const DEFAULT_STOP = [
  '₽', 'руб', 'рубл', 'москв', 'санкт-петербург', 'спб', 'россия', 'россии', 'рф',
  'wildberries', 'вайлдберриз', 'ozon', 'озон', 'вконтакте', 'vk.com',
];

// Платформи, під які ти не робиш: замовлення з ними не надсилаються, якщо поруч немає Webflow
const DEFAULT_PLATFORMS = [
  'opencart', 'опенкарт', 'wordpress', 'вордпрес', 'woocommerce', 'elementor', 'shopify', 'wix', 'tilda', 'тильд', 'тільд',
  'bitrix', 'битрикс', 'бітрікс', 'joomla', 'magento', 'prestashop', 'drupal', 'horoshop', 'хорошоп', 'prom.ua', 'squarespace',
];

const DEFAULT_CFG = {
  owner: null,
  paused: false,
  cats: { webflow: true, sites: true, layout: true },
  off: [],                 // вимкнені вбудовані джерела: fh, djinni, dou, jobicy
  channels: DEFAULT_CHANNELS,
  rss: [],                 // свої RSS-стрічки (наприклад, Google Alerts)
  words: [],               // свої ключові слова
  stop: DEFAULT_STOP,
  platforms: DEFAULT_PLATFORMS,
  minBudget: 0,            // мінімальний бюджет у $ (0 — без обмеження)
  maxAgeH: 24,             // не надсилати замовлення, старші за стільки годин
  ai: true,                // використовувати ШІ, якщо є GEMINI_API_KEY
  folder: 'Замовлення',    // папка в Telegram, чати з якої бот читає через твій акаунт
  accountOn: false,        // чи підключено акаунт (вмикається після входу на /api/tg-login)
  host: null,              // адреса бота на Vercel (запам'ятовується під час setup)
};

function normCfg(c) {
  const cfg = { ...DEFAULT_CFG, ...(c || {}) };
  cfg.cats = { ...DEFAULT_CFG.cats, ...((c && c.cats) || {}) };
  for (const k of ['off', 'channels', 'rss', 'words', 'stop', 'platforms']) if (!Array.isArray(cfg[k])) cfg[k] = DEFAULT_CFG[k].slice();
  if (c && (c.v || 1) < CFG_VERSION) {
    for (let v = (c.v || 1) + 1; v <= CFG_VERSION; v++) {
      for (const ch of ADDED_CHANNELS[v] || []) if (!cfg.channels.some((x) => x.toLowerCase() === ch.toLowerCase())) cfg.channels.push(ch);
      const gone = new Set((REMOVED_CHANNELS[v] || []).map((x) => x.toLowerCase()));
      cfg.channels = cfg.channels.filter((x) => !gone.has(x.toLowerCase()));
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
  TZ, K, redis, pipeline, redisConf, tg, send, edit, setCabinetButton, escapeHtml, escapeAttr,
  DEFAULT_CFG, DEFAULT_CHANNELS, DEFAULT_STOP, DEFAULT_PLATFORMS, normCfg, normState, parseAll, loadAll, loadCfg, saveCfg, ownerId,
  wall, fmtTime, dayKey, ago,
};
