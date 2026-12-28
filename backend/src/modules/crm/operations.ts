import { z } from 'zod';
import { ActionError, defineAction, type ActionPreview } from '../../registry/action.ts';
import type { Prisma } from '../../database/generated/client.ts';
import { companyTransaction } from './companies/company.service.ts';

export type Tx = Prisma.TransactionClient;
export const name = z.string().trim().min(1).max(200);
export const page = { offset: z.int().min(0).default(0), limit: z.int().min(1).max(100).default(20) };
export const date = z.iso.datetime({ offset: true });
export const owner = { select: { name: true, email: true } };
export function requireRecord<T>(row: T | null, message: string): T {
  if (!row) throw new ActionError('RECORD_NOT_FOUND', message);
  return row;
}
export function check(valid: boolean, message: string): asserts valid {
  if (!valid) throw new ActionError('INVALID_INPUT', message);
}

export function operations(moduleId: string, prefix: string) {
  return function action<I extends z.ZodType, O extends z.ZodType>(
    number: number, key: string, title: string, description: string, input: I, output: O,
    run: (tx: Tx, data: z.output<I>) => Promise<unknown>,
    review?: (tx: Tx, data: z.output<I>) => Promise<ActionPreview>,
  ) {
    return defineAction({
      id: moduleId + '.A' + String(number).padStart(2, '0'), key: prefix + '.' + key,
      name: title, description, input, output, preview: review,
      risk: review ? 'confirmation_required' : ['get', 'progress', 'access', 'requests', 'sla', 'permissions', 'audit', 'workload', 'run', 'compare', 'balance', 'calculate', 'metrics', 'references', 'availability', 'overdue', 'failure', 'get_request', 'find_slots', 'check_conflicts', 'search', 'list', 'history', 'summary', 'submissions', 'test', 'list_records', 'usage', 'summarize', 'unanswered', 'status', 'preview', 'validate', 'render', 'count', 'performance', 'export'].includes(key) ? 'read' : 'write',
      async handler(data, { db, transaction }) {
        return companyTransaction(transaction ?? db, async tx => {
          const result = await run(tx, data);
          // Normalize Prisma dates and decimal amounts before validating the wire format.
          const wire: z.input<O> = JSON.parse(JSON.stringify(result));
          output.parse(wire);
          return wire;
        });
      },
    });
  };
}

export function reviewRecord(row: { id: string; name: string; updatedAt: Date }, title: string,
  description: string, confirmLabel: string, outcome: string, relationshipIds: string[] = []) {
  return {
    title, description, confirmLabel, outcome, relationshipIds,
    records: [{ id: row.id, name: row.name, updatedAt: row.updatedAt.toISOString(), label: title }],
  };
}
