export async function request<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? `Request failed (${response.status})`);
  return data as T;
}
export async function action<T>(key: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/actions/${key}/execute`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input }), signal });
  return (await request<{ result: T }>(response)).result;
}
