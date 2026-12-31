/** Approves real calls, enters what their price needs, or shows the state. See README.md. */
import { convertBill, createPriceCheck } from '@ai-hub/providers/live';
import { createPool } from '@ai-hub/storage';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  approve,
  enterPrices,
  readProvider,
  showAccounts,
  showBill,
  showState,
  type RealSetup,
} from '../real-setup.ts';

const USAGE = `real status
real accounts
real prices --provider openai --file <path>
real bill --provider openai --usd <amount in US dollars, such as 0.0123>
real approve --provider openai --model <id> --account <id> --amount <whole rupiah> --calls <number> --first-day <2027-01-01> --last-day <2027-01-07>`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    account: { type: 'string' },
    amount: { type: 'string' },
    calls: { type: 'string' },
    'first-day': { type: 'string' },
    'last-day': { type: 'string' },
    file: { type: 'string' },
    usd: { type: 'string' },
  },
});

const need = (name: keyof typeof values): string => {
  const value = values[name];
  if (!value) throw new Error(`--${name} is missing\n${USAGE}`);
  return value;
};

/** From the folder where the person is. pnpm starts this program in the folder of the package. */
const readFile = (path: string): string =>
  readFileSync(resolve(process.env['INIT_CWD'] ?? '.', path), 'utf8');

const url = process.env['AI_HUB_OWNER_DATABASE_URL'];
if (!url) throw new Error('AI_HUB_OWNER_DATABASE_URL is missing');
const owner = createPool({ url, maxConnections: 1 });
const setup: RealSetup = {
  owner,
  print: (line) => console.log(line),
  ask: async (question) => {
    // A script or a pipe must not be able to approve anything.
    if (!process.stdin.isTTY) throw new Error('This needs a person at a terminal');
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await terminal.question(question);
    } finally {
      terminal.close();
    }
  },
  // Needs no key and can send nothing.
  highestCostOf: (provider, inputs, modelId, maxOutputTokens) =>
    createPriceCheck(provider, inputs).highestCostOf(modelId, maxOutputTokens),
  convertBill,
};

try {
  const [command] = positionals;
  if (command === 'status') await showState(setup);
  else if (command === 'accounts') await showAccounts(setup);
  else if (command === 'prices' || command === 'bill') {
    const provider = readProvider(need('provider'));
    if (command === 'bill') await showBill(setup, provider, need('usd'));
    else await enterPrices(setup, provider, JSON.parse(readFile(need('file'))));
  } else if (command === 'approve') {
    await approve(setup, {
      provider: need('provider'),
      model: need('model'),
      account: need('account'),
      amount: need('amount'),
      calls: need('calls'),
      firstDay: need('first-day'),
      lastDay: need('last-day'),
    });
  } else throw new Error(USAGE);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Failed');
  process.exitCode = 1;
} finally {
  await owner.end();
}
