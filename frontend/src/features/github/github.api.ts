import { requestJson, ServiceError } from '@/lib/http';
import { isTrial, trialBranch } from '@/lib/release';
import { utf8ToText } from '@/lib/utf8';

import { base64ToBytes, bytesToBase64, sealForGitHub } from './sealed-box';
import { STUDIO_WORKFLOWS, SUGGEST_WORKFLOW_FILE } from './studio-workflow';

const API = 'https://api.github.com';
const SERVICE = 'GitHub';

export interface Repo {
  owner: string;
  name: string;
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function getLogin(token: string): Promise<string> {
  const user = await requestJson<{ login: string }>(SERVICE, `${API}/user`, { headers: headers(token) });
  return user.login;
}

/** Confirms the token can store secrets and start jobs in this repository. */
export async function checkRepoAccess(token: string, repo: Repo): Promise<void> {
  await requestJson(SERVICE, `${API}/repos/${repo.owner}/${repo.name}/actions/secrets/public-key`, {
    headers: headers(token),
  });
  await requestJson(SERVICE, `${API}/repos/${repo.owner}/${repo.name}/actions/workflows`, {
    headers: headers(token),
  });
}

export async function saveSecrets(token: string, repo: Repo, secrets: Record<string, string>): Promise<void> {
  const base = `${API}/repos/${repo.owner}/${repo.name}/actions/secrets`;
  const key = await requestJson<{ key: string; key_id: string }>(SERVICE, `${base}/public-key`, {
    headers: headers(token),
  });
  for (const [name, value] of Object.entries(secrets)) {
    await requestJson(SERVICE, `${base}/${name}`, {
      method: 'PUT',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ encrypted_value: sealForGitHub(value, key.key), key_id: key.key_id }),
    });
  }
}

/**
 * Where a studio's jobs start from. The owner's studio is the project itself, so its trial jobs are on the trial's own
 * branch; every other studio has only the one branch, whose jobs the trial website has already brought up to date.
 */
async function jobsBranch(token: string, repo: Repo): Promise<string> {
  if (!isTrial) return 'main';
  const url = `${API}/repos/${repo.owner}/${repo.name}/branches/${trialBranch}`;
  try {
    await requestJson(SERVICE, url, { headers: headers(token) });
    return trialBranch;
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) return 'main';
    throw error;
  }
}

async function dispatch(
  token: string,
  repo: Repo,
  file: string,
  inputs: Record<string, string>,
): Promise<void> {
  const ref = await jobsBranch(token, repo);
  await requestJson(SERVICE, `${API}/repos/${repo.owner}/${repo.name}/actions/workflows/${file}/dispatches`, {
    method: 'POST',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref, inputs }),
  });
}

export async function startRecapJob(
  token: string,
  repo: Repo,
  inputs: { job: string; recaps: number; minutes: number },
): Promise<void> {
  await dispatch(token, repo, 'recap.yml', {
    job: inputs.job,
    recaps: String(inputs.recaps),
    minutes: String(inputs.minutes),
  });
}

export interface StudioRun {
  id: number;
  status: 'queued' | 'in_progress' | 'completed' | string;
  conclusion: string | null;
  createdAt: number;
  url: string;
  /** How many recaps go before this one. */
  ahead?: number;
  /** The step running now, while it runs. */
  step?: string;
  /** Why it stopped, when the studio said. */
  reason?: string;
}

interface ListedRun {
  id: number;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  display_title?: string;
}

async function recapRuns(token: string, repo: Repo): Promise<ListedRun[]> {
  const url = `${API}/repos/${repo.owner}/${repo.name}/actions/workflows/recap.yml/runs?per_page=50`;
  const reply = await requestJson<{ workflow_runs?: ListedRun[] }>(SERVICE, url, { headers: headers(token) });
  return reply.workflow_runs ?? [];
}

/**
 * The newest run GitHub has for this recap, or null when none started. A run carries its recap's id in its name, and
 * only that exact name counts: the newest run of all could be somebody's other recap.
 */
export async function latestRecapRun(token: string, repo: Repo, jobId: string): Promise<StudioRun | null> {
  const base = `${API}/repos/${repo.owner}/${repo.name}`;
  const runs = await recapRuns(token, repo);
  const found = runs.find((run) => run.display_title === `Recap ${jobId}`);
  if (!found) return null;
  const run: StudioRun = {
    id: found.id,
    status: found.status,
    conclusion: found.conclusion,
    createdAt: Date.parse(found.created_at),
    url: found.html_url,
  };
  // Listed newest first, so whatever is further down was asked for earlier and goes first.
  const earlier = runs.slice(runs.indexOf(found) + 1);
  run.ahead = earlier.filter((other) => other.status !== 'completed').length;
  if (found.status === 'in_progress') {
    const { jobs } = await requestJson<{ jobs: { steps?: { name: string; status: string }[] }[] }>(
      SERVICE,
      `${base}/actions/runs/${found.id}/jobs`,
      { headers: headers(token) },
    ).catch(() => ({ jobs: [] }));
    run.step = jobs[0]?.steps?.find((item) => item.status === 'in_progress')?.name;
  }
  if (found.status === 'completed' && found.conclusion !== 'success') {
    run.reason = await stopReason(token, repo, found.id);
  }
  return run;
}

/** How many recaps the studio is making now and how many wait their turn (one runs at a time). */
export async function recapQueue(token: string, repo: Repo): Promise<{ running: number; waiting: number }> {
  const open = (await recapRuns(token, repo)).filter((run) => run.status !== 'completed');
  const running = open.filter((run) => run.status === 'in_progress').length;
  return { running, waiting: open.length - running };
}

/** Stops a studio run at once; whatever it already finished stays saved. */
export async function cancelRun(token: string, repo: Repo, runId: number): Promise<void> {
  await requestJson(SERVICE, `${API}/repos/${repo.owner}/${repo.name}/actions/runs/${runId}/cancel`, {
    method: 'POST',
    headers: headers(token),
  });
}

/** True when the repository already has a job workflow (the owner's does; a new friend's does not). */
export async function hasStudioWorkflow(token: string, repo: Repo): Promise<boolean> {
  for (const workflow of STUDIO_WORKFLOWS) {
    try {
      await requestJson(SERVICE, `${API}/repos/${repo.owner}/${repo.name}/contents/${workflow.path}`, {
        headers: headers(token),
      });
    } catch (error) {
      if (error instanceof ServiceError && error.status === 404) return false;
      throw error;
    }
  }
  return true;
}

/** Adds the job workflow to a friend's repository. Needs Contents and Workflows write access. */
export async function installStudioWorkflow(token: string, repo: Repo): Promise<void> {
  try {
    for (const workflow of STUDIO_WORKFLOWS) {
      const url = `${API}/repos/${repo.owner}/${repo.name}/contents/${workflow.path}`;
      const existing = await requestJson<{ sha: string }>(SERVICE, url, { headers: headers(token) }).catch(
        () => null,
      );
      if (existing) continue;
      await requestJson(SERVICE, url, {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Add the Recapsom studio',
          content: bytesToBase64(new TextEncoder().encode(workflow.content)),
        }),
      });
    }
  } catch (error) {
    if (error instanceof ServiceError && (error.status === 403 || error.status === 404)) {
      throw new ServiceError(
        SERVICE,
        error.status,
        'To set up a new studio, give the token Contents and Workflows "Read and write" too, then try again.',
      );
    }
    throw error;
  }
}

/** A studio file this app wrote (it runs the shared engine), not one of the owner's own. */
function isStudioFile(content: string): boolean {
  return content.includes('ghcr.io/malvisanochie1/recapsom-engine');
}

/**
 * Brings a friend's studio jobs up to date with this version of the app, adding any that are missing.
 * The owner's own repository runs the engine from source and is never touched. Returns false for it.
 */
export async function syncStudioWorkflows(token: string, repo: Repo): Promise<boolean> {
  const base = `${API}/repos/${repo.owner}/${repo.name}/contents/`;
  const read = (path: string) =>
    requestJson<{ sha: string; content: string }>(SERVICE, base + path, { headers: headers(token) }).catch(
      (error: unknown) => {
        if (error instanceof ServiceError && error.status === 404) return null;
        throw error;
      },
    );
  const decode = (content: string) => utf8ToText(base64ToBytes(content.replace(/\s/g, '')));
  const recap = await read(STUDIO_WORKFLOWS[0].path);
  if (recap && !isStudioFile(decode(recap.content))) return false;
  for (const workflow of STUDIO_WORKFLOWS) {
    const existing = workflow === STUDIO_WORKFLOWS[0] ? recap : await read(workflow.path);
    if (existing) {
      const current = decode(existing.content);
      if (current === workflow.content || !isStudioFile(current)) continue;
    }
    await requestJson(SERVICE, base + workflow.path, {
      method: 'PUT',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: existing ? 'Update the Recapsom studio' : 'Add the Recapsom studio',
        content: bytesToBase64(new TextEncoder().encode(workflow.content)),
        ...(existing ? { sha: existing.sha } : {}),
      }),
    });
  }
  return true;
}

export async function startRerender(
  token: string,
  repo: Repo,
  inputs: { job: string; recap: number },
): Promise<void> {
  await dispatch(token, repo, 'rerender.yml', { job: inputs.job, recap: String(inputs.recap) });
}

/** Has the studio write the posting kit for a recap made before kits existed. */
export async function startKit(
  token: string,
  repo: Repo,
  inputs: { job: string; recap: number },
): Promise<void> {
  await dispatch(token, repo, 'kit.yml', { job: inputs.job, recap: String(inputs.recap) });
}

/**
 * Starts one of the studio's on-request workflows. A studio set up before that workflow existed
 * gets the missing files added first.
 */
export async function startStudioWorkflow(
  token: string,
  repo: Repo,
  file: string,
  inputs: Record<string, string> = {},
): Promise<void> {
  try {
    await dispatch(token, repo, file, inputs);
  } catch (error) {
    if (!(error instanceof ServiceError) || error.status !== 404) throw error;
    await installStudioWorkflow(token, repo);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await dispatch(token, repo, file, inputs);
  }
}

/** Asks the studio for recent movie picks; they arrive in Telegram. */
export function startSuggestions(token: string, repo: Repo): Promise<void> {
  return startStudioWorkflow(token, repo, SUGGEST_WORKFLOW_FILE);
}

/** A studio job that stopped, with the reason it gave, if any. */
export class StudioStepError extends ServiceError {
  constructor(readonly reason: string) {
    super(SERVICE, 500, 'Your studio could not finish this just now. Try again in a few minutes.');
  }
}

async function stopReason(token: string, repo: Repo, runId: number): Promise<string> {
  try {
    const base = `${API}/repos/${repo.owner}/${repo.name}`;
    const { jobs } = await requestJson<{ jobs: { id: number }[] }>(
      SERVICE,
      `${base}/actions/runs/${runId}/jobs`,
      {
        headers: headers(token),
      },
    );
    for (const job of jobs) {
      const notes = await requestJson<{ title?: string; message?: string }[]>(
        SERVICE,
        `${base}/check-runs/${job.id}/annotations`,
        { headers: headers(token) },
      );
      const note = notes.find((item) => item.title === 'recapsom');
      if (note?.message) return note.message.trim();
    }
  } catch {
    // Reading the reason is a bonus; the step still reports that it stopped.
  }
  return '';
}

/**
 * Starts a one-off studio workflow and waits for it to finish (a few minutes at most).
 * Missing studio files are added first. Throws when the run fails.
 */
export async function runStudioWorkflow(
  token: string,
  repo: Repo,
  file: string,
  inputs: Record<string, string> = {},
): Promise<void> {
  const since = Date.now() - 5000;
  await startStudioWorkflow(token, repo, file, inputs);
  const runsUrl = `${API}/repos/${repo.owner}/${repo.name}/actions/workflows/${file}/runs?per_page=3&event=workflow_dispatch`;
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    const { workflow_runs: runs } = await requestJson<{
      workflow_runs: { id: number; status: string; conclusion: string | null; created_at: string }[];
    }>(SERVICE, runsUrl, { headers: headers(token) });
    const run = runs.find((item) => Date.parse(item.created_at) >= since);
    if (!run || run.status !== 'completed') continue;
    if (run.conclusion === 'success') return;
    throw new StudioStepError(await stopReason(token, repo, run.id));
  }
  throw new ServiceError(SERVICE, 504, 'GitHub is slow right now. Try again in a minute.');
}
