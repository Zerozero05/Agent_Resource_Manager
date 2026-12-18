type SnapshotClock = { stateRevision?: number; readGeneration?: number | null };

export type SkillReadBase = { skills: unknown[]; skillRowsDigest?: string };

/** A compact reply is relative to the exact read used to request it. */
export async function readWorkspaceSnapshot(
  base: SkillReadBase | undefined, read: (args: Record<string, unknown>) => Promise<unknown>,
) {
  if (!base || base.skills.length < 512) return read({});
  const value = await read({ skillRowsDigest: base.skillRowsDigest ?? '' });
  if (!value || typeof value !== 'object' || !('skillTimes' in value)) return value;
  const { skillTimes, ...state } = value as { skillTimes: unknown; skillRowsDigest?: string };
  if (!base.skillRowsDigest || state.skillRowsDigest !== base.skillRowsDigest ||
      !Array.isArray(skillTimes) || skillTimes.length !== base.skills.length) return read({});
  let skills = base.skills;
  for (let i = 0; i < skillTimes.length; i++) {
    const row = base.skills[i] as { id: string; lastChecked?: string; lastLocalCheckedAt?: string };
    const times = skillTimes[i];
    if (!Array.isArray(times) || times.length !== 3 || typeof times[0] !== 'string' || times[0] !== row?.id ||
        typeof times[1] !== 'string' || typeof times[2] !== 'string') return read({});
    if (times[1] === row.lastChecked && times[2] === row.lastLocalCheckedAt) continue;
    if (skills === base.skills) skills = base.skills.slice();
    skills[i] = { ...row, lastChecked: times[1], lastLocalCheckedAt: times[2] };
  }
  return { ...state, skills };
}

/** Transport generations advance independently of persisted state revisions. */
export function isStaleReadSnapshot(next: SnapshotClock, revision: number, generation?: number) {
  return next.stateRevision !== undefined && next.stateRevision < revision
    || typeof next.readGeneration === 'number' && generation !== undefined && next.readGeneration < generation;
}

// IPC supplies JSON trees. Keep identical parts of consecutive reads shared
// across React's current and previous renders, without caching old revisions.
function reuseJson(before: unknown, after: unknown): unknown {
  if (Object.is(before, after)) return before;
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return after;
  if (Array.isArray(after)) {
    if (!Array.isArray(before) || before.length !== after.length) return after;
    let items: unknown[] | undefined;
    for (let i = 0; i < after.length; i++) {
      const item = reuseJson(before[i], after[i]);
      if (!Object.is(item, before[i])) (items ??= before.slice())[i] = item;
    }
    return items ?? before;
  }
  if (Array.isArray(before)) return after;
  const old = before as Record<string, unknown>, next = after as Record<string, unknown>;
  const keys = Object.keys(next), oldKeys = Object.keys(old);
  if (keys.length !== oldKeys.length || keys.some((key, i) => key !== oldKeys[i])) return after;
  let shared: Record<string, unknown> | undefined;
  for (const key of keys) {
    const value = reuseJson(old[key], next[key]);
    if (!Object.is(value, old[key])) (shared ??= { ...old })[key] = value;
  }
  return shared ?? before;
}

export function reuseSkillRows(previous: unknown, incoming: unknown[]): unknown[] {
  if (!Array.isArray(previous) || previous.length !== incoming.length || previous === incoming) return incoming;
  const rows = incoming.map((row, i) => previous[i]?.id === (row as { id?: string } | null)?.id
    ? reuseJson(previous[i], row) : row);
  return rows.every((row, i) => row === previous[i]) ? previous : rows;
}

export function workspaceSkills(previous: SkillReadBase | undefined, incoming: SkillReadBase) {
  // Matching digests already share every non-clock field after a compact read.
  // Always prefer the incoming times, even if another reply arrived meanwhile.
  if (previous?.skillRowsDigest && previous.skillRowsDigest === incoming.skillRowsDigest) return incoming.skills;
  return reuseSkillRows(previous?.skills, incoming.skills);
}
