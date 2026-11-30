# Curated Search

A small metasearch engine that only returns results from sources you've
approved. The idea is close to SearXNG, except that you decide exactly which
sites can show up. It's aimed at families, schools, universities and government
teams.

Nothing is crawled or indexed. Each search goes to the sources on your list, the
results are merged, and anything your rules don't allow is thrown away.

It runs on plain Node (20.10 or newer) with no npm packages, database or build
step.

## Quick start

```bash
node server.js --demo
```

Then open <http://localhost:8080>. The demo comes with three sample lists
(university, family and government) and saves nothing on the server.

## Running your own

Copy `.env.example` to `.env` and set `ADMIN_TOKEN` to at least 16 characters.
If only certain people should be able to search, set `ACCESS_TOKEN` too.

```bash
node --env-file=.env server.js
```

Go to `/admin` and sign in with your admin token to edit the list.

`POLICY_PRESET` chooses which sample list you start from. Once you save, your
list lives in `data/policy.json`. That one file is your whole configuration, so
back it up. If it gets corrupted, searching stops until it's fixed, so nobody
ever searches without your rules.

There's also a Docker setup (`docker compose up -d --build`), though it hasn't
been tested yet.

The server only listens on localhost unless you set `HOST`. Before opening it up
to other machines, put it behind HTTPS (a reverse proxy or Tailscale will do),
because the tokens are sent in request headers. Set `TRUST_PROXY=1` only if the
proxy is yours.

## Source types

| Type | What it's for | What it needs |
|---|---|---|
| `links` | Pages you pick by hand | Nothing |
| `mediawiki` | Wikipedia, its sister sites, your own wiki | The wiki's `api.php` address |
| `wordpress` | Many school, agency and news sites | WordPress REST search enabled |
| `feed` | RSS or Atom search results | A URL with `{query}` in it |
| `json` | Public APIs and internal systems | A URL and a field mapping |
| `medlineplus` | Health topics from the US National Library of Medicine | Nothing |
| `web` | Any website, up to 32 domains per source | SearXNG or a Brave Search API key |

To search an ordinary website that doesn't fit the other types, you need the
`web` type, so set `SEARXNG_URL` or `BRAVE_API_KEY`. Neither has been tried
against a live service yet. Check the provider's terms and pricing first.

For internal systems that need a login, put the credential in an environment
variable such as `SOURCE_SECRET_WIKI=Bearer ...` and enter just the variable
name in the source settings.

`json` and `feed` sources accept `"method": "post"`, which moves everything after
the `?` into the request body. `{query}` has to come after the `?`. Test the
source after switching, since not every service accepts POST.

## How moderation works

These rules apply no matter what a source sends back:

- A result is only shown if it's on one of that source's allowed domains.
- Blocked domains, subdomains included, override every source.
- Blocked words stop matching searches. They also hide any result with the word
  in its title, summary or address.
- People searching can narrow the list, but they can't add to it.

It has real limits. Page contents are never read, so approving a site means
trusting whatever it publishes (Wikipedia covers adult topics, for example).
Once someone opens a result they can follow links anywhere, and word lists are
easy to get past with misspellings or another language. For children, use it
alongside parental controls on the device or network. Go through the sample
lists before you rely on them.

## Privacy

Searches do leave your server, because that's how metasearch works. Sources see
your server's address and none of the searcher's cookies or browser headers,
until the searcher opens a result. For sensitive internal searches, keep only
internal sources switched on.

- **Private mode** searches only `links` sources, so nothing goes to outside
  sites. Your own server still receives the search.
- **Personal data check:** if a search seems to contain an email address, phone
  number, card number, US social security number or IBAN, it's treated like
  private mode and the person is told why. It's on by default. It won't catch
  names, addresses, passwords, most national ID numbers or many local phone
  formats, and it can occasionally flag something harmless.
- The app keeps no search log and has no analytics. Recent searches and their
  results are cached in memory (300 entries at most) and reused for five minutes.
- Shareable links put the search after `#`, which isn't sent to the server. It
  does stay in browser history. Private mode and the personal data check leave it
  out of the address altogether.
- MediaWiki, SearXNG, Europe PMC, arXiv and HAL are queried by POST. Other live
  sources receive the search in the URL, where it's more likely to be logged.
- Common tracking parameters are removed from result links.
- Some English phrases about suicide and self-harm bring up a helpline message,
  even if the search is blocked. It misses a lot and doesn't replace
  supervision.

Whoever hosts the server may keep logs of their own.

## Security

The admin page stays disabled without a long enough `ADMIN_TOKEN`, tokens are
compared in constant time and requests are rate limited. Redirects to unapproved
hosts are refused, credentials are never forwarded to another origin, and
responses from sources are capped in size and time.

Admins can point the server at any URL, including internal ones, so treat the
admin token like access to the server itself. On a public deployment, add rate
limiting at the proxy as well.

## Deploying the demo to Netlify

`netlify.toml` is already set up. From the project folder:

```bash
npx netlify-cli login
npx netlify-cli deploy --prod
```

Connecting the repository in the Netlify dashboard works too. Drag-and-drop
(Netlify Drop) doesn't, because it won't build the function.

The Netlify version is a read-only demo and needs no environment variables.
Changes made on its admin page only affect your own browser. All searches go out
from Netlify's addresses, so some sources may rate limit or refuse them. Setting
`CONTACT` helps with services that ask clients to identify themselves.

Don't use a Netlify demo for anything sensitive:

- The build adds a Netlify tracing file to the function. In a local test it
  logged outgoing request URLs, which can include search words. It's unconfirmed
  whether that happens on the live platform.
- A public deployment on the free plan had a Netlify script and badge added to
  its pages. The content security policy blocks some of it, but the script does
  run alongside the search box.

## Sample sources

The sources labelled "FMHY picks" were selected by hand from the educational,
reading and miscellaneous pages of [FMHY](https://fmhy.net/), as were the
Wiktionary, Wikispecies, ETHW and HAL connectors. Other sources, such as
MedlinePlus, GOV.UK and the Federal Register, were added separately. This project
isn't affiliated with FMHY.

Nothing syncs from FMHY automatically. Its pages also list piracy sites and
material that doesn't belong on a children's list, so each link was chosen
individually, with new titles and descriptions. A listing isn't a guarantee of
quality or safety.

Wiktionary and Wikispecies are off by default because Wikimedia sites rate
limited the app during testing. ETHW is off because it returned HTTP 403 to the
Netlify demo. You can turn any of them on in `/admin`.

## API

| Route | Description |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/config` | Public details of the list |
| `POST /api/search` | Body: `q`, plus optional `category`, `openOnly`, `privateMode`, `exclude`, `blockedDomains`, `blockedTerms` |
| `GET`, `PUT /api/admin/policy` | Read or save the list (`Authorization: Bearer <ADMIN_TOKEN>`) |
| `POST /api/admin/test` | Try a source before saving it. Body: `source`, `q` |

If `ACCESS_TOKEN` is set, send it in an `X-Access-Token` header with config and
search requests.

## Development

```bash
node --test
```

The tests don't need an internet connection.

```
server.js           web server for self-hosting
netlify/functions/  API for the Netlify demo
src/                search engine, source connectors, moderation, API
public/             search and admin pages
presets/            sample source lists
test/               tests
releases/           packaged versions
```

Current limitations: there's one access code and one admin token (no user
accounts, SSO or audit log), and each running copy serves one list. A search
returns up to 10 results per source and 60 in total. The cache and rate limiter
are kept in memory.

## License

[MIT](LICENSE)
