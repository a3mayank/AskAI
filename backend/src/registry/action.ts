import { z } from 'zod';
import type { Prisma, PrismaClient } from '../database/generated/client.ts';

export type ActionRisk = 'read' | 'write' | 'confirmation_required';

export interface ActionContext {
  db: PrismaClient;
  confirmed?: boolean;
  transaction?: Prisma.TransactionClient;
  requestConfirmation?: (key: string, input: unknown) => Promise<void>;
}

export interface ActionMetadata {
  id: string;
  key: string;
  name: string;
  description: string;
  risk: ActionRisk;
}

export type ActionPreview = {
  title: string;
  description: string;
  records: { id: string; label: string; name: string; [key: string]: Prisma.InputJsonValue | null }[];
  relationshipIds: string[];
  confirmLabel?: string;
  outcome?: string;
};

export interface RegisteredAction extends ActionMetadata {
  preview?: (tx: Prisma.TransactionClient, input: unknown) => Promise<ActionPreview>;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  execute(input: unknown, context: ActionContext): Promise<unknown>;
}

export class ActionError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export function defineAction<Input extends z.ZodType, Output extends z.ZodType>(definition: ActionMetadata & {
  input: Input;
  output: Output;
  preview?: (tx: Prisma.TransactionClient, input: z.output<Input>) => Promise<ActionPreview>;
  handler(input: z.output<Input>, context: ActionContext): Promise<z.input<Output>>;
}): RegisteredAction {
  const { input, output, handler, preview, ...metadata } = definition;
  return {
    ...metadata,
    preview: preview ? (tx, value) => preview(tx, input.parse(value)) : undefined,
    inputSchema: z.toJSONSchema(input, { io: 'input' }),
    outputSchema: z.toJSONSchema(output),
    async execute(rawInput, context) {
      const parsed = input.safeParse(rawInput);
      if (!parsed.success) {
        throw new ActionError('INVALID_INPUT', 'Action parameters are invalid', parsed.error.issues);
      }
      if (metadata.risk === 'confirmation_required' && !context.confirmed) {
        await context.requestConfirmation?.(metadata.key, parsed.data);
        throw new ActionError('CONFIRMATION_REQUIRED', 'This action requires user confirmation');
      }
      const result = output.safeParse(await handler(parsed.data, context));
      if (!result.success) {
        throw new ActionError('INVALID_OUTPUT', 'Action returned an invalid result');
      }
      return result.data;
    },
  };
}
