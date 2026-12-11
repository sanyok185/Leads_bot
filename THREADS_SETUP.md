# Threads: як підключити пошук замовлень

Бот шукає в Threads пости, де людина **шукає** виконавця (слова «шукаю», «потрібен», need, looking for, hiring) і пише про Webflow, сайт чи лендінг. Пошук іде раз на 10 хвилин за 7 запитами: `webflow`, `потрібен сайт`, `зробити сайт`, `шукаю розробника сайту`, `потрібен лендінг`, `looking for webflow developer`, `need a website`. Контакт у повідомленні — автор посту в Threads.

**Важливо.** Поки Meta не схвалить дозвіл `threads_keyword_search`, пошук працює **лише по твоїх власних постах**. Це нормально: так ти й перевіриш, що все працює, і запишеш відео для заявки.

---

## 1. Застосунок у Meta (≈15 хв)

1. Відкрий **developers.facebook.com** і увійди. Якщо просить, підтверди акаунт розробника (телефон або картка — це не оплата).
2. **My Apps → Create App**.
3. Назва: `Leads Finder`, пошта — твоя.
4. Use case: **Access the Threads API** → Next. Бізнес-портфоліо: «I don't want to connect a business portfolio yet» → Create app.
5. Ліворуч **Use cases → Access the Threads API → Customize → Permissions**: `threads_basic` уже є. Біля **threads_keyword_search** натисни **Add**.

## 2. Політика конфіденційності

1. У Vercel додай змінну `CONTACT_EMAIL` = твоя пошта → Redeploy.
2. Перевір, що відкривається `https://leadsbot-sanyok185s-projects.vercel.app/api/privacy`.
3. У застосунку Meta: **App settings → Basic**:
   - **Privacy Policy URL** і **User data deletion** (Data deletion instructions URL): обидва `https://leadsbot-sanyok185s-projects.vercel.app/api/privacy`
   - **App icon** 1024×1024 (будь-яка проста іконка), **Category**: Productivity
   - **Save changes**.

## 3. Токен для бота

1. **App roles → Roles → Add People → Threads Tester** → впиши свій нікнейм у Threads.
2. У застосунку Threads на телефоні: **Налаштування → Обліковий запис → Дозволи вебсайтів → Запрошення** → прийми запрошення від Leads Finder.
3. Назад у Meta: **Use cases → Access the Threads API → Settings → User Token Generator** → **Generate Access Token** біля свого акаунта → дозволь → скопіюй токен.
4. У Vercel додай змінну `THREADS_TOKEN` = цей токен → Redeploy.
5. У боті натисни /status — з'явиться розділ **Threads**. Бот сам оновлює токен раз на тиждень, тож вручну міняти не треба.

## 4. Перевірка до схвалення (і відео для заявки)

1. Зі свого Threads опублікуй тестовий пост, наприклад:
   *«Тест: шукаю розробника на Webflow для лендінгу, бюджет 300$»*
2. Через 10 хвилин (або одразу після /check) бот надішле його в Telegram.
3. **Запиши відео екрана** (1–2 хв, телефон або комп'ютер):
   - показуєш тестовий пост у Threads;
   - у боті натискаєш /check;
   - приходить повідомлення з цим постом, натискаєш «Відкрити» — відкривається пост у Threads.

## 5. Заявка на перевірку (App Review)

1. **App Review → Requests → Edit** (або **Use cases → Access the Threads API → Permissions → threads_keyword_search → Request advanced access**).
2. Заповни англійською (тексти нижче можна вставляти як є), прикріпи відео → **Submit for review**.
3. Розгляд зазвичай займає від кількох днів до кількох тижнів. Meta може попросити підтвердити особу чи бізнес — тоді напиши мені, що саме просять.

### How will your app use threads_keyword_search?

> Leads Finder is a personal lead-discovery tool used by a single freelance web developer from Ukraine. Every 10 minutes it runs a small fixed set of keyword searches (for example "webflow", "need a website", "looking for webflow developer", and their Ukrainian equivalents) using the Keyword Search API with search_type=RECENT.
>
> Only posts in which someone is looking to hire a web developer are kept. For each such post the app reads the post text, permalink, timestamp and the author's public username, and shows them to the developer in his private Telegram chat. The developer then opens the post on Threads and replies to the author to offer his services.
>
> The app does not publish, like, follow or message anyone automatically. Data is not sold or shared, is not used for advertising or profiling, and is stored only as post IDs for de-duplication plus a list of the 200 most recent notifications, which is overwritten automatically. The privacy policy explains how to request deletion.

### Step-by-step instructions for the reviewer

> 1. The app has no public login; it runs on a schedule for its single user.
> 2. The screencast shows: a public Threads post containing "Webflow" and a hiring request; the app's scheduled search (triggered manually with the /check command in our Telegram bot); the resulting private Telegram notification with the post text and author username; and the "Open" button opening the original post on Threads.
> 3. Privacy policy and data deletion instructions: https://leadsbot-sanyok185s-projects.vercel.app/api/privacy

### Why the app needs public posts

> Without public keyword search, the app can only see the developer's own posts, which makes it useless for finding people who are looking to hire. Access to public posts is limited to the job-related keywords above.

---

Після схвалення нічого міняти не треба: той самий токен почне знаходити публічні пости.
