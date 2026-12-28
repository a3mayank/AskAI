import { BackendError } from '../clients/backend.client.ts';

export async function toolResult(operation: () => Promise<unknown>) {
  try {
    const result = await operation();
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  } catch (error) {
    const details = error instanceof BackendError
      ? { status: error.status, error: error.body }
      : { code: 'BACKEND_UNAVAILABLE', message: error instanceof Error ? error.message : 'Unknown backend error' };
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(details) }] };
  }
}
