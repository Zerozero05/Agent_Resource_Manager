import type { RemovalHistoryRecord } from './RemovalHistory';

export type ResourceKind = 'skill' | 'portable' | 'cli' | 'mcp';
export type ResourceParameter = { name: string; label: string; kind: 'text' | 'choice' | 'integer'; required?: boolean; maxLength?: number; choices?: string[]; min?: number; max?: number; templateAllowed?: boolean; sensitive?: boolean };
export function sensitiveResourceParameter(parameter: ResourceParameter): boolean {
  const name = parameter.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return parameter.sensitive === true || name === 'pwd' || ['password', 'passwd', 'passphrase', 'token', 'cookie', 'secret', 'auth', 'credential', 'apikey', 'privatekey', 'accesskey', 'sessionkey'].some(part => name.includes(part));
}
export function templateParameterAllowed(parameter: ResourceParameter): boolean { return parameter.templateAllowed === true && !sensitiveResourceParameter(parameter); }
export type ResourceActionDefinition = { id: string; label: string; mode: 'task' | 'service'; executable: string; workingDirectory: string; args: ({ type: 'literal'; value: string } | { type: 'parameter'; name: string })[]; parameters: ResourceParameter[]; timeoutSeconds?: number; cancellable?: boolean };
export type ResourceCapability = { id: string; label: string; status: string; verifiedAt?: string | null; reason?: string };
export type ResourceRun = { runId: string; resourceId: string; actionId: string; pid: number; mode: 'task' | 'service'; status: string; startedAt: string; finishedAt?: string | null; exitCode?: number | null; cancellable?: boolean; protocolSession?: boolean };
export type ResourceRunResult = { run: ResourceRun; stdout?: string; stderr?: string; outputTruncated?: boolean; capabilityEvidenceWarning?: string };
export function mergeResourceRuns(previous: readonly ResourceRun[], incoming: readonly ResourceRun[]): ResourceRun[] {
  const byId = new Map(previous.map(run => [run.runId, run]));
  for (const run of incoming) {
    const current = byId.get(run.runId);
    if (current && current.status !== 'running' && run.status === 'running') continue;
    if (current?.finishedAt && run.finishedAt && current.finishedAt > run.finishedAt) continue;
    byId.set(run.runId, run);
  }
  const all = [...byId.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return [...all.filter(run => run.status === 'running'), ...all.filter(run => run.status !== 'running').slice(0, 30)];
}
export type Resource = {
  id: string; name: string; kind: ResourceKind; rootPath: string;
  repository?: string | null; version?: string | null; alias: string; notes: string;
  enabled: boolean; ownership: 'external' | 'managed'; revision: number;
  sceneEligible?: boolean; sceneReason?: string; effectiveEnabled?: boolean;
  managementScope: string; actions: ResourceActionDefinition[]; capabilities: ResourceCapability[];
  installation?: { runtimePackage?: { recipe: 'agentReachWheelV1' | 'edgeMcpNpmV1' } | null; removalState?: RemovalHistoryRecord | null } | null;
  createdAt: string; updatedAt: string;
};
export const resourceKinds: Record<ResourceKind, string> = {
  skill: 'Skill', portable: '便携程序', cli: '命令行工具', mcp: 'MCP 服务',
};

export function resourceInvocationAvailable(resource: Resource): boolean {
  return resource.enabled && resource.sceneEligible !== false && resource.effectiveEnabled !== false;
}

export function resourceState(resource: Resource) {
  const problem = resource.capabilities.find(capability => ['failed', 'unavailable', 'needs_login'].includes(capability.status));
  const attention = resource.enabled && !!problem;
  const problemDetail = problem && (problem.reason || `${problem.label}${problem.status === 'needs_login' ? '需要登录' : '需要核对'}`);
  if (!resource.enabled) return { label: '已停用', entry: '管理入口已停用', tone: 'off', detail: '已停用', attention };
  if (!resourceInvocationAvailable(resource)) {
    const detail = [resource.sceneReason || '当前场景未包含此工具', problemDetail].filter(Boolean).join(' · ');
    return { label: '场景未启用', entry: '场景未启用', tone: attention ? 'warning' : 'off', detail, attention };
  }
  if (problem) return {
    label: '能力需处理', entry: problem.status === 'needs_login' ? '需要登录' : '能力需处理', tone: 'warning',
    detail: problemDetail!, attention,
  };
  return { label: '已登记', entry: '管理入口已启用', tone: 'ready', detail: '已登记', attention };
}

// Only index tools that are searched. Each catalogue snapshot owns its cache.
export function createResourceSearch(resources: readonly Resource[]) {
  const texts = new Map<Resource, string>();
  return (query: string, kind: string) => {
    const terms = query.normalize('NFKC').replaceAll('\\', '/').toLocaleLowerCase().match(/\S+/g);
    return resources.filter(resource => {
      if (kind && resource.kind !== kind) return false;
      if (!terms) return true;
      let text = texts.get(resource);
      if (text === undefined) {
        text = [resource.name, resource.alias, resource.notes, resource.repository, resource.rootPath, resource.version,
          resourceKinds[resource.kind], ...resource.actions.map(action => action.label), ...resource.capabilities.map(capability => capability.label)]
          .filter(Boolean).join(' ').normalize('NFKC').replaceAll('\\', '/').toLocaleLowerCase();
        texts.set(resource, text);
      }
      return terms.every(term => text.includes(term));
    });
  };
}

export function queryResources(resources: readonly Resource[], query: string, kind: string): Resource[] {
  return createResourceSearch(resources)(query, kind);
}

// Refreshing metadata does not move the user's current row underneath the pointer.
export function preserveResourceOrder(previous: readonly Resource[], incoming: readonly Resource[]): Resource[] {
  const byId = new Map(incoming.map(item => [item.id, item]));
  const retained: Resource[] = [];
  for (const item of previous) {
    const replacement = byId.get(item.id);
    if (replacement) { retained.push(replacement); byId.delete(item.id); }
  }
  return [...retained, ...byId.values()];
}

export function repositoryHref(repository?: string | null): string | null {
  if (!repository) return null;
  try {
    const url = new URL(repository);
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password && !url.port ? url.href : null;
  } catch { return null; }
}
