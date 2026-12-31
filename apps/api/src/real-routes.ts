import {
  CreateLiveEstimateRequestSchema,
  CreateLiveRunRequestSchema,
  SettleLiveHeldRequestSchema,
  type Estimate,
  type Job,
  type LiveHeldList,
  type LiveStatus,
  type MicroIdr,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  endRealApproval,
  listRealHeld,
  readRealStatus,
  reserveRealRun,
  saveRealEstimate,
  settleRealHeld,
  type Pool,
  type StoredRun,
} from '@ai-hub/storage';
import type { Hono } from 'hono';
import type { BlankSchema } from 'hono/types';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { Request, Variables } from './app.ts';
import { Refusal } from './errors.ts';
import type { Log } from './log.ts';
import { createRealCheck, type RealConnection } from './real.ts';
import type { Runner } from './runner.ts';

/** The checks of all other routes, so that these have none of their own. */
export interface RealRouteOptions {
  readonly app: Pool;
  readonly connection: RealConnection;
  readonly runner: Pick<Runner, 'start' | 'stopReal'>;
  readonly log: Log;
  readonly estimateSeconds: number;
  readonly requireAccount: (c: Request) => Promise<{ readonly id: Uuid }>;
  readonly requireAdmin: (c: Request) => Promise<{ readonly id: Uuid }>;
  readonly readBody: <T extends z.ZodType>(c: Request, schema: T) => Promise<z.output<T>>;
  readonly readId: (c: Request) => Uuid;
  readonly limitEstimate: (accountId: Uuid) => Promise<void>;
  readonly limitRun: (accountId: Uuid) => Promise<void>;
  readonly payloadHash: (request: TaskRequest) => string;
  readonly toJob: (ownerId: Uuid, run: StoredRun) => Job;
}

/** Nothing here starts, raises or prolongs an approval (ADR-027). An administrator can only end it. */
export const addRealRoutes = (
  routes: Pick<Hono<{ Variables: Variables }, BlankSchema, '/api/v1'>, 'get' | 'post'>,
  options: RealRouteOptions,
): void => {
  const { app: pool, connection, runner, log, estimateSeconds } = options;
  const { requireAccount, requireAdmin, readBody, readId, limitEstimate, limitRun } = options;
  const { payloadHash, toJob } = options;
  const check = createRealCheck(connection);
  const acceptedIn = ({ maxCharge }: TaskRequest): MicroIdr => {
    if (maxCharge.kind !== 'real') throw new Refusal('INVALID_INPUT');
    return maxCharge.amountMicroIdr;
  };
  const answerStatus = async (c: Request, accountId: Uuid): Promise<Response> => {
    const status: LiveStatus = await readRealStatus(pool, accountId, check);
    return c.json(status);
  };

  routes.get('/real', async (c) => answerStatus(c, (await requireAccount(c)).id));

  routes.post('/real/estimates', async (c) => {
    const { id: ownerId } = await requireAccount(c);
    await limitEstimate(ownerId);
    const { request, epoch } = await readBody(c, CreateLiveEstimateRequestSchema);
    const { modelId, maxOutputTokens } = request;
    const estimateId: Uuid = randomUUID();
    const { highestMicroIdr, priceVersion, timeoutSeconds, expiresAt } = await saveRealEstimate(
      pool,
      {
        id: estimateId,
        ownerId,
        epoch,
        payloadHash: payloadHash(request),
        modelId,
        maxOutputTokens,
        accepted: acceptedIn(request),
        lifetimeSeconds: estimateSeconds,
      },
      check,
    );
    const estimate: Estimate = {
      estimateId,
      epoch,
      mode: 'live',
      priceVersion,
      worstCaseCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: highestMicroIdr },
      expiresAt: expiresAt.toISOString(),
      limits: { maxOutputTokens, maxSteps: 1, timeoutSeconds },
      featureFlags: [],
      // The proof is about the whole call and is rounded once, so there are no parts to show.
      breakdown: [],
      warnings: [],
    };
    return c.json(estimate, 201);
  });

  routes.post('/real/runs', async (c) => {
    const { id: ownerId } = await requireAccount(c);
    await limitRun(ownerId);
    const { request, estimateId, epoch } = await readBody(c, CreateLiveRunRequestSchema);
    const { clientRequestId, modelId, maxOutputTokens } = request;
    const { run, isNew } = await reserveRealRun(
      pool,
      {
        id: randomUUID(),
        reservationId: randomUUID(),
        ownerId,
        epoch,
        clientRequestId,
        payloadHash: payloadHash(request),
        estimateId,
        modelId,
        maxOutputTokens,
        accepted: acceptedIn(request),
      },
      check,
    );
    if (run.status === 'queued') runner.start(ownerId, run, request);
    return c.json(toJob(ownerId, run), isNew ? 201 : 200);
  });

  routes.post('/real/stop', async (c) => {
    const { id } = await requireAdmin(c);
    await endRealApproval(pool, id);
    runner.stopReal();
    return answerStatus(c, id);
  });

  const answerRealHeld = async (c: Request, adminId: Uuid): Promise<Response> => {
    const held: LiveHeldList = { reservations: await listRealHeld(pool, adminId) };
    return c.json(held);
  };
  routes.get('/real/held', async (c) => answerRealHeld(c, (await requireAdmin(c)).id));

  routes.post('/real/held/:id/settle', async (c) => {
    const { id: adminId } = await requireAdmin(c);
    const id = readId(c);
    const { billedMicroIdr } = await readBody(c, SettleLiveHeldRequestSchema);
    const { isAbove } = await settleRealHeld(pool, adminId, id, billedMicroIdr);
    if (isAbove) {
      log('real.above_reservation');
      runner.stopReal();
    }
    return answerRealHeld(c, adminId);
  });
};
