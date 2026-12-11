# crawler-view

See your website the way Google, Bing and the AI crawlers see it.

More people now ask ChatGPT, Claude or Perplexity for a recommendation instead of searching. Those tools can only recommend a site they can read, and plenty of sites shut them out without knowing it: a line in robots.txt added by a theme, a Cloudflare bot setting that is on by default, or pages whose words only appear after JavaScript runs (AI crawlers do not run JavaScript).

`crawler-view` checks all of that from the command line, for your home page and a sample of pages from your sitemap.

```
npx github:Chad2922/crawler-view https://example.com
```

No install and no dependencies. Node 18 or newer. Or clone the repo and run `node crawler-view.mjs <url>`.

## What It Checks

| Check | Why it matters |
|---|---|
| Each crawler's access: Googlebot, Bingbot, GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot | A firewall or bot rule can turn a crawler away even when robots.txt allows it |
| Bot check pages (a 200 that is really a challenge) | Counted as a block, because the crawler never sees your content |
| robots.txt rules for each crawler, plus ChatGPT-User, Google-Extended, Applebot-Extended and CCBot | Full matching: groups, `*` and `$` wildcards, longest rule wins |
| Cloudflare's managed robots.txt block | Newer Cloudflare zones add AI crawler rules to robots.txt on their own |
| Words in the raw HTML vs after JavaScript runs | If most of the page needs JavaScript, AI crawlers and link previews see a blank |
| Title, meta description, canonical, h1, lang, Open Graph, JSON-LD, noindex | The basics search engines and AI answers lean on |
| Duplicate titles and descriptions across pages | Pages competing with each other |
| www vs non-www serving two copies | Search engines see the site twice |
| Sitemap (and sitemap index), off-host URLs in it, llms.txt | How crawlers find every page |

The after-JavaScript word count needs a browser. If [Playwright](https://playwright.dev) is installed (`npm i -D playwright`, or `playwright-core` with Chrome on the machine), crawler-view uses it. Set `CHROME_PATH` to point at a specific browser. Without one, it checks the raw HTML only and says so.

## Example

```
$ npx github:Chad2922/crawler-view https://www.example-bakery.ca --pages 4

crawler view of https://www.example-bakery.ca: 4 pages, also rendered in a browser
robots.txt found | sitemap 18 URLs | llms.txt missing

  page                                    HTML words  after JS  title  desc  h1  blocked crawlers
  /                                               42       610   yes   yes    1  GPTBot, ClaudeBot
  /menu                                           38       955   yes   NO     1  GPTBot, ClaudeBot
  /about                                          35       402   yes   yes    0  GPTBot, ClaudeBot
  /contact                                        31       118   yes   yes    1  GPTBot, ClaudeBot

  3 high, 9 medium, 2 low
  [HIGH] /: Only 42 of 610 words are in the HTML
          The rest appears after JavaScript runs. AI crawlers and link previews never see it...
  [MEDIUM] /: GPTBot is turned away (403) while a normal visitor gets 200
          Usually a bot rule in Cloudflare or the host's firewall...
```

(Illustrative output for a typical page-builder site.)

## Options

```
--pages <n>        pages to check, home page included (default 10)
--delay <ms>       pause between requests (default 500)
--timeout <ms>     give up on a request after this long (default 15000)
--no-render        skip the browser check (raw HTML only)
--json <file>      also write the full report as JSON
--md <file>        also write the report as Markdown
--fail-on <level>  exit with code 1 if any finding is at this level or worse
                   (high, medium or low); for CI pipelines
```

### In CI

Catch a deploy that hides your site from crawlers before your customers notice:

```yaml
- run: npx github:Chad2922/crawler-view https://staging.example.com --pages 5 --no-render --fail-on high
```

## Be Polite

crawler-view is read-only and gentle: one request at a time, a pause between requests, a timeout on each. A run of 10 pages makes about 75 requests. It sends each crawler's user agent to see how a site treats it, so run it on sites you own or have permission to test.

## Limits

- It tests by user agent. Some large sites also check that a request claiming to be Googlebot really comes from Google's network, and refuse it otherwise. crawler-view cannot tell that apart from a real block, so it says so; confirm with URL Inspection in Google Search Console or Bing Webmaster Tools.
- It samples pages evenly across your sitemap rather than crawling every page.
- robots.txt is one signal. Being allowed in does not guarantee an AI tool will cite you.

## Prefer a Web Page?

The same checks for a single page, in the browser, free: [Can ChatGPT see your website?](https://www.haloconcepts.ca/ai-visibility-checker) For a broader score (speed, phones, search basics, local trust), try the [free website grader](https://www.haloconcepts.ca/website-grader).

## License

MIT. Made by [Halo Concepts](https://www.haloconcepts.ca), a web design studio in Vancouver, BC. Issues and pull requests welcome.
