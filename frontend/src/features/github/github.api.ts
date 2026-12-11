import { requestJson } from '@/lib/http';

import { sealForGitHub } from './sealed-box';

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

export async function startRecapJob(
  token: string,
  repo: Repo,
  inputs: { job: string; recaps: number; minutes: number },
): Promise<void> {
  await requestJson(
    SERVICE,
    `${API}/repos/${repo.owner}/${repo.name}/actions/workflows/recap.yml/dispatches`,
    {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: 'main',
        inputs: { job: inputs.job, recaps: String(inputs.recaps), minutes: String(inputs.minutes) },
      }),
    },
  );
}
