export type ClientSkill = { id: string; name: string; displayName?: string; alias?: string; localPath?: string | null; readOnly?: boolean };
export type ClientUsageConfirmation = { client: string; confirmedAt: string; contentFingerprint: string };
export type ClientConnection = {
  id: string; skillId: string; client: string; path: string; target: string;
  origin?: string; kind?: string; health?: string; error?: string; linked?: boolean; verified?: boolean; checkedAt?: string;
  autoRepairable?: boolean; repairReason?: string;
  usageConfirmation?: ClientUsageConfirmation; usageStatus?: 'current' | 'stale' | 'unconfirmed' | 'unavailable';
};
export type ClientConnectDraft = { query: string; selectedIds: string[]; anchorId?: string; results?: ConnectionResult[]; batchClient?: string; resultSelectionApplied?: true };
export type ClientManagementMode = 'disconnect' | 'stop';
export const CLIENT_MANAGEMENT_COPY = {
  disconnect: { label: '断开连接', description: '仅解除客户端目录链接，Skill 原文件保留在原目录。' },
  stop: { label: '忽略此连接，客户端继续可用', description: '只从管理器中忽略此连接，不移除客户端入口或 Skill 原文件。' },
} as const;
export type ConnectionResult = { id: string; label: string; success?: boolean; error?: string };
export function clientConnectionResultStatus(result: ConnectionResult): 'failed' | 'succeeded' | 'unknown' {
  if (result.error || result.success === false) return 'failed';
  return result.success === true ? 'succeeded' : 'unknown';
}
export function clientConnectionResultText(result: ConnectionResult, mode?: 'connect' | ClientManagementMode): string {
  if (result.error) return result.error;
  const status = clientConnectionResultStatus(result);
  if (status === 'failed') return '操作未完成';
  if (status === 'unknown') return '结果待核对';
  switch (mode) {
    case 'connect': return '连接成功';
    case 'disconnect': return '已断开';
    case 'stop': return '已停止管理';
    default: return '已完成';
  }
}
export type ClientBatchCompletion = { taskId: string; client: string; results: ConnectionResult[] };
export const CLIENT_OPTIONS = [{ id: 'codex', name: 'Codex', folder: '~/.agents/skills' }, { id: 'claude', name: 'Claude Code', folder: '~/.claude/skills' }, { id: 'cursor', name: 'Cursor', folder: '~/.cursor/skills' }];
export const clientSkillName = (skill?: ClientSkill) => skill?.alias || skill?.displayName || skill?.name || '已移除的 Skill';

export type SkillClientEntry = { client: string; ready: number; attention: number };
// An in-place client directory can be healthy without a directory link.
export const clientEntryReady = (connection: ClientConnection, skill?: ClientSkill) =>
  connection.health === 'ready' && !clientTargetNeedsCheck(connection, skill);
const clientOrder = new Map(CLIENT_OPTIONS.map((client, index) => [client.id, index]));
export function indexSkillClients(connections: readonly ClientConnection[], skillsById?: ReadonlyMap<string, ClientSkill>): Map<string, SkillClientEntry[]> {
  const index = new Map<string, SkillClientEntry[]>();
  for (const connection of connections) {
    let entries = index.get(connection.skillId);
    if (!entries) { entries = []; index.set(connection.skillId, entries); }
    let entry = entries.find(item => item.client === connection.client);
    if (!entry) { entry = { client: connection.client, ready: 0, attention: 0 }; entries.push(entry); }
    if (clientEntryReady(connection, skillsById?.get(connection.skillId))) entry.ready++;
    else entry.attention++;
  }
  for (const entries of index.values()) {
    if (entries.length > 1) entries.sort((left, right) =>
      (clientOrder.get(left.client) ?? CLIENT_OPTIONS.length) - (clientOrder.get(right.client) ?? CLIENT_OPTIONS.length) || left.client.localeCompare(right.client));
  }
  return index;
}

const pathIdentity = (value: string) => {
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(value);
  const normalized = value.replace(/^\\\\\?\\UNC\\/i, '//').replace(/^\\\\\?\\/, '').replaceAll('\\', '/').replace(/\/+$/, '');
  return windows ? normalized.toLocaleLowerCase() : normalized;
};
export function clientTargetNeedsCheck(connection: ClientConnection, skill?: ClientSkill): boolean {
  return connection.health === 'ready' && connection.kind === 'link' && !!skill?.localPath && !!connection.target
    && pathIdentity(skill.localPath) !== pathIdentity(connection.target);
}
export function sameReadyClientConnection(skill: ClientSkill, connection: ClientConnection, client: string): boolean {
  return connection.client === client && connection.skillId === skill.id && clientEntryReady(connection) && connection.linked !== false
    && !!skill.localPath && !!connection.target && pathIdentity(skill.localPath) === pathIdentity(connection.target);
}
export function filterClientChoices(skills: readonly ClientSkill[], query: string) {
  const search = query.trim().toLocaleLowerCase().replaceAll('\\', '/');
  if (!search) return skills;
  return skills.filter(skill => [skill.alias, skill.displayName, skill.name, skill.localPath]
    .filter(Boolean).join(' ').toLocaleLowerCase().replaceAll('\\', '/').includes(search));
}
export function clientConnectChoices(skills: readonly ClientSkill[], connections: readonly ClientConnection[], client: string, query = '') {
  const bySkill = new Map<string, ClientConnection[]>();
  for (const connection of connections) {
    if (connection.client !== client) continue;
    const group = bySkill.get(connection.skillId);
    if (group) group.push(connection);
    else bySkill.set(connection.skillId, [connection]);
  }
  const available = skills.filter(skill => skill.localPath && !skill.readOnly &&
    !bySkill.get(skill.id)?.some(connection => sameReadyClientConnection(skill, connection, client)));
  return filterClientChoices(available, query);
}
export function clientConnectionRows(skills: readonly ClientSkill[], connections: readonly ClientConnection[], client: string, query: string, abnormal: boolean, skillId?: string): ClientConnection[] {
  const search = query.trim().toLocaleLowerCase().replaceAll('\\', '/');
  const skillsById = search || abnormal ? new Map(skills.map(skill => [skill.id, skill])) : undefined;
  return connections.filter(connection => {
    if (connection.client !== client || (skillId && connection.skillId !== skillId)) return false;
    const skill = skillsById?.get(connection.skillId);
    return (!abnormal || !clientEntryReady(connection, skill))
      && (!search || [clientSkillName(skill), skill?.displayName, skill?.name, skill?.localPath, connection.target, connection.path]
        .filter(Boolean).join(' ').toLocaleLowerCase().replaceAll('\\', '/').includes(search));
  });
}
export function clientSelectionRange(selected: readonly string[], filteredIds: readonly string[], anchorId: string | undefined, targetId: string, checked: boolean, shift: boolean): string[] {
  const start = anchorId ? filteredIds.indexOf(anchorId) : -1, end = filteredIds.indexOf(targetId);
  const affected = shift && start >= 0 && end >= 0 ? filteredIds.slice(Math.min(start, end), Math.max(start, end) + 1) : [targetId];
  const next = new Set(selected);
  for (const id of affected) { if (checked) next.add(id); else next.delete(id); }
  return [...next];
}
export function selectFilteredClientItems(selected: readonly string[], filteredIds: readonly string[]): string[] { return [...new Set([...selected, ...filteredIds])]; }
export function clientConnectDraft(value: unknown): ClientConnectDraft {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const results = Array.isArray(raw.results) ? raw.results.filter((item): item is ConnectionResult => !!item && typeof item === 'object' && typeof item.id === 'string' && typeof item.label === 'string').map(item => ({ id: item.id, label: item.label, ...(typeof item.success === 'boolean' ? { success: item.success } : {}), ...(typeof item.error === 'string' ? { error: item.error } : {}) })) : undefined;
  return { query: typeof raw.query === 'string' ? raw.query : '', selectedIds: Array.isArray(raw.selectedIds) ? [...new Set(raw.selectedIds.filter((id): id is string => typeof id === 'string' && !!id))] : [], ...(typeof raw.anchorId === 'string' && raw.anchorId ? { anchorId: raw.anchorId } : {}), ...(results ? { results } : {}), ...(typeof raw.batchClient === 'string' ? { batchClient: raw.batchClient } : {}), ...(raw.resultSelectionApplied === true ? { resultSelectionApplied: true } : {}) };
}
export function clientUsageText(connection: ClientConnection, targetNeedsCheck = false): string {
  if (!connection.usageConfirmation) return '未记录使用';
  if (targetNeedsCheck) return '使用记录待核对';
  if (connection.usageStatus === 'current') return '已记录使用';
  if (connection.usageStatus === 'stale') return '使用记录已过期';
  return '使用记录待核对';
}
export function completedClientBatchDraft(draft: ClientConnectDraft, client: string, batch: Pick<ClientBatchCompletion, 'client' | 'results'>): ClientConnectDraft | undefined {
  if (batch.client !== client) return undefined;
  const deselected = new Set(batch.results.filter(item => clientConnectionResultStatus(item) !== 'failed').map(item => item.id));
  return { ...draft, selectedIds: draft.selectedIds.filter(id => !deselected.has(id)), results: batch.results, batchClient: client, resultSelectionApplied: true };
}
export function clientSelectionShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing?: boolean; defaultPrevented?: boolean }, editable = false): 'all' | undefined {
  return !editable && !event.defaultPrevented && !event.isComposing && event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'a' ? 'all' : undefined;
}
