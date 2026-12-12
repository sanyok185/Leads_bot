// Сюди Telegram надсилає твої повідомлення й натискання кнопок (вебхук).
const { tg, send, edit, escapeHtml, loadAll, loadCfg, saveCfg, ownerId, DEFAULT_STOP, DEFAULT_PLATFORMS, setCabinetButton } = require('./_lib');
const { BUILTIN, telegramChannel, rss, hash } = require('./_sources');
const { CATS, boilerplateOf, leadsFromPost } = require('./_match');
const { run, statusText } = require('./_run');

const MAX_CHANNELS = 40;
const MAX_RSS = 10;

const HELP = [
  'Я стежу за біржами й Telegram-каналами і щойно там з\'являється замовлення на сайт, надсилаю його сюди з описом і контактом.',
  '',
  '<b>Що шукаю</b> (/topics): 🔥 Webflow · 🟢 сайти під ключ і лендінги · 💻 розробка на коді й верстка з Figma',
  '<b>Де</b> (/sources): Freelancehunt, freelance.ua, вакансії Djinni, DOU, robota.ua, Remotive, Jobicy та українські Telegram-канали. Якщо прямо вказано повний робочий день — не надсилаю',
  '',
  '➕ Додати канал: надішли посилання <i>t.me/канал</i>, <i>@канал</i> або перешли сюди будь-який пост із нього',
  '➕ Додати RSS (наприклад, Google Alerts): <code>/add https://…</code>',
  '🗑 Прибрати: /sources або <code>/del @канал</code>',
  '',
  '⭐ <code>/word framer</code> — шукати ще й за своїм словом (повторно — прибрати)',
  '🚫 <code>/stop слово</code> — не надсилати замовлення з цим словом; /stop — список',
  '🧩 <code>/platform wordpress</code> — не надсилати замовлення під чужі платформи (OpenCart, WordPress, Shopify… уже в списку)',
  '💰 <code>/budget 100</code> — не надсилати з бюджетом менше $100 (0 — вимкнути)',
  '🕒 <code>/age 24</code> — лише замовлення, свіжіші за 24 години (за замовчуванням)',
  '',
  '🔐 /account — читати ще й чати через твій акаунт (папка «Замовлення»)',
  '/status — що з джерелами · /check — перевірити зараз · /pause · /resume · /cabinet — кабінет',
  '🙈 під замовленням — прибрати його з чату',
].join('\n');

// ---------- Розбір введеного ----------
function channelName(s) {
  const t = String(s || '').trim();
  let m = t.match(/(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?([a-zA-Z][\w]{3,31})(?:\/\d+)?\/?$/);
  if (m) return m[1];
  m = t.match(/^@?([a-zA-Z][\w]{3,31})$/);
  return m ? m[1] : null;
}
const isPrivateLink = (s) => /(?:t|telegram)\.me\/(?:\+|joinchat\/)/i.test(s);
const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s || '').trim());

// ---------- Клавіатури ----------
function sourcesView(cfg) {
  const rows = BUILTIN.map((b) => [{ text: `${cfg.off.includes(b.id) ? '⬜️' : '✅'} ${b.name}`, callback_data: `src:${b.id}` }]);
  for (const ch of cfg.channels) rows.push([{ text: `🗑 @${ch}`, callback_data: `dch:${ch}` }]);
  for (const u of cfg.rss) rows.push([{ text: `🗑 RSS ${u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}`, callback_data: `drss:${hash(u)}` }]);
  const text = [
    '<b>Джерела</b>',
    'Біржі: натисни, щоб увімкнути чи вимкнути.',
    `Канали (${cfg.channels.length}) і RSS (${cfg.rss.length}): 🗑 — прибрати.`,
    '',
    'Додати канал: надішли посилання або перешли пост із нього.',
  ].join('\n');
  return { text, kb: rows };
}

function topicsView(cfg) {
  const rows = Object.entries(CATS).map(([id, c]) => [{ text: `${cfg.cats[id] !== false ? '✅' : '⬜️'} ${c.title}`, callback_data: `cat:${id}` }]);
  const words = cfg.words.length ? `\n\n⭐ Свої слова: ${cfg.words.map((w) => `<code>${escapeHtml(w)}</code>`).join(', ')}` : '';
  return { text: `<b>Які замовлення надсилати</b>\nНатисни, щоб увімкнути чи вимкнути.${words}`, kb: rows };
}

// ---------- Додавання джерел ----------
async function addChannel(cfg, name) {
  if (cfg.channels.some((c) => c.toLowerCase() === name.toLowerCase())) return `@${escapeHtml(name)} уже в списку.`;
  if (cfg.channels.length >= MAX_CHANNELS) return `Уже ${MAX_CHANNELS} каналів — це максимум. Прибери зайві в /sources.`;
  let posts;
  try {
    posts = await telegramChannel(name);
  } catch (e) {
    return `Не вийшло додати @${escapeHtml(name)}: ${escapeHtml(e.message)}.\n\nЯ читаю лише <b>публічні канали</b>, які відкриваються за адресою t.me/s/${escapeHtml(name)}. Групи-чати й закриті канали так не працюють.`;
  }
  cfg.channels.push(posts[0] ? posts[0].channel : name);
  await saveCfg(cfg);
  const src = { id: `tg:${name.toLowerCase()}`, name: `@${name}`, telegram: true };
  const ignore = boilerplateOf(posts, name);
  const hits = posts.reduce((n, p) => n + leadsFromPost(p, src, cfg, ignore).length, 0);
  return `✅ Додав @${escapeHtml(posts[0] ? posts[0].channel : name)}. Нові пости надсилатиму звідти.\nСеред останніх ${posts.length} постів підходящих було: ${hits}.`;
}

async function addRss(cfg, url) {
  if (cfg.rss.includes(url)) return 'Ця стрічка вже є.';
  if (cfg.rss.length >= MAX_RSS) return `Уже ${MAX_RSS} RSS — це максимум.`;
  let items;
  try {
    items = await rss(url, 'test');
  } catch (e) {
    return `Не вийшло прочитати стрічку: ${escapeHtml(e.message)}.`;
  }
  cfg.rss.push(url);
  await saveCfg(cfg);
  return `✅ Додав RSS (записів у стрічці: ${items.length}). Нові надсилатиму, якщо вони про сайти чи Webflow.`;
}

function toggle(list, word) {
  const i = list.findIndex((w) => w.toLowerCase() === word.toLowerCase());
  if (i >= 0) { list.splice(i, 1); return false; }
  list.push(word);
  return true;
}

async function checkNow(chatId) {
  const r = await run({ force: true });
  if (r.skipped) return send(chatId, `⏳ ${r.skipped}, спробуй за хвилину.`);
  const errs = Object.entries(r.errors);
  const lines = [`🔎 Перевірив джерел: ${r.checked.length}. Нових замовлень: ${r.found}${r.queued ? `, у черзі: ${r.queued}` : ''}.`];
  if (errs.length) lines.push('', ...errs.map(([n, m]) => `⚠️ ${escapeHtml(n)}: ${escapeHtml(m)}`));
  return send(chatId, lines.join('\n'));
}

// ---------- Повідомлення ----------
async function onMessage(msg) {
  const chatId = msg.chat.id;
  let cfg = await loadCfg();
  let owner = ownerId(cfg);
  if (!owner) {
    if (msg.chat.type !== 'private') return;
    cfg.owner = String(chatId);
    await saveCfg(cfg);
    owner = cfg.owner;
    await send(chatId, `👋 Привіт! Тепер це твій бот.\n\n${HELP}`);
    await send(chatId, '🔎 Перевіряю джерела вперше. Замовлення за останню добу (до 6) надішлю одразу, далі — лише нові.');
    return checkNow(chatId);
  }
  if (String(chatId) !== owner) return send(chatId, 'Це приватний бот 🙂');

  // Пересланий пост із каналу → додаємо канал
  const fwd = (msg.forward_origin && msg.forward_origin.chat) || msg.forward_from_chat;
  if (fwd) {
    if (fwd.type === 'channel' && fwd.username) return send(chatId, await addChannel(cfg, fwd.username));
    return send(chatId, 'Цей канал без публічного посилання (або це група), тож читати його без входу я не можу.');
  }

  const text = String(msg.text || '').trim();
  const [cmdRaw, ...restParts] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
  const arg = restParts.join(' ').trim();

  switch (cmd) {
    case '/start':
    case '/help':
      if (cfg.host) await setCabinetButton(chatId, cfg.host);
      return send(chatId, HELP);

    case '/status': {
      const { cfg: c, state } = await loadAll();
      return send(chatId, statusText(c, state));
    }

    case '/sources': {
      const v = sourcesView(cfg);
      return send(chatId, v.text, v.kb);
    }

    case '/topics': {
      const v = topicsView(cfg);
      return send(chatId, v.text, v.kb);
    }

    case '/add': {
      if (!arg) return send(chatId, 'Надішли так: <code>/add @канал</code>, <code>/add t.me/канал</code> або <code>/add https://…rss</code>');
      if (isPrivateLink(arg)) return send(chatId, 'Це запрошення в закритий чат чи канал — їх без входу в акаунт читати не можна. Підходять лише публічні канали.');
      const ch = channelName(arg);
      if (ch) return send(chatId, await addChannel(cfg, ch));
      if (isUrl(arg)) return send(chatId, await addRss(cfg, arg));
      return send(chatId, 'Не зрозумів, що додати. Приклад: <code>/add @seaofwork</code>');
    }

    case '/del': {
      if (!arg) return send(chatId, 'Наприклад: <code>/del @канал</code>. Або відкрий /sources і натисни 🗑.');
      const ch = channelName(arg);
      const i = ch ? cfg.channels.findIndex((c) => c.toLowerCase() === ch.toLowerCase()) : -1;
      if (i >= 0) {
        cfg.channels.splice(i, 1);
        await saveCfg(cfg);
        return send(chatId, `🗑 Прибрав @${escapeHtml(ch)}.`);
      }
      const r = cfg.rss.indexOf(arg);
      if (r >= 0) {
        cfg.rss.splice(r, 1);
        await saveCfg(cfg);
        return send(chatId, '🗑 Прибрав RSS.');
      }
      return send(chatId, 'Такого джерела немає. Список: /sources');
    }

    case '/word': {
      if (!arg) {
        const list = cfg.words.length ? cfg.words.map((w) => `<code>${escapeHtml(w)}</code>`).join(', ') : 'поки немає';
        return send(chatId, `⭐ Свої ключові слова: ${list}\n\nДодати чи прибрати: <code>/word framer</code>`);
      }
      const added = toggle(cfg.words, arg);
      await saveCfg(cfg);
      return send(chatId, added ? `⭐ Шукатиму ще й «${escapeHtml(arg)}».` : `Прибрав «${escapeHtml(arg)}».`);
    }

    case '/stop': {
      if (!arg) {
        const list = cfg.stop.length ? cfg.stop.map((w) => `<code>${escapeHtml(w)}</code>`).join(', ') : 'немає';
        return send(chatId, `🚫 Не надсилаю замовлення, де є: ${list}\n\nДодати чи прибрати: <code>/stop слово</code>\nПовернути початковий список: <code>/stop reset</code>`);
      }
      if (arg.toLowerCase() === 'reset') {
        cfg.stop = DEFAULT_STOP.slice();
        await saveCfg(cfg);
        return send(chatId, '🚫 Повернув початковий список стоп-слів.');
      }
      const added = toggle(cfg.stop, arg);
      await saveCfg(cfg);
      return send(chatId, added ? `🚫 Замовлення зі словом «${escapeHtml(arg)}» більше не надсилатиму.` : `Прибрав стоп-слово «${escapeHtml(arg)}».`);
    }

    case '/platform': {
      if (!arg) return send(chatId, `🧩 Не надсилаю замовлення під ці платформи (якщо немає Webflow): ${cfg.platforms.map((w) => `<code>${escapeHtml(w)}</code>`).join(', ') || 'немає'}\n\nДодати чи прибрати: <code>/platform wordpress</code>\nПочатковий список: <code>/platform reset</code>`);
      if (arg.toLowerCase() === 'reset') { cfg.platforms = DEFAULT_PLATFORMS.slice(); await saveCfg(cfg); return send(chatId, '🧩 Повернув початковий список платформ.'); }
      const added = toggle(cfg.platforms, arg.toLowerCase());
      await saveCfg(cfg);
      return send(chatId, added ? `🧩 Замовлення під «${escapeHtml(arg)}» більше не надсилатиму.` : `🧩 «${escapeHtml(arg)}» знову надсилатиму.`);
    }

    case '/budget': {
      if (!arg) return send(chatId, `💰 Мінімальний бюджет: ${cfg.minBudget ? `$${cfg.minBudget}` : 'без обмеження'}.\nЗмінити: <code>/budget 100</code> (0 — вимкнути). Замовлення без вказаного бюджету надсилаю завжди.`);
      const n = Math.max(0, Math.round(Number(arg.replace(/[^\d.]/g, '')) || 0));
      cfg.minBudget = n;
      await saveCfg(cfg);
      return send(chatId, n ? `💰 Не надсилатиму замовлення з бюджетом менше $${n}.` : '💰 Обмеження за бюджетом вимкнено.');
    }

    case '/age': {
      if (!arg) return send(chatId, `🕒 Надсилаю лише замовлення, опубліковані не раніше ніж ${cfg.maxAgeH} год тому.\nЗмінити: <code>/age 12</code> (від 1 до 168 годин).`);
      const h = Math.min(168, Math.max(1, Math.round(Number(arg.replace(/[^\d.]/g, '')) || 24)));
      cfg.maxAgeH = h;
      await saveCfg(cfg);
      return send(chatId, `🕒 Тепер надсилаю лише замовлення, свіжіші за ${h} год.`);
    }

    case '/pause':
      cfg.paused = true;
      await saveCfg(cfg);
      return send(chatId, '⏸ Пауза. Поки вона триває, замовлення не надсилаю й не зберігаю. /resume — продовжити.');

    case '/resume':
      cfg.paused = false;
      await saveCfg(cfg);
      return send(chatId, '▶️ Продовжую стежити.');

    case '/ai': {
      if (!process.env.GEMINI_API_KEY) return send(chatId, '🤖 ШІ не підключено: додай GEMINI_API_KEY у Vercel (можна той самий ключ, що в Memo).');
      cfg.ai = !cfg.ai;
      await saveCfg(cfg);
      return send(chatId, cfg.ai ? '🤖 ШІ-фільтр увімкнено.' : '🤖 ШІ-фільтр вимкнено, лишився фільтр за словами.');
    }

    case '/account': {
      if (!process.env.TG_API_ID || !process.env.TG_API_HASH) {
        return send(chatId, '🔐 Щоб бот читав чати через твій акаунт, додай у Vercel змінні <code>TG_API_ID</code> і <code>TG_API_HASH</code> (з my.telegram.org → API development tools), зроби Redeploy і знову натисни /account.');
      }
      const link = cfg.host ? `https://${cfg.host}/api/tg-login?key=${process.env.LEADS_SECRET}` : null;
      let info;
      try {
        info = await require('./_account').accountInfo(cfg);
      } catch (e) {
        return send(chatId, `⚠️ Не вдалося підключитися до акаунта: ${escapeHtml(e.errorMessage || e.message)}${link ? `\n\nУвійти заново: ${escapeHtml(link)}` : ''}`);
      }
      if (!info.connected) {
        return send(chatId, `🔐 Акаунт не підключено.\n\nУвійди тут (номер, код і пароль вводиш лише ти):\n${link ? escapeHtml(link) : 'спершу відкрий адресу з &setup=1'}`);
      }
      const lines = [`🔐 Підключено: ${escapeHtml(info.username ? '@' + info.username : info.name)}`];
      if (info.folderFound) lines.push(`📁 Папка «${escapeHtml(cfg.folder)}»: чатів ${info.chats}. Бот читає нові повідомлення з них щохвилини.`);
      else lines.push(`📁 Папки «${escapeHtml(cfg.folder)}» немає. Створи її в Telegram: Налаштування → Папки чатів → Створити папку, і додай туди фриланс-чати.${info.folders.length ? `\nТвої папки: ${info.folders.map(escapeHtml).join(', ')}. Вибрати іншу: <code>/folder Назва</code>` : ''}`);
      lines.push('', 'Вийти з акаунта й видалити сесію: /logout');
      return send(chatId, lines.join('\n'));
    }

    case '/folder': {
      if (!arg) return send(chatId, `📁 Бот читає папку «${escapeHtml(cfg.folder)}». Змінити: <code>/folder Назва папки</code>`);
      cfg.folder = arg.slice(0, 60);
      await saveCfg(cfg);
      return send(chatId, `📁 Тепер читаю папку «${escapeHtml(cfg.folder)}». Нові чати в ній бот запам'ятає з першої перевірки, а надсилатиме те, що з'явиться після неї.`);
    }

    case '/logout': {
      try { await require('./_account').logout(); } catch (e) { /* сесію могли завершити в Telegram */ }
      cfg.accountOn = false;
      await saveCfg(cfg);
      return send(chatId, '🔓 Вийшов з акаунта й видалив сесію. Чати більше не читаю. Підключити знову: /account');
    }

    case '/cabinet':
      if (cfg.host) await setCabinetButton(chatId, cfg.host);
      return send(chatId, cfg.host ? `🗂 Кабінет: https://${escapeHtml(cfg.host)}/api/cabinet?key=${escapeHtml(process.env.LEADS_SECRET)}` : 'Спершу відкрий адресу з &setup=1, щоб бот запам\'ятав свою адресу.');

    case '/check':
      return checkNow(chatId);

    default: {
      // Просто посилання на канал чи @канал — додаємо
      if (isPrivateLink(text)) return send(chatId, 'Це запрошення в закритий чат чи канал — їх без входу в акаунт читати не можна.');
      const ch = /t\.me\/|^@/.test(text) ? channelName(text) : null;
      if (ch) return send(chatId, await addChannel(cfg, ch));
      return send(chatId, 'Щоб додати канал, надішли посилання на нього. Усі команди — /help');
    }
  }
}

// ---------- Кнопки ----------
async function onCallback(q) {
  const chatId = q.message.chat.id;
  const mid = q.message.message_id;
  const cfg = await loadCfg();
  if (String(chatId) !== ownerId(cfg)) return tg('answerCallbackQuery', { callback_query_id: q.id });
  const [kind, val] = String(q.data || '').split(/:(.*)/s);
  let note = '';

  if (kind === 'hide') {
    const r = await tg('deleteMessage', { chat_id: chatId, message_id: mid });
    if (!r.ok) await edit(chatId, mid, '🙈 Приховано');
  } else if (kind === 'cat' && CATS[val]) {
    cfg.cats[val] = cfg.cats[val] === false;
    await saveCfg(cfg);
    const v = topicsView(cfg);
    await edit(chatId, mid, v.text, v.kb);
  } else if (kind === 'src' && BUILTIN.some((b) => b.id === val)) {
    toggle(cfg.off, val);
    await saveCfg(cfg);
    const v = sourcesView(cfg);
    await edit(chatId, mid, v.text, v.kb);
  } else if (kind === 'dch') {
    cfg.channels = cfg.channels.filter((c) => c !== val);
    await saveCfg(cfg);
    note = `Прибрав @${val}`;
    const v = sourcesView(cfg);
    await edit(chatId, mid, v.text, v.kb);
  } else if (kind === 'drss') {
    cfg.rss = cfg.rss.filter((u) => hash(u) !== val);
    await saveCfg(cfg);
    note = 'Прибрав RSS';
    const v = sourcesView(cfg);
    await edit(chatId, mid, v.text, v.kb);
  }
  return tg('answerCallbackQuery', { callback_query_id: q.id, text: note || undefined });
}

const handler = async (req, res) => {
  if (req.headers['x-telegram-bot-api-secret-token'] !== process.env.LEADS_SECRET) return res.status(401).end();
  try {
    const u = req.body || {};
    if (u.message) await onMessage(u.message);
    else if (u.callback_query) await onCallback(u.callback_query);
  } catch (e) {
    console.error(e);
  }
  return res.status(200).json({ ok: true });
};

module.exports = handler;
module.exports.helpers = { addChannel, addRss, toggle, channelName, isPrivateLink };
