// Кабінет бота: …/api/cabinet?key=LEADS_SECRET
// Стан джерел, історія надісланих замовлень і всі налаштування на одній сторінці.
const { K, redis, loadAll, saveCfg, DEFAULT_STOP, DEFAULT_PLATFORMS, ago, dayKey } = require('./_lib');
const { BUILTIN, sourcesFor, hash } = require('./_sources');
const { CATS } = require('./_match');
const { run } = require('./_run');

const strip = (s) => String(s || '').replace(/<[^>]+>/g, '');

async function state(host) {
  const { cfg, state: st } = await loadAll();
  const hist = ((await redis('LRANGE', K.history, '0', '99')) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
  const src = (id, name, kind, extra = {}) => {
    const e = st.err[id];
    return { id, name, kind, ok: !e && !!st.ok[id], err: e ? e.msg : null, last: st.ok[id] ? ago(st.ok[id]) : null, ...extra };
  };
  const sources = [
    ...BUILTIN.map((b) => src(b.id, b.name, 'builtin', { off: cfg.off.includes(b.id) })),
    ...cfg.channels.map((c) => src(`tg:${c.toLowerCase()}`, `@${c}`, 'channel', { value: c })),
    ...cfg.rss.map((u) => src(`rss:${hash(u)}`, u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60), 'rss', { value: u })),
  ];
  if (cfg.accountOn) sources.push(src('acct', `Акаунт · папка «${cfg.folder}»`, 'account'));
  if (process.env.THREADS_TOKEN) sources.push(src('threads', 'Threads (пошук)', 'account'));
  return {
    paused: cfg.paused,
    today: st.day.d === dayKey() ? st.day.n : 0,
    total: st.total,
    queued: st.queued,
    lastRun: st.lastRun ? ago(st.lastRun) : 'ще ні',
    cats: Object.entries(CATS).map(([id, c]) => ({ id, title: c.title, label: c.label, on: cfg.cats[id] !== false })),
    words: cfg.words, stop: cfg.stop, platforms: cfg.platforms, minBudget: cfg.minBudget, maxAgeH: cfg.maxAgeH,
    account: {
      hasCreds: !!(process.env.TG_API_ID && process.env.TG_API_HASH),
      on: !!cfg.accountOn, folder: cfg.folder,
      login: `https://${host}/api/tg-login?key=${encodeURIComponent(process.env.LEADS_SECRET)}`,
    },
    ai: !!process.env.GEMINI_API_KEY && cfg.ai,
    sources,
    history: hist,
  };
}

async function act(body) {
  const { cfg } = await loadAll();
  const { helpers } = require('./leads-bot');
  const a = body.action, v = body.value;
  let msg = 'Збережено';
  switch (a) {
    case 'cat': cfg.cats[v] = cfg.cats[v] === false; break;
    case 'source': helpers.toggle(cfg.off, v); break;
    case 'pause': cfg.paused = !cfg.paused; msg = cfg.paused ? 'Пауза' : 'Продовжую стежити'; break;
    case 'budget': cfg.minBudget = Math.max(0, Math.round(Number(v) || 0)); break;
    case 'age': cfg.maxAgeH = Math.min(168, Math.max(1, Math.round(Number(v) || 24))); break;
    case 'folder': cfg.folder = String(v || '').trim().slice(0, 60) || 'Замовлення'; break;
    case 'word': if (String(v || '').trim()) helpers.toggle(cfg.words, String(v).trim()); break;
    case 'stop': if (String(v || '').trim()) helpers.toggle(cfg.stop, String(v).trim()); break;
    case 'stopReset': cfg.stop = DEFAULT_STOP.slice(); break;
    case 'platform': if (String(v || '').trim()) helpers.toggle(cfg.platforms, String(v).trim().toLowerCase()); break;
    case 'platformReset': cfg.platforms = DEFAULT_PLATFORMS.slice(); break;
    case 'delChannel': cfg.channels = cfg.channels.filter((c) => c !== v); msg = `Прибрав @${v}`; break;
    case 'delRss': cfg.rss = cfg.rss.filter((u) => u !== v); msg = 'Прибрав RSS'; break;
    case 'add': {
      const t = String(v || '').trim();
      if (helpers.isPrivateLink(t)) return { ok: false, msg: 'Закриті чати й канали додаються через папку в акаунті' };
      const ch = helpers.channelName(t);
      if (ch) return { ok: true, msg: strip(await helpers.addChannel(cfg, ch)) };
      if (/^https?:\/\//i.test(t)) return { ok: true, msg: strip(await helpers.addRss(cfg, t)) };
      return { ok: false, msg: 'Встав @канал, посилання t.me/… або RSS-адресу' };
    }
    case 'check': {
      const r = await run({ force: true });
      if (r.skipped) return { ok: false, msg: r.skipped };
      const errs = Object.keys(r.errors).length;
      return { ok: true, msg: `Перевірив джерел: ${r.checked.length}. Нових замовлень: ${r.found}${errs ? `. З помилками: ${errs}` : ''}` };
    }
    case 'logout': {
      try { await require('./_account').logout(); } catch (e) { /* ignore */ }
      cfg.accountOn = false;
      msg = 'Вийшов з акаунта';
      break;
    }
    default: return { ok: false, msg: 'Невідома дія' };
  }
  await saveCfg(cfg);
  return { ok: true, msg };
}

module.exports = async (req, res) => {
  if (!process.env.LEADS_SECRET || req.query.key !== process.env.LEADS_SECRET) return res.status(401).send('Неправильний key');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  try {
    if (req.method === 'POST') return res.status(200).json(await act(req.body || {}));
    if (req.query.api) return res.status(200).json(await state(req.headers.host));
  } catch (e) {
    console.error(e);
    return res.status(200).json({ ok: false, msg: String(e.message || e) });
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(PAGE);
};

const PAGE = `<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Кабінет · бот замовлень</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
:root{--bg:#f6f7f9;--card:#fff;--line:#e6e8ec;--text:#14161a;--muted:#6b7280;--accent:#2aabee;--ok:#16a34a;--err:#dc2626}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#181b21;--line:#2a2e36;--text:#e9ebef;--muted:#9aa1ad}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text)}
.wrap{max-width:980px;margin:0 auto;padding:20px 16px 60px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px}
h1{font-size:22px;margin:0}h2{font-size:16px;margin:0 0 12px}
.stats{display:flex;gap:10px;flex-wrap:wrap}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px;min-width:120px}
.stat b{display:block;font-size:20px}.stat span{color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media (max-width:760px){.grid{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.full{grid-column:1/-1}
button,.btn{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:10px;padding:7px 12px;cursor:pointer;text-decoration:none;display:inline-block}
button.primary,.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button:disabled{opacity:.5}
input{font:inherit;border:1px solid var(--line);background:var(--bg);color:var(--text);border-radius:10px;padding:7px 10px;width:100%}
.row{display:flex;gap:8px;align-items:center}.row input{flex:1}
.list{display:flex;flex-direction:column;gap:6px;max-height:420px;overflow:auto}
.item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border:1px solid var(--line);border-radius:10px}
.item small{color:var(--muted)}.dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:8px;background:var(--muted)}
.dot.ok{background:var(--ok)}.dot.err{background:var(--err)}
.x{border:0;background:none;color:var(--muted);padding:2px 6px;font-size:16px}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.chip{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;cursor:pointer}
.toggle{display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}.toggle:last-child{border:0}
.sw{width:42px;height:24px;border-radius:12px;background:var(--line);position:relative;cursor:pointer;border:0;padding:0;flex:none}
.sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.15s}
.sw.on{background:var(--accent)}.sw.on::after{left:21px}
.lead{padding:10px 0;border-bottom:1px solid var(--line)}.lead:last-child{border:0}
.lead a{color:var(--text);font-weight:600;text-decoration:none}.lead a:hover{text-decoration:underline}
.meta{color:var(--muted);font-size:13px;margin-top:2px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#111;color:#fff;padding:10px 16px;border-radius:10px;display:none;max-width:90%}
label{color:var(--muted);font-size:13px;display:block;margin:10px 0 4px}
body.tg .wrap{padding:10px 10px 40px}body.tg h1{font-size:18px}body.tg .stat{min-width:0;flex:1 1 40%;padding:8px 10px}body.tg .stat b{font-size:17px}body.tg .card{padding:12px;border-radius:12px}body.tg .grid{gap:10px}
</style></head><body><div class="wrap">
<header><h1>Кабінет бота замовлень</h1>
<div class="row"><button class="primary" id="checkBtn" onclick="act('check')">Перевірити зараз</button><button id="pauseBtn" onclick="act('pause')">Пауза</button></div></header>
<div class="stats" id="stats"></div>
<div class="grid" style="margin-top:14px">
  <div class="card full"><h2>Останні замовлення</h2><div id="history" class="list" style="max-height:520px"></div></div>
  <div class="card"><h2>Що шукати</h2><div id="cats"></div>
    <label>Свої ключові слова (натисни, щоб прибрати)</label><div class="row"><input id="wordIn" placeholder="наприклад, framer"><button onclick="addVal('word','wordIn')">Додати</button></div><div class="chips" id="words"></div>
    <label>Стоп-слова — замовлення з ними не надсилаються</label><div class="row"><input id="stopIn" placeholder="слово"><button onclick="addVal('stop','stopIn')">Додати</button></div><div class="chips" id="stops"></div>
    <div style="margin-top:8px"><button onclick="act('stopReset')">Повернути початкові стоп-слова</button></div>
    <label>Чужі платформи — замовлення під них не надсилаються (крім тих, де є Webflow)</label><div class="row"><input id="platIn" placeholder="наприклад, opencart"><button onclick="addVal('platform','platIn')">Додати</button></div><div class="chips" id="plats"></div>
    <div style="margin-top:8px"><button onclick="act('platformReset')">Повернути початковий список</button></div>
  </div>
  <div class="card"><h2>Фільтри</h2>
    <label>Мінімальний бюджет, $ (0 — без обмеження; замовлення без бюджету приходять завжди)</label><div class="row"><input id="budget" type="number" min="0"><button onclick="act('budget',budget.value)">Зберегти</button></div>
    <label>Лише свіжіші за, годин</label><div class="row"><input id="age" type="number" min="1" max="168"><button onclick="act('age',age.value)">Зберегти</button></div>
    <h2 style="margin-top:20px">Акаунт Telegram</h2><div id="account"></div>
  </div>
  <div class="card full"><h2>Джерела</h2>
    <div class="row"><input id="addIn" placeholder="@канал, t.me/канал або RSS-посилання"><button class="primary" onclick="addVal('add','addIn')">Додати</button></div>
    <div id="sources" class="list" style="margin-top:12px"></div></div>
</div></div><div id="toast"></div>
<script>
var TG=window.Telegram&&Telegram.WebApp;if(TG&&TG.initData!==undefined){try{TG.ready();TG.expand();var p=TG.themeParams||{},r=document.documentElement.style;if(p.bg_color){r.setProperty('--bg',p.secondary_bg_color||p.bg_color);r.setProperty('--card',p.bg_color);r.setProperty('--text',p.text_color||'');r.setProperty('--muted',p.hint_color||'');r.setProperty('--accent',p.button_color||'');r.setProperty('--line',p.section_separator_color||'rgba(127,127,127,.2)')}document.body.classList.add('tg')}catch(e){}}
var KEY=new URLSearchParams(location.search).get('key');var API=location.pathname+'?key='+encodeURIComponent(KEY);
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function toast(t){var e=document.getElementById('toast');e.textContent=t;e.style.display='block';clearTimeout(window._t);window._t=setTimeout(function(){e.style.display='none'},3500)}
function when(ms){if(!ms)return'';var d=new Date(ms);return d.toLocaleString('uk-UA',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}
async function load(){var r=await fetch(API+'&api=1');var s=await r.json();if(s.ok===false){toast(s.msg);return}render(s)}
async function act(action,value){var b=document.activeElement;if(b&&b.tagName==='BUTTON')b.disabled=true;
  try{var r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:action,value:value})});var d=await r.json();toast(d.msg||'Готово');await load()}
  catch(e){toast('Помилка: '+e.message)}finally{if(b&&b.tagName==='BUTTON')b.disabled=false}}
function addVal(a,id){var el=document.getElementById(id);if(!el.value.trim())return;act(a,el.value.trim());el.value=''}
function render(s){
  document.getElementById('pauseBtn').textContent=s.paused?'Продовжити':'Пауза';
  document.getElementById('stats').innerHTML=[[s.paused?'На паузі':'Стежу','Стан'],[s.today,'Сьогодні надіслано'],[s.total,'Усього'],[s.lastRun,'Остання перевірка']].concat(s.queued?[[s.queued,'У черзі']]:[]).map(function(x){return'<div class="stat"><b>'+esc(x[0])+'</b><span>'+esc(x[1])+'</span></div>'}).join('');
  document.getElementById('history').innerHTML=s.history.length?s.history.map(function(h){var tags=(h.c||[]).map(function(c){return c==='webflow'?(h.wf==='option'?'🟣 Webflow підходить':'🔥 Webflow'):c==='sites'?'🟢 Сайт':'💻 Код'}).join(' ');
    return'<div class="lead"><a href="'+esc(h.u)+'" target="_blank" rel="noopener">'+esc(h.t)+'</a><div class="meta">'+esc(tags)+' · '+esc(h.s)+(h.b?' · 💰 '+esc(h.b):'')+(h.k?' · <a href="https://t.me/'+esc(h.k)+'" target="_blank">@'+esc(h.k)+'</a>':'')+' · '+when(h.d)+'</div></div>'}).join(''):'<div class="meta">Тут з\\'являться замовлення, щойно бот їх надішле.</div>';
  document.getElementById('cats').innerHTML=s.cats.map(function(c){return'<div class="toggle"><span>'+esc(c.label.split(' ')[0])+' '+esc(c.title)+'</span><button class="sw'+(c.on?' on':'')+'" onclick="act(\\'cat\\',\\''+c.id+'\\')"></button></div>'}).join('');
  document.getElementById('words').innerHTML=s.words.map(function(w){return'<span class="chip" onclick="act(\\'word\\',this.dataset.v)" data-v="'+esc(w)+'">⭐ '+esc(w)+' ✕</span>'}).join('')||'<span class="meta">поки немає</span>';
  document.getElementById('stops').innerHTML=s.stop.map(function(w){return'<span class="chip" onclick="act(\\'stop\\',this.dataset.v)" data-v="'+esc(w)+'">'+esc(w)+' ✕</span>'}).join('')||'<span class="meta">немає</span>';
  document.getElementById('plats').innerHTML=(s.platforms||[]).map(function(w){return'<span class="chip" onclick="act(\'platform\',this.dataset.v)" data-v="'+esc(w)+'">'+esc(w)+' ✕</span>'}).join('')||'<span class="meta">немає</span>';
  document.getElementById('budget').value=s.minBudget;document.getElementById('age').value=s.maxAgeH;
  var a=s.account;document.getElementById('account').innerHTML=!a.hasCreds?'<div class="meta">Щоб читати чати, додай у Vercel TG_API_ID і TG_API_HASH (з my.telegram.org) і зроби Redeploy.</div>':
    a.on?'<div class="meta">Підключено. Бот читає папку «'+esc(a.folder)+'».</div><label>Назва папки в Telegram</label><div class="row"><input id="folder" value="'+esc(a.folder)+'"><button onclick="act(\\'folder\\',folder.value)">Зберегти</button></div><div style="margin-top:10px"><button onclick="if(confirm(\\'Вийти з акаунта й видалити сесію?\\'))act(\\'logout\\')">Вийти з акаунта</button></div>':
    '<div class="meta">Не підключено.</div><div style="margin-top:8px"><a class="btn primary" href="'+esc(a.login)+'" target="_blank">Увійти в Telegram</a></div>';
  document.getElementById('sources').innerHTML=s.sources.map(function(x){var st=x.off?'вимкнено':x.err?esc(x.err):x.last?'відповідало '+esc(x.last):'ще не перевіряв';
    var ctl=x.kind==='builtin'?'<button class="sw'+(x.off?'':' on')+'" onclick="act(\\'source\\',\\''+x.id+'\\')"></button>':x.kind==='channel'?'<button class="x" title="Прибрати" onclick="act(\\'delChannel\\',this.dataset.v)" data-v="'+esc(x.value)+'">✕</button>':x.kind==='rss'?'<button class="x" title="Прибрати" onclick="act(\\'delRss\\',this.dataset.v)" data-v="'+esc(x.value)+'">✕</button>':'';
    return'<div class="item"><span><span class="dot '+(x.off?'':x.err?'err':x.ok?'ok':'')+'"></span>'+esc(x.name)+' <small>· '+st+'</small></span>'+ctl+'</div>'}).join('');
}
load();setInterval(load,60000);
</script></body></html>`;
