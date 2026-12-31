/**
 * Every route under /api/v1. `server.test.ts` fails if the server gets one that is missing here, and
 * `limits.test.ts` tries each of them in the three states of an access. `after` says what happens
 * once the access has ended: only signing in, reading, exporting, stopping and deleting work.
 */
type Route = readonly [
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  kind: 'open' | 'own' | 'run' | 'item' | 'admin',
  after: 'works' | 'refused',
];
export const ROUTES: readonly Route[] = [
  ['POST', '/auth/invite/redeem', 'open', 'works'],
  ['POST', '/auth/sign-in', 'open', 'works'],
  ['POST', '/auth/sign-out', 'open', 'works'],
  ['GET', '/me', 'own', 'works'],
  ['GET', '/me/data', 'own', 'works'],
  ['DELETE', '/me/data', 'own', 'works'],
  ['GET', '/models', 'own', 'works'],
  ['POST', '/models/suggestion', 'own', 'refused'],
  ['GET', '/credits', 'own', 'works'],
  ['POST', '/estimates', 'own', 'refused'],
  ['POST', '/runs', 'own', 'refused'],
  // `temporary.test.ts` has the test between two people.
  ['POST', '/requests', 'own', 'refused'],
  ['GET', '/runs/:id', 'run', 'works'],
  ['GET', '/runs/:id/events', 'run', 'works'],
  ['POST', '/runs/:id/cancel', 'run', 'works'],
  ['POST', '/runs/:id/pause', 'run', 'refused'],
  ['POST', '/runs/:id/resume', 'run', 'refused'],
  ['POST', '/runs/:id/decision', 'run', 'refused'],
  ['DELETE', '/runs/:id/content', 'run', 'works'],
  // `library.test.ts` has the tests between two people for these.
  ['GET', '/library', 'own', 'works'],
  ['POST', '/projects', 'own', 'refused'],
  ['DELETE', '/projects/:id', 'item', 'works'],
  ['PUT', '/projects/:id/notes/:noteId', 'item', 'refused'],
  ['DELETE', '/projects/:id/notes/:noteId', 'item', 'works'],
  ['POST', '/projects/:id/files', 'item', 'refused'],
  ['DELETE', '/files/:id', 'item', 'works'],
  ['GET', '/files/:id/download', 'item', 'works'],
  ['DELETE', '/artifacts/:id', 'item', 'works'],
  ['PUT', '/instructions/:id', 'item', 'refused'],
  ['DELETE', '/instructions/:id', 'item', 'works'],
  ['GET', '/artifacts/:id/download', 'item', 'works'],
  ['GET', '/artifacts/:id/preview', 'item', 'works'],
  ['PUT', '/consents/project-memory', 'own', 'refused'],
  ['PUT', '/consents/usage-statistics', 'own', 'refused'],
  ['GET', '/feedback', 'own', 'works'],
  ['POST', '/feedback', 'own', 'refused'],
  // `privacy.test.ts` has the test between two people.
  ['DELETE', '/feedback/:id', 'item', 'works'],
  ['GET', '/admin/beta/statistics', 'admin', 'refused'],
  ['GET', '/admin/beta/feedback', 'admin', 'refused'],
  ['GET', '/admin/beta/budget', 'admin', 'refused'],
  ['POST', '/admin/beta/stop', 'admin', 'refused'],
  ['GET', '/admin/beta/held', 'admin', 'refused'],
  ['POST', '/admin/beta/held/:id/settle', 'admin', 'refused'],
  ['GET', '/admin/beta/invites', 'admin', 'refused'],
  ['POST', '/admin/beta/invites/:id/revoke', 'admin', 'refused'],
  ['POST', '/admin/beta/pause', 'admin', 'refused'],
  ['POST', '/admin/beta/invites', 'admin', 'refused'],
];

/** Only on a server that was started for real calls. `real.test.ts` tries them. */
export const REAL_ROUTES: readonly Route[] = [
  ['GET', '/real', 'own', 'works'],
  ['POST', '/real/estimates', 'own', 'refused'],
  ['POST', '/real/runs', 'own', 'refused'],
  ['POST', '/real/stop', 'admin', 'refused'],
  ['GET', '/real/held', 'admin', 'refused'],
  ['POST', '/real/held/:id/settle', 'admin', 'refused'],
];
