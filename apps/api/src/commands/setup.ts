/** Prepares a local database for the server and shows the invite of the administrator once. */
import { setUp } from '../setup.ts';

const read = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};

const invite = await setUp({
  ownerDatabaseUrl: read('AI_HUB_OWNER_DATABASE_URL'),
  appDatabaseUrl: read('AI_HUB_APP_DATABASE_URL'),
  authDatabaseUrl: read('AI_HUB_AUTH_DATABASE_URL'),
  periodCredits: 100_000,
  periodDays: 60,
});
console.log('The database is ready.');
if (invite) console.log(`Invite for the administrator, valid for one day: ${invite}`);
