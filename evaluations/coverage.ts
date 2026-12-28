import { appendFileSync } from 'node:fs';
import { ActionRegistry } from '../backend/src/registry/action-registry.ts';

// Each Node test worker writes its own evidence after input, handler and output checks.
const register = ActionRegistry.prototype.register;
const seen = new WeakSet<object>();
ActionRegistry.prototype.register = function (module) {
  register.call(this, module);
  for (const action of module.actions) {
    if (seen.has(action)) continue;
    seen.add(action);
    const execute = action.execute;
    action.execute = async function (input, context) {
      const result = await execute.call(this, input, context);
      appendFileSync(process.env.ACTION_REPORT + '/' + process.pid, action.key + '\n');
      return result;
    };
  }
};
