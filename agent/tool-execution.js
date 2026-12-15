import { config, log } from "../config.js";
import { ToolLog } from "../memory/models.js";
import { registry } from "../commerce/tools.js";
import { productsOf } from "./planner.js";

function withinTimeout(task, signal) {
  if (signal.aborted) {
    void task.catch(() => {});
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function execute(item, prior, run, budget, signal, emit) {
  const tool = registry[item.tool];
  if (tool.requiresAuth && !run.userId) throw new Error("Sign in to continue");
  const dependencies = item.dependsOn.map(id => prior.get(id)?.value);
  const args = tool.input.parse(JSON.parse(item.args));
  emit("tool.started", { name: item.tool });
  const started = performance.now();
  let cacheHit = false;
  let value;
  let error;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(Math.min(tool.timeout, Math.max(1850, Math.floor(config.timeout * 0.45))))]);
  for (let attempt = 0; attempt <= tool.retries; attempt++) {
    try {
      const local = deadline;
      local.throwIfAborted();
      const work = Promise.resolve(tool.handler(args, { dependencies, dependencyProducts: dependencies.flatMap(productsOf), name: item.tool,
        budget, userId: run.userId, signal: local, onHit: () => { cacheHit = true; } }));
      value = await withinTimeout(work, local);
      local.throwIfAborted();
      value = tool.output.parse(value);
      error = undefined;
      break;
    } catch {
      value = undefined;
      error = "Tool could not complete";
      if (deadline.aborted) break;
    }
  }
  const elapsed = Math.round(performance.now() - started);
  void ToolLog.create({ runId: run.runId, userId: run.userId, name: item.tool, ok: !error, elapsed, cacheHit,
    productIds: productsOf(value).map(row => row._id), expiresAt: new Date(Date.now() + 30 * 86400000) }).catch(() => log("trace_write_failed"));
  emit(error ? "tool.failed" : "tool.completed", { name: item.tool, elapsed });
  return { id: item.id, tool: item.tool, value, error };
}

