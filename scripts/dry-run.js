// Пробний прогін без Telegram і без бази: node scripts/dry-run.js
// Показує, що бот знайшов би просто зараз (усе з поточних сторінок джерел, без урахування «вже бачив»).
const { run } = require('../api/_run');

(async () => {
  const r = await run({ dry: true });
  console.log(`Перевірено джерел: ${r.checked.length}`);
  for (const [name, msg] of Object.entries(r.errors)) console.log(`  ⚠️ ${name}: ${msg}`);
  console.log(`Знайдено замовлень: ${r.found}\n`);
  for (const l of r.leads) {
    console.log('─'.repeat(60));
    console.log(l.message.replace(/<[^>]+>/g, ''));
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
