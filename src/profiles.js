// static imports, so Netlify bundles the JSON files with the function
import academic from '../presets/islamic-academic.json' with { type: 'json' };
import islamicFamily from '../presets/islamic-family.json' with { type: 'json' };
import family from '../presets/family.json' with { type: 'json' };
import government from '../presets/government.json' with { type: 'json' };
import university from '../presets/university.json' with { type: 'json' };
import { validatePolicy } from './policy.js';

export const loadProfiles = () => ({
  'islamic-academic': validatePolicy(academic),
  'islamic-family': validatePolicy(islamicFamily),
  university: validatePolicy(university),
  family: validatePolicy(family),
  government: validatePolicy(government),
});
