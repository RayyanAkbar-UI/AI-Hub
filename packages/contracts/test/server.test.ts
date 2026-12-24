import { describe, expect, it } from 'vitest';
import {
  AccountExportSchema,
  AccountSchema,
  CreateEstimateRequestSchema,
  CreateRunRequestSchema,
  CreditStatementSchema,
  DecideActionRequestSchema,
  ModelListSchema,
  RedeemInviteRequestSchema,
  SignInRequestSchema,
  TaskRequestSchema,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-24T04:00:00.000Z';
const balance = { granted: 100, reserved: 10, settled: 25, available: 65 };
const accepts = (
  schema: { safeParse(value: unknown): { success: boolean } },
  value: unknown,
): boolean => schema.safeParse(value).success;

describe('bodies of the local server', () => {
  it('accepts a balance only if its amounts add up', () => {
    const statement = (changes: object) => ({
      balance: { ...balance, ...changes },
      entries: [{ id: uuid(1), type: 'grant', amount: 100, runId: null, createdAt: at }],
      isPaused: false,
    });
    expect(accepts(CreditStatementSchema, statement({}))).toBe(true);
    expect(accepts(CreditStatementSchema, statement({ available: 66 }))).toBe(false);
    expect(accepts(CreditStatementSchema, statement({ reserved: 80, available: -5 }))).toBe(false);
    expect(accepts(CreditStatementSchema, statement({ granted: 100.5 }))).toBe(false);
  });

  it('accepts an account with or without consent, and never a password or an address', () => {
    const account = {
      id: uuid(1),
      displayName: 'Penguji',
      role: 'tester',
      mode: 'mock',
      epoch: uuid(2),
      consent: { consentVersion: '1', displayedLocale: 'id', grantedAt: at, revokedAt: null },
      credits: balance,
    };
    expect(accepts(AccountSchema, account)).toBe(true);
    expect(accepts(AccountSchema, { ...account, consent: null })).toBe(true);
    expect(accepts(AccountSchema, { ...account, role: 'owner' })).toBe(false);
    expect(accepts(AccountSchema, { ...account, email: 'a@contoh.test' })).toBe(false);

    const everything = { account, email: 'a@contoh.test', consents: [], runs: [], ledger: [] };
    expect(accepts(AccountExportSchema, everything)).toBe(true);
    expect(accepts(AccountExportSchema, { ...everything, email: undefined })).toBe(false);
    expect(accepts(AccountExportSchema, { ...everything, password: 'x' })).toBe(false);
  });

  it('accepts only a clear decision about one action', () => {
    const decision = { toolCallId: uuid(1), decision: 'approve' };
    expect(accepts(DecideActionRequestSchema, decision)).toBe(true);
    expect(accepts(DecideActionRequestSchema, { ...decision, decision: 'deny' })).toBe(true);
    expect(accepts(DecideActionRequestSchema, { ...decision, decision: 'expired' })).toBe(false);
    expect(accepts(DecideActionRequestSchema, { decision: 'approve' })).toBe(false);
    expect(accepts(DecideActionRequestSchema, { ...decision, always: true })).toBe(false);
  });

  it('refuses an unusable invite, address, password or name', () => {
    const redeem = {
      invite: 'A'.repeat(43),
      email: 'a@contoh.test',
      password: 'p'.repeat(12),
      displayName: 'Penguji',
      consentVersion: '1',
      displayedLocale: 'id',
    };
    expect(accepts(RedeemInviteRequestSchema, redeem)).toBe(true);
    for (const change of [
      { invite: 'A'.repeat(42) },
      { invite: `${'A'.repeat(42)}+` },
      { email: 'contoh.test' },
      { password: 'p'.repeat(11) },
      { password: 'p'.repeat(129) },
      { displayName: '   ' },
      { displayedLocale: 'fr' },
      { role: 'admin' },
      { credits: 1_000 },
    ]) {
      expect(accepts(RedeemInviteRequestSchema, { ...redeem, ...change })).toBe(false);
    }
  });

  it('tells nothing about the password rules at sign-in', () => {
    const signIn = { email: 'a@contoh.test', password: 'x' };
    expect(accepts(SignInRequestSchema, signIn)).toBe(true);
    expect(accepts(SignInRequestSchema, { ...signIn, password: '' })).toBe(false);
  });

  it('needs the epoch for estimates and runs', () => {
    const request = {
      clientRequestId: uuid(1),
      modelId: 'mock-model-a',
      mode: 'mock',
      taskType: 'ask',
      prompt: 'Halo',
      attachmentIds: [],
      memoryScope: 'none',
      maxCharge: { kind: 'simulated', simulatedCredits: 5 },
      maxOutputTokens: 100,
      toolPolicy: { allowedCapabilities: [], requireApproval: true },
      language: { uiLocale: 'id', responseLanguage: 'auto' },
    };
    const run = { request, estimateId: uuid(2), epoch: uuid(3) };
    expect(accepts(CreateRunRequestSchema, run)).toBe(true);
    expect(accepts(CreateRunRequestSchema, { ...run, epoch: undefined })).toBe(false);
    expect(accepts(CreateEstimateRequestSchema, { request, epoch: uuid(3) })).toBe(true);
    expect(accepts(CreateEstimateRequestSchema, { request })).toBe(false);
  });

  it('accepts no other mode and no real money, for estimates and for runs', () => {
    const simulated = { kind: 'simulated', simulatedCredits: 5 };
    const real = { kind: 'real', currency: 'IDR', amountMicroIdr: 5 };
    const body = (mode: string, maxCharge: object) => ({
      request: {
        clientRequestId: uuid(1),
        modelId: 'mock-model-a',
        mode,
        taskType: 'ask',
        prompt: 'Halo',
        attachmentIds: [],
        memoryScope: 'none',
        maxCharge,
        maxOutputTokens: 100,
        toolPolicy: { allowedCapabilities: [], requireApproval: true },
        language: { uiLocale: 'id', responseLanguage: 'auto' },
      },
      epoch: uuid(3),
    });
    for (const [mode, charge, isAccepted] of [
      ['mock', simulated, true],
      ['mock', real, false],
      ['local', real, false],
      ['local', simulated, false],
      ['live', real, false],
      ['live', simulated, false],
    ] as const) {
      const estimate = body(mode, charge);
      expect(accepts(CreateEstimateRequestSchema, estimate)).toBe(isAccepted);
      expect(accepts(CreateRunRequestSchema, { ...estimate, estimateId: uuid(2) })).toBe(
        isAccepted,
      );
      // The shared request stays as it is, so only the bodies of the server are narrower.
      const isShared = (mode === 'mock') === (charge.kind === 'simulated');
      expect(accepts(TaskRequestSchema, estimate.request)).toBe(isShared);
    }
  });

  it('can say why a source has no models', () => {
    const source = { name: 'Ollama', mode: 'local', unavailableReason: 'not_installed' };
    expect(accepts(ModelListSchema, { models: [], sources: [source] })).toBe(true);
    const unknown = { ...source, unavailableReason: 'offline' };
    expect(accepts(ModelListSchema, { models: [], sources: [unknown] })).toBe(false);
  });
});
