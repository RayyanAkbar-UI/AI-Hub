import { writeFileSync } from 'node:fs';
import { contractJsonSchema } from '../src/json-schema.ts';

writeFileSync(
  new URL('../schema/contracts.v1.json', import.meta.url),
  `${JSON.stringify(contractJsonSchema(), null, 2)}\n`,
);
