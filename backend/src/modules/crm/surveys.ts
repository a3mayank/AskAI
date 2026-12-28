import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';

const action = operations('M19', 'surveys');
const id = z.strictObject({ surveyId: name });
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).refine(value => !Object.hasOwn(Object.prototype, value));
const question = z.strictObject({
  key, label: name, type: z.enum(['text', 'rating', 'choice', 'yes_no']),
  required: z.boolean().default(true), options: z.array(name).max(30).default([]),
});
const response = z.union([z.string().trim().min(1).max(3000), z.int().min(1).max(5), z.boolean()]);
const answers = z.record(key, response);
const branch = z.strictObject({ from: key, equals: response, to: key.nullable().describe('Later question key or null to finish') });
const questions = z.array(question).max(40);
const branches = z.array(branch).max(100);
const include = { _count: { select: { responses: true } } };
const definition = z.object({ id: name, name, questions, branches, status: z.enum(['draft', 'published', 'closed']),
  revision: z.int(), updatedAt: z.string(), _count: z.object({ responses: z.int() }) });
type Question = z.output<typeof question>;
type Rule = z.output<typeof branch>;
function valid(q: Question, value: z.output<typeof response>) {
  if (q.type === 'choice') return typeof value === 'string' && q.options.includes(value);
  return typeof value === ({ rating: 'number', yes_no: 'boolean', text: 'string' })[q.type];
}
function validate(items: Question[], rules: Rule[]) {
  check(items.length <= 40 && new Set(items.map(q => q.key)).size === items.length, 'Use up to 40 unique question keys');
  for (const q of items) {
    check(q.type === 'choice' ? q.options.length >= 2 && new Set(q.options).size === q.options.length : !q.options.length,
      'Only choice questions take options and require at least two distinct choices');
  }
  const seen = new Set<string>();
  for (const rule of rules) {
    const index = items.findIndex(q => q.key === rule.from);
    check(index >= 0 && valid(items[index]!, rule.equals), 'Invalid branch question or answer');
    check(rule.to === null || items.findIndex(q => q.key === rule.to) > index, 'Branch to a later question or finish');
    const pair = JSON.stringify([rule.from, rule.equals]);
    check(!seen.has(pair), 'Duplicate branching condition');
    seen.add(pair);
  }
}
async function get(tx: Tx, surveyId: string) {
  const row = requireRecord(await tx.crmSurvey.findUnique({ where: { id: surveyId }, include }), 'Survey not found');
  return { ...row, questions: questions.parse(row.questions), branches: branches.parse(row.branches) };
}
async function edit(tx: Tx, surveyId: string, apply: (row: Awaited<ReturnType<typeof get>>) => void) {
  const row = await get(tx, surveyId);
  check(row.status === 'draft', 'Only drafts can be edited');
  apply(row);
  validate(row.questions, row.branches);
  return tx.crmSurvey.update({ where: { id: surveyId, revision: row.revision }, data: {
    questions: row.questions, branches: row.branches, revision: { increment: 1 },
  }, include });
}
const breakdown = z.object({ key, label: name, answered: z.int(), average: z.number().nullable(),
  counts: z.array(z.object({ value: response, count: z.int() })) });
export const surveysModule: BusinessModule = {
  id: 'M19', key: 'surveys', name: 'Surveys', description: 'Branching questionnaires and simulated feedback from CRM contacts.',
  actions: [
    action(1, 'create', 'Create survey', 'Start a draft. Ratings are integers 1–5. Use stable question keys.',
      z.strictObject({ name, questions: questions.default([]) }), definition, async (tx, input) => {
        validate(input.questions, []);
        return tx.crmSurvey.create({ data: { ...input, branches: [] }, include });
      }),
    action(2, 'get', 'Get survey definition', 'Inspect ordered questions, conditions and status.', id, definition, (tx, data) => get(tx, data.surveyId)),
    action(3, 'list', 'List surveys', 'Search surveys by name and publication status.',
      z.strictObject({ ...page, query: name.optional(), status: definition.shape.status.optional() }),
      z.object({ items: z.array(definition), total: z.int() }), async (tx, { query, status, limit, offset }) => {
        const where = { name: { contains: query }, status };
        return { total: await tx.crmSurvey.count({ where }), items: await tx.crmSurvey.findMany({ where, include,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: offset, take: limit }) };
      }),
    action(4, 'add_question', 'Add survey question', 'Append one draft question. Choices require distinct options.',
      id.extend({ question }), definition, (tx, data) => edit(tx, data.surveyId, row => row.questions.push(data.question))),
    action(5, 'update_question', 'Update survey question', 'Replace the question identified by its existing key. Keep branches valid.',
      id.extend({ question }), definition, (tx, data) => edit(tx, data.surveyId, row => {
        const index = row.questions.findIndex(item => item.key === data.question.key);
        check(index >= 0, 'Unknown question key');
        row.questions[index] = data.question;
      })),
    action(6, 'set_branches', 'Set question branching rules', 'Replace draft rules. A matching answer jumps forward or ends the survey. Otherwise continue in order.',
      id.extend({ branches }), definition, (tx, data) => edit(tx, data.surveyId, row => { row.branches = data.branches; })),
    action(7, 'publish', 'Publish survey', 'Freeze the draft and accept simulated responses.',
      id.extend({ expectedRevision: z.int().positive().optional() }), definition, async (tx, data) => {
        const row = await get(tx, data.surveyId);
        check(row.status === 'draft' && row.questions.length > 0, 'Publish a nonempty draft');
        check(!data.expectedRevision || data.expectedRevision === row.revision, 'Review the latest draft');
        validate(row.questions, row.branches);
        return tx.crmSurvey.update({ where: { id: row.id, revision: row.revision, status: 'draft' }, data: { status: 'published' }, include });
      }),
    action(8, 'close', 'Close survey', 'Stop accepting new responses permanently. Preserve summaries.', id, definition,
      async (tx, data) => {
        check((await get(tx, data.surveyId)).status === 'published', 'Select a published survey');
        return tx.crmSurvey.update({ where: { id: data.surveyId, status: 'published' }, data: { status: 'closed' }, include });
      }, async (tx, data) => {
        const row = await get(tx, data.surveyId);
        check(row.status === 'published', 'Select a published survey');
        return reviewRecord(row, 'Close survey', 'Stop collecting answers for ' + row.name + ' permanently?', 'Close survey', row.name + ' closed.');
      }),
    action(9, 'submit', 'Submit simulated survey response', 'Use the published question keys and a stable requestId. Omit skipped answers.',
      id.extend({ contactId: name, requestId: name, answers }), z.object({ id: name, surveyId: name, contactId: name, requestId: name, answers, createdAt: z.string() }),
      async (tx, input) => {
        const { surveyId, contactId, requestId } = input;
        const row = await get(tx, surveyId);
        const accepted: z.output<typeof answers> = {};
        for (let i = 0; i < row.questions.length;) {
          const q = row.questions[i]!;
          const value = input.answers[q.key];
          if (value === undefined) {
            check(!q.required, 'Missing required answer: ' + q.key);
            i++;
            continue;
          }
          check(valid(q, value), 'Invalid answer: ' + q.key);
          accepted[q.key] = value;
          const jump = row.branches.find(rule => rule.from === q.key && rule.equals === value);
          if (jump?.to === null) break;
          i = jump ? row.questions.findIndex(next => next.key === jump.to) : i + 1;
        }
        check(Object.keys(accepted).length === Object.keys(input.answers).length, 'Unknown or skipped answer');
        const saved = await tx.surveyResponse.findUnique({ where: { surveyId_requestId: { surveyId, requestId } } });
        if (saved) {
          check(saved.contactId === contactId && JSON.stringify(saved.answers) === JSON.stringify(accepted), 'Request ID conflict');
          return saved;
        }
        check(row.status === 'published', 'Survey is not accepting responses');
        await getContact(tx, contactId, true);
        return tx.surveyResponse.create({ data: { surveyId, contactId, requestId, answers: accepted } });
      }),
    action(10, 'summary', 'Get survey response summary', 'Count answers by question, calculate mean ratings and show choice frequencies. Free text is excluded from counts by value.',
      id, z.object({ total: z.int(), items: z.array(breakdown) }), async (tx, data) => {
        const row = await get(tx, data.surveyId);
        const results = await tx.surveyResponse.findMany({ where: data, select: { answers: true } });
        const values = results.map(result => answers.parse(result.answers));
        return { total: values.length, items: row.questions.map(q => {
          const entries = values.flatMap(item => item[q.key] === undefined ? [] : [item[q.key]!]);
          const counts = new Map<z.output<typeof response>, number>();
          if (q.type !== 'text') for (const entry of entries) counts.set(entry, (counts.get(entry) ?? 0) + 1);
          return { key: q.key, label: q.label, answered: entries.length,
            average: q.type === 'rating' && entries.length ? entries.reduce<number>((sum, value) => sum + Number(value), 0) / entries.length : null,
            counts: Array.from(counts, ([value, count]) => ({ value, count })) };
        }) };
      }),
  ],
};
