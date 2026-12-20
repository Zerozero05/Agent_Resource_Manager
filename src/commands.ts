import type { Resource } from './resources';
import { SETTINGS_SECTIONS, SETTINGS_SECTION_KEYS, type SettingsSectionKey } from './settings-sections.ts';

export type CommandTarget =
  | { kind: 'skill'; id: string; section: 'docs' | 'files' }
  | { kind: 'tool'; id: string }
  | { kind: 'category'; id: string }
  | { kind: 'resource-action'; id: string; actionId: string; expectedRevision: number }
  | { kind: 'view'; view: 'dashboard' | 'resources' | 'skills' | 'tools' | 'changes' | 'clients' | 'settings' }
  | { kind: 'settings'; section: SettingsSectionKey }
  | { kind: 'create-category' }
  | { kind: 'history' };
export type Command = { id: string; label: string; detail: string; keywords: string; target: CommandTarget; disabledReason?: string };
export type CommandSkill = { id: string; categoryId?: string | null; name: string; displayName?: string; alias?: string; notes?: string; description?: string; localPath?: string | null; repo?: string | null; remotePath?: string | null; version?: string | null };

function capabilityText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const record = value as Record<string, unknown>;
  return ['id', 'name', 'label', 'description'].map(key => typeof record[key] === 'string' ? record[key] : '').join(' ');
}

/** Registered actions open their existing parameter forms; capability declarations are not actions. */
export function buildCommands(skills: readonly CommandSkill[], resources: readonly Resource[], options: {
  readOnly?: boolean; canCreateCategory?: boolean; categories?: readonly { id: string; name: string }[];
  pinned?: readonly string[]; recent?: readonly string[];
} = {}): Command[] {
  const commands: Command[] = [
    ...([['dashboard', '总览', 'Dashboard 仪表盘 收藏 任务'], ['resources', '全部资源', '资源目录 Skills 工具 搜索'], ['skills', '技能库', 'Skills'], ['tools', '工具目录', '资源 CLI MCP 便携程序'], ['changes', '变化', '检查 更新 差异'], ['clients', '客户端', 'Codex Claude Cursor 连接']] as const).map(([view, label, keywords]) => ({ id: `view:${view}`, label: `打开${label}`, detail: '导航', keywords, target: { kind: 'view' as const, view } })),
    ...SETTINGS_SECTION_KEYS.map(section => {
      const { commandLabel, keywords } = SETTINGS_SECTIONS[section];
      return { id: `settings:${section}`, label: commandLabel, detail: '设置', keywords: `设置 ${keywords}`, target: { kind: 'settings' as const, section } };
    }),
    { id: 'history', label: '操作记录', detail: '查看任务及结果，不重新执行', keywords: '任务 历史 进度 结果', target: { kind: 'history' } },
  ];
  if (options.canCreateCategory && !options.readOnly) {
    commands.push({ id: 'create-category', label: '创建分类', detail: '技能库 · 打开分类编辑框', keywords: '新增分类 新建分类 添加分类', target: { kind: 'create-category' } });
  }
  const categories = new Map(options.categories?.map(({ id, name }) => [id, name]));
  for (const [id, label] of categories) {
    commands.push({ id: 'category:' + id, label, detail: '分类 · 浏览技能', keywords: '分类 技能库', target: { kind: 'category', id } });
  }
  for (const skill of skills) {
    const label = skill.alias || skill.displayName || skill.name;
    const keywords = `${categories.get(skill.categoryId || '') || ''} ${skill.name} ${skill.displayName || ''} ${skill.alias || ''} ${skill.notes || ''} ${skill.description || ''} ${skill.repo || ''} ${skill.remotePath || ''} ${skill.localPath || ''} ${skill.version || ''}`;
    commands.push({ id: `skill:${skill.id}:docs`, label, detail: 'Skill · 查看说明', keywords: `${keywords} 说明 docs`, target: { kind: 'skill', id: skill.id, section: 'docs' } });
    commands.push({ id: `skill:${skill.id}:files`, label: `${label} · 文件`, detail: 'Skill · 查看文件', keywords: `${keywords} 文件 files`, target: { kind: 'skill', id: skill.id, section: 'files' } });
  }
  for (const resource of resources) {
    const capabilities = (resource.capabilities || []).map(capabilityText).join(' ');
    commands.push({ id: `tool:${resource.id}`, label: resource.alias || resource.name, detail: `${resource.enabled ? '工具' : '已停用工具'} · 查看详情`, keywords: `${resource.name} ${resource.alias} ${resource.notes} ${resource.kind} ${capabilities} ${resource.rootPath || ''} ${resource.repository || ''} ${resource.version || ''}`, target: { kind: 'tool', id: resource.id } });
    for (const action of resource.actions) {
      commands.push({
        id: `action:${resource.id}:${action.id}`, label: `${action.label} · ${resource.alias || resource.name}`,
        detail: `${action.mode === 'service' ? '服务动作' : '工具动作'} · 打开参数表单，核对后执行`,
        keywords: `${resource.name} ${resource.alias} ${action.id} ${action.label} 动作 调用`,
        target: { kind: 'resource-action', id: resource.id, actionId: action.id, expectedRevision: resource.revision },
        disabledReason: options.readOnly ? '基本模式只读，暂不可调用' : !resource.enabled ? '工具已停用，启用后才能调用' : resource.sceneEligible === false || resource.effectiveEnabled === false ? resource.sceneReason || '当前场景未包含此工具' : undefined,
      });
    }
  }
  const preferred = [...new Set([...(options.pinned || []), ...(options.recent || [])])];
  if (!preferred.length) return commands;
  const rank = new Map(preferred.map((key, index) => [key.startsWith('skill:') ? key + ':docs' : key, index]));
  const first: Command[] = [], rest: Command[] = [];
  for (const command of commands) {
    const index = rank.get(command.id);
    if (index === undefined) rest.push(command);
    else first[index] = command;
  }
  return first.filter(Boolean).concat(rest);
}

const normalizeCommand = (text: string) => text.normalize('NFKC').replaceAll('\\', '/').toLocaleLowerCase();

/** The palette owns this lazy index only while open. Keep exact counts without sorting every match. */
export function createCommandSearch(commands: readonly Command[]) {
  let index: { command: Command; label: string; text: string }[] | undefined;
  return (query: string, limit = commands.length) => {
    const search = normalizeCommand(query.trim());
    if (!search) return { total: commands.length, items: commands.slice(0, limit) };
    const terms = search.split(/\s+/);
    index ??= commands.map(command => ({
      command, label: normalizeCommand(command.label),
      text: normalizeCommand(`${command.label} ${command.detail} ${command.keywords}`),
    }));
    const buckets: Command[][] = [[], [], [], []];
    let total = 0;
    for (const { command, label, text } of index) {
      if (!terms.every(term => text.includes(term))) continue;
      const rank = label === search ? 0 : label.startsWith(search) ? 1 : label.includes(search) ? 2 : 3;
      if (buckets[rank].length < limit) buckets[rank].push(command);
      total++;
    }
    return { total, items: buckets[0].concat(buckets[1], buckets[2], buckets[3]).slice(0, limit) };
  };
}

export function queryCommands(commands: readonly Command[], query: string): Command[] {
  return createCommandSearch(commands)(query).items;
}

export function commandShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'defaultPrevented' | 'repeat'>): boolean {
  return !event.defaultPrevented && !event.repeat && !event.isComposing && event.keyCode !== 229 && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
}

export type ResourceCatalogueState = { resources: readonly Resource[]; loaded: boolean; stale: boolean; loading: boolean; error: string };
export class ResourceCommandCatalogue {
  private state: ResourceCatalogueState = { resources: [], loaded: false, stale: true, loading: false, error: '' };
  private listeners = new Set<() => void>();
  private revision = -1;
  private pendingUpdates: Map<string, Resource> | undefined;
  private pending: Promise<{ resources: Resource[] }> | undefined;
  private pendingRevision = -1;
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<ResourceCatalogueState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  invalidate(revision: number) {
    if (revision <= this.revision) return;
    this.revision = revision;
    if (!this.state.stale) this.publish({ stale: true });
  }
  accept(resource: Resource) {
    const found = this.state.resources.find(item => item.id === resource.id);
    if (found && found.revision > resource.revision) return;
    this.pendingUpdates?.set(resource.id, resource);
    this.publish({ resources: found ? this.state.resources.map(item => item.id === resource.id ? resource : item) : [...this.state.resources, resource] });
  }
  // Navigation can reuse a complete snapshot; explicit refresh always calls read().
  async current(revision: number, load: () => Promise<{ resources: Resource[] }>) {
    this.invalidate(revision);
    if (!this.pending && this.state.loaded && !this.state.stale) return { resources: this.state.resources };
    const startedAt = this.pending ? this.pendingRevision : this.revision;
    const result = await this.read(load);
    // Coalesce a revision that arrived mid-read. Do not poll or retry a failed read.
    if (this.state.stale && startedAt < this.revision) return this.read(load);
    return result;
  }
  read(load: () => Promise<{ resources: Resource[]; unavailableReason?: string }>): Promise<{ resources: Resource[] }> {
    if (this.pending) return this.pending;
    const revision = this.revision;
    const updates = new Map<string, Resource>();
    this.pendingUpdates = updates;
    this.pendingRevision = revision;
    const pending = Promise.resolve().then(load).then(result => {
      if (result.unavailableReason) throw new Error(result.unavailableReason);
      // Keep the complete list, then overlay only writes received during this read.
      // A registration absent from the earlier list is appended, never inferred deleted.
      const hasUpdates = updates.size > 0;
      const remaining = updates;
      const resources = !hasUpdates ? result.resources : result.resources.map(resource => {
        const updated = remaining.get(resource.id);
        remaining.delete(resource.id);
        return updated && updated.revision >= resource.revision ? updated : resource;
      });
      if (remaining.size) resources.push(...remaining.values());
      this.publish({ resources, loaded: true, stale: revision !== this.revision || hasUpdates });
      return { resources: [...this.state.resources] };
    }).catch(error => { this.publish({ error: String(error), stale: true }); throw error; })
      .finally(() => { if (this.pending === pending) { this.pending = undefined; this.pendingUpdates = undefined; this.publish({ loading: false }); } });
    this.pending = pending;
    this.publish({ loading: true, error: '' });
    return pending;
  }
}

// A browser window shares one catalogue across its panes. No timer, network or disk work at import.
export const resourceCommandCatalogue = new ResourceCommandCatalogue();
