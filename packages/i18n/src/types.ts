import type { id } from './catalogs/id.ts';

export type MessageKey = keyof typeof id;

/** Every catalog must have exactly these keys. A missing or extra key fails type checking. */
export type MessageCatalog = Readonly<Record<MessageKey, string>>;
