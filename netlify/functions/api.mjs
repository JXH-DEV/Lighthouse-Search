// The public demo: the same API as a real install, but read-only, with a profile picker.
import { createApi } from '../../src/api.js';
import { loadProfiles } from '../../src/profiles.js';

// optional web search settings only, the demo needs no secrets
const env = {
  SEARXNG_URL: process.env.SEARXNG_URL,
  BRAVE_API_KEY: process.env.BRAVE_API_KEY,
  CONTACT: process.env.CONTACT,
};
const handle = createApi({ profiles: loadProfiles(), env });

export default (request, context) => handle(request, context.ip);

export const config = {
  path: '/api/*',
  // the in-memory limiter resets with each function instance, so Netlify limits too
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
