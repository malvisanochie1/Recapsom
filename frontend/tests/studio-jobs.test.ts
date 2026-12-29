import { execFileSync } from 'node:child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name: string;
  run: string;
  env?: Record<string, string>;
}

interface Workflow {
  'run-name'?: string;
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
      'prepare-storage.yml',
    ]);
    for (const { steps } of jobs) {
      for (const step of steps) execFileSync('bash', ['-n', '-c', step.run]);
    }
  });

  it('run the live engine, or the trial one only from the trial website', async () => {
    const engines = (jobs: Awaited<ReturnType<typeof studioJobs>>) =>
      new Set(jobs.flatMap((job) => job.content.match(/recapsom-engine:[\w-]+/g) ?? []));
    expect(engines(await studioJobs())).toEqual(new Set(['recapsom-engine:latest']));
    expect(engines(await studioJobs('release-1'))).toEqual(new Set(['recapsom-engine:trial']));
  });

  it('open the storage to the live website only, unless the studio is set up on the trial', async () => {
    const origins = (jobs: Awaited<ReturnType<typeof studioJobs>>) =>
      JSON.parse(
        jobs.find((job) => job.file === 'prepare-storage.yml')?.steps[0].env?.ORIGINS ?? '',
      ) as string[];
    expect(origins(await studioJobs())).toEqual(['https://recapsom.expo.app']);
    expect(origins(await studioJobs('release-1'))).toEqual([
      'https://recapsom.expo.app',
      'https://recapsom--trial.expo.app',
    ]);
  });

  it('count as stopped when the engine stops, so the owner is told', async () => {
    for (const { file, steps } of await studioJobs()) {
      const engine = steps.find((step) => step.run.includes('recapsom-engine'));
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
        if (name !== 'REPORT_TOKEN') expect(report?.run, `${file} ${name}`).toContain(`"$${name}"`);
      }
    }
  });
});

describe('the free up storage job', () => {
  const command = async (everything: string) => {
    const job = (await studioJobs()).find(({ file }) => file === 'free-storage.yml');
    if (!job) throw new Error('missing');
    return runStep(job.steps[0], { EVERYTHING: everything }, SHOW_COMMAND);
  };

  it('keeps the only copies unless it was asked for everything', async () => {
    expect(await command('')).toMatch(/recapsom-engine:latest free-storage\s*$/);
    expect(await command('--everything')).toMatch(/free-storage --everything\s*$/);
    const job = (await studioJobs()).find(({ file }) => file === 'free-storage.yml');
    expect(job?.workflow.on.workflow_dispatch?.inputs?.everything.default).toBe(false);
  });
});
