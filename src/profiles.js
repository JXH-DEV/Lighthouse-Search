// static imports, so Netlify bundles the JSON files with the function
import family from '../presets/family.json' with { type: 'json' };
import government from '../presets/government.json' with { type: 'json' };
import university from '../presets/university.json' with { type: 'json' };
import { validatePolicy } from './policy.js';

export const loadProfiles = () => ({
  university: validatePolicy(university),
  family: validatePolicy(family),
  government: validatePolicy(government),
});
