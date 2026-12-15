import { log } from "../config.js";

export const timeoutMessage = "Sorry, I couldn’t finish that request in time.";

export function trackChatRequest(req, res, timeout) {
  const started = performance.now();
  const controller = new AbortController();
  const timings = {};
  const transportReserve = Math.min(250, Math.floor(timeout / 10));
  const budget = timeout - transportReserve;
  let onTimeout = () => {
    if (!res.headersSent) res.status(504).json({ message: timeoutMessage });
  };
  let reason;
  let reported = false;
  const timer = setTimeout(() => {
    reason = "deadline";
    controller.abort(new Error("Chat deadline reached"));
    onTimeout();
  }, budget);
  timer.unref?.();

  const finish = () => {
    if (reported) return;
    reported = true;
    clearTimeout(timer);
    if (!res.writableFinished && !reason) {
      reason = "client_disconnected";
      controller.abort(new Error("Chat client disconnected"));
    }
    log("chat_request_timing", {
      route: req.path, requestId: trace.requestId, status: res.statusCode, reason,
      totalMs: Math.round(performance.now() - started), stages: timings,
    });
  };
  const trace = {
    signal: controller.signal,
    remaining: () => Math.max(0, budget - (performance.now() - started)),
    elapsed: () => Math.round(performance.now() - started),
    setTimeoutHandler: handler => { onTimeout = handler; },
    mark: name => { timings[name] = Math.round(performance.now() - started); },
    async measure(name, work) {
      const stageStarted = performance.now();
      try { return await work(); }
      finally { timings[name] = (timings[name] || 0) + Math.round(performance.now() - stageStarted); }
    },
  };
  res.once("finish", finish);
  res.once("close", finish);
  return trace;
}
