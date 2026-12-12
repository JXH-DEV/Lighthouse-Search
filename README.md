# Lighthouse Search

Lighthouse Search only shows results from sources an administrator has
approved. It comes in two Islamic editions:

- **Islamic Academic** searches the Quran, hadith, fiqh and fatwa sites, Islamic
  history, books and scholarly journals, in English and Arabic.
- **Islamic Family** is a smaller list for children and parents, with a word
  filter and children's encyclopedias.

It points you to other websites and does not give religious rulings. For a
ruling on your own situation, ask a qualified scholar.

- [How to search](#how-to-search)
- [What it searches](#what-it-searches)
- [Set it up](#set-it-up)
- [Manage sources](#manage-sources)
- [Settings](#settings)
- [Privacy](#privacy)
- [Questions](#questions)

## How to search

Type a word or a question and press Enter. English and Arabic both work, and
Arabic matches with or without vowel marks, so `الرحمة`, `رحمة` and `رَحْمَة` find
the same things.

| To | Do this |
|---|---|
| Search one kind of source | Pick a category under the search box, such as Hadith or Fiqh and Fatwa |
| Skip paywalled sources | Tick **Open access sources only** |
| Leave out a source | Open **Approved sources** and untick it |
| Keep your words on the server | Tick **Private mode** |
| Jump to the search box | Press `/` |
| Clear the search box | Press `Esc` |

Each result shows its site, the source that found it and whether it is open
access. Under the search box, a line such as "13 of 13 sources answered" opens
to show which sources replied. A source that keeps failing is skipped for a
minute so it doesn't slow every search down.

Private mode only searches the built-in directory of websites. Nothing is sent
to other sites and your words stay out of the address bar. You get fewer
results, mostly links to whole sites.

Some searches are handled differently:

- A search containing an email address, phone number, card number, US social
  security number or IBAN only checks the built-in directory.
- The Family edition does not run searches containing blocked words.
- A search about suicide or self-harm shows a helpline link, even when the
  search is blocked. Only some English and Arabic phrases are recognised.

## What it searches

### Islamic Academic

| Source | What you get |
|---|---|
| Quran.com | Verses, in Arabic and English |
| Directories | Chosen sites for Quran and tafsir, hadith, fiqh and fatwa, research institutes, books and Arabic reference |
| Crossref, DOAJ, Zenodo | Journal articles and open research, in English and Arabic |
| Internet Archive | Digitised books |
| Wikipedia and Arabic Wikipedia | Background reading |
| Web search groups | Pages from Quran and hadith sites, fiqh and fatwa sites, and scholarship sites. Needs SearXNG |
| OpenAlex | Scholarly works. Off until you [add a key](#openalex) |
| Dorar (الدرر السنية) | Hadith with their grading, for Arabic searches. Off until you [add a token](#dorar) |

The directories include Quran.com, the Quranic Arabic Corpus, Altafsir,
Sunnah.com, Hadeeth Encyclopedia, Dorar, IslamWeb, Dar al-Ifta al-Misriyyah,
SeekersGuidance, IslamQA, the Fiqh Council of North America, Yaqeen Institute,
the Program in Islamic Law at Harvard, the Oxford Centre for Islamic Studies,
Oxford Reference and Encyclopaedia Iranica.

The fiqh and fatwa sites differ in method. IslamQA follows a Salafi approach.
SeekersGuidance and Dar al-Ifta answer from the traditional Sunni schools. The
list has no Shia sources. An administrator can add them.

### Islamic Family

Quran.com, a short directory of family resources, Simple Wikipedia, Vikidia,
NASA, MedlinePlus and a few learning sites. It has no web search groups, because
those can reach any page of a site, including pages written for adults.

Apart from the word filter, nothing is checked for age. Simple Wikipedia and
Vikidia are written by volunteers, KidsHealth and MedlinePlus cover sexual
health, and Learning Roots is a shop. Look through the list before you give it
to a child.

The administrator chooses the sources, and individual pages are not reviewed.

## Set it up

First download the code:

```powershell
git clone https://github.com/JXH-DEV/Lighthouse-Search.git
```

```powershell
cd Lighthouse-Search
```

Then pick one of the ways below.

### On your computer

You need Node 20.10 or newer. There are no packages to install.

To look around with the demo, which has every list and saves nothing:

```powershell
node server.js --demo
```

To run your own copy, make a settings file (use `cp` instead of `copy` on macOS
and Linux):

```powershell
copy .env.example .env
```

Open `.env`, set `ADMIN_TOKEN` to a long random string of at least 16
characters, and start it:

```powershell
node --env-file=.env server.js
```

Search at <http://localhost:8080> and manage sources at
<http://localhost:8080/admin>. Web search groups are hidden unless SearXNG is
running, and everything else works without it.

### With Docker

This starts the app and SearXNG together. Make the settings file as above, set
`ADMIN_TOKEN` and `SEARXNG_SECRET` (any long random string) in `.env`, then run:

```powershell
docker compose up -d --build
```

The site is at <http://localhost:8080>. To let other people use it, put an HTTPS
reverse proxy such as Caddy, Nginx or Cloudflare Tunnel in front of it and set
`TRUST_PROXY=private`. Set `ACCESS_TOKEN` as well if the site should be private.

### Online for free on Render

[Render](https://render.com) has a free plan that runs the app and SearXNG in one
container, built straight from this repository. You don't need to download
anything.

1. [Create a Render account](https://dashboard.render.com/register). Signing in
   with GitHub is easiest.
2. Choose **New**, then **Web Service**, then **Public Git Repository**, and
   paste `https://github.com/JXH-DEV/Lighthouse-Search`.
3. Fill in:

   | Field | Value |
   |---|---|
   | Language | Docker |
   | Branch | `main` |
   | Dockerfile Path | `deploy/huggingface/Dockerfile` |
   | Instance Type | Free |
   | Health Check Path (under Advanced) | `/api/health` |

4. Add these environment variables:
   - `ADMIN_TOKEN`: a long random string of at least 16 characters.
   - `TRUST_PROXY`: `3`.
   - For the Family edition, `POLICY_PRESET`: `islamic-family`.
   - Optionally `CONTACT`: your website or email, which Wikimedia and Crossref
     ask for.
5. Deploy. The first build takes a few minutes, then the search page is at your
   `onrender.com` address.

Then open `/admin` on that address and sign in. The page shows the address the
server sees for you, which should be your own public IP address. If it isn't,
all visitors may be sharing one search limit, so change `TRUST_PROXY`.

On the free plan:

- The site sleeps after 15 minutes without visitors and takes about a minute to
  wake.
- Changes made in `/admin` are lost when it sleeps or restarts. To keep them, use
  **Export JSON**, replace the matching file in `presets/` in your copy of the
  repository and deploy again.
- An account gets 750 free hours a month. That covers one site, but two editions
  can't both stay awake all month.
- Render doesn't intend free services for production and may suspend one that
  makes an unusual number of outside requests. Move to a paid plan if many
  people use it.
- Search engines sometimes slow down or ask for a CAPTCHA when one host searches
  a lot. The web search groups then return nothing and the other sources keep
  working.

### Online on Hugging Face (paid)

Hugging Face needs a PRO subscription to create a Docker Space. With one:

1. Choose **New Space**, pick **Docker** and the blank template.
2. In the Space's **Settings**, add the secret `ADMIN_TOKEN`, and the variable
   `POLICY_PRESET` if you want the Family edition.
3. From the downloaded `Lighthouse-Search` folder, fetch your Space and copy the
   app into it:

   ```powershell
   git clone https://huggingface.co/spaces/YOUR-NAME/YOUR-SPACE ../YOUR-SPACE
   ```

   ```powershell
   node deploy/huggingface/prepare.mjs ../YOUR-SPACE
   ```

4. Upload it, using a Hugging Face access token with write access as the
   password:

   ```powershell
   cd ../YOUR-SPACE
   ```

   ```powershell
   git add .
   ```

   ```powershell
   git commit -m "Add Lighthouse Search"
   ```

   ```powershell
   git push
   ```

Then check the address shown in `/admin`, as for Render. Here `TRUST_PROXY` is
already set.

### A read-only demo on Netlify

This publishes every list with no sign-in, no saving and no web search groups:

```powershell
npx netlify-cli deploy --prod
```

Netlify may log request addresses, so don't use the demo for anything sensitive.

## Manage sources

Open `/admin` and enter the admin token. It stays in the browser tab until you
close it.

- Untick a source to switch it off, or use **Add a source** and **Edit**.
- **Test this source** shows real results before you save.
- **Blocked domains** are removed from every source, along with their
  subdomains.
- **Blocked words** stop matching searches and hide results with the word in the
  title, summary or address. They match whole words. End a word with `*` to
  match longer words too, so `casino*` covers `casinos`.
- **Example searches** and the **footer notice** can be changed here.
- **Export JSON** and **Import JSON** back up or share a list.

| Kind of source | Use it for | Needs |
|---|---|---|
| Hand-picked links | Websites you choose | Nothing |
| MediaWiki wiki | Wikipedia and other wikis | The wiki's `api.php` address |
| WordPress site | WordPress sites | Its search API switched on |
| Search feed | RSS or Atom search | An address containing `{query}` |
| JSON search API | Public APIs | An address containing `{query}` and the names of the result fields |
| MedlinePlus health topics | Health topics | Nothing |
| Approved websites | Any site, up to 32 domains | SearXNG or a Brave Search API key |

A source can be limited to searches written in one script, such as `Arabic` or
`Latin`, so an English-only service isn't asked for Arabic words.

## Settings

Put these in `.env`, or in your host's environment variables.

| Setting | Meaning |
|---|---|
| `ADMIN_TOKEN` | At least 16 characters. Without it `/admin` is off |
| `ACCESS_TOKEN` | If set, people must enter this code to search |
| `POLICY_PRESET` | Starting list: `islamic-academic`, `islamic-family`, `university`, `family` or `government` |
| `POLICY_FILE` | Where your edited list is saved. Default `data/policy.json`. Back it up. If it is damaged, searching stops until it is fixed |
| `CONTACT` | Your website or email, sent to sources that ask for it |
| `SOURCE_SECRET_OPENALEX` | Turns on [OpenAlex](#openalex) |
| `SOURCE_SECRET_DORAR` | Turns on [Dorar](#dorar) |
| `SEARXNG_URL` | Address of SearXNG. The Docker setups set it for you |
| `SEARXNG_SECRET` | Any long random string, for SearXNG under Docker |
| `BRAVE_API_KEY` | Use Brave Search for web search groups instead of SearXNG |
| `TRUST_PROXY` | `0` if nothing sits in front, `private` if your reverse proxy is on a private network, or the number of proxies (`3` on Render) |
| `HOST`, `PORT` | Where to listen. Default `127.0.0.1` and `8080` |

Passwords for your own internal sources go in settings named
`SOURCE_SECRET_...`. The source itself holds only the setting's name.

### OpenAlex

Get a free [OpenAlex key](https://openalex.org/settings/api) and set
`SOURCE_SECRET_OPENALEX` to `Bearer ` followed by the key.

### Dorar

Dorar gives access to its hadith API to people it approves.

1. Read the [terms of use](https://dorar.net/api-services/terms). Using the API
   means you agree to them.
2. Send the [access request](https://dorar.net/api-services/request). Dorar
   reviews it by hand, asks for a way to check your site before it goes public,
   and emails a token.
3. Set `SOURCE_SECRET_DORAR` to `Bearer ` followed by the token and restart.

Results show the grading in full ahead of the hadith, name Dorar and link to the
hadith's page, as the terms require. Keep it that way if you edit the source.
The gradings include weak and fabricated narrations, so read the grading first.
Dorar allows 60 requests a minute for your whole account.

## Privacy

- There are no ads, no analytics and no search history.
- Outside private mode your words are sent to the sources. They see the server's
  address, not yours.
- Recent searches and their answers are kept in memory for five minutes, or 30
  minutes for web search results, and are never written to disk.
- Search links keep your words after the `#`, which is not sent to the server.
  They do stay in your browser history, except in private mode or when the
  search contains personal data.
- Web search groups go through SearXNG, which asks Brave, DuckDuckGo and Bing.
  Those engines see your words.
- Whoever hosts the server may keep their own logs.

## Questions

**Why did a source say "unavailable"?** It was slow, down or refused the
request. Try again in a minute.

**Why is a result in a language I don't read?** Journal sources return whatever
matches. Untick the ones you don't want under Approved sources.

**Can children use the Academic edition?** It is not filtered for children. Use
the Family edition and supervise younger children. Word filters are easy to get
around, and sources can link anywhere.

**Why did the Family edition block a harmless search?** Blocked words are
matched in your search and in each result's title, summary and address. Ask the
administrator to adjust the list.

**Are there limits?** There is one access code and one admin token, with no user
accounts, and each running copy serves one list. A search shows up to 60
results, and each visitor can search 60 times a minute.

## Credits

Results come from the sources above and, in the other sample lists, from sites
picked from [FMHY](https://fmhy.net/), which is not affiliated with this
project. Please follow each provider's terms.

## License

[MIT](LICENSE)
