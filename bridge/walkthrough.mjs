import { randomUUID } from "node:crypto";

export const WALKTHROUGH_CONTEXT_KEYS = ["sessionId", "pageInstanceId", "activationEpoch", "contextRevision", "pageUrl", "route", "sequence"];
export function walkthroughContext(state) {
  return { ...Object.fromEntries(WALKTHROUGH_CONTEXT_KEYS.map((key) => [key, state[key]])), walkthroughId: state.walkthrough?.id };
}
export function sameWalkthroughContext(state, context) {
  return Boolean(state.enabled && state.walkthrough?.id && state.walkthrough.id === context.walkthroughId
    && WALKTHROUGH_CONTEXT_KEYS.every((key) => state[key] === context[key]));
}
export function createWalkthroughCommands({ getState, notify, timeoutMs = 10000 }) {
  let pending = null;
  return {
    current() {
      if (!pending || !sameWalkthroughContext(getState(), pending.command.context)) return null;
      return pending.command;
    },
    request(kind, context, issueId = null, options = null) {
      if (pending) throw new Error("Another walkthrough operation is pending. Retry after it finishes.");
      if (!sameWalkthroughContext(getState(), context)) throw new Error("Walkthrough context changed. Read the current state first.");
      return new Promise((resolve, reject) => {
        const command = { id: randomUUID(), kind, context, issueId, options };
        const timer = setTimeout(() => {
          if (pending?.command.id !== command.id) return;
          pending = null; reject(new Error("Browser did not acknowledge the walkthrough operation. Marks were not cleared by the bridge."));
        }, timeoutMs);
        timer.unref?.();
        pending = { command, resolve, reject, timer };
        notify();
      });
    },
    accept(id, sessionId, result) {
      if (!pending || pending.command.id !== id || pending.command.context.sessionId !== sessionId) throw new Error("Walkthrough operation expired or belongs to another session.");
      const current = pending;
      if (!sameWalkthroughContext(getState(), current.command.context)) throw new Error("Walkthrough context changed; marks were kept.");
      clearTimeout(current.timer); pending = null;
      if (result.error) current.reject(new Error(result.error)); else current.resolve(result);
      return current.command;
    },
  };
}
