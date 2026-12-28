export class BackendError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(`Backend request failed (${status})`);
    this.status = status;
    this.body = body;
  }
}

export class BackendClient {
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;

  constructor(baseUrl = process.env.BACKEND_URL ?? `http://127.0.0.1:${process.env.BACKEND_PORT ?? 3000}`, timeoutMs = 30_000) {
    this.baseUrl = new URL(baseUrl);
    this.timeoutMs = timeoutMs;
    if (!['http:', 'https:'].includes(this.baseUrl.protocol)) throw new Error('BACKEND_URL must be an HTTP URL');
  }

  private async request(path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(new URL(path, this.baseUrl), {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json', ...(process.env.ASK_AI_EXECUTION_ID ? { 'X-Ask-AI-Execution': process.env.ASK_AI_EXECUTION_ID } : {}) }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await response.text();
    let data: unknown;
    try { data = JSON.parse(raw); } catch { throw new BackendError(response.status, { message: 'Backend returned an invalid JSON response' }); }
    if (!response.ok || !raw) throw new BackendError(response.status, data);
    return data;
  }

  listModules() { return this.request('/modules'); }

  searchActions(query: string, limit: number) {
    return this.request(`/actions?${new URLSearchParams({ q: query, limit: String(limit) })}`);
  }

  describeAction(identifier: string) { return this.request(`/actions/${encodeURIComponent(identifier)}`); }

  executeAction(identifier: string, input: Record<string, unknown>) {
    return this.request(`/actions/${encodeURIComponent(identifier)}/execute`, { input });
  }
}
