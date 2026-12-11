import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Shared scratch files for one check run. */
const workDir = mkdtempSync(join(tmpdir(), "check-"));

export const paths = {
  voice: join(workDir, "sample.mp3"),
  frame: join(workDir, "frame.jpg"),
} as const;

export const SAMPLE_TEXT =
  "He thought the money would change everything. " +
  "But what he didn't know was that the real price had already been paid.";
