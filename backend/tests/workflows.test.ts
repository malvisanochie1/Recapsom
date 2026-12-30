import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const FOLDER = new URL("../../.github/", import.meta.url);

const files = readdirSync(FOLDER, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".yml"))
  .map((name) => ({ name, text: readFileSync(new URL(name, FOLDER), "utf8") }));

const job = (file: string, name: string) => {
  const text = files.find((item) => item.name.endsWith(`/${file}`))?.text ?? "";
  return (
    text
      .split(/^ {2}(?=\w[\w-]*:$)/m)
      .find((part) => part.startsWith(`${name}:`)) ?? ""
  );
};

describe("the jobs that build and publish Recapsom", () => {
  it.each(files.map((file) => [file.name, file.text]))(
    "%s uses only exact versions",
    (_, text) => {
      for (const [, used] of text.matchAll(/uses: (\S+)/g)) {
        expect(used).toMatch(/^(\.\/|[\w./-]+@[0-9a-f]{40}$)/);
      }
      expect(text).not.toMatch(/runs-on: \S+-latest|eas-version: latest/);
      for (const [install] of text.matchAll(/pip install .*/g)) {
        expect(install).toMatch(/--require-hashes|--no-deps|==/);
      }
    },
  );

  it.each([
    ["web-deploy.yml", "deploy"],
    ["ota-update.yml", "update"],
    ["build-apk.yml", "build"],
    ["database.yml", "apply"],
    ["telegram-bot.yml", "setup"],
  ])("%s waits for the tests", (file, name) => {
    expect(job(file, name)).toMatch(/needs: tests/);
  });

  it.each([
    ["ota-update.yml", "update"],
    ["database.yml", "apply"],
    ["telegram-bot.yml", "setup"],
  ])("%s changes what people use from main only", (file, name) => {
    expect(job(file, name)).toContain("if: github.ref == 'refs/heads/main'");
  });

  it("puts only the trial's own copies next to the live server from a release branch", () => {
    const trial = job("telegram-bot.yml", "trial");
    expect(trial).toMatch(/needs: tests/);
    expect(trial).toContain("startsWith(github.ref, 'refs/heads/release-')");
    expect(trial).toContain("telegram-setup -- --trial");
    expect(trial).not.toMatch(/database|BOT_TOKEN|B2_|secrets\.TELEGRAM/);
  });

  it("never hands the database's own key to a recap", () => {
    for (const { name, text } of files) {
      if (/recapsom (run|rerender|kit|free-storage|tidy)|run recap/.test(text))
        expect(text, name).not.toContain("SUPABASE_SECRET_KEY");
    }
  });

  it("publishes any other branch to the trial website, never the live one", () => {
    const deploy = job("web-deploy.yml", "deploy");
    expect(deploy).toContain("IS_LIVE: ${{ github.ref == 'refs/heads/main' }}");
    expect(deploy).toContain(
      'if [ "$IS_LIVE" = "true" ]; then where=(--prod); else where=(--alias trial); fi',
    );
  });

  it("keeps the engine's source out of what a public project stores", () => {
    const build = job("engine-image.yml", "build");
    expect(build).toContain("cache-to: type=gha,scope=engine,mode=min");
    expect(build).toContain("DOCKER_BUILD_RECORD_UPLOAD: false");
    expect(job("engine-image.yml", "test")).toContain("--tb=line");
  });

  it("gives a new engine its number only after its tests, and never makes it live by itself", () => {
    const build = job("engine-image.yml", "build");
    expect(build).toMatch(/needs: test/);
    expect(build.indexOf("Check the finished image")).toBeLessThan(
      build.indexOf("docker push"),
    );
    expect(build).not.toContain("$IMAGE:latest");
  });
});
