import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";

/** What the account service adds to a plain PostgreSQL: its roles, the accounts and who is asking. */
const ACCOUNT_SERVICE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.user', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to service_role;
`;

export const SCHEMA = new URL("../database/schema.sql", import.meta.url);

export type Rows = Record<string, unknown>[];

export class AccountsDatabase {
  private constructor(private readonly db: PGlite) {}

  /** The real tables and access rules, applied twice: every update applies them again over the live ones. */
  static async open(): Promise<AccountsDatabase> {
    const db = new PGlite();
    await db.exec(ACCOUNT_SERVICE);
    const schema = await readFile(SCHEMA, "utf8");
    await db.exec(schema);
    await db.exec(schema);
    return new AccountsDatabase(db);
  }

  async addAccount(id: string): Promise<string> {
    await this.db.query("insert into auth.users (id, email) values ($1, $2)", [
      id,
      `${id}@example.com`,
    ]);
    return id;
  }

  /** Runs a query exactly as the app of this person would: signed in, with only their rights. */
  as(user: string, query: string, values: unknown[] = []): Promise<Rows> {
    return this.run("authenticated", user, query, values);
  }

  asVisitor(query: string): Promise<Rows> {
    return this.run("anon", "", query, []);
  }

  /** The recap job's own way in, with the server key. */
  asServer(query: string, values: unknown[] = []): Promise<Rows> {
    return this.run("service_role", "", query, values);
  }

  async asAdmin(query: string, values: unknown[] = []): Promise<Rows> {
    return (await this.db.query<Record<string, unknown>>(query, values)).rows;
  }

  async apply(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  private run(
    role: string,
    user: string,
    query: string,
    values: unknown[],
  ): Promise<Rows> {
    return this.db.transaction(async (tx) => {
      await tx.query("select set_config('request.user', $1, true)", [user]);
      await tx.exec(`set local role ${role}`);
      return (await tx.query<Record<string, unknown>>(query, values)).rows;
    });
  }

  close(): Promise<void> {
    return this.db.close();
  }
}
