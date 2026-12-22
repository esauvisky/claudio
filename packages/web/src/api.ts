export class ApiError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`${status}: ${body}`);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const daemonProtocol = response.headers.get('x-claudio-protocol');
  if (daemonProtocol !== __PROTOCOL_HASH__) {
    throw new Error(
      `The daemon and this page come from different builds (protocol ${daemonProtocol}, page ${__PROTOCOL_HASH__}). Run claudio restart on the computer if it was not restarted after the last build, otherwise reload the page.`,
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
