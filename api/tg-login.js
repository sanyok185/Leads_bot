// Сторінка входу в твій Telegram-акаунт: …/api/tg-login?key=LEADS_SECRET
// Номер, код і пароль вводиш лише ти. Бот зберігає тільки сесію (у твоїй базі Upstash), пароль ніде не зберігається.
const { loadCfg, saveCfg, ownerId, send } = require('./_lib');

const PAGE = `<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Вхід у Telegram для бота замовлень</title>
<style>
body{font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:440px;margin:40px auto;padding:0 16px;color:#111}
h1{font-size:22px;margin:0 0 8px}p{color:#555;margin:0 0 16px}
label{display:block;font-weight:600;margin:16px 0 6px}
input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #ccc;border-radius:10px}
button{margin-top:14px;width:100%;padding:12px;font-size:16px;border:0;border-radius:10px;background:#2aabee;color:#fff;cursor:pointer}
button:disabled{opacity:.6}.step{display:none}.on{display:block}
#msg{margin-top:16px;padding:12px;border-radius:10px;display:none}#msg.err{display:block;background:#fdecec;color:#a11}#msg.ok{display:block;background:#e9f8ee;color:#165c2b}
small{color:#777;display:block;margin-top:6px}
</style></head><body>
<h1>Вхід у Telegram</h1>
<p>Бот читатиме лише чати з твоєї папки «Замовлення». Особисті переписки він не читає.</p>
<div id="s1" class="step on"><label>Номер телефону</label><input id="phone" placeholder="+380…" inputmode="tel" autocomplete="tel">
<button onclick="go('phone',phone.value,this)">Надіслати код</button></div>
<div id="s2" class="step"><label>Код із Telegram</label><input id="code" inputmode="numeric" autocomplete="one-time-code">
<small>Код прийде в застосунок Telegram від офіційного акаунта Telegram. Нікому його не пересилай.</small>
<button onclick="go('code',code.value,this)">Увійти</button></div>
<div id="s3" class="step"><label>Пароль двоетапної перевірки</label><input id="pw" type="password" autocomplete="current-password">
<small>Хмарний пароль, який ти ставив у Telegram → Конфіденційність → Двоетапна перевірка.</small>
<button onclick="go('password',pw.value,this)">Підтвердити</button></div>
<div id="msg"></div>
<script>
function show(n){['s1','s2','s3'].forEach(function(id){document.getElementById(id).className='step'+(id==='s'+n?' on':'')})}
function note(t,ok){var m=document.getElementById('msg');m.textContent=t;m.className=ok?'ok':'err'}
async function go(step,value,btn){
  btn.disabled=true;note('',true);document.getElementById('msg').className='';
  try{
    var r=await fetch(location.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({step:step,value:value})});
    var d=await r.json();
    if(!d.ok){note(d.error||'Помилка');return}
    if(d.next==='code'){show(2);note('Код надіслано'+(d.viaApp?' в застосунок Telegram':' в SMS'),true)}
    else if(d.next==='password'){show(3);note('Увімкнена двоетапна перевірка — введи пароль',true)}
    else if(d.done){['s1','s2','s3'].forEach(function(id){document.getElementById(id).className='step'});note('Готово! Підключено акаунт '+d.me+'. Можна закрити сторінку й повернутися в бот.',true)}
  }catch(e){note('Не вдалося зв\\'язатися з ботом: '+e.message)}
  finally{btn.disabled=false}
}
</script></body></html>`;

const ERRORS = {
  PHONE_NUMBER_INVALID: 'Неправильний номер. Формат: +380XXXXXXXXX',
  PHONE_CODE_INVALID: 'Неправильний код',
  PHONE_CODE_EXPIRED: 'Код застарів — почни спочатку (онови сторінку)',
  PASSWORD_HASH_INVALID: 'Неправильний пароль',
  FLOOD_WAIT: 'Telegram просить зачекати перед новою спробою',
  PHONE_NUMBER_BANNED: 'Цей номер заблоковано в Telegram',
};
function explain(e) {
  const m = String((e && (e.errorMessage || e.message)) || e);
  for (const [k, v] of Object.entries(ERRORS)) if (m.includes(k)) return v;
  return m.slice(0, 200);
}

module.exports = async (req, res) => {
  if (!process.env.LEADS_SECRET || req.query.key !== process.env.LEADS_SECRET) return res.status(401).send('Неправильний key');
  if (!process.env.TG_API_ID || !process.env.TG_API_HASH) {
    return res.status(200).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Спершу додай у Vercel змінні TG_API_ID і TG_API_HASH (з my.telegram.org) і зроби Redeploy.');
  }
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).send(PAGE);
  }
  const acc = require('./_account');
  const { step, value } = req.body || {};
  try {
    if (step === 'phone') {
      const r = await acc.loginPhone(String(value || '').replace(/[^\d+]/g, ''));
      return res.status(200).json({ ok: true, next: 'code', viaApp: r.viaApp });
    }
    let r;
    if (step === 'code') r = await acc.loginCode(value);
    else if (step === 'password') r = await acc.loginPassword(String(value || ''));
    else return res.status(400).json({ ok: false, error: 'Невідомий крок' });
    if (r.needPassword) return res.status(200).json({ ok: true, next: 'password' });
    const cfg = await loadCfg();
    cfg.accountOn = true;
    await saveCfg(cfg);
    const who = r.me.username ? `@${r.me.username}` : r.me.name;
    const owner = ownerId(cfg);
    if (owner) {
      await send(owner, `🔐 Підключено акаунт ${who}.\n\nТепер створи в Telegram папку «${cfg.folder}» (Налаштування → Папки чатів) і додай туди фриланс-чати й канали. Бот читатиме лише їх. Перевірити: /account`);
    }
    return res.status(200).json({ ok: true, done: true, me: who });
  } catch (e) {
    console.error('tg-login', step, e.errorMessage || e.message);
    return res.status(200).json({ ok: false, error: explain(e) });
  }
};
