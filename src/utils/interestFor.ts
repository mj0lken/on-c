let interestForPromise: Promise<unknown> | null = null;

/**
 * Lazily loads the `interestfor` polyfill at most once when native support is absent.
 * Called only when components that render `[interestfor]` hints mount.
 */
export function ensureInterestForPolyfill(): Promise<unknown> {
  if (
    typeof HTMLButtonElement === 'undefined' ||
    'interestForElement' in HTMLButtonElement.prototype
  ) {
    return Promise.resolve();
  }
  if (!interestForPromise) {
    interestForPromise = import('interestfor').catch(() => {
      interestForPromise = null;
    });
  }
  return interestForPromise;
}
