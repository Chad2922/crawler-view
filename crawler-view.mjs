#!/usr/bin/env node
// crawler-view: see a website the way search engines and AI crawlers see it.
//
//   npx crawler-view https://example.com [options]
//
// For the home page and an even sample of pages from the sitemap it reports:
//   - whether Googlebot, Bingbot, GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot
//     each get the page (status per user agent, Cloudflare challenge pages spotted)
//   - what robots.txt allows each of them to read
//   - how many words are in the raw HTML, and (with a browser installed) how many
//     appear only after JavaScript runs: AI crawlers do not run JavaScript
//   - title, meta description, canonical, h1, lang, Open Graph, JSON-LD, noindex
//   - duplicate titles and descriptions, sitemap problems, llms.txt
//
// Read-only and polite: one request at a time, a pause between requests, a timeout
// on each. It sends crawler user agents to test how a site treats them, so run it on
// sites you own or have permission to test.
//
// MIT License. Made by Halo Concepts (https://www.haloconcepts.ca).

import fs from 'node:fs';
import process from 'node:process';

const VERSION = '1.0.0';
const HELP = `crawler-view ${VERSION}: see a website the way search engines and AI crawlers see it.

Usage: crawler-view <url> [options]

Options:
  --pages <n>        pages to check, home page included (default 10)
  --delay <ms>       pause between requests (default 500)
  --timeout <ms>     give up on a request after this long (default 15000)
  --no-render        skip the browser check (raw HTML only)
  --json <file>      also write the full report as JSON
  --md <file>        also write the report as Markdown
  --fail-on <level>  exit with code 1 if any finding is at this level or worse
                     (high, medium or low); for CI pipelines
  -h, --help         show this help
  -v, --version      show the version

The browser check uses Playwright if it is installed (npm i -D playwright, or
playwright-core with Chrome installed; set CHROME_PATH to point at a browser).`;

// ── Arguments ────────────────────────────────────────────────
const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help') || !args.length) { console.log(HELP); process.exit(args.length ? 0 : 1); }
if (args.includes('-v') || args.includes('--version')) { console.log(VERSION); process.exit(0); }
const opt = (k, d) => { const i = args.indexOf(k); return i > -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const num = (k, d, min, max) => { const n = Number(opt(k, d)); if (!Number.isFinite(n) || n < min || n > max) { console.error(`${k} must be a number from ${min} to ${max}`); process.exit(1); } return n; };

let input = args.find(a => !a.startsWith('-') && !['--pages', '--delay', '--timeout', '--json', '--md', '--fail-on'].includes(args[args.indexOf(a) - 1]));
if (!input) { console.error('Give a website address, for example: crawler-view https://example.com'); process.exit(1); }
if (!/^https?:\/\//i.test(input)) input = 'https://' + input;
let start;
try { start = new URL(input); } catch { console.error(`Not a valid address: ${input}`); process.exit(1); }
const maxPages = num('--pages', 10, 1, 200);
const delay = num('--delay', 500, 0, 60000);
const timeout = num('--timeout', 15000, 1000, 120000);
const render = !args.includes('--no-render');
const failOn = opt('--fail-on', null);
if (failOn && !['high', 'medium', 'low'].includes(failOn)) { console.error('--fail-on must be high, medium or low'); process.exit(1); }

// ── Crawlers ─────────────────────────────────────────────────
const BOTS = {
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  Bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  'OAI-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  PerplexityBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
};
const SEARCH = ['Googlebot', 'Bingbot'];
// robots.txt-only tokens worth reporting (they are controls, not crawlers that fetch pages)
const ROBOTS_ONLY = ['ChatGPT-User', 'Google-Extended', 'Applebot-Extended', 'CCBot'];

const findings = [];
const add = (severity, page, title, detail = '') => findings.push({ severity, page, title, detail });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const VISITOR = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 crawler-view/${VERSION} (+https://github.com/Chad2922/crawler-view)`;

let first = true;
async function get(url, ua = VISITOR) {
  if (!first && delay) await sleep(delay);
  first = false;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    const text = await res.text().catch(() => '');
    return { status: res.status, headers: res.headers, text, url: res.url };
  } catch (e) {
    return { status: 0, headers: new Headers(), text: '', url, error: e.name === 'TimeoutError' ? `timed out after ${timeout} ms` : (e.cause?.code || e.message) };
  }
}
// A 200 that is really a bot check (Cloudflare and similar) is a block in disguise.
const challenged = r => r.headers.get('cf-mitigated') === 'challenge' || /<title>\s*(Just a moment|Attention Required|Access denied)/i.test(r.text.slice(0, 3000));
const ok = r => r.status >= 200 && r.status < 300 && !challenged(r);
const label = r => (r.status === 0 ? 'no answer' : challenged(r) ? `${r.status} (bot check page)` : String(r.status));

// ── Parsing ──────────────────────────────────────────────────
const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const strip = html => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<template[\s\S]*?<\/template>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ');
const countWords = s => (decode(s).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const first1 = (html, re) => { const m = re.exec(html); return m ? decode(m[1].replace(/\s+/g, ' ').trim()) : ''; };

function seo(html, headers) {
  const body = html.replace(/^[\s\S]*?<body[^>]*>/i, '');
  return {
    title: first1(html, /<title[^>]*>([\s\S]*?)<\/title>/i),
    description: first1(html, /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i) || first1(html, /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i),
    canonical: first1(html, /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || first1(html, /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i),
    h1: (html.match(/<h1[\s>]/gi) || []).length,
    lang: first1(html, /<html[^>]+lang=["']([^"']+)["']/i),
    ogTitle: /<meta[^>]+property=["']og:title["']/i.test(html),
    ogImage: /<meta[^>]+property=["']og:image["']/i.test(html),
    jsonLd: (html.match(/<script[^>]+application\/ld\+json/gi) || []).length,
    noindex: /<meta[^>]+name=["'](robots|googlebot)["'][^>]+content=["'][^"']*noindex/i.test(html) || /noindex/i.test(headers.get('x-robots-tag') || ''),
    words: countWords(strip(body)),
  };
}

// robots.txt per RFC 9309: groups by user agent, * and $ wildcards, longest match wins, Allow wins a tie.
function parseRobots(txt) {
  const groups = []; const sitemaps = []; let cur = null; let lastAgent = false;
  for (let line of String(txt).split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'sitemap') { sitemaps.push(val); continue; }
    if (key === 'user-agent') { if (!lastAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); lastAgent = true; continue; }
    lastAgent = false;
    if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
  }
  return { groups, sitemaps };
}
function robotsAllows(parsed, bot, path) {
  const b = bot.toLowerCase();
  let rules = parsed.groups.filter(g => g.agents.some(a => a !== '*' && b.includes(a))).flatMap(g => g.rules);
  if (!rules.length && !parsed.groups.some(g => g.agents.some(a => a !== '*' && b.includes(a)))) rules = parsed.groups.filter(g => g.agents.includes('*')).flatMap(g => g.rules);
  let best = null;
  for (const r of rules) {
    if (!r.path) continue;
    const anchored = r.path.endsWith('$');
    const re = new RegExp('^' + r.path.replace(/\$$/, '').replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + (anchored ? '$' : ''));
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return best ? best.allow : true;
}

// ── Find the site's real address ─────────────────────────────
console.error(`crawler-view ${VERSION}: checking ${start.href}`);
let home = await get(start.href);
if (home.status === 0) { console.error(`Could not reach ${start.href}: ${home.error === 'ENOTFOUND' ? 'that domain was not found (check the spelling)' : home.error}`); process.exit(1); }
let origin = new URL(home.url).origin;
if (origin !== start.origin) add('info', '/', `${start.origin} redirects to ${origin}`, 'Fine, as long as every canonical and sitemap entry uses the final address.');
// If the home page names its www / non-www twin as canonical, that twin is the real site: crawl it.
{
  const canon = seo(home.text, home.headers).canonical;
  let co = null; try { co = canon ? new URL(canon, home.url).origin : null; } catch {}
  const bare = o => o.replace(/^(https?:\/\/)www\./, '$1');
  if (co && co !== origin && bare(co) === bare(origin)) {
    add('medium', '/', `${origin} serves the site instead of redirecting to ${co}`, `The pages name ${co} as the real address, so search engines see two copies. A permanent (301) redirect to ${co} is cleaner.`);
    const twin = await get(co + new URL(home.url).pathname);
    if (ok(twin)) { home = twin; origin = new URL(twin.url).origin; }
  }
}

// ── robots.txt, sitemap, llms.txt ────────────────────────────
const robotsRes = await get(origin + '/robots.txt');
const robotsText = robotsRes.status === 200 && !/<html/i.test(robotsRes.text.slice(0, 500)) ? robotsRes.text : '';
const robots = parseRobots(robotsText);
if (!robotsText) add('low', '/robots.txt', 'No robots.txt', 'Not required, but it is where crawlers learn where the sitemap is.');
if (/BEGIN Cloudflare Managed content/i.test(robotsText)) add('medium', '/robots.txt', 'Cloudflare is adding its own AI crawler rules to robots.txt', 'The "Cloudflare Managed content" block disallows AI crawlers. Turn it off in the Cloudflare dashboard (AI Crawl Control) if you want AI tools to read the site.');
for (const bot of Object.keys(BOTS)) {
  if (!robotsAllows(robots, bot, '/')) add(SEARCH.includes(bot) ? 'high' : 'medium', '/robots.txt', `robots.txt blocks ${bot} from the whole site`, 'Fine only if someone decided that on purpose.');
}
const ROBOTS_NOTE = {
  'ChatGPT-User': 'ChatGPT cannot open your pages when a user asks it to.',
  'Google-Extended': 'Opts out of Gemini training; Google Search is not affected.',
  'Applebot-Extended': 'Opts out of Apple AI training; Siri and Spotlight search are not affected.',
  CCBot: 'Opts out of Common Crawl, a public dataset many AI models are trained on.',
};
for (const bot of ROBOTS_ONLY) if (!robotsAllows(robots, bot, '/')) add('low', '/robots.txt', `robots.txt blocks ${bot}`, ROBOTS_NOTE[bot] + ' Usually a deliberate choice.');

const sitemapUrl = robots.sitemaps[0] || origin + '/sitemap.xml';
const sm = await get(sitemapUrl);
let paths = [];
if (ok(sm) && /<(urlset|sitemapindex)/i.test(sm.text)) {
  const locsOf = t => [...t.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/gi)].map(m => decode(m[1]));
  let locs = locsOf(sm.text);
  if (/<sitemapindex/i.test(sm.text)) {
    const children = locs.slice(0, 3); locs = [];
    for (const c of children) { const r = await get(c); if (ok(r)) locs.push(...locsOf(r.text)); }
  }
  const offHost = locs.filter(l => { try { return new URL(l).origin !== origin; } catch { return false; } });
  if (offHost.length) add('medium', 'sitemap', `${offHost.length} sitemap URL${offHost.length > 1 ? 's point' : ' points'} at another address`, `For example ${offHost[0]}. Use ${origin} everywhere.`);
  paths = [...new Set(locs.map(l => { try { const u = new URL(l); return u.origin === origin ? u.pathname + u.search : null; } catch { return null; } }).filter(Boolean))];
  if (!locs.length) add('medium', 'sitemap', 'The sitemap is empty');
} else add('medium', 'sitemap', 'No sitemap found', `${sitemapUrl} answered ${label(sm)}. Crawlers find deep pages much later without one.`);

const llms = await get(origin + '/llms.txt');
const hasLlms = ok(llms) && !/<html/i.test(llms.text.slice(0, 300)) && llms.text.trim().length > 20;
if (!hasLlms) add('info', '/llms.txt', 'No llms.txt', 'Optional: a plain-text summary of the site for AI tools.');

// An even spread across the sitemap, not just the first few entries.
const homePath = new URL(home.url).pathname || '/';
const rest = paths.filter(p => p !== homePath);
const want = Math.max(0, maxPages - 1);
const step = rest.length > want ? rest.length / want : 1;
const sample = [];
for (let i = 0; i < Math.min(want, rest.length); i++) sample.push(rest[Math.floor(i * step)]);
const pages = [homePath, ...sample];

// ── Optional browser, for the after-JavaScript word count ────
let browser = null;
if (render) {
  let pw = null;
  for (const mod of ['playwright', 'playwright-core']) { try { pw = await import(mod); break; } catch {} }
  if (pw) {
    const guesses = [process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
    const exe = guesses.find(p => fs.existsSync(p));
    try { browser = await (pw.chromium || pw.default.chromium).launch({ headless: true, ...(exe ? { executablePath: exe } : {}) }); } catch { browser = null; }
  }
  if (!browser) console.error('No browser available, so the after-JavaScript word count is skipped (see --help).');
}
async function renderedWords(url) {
  if (!browser) return null;
  const page = await browser.newPage();
  try {
    await page.route('**/*', r => (/google-analytics|googletagmanager|doubleclick|clarity\.ms|hotjar|facebook\.net/.test(r.request().url()) ? r.abort() : r.continue()));
    await page.goto(url, { waitUntil: 'networkidle', timeout: Math.max(timeout, 30000) });
    await page.waitForTimeout(800);
    return countWords(await page.evaluate(() => document.body ? document.body.innerText : ''));
  } catch { return null; } finally { await page.close(); }
}

// ── Each page ────────────────────────────────────────────────
const report = [];
const seenTitles = new Map(), seenDesc = new Map();
for (const p of pages) {
  const url = origin + p;
  console.error(`  ${p}`);
  // Baseline: the page as an ordinary visitor gets it.
  const g = p === homePath ? home : await get(url);
  if (!ok(g)) {
    add('high', p, `The page does not load for a normal visitor (${label(g)})`, g.error || (challenged(g) || g.status === 403 ? 'The site may block automated checks like this one, so crawler access could not be tested.' : 'Crawlers get the same.'));
    report.push({ page: p, status: g.status }); continue;
  }
  const s = seo(g.text, g.headers);
  const statuses = {};
  for (const [bot, ua] of Object.entries(BOTS)) {
    const r = await get(url, ua);
    statuses[bot] = label(r);
    if (!ok(r)) add(SEARCH.includes(bot) ? 'high' : 'medium', p, `${bot} is turned away (${label(r)}) while a normal visitor gets ${g.status}`,
      `Usually a bot rule in Cloudflare or the host’s firewall, and then ${bot} cannot read or cite this page. Some large sites also refuse anything that claims to be ${bot} but does not come from ${bot}’s own network, which this test cannot tell apart${SEARCH.includes(bot) ? '; confirm with the URL Inspection tool in ' + (bot === 'Bingbot' ? 'Bing Webmaster Tools' : 'Google Search Console') : ''}.`);
  }
  const rendered = await renderedWords(url);
  report.push({ page: p, status: g.status, statuses, rendered, ...s });

  if (s.noindex) add('high', p, 'Page is set to noindex', 'Search engines are told to leave it out. Fine for thank-you, admin and preview pages only.');
  if (rendered != null && rendered > 80 && s.words < rendered * 0.5) add('high', p, `Only ${s.words} of ${rendered} words are in the HTML`, 'The rest appears after JavaScript runs. AI crawlers and link previews never see it, and Google sees it late. Render it into the HTML (static build or server rendering).');
  else if (s.words < 120) add('medium', p, `Thin page: ${s.words} words in the HTML`, 'Not much for a search engine or an AI answer to work with.');
  if (!s.title) add('high', p, 'No <title>');
  else if (s.title.length > 65) add('low', p, `Title is ${s.title.length} characters`, 'Google cuts titles off at around 60 characters.');
  if (!s.description) add('medium', p, 'No meta description', 'Google writes its own snippet, often badly.');
  else if (s.description.length > 170) add('low', p, `Meta description is ${s.description.length} characters`, 'Cut off past about 160 characters.');
  if (!s.canonical) add('low', p, 'No canonical link');
  else { try { if (new URL(s.canonical, url).origin !== origin) add('medium', p, `Canonical points at another address: ${s.canonical}`); } catch { add('medium', p, `Canonical is not a valid address: ${s.canonical}`); } }
  if (s.h1 === 0) add('medium', p, 'No <h1>');
  if (s.h1 > 1) add('low', p, `${s.h1} <h1> tags`);
  if (!s.lang) add('low', p, 'No lang attribute on <html>');
  if (!s.ogTitle || !s.ogImage) add('low', p, `Missing Open Graph ${[!s.ogTitle && 'title', !s.ogImage && 'image'].filter(Boolean).join(' and ')}`, 'Shared links show a bare card.');
  if (p === homePath && !s.jsonLd) add('low', p, 'No structured data (JSON-LD) on the home page', 'Organization or LocalBusiness data helps Google and AI answers get the basics right.');
  if (p !== homePath && !s.noindex) for (const bot of ['Googlebot', 'GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot']) if (!robotsAllows(robots, bot, p)) add('low', p, `robots.txt blocks ${bot} from this page`);
  if (s.title) seenTitles.set(s.title, [...(seenTitles.get(s.title) || []), p]);
  if (s.description) seenDesc.set(s.description, [...(seenDesc.get(s.description) || []), p]);
}
for (const [t, ps] of seenTitles) if (ps.length > 1) add('medium', ps.join(', '), `Same title on ${ps.length} pages: "${t.slice(0, 60)}"`);
for (const [, ps] of seenDesc) if (ps.length > 1) add('low', ps.join(', '), `Same meta description on ${ps.length} pages`);
if (browser) await browser.close();

// ── Output ───────────────────────────────────────────────────
const order = { high: 0, medium: 1, low: 2, info: 3 };
findings.sort((a, b) => order[a.severity] - order[b.severity]);
const count = sev => findings.filter(f => f.severity === sev).length;
const summary = `${count('high')} high, ${count('medium')} medium, ${count('low')} low`;
const blockedOf = r => (r.statuses ? Object.entries(r.statuses).filter(([, st]) => !/^2\d\d$/.test(st)).map(([b]) => b).join(', ') : '');

console.log(`\ncrawler view of ${origin}: ${report.length} page${report.length === 1 ? '' : 's'}${browser ? ', also rendered in a browser' : ', raw HTML only'}`);
console.log(`robots.txt ${robotsText ? 'found' : 'missing'} | sitemap ${paths.length ? paths.length + ' URLs' : 'missing'} | llms.txt ${hasLlms ? 'found' : 'missing'}\n`);
console.log('  page'.padEnd(42) + 'HTML words  after JS  title  desc  h1  blocked crawlers');
for (const r of report) {
  console.log(`  ${r.page.slice(0, 38).padEnd(40)}${String(r.words ?? '-').padStart(10)}  ${String(r.rendered ?? '-').padStart(8)}  ${r.title ? ' yes ' : ' NO  '}  ${r.description ? 'yes ' : 'NO  '}  ${String(r.h1 ?? '-').padStart(2)}  ${r.statuses ? blockedOf(r) || 'none' : 'all (page failed)'}`);
}
console.log(`\n  ${findings.length ? summary : 'no findings'}`);
for (const f of findings) console.log(`  [${f.severity.toUpperCase()}] ${f.page}: ${f.title}${f.detail ? '\n          ' + f.detail : ''}`);

const result = { tool: 'crawler-view', version: VERSION, origin, at: new Date().toISOString(), robotsTxt: !!robotsText, sitemapUrls: paths.length, llmsTxt: hasLlms, rendered: !!browser, pages: report, findings };
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(result, null, 2));
if (opt('--md')) {
  const md = [`# Crawler view: ${origin}`, '', `Checked ${result.at} with crawler-view ${VERSION}. ${report.length} pages${browser ? ', also rendered in a browser' : ''}. ${summary}.`, '',
    '| Page | HTML words | After JS | Title | Description | h1 | Blocked crawlers |', '|---|---|---|---|---|---|---|',
    ...report.map(r => `| ${r.page} | ${r.words ?? '-'} | ${r.rendered ?? '-'} | ${r.title ? 'yes' : 'no'} | ${r.description ? 'yes' : 'no'} | ${r.h1 ?? '-'} | ${r.statuses ? blockedOf(r) || 'none' : 'all'} |`),
    '', '## Findings', '', ...(findings.length ? findings.map(f => `- **${f.severity}** \`${f.page}\`: ${f.title}${f.detail ? '. ' + f.detail : ''}`) : ['None.']), ''];
  fs.writeFileSync(opt('--md'), md.join('\n'));
}
if (failOn && findings.some(f => order[f.severity] <= order[failOn])) process.exit(1);
