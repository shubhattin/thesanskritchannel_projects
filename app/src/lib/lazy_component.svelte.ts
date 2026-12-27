import { toast } from 'svelte-sonner';

/**
 * A component whose code is fetched on first use (e.g. a dialog, when it is first opened).
 * Render `current` once set; it stays mounted afterwards, so its state survives closing.
 */
export function lazyComponent<C>(importer: () => Promise<{ default: C }>) {
  let current = $state.raw<C>();

  const fetchComponent = async () => {
    current ??= (await importer()).default;
  };

  return {
    get current() {
      return current;
    },
    /** Fetch ahead of a likely click (hover, focus). A failure is left for `load` to report. */
    preload: () => {
      fetchComponent().catch(() => {});
    },
    /** Resolves to whether the component is ready to render. */
    load: async () => {
      try {
        await fetchComponent();
        return true;
      } catch {
        toast.error('Could not load this part of the page. Check your connection and try again.');
        return false;
      }
    }
  };
}
