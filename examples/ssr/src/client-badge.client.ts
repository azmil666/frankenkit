import 'frankenkit/client-only';

/**
 * Browser-only initialization executed after `hydrateFrankenKit()` completes.
 */
export function markClientHydrated(): void {
  document.documentElement.dataset['frankenkitHydrated'] = 'true';
}
