import { readFile } from "node:fs/promises";

import { transform } from "esbuild";
import { vi } from "vitest";

import type { AccountsDatabase } from "./accounts-database.js";

type Handler = (request: Request) => Promise<Response>;
export type Answer = (url: string, init: RequestInit) => Response | null;

/** The database client the functions use, over the test database: `${values}` become numbered parameters. */
function clientFor(database: AccountsDatabase) {
  const sql = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const query = parts.reduce(
      (text, part, index) =>
        text + part + (index < values.length ? `$${index + 1}` : ""),
      "",
    );
    return database.asAdmin(query, values);
  };
  return Object.assign(sql, { json: (value: unknown) => value });
}

/**
 * A function exactly as it is deployed, answering requests in the test. `answer` stands in for the services it calls;
 * anything it doesn't answer fails the test's request, so nothing real is ever reached.
 */
export async function startFunction(
  name: string,
  {
    database,
    secrets,
    answer,
  }: {
    database?: AccountsDatabase;
    secrets: Record<string, string>;
    answer: Answer;
  },
): Promise<
  (
    body: unknown,
    headers?: Record<string, string>,
  ) => Promise<{ status: number; body: Record<string, unknown> }>
> {
  let handler: Handler | null = null;
  vi.stubGlobal("Deno", {
    env: { get: (key: string) => secrets[key] },
    serve: (given: Handler) => (handler = given),
  });
  vi.stubGlobal("postgresForTests", () => database && clientFor(database));
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const reply = answer(String(url), init);
    if (!reply) throw new Error(`nothing answers ${url}`);
    return reply;
  });
  const source = await readFile(
    new URL(`../edge/${name}/index.ts`, import.meta.url),
    "utf8",
  );
  const local = source.replace(
    /import postgres from "npm:[^"]+";/,
    "const postgres = globalThis.postgresForTests;",
  );
  const { code } = await transform(local, { loader: "ts", format: "esm" });
  await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}#${Math.random()}`
  );
  return async (body, headers = {}) => {
    const request = new Request(`https://server/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const response = await handler!(request);
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  };
}
