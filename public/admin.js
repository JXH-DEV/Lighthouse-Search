import { api, el, plural, storage } from './common.js';

const $ = id => document.getElementById(id);

const TYPES = {
  links: 'Hand-picked links (no API needed)',
  web: 'Approved websites (needs SearXNG or Brave on the server)',
  mediawiki: 'MediaWiki wiki (public or internal)',
  wordpress: 'WordPress site',
  feed: 'Search feed (RSS or Atom)',
  json: 'JSON search API (public or internal)',
  medlineplus: 'MedlinePlus health topics',
};

// [key, label, help, multiline]
const TYPE_FIELDS = {
  links: [['links', 'Links', 'One per line: URL | Title | Description | Keywords. Their domains must be listed above.', true]],
  web: [],
  mediawiki: [['api', 'API address', 'Example: https://wiki.example.org/w/api.php'], ['pageUrl', 'Page address', 'Must contain {title}. Example: https://wiki.example.org/wiki/{title}']],
  wordpress: [['site', 'Site address', 'Example: https://news.example.edu']],
  feed: [['url', 'Feed address', 'Must contain {query}. May contain {limit}.'], ['method', 'How the search words are sent']],
  json: [
    ['url', 'Search address', 'Must contain {query}. May contain {limit}.'],
    ['method', 'How the search words are sent'],
    ['results', 'Path to the result list', 'Example: data.items. Leave empty if the response is the list.'],
    ['fields.title', 'Title field', 'Example: title'],
    ['fields.url', 'Link field', 'A field such as html_url, or a pattern such as https://example.org/doc/{id}'],
    ['fields.snippet', 'Summary field', 'Optional.'],
  ],
  medlineplus: [],
};

const state = { config: null, demo: false, policy: null, preset: null, saved: '', revision: '', profile: '', editing: -1 };

const token = () => storage.get('admin', '', 'sessionStorage');
const auth = () => (state.demo ? {} : { authorization: `Bearer ${token()}` });
const lines = value => value.split('\n').map(l => l.trim()).filter(Boolean);

const validate = policy => api(state.demo ? '/api/validate' : '/api/admin/validate', { method: 'POST', headers: auth(), body: { policy } });

async function start() {
  $('login').hidden = true;
  $('editor').hidden = true;
  $('status').textContent = 'Loading…';
  try {
    // config may need the searchers' access code, which isn't the admin token
    const accessCode = storage.get('access', '', 'sessionStorage');
    state.config = await api(`/api/config?profile=${encodeURIComponent(state.profile)}`, { headers: accessCode ? { 'x-access-token': accessCode } : {} })
      .catch(error => (error.status === 401 ? { demo: false } : Promise.reject(error)));
    state.demo = state.config.demo;
    if (state.demo) await loadDemo();
    else if (token()) await loadAdmin();
    else {
      $('status').textContent = '';
      $('login').hidden = false;
      $('token').focus();
    }
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      storage.set('admin', null, 'sessionStorage');
      $('login').hidden = error.status === 403;
    }
    $('status').textContent = error.message;
  }
}

async function loadAdmin() {
  const data = await api('/api/admin/policy', { headers: auth() });
  state.revision = data.revision;
  $('your-address').textContent = `The server sees your address as ${data.yourAddress}. The search rate limit counts by this address, so it should be yours and not a proxy's.`;
  $('sign-out').hidden = false;
  if (!data.webProvider) {
    $('banner').hidden = false;
    $('banner').textContent = 'No web search provider is configured, so "Approved websites" sources are skipped. Set SEARXNG_URL or BRAVE_API_KEY on the server to use them.';
  }
  open(data.policy);
}

async function loadDemo() {
  const { profiles } = state.config;
  if (!profiles.some(p => p.id === state.profile)) state.profile = profiles[0].id;
  $('profile-wrap').hidden = false;
  $('profile').replaceChildren(...profiles.map(p => el('option', { value: p.id, textContent: p.name })));
  $('profile').value = state.profile;
  const { policy } = await api(`/api/preset?profile=${encodeURIComponent(state.profile)}`);
  state.preset = structuredClone(policy);
  const rules = storage.get(`sandbox.${state.profile}`, null);
  if (rules) {
    for (const source of policy.sources) if (rules.exclude.includes(source.id)) source.enabled = false;
    policy.moderation.blockedDomains = [...new Set([...policy.moderation.blockedDomains, ...rules.blockedDomains])];
    policy.moderation.blockedTerms = [...new Set([...policy.moderation.blockedTerms, ...rules.blockedTerms])];
  }
  $('banner').hidden = false;
  $('banner').textContent = "This is a demo sandbox, so nothing is saved on the server. Sources you switch off, and domains or words you block, only affect your own searches. To add or test sources, or keep other changes, run your own copy. You can export your list as JSON.";
  $('save').textContent = 'Apply to my demo searches';
  $('tester').hidden = true;
  open(policy);
}

function open(policy) {
  state.policy = structuredClone(policy);
  state.saved = JSON.stringify(policy);
  $('status').textContent = '';
  $('editor').hidden = false;
  $('problems').replaceChildren();
  fillForm();
}

function fillForm() {
  const { policy } = state;
  $('policy-name').value = policy.name;
  $('policy-description').value = policy.description;
  $('policy-disclaimer').value = policy.disclaimer ?? '';
  $('examples').value = (policy.examples ?? []).join('\n');
  $('categories').value = policy.categories.map(c => `${c.id} | ${c.label}`).join('\n');
  $('blocked-domains').value = policy.moderation.blockedDomains.join('\n');
  $('blocked-terms').value = policy.moderation.blockedTerms.join('\n');
  $('protect-personal').checked = policy.privacy.protectPersonalData;
  // the demo sandbox can only add restrictions
  $('protect-personal').disabled = state.demo;
  renderSources();
  markDirty();
}

function readForm() {
  Object.assign(state.policy, {
    name: $('policy-name').value,
    description: $('policy-description').value,
    disclaimer: $('policy-disclaimer').value,
    examples: lines($('examples').value),
    categories: lines($('categories').value).map(line => {
      const [id, ...label] = line.split('|');
      return { id: id.trim(), label: label.join('|').trim() || id.trim() };
    }),
    privacy: { protectPersonalData: $('protect-personal').checked },
    moderation: { blockedDomains: lines($('blocked-domains').value), blockedTerms: lines($('blocked-terms').value) },
  });
  return state.policy;
}

const isDirty = () => JSON.stringify(readForm()) !== state.saved;
const markDirty = () => { $('dirty').textContent = isDirty() ? 'You have unsaved changes.' : ''; };

function renderSources() {
  $('sources').replaceChildren(...state.policy.sources.map((source, index) =>
    el('li', {},
      el('label', { className: 'check' },
        el('input', { type: 'checkbox', checked: source.enabled, onchange: event => { source.enabled = event.target.checked; markDirty(); } }),
        el('span', {},
          el('strong', { textContent: source.name }),
          el('span', { className: 'muted small block', textContent: `${TYPES[source.type]} · ${source.category} · ${source.domains.join(', ')}` }))),
      el('span', { className: 'actions' },
        el('button', { type: 'button', className: 'secondary', textContent: 'Edit', 'aria-label': `Edit ${source.name}`, onclick: () => editSource(index) }),
        el('button', {
          type: 'button', className: 'danger', textContent: 'Remove', 'aria-label': `Remove ${source.name}`,
          onclick: () => {
            if (!confirm(`Remove "${source.name}"?`)) return;
            state.policy.sources.splice(index, 1);
            renderSources();
            markDirty();
          },
        })))));
}

const field = (name, label, control, help) =>
  el('label', { className: 'field' }, label, Object.assign(control, { name }), help && el('small', { textContent: help }));

const select = (options, value) => {
  const node = el('select', {}, ...Object.entries(options).map(([v, text]) => el('option', { value: v, textContent: text })));
  node.value = value;
  return node;
};

const linkLines = links => (links ?? []).map(l => [l.url, l.title, l.description, l.keywords].join(' | ')).join('\n');

function sourceFields(source) {
  const categories = Object.fromEntries(readForm().categories.map(c => [c.id, c.label]));
  const typeFields = TYPE_FIELDS[source.type].map(([key, label, help, multiline]) => {
    const value = key === 'links' ? linkLines(source.links) : key.startsWith('fields.') ? source.fields?.[key.slice(7)] : source[key];
    if (key === 'method') {
      return field(key, label, select({ get: 'In the address (GET)', post: 'In the request body (POST), more private' }, value ?? 'get'),
        'Use POST if the service accepts it: addresses are often written to logs.');
    }
    const control = multiline ? el('textarea', { rows: 6, spellcheck: false }) : el('input', { type: 'text', spellcheck: false });
    control.value = value ?? '';
    return field(key, label, control, help);
  });
  const typeSelect = select(TYPES, source.type);
  typeSelect.addEventListener('change', () => sourceFields({ ...readSource(), type: typeSelect.value }));

  $('source-fields').replaceChildren(
    field('type', 'Kind of source', typeSelect),
    el('div', { className: 'grid' },
      field('name', 'Name', el('input', { type: 'text', value: source.name ?? '', maxLength: 80 })),
      field('id', 'ID', el('input', { type: 'text', value: source.id ?? '', maxLength: 40, spellcheck: false }), 'Lowercase letters, digits and hyphens.'),
      field('category', 'Category', select(categories, source.category in categories ? source.category : Object.keys(categories)[0])),
      field('access', 'Access', select({ open: 'Open', mixed: 'Partly paywalled', restricted: 'Restricted' }, source.access ?? 'open')),
      field('weight', 'Ranking weight', el('input', { type: 'number', min: 0.1, max: 5, step: 0.1, value: source.weight ?? 1 }), '1 is normal. Higher ranks this source higher.')),
    field('scripts', 'Only for searches written in (optional)', el('input', { type: 'text', value: (source.scripts ?? []).join(', '), spellcheck: false }), 'Script names such as Arabic or Latin, separated by commas. Leave empty to search for everything.'),
    field('domains', 'Allowed domains', Object.assign(el('textarea', { rows: 3, spellcheck: false }), { value: (source.domains ?? []).join('\n') }), 'One per line. Results from anywhere else are discarded. Subdomains are included.'),
    ...typeFields,
    ['json', 'feed'].includes(source.type)
      ? el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'fullText', checked: Boolean(source.fullText) }),
        'Show summaries in full, for sources whose terms forbid shortening their text')
      : '',
    ['json', 'feed', 'mediawiki', 'wordpress'].includes(source.type)
      ? field('authEnv', 'Sign-in secret (optional)', el('input', { type: 'text', value: source.authEnv ?? '', spellcheck: false }),
        'For internal systems: the name of a server environment variable starting SOURCE_SECRET_. Its value is sent as the Authorization header. Never type the secret here.')
      : '');
}

function readSource() {
  const data = Object.fromEntries(new FormData($('source-form')));
  const previous = state.editing >= 0 ? state.policy.sources[state.editing] : null;
  const source = {
    id: data.id?.trim(), name: data.name?.trim(), category: data.category, type: data.type,
    enabled: previous?.enabled ?? true, access: data.access, weight: Number(data.weight),
    domains: lines(data.domains ?? ''),
  };
  for (const [key] of TYPE_FIELDS[data.type]) {
    if (!(key in data)) continue;
    if (key === 'links') {
      source.links = lines(data.links).map(line => {
        const [url = '', title = '', description = '', keywords = ''] = line.split('|').map(p => p.trim());
        return { url, title, description, keywords };
      });
    } else if (key.startsWith('fields.')) {
      source.fields = { ...source.fields, [key.slice(7)]: data[key].trim() };
    } else source[key] = data[key].trim();
  }
  const scripts = (data.scripts ?? '').split(',').map(name => name.trim()).filter(Boolean);
  if (scripts.length) source.scripts = scripts;
  if (data.authEnv?.trim()) source.authEnv = data.authEnv.trim();
  if (data.fullText) source.fullText = true;
  return source;
}

function editSource(index) {
  state.editing = index;
  const source = index >= 0 ? state.policy.sources[index] : { type: 'links', category: readForm().categories[0]?.id, domains: [] };
  $('dialog-title').textContent = index >= 0 ? `Edit ${source.name}` : 'Add a source';
  $('source-problems').replaceChildren();
  $('test-status').textContent = '';
  $('test-results').replaceChildren();
  sourceFields(source);
  $('dialog').showModal();
}

const showProblems = (list, error) =>
  list.replaceChildren(...(error.problems?.length ? error.problems : [error.message]).map(text => el('li', { textContent: text })));

$('source-form').addEventListener('submit', async event => {
  event.preventDefault();
  const source = readSource();
  const next = structuredClone(readForm());
  if (state.editing >= 0) next.sources[state.editing] = source;
  else next.sources.push(source);
  try {
    const { policy } = await validate(next);
    state.policy = policy;
    $('dialog').close();
    fillForm();
  } catch (error) {
    showProblems($('source-problems'), error);
  }
});

$('test').addEventListener('click', async () => {
  const q = $('test-query').value.trim();
  if (!q) return $('test-query').focus();
  $('test').disabled = true;
  $('test-status').textContent = 'Testing…';
  $('test-results').replaceChildren();
  $('source-problems').replaceChildren();
  try {
    const data = await api('/api/admin/test', { method: 'POST', headers: auth(), body: { source: readSource(), q } });
    const report = data.sources[0];
    $('test-status').textContent = data.blocked
      ? 'That test search is blocked by your word list.'
      : !report
        ? 'That looks like personal data, so it was not sent. Try a different test search.'
        : report.status === 'ok'
          ? `${plural(report.count, 'result')} in ${report.ms} ms. Your domain and word rules removed ${data.removed}.`
          : `Failed: ${report.error}`;
    $('test-results').replaceChildren(...data.results.slice(0, 5).map(r =>
      el('li', {}, el('strong', { textContent: r.title }), el('span', { className: 'block muted', textContent: r.url }))));
  } catch (error) {
    $('test-status').textContent = '';
    showProblems($('source-problems'), error);
  }
  $('test').disabled = false;
});

$('save').addEventListener('click', async () => {
  $('problems').replaceChildren();
  $('save').disabled = true;
  try {
    if (state.demo) {
      const { policy } = await validate(readForm());
      const preset = state.preset;
      storage.set(`sandbox.${state.profile}`, {
        exclude: policy.sources.filter(s => !s.enabled).map(s => s.id).filter(id => preset.sources.some(p => p.id === id && p.enabled)),
        blockedDomains: policy.moderation.blockedDomains.filter(d => !preset.moderation.blockedDomains.includes(d)),
        blockedTerms: policy.moderation.blockedTerms.filter(t => !preset.moderation.blockedTerms.includes(t)),
      });
      open(policy);
      $('dirty').textContent = 'Applied. Go back to search to try it.';
    } else {
      const data = await api('/api/admin/policy', { method: 'PUT', headers: auth(), body: { policy: readForm(), revision: state.revision } });
      state.revision = data.revision;
      open(data.policy);
      $('dirty').textContent = 'Saved.';
    }
  } catch (error) {
    showProblems($('problems'), error);
  }
  $('save').disabled = false;
});

$('discard').addEventListener('click', () => {
  if (!isDirty() || confirm('Discard unsaved changes?')) open(JSON.parse(state.saved));
});

$('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(readForm(), null, 2)}\n`], { type: 'application/json' }));
  el('a', { href: url, download: 'lighthouse-search-policy.json' }).click();
  URL.revokeObjectURL(url);
});

$('import').addEventListener('change', async event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  $('problems').replaceChildren();
  try {
    const { policy } = await validate(JSON.parse(await file.text()));
    state.policy = policy;
    fillForm();
    $('dirty').textContent = 'Imported. Review it, then save.';
  } catch (error) {
    showProblems($('problems'), error instanceof SyntaxError ? new Error('That file is not valid JSON.') : error);
  }
});

$('add-source').addEventListener('click', () => editSource(-1));
$('cancel').addEventListener('click', () => $('dialog').close());
$('editor').addEventListener('input', markDirty);
$('login').addEventListener('submit', event => {
  event.preventDefault();
  storage.set('admin', $('token').value, 'sessionStorage');
  $('token').value = '';
  start();
});
$('sign-out').addEventListener('click', () => { storage.set('admin', null, 'sessionStorage'); location.reload(); });
$('profile').addEventListener('change', event => {
  state.profile = event.target.value;
  storage.set('profile', state.profile);
  start();
});
addEventListener('beforeunload', event => { if (!$('editor').hidden && !state.demo && isDirty()) event.preventDefault(); });

state.profile = storage.get('profile', '');
start();
