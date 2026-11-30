// children are added as text nodes, so nothing from the network is parsed as HTML
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    // don't skip false, it matters for things like spellcheck
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

// storage can be blocked (private windows, kiosks), so nothing depends on it
export const storage = {
  get(key, fallback, area = 'localStorage') {
    try {
      return JSON.parse(window[area].getItem(`cs.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value, area = 'localStorage') {
    try {
      if (value === null) window[area].removeItem(`cs.${key}`);
      else window[area].setItem(`cs.${key}`, JSON.stringify(value));
    } catch { /* fine, it just isn't remembered */ }
  },
};

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

class ApiError extends Error {
  constructor(status, message, problems = []) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

export async function api(path, { method = 'GET', body, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: { ...(body && { 'content-type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0, 'Could not reach the search server. Check your connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new ApiError(response.status, data?.error ?? (response.status === 429 ? 'Too many requests. Wait a minute and try again.' : `The server returned an error (${response.status}).`), data?.problems);
  }
  return data;
}
