import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';

import { base64ToBytes, bytesToBase64 } from '@/features/github/sealed-box';

type Secrets = Record<string, string>;

const json = (body: unknown, status = 200) => Response.json(body, { status });

function unseal(sealed: Uint8Array, keys: nacl.BoxKeyPair): string {
  const sender = sealed.slice(0, nacl.box.publicKeyLength);
  const nonce = blake2b(new Uint8Array([...sender, ...keys.publicKey]), undefined, nacl.box.nonceLength);
  const opened = nacl.box.open(sealed.slice(sender.length), nonce, sender, keys.secretKey);
  if (!opened) throw new Error('GitHub could not open this secret');
  return new TextDecoder().decode(opened);
}

/**
 * GitHub and Backblaze as the app meets them, with a studio that does what the real one does first: it takes the
 * keys it holds, signs in to storage with them and looks for the recap it was asked to make.
 */
export class StudioWorld {
  /** Storage by name, each opened by one key: "keyID:applicationKey". */
  readonly buckets = new Map<string, { key: string; files: Map<string, string> }>();
  readonly secrets = new Map<string, Secrets>();
  readonly runs: { repo: string; job: string; outcome: 'found' | 'job not found' | 'storage closed' }[] = [];
  refusesSecrets = false;
  private readonly keys = nacl.box.keyPair();

  addStorage(name: string, key: string): void {
    this.buckets.set(name, { key, files: new Map() });
  }

  private readonly github = (path: string, init: RequestInit): Response => {
    const [, repo, rest] = path.match(/^\/repos\/([^/]+\/[^/]+)\/(.*)$/) ?? [];
    if (!repo || rest === undefined) return json({ login: 'person' });
    if (rest === 'actions/secrets/public-key') {
      return json({ key: bytesToBase64(this.keys.publicKey), key_id: '1' });
    }
    if (rest.startsWith('actions/secrets/')) {
      if (this.refusesSecrets) return json({}, 403);
      const { encrypted_value: sealed } = JSON.parse(String(init.body)) as { encrypted_value: string };
      const held = this.secrets.get(repo) ?? {};
      held[rest.split('/').pop() ?? ''] = unseal(base64ToBytes(sealed), this.keys);
      this.secrets.set(repo, held);
      return json({}, 201);
    }
    if (rest === 'actions/workflows/recap.yml/dispatches') {
      const { inputs } = JSON.parse(String(init.body)) as { inputs: { job: string } };
      this.runs.push({ repo, job: inputs.job, outcome: this.look(repo, inputs.job) });
      return new Response(null, { status: 200 });
    }
    return json({ message: 'Not Found' }, 404);
  };

  private look(repo: string, job: string) {
    const held = this.secrets.get(repo) ?? {};
    const bucket = this.buckets.get(held.B2_BUCKET_NAME ?? '');
    if (!bucket || bucket.key !== `${held.B2_KEY_ID}:${held.B2_APP_KEY}`) return 'storage closed';
    return bucket.files.has(`jobs/${job}/job.json`) ? 'found' : 'job not found';
  }

  private readonly backblaze = (url: URL, init: RequestInit): Response => {
    const headers = new Headers(init.headers);
    const auth = headers.get('Authorization') ?? '';
    if (url.pathname.endsWith('/b2_authorize_account')) {
      const key = atob(auth.replace('Basic ', ''));
      const storageApi = {
        apiUrl: 'https://api.backblazeb2.test',
        downloadUrl: 'https://files.backblazeb2.test',
      };
      return json({ accountId: 'account', authorizationToken: key, apiInfo: { storageApi } });
    }
    const body = () => JSON.parse(String(init.body)) as Record<string, string>;
    if (url.pathname.endsWith('/b2_list_buckets')) {
      const name = body().bucketName ?? '';
      const isMine = this.buckets.get(name)?.key === auth;
      return json({ buckets: isMine ? [{ bucketId: name, bucketName: name }] : [] });
    }
    if (url.pathname.endsWith('/b2_get_upload_url')) {
      const uploadUrl = `https://up.backblazeb2.test/upload/${body().bucketId}`;
      return json({ uploadUrl, authorizationToken: auth });
    }
    const [, kind, name = '', ...file] = url.pathname.split('/').map(decodeURIComponent);
    const files = this.buckets.get(name)?.files;
    if (kind === 'upload') {
      files?.set(decodeURIComponent(headers.get('X-Bz-File-Name') ?? ''), String(init.body));
      return json({});
    }
    const content = files?.get(file.join('/'));
    return content === undefined ? json({}, 404) : new Response(content);
  };

  readonly fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    if (url.hostname === 'api.github.com') return this.github(url.pathname, init);
    if (/backblazeb2\.(com|test)$/.test(url.hostname)) return this.backblaze(url, init);
    throw new Error(`unexpected request to ${url.hostname}`);
  };
}
