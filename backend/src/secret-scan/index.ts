import { execFileSync } from "node:child_process";

import { keysIn } from "./patterns.js";

/**
 * Looks for a key in everything the project ever saved: each file as it is now, and each line any earlier commit
 * added. A key that was removed later is still public in the history, so it counts too. Only the place and the kind
 * of key are printed, never the key.
 */
const COMMIT = "commit:";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 30 });
}

function findings(): Set<string> {
  const found = new Set<string>();
  let commit = "";
  let file = "";
  const history = git("log", "--all", "--no-color", "--no-ext-diff", "-p", "-U0", `--format=${COMMIT}%h`, "--", ".");
  for (const line of history.split("\n")) {
    if (line.startsWith(COMMIT)) commit = line.slice(COMMIT.length);
    else if (line.startsWith("+++ ")) file = line.slice(4).replace(/^b\//, "");
    else if (line.startsWith("+")) {
      for (const kind of keysIn(line)) found.add(`${kind} in ${file} (commit ${commit})`);
    }
  }
  return found;
}

process.chdir(git("rev-parse", "--show-toplevel").trim());
const found = findings();
for (const finding of found) console.log(`Found a ${finding}`);
console.log(found.size ? "Replace each of these keys: anyone can read them." : "No keys in the project or its history.");
process.exit(found.size ? 1 : 0);
