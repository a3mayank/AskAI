import { ActionError, type RegisteredAction } from './action.ts';

export interface BusinessModule {
  id: string;
  key: string;
  name: string;
  description: string;
  actions: RegisteredAction[];
}

// Rank action metadata, never execute based on a phrase or business-specific prompt.
const ignored = new Set('a an and are at by do for from her him i in is it me my of on or please that the their them this to with'.split(' '));
const synonyms = new Map([
  ['many', 'count'], ['find', 'search'], ['list', 'search'], ['lookup', 'search'], ['show', 'search'], ['change', 'update'], ['edit', 'update'],
  ['add', 'create'], ['use', 'usage'], ['used', 'usage'], ['perform', 'performance'],
]);
function terms(text: string) {
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(tokens.filter(t => !ignored.has(t)).map(t => {
    if (t.endsWith('ies') && t.length > 4) return t.slice(0, -3) + 'y';
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) return t.slice(0, -1);
    return t;
  }));
}
function scoreWords(text: string, query: Set<string>, weight: number) {
  const words = terms(text);
  let score = 0;
  for (const token of query) {
    if (words.has(token)) score += weight;
    else if (words.has(synonyms.get(token) ?? '')) score += weight * 0.8;
  }
  return score;
}

export class ActionRegistry {
  private readonly modules = new Map<string, BusinessModule>();
  private readonly actions = new Map<string, RegisteredAction>();
  private readonly actionIds = new Map<string, RegisteredAction>();

  register(module: BusinessModule): void {
    if (!/^M\d{2,}$/.test(module.id) || this.modules.has(module.id) || this.listModules().some((entry) => entry.key === module.key)) {
      throw new Error(`Invalid or duplicate module: ${module.id}`);
    }
    const keys = new Set<string>();
    const ids = new Set<string>();
    for (const action of module.actions) {
      if (!action.key.startsWith(`${module.key}.`) || !action.id.startsWith(`${module.id}.`) || !/^M\d{2,}\.A\d{2,}$/.test(action.id)) {
        throw new Error(`Action does not belong to module: ${action.key}`);
      }
      if (this.actions.has(action.key) || this.actionIds.has(action.id) || keys.has(action.key) || ids.has(action.id)) {
        throw new Error(`Duplicate action: ${action.key}`);
      }
      keys.add(action.key);
      ids.add(action.id);
    }
    this.modules.set(module.id, module);
    for (const action of module.actions) {
      this.actions.set(action.key, action);
      this.actionIds.set(action.id, action);
    }
  }

  listModules() {
    return [...this.modules.values()].map(({ actions, ...module }) => ({ ...module, actionCount: actions.length }));
  }

  get(identifier: string): RegisteredAction {
    const action = this.actions.get(identifier) ?? this.actionIds.get(identifier);
    if (!action) throw new ActionError('ACTION_NOT_FOUND', `Unknown action: ${identifier}`);
    return action;
  }

  candidates(query: string, context: string, limit = 10) {
    const catalogSize = this.actions.size;
    const ranked = this.search(query, limit);
    const contextual = context.trim() ? this.search(context, 3) : [];
    const matches = catalogSize <= limit
      ? this.search('', limit)
      : [...ranked.slice(0, limit - contextual.length), ...contextual, ...ranked];
    const seen = new Set<string>();
    const actions = matches.filter((action) => {
      if (seen.has(action.key)) return false;
      seen.add(action.key);
      return true;
    }).slice(0, limit).map((action) => {
      const { $schema, ...inputSchema } = this.get(action.key).inputSchema;
      return { ...action, inputSchema };
    });
    return { catalogSize, actions };
  }

  search(query = '', limit = 10) {
    const queryTerms = terms(query);
    const exact = query.trim().toLowerCase();
    return [...this.actions.values()]
      .map(({ id, key, name, description, risk }) => {
        const [module, operation] = key.split('.');
        const identifier = id.toLowerCase() === exact || key === exact;
        const score = identifier ? 10000 : scoreWords(module!, queryTerms, 6)
          + scoreWords(operation!, queryTerms, 5) + scoreWords(name, queryTerms, 3)
          + scoreWords(description, queryTerms, 1);
        return { action: { id, key, name, description, risk }, score };
      })
      .filter(({ score }) => !query.trim() || score > 0)
      .sort((a, b) => b.score - a.score || a.action.id.localeCompare(b.action.id))
      .slice(0, limit)
      .map(({ action }) => action);
  }
}
