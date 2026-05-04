import type { ExecutionContext } from "hono";

/**
 * Captures `waitUntil` promises so Vitest can await background webhook work
 * after the HTTP handler returns (audit AUD-2026-05-04 §C2).
 */
export function createWaitUntilHarness(): {
  executionCtx: ExecutionContext;
  drain: () => Promise<void>;
} {
  const pending: Promise<unknown>[] = [];
  return {
    executionCtx: {
      waitUntil(p: Promise<unknown>): void {
        pending.push(p);
      },
      passThroughOnException(): void {
        /* Cloudflare stub */
      },
      props: {},
    },
    async drain(): Promise<void> {
      await Promise.all(pending);
    },
  };
}
