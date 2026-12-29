import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installStudioWorkflow,
  latestRecapRun,
  startStudioWorkflow,
  syncStudioWorkflows,
} from '@/features/github/github.api';
import { base64ToBytes, bytesToBase64, sealForGitHub } from '@/features/github/sealed-box';
import { FREE_STORAGE_WORKFLOW_FILE, STUDIO_WORKFLOWS } from '@/features/github/studio-workflow';

const REPO = { owner: 'friend', name: 'recapsom-studio' };

/** GitHub as far as a studio is concerned: files in a repository, and jobs that can be started. */
class GitHub {
  readonly files = new Map<string, string>();
  readonly started: { file: string; ref: string; inputs: Record<string, string> }[] = [];
  readonly branches = new Set(['main']);
  readonly written: string[] = [];
  runs: Record<string, unknown>[] = [];

  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const path = new URL(url).pathname.replace(`/repos/${REPO.owner}/${REPO.name}/`, '');
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, never>) : {};
    if (path.startsWith('contents/')) return this.contents(path.slice('contents/'.length), init.method, body);
    if (path.endsWith('/dispatches')) return this.start(path.split('/')[2], body);
    if (path.startsWith('branches/')) {
      return new Response('{}', { status: this.branches.has(path.slice('branches/'.length)) ? 200 : 404 });
    }
    if (path.includes('/runs')) return Response.json({ workflow_runs: this.runs });
    return new Response('{}', { status: 404 });
  };

  private contents(path: string, method: string | undefined, body: { content?: string }): Response {
    if (method === 'PUT') {
      this.files.set(path, new TextDecoder().decode(base64ToBytes(body.content ?? '')));
      this.written.push(path);
      return Response.json({});
    }
    const file = this.files.get(path);
    if (file === undefined) return new Response('{}', { status: 404 });
    return Response.json({ sha: 'sha', content: bytesToBase64(new TextEncoder().encode(file)) });
  }

  private start(
    file: string,
    { ref = '', inputs = {} }: { ref?: string; inputs?: Record<string, string> },
  ): Response {
    if (!this.files.has(`.github/workflows/${file}`)) return new Response('{}', { status: 404 });
    this.started.push({ file, ref, inputs });
    return new Response(null, { status: 204 });
  }
}

let github: GitHub;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });
  github = new GitHub();
  vi.stubGlobal('fetch', github.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a studio on GitHub', () => {
  it('gets every job when it is set up, and nothing is written again when it is up to date', async () => {
    await installStudioWorkflow('token', REPO);
    expect(github.written).toHaveLength(STUDIO_WORKFLOWS.length);
    expect(await syncStudioWorkflows('token', REPO)).toBe(true);
    expect(github.written).toHaveLength(STUDIO_WORKFLOWS.length);
  });

  it('has an older job brought up to date', async () => {
    await installStudioWorkflow('token', REPO);
    const path = `.github/workflows/${FREE_STORAGE_WORKFLOW_FILE}`;
    github.files.set(path, 'run: docker run ghcr.io/malvisanochie1/recapsom-engine:latest free-storage');
    await syncStudioWorkflows('token', REPO);
    expect(github.files.get(path)).toContain('until');
  });

  it('is never touched when it is the owner’s own project', async () => {
    github.files.set('.github/workflows/recap.yml', 'name: Recap\nruns: the engine from its source');
    expect(await syncStudioWorkflows('token', REPO)).toBe(false);
    expect(github.written).toEqual([]);
  });

  it('gets a missing job added, then started with what was asked', async () => {
    await startStudioWorkflow('token', REPO, FREE_STORAGE_WORKFLOW_FILE, { until: '20' });
    expect(github.started).toEqual([
      { file: FREE_STORAGE_WORKFLOW_FILE, ref: 'main', inputs: { until: '20' } },
    ]);
  });

  it('shows a recap its own run, never another recap’s', async () => {
    const run = (id: number, job: string) => ({
      id,
      status: 'queued',
      conclusion: null,
      created_at: new Date().toISOString(),
      html_url: '',
      display_title: `Recap ${job}`,
    });
    // A new voice for this recap carries its number too, but it is another recap.
    github.runs = [run(3, 'revoice:this-job'), run(2, 'newer-job'), run(1, 'this-job'), run(0, 'older-job')];
    expect(await latestRecapRun('token', REPO, 'this-job')).toMatchObject({ id: 1, ahead: 1 });
    expect(await latestRecapRun('token', REPO, 'not-started')).toBeNull();
  });
});

describe('where a recap starts', () => {
  const RECAP = { job: 'job', recaps: 1, minutes: 10 };

  async function startFrom(trialBranch: string) {
    vi.resetModules();
    vi.stubEnv('EXPO_PUBLIC_TRIAL_BRANCH', trialBranch);
    github.files.set('.github/workflows/recap.yml', '');
    const { startRecapJob } = await import('@/features/github/github.api');
    await startRecapJob('token', REPO, RECAP);
    return github.started.map(({ ref }) => ref);
  }

  afterEach(() => vi.unstubAllEnvs());

  it('is the live jobs from the live website, even while a trial exists', async () => {
    github.branches.add('release-1');
    expect(await startFrom('')).toEqual(['main']);
  });

  it('is the trial jobs from the trial website, for the owner’s own project', async () => {
    github.branches.add('release-1');
    expect(await startFrom('release-1')).toEqual(['release-1']);
  });

  it('is the studio’s only branch for everyone else', async () => {
    expect(await startFrom('release-1')).toEqual(['main']);
  });
});

describe('a key on its way to GitHub', () => {
  it('can be opened by GitHub alone', () => {
    const pair = nacl.box.keyPair();
    const sealed = base64ToBytes(sealForGitHub('a private key', bytesToBase64(pair.publicKey)));
    const sender = sealed.slice(0, nacl.box.publicKeyLength);
    const nonce = blake2b(new Uint8Array([...sender, ...pair.publicKey]), undefined, nacl.box.nonceLength);
    const open = (secretKey: Uint8Array) =>
      nacl.box.open(sealed.slice(nacl.box.publicKeyLength), nonce, sender, secretKey);
    expect(new TextDecoder().decode(open(pair.secretKey) ?? undefined)).toBe('a private key');
    expect(open(nacl.box.keyPair().secretKey)).toBeNull();
  });
});
