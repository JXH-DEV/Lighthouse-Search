import { api, el, plural, storage } from './common.js';

const $ = id => document.getElementById(id);
const PAGE = 15;
const EXAMPLES = {
  university: ['photosynthesis', 'fetch api', 'calculus textbook'],
  family: ['planets', 'volcano', 'how do bees make honey'],
  government: ['passport renewal', 'data privacy', 'cybersecurity framework'],
};
const ACCESS = { open: 'Open access', mixed: 'Some content may be paywalled', restricted: 'Mostly paywalled or sign-in' };

const state = { config: null, query: '', category: 'all', openOnly: false, privateMode: storage.get('private', false), profile: '', results: [], shown: 0, inFlight: null };

const accessHeader = () => {
  const code = storage.get('access', '', 'sessionStorage');
  return code ? { 'x-access-token': code } : {};
};
const excludedKey = () => `excluded.${state.config.name}`;
const excluded = () => storage.get(excludedKey(), []);
const sandbox = () => (state.config?.demo ? storage.get(`sandbox.${state.profile}`, null) : null);

// the query goes after #, which browsers don't send to the server
function readHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  return { q: params.get('q') ?? '', c: params.get('c') ?? 'all', p: params.get('p') ?? '', open: params.get('open') === '1' };
}

function writeHash(push, includeQuery = true) {
  const params = new URLSearchParams();
  if (state.query && includeQuery && !state.privateMode) params.set('q', state.query);
  if (state.category !== 'all') params.set('c', state.category);
  if (state.openOnly) params.set('open', '1');
  if (state.config?.demo) params.set('p', state.profile);
  const url = params.size ? `#${params}` : location.pathname;
  if (url !== location.hash) history[push ? 'pushState' : 'replaceState'](null, '', url);
}

async function loadConfig() {
  try {
    state.config = await api(`/api/config?profile=${encodeURIComponent(state.profile)}`, { headers: accessHeader() });
  } catch (error) {
    if (error.status === 401) {
      $('access-form').hidden = false;
      $('access-code').focus();
      $('status').textContent = storage.get('access', '', 'sessionStorage') ? 'That access code was not accepted.' : '';
    } else {
      $('status').textContent = error.message;
    }
    return false;
  }
  $('access-form').hidden = true;
  $('status').textContent = '';
  renderConfig();
  return true;
}

function renderConfig() {
  const { config } = state;
  $('tagline').textContent = config.description || `Every result comes from a source approved in the ${config.name} list.`;
  document.title = `${config.name} · Curated Search`;

  $('profile-wrap').hidden = !config.demo;
  if (config.demo) {
    if (!config.profiles.some(p => p.id === state.profile)) state.profile = config.profiles[0].id;
    $('profile').replaceChildren(...config.profiles.map(p => el('option', { value: p.id, textContent: p.name })));
    $('profile').value = state.profile;
  }

  if (state.category !== 'all' && !config.categories.some(c => c.id === state.category)) state.category = 'all';
  const used = new Set(config.sources.map(s => s.category));
  $('categories').replaceChildren(...[{ id: 'all', label: 'All' }, ...config.categories.filter(c => used.has(c.id))].map(c =>
    el('button', {
      type: 'button', className: 'chip', textContent: c.label, 'data-id': c.id, 'aria-pressed': String(c.id === state.category),
      onclick: () => { state.category = c.id; markCategory(c.id); rerun(); },
    })));

  $('open-only').checked = state.openOnly;
  $('private-mode').checked = state.privateMode;
  renderSources();

  const examples = (config.demo && EXAMPLES[state.profile]) || [];
  $('examples').replaceChildren(...(examples.length ? [el('span', { className: 'muted small', textContent: 'Try:' })] : []),
    ...examples.map(text => el('button', { type: 'button', className: 'link', textContent: text, onclick: () => { $('q').value = text; submit(); } })));
  renderNotice();
}

const markCategory = id => {
  for (const button of $('categories').children) button.setAttribute('aria-pressed', String(button.dataset.id === id));
};

const domainSummary = domains =>
  domains.length > 4 ? `${domains.slice(0, 3).join(', ')} and ${domains.length - 3} more sites` : domains.join(', ');

function renderPrivacyNote(data) {
  const list = new Intl.ListFormat('en').format(data?.personalData ?? []);
  const text = data?.personalData?.length
    ? `Your search looks like it contains ${list}, so we didn't send it to any outside site. We only searched the built-in directory.`
    : data?.privateOnly
      ? `Private mode: we only searched the built-in directory and skipped ${plural(data.withheld, 'outside source')}.`
      : '';
  $('privacy-note').textContent = text;
  $('privacy-note').hidden = !text;
}

function renderSources() {
  const off = new Set(excluded());
  const { sources } = state.config;
  const count = sources.filter(s => !off.has(s.id)).length;
  $('source-summary').textContent = `Approved sources (${count} of ${sources.length} on)`;
  $('source-list').replaceChildren(...sources.map(source =>
    el('li', {},
      el('label', { className: 'check' },
        el('input', {
          type: 'checkbox', checked: !off.has(source.id),
          onchange: event => {
            const next = new Set(excluded());
            event.target.checked ? next.delete(source.id) : next.add(source.id);
            storage.set(excludedKey(), [...next]);
            $('source-summary').textContent = `Approved sources (${sources.filter(s => !next.has(s.id)).length} of ${sources.length} on)`;
            rerun();
          },
        }),
        el('span', {},
          el('strong', { textContent: source.name }),
          el('span', { className: `small block ${source.local ? 'local' : 'muted'}`, textContent: source.local ? 'Built-in directory: nothing sent outside' : 'Live search: receives your words' }),
          el('span', { className: 'muted small block', textContent: domainSummary(source.domains) }))))));
}

function renderNotice() {
  const rules = sandbox();
  $('notice').hidden = !rules;
  if (!rules) return;
  const parts = [
    rules.exclude.length && `${plural(rules.exclude.length, 'source')} switched off`,
    rules.blockedDomains.length && plural(rules.blockedDomains.length, 'blocked domain'),
    rules.blockedTerms.length && plural(rules.blockedTerms.length, 'blocked word'),
  ].filter(Boolean);
  $('notice').replaceChildren(`Your demo moderation rules are active: ${parts.join(', ') || 'no extra restrictions'}. `,
    el('button', { type: 'button', className: 'link', textContent: 'Remove them', onclick: () => { storage.set(`sandbox.${state.profile}`, null); renderNotice(); rerun(); } }));
}

function clearResults() {
  $('results').replaceChildren();
  $('more').hidden = true;
  $('report').hidden = true;
  $('status').textContent = '';
  renderPrivacyNote(null);
  $('support-note').hidden = true;
}

function submit(push = true) {
  state.query = $('q').value.replace(/\s+/g, ' ').trim();
  document.body.classList.toggle('home', !state.query);
  if (state.query) runSearch(push);
  else {
    writeHash(push);
    state.inFlight?.abort();
    clearResults();
  }
}

const rerun = () => (state.query ? submit(false) : writeHash(false));

async function runSearch(push = false) {
  // the list may have failed to load (rate limit, network), so try again first
  if (!state.config && !(await loadConfig())) return;
  state.inFlight?.abort();
  const controller = (state.inFlight = new AbortController());
  clearResults();
  $('status').replaceChildren(el('span', { className: 'spinner', 'aria-hidden': 'true' }), ' Searching approved sources…');
  const rules = sandbox();
  try {
    const data = await api('/api/search', {
      method: 'POST',
      signal: controller.signal,
      headers: accessHeader(),
      body: {
        q: state.query,
        category: state.category,
        openOnly: state.openOnly,
        privateMode: state.privateMode,
        profile: state.profile,
        exclude: [...excluded(), ...(rules?.exclude ?? [])],
        blockedDomains: rules?.blockedDomains ?? [],
        blockedTerms: rules?.blockedTerms ?? [],
      },
    });
    // wait for the response, so personal data never ends up in browser history
    writeHash(push, !data.personalData.length);
    renderResponse(data);
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (error.status === 401) return loadConfig();
    $('status').replaceChildren(`${error.message} `, el('button', { type: 'button', className: 'link', textContent: 'Retry', onclick: () => runSearch(push) }));
  }
}

function renderResponse(data) {
  $('support-note').hidden = !data.support;
  if (data.blocked) {
    // don't tell someone who may be in crisis to rephrase
    $('status').textContent = `This search is not allowed by the content policy.${data.support ? '' : ' Try different words.'}`;
    return;
  }
  const failed = data.sources.filter(s => s.status !== 'ok');
  state.results = data.results;
  state.shown = 0;
  renderPrivacyNote(data);

  if (!data.sources.length) {
    $('status').textContent = data.privateOnly
      ? 'No built-in directory matches these filters.'
      : 'No sources match these filters. Choose another category or switch a source on.';
    return;
  }
  if (!data.results.length) {
    $('status').textContent = failed.length === data.sources.length
      ? 'None of the sources could be reached. Try again in a moment.'
      : data.privateOnly
        ? 'No directory entry matched. The directory lists whole sites, so try a subject such as "chemistry".'
        : 'No approved source returned a result. Try fewer or different words.';
  } else {
    $('status').textContent = `${plural(data.results.length, 'result')} in ${(data.tookMs / 1000).toFixed(1)} s`;
    showMore();
  }

  $('report').hidden = false;
  $('report').open = !data.results.length && failed.length > 0;
  $('report-summary').textContent = [
    `${data.sources.length - failed.length} of ${data.sources.length} sources answered`,
    data.removed ? `${plural(data.removed, 'result')} removed by your rules` : '',
  ].filter(Boolean).join(' · ');
  $('report-list').replaceChildren(...data.sources.map(s => el('li', {},
    el('span', { textContent: s.name }),
    el('span', { className: s.status === 'ok' ? 'muted' : 'bad', textContent: s.status === 'ok' ? `${plural(s.count, 'result')}, ${s.ms} ms` : s.error }))));
}

function highlight(text) {
  const terms = [...new Set(state.query.match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
  if (!terms.length) return [text];
  // terms are only letters and digits, so no escaping needed. Matches land on odd indexes.
  return text.split(new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join('|')})(?![\\p{L}\\p{N}])`, 'giu'))
    .map((part, i) => (i % 2 ? el('mark', { textContent: part }) : part));
}

function resultItem(result) {
  if (!/^https?:\/\//i.test(result.url)) return null;
  const category = state.config.categories.find(c => c.id === result.category)?.label ?? result.category;
  return el('li', { className: 'result' },
    el('p', { className: 'small' }, el('strong', { textContent: result.domain }), el('span', { className: 'muted', textContent: ` · ${result.sources.join(', ')}` })),
    el('h2', {}, el('a', { href: result.url, rel: 'noopener noreferrer' }, ...highlight(result.title))),
    result.snippet && el('p', {}, ...highlight(result.snippet)),
    el('p', { className: 'tags small' },
      el('span', { className: 'tag', textContent: category }),
      el('span', { className: `tag access-${result.access}`, textContent: ACCESS[result.access] })));
}

function showMore() {
  const next = state.results.slice(state.shown, state.shown + PAGE);
  state.shown += next.length;
  $('results').append(...next.map(resultItem).filter(Boolean));
  $('more').hidden = state.shown >= state.results.length;
}

async function applyHash() {
  const hash = readHash();
  const profileChanged = state.config?.demo && hash.p && hash.p !== state.profile;
  Object.assign(state, { category: hash.c, openOnly: hash.open, profile: hash.p || state.profile || storage.get('profile', '') });
  $('q').value = hash.q;
  if (!state.config || profileChanged) {
    if (!(await loadConfig())) return;
  } else {
    markCategory(state.category);
    $('open-only').checked = state.openOnly;
  }
  submit(false);
}

$('search-form').addEventListener('submit', event => { event.preventDefault(); submit(); });
$('more').addEventListener('click', showMore);
$('open-only').addEventListener('change', event => { state.openOnly = event.target.checked; rerun(); });
$('private-mode').addEventListener('change', event => {
  state.privateMode = event.target.checked;
  storage.set('private', state.privateMode);
  if (state.privateMode) return rerun();
  // turning private mode off mustn't send anything until they press Search
  state.inFlight?.abort();
  clearResults();
  if ($('q').value.trim()) $('status').textContent = 'Private mode is off. Press Search to send these words to outside sources.';
});
$('profile').addEventListener('change', async event => {
  state.profile = event.target.value;
  storage.set('profile', state.profile);
  state.category = 'all';
  clearResults();
  if (await loadConfig()) rerun();
});
$('access-form').addEventListener('submit', async event => {
  event.preventDefault();
  storage.set('access', $('access-code').value, 'sessionStorage');
  $('access-code').value = '';
  state.config = null;
  applyHash();
});
document.addEventListener('keydown', event => {
  const typing = event.target.matches('input, textarea, select');
  if (event.key === '/' && !typing) {
    event.preventDefault();
    $('q').focus();
  } else if (event.key === 'Escape' && event.target === $('q')) {
    event.preventDefault();
    $('q').value = '';
    submit();
  }
});
// also fires when someone edits the hash. #main is just the skip link.
addEventListener('popstate', () => { if (location.hash !== '#main') applyHash(); });
applyHash();
