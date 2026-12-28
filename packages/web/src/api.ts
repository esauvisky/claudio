export class ApiError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`${status}: ${body}`);
  }
}

// The daemon serves the page built with its own protocol, so a page left open over a restart only has to reload. The
// protocol it last reloaded for is kept, read once per page load, so a reload that does not help is not repeated.
const RELOADED_FOR = 'claudio.reloadedFor';
const reloadedFor = sessionStorage.getItem(RELOADED_FOR);

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const daemonProtocol = response.headers.get('x-claudio-protocol');
  // Every answer of the daemon names its protocol, so this one came from the proxy in front of it.
  if (daemonProtocol === null) throw new Error(`The daemon is not answering (${response.status} from the proxy). It may be restarting.`);
  if (daemonProtocol !== __PROTOCOL_HASH__) {
    if (reloadedFor !== daemonProtocol) {
      sessionStorage.setItem(RELOADED_FOR, daemonProtocol);
      window.location.reload();
      return new Promise<T>(() => {});
    }
    throw new Error(
      `The daemon and this page still come from different builds after a reload (protocol ${daemonProtocol}, page ${__PROTOCOL_HASH__}). Run pnpm build and claudio restart on the computer.`,
    );
  }
  if (!response.ok) throw new ApiError(response.status, await response.text());
  return (await response.json()) as T;
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type Upload = {
  path: string;
  name: string;
  mediaType: string;
};

export function uploadFile(sessionId: string, file: File): Promise<Upload> {
  const form = new FormData();
  form.append('file', file);
  return api<Upload>(`/api/uploads?sessionId=${encodeURIComponent(sessionId)}`, { method: 'POST', body: form });
}
