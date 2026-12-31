import {
  LIVE_BOUNDS,
  LiveApprovalSchema,
  MICRO_IDR_PER_IDR,
  microIdrFromIdr,
  type LiveApproval,
  type MicroIdr,
  type Uuid,
} from '@ai-hub/contracts';
import { PRICE_RECORDS } from '@ai-hub/providers/live';
import {
  ApprovalRefusedError,
  readPriceInputs,
  readRealOverview,
  writePriceInputs,
  writeRealApproval,
  type Pool,
  type RealOverview,
  type RealPrice,
} from '@ai-hub/storage';
import { randomUUID } from 'node:crypto';
import { RealPriceInputsSchema, type RealPriceInputs } from './real.ts';

/*
 * What only a person at the computer of the server can do (ADR-027): write an approval, enter the
 * parts of a price that no provider names, and look at both. No route leads here. The texts are in
 * English, because only the founder and the developers use these commands.
 */

type Provider = LiveApproval['provider'];

export interface RealSetup {
  /** Connects as the owner of the database. */
  readonly owner: Pool;
  readonly print: (line: string) => void;
  /** Asks once and returns what was typed. */
  readonly ask: (question: string) => Promise<string>;
  /** The most that one call costs, from the price record of the provider and the entered parts. */
  readonly highestCostOf: (
    provider: Provider,
    inputs: RealPriceInputs | null,
    modelId: string,
    maxOutputTokens: number,
  ) => RealPrice;
  /** An amount from the usage records of the provider, or `null` if it is no plain number. */
  readonly convertBill: (inputs: RealPriceInputs, usd: string) => MicroIdr | null;
}

/** Exactly, also the last micro-rupiah. */
export const formatIdr = (amount: MicroIdr): string => {
  const whole = Math.trunc(amount / MICRO_IDR_PER_IDR);
  const rest = amount % MICRO_IDR_PER_IDR;
  const grouped = String(whole).replace(/\B(?=(\d{3})+$)/g, ',');
  return rest === 0 ? `Rp${grouped}` : `Rp${grouped}.${String(rest).padStart(6, '0')}`;
};

const JAKARTA = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'full',
  timeStyle: 'long',
  timeZone: 'Asia/Jakarta',
});
const formatTime = (time: string): string => JAKARTA.format(new Date(time));

const JAKARTA_DAY = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'full',
  timeZone: 'Asia/Jakarta',
});
/** An approval ends with the first moment that is no longer in it, so its last day is before that. */
const formatLastDay = (endsAt: string): string => JAKARTA_DAY.format(Date.parse(endsAt) - 1);

const DAY_MS = 86_400_000;

/** A day in Jakarta, which has no summer time. */
const startOfDay = (day: string): number => {
  const start = Date.parse(`${day}T00:00:00.000+07:00`);
  const isDay =
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    !Number.isNaN(start) &&
    new Date(start + 7 * 3_600_000).toISOString().startsWith(day);
  if (!isDay) throw new Error(`"${day}" is not a day such as 2027-01-31`);
  return start;
};

const readWhole = (name: string, text: string): number => {
  if (!/^[1-9]\d{0,9}$/.test(text)) throw new Error(`${name} must be a whole number above 0`);
  return Number(text);
};

const REFUSALS: Record<ApprovalRefusedError['reason'], string> = {
  unknown_account: 'There is no active account with this ID',
  busy: 'A real call is going on. Try again when it has ended',
  ledger_mismatch:
    'The amounts of real money do not fit their entries. This has to be examined first',
  too_small: 'The amount is too small for a single call',
  too_late: 'The last day is over',
};

/** As the page wants it: without a sign for thousands, and with the fraction of each language. */
const typedOnPage = (amount: MicroIdr): { readonly id: string; readonly en: string } => {
  const whole = String(Math.trunc(amount / MICRO_IDR_PER_IDR));
  const rest = amount % MICRO_IDR_PER_IDR;
  const fraction = String(rest).padStart(6, '0');
  return rest === 0
    ? { id: whole, en: whole }
    : { id: `${whole},${fraction}`, en: `${whole}.${fraction}` };
};

const PROVIDERS = LiveApprovalSchema.shape.provider.options;
/** The provider, if it has this name. The message shows the possible ones. */
export const readProvider = (name: string): Provider => {
  const provider = PROVIDERS.find((known) => known === name);
  if (!provider) {
    throw new Error(`There is no provider "${name}". Possible names: ${PROVIDERS.join(', ')}`);
  }
  return provider;
};
const modelsOf = (provider: Provider): readonly string[] =>
  PRICE_RECORDS.filter((record) => record.provider === provider).map(({ modelId }) => modelId);

const printHeld = ({ print }: RealSetup, { held }: RealOverview): void => {
  if (held.length === 0) print('Held from calls with an unknown cost: nothing');
  for (const { approvalId, count, amountMicroIdr } of held) {
    print(`Held under approval ${approvalId}: ${formatIdr(amountMicroIdr)} for ${count} call(s)`);
  }
};

export interface ApprovalInput {
  readonly provider: string;
  readonly model: string;
  readonly account: string;
  /** Whole rupiah. */
  readonly amount: string;
  readonly calls: string;
  readonly firstDay: string;
  /** Real calls are possible until the end of this day in Jakarta. */
  readonly lastDay: string;
}

/** Shows everything, asks once, and stores only what was shown. False if the person did not agree. */
export const approve = async (setup: RealSetup, input: ApprovalInput): Promise<boolean> => {
  const { owner, print, ask } = setup;
  const parsed = LiveApprovalSchema.safeParse({
    id: randomUUID(),
    provider: readProvider(input.provider),
    modelId: input.model,
    limitMicroIdr: microIdrFromIdr(readWhole('The amount in rupiah', input.amount)),
    maxCalls: readWhole('The number of calls', input.calls),
    startsAt: new Date(startOfDay(input.firstDay)).toISOString(),
    endsAt: new Date(startOfDay(input.lastDay) + DAY_MS).toISOString(),
  });
  if (!parsed.success) {
    throw new Error(
      `Not possible: ${parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; ')}. ` +
        `An approval has at most ${LIVE_BOUNDS.calls} calls and ${LIVE_BOUNDS.days} days`,
    );
  }
  const approval = parsed.data;
  const { provider, modelId } = approval;
  const ownerId: Uuid = input.account;
  const { rowCount } = /^[0-9a-f-]{36}$/i.test(ownerId)
    ? await owner.query("SELECT FROM accounts WHERE id = $1 AND status = 'active'", [ownerId])
    : { rowCount: 0 };
  if (rowCount !== 1) throw new Error(REFUSALS.unknown_account);

  const highest = setup.highestCostOf(
    provider,
    await readPrices(setup, provider),
    modelId,
    LIVE_BOUNDS.outputTokens,
  );
  if (highest.price === 'incomplete' && !modelsOf(provider).includes(modelId)) {
    throw new Error(
      `There is no price for a model "${modelId}" of ${provider}. ` +
        `Possible names: ${modelsOf(provider).join(', ')}. Nothing was stored`,
    );
  }
  if (highest.price !== 'bounded') {
    throw new Error(
      highest.price === 'incomplete'
        ? 'The price, the tax, the fee or the exchange rate is missing or too old. Nothing was stored'
        : 'Nobody can prove the most that a call to this model costs. Nothing was stored',
    );
  }
  const perCall = highest.amountMicroIdr;
  const before = await readRealOverview(owner);
  print('New approval for real calls');
  print(`Provider: ${provider}`);
  print(`Model: ${modelId}`);
  print(`Account: ${ownerId}`);
  print(`Amount: ${formatIdr(approval.limitMicroIdr)}`);
  print(`Calls: at most ${approval.maxCalls}, one at a time`);
  print(`Begins: ${formatTime(approval.startsAt)}`);
  print(`Last day: ${formatLastDay(approval.endsAt)}, as on the page`);
  print(`Ends: ${formatTime(approval.endsAt)}`);
  print(
    `One call reserves ${formatIdr(perCall)} until its cost is known (${highest.priceVersion})`,
  );
  if (approval.limitMicroIdr < perCall)
    throw new Error(`${REFUSALS.too_small}. Nothing was stored`);
  printHeld(setup, before);
  if (before.approval && before.approval.endReason === null) {
    print(`This ends the current approval ${before.approval.id} for good`);
  }
  if (before.isPaused) print('Everything is paused, so no call can start before the pause ends');
  const answer = await ask('This allows real spending. Type APPROVE to store it: ');
  if (answer.trim() !== 'APPROVE') {
    print('Nothing was stored');
    return false;
  }
  await writeRealApproval(owner, { ...approval, ownerId }, perCall).catch((error: unknown) => {
    throw error instanceof ApprovalRefusedError
      ? new Error(`${REFUSALS[error.reason]}. Nothing was stored`)
      : error;
  });
  print(
    `Stored as ${approval.id}. Only an administrator can end it earlier, and nothing can raise it`,
  );
  return true;
};

const printPrices = (
  print: RealSetup['print'],
  provider: Provider,
  { tax, purchaseFee, exchangeRate, purchaseUsd }: RealPriceInputs,
): void => {
  const from = ({ url, readOn }: typeof tax.source): string => `read on ${readOn} at ${url}`;
  print(`Provider: ${provider}`);
  print(`Tax: ${tax.percent}%, ${from(tax.source)}`);
  print(
    `Fee for buying credit: ${purchaseFee.percent}%, at least ${purchaseFee.minimumUsd} US dollars, ${from(purchaseFee.source)}`,
  );
  print(
    `Exchange rate: ${exchangeRate.idrPerUsd} rupiah for one US dollar and ${exchangeRate.bufferPercent}% on top, ${from(exchangeRate.source)}`,
  );
  print(`One purchase of credit: ${purchaseUsd} US dollars`);
};

const readPrices = async (
  { owner }: RealSetup,
  provider: Provider,
): Promise<RealPriceInputs | null> => {
  const inputs = RealPriceInputsSchema.safeParse((await readPriceInputs(owner, provider))?.inputs);
  return inputs.success ? inputs.data : null;
};

/** Stores tax, fee and exchange rate from a file that the person has written. */
export const enterPrices = async (
  { owner, print, ask }: RealSetup,
  provider: Provider,
  value: unknown,
): Promise<boolean> => {
  const parsed = RealPriceInputsSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
    throw new Error(`The file is not complete: ${issues.join('; ')}`);
  }
  printPrices(print, provider, parsed.data);
  if ((await ask('Type SAVE to store these values: ')).trim() !== 'SAVE') {
    print('Nothing was stored');
    return false;
  }
  await writePriceInputs(owner, provider, { id: randomUUID(), inputs: parsed.data });
  print('Stored. The values before stay in the history, and every new call uses these');
  return true;
};

/**
 * Shows what a dollar amount from the usage records of the provider is in rupiah, for the booking of
 * a held call. It stores and books nothing.
 */
export const showBill = async (setup: RealSetup, provider: Provider, usd: string) => {
  const { print, convertBill } = setup;
  const inputs = await readPrices(setup, provider);
  if (!inputs) throw new Error('The tax, the fee and the exchange rate were never entered');
  const amount = convertBill(inputs, usd);
  if (amount === null)
    throw new Error(`"${usd}" is not a plain number of US dollars such as 0.0123`);
  printPrices(print, provider, inputs);
  print(`${usd} US dollars are ${formatIdr(amount)}`);
  const typed = typedOnPage(amount);
  print(`To type on the page in Indonesian: ${typed.id}`);
  print(`To type on the page in English: ${typed.en}`);
  print(`To book it: { "billedMicroIdr": ${amount} }`);
  print('Nothing was stored or booked');
};

export const showState = async (setup: RealSetup): Promise<void> => {
  const { owner, print } = setup;
  const state = await readRealOverview(owner);
  const { approval } = state;
  if (!approval) print('There never was an approval, so no real call can start');
  else {
    print(`Newest approval: ${approval.id}, ${approval.provider}, ${approval.modelId}`);
    print(`Account: ${approval.ownerId}`);
    print(`Time: ${formatTime(approval.startsAt)} to ${formatTime(approval.endsAt)}`);
    print(`Last day: ${formatLastDay(approval.endsAt)}, as on the page`);
    print(`Ended: ${approval.endReason ?? 'no'}`);
    print(`Calls: ${state.calls} of ${approval.maxCalls}`);
    print(`Amount: ${formatIdr(approval.limitMicroIdr)}`);
    print(`Booked: ${formatIdr(state.settledMicroIdr)}`);
    print(`Reserved, with everything held: ${formatIdr(state.reservedMicroIdr)}`);
  }
  printHeld(setup, state);
  if (state.held.length > 0) {
    print(
      'The cost of a call is unknown. Ask nothing more. First look at the key and the credit at the provider, then book the held call',
    );
  }
  for (const provider of PROVIDERS) {
    const inputs = await readPrices(setup, provider);
    if (inputs) printPrices(print, provider, inputs);
    else print(`Tax, fee and exchange rate for ${provider}: never entered`);
  }
  print(`Paused for everyone: ${state.isPaused ? 'yes' : 'no'}`);
  print(
    state.differences === 0
      ? 'All amounts fit their entries'
      : `${state.differences} amount(s) do not fit their entries, so real calls are off`,
  );
};

/** Who an approval can name. Only for the terminal of the person who has the rights of the owner. */
export const showAccounts = async ({ owner, print }: RealSetup): Promise<void> => {
  const { rows } = await owner.query<{ id: Uuid; email: string; role: string }>(
    `SELECT accounts.id, email, role FROM accounts JOIN auth."user" AS person ON person.id = accounts.id
     WHERE accounts.status = 'active' ORDER BY accounts.created_at, accounts.id`,
  );
  if (rows.length === 0) print('There is no active account');
  for (const { id, email, role } of rows) print(`${id}  ${email}  ${role}`);
};
