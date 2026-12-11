// Політика конфіденційності для застосунку Meta (Threads API): …/api/privacy
const page = (EMAIL) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Privacy Policy — Leads Finder</title>
<style>body{font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;color:#111}h1{font-size:26px}h2{font-size:18px;margin-top:28px}</style></head><body>
<h1>Privacy Policy — Leads Finder</h1>
<p>Leads Finder is a personal tool operated by one freelance web developer in Ukraine. It searches public Threads posts for people who are looking to hire a website or Webflow developer and notifies the operator in a private Telegram chat, so that the operator can reply to the author on Threads.</p>
<h2>What data we access</h2>
<p>Only public Threads posts returned by the Threads Keyword Search API for job-related keywords (for example “webflow”, “need a website”): post text, permalink, timestamp and the author's public username. We do not access private profiles, direct messages, followers, or any data that is not public.</p>
<h2>How we use it</h2>
<p>Matching posts are shown only to the operator in a private Telegram chat. The data is not sold, shared with third parties, used for advertising, or used to build profiles of people.</p>
<h2>Storage and retention</h2>
<p>We store only post identifiers (to avoid showing the same post twice) and, for sent notifications, the post title and link for up to 200 most recent items. This data is kept in a private database and overwritten automatically.</p>
<h2>Data deletion</h2>
<p>If you want any post or information related to you removed, email <b>${EMAIL}</b> with the post link. We delete it within 7 days and confirm by email. Deleting your post on Threads also removes it from future search results.</p>
<h2>Contact</h2><p>${EMAIL}</p>
<p><small>Last updated: December 2026</small></p></body></html>`;

module.exports = (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const email = String(process.env.CONTACT_EMAIL || '').replace(/[<>&"]/g, '');
  if (!email) return res.status(200).send('Add CONTACT_EMAIL in Vercel to publish the privacy policy.');
  res.status(200).send(page(email));
};
