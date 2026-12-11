// Одна перевірка всіх джерел: збирає нові замовлення, відсіює зайве й надсилає тобі.
const { K, redis, pipeline, redisConf, loadAll, parseAll, ownerId, send, dayKey, escapeHtml } = require('./_lib');
const { sourcesFor } = require('./_sources');
const { boilerplateOf, leadsFromPost, leadFromItem, canonKeys, format, buttons } = require('./_match');
const { aiFilter } = require('./_ai');

const SEND_PER_RUN = 12;     // більше за раз не шлемо, решта чекає в черзі до наступної хвилини
const SEED_PER_SOURCE = 2;   // з нового джерела одразу покажемо до 2 замовлень за останню добу
const SEED_TOTAL = 6;
const SENT_MEMORY = 800;     // скільки надісланих ключів пам'ятати для захисту від дублів
const DAY = 86400e3;

function due(src, state, now) {
  const last = state.last[src.id] || 0;
  const e = state.err[src.id];
  const every = e && e.n >= 3 ? Math.max(src.every, 10) : src.every; // джерело часто падає — перевіряємо рідше
  return now - last >= every * 60e3 - 20e3;
}

async function run({ dry = false, force = false, only = null } = {}) {
  const now = Date.now();
  const hasRedis = !!redisConf();
  let cfg, state;
  if (hasRedis && !dry) {
    const [lock, both] = await pipeline([['SET', K.lock, String(now), 'NX', 'EX', '50'], ['MGET', K.cfg, K.state]]);
    if (lock !== 'OK') return { skipped: 'вже йде інша перевірка' };
    ({ cfg, state } = parseAll(both));
  } else {
    ({ cfg, state } = await loadAll());
  }

  const report = { checked: [], errors: {}, found: 0, sent: 0, dropped: [], queued: 0 };
  try {
    const sources = sourcesFor(cfg).filter((s) => (only ? only.includes(s.id) : force || dry || due(s, state, now)));
    const results = await Promise.allSettled(sources.map((s) => s.fetch(state)));

    let fresh = [], seeds = [];
    sources.forEach((src, i) => {
      const res = results[i];
      report.checked.push(src.name);
      if (res.status === 'rejected') {
        const prev = state.err[src.id] || { n: 0 };
        state.err[src.id] = { n: prev.n + 1, at: now, msg: String((res.reason && res.reason.message) || res.reason).slice(0, 120) };
        state.last[src.id] = now;
        report.errors[src.name] = state.err[src.id].msg;
        return;
      }
      delete state.err[src.id];
      state.ok[src.id] = now;
      state.last[src.id] = now;
      const items = res.value || [];

      // Які записи нові
      let newItems, seeding = false;
      if (dry || src.mode === 'self') {
        newItems = items; // джерело саме відстежує, що нове (акаунт)
      } else if (src.mode === 'cursor') {
        const cur = state.cur[src.id];
        const max = items.reduce((m, x) => Math.max(m, x.n || 0), cur || 0);
        seeding = cur == null;
        newItems = seeding ? items.filter((x) => now - x.date < DAY) : items.filter((x) => x.n > cur);
        state.cur[src.id] = max;
      } else {
        const recent = state.recent[src.id];
        seeding = recent == null;
        const known = new Set(recent || []);
        newItems = items.filter((x) => !known.has(x.key));
        const keep = Math.max(300, items.length * 3);
        state.recent[src.id] = [...newItems.map((x) => x.key), ...(recent || [])].slice(0, keep);
        if (seeding) newItems = newItems.filter((x) => now - x.date < DAY);
      }

      // Лише свіжі: старші за cfg.maxAgeH годин не надсилаємо (дата публікації з джерела)
      const maxAge = (Number(cfg.maxAgeH) || 24) * 3600e3;
      newItems = newItems.filter((x) => !x.date || now - x.date <= maxAge);

      // Записи → замовлення
      let leads = [];
      if (src.account) {
        // Чати з акаунта: підпис кожного чату рахуємо окремо, контакт — автор повідомлення
        const byChat = new Map();
        for (const p of newItems) { if (!byChat.has(p.channel)) byChat.set(p.channel, []); byChat.get(p.channel).push(p); }
        for (const [chat, posts] of byChat) {
          const ignore = boilerplateOf(posts, chat);
          for (const p of posts) {
            for (const l of leadsFromPost(p, src, cfg, ignore)) {
              l.srcName = `Telegram-чат · ${p.channelTitle}`;
              if (p.senderUsername && !l.contacts.tg.includes(p.senderUsername)) l.contacts.tg.unshift(p.senderUsername);
              else if (!p.senderUsername && p.senderId) l.uid = p.senderId;
              l.who = p.author || l.who;
              leads.push(l);
            }
          }
        }
      } else if (src.telegram) {
        const ignore = boilerplateOf(items, src.id.slice(3));
        for (const p of newItems) leads.push(...leadsFromPost(p, src, cfg, ignore));
      } else {
        for (const it of newItems) {
          const l = leadFromItem(it, src, cfg);
          if (l) leads.push(l);
        }
      }
      if (seeding) seeds.push(...leads.sort((a, b) => b.date - a.date).slice(0, SEED_PER_SOURCE));
      else fresh.push(...leads);
    });

    // Без дублів: те саме замовлення з кількох джерел приходить один раз
    const sentSet = new Set(state.sent);
    const uniq = (list) => list.filter((l) => {
      l.keys = canonKeys(l);
      if (l.keys.some((k) => sentSet.has(k))) return false;
      l.keys.forEach((k) => sentSet.add(k));
      return true;
    });
    fresh = uniq(fresh.sort((a, b) => a.date - b.date));
    seeds = uniq(seeds.sort((a, b) => b.date - a.date)).slice(0, SEED_TOTAL).reverse();
    seeds.forEach((l) => { l.srcName += ' · за останню добу'; });

    // ШІ (якщо підключено) прибирає те, що лише схоже на замовлення
    let all = [...seeds, ...fresh];
    if (cfg.ai) {
      const r = await aiFilter(all);
      all = r.leads;
      report.dropped = r.dropped.map((l) => l.title);
    }
    report.found = all.length;

    if (dry) {
      report.leads = all.map((l) => ({ ...l, message: format(l) }));
      return report;
    }

    // Надсилаємо (спершу те, що чекало в черзі)
    const owner = ownerId(cfg);
    if (owner && !cfg.paused) {
      let queue = [];
      if (state.queued > 0) {
        const raw = await pipeline([['LRANGE', K.queue, '0', '-1'], ['DEL', K.queue]]);
        queue = (raw[0] || []).map((s) => { try { return JSON.parse(s); } catch (e) { return null; } }).filter(Boolean);
      }
      const maxAgeMs = (Number(cfg.maxAgeH) || 24) * 3600e3;
      const history = [];
      const toSend = [...queue.filter((l) => !l.date || now - l.date <= maxAgeMs), ...all];
      let i = 0;
      for (; i < toSend.length && i < SEND_PER_RUN; i++) {
        const l = toSend[i];
        let r = await send(owner, format(l), buttons(l));
        if (!r.ok && r.error_code === 400 && l.uid) {
          // Посилання на автора без юзернейма Telegram може не прийняти — шлемо без нього
          delete l.uid;
          r = await send(owner, format(l), buttons(l));
        }
        if (!r.ok) {
          console.error('send failed', r.description);
          if (r.error_code === 400) continue; // зіпсоване повідомлення — пропускаємо
          break;                                // ліміт Telegram — решта піде наступного разу
        }
        report.sent++;
        state.sent = [...(l.keys || [l.key]), ...state.sent];
        history.push(JSON.stringify({
          t: l.title, s: l.srcName, u: l.url, c: l.cats, wf: l.wf || null, d: l.date, at: Date.now(),
          b: l.budget ? l.budget.text : null, k: (l.contacts && l.contacts.tg[0]) || null,
        }));
      }
      // Історія для кабінету: останні 200 надісланих
      if (history.length) await pipeline([['LPUSH', K.history, ...history.reverse()], ['LTRIM', K.history, '0', '199']]);
      const rest = toSend.slice(i);
      if (rest.length) await redis('RPUSH', K.queue, ...rest.map((l) => JSON.stringify(l)));
      state.queued = rest.length;
      report.queued = rest.length;
    } else {
      // Без власника або на паузі — просто запам'ятовуємо, що бачили
      for (const l of all) state.sent = [...l.keys, ...state.sent];
    }
    state.sent = state.sent.slice(0, SENT_MEMORY);
    const d = dayKey(now);
    if (state.day.d !== d) state.day = { d, n: 0 };
    state.day.n += report.sent;
    state.total += report.sent;
    state.lastRun = now;
    return report;
  } finally {
    if (hasRedis && !dry) {
      // Прибираємо з пам'яті джерела, яких уже немає в налаштуваннях
      const ids = new Set(sourcesFor(cfg).map((s) => s.id).concat(require('./_sources').BUILTIN.map((b) => b.id), ['acct']));
      for (const part of ['cur', 'recent', 'last', 'err', 'ok']) {
        for (const id of Object.keys(state[part])) if (!ids.has(id) && !(cfg.accountOn && id.startsWith('acct:'))) delete state[part][id];
      }
      await pipeline([['SET', K.state, JSON.stringify(state)], ['DEL', K.lock]]);
    }
  }
}

// Короткий звіт про джерела (для /status і setup)
function statusText(cfg, state) {
  const { BUILTIN } = require('./_sources');
  const { ago } = require('./_lib');
  const line = (id, name) => {
    const e = state.err[id];
    if (e) return `⚠️ ${escapeHtml(name)} — ${escapeHtml(e.msg)} (${ago(e.at)})`;
    if (state.ok[id]) return `✅ ${escapeHtml(name)} — ${ago(state.ok[id])}`;
    return `⏳ ${escapeHtml(name)} — ще не перевіряв`;
  };
  const out = [];
  out.push(cfg.paused ? '⏸ <b>На паузі</b> — /resume, щоб продовжити' : '▶️ <b>Стежу</b>');
  out.push(`Сьогодні надіслав: ${state.day.d === dayKey() ? state.day.n : 0}, усього: ${state.total}${state.queued ? `, у черзі: ${state.queued}` : ''}`);
  out.push(`Остання перевірка: ${ago(state.lastRun)}`);
  out.push('', '<b>Біржі</b>');
  for (const b of BUILTIN) out.push(cfg.off.includes(b.id) ? `⏹ ${escapeHtml(b.name)} — вимкнено` : line(b.id, b.name));
  if (process.env.THREADS_TOKEN) out.push('', '<b>Threads</b>', line('threads', 'пошук у Threads'));
  if (cfg.accountOn) out.push('', '<b>Твій акаунт</b>', line('acct', `папка «${cfg.folder}»`));
  out.push('', `<b>Telegram-канали (${cfg.channels.length})</b>`);
  for (const ch of cfg.channels) out.push(line(`tg:${ch.toLowerCase()}`, `@${ch}`));
  if (cfg.rss.length) {
    const { hash } = require('./_sources');
    out.push('', '<b>RSS</b>');
    for (const u of cfg.rss) out.push(line(`rss:${hash(u)}`, u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 50)));
  }
  return out.join('\n');
}

module.exports = { run, statusText };
