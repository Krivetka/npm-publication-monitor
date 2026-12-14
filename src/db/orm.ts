// The Drizzle ORM handle of the API. It has its own small connection pool: the Drizzle driver
// changes how its connection parses dates, and the stream relay (src/api/ws.ts) and the
// statistics queries keep the plain connection of src/db.ts.

import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;

export interface Orm {
  db: Db;
  close(): Promise<void>;
}

export function connectOrm(url: string, appName: string, max = 4): Orm {
  const client = postgres(url, { max, onnotice: () => {}, connection: { application_name: appName } });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}
