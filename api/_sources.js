// Джерела замовлень. Кожне повертає список однакових за формою записів:
// { key, n?, title, text, url, date, budget?, who?, tags?, links?, lines? }
//   key — унікальний ключ, n — наростаючий номер (для джерел, де нові мають більший номер)

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TIMEOUT_MS = 10000;

async function get(url, { json = false, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'uk,en;q=0.8', ...headers },
      redirect: 'follow',
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return json ? r.json() : r.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'не відповідає (таймаут)' : e.message);
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Текст з HTML ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•' };
function decode(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] != null ? ENT[n.toLowerCase()] : m));
}
function stripTags(html) {
  return decode(String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ---------- Курси для порівняння бюджету (приблизні) ----------
const RATES = { USD: 1, EUR: 1.1, GBP: 1.3, UAH: 0.024, PLN: 0.27, INR: 0.012, AUD: 0.66, CAD: 0.72, NZD: 0.6, SGD: 0.75, HKD: 0.13, CHF: 1.15, SEK: 0.1, NOK: 0.1, DKK: 0.15, CZK: 0.045, RUB: 0.011 };
const money = (n) => Math.round(n).toLocaleString('uk-UA').replace(/ /g, ' ');
function budgetOf(min, max, cur, rate) {
  const lo = Number(min) || 0, hi = Number(max) || lo;
  if (!hi) return null;
  const r = rate || RATES[cur] || null;
  const text = lo && lo !== hi ? `${money(lo)}–${money(hi)} ${cur}` : `${money(hi)} ${cur}`;
  return { text, usd: r ? hi * r : null };
}

// ---------- Freelancehunt (відкритий API, без ключа) ----------
// Рубрики: 124 HTML & CSS, 43 Веб-дизайн, 96 Створення сайтів, 99 Веб-програмування
// Дві стрічки: веб-рубрики й усі нові проєкти (Webflow буває й у дизайні, no-code чи маркетингу)
async function freelancehunt() {
  const [web, all] = await Promise.all([
    get('https://api.freelancehunt.com/v2/projects?filter%5Bskill_id%5D=124,43,96,99', { json: true }),
    get('https://api.freelancehunt.com/v2/projects', { json: true }).catch(() => ({ data: [] })),
  ]);
  const seen = new Set();
  const list = [...(web.data || []), ...(all.data || [])].filter((p) => (seen.has(p.id) ? false : seen.add(p.id)));
  return list.map((p) => {
    const a = p.attributes || {};
    const e = a.employer || {};
    const name = [e.first_name, e.last_name].filter(Boolean).join(' ') || e.login;
    const who = name ? `${name}${e.completed_projects ? ` · завершених проєктів: ${e.completed_projects}` : ' · новий замовник'}` : null;
    return {
      key: `fh:${p.id}`,
      n: Number(p.id),
      title: oneLine(a.name),
      text: a.description_html ? stripTags(a.description_html) : String(a.description || '').trim(),
      url: (p.links && p.links.self && p.links.self.web) || `https://freelancehunt.com/project/${p.id}.html`,
      date: Date.parse(a.published_at) || Date.now(),
      budget: a.budget ? budgetOf(a.budget.amount, a.budget.amount, a.budget.currency) : null,
      who,
      tags: [...(a.skills || []).map((s) => s.name), ...(a.tags || []).map((t) => t.name)],
      via: 'Відгук через Freelancehunt',
    };
  });
}

// ---------- RSS / Atom (Djinni, Google Alerts, будь-яка стрічка) ----------
function tagText(block, name) {
  const m = block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}
function unGoogle(url) {
  const m = String(url).match(/[?&]url=([^&]+)/);
  return /google\.[a-z.]+\/url/.test(url) && m ? decodeURIComponent(m[1]) : url;
}
async function rss(url, prefix) {
  const xml = await get(url, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];
  if (!blocks.length && !/<(rss|feed|rdf)/i.test(xml)) throw new Error('це не RSS-стрічка');
  return blocks.map((b) => {
    let link = stripTags(tagText(b, 'link'));
    if (!link) {
      const m = b.match(/<link\b[^>]*href="([^"]+)"/i);
      link = m ? decode(m[1]) : '';
    }
    link = unGoogle(decode(link));
    const guid = stripTags(tagText(b, 'guid')) || stripTags(tagText(b, 'id')) || link;
    const title = oneLine(stripTags(stripTags(tagText(b, 'title'))));
    const body = stripTags(decode(tagText(b, 'description') || tagText(b, 'content') || tagText(b, 'summary') || tagText(b, 'content:encoded')));
    const date = Date.parse(stripTags(tagText(b, 'pubDate') || tagText(b, 'updated') || tagText(b, 'published'))) || Date.now();
    return { key: `${prefix}:${guid}`.slice(0, 300), title, text: body, url: link, date };
  });
}

async function djinni() {
  return rss('https://djinni.co/jobs/rss/', 'dj');
}

// freelance.ua — RSS усіх нових замовлень; рубрика підказує тему
async function freelanceUa() {
  const xml = await get('https://freelance.ua/orders/rss', { headers: { Accept: 'application/rss+xml, application/xml' } });
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  return blocks.map((b) => {
    const link = stripTags(tagText(b, 'link'));
    const cat = stripTags(decode(tagText(b, 'category')));
    const forced = [];
    if (/Розробка сайтів/i.test(cat) && /під ключ|лендінг|landing|інтернет-магазин|корпоратив|візитк/i.test(cat)) forced.push('sites');
    if (/верстк/i.test(cat)) forced.push('layout');
    const m = link.match(/orders\/(\d+)/);
    const desc = stripTags(decode(tagText(b, 'description')));
    let title = oneLine(stripTags(decode(tagText(b, 'title'))));
    if (title.length < 15) title = `${title} — ${oneLine(desc).slice(0, 90)}`; // «сайт» → додаємо початок опису
    return {
      key: `fua:${m ? m[1] : link}`,
      title,
      text: `${cat ? `Рубрика: ${cat}\n` : ''}${desc}`,
      url: link,
      date: Date.parse(stripTags(tagText(b, 'pubDate'))) || Date.now(),
      forceCats: forced,
      via: 'Відгук на freelance.ua',
    };
  });
}

// robota.ua — відкритий API пошуку вакансій
// Лише неповна зайнятість (scheduleId=2) і проєктна робота (5) — повний день не цікавить
async function robotaUa() {
  const words = ['webflow', 'сайт', 'верстальник', 'розробник сайтів', 'frontend', 'лендінг'];
  const reqs = [];
  for (const w of words) for (const sch of [2, 5]) reqs.push(get(`https://api.robota.ua/vacancy/search?keyWords=${encodeURIComponent(w)}&scheduleId=${sch}&count=20`, { json: true }).catch(() => ({ documents: [] })));
  const res = await Promise.all(reqs);
  const seen = new Set();
  const out = [];
  for (const d of res) for (const v of d.documents || []) {
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    const pay = v.salaryFrom || v.salaryTo ? budgetOf(v.salaryFrom, v.salaryTo || v.salaryFrom, 'UAH') : v.salary ? budgetOf(v.salary, v.salary, 'UAH') : null;
    if (pay) pay.text += ' / міс';
    out.push({
      key: `robota:${v.id}`,
      title: `${oneLine(v.name)}${v.companyName ? ` — ${oneLine(v.companyName)}` : ''}`,
      text: `${[v.cityName, v.dateTxt].filter(Boolean).join(' · ')}\n${stripTags(decode(v.shortDescription || ''))}`,
      url: `https://robota.ua/company${v.notebookId}/vacancy${v.id}`,
      date: Date.parse(v.date) || Date.now(),
      budget: pay ? { ...pay, usd: null } : null,
      via: 'Відгук на robota.ua',
    });
  }
  return out;
}

// Remotive — віддалена робота; беремо лише контракти, фріланс і part-time
async function remotive() {
  const words = ['webflow', 'web developer', 'website', 'frontend', 'landing page'];
  const res = await Promise.all(words.map((w) => get(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(w)}&limit=50`, { json: true }).catch(() => ({ jobs: [] }))));
  const seen = new Set();
  const out = [];
  for (const d of res) for (const j of d.jobs || []) {
    if (seen.has(j.id) || !/contract|freelance|part_time/.test(j.job_type || '')) continue;
    seen.add(j.id);
    const type = { contract: 'контракт', freelance: 'фріланс', part_time: 'part-time' }[j.job_type] || j.job_type;
    out.push({
      key: `remotive:${j.id}`,
      title: `${oneLine(decode(j.title))}${j.company_name ? ` — ${oneLine(decode(j.company_name))}` : ''}`,
      text: `${type}${j.candidate_required_location ? ` · ${j.candidate_required_location}` : ''}${j.salary ? ` · ${j.salary}` : ''}\n${stripTags(j.description || '').slice(0, 2500)}`,
      url: j.url,
      date: Date.parse(j.publication_date) || Date.now(),
      via: 'Відгук на сайті вакансії',
    });
  }
  return out;
}

// Himalayas — віддалені вакансії з типом зайнятості; явний Full Time відкидаємо
async function himalayas() {
  const words = ['webflow', 'figma to webflow', 'landing page developer', 'website developer', 'web developer contract'];
  const res = await Promise.all(words.map((w) => get(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(w)}`, { json: true }).catch(() => ({ jobs: [] }))));
  const seen = new Set();
  const out = [];
  for (const d of res) for (const j of d.jobs || []) {
    const id = j.guid || j.applicationLink;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (/full/i.test(j.employmentType || '')) continue;
    const type = { Contractor: 'контракт', 'Part Time': 'part-time', Temporary: 'тимчасово', Intern: 'стажування' }[j.employmentType] || j.employmentType || '';
    const pay = j.maxSalary ? budgetOf(j.minSalary, j.maxSalary, j.currency || 'USD') : null;
    if (pay && j.salaryPeriod) pay.text += ` / ${j.salaryPeriod}`;
    out.push({
      key: `him:${id}`,
      title: `${oneLine(decode(j.title))}${j.companyName ? ` — ${oneLine(decode(j.companyName))}` : ''}`,
      text: `${[type, (j.locationRestrictions || []).join(', ')].filter(Boolean).join(' · ')}\n${stripTags(j.excerpt || j.description || '').slice(0, 2000)}`,
      url: j.applicationLink,
      date: (Number(j.pubDate) || 0) * 1000 || Date.now(),
      budget: pay && j.salaryPeriod && !/year/i.test(j.salaryPeriod) ? { ...pay, usd: null } : null,
      via: 'Відгук на Himalayas',
    });
  }
  return out;
}

// We Work Remotely — розділи frontend і дизайн
async function weWorkRemotely() {
  const cats = ['remote-front-end-programming-jobs', 'remote-design-jobs'];
  const lists = await Promise.all(cats.map((c) => rss(`https://weworkremotely.com/categories/${c}.rss`, 'wwr').catch(() => [])));
  const seen = new Set();
  return lists.flat().filter((x) => (seen.has(x.key) ? false : seen.add(x.key))).map((x) => ({ ...x, via: 'Відгук на We Work Remotely' }));
}

// Happy Monday — пошук на сайті happymonday.ua (картки вакансій зі сторінки)
async function happyMonday() {
  const words = ['webflow', 'лендінг', 'верстальник', 'frontend', 'розробник сайтів', 'web developer'];
  const pages = await Promise.all(words.map((w) => get(`https://happymonday.ua/jobs-search?search=${encodeURIComponent(w)}`).catch(() => '')));
  const seen = new Set();
  const out = [];
  for (const html of pages) {
    for (const card of html.split(/<div class="job_card[ "]/).slice(1)) {
      const t = card.match(/href="\/jobs\/(\d+)[^"]*">([^<]+)<\/a>/);
      if (!t || seen.has(t[1])) continue;
      seen.add(t[1]);
      const co = card.match(/job_card_company"[^>]*>\s*<span>([\s\S]*?)<\/span>/);
      const plates = [...card.matchAll(/class="job_plate[^"]*">([\s\S]*?)<\/span>/g)].map((m) => oneLine(stripTags(m[1]))).filter((x) => x && !/Останнє оновлення/.test(x));
      out.push({
        key: `hm:${t[1]}`,
        title: `${oneLine(decode(t[2]))}`,
        text: [co ? `Компанія: ${oneLine(stripTags(co[1]))}` : '', plates.join(' · ')].filter(Boolean).join('\n'),
        url: `https://happymonday.ua/jobs/${t[1]}`,
        date: Date.now(), // точної дати в картці немає — нове бачимо за номером, якого ще не було
        via: 'Відгук на Happy Monday',
      });
    }
  }
  return out;
}

// Threads — офіційний пошук (потрібен THREADS_TOKEN і дозвіл threads_keyword_search від Meta).
// Токен живе 60 днів; бот сам оновлює його раз на тиждень і тримає в базі (lead:thtoken).
async function threadsToken() {
  const { redis, redisConf } = require('./_lib');
  let saved = null;
  if (redisConf()) {
    try { saved = JSON.parse((await redis('GET', 'lead:thtoken')) || 'null'); } catch (e) { saved = null; }
  }
  const envTok = process.env.THREADS_TOKEN;
  // Новий токен у Vercel важливіший за збережений (якщо його замінили вручну)
  if (!saved || (envTok && saved.src !== envTok)) saved = { t: envTok, src: envTok, at: Date.now() };
  if (Date.now() - saved.at > 7 * 86400e3) {
    try {
      const r = await get(`https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(saved.t)}`, { json: true });
      if (r.access_token) saved = { t: r.access_token, src: envTok, at: Date.now() };
    } catch (e) { /* лишаємо старий, спробуємо наступного разу */ }
  }
  if (redisConf()) await redis('SET', 'lead:thtoken', JSON.stringify(saved));
  return saved.t;
}

async function threads() {
  const token = await threadsToken();
  const words = ['webflow', 'потрібен сайт', 'зробити сайт', 'шукаю розробника сайту', 'потрібен лендінг', 'looking for webflow developer', 'need a website'];
  const res = await Promise.all(words.map(async (w) => {
    const u = `https://graph.threads.net/v1.0/keyword_search?q=${encodeURIComponent(w)}&search_type=RECENT&fields=id,text,permalink,timestamp,username&limit=25&access_token=${encodeURIComponent(token)}`;
    try {
      return await get(u, { json: true });
    } catch (e) {
      if (/HTTP 4\d\d/.test(e.message)) throw new Error(`Threads не пускає: ${e.message} (перевір THREADS_TOKEN і дозвіл threads_keyword_search)`);
      return { data: [] };
    }
  }));
  const seen = new Set();
  const out = [];
  for (const d of res) for (const p of d.data || []) {
    if (!p.text || seen.has(p.id)) continue;
    seen.add(p.id);
    const lines = String(p.text).split('\n').map((l) => l.trim()).filter(Boolean);
    out.push({
      key: `thr:${p.id}`,
      title: oneLine(lines[0] || '').slice(0, 200),
      text: lines.slice(1).join('\n'),
      url: p.permalink,
      date: Date.parse(p.timestamp) || Date.now(),
      who: p.username ? `@${p.username}` : null,
      via: p.username ? `Написати в Threads: threads.com/@${p.username}` : 'Відповісти в Threads',
    });
  }
  return out;
}

// DOU — вакансії за запитом «webflow»
async function dou() {
  return rss('https://jobs.dou.ua/vacancies/feeds/?search=webflow', 'dou');
}

// Jobicy — віддалені вакансії з тегом Webflow (лише ті, де шукають саме розробника чи дизайнера сайтів)
async function jobicy() {
  const d = await get('https://jobicy.com/api/v2/remote-jobs?tag=webflow&count=50', { json: true });
  return (d.jobs || [])
    .filter((j) => /webflow|web\s*(?:site|developer|designer)|website|front[\s-]?end|landing|no[\s-]?code/i.test(j.jobTitle || ''))
    .filter((j) => { const t = (j.jobType || []).join(' '); return !/full/i.test(t) || /part|contract|freelance|temporary/i.test(t); }) // явний full-time — ні
    .map((j) => ({
      key: `jobicy:${j.id}`,
      title: `${oneLine(decode(j.jobTitle))}${j.companyName ? ` — ${oneLine(decode(j.companyName))}` : ''}`,
      text: `${(j.jobType || []).join(', ')}${j.jobGeo ? ` · ${j.jobGeo}` : ''}\n${stripTags(decode(j.jobExcerpt || ''))}`,
      url: j.url,
      date: Date.parse(j.pubDate) || Date.now(),
      budget: j.salaryMax ? budgetOf(j.salaryMin, j.salaryMax, j.salaryCurrency || 'USD') : null,
      via: 'Відгук на сайті вакансії',
    }));
}


// ---------- Hacker News: щомісячна гілка «Freelancer? Seeking freelancer?» ----------
async function hackerNews() {
  const since = Math.floor(Date.now() / 1000) - 3 * 86400;
  const d = await get(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent('"SEEKING FREELANCER"')}&tags=comment&numericFilters=created_at_i>${since}&hitsPerPage=50`, { json: true });
  return (d.hits || [])
    .filter((h) => /seeking\s+freelancer/i.test(h.comment_text || ''))
    .map((h) => {
      const text = stripTags(decode((h.comment_text || '').replace(/<p>/g, '\n')));
      const first = text.replace(/^\s*seeking\s+freelancer\s*[-–—:|]*\s*/i, '').split('\n')[0];
      return {
        key: `hn:${h.objectID}`,
        title: oneLine(first).slice(0, 140) || 'Seeking freelancer',
        text,
        url: `https://news.ycombinator.com/item?id=${h.objectID}`,
        date: (h.created_at_i || 0) * 1000 || Date.now(),
        via: 'Відповідь у гілці Hacker News або контакт з тексту',
      };
    });
}

// ---------- Bluesky: пошук постів «потрібен сайт» (потрібен пароль застосунку) ----------
const BSKY_QUERIES = ['потрібен сайт', 'потрібно зробити сайт', 'шукаю розробника сайту', 'потрібен лендінг', 'шукаю webflow', 'need a website developer', 'looking for a web developer', 'looking for a webflow developer', 'hiring webflow', 'need a landing page'];
async function bluesky() {
  const r = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: process.env.BSKY_HANDLE, password: process.env.BSKY_APP_PASSWORD }),
  });
  if (!r.ok) throw new Error(`Bluesky вхід: HTTP ${r.status}`);
  const { accessJwt } = await r.json();
  const since = new Date(Date.now() - 86400000).toISOString();
  const out = [];
  for (const q of BSKY_QUERIES) {
    const d = await get(`https://bsky.social/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&since=${since}&limit=25`, { json: true, headers: { Authorization: `Bearer ${accessJwt}` } }).catch(() => ({ posts: [] }));
    for (const p of d.posts || []) {
      const text = (p.record && p.record.text) || '';
      const rkey = (p.uri || '').split('/').pop();
      const handle = p.author && p.author.handle;
      out.push({
        key: `bsky:${p.uri}`,
        title: oneLine(text).slice(0, 120),
        text,
        url: `https://bsky.app/profile/${handle}/post/${rkey}`,
        date: Date.parse(p.indexedAt || (p.record && p.record.createdAt)) || Date.now(),
        via: `Bluesky: @${handle}`,
      });
    }
  }
  return out.filter((x, i) => out.findIndex((y) => y.key === x.key) === i);
}

// ---------- Brave Search: пошук по всьому вебу за останню добу (потрібен ключ) ----------
const WEB_QUERIES = ['"потрібен сайт" OR "потрібно зробити сайт" OR "потрібна розробка сайту"', '"шукаю розробника сайту" OR "шукаємо розробника сайту" OR "шукаю веб-розробника"', '"потрібен лендінг" OR "потрібен лендинг" OR "зробити лендінг"', '"looking for a webflow developer" OR "need a webflow developer" OR "hiring webflow"', '"need a website built" OR "looking for someone to build a website"'];
async function braveWeb() {
  const q = WEB_QUERIES[Math.floor(Date.now() / 3600000) % WEB_QUERIES.length]; // щогодини наступний запит
  const d = await get(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&freshness=pd&count=20`, { json: true, headers: { Accept: 'application/json', 'X-Subscription-Token': process.env.BRAVE_API_KEY } });
  return ((d.web && d.web.results) || []).map((w) => ({
    key: `web:${hash(w.url)}`,
    title: oneLine(stripTags(decode(w.title || ''))),
    text: stripTags(decode([w.description, ...(w.extra_snippets || [])].join('\n'))),
    url: w.url,
    date: Date.parse(w.page_age) || Date.now(),
    via: `Сторінка ${(() => { try { return new URL(w.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } })()}`,
  }));
}

// ---------- Публічний Telegram-канал (сторінка t.me/s/…) ----------
async function telegramChannel(name) {
  const html = await get(`https://t.me/s/${encodeURIComponent(name)}`);
  if (!/tgme_widget_message_wrap/.test(html)) {
    if (/tgme_page_title/.test(html)) throw new Error('канал закритий для перегляду без входу або це не канал');
    throw new Error('канал не знайдено');
  }
  const title = decode((html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || name);
  const parts = html.split('<div class="tgme_widget_message_wrap').slice(1);
  const posts = [];
  for (const part of parts) {
    const pm = part.match(/data-post="([^"/]+)\/(\d+)"/);
    if (!pm) continue;
    const tm = part.match(/<div class="tgme_widget_message_text js-message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (!tm) continue; // лише фото/відео без тексту
    const dm = part.match(/<time datetime="([^"]+)"/);
    const am = part.match(/class="tgme_widget_message_from_author[^"]*"[^>]*>([\s\S]*?)<\/(?:span|a)>/);
    const lines = tm[1]
      .split(/<br\s*\/?>/i)
      .map((l) => ({
        text: oneLine(stripTags(l)),
        hrefs: [...l.matchAll(/<a\b[^>]*href="([^"]+)"/gi)].map((m) => decode(m[1])),
      }))
      .filter((l) => l.text || l.hrefs.length);
    posts.push({
      key: `tg:${name.toLowerCase()}/${pm[2]}`,
      n: Number(pm[2]),
      channel: pm[1],
      channelTitle: title,
      url: `https://t.me/${pm[1]}/${pm[2]}`,
      date: dm ? Date.parse(dm[1]) : Date.now(),
      author: am ? oneLine(stripTags(am[1])) : null,
      lines,
    });
  }
  return posts;
}

// ---------- Перелік джерел ----------
// every — як часто перевіряти (хвилин)
// mode: cursor — нові пости мають більший номер (Telegram); recent — пам'ятаємо ключі вже бачених (біржі можуть публікувати не по порядку)
const BUILTIN = [
// titleSites — «сайт під ключ» шукаємо лише в заголовку (на біржах в описах слово «website» буває всюди)
  { id: 'fh', name: 'Freelancehunt', every: 1, mode: 'recent', titleSites: true, fetch: freelancehunt },
  { id: 'fua', name: 'freelance.ua', every: 1, mode: 'recent', fetch: freelanceUa },
  { id: 'robota', name: 'robota.ua (part-time і проєктна)', every: 15, mode: 'recent', titleSites: true, roleCheck: true, vacancy: true, fetch: robotaUa },
  { id: 'djinni', name: 'Djinni (вакансії)', every: 10, mode: 'recent', titleSites: true, roleCheck: true, vacancy: true, fetch: djinni },
  { id: 'dou', name: 'DOU (вакансії Webflow)', every: 15, mode: 'recent', vacancy: true, fetch: dou, only: ['webflow'] },
  { id: 'jobicy', name: 'Jobicy (віддалені вакансії Webflow)', every: 30, mode: 'recent', vacancy: true, fetch: jobicy, only: ['webflow'] },
  { id: 'himalayas', name: 'Himalayas (контракт, part-time)', every: 20, mode: 'recent', titleSites: true, roleCheck: true, vacancy: true, fetch: himalayas },
  { id: 'happymonday', name: 'Happy Monday (сайт)', every: 30, mode: 'recent', titleSites: true, roleCheck: true, vacancy: true, fetch: happyMonday },
  { id: 'remotive', name: 'Remotive (контракт, фріланс, part-time)', every: 30, mode: 'recent', titleSites: true, roleCheck: true, vacancy: true, fetch: remotive },
];

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Канали з вакансіями (а не замовленнями): для них важить лише назва посади
const VACANCY_CHANNELS = new Set(['desjobua', 'cresume', 'digital_masons', 'prjctr', 'happymonday', 'bazuwork', 'lobbyx', 'freelancehuntjobs', 'wannaworkua', 'jobforukrainians', 'freelance_in_ukraine', 'freelancerinua']);

function sourcesFor(cfg) {
  const list = BUILTIN.filter((s) => !cfg.off.includes(s.id));
  for (const ch of cfg.channels) {
    list.push({ id: `tg:${ch.toLowerCase()}`, name: `@${ch}`, every: 1, mode: 'cursor', telegram: true, vacancy: VACANCY_CHANNELS.has(ch.toLowerCase()), fetch: () => telegramChannel(ch) });
  }
  // Твій Telegram-акаунт: чати й закриті канали з папки (бібліотеку завантажуємо лише тоді, коли вона потрібна)
  if (cfg.accountOn && process.env.TG_API_ID && process.env.TG_API_HASH) {
    list.push({
      id: 'acct', name: `Акаунт · папка «${cfg.folder}»`, every: 1, mode: 'self', telegram: true, account: true,
      fetch: (state) => require('./_account').fetchAccount(cfg, state).then((r) => r.posts),
    });
  }
  // Threads — лише коли є токен
  if (process.env.THREADS_TOKEN && !cfg.off.includes('threads')) {
    list.push({ id: 'threads', name: 'Threads', every: 10, mode: 'recent', needIntent: true, fetch: threads });
  }
  if (process.env.BSKY_HANDLE && process.env.BSKY_APP_PASSWORD && !cfg.off.includes('bsky')) {
    list.push({ id: 'bsky', name: 'Bluesky (пошук постів)', every: 10, mode: 'recent', needIntent: true, fetch: bluesky });
  }
  if (process.env.BRAVE_API_KEY && !cfg.off.includes('web')) {
    list.push({ id: 'web', name: 'Пошук по вебу (Brave)', every: 60, mode: 'recent', needIntent: true, fetch: braveWeb });
  }
  for (const url of cfg.rss) {
    const id = `rss:${hash(url)}`;
    let host = url;
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { /* лишаємо як є */ }
    list.push({ id, name: `RSS ${host}`, every: 5, mode: 'recent', fetch: () => rss(url, id) });
  }
  return list;
}

module.exports = { BUILTIN, sourcesFor, telegramChannel, rss, get, stripTags, decode, oneLine, hash, RATES };
