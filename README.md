# Lighthouse Search

Lighthouse Search is a search engine that only shows results from sources an
administrator has approved. Nothing is crawled or indexed. Each search is sent
to the sources on the list, the answers are merged and ranked, and anything the
rules don't allow is dropped.

It comes in two Islamic editions, both free to run:

- **Islamic Academic** searches the Quran, hadith, fiqh and fatwa sites, Islamic
  history, books and scholarly journals, in English and Arabic.
- **Islamic Family** is a smaller list for children and parents, with a word
  filter and kid-friendly encyclopedias.

Lighthouse Search points you to other websites. It does not give religious
rulings. For a ruling on your own situation, ask a qualified scholar.

## Using the search

Type a word or a question and press Enter. English and Arabic both work, and
Arabic matches with or without vowel marks (so `الرحمة`, `رحمة` and `رَحْمَة` find
the same things).

- **Categories.** The buttons under the search box limit results to one kind of
  source, such as Quran and Tafsir, Hadith, Fiqh and Fatwa, or Research.
- **Open access sources only.** Hides sources that often sit behind a paywall.
  Each result shows a label saying whether it is open access.
- **Approved sources.** Open the list to see every source in use. Untick any
  you don't want. You can't add sources here, only the administrator can.
- **Private mode.** Only searches the built-in directory of websites that is
  matched on the server itself. Your words are not sent to other sites, and they
  are not put in the address bar. You get fewer results, mostly links to whole
  sites rather than pages.
- **Keyboard.** `/` jumps to the search box and `Esc` clears it.

Under the search results you will see "13 of 13 sources answered". Open it to
see which sources replied and which didn't. A source that is slow or down is
skipped for a minute so it doesn't hold up every search.

Some searches are not carried out:

- A search with an email address, phone number, card number, US social security
  number or IBAN in it is kept off outside sites and only checked against the
  built-in directory.
- In the Family edition, searches containing words from the block list are not
  run.
- Searches about suicide or self-harm show a helpline link, even when blocked.
  The phrases it recognises are limited and in English and Arabic.

### What it searches

**Islamic Academic**

| Source | What you get |
|---|---|
| Quran.com | Verses, in Arabic and English |
| Directories | Hand-picked sites for Quran and tafsir, hadith, fiqh and fatwa, research institutes, books and Arabic references |
| Crossref, DOAJ, Zenodo | Journal articles and open research, in English and Arabic |
| Internet Archive | Digitised books |
| OpenAlex | Scholarly works. Off until you add a key, see Settings |
| Dorar (الدرر السنية) | Hadith with their grading, for searches in Arabic. Off until you add a token, see below |
| Wikipedia and Arabic Wikipedia | Background reading |
| Web search groups | Quran and hadith sites, fiqh and fatwa sites, and scholarship sites, searched page by page through SearXNG |

The directory sites include Sunnah.com, Hadeeth Encyclopedia, Dorar, Altafsir,
the Quranic Arabic Corpus, IslamWeb, Dar al-Ifta al-Misriyyah, SeekersGuidance,
IslamQA, the Fiqh Council of North America, Yaqeen Institute, the Program in
Islamic Law at Harvard, the Oxford Centre for Islamic Studies, Oxford Reference
and Encyclopaedia Iranica.

The fiqh and fatwa sites differ in method. IslamQA follows a Salafi approach.
SeekersGuidance and Dar al-Ifta answer from the traditional Sunni schools. The
list has no Shia sources; an administrator can add them.

**Islamic Family** uses Quran.com, a short directory of family resources,
Simple Wikipedia, Vikidia, NASA, MedlinePlus and a handful of learning sites. It
has no web search groups, because they can reach any page of a site, including
pages written for adults.

None of these sources is filtered for age beyond the block list. Simple Wikipedia
and Vikidia are written by volunteers, KidsHealth and MedlinePlus cover sexual
health, and Learning Roots is a shop. Look through the list before you give it
to a child.

The sources approve what they publish, not Lighthouse Search. The administrator
chooses the list, and individual pages are not reviewed.

### Turning on Dorar

Dorar gives access to its hadith API to people it approves.

1. Read the [terms of use](https://dorar.net/api-services/terms). You agree to
   them by using the API.
2. Send the [access request](https://dorar.net/api-services/request). Dorar
   reviews it by hand, asks for a way to check your site before it goes public,
   and emails a token.
3. Set `SOURCE_SECRET_DORAR` to `Bearer ` followed by the token, in `.env` or as
   a secret on your Space, and restart.

The app already shows each grading in full ahead of the hadith, names Dorar and
links to the hadith's page. Keep it that way if you edit the source. Gradings
include weak and fabricated narrations, so read the grading before the text.

## Privacy

- There are no ads, no analytics and no search history.
- A search leaves the server unless you use private mode, because that is how a
  metasearch works. Sources see the server's address, not yours.
- Recent searches and their answers are kept in memory for five minutes and are
  never written to disk.
- Search links keep your words after the `#`, which isn't sent to the server.
  They do stay in your browser history. Private mode and the personal data check
  keep them out of the address.
- Web search groups go through SearXNG, which in turn asks search engines
  (Brave, DuckDuckGo and Bing). Those engines see the query.
- Whoever hosts the server may keep their own logs.

## Run it on your computer

You need Node 20.10 or newer. There are no packages to install.

To try the demo, which has every list and saves nothing:

```powershell
node server.js --demo
```

Open <http://localhost:8080>.

To run your own copy:

```powershell
copy .env.example .env
```

Edit `.env` and set `ADMIN_TOKEN` to a long random string (16 characters or
more), then:

```powershell
node --env-file=.env server.js
```

Search at <http://localhost:8080> and manage sources at
<http://localhost:8080/admin>.

Web search groups need SearXNG. Without it those groups are hidden and
everything else works.

## Run it with Docker

This starts the search app and SearXNG together.

```powershell
copy .env.example .env
```

In `.env`, set `ADMIN_TOKEN` and `SEARXNG_SECRET` (any long random string), then:

```powershell
docker compose up -d --build
```

The site is at <http://localhost:8080>. To make it available to other people,
put an HTTPS reverse proxy (Caddy, Nginx or Cloudflare Tunnel) in front of it,
set `TRUST_PROXY=private` and set `ACCESS_TOKEN` if the site should be private.

## Put it online for free on Hugging Face

A free Hugging Face Space can run the app and SearXNG together in one container.
You need a Hugging Face account.

1. On Hugging Face choose **New Space**, pick **Docker** as the SDK, choose the
   blank template and set the Space to public.
2. In the Space's **Settings**, under **Variables and secrets**, add these
   secrets:
   - `ADMIN_TOKEN`: a long random string (16 characters or more).
   - `SEARXNG_SECRET`: another long random string. If you leave it out, a new
     one is made each time the Space starts, which is fine.
3. Add these variables if you want a different edition or contact address:
   - `POLICY_PRESET`: `islamic-academic` (the default) or `islamic-family`.
   - `CONTACT`: a website or email address. Wikimedia and Crossref ask
     programs to identify themselves.
4. Clone the Space to your computer, then copy this project's files into it:

   ```powershell
   git clone https://huggingface.co/spaces/YOUR-NAME/YOUR-SPACE
   node deploy/huggingface/prepare.mjs ../YOUR-SPACE
   ```

5. Commit and push from inside the Space folder:

   ```powershell
   cd ../YOUR-SPACE
   git add .
   git commit -m "Add Lighthouse Search"
   git push
   ```

The Space builds the image, which takes a few minutes, and then shows the
search page. Run a second Space with `POLICY_PRESET=islamic-family` for the
Family edition, because each running copy serves one list.

Then open `/admin` on the Space and sign in. The page shows the address the
server sees for you. It should match your own public IP address. If it shows
something else, all visitors may be sharing one search limit: set `TRUST_PROXY`
to the number of proxies in front of the app.

Things to know about free Spaces:

- A free Space goes to sleep after a while without visitors and wakes up on the
  next visit, which takes a short wait.
- The disk is wiped whenever the Space restarts. Changes you make in `/admin`
  last until then. To keep them, use **Export JSON** in `/admin`, replace the
  matching file in `presets/` and push again.
- Web search groups depend on search engines that sometimes slow down or ask
  for a CAPTCHA when many searches come from one host. When that happens those
  groups return nothing and the rest of the sources keep working.

## Managing sources

Open `/admin` and enter the admin token. The token stays in the browser tab
until you close it.

- **Add a source** or edit an existing one, and use **Test this source** to see
  real results before you save.
- **Blocked domains** are removed from every source, along with their
  subdomains.
- **Blocked words** stop matching searches and hide results with the word in the
  title, summary or address. They match whole words. Put `*` at the end to also
  match longer words, so `casino*` covers `casinos`.
- **Example searches** and a **footer notice** can be changed here too.
- **Export JSON** and **Import JSON** let you back up or share a list.

Source types:

| Type | Use it for | Needs |
|---|---|---|
| `links` | Websites you pick by hand | Nothing |
| `mediawiki` | Wikipedia and other wikis | The wiki's `api.php` address |
| `wordpress` | Sites with WordPress search | WordPress REST search enabled |
| `feed` | RSS or Atom search | A URL with `{query}` |
| `json` | Public APIs | A URL with `{query}` and a field mapping |
| `medlineplus` | Health topics (US National Library of Medicine) | Nothing |
| `web` | Any website, up to 32 domains | SearXNG or a Brave Search API key |

A source can be limited to queries written in a script, such as `Arabic` or
`Latin`, so an English-only API isn't asked for Arabic searches.

Each list is a single JSON file. Run with `POLICY_FILE` pointing somewhere you
back up (the default is `data/policy.json`). If the file is damaged, searching
stops until it is fixed.

## Settings

| Setting | Meaning |
|---|---|
| `ADMIN_TOKEN` | 16 or more characters. Without it `/admin` is off. |
| `ACCESS_TOKEN` | If set, people must enter this code to search. |
| `POLICY_PRESET` | Starting list: `islamic-academic`, `islamic-family`, `university`, `family` or `government`. |
| `POLICY_FILE` | Where the edited list is saved. Default `data/policy.json`. |
| `SEARXNG_URL` | Address of SearXNG, for `web` sources. Docker sets this for you. |
| `SOURCE_SECRET_OPENALEX` | `Bearer ` followed by a free [OpenAlex key](https://openalex.org/settings/api). Turns OpenAlex on. |
| `SOURCE_SECRET_DORAR` | `Bearer ` followed by your Dorar token. Turns Dorar on. |
| `BRAVE_API_KEY` | Use Brave Search for `web` sources instead of SearXNG. |
| `CONTACT` | Your website or email, sent to sources that ask for it. |
| `TRUST_PROXY` | `0` if nothing sits in front. `private` if your reverse proxy is on a private network, as on Hugging Face. Or the number of proxies. |
| `HOST`, `PORT` | Where to listen. Default `127.0.0.1` and `8080`. |

Passwords for internal sources go in variables named `SOURCE_SECRET_...`, and the
source setting holds only the variable's name.

## Questions

**Why did a source say "unavailable"?** It was slow, down or refused the request.
Try again in a minute.

**Why is a result in a language I don't read?** Journal sources return whatever
matches. Switch off sources you don't want in the approved sources list.

**Can children use the Academic edition?** It is not filtered for children. Use
the Family edition and supervise younger children. Word lists are easy to get
around, and the sources can link anywhere.

**Why does the Family edition block a harmless search?** Blocked words are
matched in the search and in each result's title, summary and address. Ask the
administrator to adjust the list in `/admin`.

## Limits

One access code and one admin token, with no user accounts. Each running copy
serves one list. A search returns up to 10 results per source and 60 in total.
The cache and rate limiter live in memory and reset when the server restarts.

## Read-only demo on Netlify

`netlify.toml` deploys a read-only demo of all the lists, with no admin page and
no web search groups. Run `npx netlify-cli deploy --prod` from this folder.
Searches go out from Netlify's servers, and Netlify's own tooling may log
request URLs, so don't use the demo for anything sensitive.

## For developers

```powershell
node --test
```

The tests need no internet connection.

```
server.js           web server
netlify/functions/  read-only demo on Netlify
src/                search engine, connectors, moderation, API
public/             search and admin pages
presets/            starting lists
deploy/             SearXNG settings and Hugging Face files
test/               tests
```

HTTP API:

| Route | Description |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/config` | Public details of the list |
| `POST /api/search` | Body: `q`, plus optional `category`, `openOnly`, `privateMode`, `exclude`, `blockedDomains`, `blockedTerms` |
| `GET`, `PUT /api/admin/policy` | Read or save the list (`Authorization: Bearer <ADMIN_TOKEN>`) |
| `POST /api/admin/test` | Try a source before saving it. Body: `source`, `q` |

When `ACCESS_TOKEN` is set, send it as `X-Access-Token` on config and search
requests.

## Credits

Search results and metadata come from Quran.com, Crossref, DOAJ, Zenodo,
Internet Archive, Wikimedia projects, Vikidia, NASA, MedlinePlus and the sites
in the directories. Please follow each provider's terms. Some sample lists
(university, family and government) include sites hand-picked from
[FMHY](https://fmhy.net/), which is not affiliated with this project.

## License

[MIT](LICENSE)
