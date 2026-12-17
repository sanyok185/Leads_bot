// Що вважати замовленням, як дістати контакт і як оформити повідомлення.
const { escapeHtml, escapeAttr, fmtTime } = require('./_lib');
const { hash } = require('./_sources');

const L = '\\p{L}\\d'; // літери й цифри будь-якої мови
const rx = (src) => new RegExp(src, 'iu');

// ---------- Категорії ----------
const CATS = {
  webflow: { label: '🔥 Webflow', title: 'Webflow' },
  sites: { label: '🟢 Сайт / лендінг', title: 'Сайти під ключ і лендінги' },
  layout: { label: '💻 Код / верстка', title: 'Розробка на коді та верстка з Figma' },
};

// Webflow і його екосистема: Relume, Finsweet, Client-First, Wized, сайти *.webflow.io
const WEBFLOW = rx('webflow|web-flow|вебфлоу|вебфлов|веб-флоу|веб\\s+флоу|relume|finsweet|client[\\s-]?first|wized|\\.webflow\\.io');

const SITE_WORD = '(?:сайт|сайта|сайту|сайты|сайти|сайтів|сайтов|веб-?сайт\\S*|лендинг\\S*|лендінг\\S*|landing\\S*|односторінков\\S*|одностраничн\\S*|інтернет-магазин\\S*|интернет-магазин\\S*|сайт-візитк\\S*|сайт-визитк\\S*)';
const SITE_VERB = '(?:розробк\\S*|розробит\\S*|розробіть|створенн\\S*|створит\\S*|створіть|зробит\\S*|зробіть|разработ\\S*|создани\\S*|создат\\S*|создайте|сделат\\S*|сделайте|собрат\\S*|зібрат\\S*|нужен|нужна|нужно|потрібен|потрібна|потрібно|треба|требуется|необхідн\\S*|необходим\\S*|шукаю|шукаємо|ищу|ищем|редизайн\\S*|переробит\\S*|переделат\\S*)';
// Якщо між дієсловом і «сайт» стоїть щось про тексти, рекламу чи SEO — це не створення сайту
const CONTENT = rx('текст|контент|стат(?:ей|ті|ьи|тю|ей)|пост(?:ів|ов|и)|seo|сео|наповн|наполн|реклам|трафик|трафік|просуван|продвиж|відгук|отзыв|guest|article|content|blog|backlink|traffic|\\bads\\b|відео|видео|фото|банер|баннер');
// Заголовок, що сам по собі про сайт: «Сайт на Wix…», «Website Building», «Лендінг для школи»
const TITLE_SITES = rx('^[^\\p{L}\\d]*(?:(?:new|small|simple|corporate|business|нов\\S*|простий|простой|невеликий|небольшой|корпоративн\\S*)\\s+)?(?:сайт|вебсайт|веб-сайт|лендинг|лендінг|landing|website|web[\\s-]?site|web\\s+build|інтернет-магазин|интернет-магазин|односторінк|одностранич)');
const SITES = [
  rx(`(?:сайт\\S*|лендинг\\S*|лендінг\\S*|магазин\\S*)\\s+(?:під|под)\\s+ключ`),
  rx(`${SITE_VERB}\\s+(?:\\S+\\s+){0,3}?${SITE_WORD}(?![${L}])`),
  rx(`${SITE_WORD}\\s+(?:на|под|під|on)\\s+(?:wordpress|woocommerce|wp|вордпрес)`),
  rx('лендинг|лендінг|landing[\\s-]?page|сайт-візитк|сайт-визитк|(?:корпоративн|односторінков|одностраничн|багатосторінков|многостраничн)\\S*\\s+сайт'),
  rx('сайт\\S*\\s+для\\s+(?:компан|бізнес|бизнес|студі|студи|салон|клінік|клиник|ресторан|кафе|школ|магазин|бренд|агенц|фірм|фирм|стоматол|готел|отел|фітнес|фитнес|юрист|адвокат)'),
  /\b(?:build|create|design|develop|make|redesign|rebuild|revamp|remake|need|needs|needed|want)\w*\s+(?:\S+\s+){0,4}?(?:website|web\s?site|landing\s?page|one[- ]pager)s?\b/i,
  /\bwebsite\s+(?:development|developer|design|designer|build|builder|redesign|creation|revamp)\b/i,
  /\b(?:landing[\s-]?page|one[- ]page(?:r| site| website))s?\b/i,
];

const VERSTKA = rx('сверстат\\S*|зверстат\\S*|верстк\\S*|верстальщик\\S*|верстальник\\S*|верстати|верстать|верстаєм\\S*|верстаем\\S*');
const WEB_CTX = rx('сайт|html|css|лендинг|лендінг|landing|адаптив|web|веб|webflow|tilda|тильд|тільд|wordpress|figma|фигм|фігм|framer|сторінк|страниц');
const PRINT = rx('книг|журнал|газет|буклет|брошюр|брошур|полиграф|поліграф|друк|печат|каталог|cmyk|вильот|вылет|презентац|листівк|листовк|візитк(?!а\\s+сайт)|визитк(?!а\\s+сайт)|меню\\s+(?:ресторан|кафе)|упаковк|етикет|этикет|pdf');
// Справжня згадка сайту (не «PDF для вебу»)
const STRONG_WEB = rx('сайт|html|лендинг|лендінг|landing|webflow|вебфлоу|website|web\\s?site|wordpress|tilda|тильд|тільд|framer');
const LAYOUT = [
  rx('(?:figma|фігм\\S*|фигм\\S*|psd|xd|макет\\S*|дизайн\\S*)\\s*(?:to|в|у|->|→|до|на|into|in)\\s*(?:html|code|код|верстк\\S*|webflow|вебфлоу|wordpress|tilda|тильд\\S*|тільд\\S*|framer|react|next)'),
  /\b(?:convert|turn|translate|implement|code|slice)\w*\s+(?:\S+\s+){0,3}?(?:figma|psd|xd|sketch|design|mockup)s?\s+(?:\S+\s+){0,2}?(?:to|into|in)\s+(?:html|code|webflow|wordpress|react|framer|a website|a live)/i,
  /\b(?:figma|psd|xd)[\s-]*(?:to|2|→|->)[\s-]*(?:html|code|webflow|wordpress|react)\b/i,
  /\bpixel[\s-]?perfect\b/i,
  // Сайт на коді: «лендінг на HTML», «сайт на React/Next», «custom coded website»
  rx('(?:сайт|лендинг|лендінг|landing|website|веб-?сайт)\\S*\\s+(?:\\S+\\s+){0,2}?(?:на|on|with|using|in)\\s+(?:чистому\\s+)?(?:html|react|next|vue|nuxt|astro|gatsby|svelte|js|javascript|коді|коде|code)'),
  rx('(?:html|react|next\\.?js|vue|nuxt|astro|gatsby)\\S*\\s+(?:\\S+\\s+){0,1}?(?:сайт|лендинг|лендінг|website|landing)'),
  /\bcustom[\s-]?(?:coded?|built)\s+(?:\S+\s+){0,1}?(?:website|site|landing)/i,
  rx('(?:frontend|front-end|фронтенд)[\\s-]?(?:розробни|разработчи|developer|dev)\\S*\\s+(?:\\S+\\s+){0,2}?(?:для|for)\\s+(?:\\S+\\s+){0,1}?(?:сайт|лендинг|лендінг|website|landing)'),
];

// Резюме й самопіар — це не замовлення
const NOT_ORDER = rx([
  '#резюме', '#resume', '#cv(?![a-z])', '#ищу_?работу', '#шукаю_?роботу', '#ищу_?заказ', '#шукаю_?замовлен',
  '(?<![' + L + '])резюме(?![' + L + '])', 'шука(?:ю|ємо)\\s+(?:роботу|замовлен|клієнт|підробіт)', 'ищу\\s+(?:работу|заказ|клиент|подработ)',
  'возьму\\s+(?:заказ|проект|в\\s+работу)', 'візьму\\s+(?:замовлен|проєкт|в\\s+роботу)', 'беру\\s+(?:заказ|проект)',
  'предлагаю\\s+(?:свои\\s+)?услуг', 'пропоную\\s+(?:свої\\s+)?послуг', '(?:мои|наши)\\s+услуги\\s*:', '(?:мої|наші)\\s+послуги\\s*:',
  'шукаю\\s+(?:завдан|проєктн|проектн|проєкти|замовник)', 'ищу\\s+(?:задач|проектн|заказчик)',
  '(?:виконаю|зроблю|розроблю|створю|зверстаю|сделаю|разработаю|создам|сверстаю)\\s+(?:\\S+\\s+){0,3}?(?:сайт|лендинг|лендінг|дизайн|верстк|landing)',
  '(?:мої|мои|наші|наши)\\s+(?:роботи|работы|кейси|кейсы)', '(?:моє|мое|наше)\\s+портфол', 'звертайтесь|обращайтесь|замовляйте|заказывайте',
  '(?:^|[.!?\\n])[^\\p{L}\\d]*(?:роблю|делаю|створюю|создаю|розробляю|разрабатываю|верстаю)\\s+(?:\\S+\\s+){0,2}?(?:сайт|лендинг|лендінг|landing)', 'i\\s+(?:build|make|design|create)\\s+(?:\\S+\\s+){0,2}?(?:websites|sites|landing)',
  '(?:^|[.!?]\\s*|\\n)\\s*я\\s*[—–-]?\\s*[А-ЯЁІЇЄҐA-Z][\\p{L}]+,?\\s+(?:\\S+\\s+)?(?:графічн|графическ|веб|ui|ux|дизайнер|розробник|разработчик|верстальщик|web|designer|developer)',
  'мої\\s+навички|мои\\s+навыки|my\\s+skills', 'с\\s+опытом\\s+работы\\s+(?:около|более|от)?\\s*\\d+\\s*(?:лет|год)', 'з\\s+досвідом\\s+(?:роботи\\s+)?(?:близько|понад|від)?\\s*\\d+\\s*(?:рок|років)',
'выполняем|виконуємо|выполним|виконаємо',
  'вартість\\s+(?:обговорюється|від)', 'стоимость\\s+(?:обсуждается|от)', 'ціни?\\s+від', 'цены?\\s+от',
  '(?:^|\\s)(?:від|от)\\s+\\d[\\d\\s]*\\s*(?:грн|₴|\\$|usd|дол)',
  'чим\\s+(?:я\\s+)?можу\\s+(?:вам\\s+)?допомогти|чем\\s+(?:я\\s+)?могу\\s+(?:вам\\s+)?помочь|чому\\s+(?:варто\\s+)?(?:обрати|звернутися\\s+до)\\s+(?:мене|нас)|почему\\s+(?:стоит\\s+)?(?:выбрать|обратиться\\s+к)\\s+(?:меня|нам|нас)|why\\s+(?:choose|work\\s+with)\\s+(?:me|us)',
  '(?:моїх|моих|наших)\\s+(?:реалізован|реализован|виконан|выполнен|останні|последн)\\S*\\s+(?:проєкт|проект|робіт|работ)|беру\\s+(?:як|как|і|и)\\s|допоможу\\s+(?:реалізувати|створити|зробити|запустити)|помогу\\s+(?:реализовать|создать|сделать|запустить)|(?:безкоштовно|бесплатно)\\s+(?:обговоримо|обсудим|проконсультую|оцін|оцен)|оцінимо\\s+вартість|оценим\\s+стоимость',
  'for\\s+hire\\]', '\\[for\\s+hire', 'seeking\\s+work', 'available\\s+for\\s+(?:work|hire|new\\s+projects)', 'open\\s+to\\s+work', 'hire\\s+me(?![a-z])', 'i\\s+will\\s+(?:build|create|design|develop|make)',
].join('|'));

// «Я UX/UI-дизайнер і Webflow-розробник…» без жодного «потрібно/шукаю/need» — резюме
const SELF_INTRO = rx('(?:^|[.!?\\n])[^\\p{L}\\d]*(?:я|i\\s*\'?\\s*a?m(?:\\s+an?)?)\\s+(?:\\S+\\s+){0,3}?\\S*?(?:дизайнер\\S*|розробни\\S*|разработчи\\S*|верстальщи\\S*|designer|developer)');
const NEED = rx('потрібн|потрібе|треба|шука|нужн|нужен|требует|ищу|ищем|need|looking\\s+for|hiring|вакансі|ваканси|замовлен|бюджет|budget');

// Реклама студій і фрилансерів: дві й більше ознак — це не замовник
const AD_SIGNALS = [
  rx('(?:ми|мы|we)\\s+(?:\\S+\\s+){0,3}?(?:робимо|зробимо|делаем|сделаем|створюємо|создаем|создаём|розробляємо|разрабатываем|допоможемо|поможем|build|create|design)'),
  rx('(?:зробимо|сделаем|запустимо|запустим)\\s+(?:\\S+\\s+){0,2}?за\\s+\\d'),
  rx('опиш(?:іть|ите)\\s+(?:вашу\\s+|свою\\s+)?(?:задачу|завдання|проєкт|проект)'),
  rx('(?:відгуки|отзывы|reviews|кейси|кейсы)\\s*:'),
  rx('(?:мы|ми|we\\s+are)\\s*[—–-]?\\s*(?:команда|студия|студія|агентство|агенція|веб-студ|agency|studio)'),
  rx('(?:сайт|website)\\s*:\\s*\\S+\\.[a-z]{2,}'),
  rx('(?:від|от|from)\\s+\\d+\\s*(?:днів|дні|дня|дней|тижн|недел|weeks?|days?)'),
  rx('горить\\?|горит\\?|терміново\\s+потрібен\\s+сайт\\?|нужен\\s+сайт\\?|потрібен\\s+сайт\\?|need\\s+a\\s+website\\?'),
  rx('(?:скільки|сколько)\\s+(?:заявок|клієнтів|клиентов)\\s+(?:ви|вы)'),
  rx('безкоштовн\\S*\\s+консультац|бесплатн\\S*\\s+консультац|free\\s+consultation|знижк|скидк|акці[яї]|акци[яи]'),
];
// Дві ознаки — реклама; одна ознака без жодного «шукаю/потрібен» — теж реклама
const isAd = (t) => { const n = AD_SIGNALS.filter((r) => r.test(t)).length; return n >= 2 || (n === 1 && !NEED.test(t)); };

// Повний робочий день — не цікавить (якщо поруч не сказано, що можна проєктно/фріланс/part-time)
const FULLTIME = rx('full[\\s-]?time|фул+[\\s-]?тайм|повн\\S*\\s+(?:зайнят|робоч\\S*\\s+д|ставк)|полн\\S*\\s+(?:занят|рабоч\\S*\\s+д|ставк)|(?:в|у)\\s+штат|штатн|працевлаштуван|трудоустройств|графік\\S*\\s*:?\\s*5\\s*\\/\\s*2|график\\S*\\s*:?\\s*5\\s*\\/\\s*2|(?:з|с)\\s*(?:9|10)[:.]00\\s*(?:до|-|–)\\s*(?:18|19)|оклад|соцпакет|медичн\\S*\\s+страхуван|медицинск\\S*\\s+страховк|оплачуван\\S*\\s+лікарнян|оплачиваем\\S*\\s+больничн|\\d+\\s+(?:робоч\\S*\\s+)?(?:днів|дні)\\s+відпустк|\\d+\\s+(?:рабоч\\S*\\s+)?дней\\s+отпуск|paid\\s+(?:vacation|time\\s+off|leave)|health\\s+insurance|medical\\s+insurance|бюджет\\S*\\s+на\\s+(?:придбання\\s+)?техні|оплачуван\\S*\\s+відпуст|оплачиваем\\S*\\s+отпуск|permanent\\s+(?:position|role)|in[\\s-]?house|в\\s+офіс|в\\s+офис');
const NOT_FULLTIME = rx('part[\\s-]?time|парт[\\s-]?тайм|частков\\S*\\s+зайнят|частичн\\S*\\s+занят|неповн\\S*\\s+зайнят|неполн\\S*\\s+занят|фриланс|фріланс|freelance|contract(?:or)?(?![a-z])|контракт|проєктн|проектн|разов|project[\\s-]?based|one[\\s-]?(?:off|time)\\s+project|підробіт|подработ|під\\s+проєкт|под\\s+проект');

// Вакансії не за твоїм профілем (на початку заголовка в каналах-підбірках)
const OTHER_ROLE = rx('^[^\\p{L}]*(?:\\S+\\s+){0,2}?(?:копирайтер|копірайтер|copywriter|графічн|графическ|graphic|маркетолог|marketer|marketing|smm|таргетолог|seo|сео|бэкенд|бекенд|backend|аналитик|аналітик|analyst|менеджер|manager|продаж|sales|рекрутер|recruiter|бухгалтер|юрист|ассистент|асистент|assistant|видео|відео|video|монтаж|email|e-mail|контент|content|qa|manual|тестировщик|тестувальник|devops|data|motion|media[\\s-]?buyer|медіабаєр|медиабайер|баєр|байер|buyer|affiliate|арбітраж|арбитраж|traffic|трафік|трафик|support|підтримк|поддержк|контент-менеджер|content\\s+manager|full[\\s-]?stack|фулстек|software\\s+engineer|backend|back-end|бекенд|\\.net|c#|java(?!script)|python|angular|android|ios|mobile|embedded|golang|ruby|ml\\s|ai\\s+engineer|qa\\s|моушн|3d|иллюстратор|ілюстратор|illustrator)');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Слово шукаємо з початку слова («москв» → «Москві», «Москва»); коротке (до 3 літер) — лише цілим словом («руб», «рф»)
const wordRx = (w) => {
  const t = w.trim();
  const whole = t.replace(/[^\p{L}\d]/gu, '').length <= 3;
  return new RegExp(`(?<![${L}])${escapeRe(t)}${whole ? `(?![${L}])` : ''}`, 'iu');
};

// WordPress/WooCommerce з версткою з Figma — підходить (це та сама верстка на коді)
const WP_WORDS = rx('^(?:wordpress|вордпрес|woocommerce|elementor)$');
const WP_FIGMA = rx('figma|фігм|фигм|макет|верстк|верстальн|верстальщ|зверстат|сверстат|тем[уиа]\\s+(?:для\\s+)?(?:wordpress|wp)|(?:wordpress|wp)[\\s-]+тем|custom\\s+theme|psd');
// Причини відкинути (резюме, реклама, повний день, чужа платформа, стоп-слово)
function rejectReason(t, cfg) {
  if (NOT_ORDER.test(t) || (SELF_INTRO.test(t) && !NEED.test(t))) return ('резюме/самореклама');
  if (isAd(t)) return ('реклама послуг');
  if (FULLTIME.test(t) && !NOT_FULLTIME.test(t)) return ('повний робочий день');
  const platform = !WEBFLOW.test(t) && (cfg.platforms || []).find((w) => w && wordRx(w).test(t) && !(WP_WORDS.test(w) && WP_FIGMA.test(t)));
  if (platform) return (`інша платформа «${platform}»`);
  const stop = (cfg.stop || []).find((w) => w && wordRx(w).test(t));
  if (stop) return (`стоп-слово «${stop}»`);
  return null;
}

function sitesMatch(t) {
  for (const r of SITES) {
    const m = t.match(r);
    if (m && !CONTENT.test(m[0])) return true;
  }
  return false;
}

// «Саме Webflow» чи «Webflow серед варіантів» (WordPress, Webflow або подібне)
const OTHER_CMS = /wordpress|wix|framer|shopify|squarespace|tilda|тильд|тільд|elementor|or similar|or another|or other|або\s+(?:інш|подібн)|или\s+(?:друг|подобн)|ou outra|o similar|ou autre/i;
function webflowStrength(title, text) {
  if (WEBFLOW.test(title || '')) return 'strong';
  const t = String(text || '');
  const m = t.match(WEBFLOW);
  if (!m) return null;
  const around = t.slice(Math.max(0, m.index - 60), m.index + 70);
  return OTHER_CMS.test(around) ? 'option' : 'strong';
}

// Повертає { cats: [...], word?: '...' } або причину, чому не підходить.
// opts.title — якщо задано, «сайт під ключ» шукаємо лише в ньому (для бірж)
// Заголовок про рекламу, SEO, SMM, тексти, відео, логотип — не про створення сайту
const TITLE_OFF = rx('реклам|(?<![\\p{L}])ads(?![\\p{L}])|таргет|smm|(?<![\\p{L}])seo|сео|маркет|продвиж|просуван|контекстн|ppc|копірайт|копирайт|текст|стат(?:ей|ті|ьи|тю)|відео|видео|монтаж|логотип|logo|банер|баннер|креатив|reels|рилс|наповн|наполн|лідогенер|лидогенер|вірус|вирус|взлом|злам|хостинг|домен|ssl|бекап|backup|перенос|перенесен|почт|пошт|1с|crm|бот(?![\\p{L}])');

function classify(text, cfg, only, opts = {}) {
  // Посилання не враховуємо: у них трапляються «.html», назви інших проєктів тощо
  const t = String(text || '').replace(/https?:\/\/\S+/g, ' ');
  const cats = [];
  if (WEBFLOW.test(t)) cats.push('webflow');
  // На біржах «сайт» шукаємо в заголовку й на початку опису (там замовник пише, що треба), а не в усьому тексті
  const siteText = opts.title != null ? `${opts.title}\n${t.slice(opts.title.length, opts.title.length + 350)}` : t;
  if (sitesMatch(siteText) || (opts.title != null && TITLE_SITES.test(opts.title))) cats.push('sites');
  if ((VERSTKA.test(t) && WEB_CTX.test(t) && !(PRINT.test(t) && !STRONG_WEB.test(t))) || LAYOUT.some((r) => r.test(t))) cats.push('layout');
  let word = null;
  for (const w of cfg.words || []) if (w && wordRx(w).test(t)) { word = w; break; }
  let found = cats.filter((c) => cfg.cats[c] !== false && (!only || only.includes(c)));
  if (!found.length && !word) return { cats: [], why: cats.length ? 'вимкнена тема' : 'не про сайти' };
  const why = rejectReason(t, cfg);
  if (why) return { cats: [], why };
  return { cats: found, word };
}

// ---------- Контакти ----------
const TG_USER = /(?<![\w.@/])@([a-z][a-z0-9_]{3,31})(?![a-z0-9_@.])/gi;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE = /(?<![\w+])(?:\+?\d[\d\s().-]{8,16}\d)(?![\w])/g;
const SKIP_HOST = /(?:^|\.)(?:t\.me|telegram\.me|telegra\.ph)$/i;

function tgFromHref(h) {
  const m = String(h).match(/^https?:\/\/(?:t|telegram)\.me\/([a-z][a-z0-9_]{3,31})\/?$/i);
  return m ? m[1] : null;
}

function contactsOf(text, hrefs, ignore) {
  const tgs = new Set(), emails = new Set(), phones = new Set(), links = [];
  for (const m of String(text).matchAll(TG_USER)) tgs.add(m[1]);
  for (const h of hrefs || []) {
    const u = tgFromHref(h);
    if (u) tgs.add(u);
    else if (/^mailto:/i.test(h)) emails.add(h.slice(7));
    else if (/^tel:/i.test(h)) phones.add(h.slice(4));
    else if (/^https?:\/\//i.test(h)) {
      let host = '';
      try { host = new URL(h).hostname; } catch (e) { continue; }
      if (/wa\.me$|whatsapp\.com$/i.test(host)) links.push(h);
      else if (!SKIP_HOST.test(host)) links.push(h);
    }
  }
  for (const m of String(text).matchAll(EMAIL)) emails.add(m[0]);
  for (const m of String(text).matchAll(PHONE)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13 && !/^(19|20)\d{6}$/.test(digits)) phones.add(m[0].trim());
  }
  const keep = (x) => !ignore || !ignore.has(String(x).toLowerCase());
  return {
    tg: [...tgs].filter(keep).filter((u) => !/^(?:s|joinchat|addstickers|share|proxy|iv)$/i.test(u)),
    emails: [...emails].filter(keep),
    phones: [...phones],
    links: [...new Set(links)].filter(keep),
  };
}

// Посилання й @юзернейми, що є майже в кожному пості каналу (підпис, реклама) — це не контакти замовника
function boilerplateOf(posts, channel) {
  const count = new Map();
  for (const p of posts) {
    const seen = new Set();
    const text = p.lines.map((l) => l.text).join('\n');
    for (const m of text.matchAll(TG_USER)) seen.add(m[1].toLowerCase());
    for (const l of p.lines) for (const h of l.hrefs) {
      seen.add(h.toLowerCase());
      const u = tgFromHref(h);
      if (u) seen.add(u.toLowerCase());
    }
    // Цілі рядки теж: підпис каналу («Наші ресурси…», реклама) повторюється в кожному пості
    for (const l of p.lines) if (l.text.length >= 8) seen.add(`line:${l.text.toLowerCase()}`);
    for (const s of seen) count.set(s, (count.get(s) || 0) + 1);
  }
  const limit = Math.max(3, Math.ceil(posts.length * 0.3));
  const out = new Set([String(channel).toLowerCase()]);
  for (const [k, n] of count) if (n >= limit) out.add(k);
  return out;
}

// Канонічні ключі: одне замовлення з різних джерел має збігтися хоча б за одним
function canonKeys(lead) {
  const keys = new Set([lead.key]);
  const urls = [lead.url, ...((lead.contacts && lead.contacts.links) || [])];
  for (const u of urls) {
    if (!u) continue;
    let m;
    if ((m = u.match(/freelancehunt\.com\/(?:\w+\/)?project\/[^/]+\/(\d+)\.html/))) keys.add(`fh:${m[1]}`);
    else if ((m = u.match(/peopleperhour\.com\/freelance-jobs\/.*-(\d{6,})(?:[/?#]|$)/))) keys.add(`pph:${m[1]}`);
    else if ((m = u.match(/djinni\.co\/jobs\/(\d+)/))) keys.add(`djinni:${m[1]}`);
    else if (!/t\.me\//.test(u)) keys.add(`u:${u.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase()}`);
  }
  const body = `${lead.title} ${lead.text}`.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim().slice(0, 160);
  if (body.length > 40) keys.add(`h:${hash(body)}`);
  return [...keys];
}

// ---------- Пост із Telegram → замовлення ----------
// Пости-підбірки (багато рядків, у кожного своє посилання) розбираємо по рядках
function leadsFromPost(post0, src, cfg, ignore) {
  // Прибираємо підпис каналу: рядки, що повторюються в багатьох постах, і все після розділювача ➖➖➖ / ———
  let lines0 = post0.lines.filter((l) => !(ignore && ignore.has(`line:${l.text.toLowerCase()}`)));
  const cut = lines0.findIndex((l, i) => i > 2 && /^[➖—–\-_=•·]{5,}$/.test(l.text.replace(/\s/g, '')));
  if (cut > 0) lines0 = lines0.slice(0, cut);
  const post = { ...post0, lines: lines0 };
  const linkLines = post.lines.filter((l) => l.hrefs.some((h) => /^https?:/.test(h) && !tgFromHref(h)));
  const isDigest = linkLines.length >= 4;
  const text = post.lines.map((l) => l.text).join('\n');
  const base = { src: src.id, srcName: `Telegram · ${src.name}`, date: post.date, postUrl: post.url };
  if (isDigest) {
    const out = [];
    post.lines.forEach((l, i) => {
      const href = l.hrefs.find((h) => /^https?:/.test(h) && !tgFromHref(h));
      if (!href || l.text.length < 12 || OTHER_ROLE.test(l.text) || titleOff(l.text) || (src.vacancy && !roleOk(l.text))) return;
      const c = classify(l.text, cfg, src.only);
      if (!c.cats.length && !c.word) return;
      out.push({
        ...base, key: `${post.key}#${i}`, cats: c.cats, word: c.word,
        title: l.text.replace(/^[^\p{L}\d]+/u, '').slice(0, 200), text: '', url: href,
        contacts: { tg: [], emails: [], phones: [], links: [href] },
      });
    });
    return out;
  }
  const c = classify(text, cfg, src.only);
  if (!c.cats.length && !c.word) return [];
  const hrefs = post.lines.flatMap((l) => l.hrefs);
  const contacts = contactsOf(text, hrefs, ignore);
  const lines = post.lines.map((l) => l.text).filter(Boolean);
  // Заголовок — перший змістовний рядок (не «Здравствуйте!» і не самі хештеги)
  const okTitle = (l, min) => !GREETING.test(l) && !/^(?:#\S+\s*)+$/.test(l) && !/^\S*https?:\/\/\S+$/.test(l) && !/:\s*$/.test(l) && l.replace(/[^\p{L}\d]/gu, '').length >= min;
  let ti = lines.findIndex((l) => okTitle(l, 15));
  if (ti < 0) ti = lines.findIndex((l) => okTitle(l, 6));
  if (ti < 0) ti = 0;
  const title = (lines[ti] || '').replace(/^[^\p{L}\d]+/u, '').slice(0, 200);
  if (OTHER_ROLE.test(title) && !c.cats.includes('webflow')) return [];
  if (titleOff(title)) return [];
  if (src.vacancy && !roleOk(title)) return [];
  return [{
    ...base, key: post.key, cats: c.cats, word: c.word, title, wf: c.cats.includes('webflow') ? webflowStrength(title, text) : null,
    text: lines.filter((_, i) => i !== ti).join('\n'), url: post.url, contacts,
    who: post.author || null,
  }];
}

const GREETING = rx('^[^\\p{L}]*(?:здравствуйте|привет(?:ствую)?|добр(?:ый|ий|ого)\\s+(?:день|вечер|вечір|дня|ранку|утро|времени\\s+суток)|вітаю|привіт|hello|hi|hey|всем\\s+привет|всім\\s+привіт|коллеги|колеги)[^\\p{L}]*(?:всем|всім|everyone|all)?[^\\p{L}]*$');

// Звичайне джерело (біржа, RSS) → замовлення
// Заголовки, де сайт лише фон: «зображення для інтернет-магазину», «допомога в налаштуваннях сайту», «пошук партнерів»
const HARD_OFF = rx('зображен|изображен|фото|картинк|ілюстрац|иллюстрац|налаштуван|настройк|партнер|консультац|аудит|тестуван|тестирован|правк|доопрацюв|доработ|виправ|исправ');

// Вакансія підходить лише тоді, коли сама назва посади про сайти: Webflow, сайт, лендінг, веб-розробник, frontend…
const ROLE_OK = rx('webflow|вебфлоу|сайт|website|web[\\s-]?site|лендинг|лендінг|landing|web[\\s-]?(?:developer|dev|designer|розробник|разработчик|дизайнер)|веб[\\s-]?(?:розробник|разработчик|програміст|программист|дизайнер|майстер|мастер)|front[\\s-]?end|фронтенд|фронт-енд|верстальн|верстальщ|верстк|html|no[\\s-]?code|ноу[\\s-]?код');
const roleOk = (title) => ROLE_OK.test(title || '') && !OTHER_ROLE.test(title || '');

function titleOff(title) {
  const t = title || '';
  const site = WEBFLOW.test(t) || sitesMatch(t) || TITLE_SITES.test(t);
  if (PRINT.test(t) && !STRONG_WEB.test(t)) return true; // друк: каталог, буклет, презентація…
  if (HARD_OFF.test(t) && !WEBFLOW.test(t)) return true;  // картинки, налаштування, пошук партнерів — не створення сайту
  return TITLE_OFF.test(t) && !site && !VERSTKA.test(t);
}

function leadFromItem(item, src, cfg) {
  if (src.vacancy && !roleOk(item.title)) return null; // вакансії: дивимось на назву посади, а не на обов'язки
  // Соцмережі: лише пости, де когось шукають, а не обговорення
  if (src.needIntent && !NEED.test(`${item.title}\n${item.text}`)) return null;
  if (titleOff(item.title)) return null;
  if (src.roleCheck && OTHER_ROLE.test(item.title) && !WEBFLOW.test(item.title)) return null;
  const c = classify(`${item.title}\n${item.text}`, cfg, src.only, src.titleSites ? { title: item.title } : {});
  // Вакансія з відповідною назвою посади, але без збігу в тексті — тема з назви
  if (src.vacancy && !c.cats.length && c.why === 'не про сайти' && !rejectReason(`${item.title}\n${item.text}`.replace(/https?:\/\/\S+/g, ' '), cfg)) {
    const t = item.title || '';
    const k = WEBFLOW.test(t) ? 'webflow' : /front|фронт|верст|html/i.test(t) ? 'layout' : 'sites';
    if (cfg.cats[k] !== false) { c.cats = [k]; delete c.why; }
  }
  // Рубрика біржі прямо каже «сайт під ключ» / «верстка» — довіряємо їй (якщо це не резюме і не стоп-слово)
  if (item.forceCats && item.forceCats.length && !c.why?.match(/резюме|стоп/)) {
    for (const k of item.forceCats) if (cfg.cats[k] !== false && !c.cats.includes(k)) c.cats.push(k);
  }
  if (!c.cats.length && !c.word) return null;
  if (cfg.minBudget > 0 && item.budget && item.budget.usd != null && item.budget.usd < cfg.minBudget) return null;
  const contacts = src.mode === 'recent' && src.id.startsWith('rss:') ? contactsOf(item.text, [], null) : { tg: [], emails: [], phones: [], links: [] };
  const wf = c.cats.includes('webflow') ? webflowStrength(item.title, item.text) : null;
  return { ...item, src: src.id, srcName: src.name, cats: c.cats, word: c.word, contacts, wf };
}

// ---------- Повідомлення ----------
const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);

function format(lead) {
  const tags = lead.cats.map((c) => (c === 'webflow' && lead.wf === 'option' ? '🟣 Webflow підходить' : CATS[c].label));
  if (lead.word) tags.push(`⭐ «${escapeHtml(lead.word)}»`);
  const out = [`${tags.join(' ')} · ${escapeHtml(lead.srcName)}`, '', `<b>${escapeHtml(cut(lead.title || 'Без назви', 200))}</b>`];
  if (lead.budget && lead.budget.text) {
    const usd = lead.budget.usd != null && !/USD/.test(lead.budget.text) ? ` (~$${Math.round(lead.budget.usd)})` : '';
    out.push(`💰 ${escapeHtml(lead.budget.text)}${usd}`);
  }
  if (lead.summary) out.push('', `🤖 ${escapeHtml(lead.summary)}`);
  const body = String(lead.text || '').trim();
  if (body) out.push('', escapeHtml(cut(body, lead.summary ? 500 : 900)));

  const c = lead.contacts || {};
  const contact = [
    ...c.tg.slice(0, 3).map((u) => `<a href="https://t.me/${u}">@${escapeHtml(u)}</a>`),
    ...c.emails.slice(0, 2).map(escapeHtml),
    ...c.phones.slice(0, 2).map(escapeHtml),
  ];
  out.push('');
  if (lead.uid && !c.tg.length) contact.unshift(`<a href="tg://user?id=${escapeAttr(lead.uid)}">${escapeHtml(lead.who || 'автор')}</a>`);
  if (contact.length) out.push(`👤 Контакт: ${contact.join(' · ')}`);
  else if (lead.via) out.push(`👤 ${escapeHtml(lead.via)}${lead.who ? ` · замовник ${escapeHtml(lead.who)}` : ''}`);
  else if (lead.who) out.push(`👤 ${escapeHtml(lead.who)} (контакт у пості)`);
  else out.push('👤 Контакт — за посиланням');
  const extra = (c.links || []).filter((h) => h !== lead.url).slice(0, 2);
  for (const h of extra) out.push(`🔗 <a href="${escapeAttr(h)}">${escapeHtml(cut(h.replace(/^https?:\/\/(www\.)?/, ''), 50))}</a>`);
  out.push(`🕒 ${fmtTime(lead.date || Date.now())}`);
  return out.join('\n').slice(0, 4000);
}

function buttons(lead) {
  const row = [];
  if (lead.url) row.push({ text: '🔗 Відкрити', url: lead.url });
  if (lead.postUrl && lead.postUrl !== lead.url) row.push({ text: '💬 Пост', url: lead.postUrl });
  const u = lead.contacts && lead.contacts.tg[0];
  const rows = [row];
  if (u) rows.push([{ text: `✉️ Написати @${u}`, url: `https://t.me/${u}` }]);
  rows.push([{ text: '🙈 Не цікаво', callback_data: 'hide' }]);
  return rows.filter((r) => r.length);
}

module.exports = { CATS, classify, contactsOf, boilerplateOf, canonKeys, leadsFromPost, leadFromItem, format, buttons };
