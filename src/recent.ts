// Only opaque resource keys are shared across panes in this window.
// Neither a path nor the user's search terms go into the database.
let entries: readonly string[] = [];
const watchers = new Set<() => void>();

export const recentResources = {
  snapshot: () => entries,
  subscribe(notify: () => void) {
    watchers.add(notify);
    return () => { watchers.delete(notify); };
  },
  open(kind: 'skill' | 'tool', id: string) {
    const key = kind + ':' + id;
    if (!id || entries[0] === key) return;
    entries = [key, ...entries.filter(item => item !== key)].slice(0, 8);
    watchers.forEach(notify => notify());
  },
  clear() {
    entries = [];
    watchers.forEach(notify => notify());
  },
};
