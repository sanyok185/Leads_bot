// Читання Telegram через твій акаунт (чати й закриті канали з папки «Замовлення»).
//   TG_API_ID, TG_API_HASH — з my.telegram.org → API development tools
// Сесія акаунта зберігається в базі Upstash (ключ lead:tgsession). Вийти й видалити її — команда /logout у боті.
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { computeCheck } = require('telegram/Password');
const { redis } = require('./_lib');

const KS = { session: 'lead:tgsession', login: 'lead:tglogin' };
const MAX_CHATS = 40;
const PER_CHAT = 30;

function creds() {
  const apiId = Number(process.env.TG_API_ID);
  const apiHash = process.env.TG_API_HASH;
  return apiId && apiHash ? { apiId, apiHash } : null;
}

function makeClient(session) {
  const c = creds();
  const client = new TelegramClient(new StringSession(session || ''), c.apiId, c.apiHash, {
    connectionRetries: 2, requestRetries: 2, useWSS: false, autoReconnect: false,
  });
  client.setLogLevel('error');
  return client;
}

async function withClient(session, fn) {
  const client = makeClient(session);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    try { await client.disconnect(); } catch (e) { /* ignore */ }
    try { await client.destroy(); } catch (e) { /* ignore */ }
  }
}

const getSession = () => redis('GET', KS.session);

// ---------- Вхід (кроки зі сторінки /api/tg-login) ----------
async function loginPhone(phone) {
  return withClient('', async (client) => {
    const c = creds();
    const r = await client.sendCode({ apiId: c.apiId, apiHash: c.apiHash }, phone);
    await redis('SET', KS.login, JSON.stringify({ phone, hash: r.phoneCodeHash, session: client.session.save() }), 'EX', '900');
    return { viaApp: !!r.isCodeViaApp };
  });
}

async function saveSession(client) {
  const me = await client.getMe();
  await redis('SET', KS.session, client.session.save());
  await redis('DEL', KS.login);
  return { name: [me.firstName, me.lastName].filter(Boolean).join(' '), username: me.username || null };
}

async function loginCode(code) {
  const raw = await redis('GET', KS.login);
  if (!raw) throw new Error('Час вийшов — почни спочатку з номера телефону');
  const st = JSON.parse(raw);
  return withClient(st.session, async (client) => {
    try {
      await client.invoke(new Api.auth.SignIn({ phoneNumber: st.phone, phoneCodeHash: st.hash, phoneCode: String(code).replace(/\D/g, '') }));
    } catch (e) {
      if (/SESSION_PASSWORD_NEEDED/.test(e.errorMessage || e.message)) {
        await redis('SET', KS.login, JSON.stringify({ ...st, session: client.session.save(), needPassword: true }), 'EX', '900');
        return { needPassword: true };
      }
      throw e;
    }
    return { ok: true, me: await saveSession(client) };
  });
}

async function loginPassword(password) {
  const raw = await redis('GET', KS.login);
  if (!raw) throw new Error('Час вийшов — почни спочатку з номера телефону');
  const st = JSON.parse(raw);
  return withClient(st.session, async (client) => {
    const pwd = await client.invoke(new Api.account.GetPassword());
    const check = await computeCheck(pwd, password);
    await client.invoke(new Api.auth.CheckPassword({ password: check }));
    return { ok: true, me: await saveSession(client) };
  });
}

async function logout() {
  const s = await getSession();
  if (s) {
    try { await withClient(s, (client) => client.invoke(new Api.auth.LogOut())); } catch (e) { /* сесію могли вже завершити в Telegram */ }
  }
  await redis('DEL', KS.session);
}

// ---------- Читання папки ----------
const titleText = (t) => (typeof t === 'string' ? t : (t && t.text) || '');

async function folderPeers(client, folder) {
  const r = await client.invoke(new Api.messages.GetDialogFilters());
  const list = Array.isArray(r) ? r : r.filters || [];
  const f = list.find((x) => titleText(x.title).trim().toLowerCase() === String(folder).trim().toLowerCase());
  if (!f) return { found: false, names: list.map((x) => titleText(x.title)).filter(Boolean) };
  return { found: true, peers: [...(f.pinnedPeers || []), ...(f.includePeers || [])].slice(0, MAX_CHATS) };
}

const peerKey = (p) => String(p.channelId || p.chatId || p.userId || '');

// Текст повідомлення → рядки з посиланнями (як у публічних каналах)
function toLines(msg) {
  const text = msg.message || '';
  const ents = msg.entities || [];
  const lines = [];
  let pos = 0;
  for (const part of text.split('\n')) {
    const start = pos, end = pos + part.length;
    const hrefs = [];
    for (const e of ents) {
      if (e.offset < start || e.offset > end) continue;
      if (e.url) hrefs.push(e.url);
      else if (e.className === 'MessageEntityUrl') hrefs.push(text.substr(e.offset, e.length));
      else if (e.className === 'MessageEntityMention') hrefs.push(`https://t.me/${text.substr(e.offset + 1, e.length - 1)}`);
    }
    if (part.trim() || hrefs.length) lines.push({ text: part.replace(/\s+/g, ' ').trim(), hrefs });
    pos = end + 1;
  }
  return lines;
}

// Нові повідомлення з усіх чатів папки. Курсори (останній номер у кожному чаті) — у state.cur['acct:<id>']
async function fetchAccount(cfg, state) {
  const session = await getSession();
  if (!session) throw new Error('акаунт не підключено (/account)');
  return withClient(session, async (client) => {
    const fp = await folderPeers(client, cfg.folder);
    if (!fp.found) throw new Error(`немає папки «${cfg.folder}» у Telegram${fp.names.length ? ` (є: ${fp.names.join(', ')})` : ''}`);
    const posts = [];
    for (const peer of fp.peers) {
      const id = peerKey(peer);
      if (!id || peer.className === 'InputPeerUser' || peer.className === 'InputPeerSelf') continue; // особисті переписки не читаємо
      const ck = `acct:${id}`;
      const cur = state.cur[ck];
      let msgs;
      try {
        msgs = await client.getMessages(peer, cur ? { limit: PER_CHAT, minId: cur } : { limit: 1 });
      } catch (e) {
        continue;
      }
      if (!msgs.length) continue;
      state.cur[ck] = Math.max(cur || 0, ...msgs.map((m) => m.id));
      if (!cur) continue; // новий чат: запам'ятали, де зупинились, старе не шлемо
      let chat = null;
      try { chat = await msgs[0].getChat(); } catch (e) { /* без назви */ }
      const chatTitle = (chat && (chat.title || chat.firstName)) || 'чат';
      const uname = chat && chat.username;
      for (const m of msgs) {
        if (!m.message || m.out) continue;
        let sender = null;
        try { sender = await m.getSender(); } catch (e) { /* анонімно */ }
        const isUser = sender && sender.className === 'User' && !sender.bot;
        posts.push({
          key: `acct:${id}/${m.id}`,
          n: m.id,
          channel: uname || id,
          channelTitle: chatTitle,
          url: uname ? `https://t.me/${uname}/${m.id}` : `https://t.me/c/${id}/${m.id}`,
          date: (m.date || 0) * 1000 || Date.now(),
          author: isUser ? [sender.firstName, sender.lastName].filter(Boolean).join(' ') : null,
          senderUsername: isUser ? sender.username || null : null,
          senderId: isUser ? String(sender.id) : null,
          lines: toLines(m),
        });
      }
    }
    return { posts, chats: fp.peers.length };
  });
}

async function accountInfo(cfg) {
  const session = await getSession();
  if (!session) return { connected: false };
  return withClient(session, async (client) => {
    const me = await client.getMe();
    const fp = await folderPeers(client, cfg.folder);
    return {
      connected: true,
      name: [me.firstName, me.lastName].filter(Boolean).join(' '),
      username: me.username || null,
      folderFound: fp.found,
      chats: fp.found ? fp.peers.length : 0,
      folders: fp.names || [],
    };
  });
}

module.exports = { toLines, creds, loginPhone, loginCode, loginPassword, logout, fetchAccount, accountInfo, getSession };
