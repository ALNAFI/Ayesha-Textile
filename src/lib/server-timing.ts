import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

type TimingEntry = { name: string; ms: number; desc?: string };

const timingStore = new AsyncLocalStorage<TimingEntry[]>();

/**
 * Records a timing for the current request's Server-Timing header. Repeated names add up.
 * Work shared through an in-flight promise is recorded only on the request that started it.
 */
export function addTiming(name: string, ms: number, desc?: string) {
  const entries = timingStore.getStore();
  if (!entries) return;
  const found = entries.find((entry) => entry.name === name);
  if (found) {
    found.ms += ms;
    if (desc) found.desc = desc;
  } else {
    entries.push({ name, ms, desc });
  }
}

/** Runs a route handler and adds a Server-Timing header with a total. */
export async function withServerTiming(run: () => Promise<Response>): Promise<Response> {
  const entries: TimingEntry[] = [];
  const started = performance.now();
  const response = await timingStore.run(entries, run);
  entries.push({ name: "total", ms: performance.now() - started });
  response.headers.set(
    "Server-Timing",
    entries
      .map(
        (entry) =>
          `${entry.name};${entry.desc ? `desc="${entry.desc}";` : ""}dur=${entry.ms.toFixed(1)}`
      )
      .join(", ")
  );
  return response;
}
