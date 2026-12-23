import { writeFileSync } from 'node:fs';
import { CONTRACT_VERSION } from '../src/index.ts';
import { contractJsonSchema } from '../src/json-schema.ts';

const [major] = CONTRACT_VERSION.split('.');
writeFileSync(
  new URL(`../schema/contracts.v${major}.json`, import.meta.url),
  `${JSON.stringify(contractJsonSchema(), null, 2)}\n`,
);
