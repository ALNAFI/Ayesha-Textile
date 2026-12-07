import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * false on the server and while hydrating, true after. On a client-side
 * navigation (no hydration) it is true from the first render, so cached
 * data can still show at once.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false
  );
}
