import { execFileSync } from 'node:child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name: string;
  run: string;
  uses?: string;
  if?: string;
  env?: Record<string, string>;
}

interface Workflow {
  'run-name'?: string;
  concurrency?: Record<string, unknown>;
  on: { workflow_dispatch: { inputs?: Record<string, { default?: unknown }> } | null };
  jobs: Record<string, { steps: Step[] }>;
}

async function studioJobs(trialBranch = '') {
  vi.resetModules();
  vi.stubEnv('EXPO_PUBLIC_TRIAL_BRANCH', trialBranch);
  const { STUDIO_WORKFLOWS } = await import('@/features/github/studio-workflow');
  return STUDIO_WORKFLOWS.map(({ path, content }) => {
    const workflow = parse(content) as Workflow;
    return {
      file: path.split('/').pop() ?? '',
      content,
      workflow,
      steps: Object.values(workflow.jobs)[0].steps,
    };
  });
}

/** Runs one step the way GitHub does, with stand-ins for the programs it calls. */
function runStep(step: Step, env: Record<string, string>, programs: string): string {
  // GitHub fills in the ${{ … }} parts before the shell sees the script; none may be left in a script itself.
  expect(step.run).not.toContain('${{');
  return execFileSync('bash', ['-e', '-c', `${programs}\n${step.run}`], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', RUNNER_TEMP: '/tmp', ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

const SHOW_COMMAND = 'docker() { echo "docker $*"; }; curl() { :; }';
const ENGINE_STOPS = 'docker() { echo "engine stopped"; return 2; }; curl() { :; }';

afterEach(() => vi.unstubAllEnvs());

describe('the jobs a studio gets', () => {
  it('are valid, and every script in them is too', async () => {
    const jobs = await studioJobs();
    expect(jobs.map((job) => job.file)).toEqual([
      'recap.yml',
      'rerender.yml',
      'kit.yml',
      'suggest-movies.yml',
      'free-storage.yml',
      'tidy.yml',
      'check-telegram.yml',
    ]);
    for (const { steps } of jobs) {
      for (const step of steps) if (step.run) execFileSync('bash', ['-n', '-c', step.run]);
    }
  });

  it('run the live engine, or the trial one only from the trial website', async () => {
    const engines = (jobs: Awaited<ReturnType<typeof studioJobs>>) =>
      new Set(jobs.flatMap((job) => job.content.match(/recapsom-engine:[\w-]+/g) ?? []));
    expect(engines(await studioJobs())).toEqual(new Set(['recapsom-engine:latest']));
    expect(engines(await studioJobs('release-1'))).toEqual(new Set(['recapsom-engine:trial']));
  });

  it('talk to the live server, or the trial’s own copy only from the trial website', async () => {
    const doors = (jobs: Awaited<ReturnType<typeof studioJobs>>) =>
      new Set(jobs.flatMap((job) => job.content.match(/functions\/v1\/door[\w-]*/g) ?? []));
    expect(doors(await studioJobs())).toEqual(new Set(['functions/v1/door']));
    expect(doors(await studioJobs('release-1'))).toEqual(new Set(['functions/v1/door-trial']));
  });

  it('wait in line for each other instead of replacing one another', async () => {
    for (const { file, workflow } of await studioJobs()) {
      if (!['recap.yml', 'rerender.yml', 'tidy.yml'].includes(file)) continue;
      expect(workflow.concurrency, file).toEqual({
        group: 'recap',
        'cancel-in-progress': false,
        queue: 'max',
      });
    }
  });

  it('carry the last movie over only when a new one was kept', async () => {
    const recap = (await studioJobs()).find(({ file }) => file === 'recap.yml')!;
    const names = recap.steps.map((step) => step.name);
    expect(names).toEqual([
      "Keep the recap's number private",
      'The movie from last time',
      'Make recaps',
      'Keep the movie for next time',
      'Tell Recapsom',
    ]);
    expect(recap.steps[3]!.if).toContain("hashFiles('movies/new')");
    for (const step of recap.steps) if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
  });

  it('never hold the database’s own key, and leave their reason where the app reads it', async () => {
    for (const { file, content } of await studioJobs()) {
      expect(content, file).not.toContain('SUPABASE_SECRET');
      if (content.includes('docker run')) expect(content, file).toContain('-e GITHUB_ACTIONS');
    }
  });

  it('count as stopped when the engine stops, so the owner is told', async () => {
    for (const { file, steps } of await studioJobs()) {
      const engine = steps.find((step) => step.run?.includes('recapsom-engine'));
      if (!engine) continue;
      expect(() => runStep(engine, { JOB: 'job', RECAP: '1' }, ENGINE_STOPS), file).toThrow();
      expect(() => runStep(engine, { JOB: 'job', RECAP: '1' }, SHOW_COMMAND), file).not.toThrow();
    }
  });

  it('blank the recap’s number out of the public log before it is used', async () => {
    for (const { file, steps, workflow } of await studioJobs()) {
      if (!workflow.on.workflow_dispatch?.inputs?.job) continue;
      expect(steps[0].run, file).toContain('::add-mask::$job');
      expect(steps[0].env, file).toBeUndefined();
    }
  });

  it('blank every key out of what is sent to the owner', async () => {
    for (const { file, steps } of await studioJobs()) {
      const report = steps.find((step) => step.name === 'Tell Recapsom');
      for (const name of Object.keys(report?.env ?? {}).filter((key) => /KEY|TOKEN|HASH/.test(key))) {
        expect(report?.run, `${file} ${name}`).toContain(`"$${name}"`);
      }
    }
  });
});

describe('the free up storage job', () => {
  const command = async (until: string) => {
    const job = (await studioJobs()).find(({ file }) => file === 'free-storage.yml');
    if (!job) throw new Error('missing');
    return runStep(job.steps[0], { UNTIL: until }, SHOW_COMMAND);
  };

  it('deletes up to the approved moment, and without one asks for nothing more', async () => {
    expect(await command('')).toMatch(/recapsom-engine:latest free-storage\s*$/);
    expect(await command('1798000000')).toMatch(/free-storage --until 1798000000\s*$/);
    const job = (await studioJobs()).find(({ file }) => file === 'free-storage.yml');
    expect(job?.workflow.on.workflow_dispatch?.inputs?.until.default).toBe('');
  });
});
