import 'cairn/client-only';

/**
 * Browser-only initialization executed after `hydrateCairn()` completes.
 */
export function markClientHydrated(): void {
  document.documentElement.dataset['cairnHydrated'] = 'true';
}
