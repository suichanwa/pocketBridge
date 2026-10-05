export * from './types.js';
export { jordanNonTech } from './jordan-nontech.js';
export { alexImpatient } from './alex-impatient.js';
export { morganPowerDev } from './morgan-powerdev.js';
export { samHacker } from './sam-hacker.js';
export { taylorSkeptic } from './taylor-skeptic.js';

import { jordanNonTech } from './jordan-nontech.js';
import { alexImpatient } from './alex-impatient.js';
import { morganPowerDev } from './morgan-powerdev.js';
import { samHacker } from './sam-hacker.js';
import { taylorSkeptic } from './taylor-skeptic.js';
import type { PersonaDefinition } from './types.js';

export const allPersonas: PersonaDefinition[] = [
  jordanNonTech,
  alexImpatient,
  morganPowerDev,
  samHacker,
  taylorSkeptic,
];
