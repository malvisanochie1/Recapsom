import { CheckError } from "./errors.js";

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new CheckError(`${name} is missing`);
  return value;
}
