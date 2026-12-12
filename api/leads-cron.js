// Цю адресу щохвилини відкриває cron-job.org: бот перевіряє джерела й надсилає нові замовлення.
//   …/api/leads-cron?key=LEADS_SECRET           — звичайна перевірка
//   …/api/leads-cron?key=LEADS_SECRET&setup=1   — один раз: підключити бота до Telegram і перевірити налаштування
//   …/api/leads-cron?key=LEADS_SECRET&dry=1     — показати, що бот знайшов би зараз (нічого не надсилає)
const { tg, redisConf, loadAll, saveCfg, ownerId, setCabinetButton } = require('./_lib');
const { run } = require('./_run');

const COMMANDS = [
  { command: 'status', description: 'Що з джерелами' },
  { command: 'sources', description: 'Біржі й канали: увімкнути, прибрати' },
  { command: 'topics', description: 'Які замовлення надсилати' },
  { command: 'add', description: 'Додати канал або RSS' },
  { command: 'word', description: 'Своє ключове слово' },
  { command: 'stop', description: 'Стоп-слова' },
  { command: 'platform', description: 'Чужі платформи (OpenCart, WordPress…)' },
  { command: 'budget', description: 'Мінімальний бюджет у $' },
  { command: 'age', description: 'Наскільки свіжі (годин)' },
  { command: 'account', description: 'Читати чати через мій акаунт' },
  { command: 'check', description: 'Перевірити зараз' },
  { command: 'pause', description: 'Пауза' },
  { command: 'resume', description: 'Продовжити' },
  { command: 'cabinet', description: 'Посилання на кабінет' },
  { command: 'help', description: 'Як користуватися' },
];

module.exports = async (req, res) => {
  const secret = process.env.LEADS_SECRET;
  if (!secret || req.query.key !== secret) return res.status(401).json({ ok: false, error: 'Неправильний key' });

  if (req.query.setup) {
    const problems = [];
    if (!process.env.LEADS_BOT_TOKEN) problems.push('Немає LEADS_BOT_TOKEN (токен від @BotFather)');
    if (!/^[A-Za-z0-9_-]{8,256}$/.test(secret)) problems.push('LEADS_SECRET: лише латинські літери й цифри, від 8 символів');
    if (!redisConf()) problems.push('Не підключено базу Upstash (Storage → Upstash Redis у Vercel)');
    if (problems.length) return res.status(200).json({ ok: false, problems });

    const url = `https://${req.headers.host}/api/leads-bot`;
    const hook = await tg('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
    await tg('setMyCommands', { commands: COMMANDS });
    const me = await tg('getMe', {});
    const { cfg } = await loadAll();
    if (cfg.host !== req.headers.host) {
      cfg.host = req.headers.host;
      await saveCfg(cfg);
    }
    if (ownerId(cfg)) await setCabinetButton(ownerId(cfg), req.headers.host);
    const test = await run({ dry: true });
    return res.status(200).json({
      ok: !!hook.ok,
      bot: me.ok ? `@${me.result.username}` : me.description,
      webhook: hook.ok ? url : hook.description,
      owner: ownerId(cfg) || 'ще немає: відкрий бота в Telegram і натисни /start',
      ai: process.env.GEMINI_API_KEY ? 'підключено' : 'без ШІ (можна додати GEMINI_API_KEY)',
      account: !process.env.TG_API_ID || !process.env.TG_API_HASH ? 'немає TG_API_ID / TG_API_HASH' : cfg.accountOn ? `підключено, папка «${cfg.folder}»` : `увійти: https://${req.headers.host}/api/tg-login?key=…`,
      sources_ok: test.checked.length - Object.keys(test.errors).length,
      sources_errors: test.errors,
      matches_on_pages_now: test.found,
    });
  }

  if (req.query.dry) {
    const r = await run({ dry: true });
    return res.status(200).json({
      checked: r.checked,
      errors: r.errors,
      found: r.found,
      dropped_by_ai: r.dropped,
      leads: r.leads.map((l) => ({ title: l.title, source: l.srcName, topics: l.cats, url: l.url, contacts: l.contacts, budget: l.budget && l.budget.text })),
    });
  }

  try {
    const r = await run();
    return res.status(200).json({ ok: true, ...r });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: String(e.message || e) });
  }
};
