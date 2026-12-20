import { changeReason, createLibrarySearch, displayStatus, needsAttention, reviewStatus, type LibraryItem } from './library.ts';
import { createResourceSearch, resourceState, resourceKinds, type Resource } from './resources.ts';
import type { LibraryReading } from './library-reading.ts';

export type ResourceLibraryKind = 'all' | 'skills' | 'tools';
export type ResourceLibraryDraft = {
  query: string; kind: ResourceLibraryKind; category: string; attention: boolean;
  page: number; pageSize: 20 | 50 | 100; refresh: number; reading: LibraryReading | null;
};
export type ResourceLibrarySkill = LibraryItem & { version?: string | null };
export type ResourceLibraryEntry = {
  id: string; resourceId: string; owner: 'skill' | 'tool'; name: string; originalName: string;
  description: string; location: string; local?: string; source?: string; displayName?: string; attention: boolean; comparison?: string; version?: string | null; categoryId?: string | null;
  type: string; status: string; tone: string; statusDetail: string;
};
const collator = new Intl.Collator('zh-Hans', { numeric: true, sensitivity: 'base' });

export function resourceLibraryEntries(skills: readonly ResourceLibrarySkill[], tools: readonly Resource[]): ResourceLibraryEntry[] {
  const skillEntries = skills.map(skill => {
    const status = reviewStatus(skill), attention = needsAttention(skill);
    const source = [skill.repo, skill.remotePath].filter(Boolean).join('/');
    return {
      id: `skill:${skill.id}`, resourceId: skill.id, owner: 'skill' as const,
      name: skill.alias || skill.displayName || skill.name, originalName: skill.name,
      description: skill.description || '', location: skill.localPath || source, local: skill.localPath || '', source,
      displayName: skill.displayName, attention, comparison: displayStatus(skill).detail,
      version: skill.version, categoryId: skill.categoryId, type: 'Skill', status: status.label,
      tone: status.tone, statusDetail: attention ? changeReason(skill) : status.detail,
    };
  });
  const toolEntries = tools.map(resource => {
    const state = resourceState(resource);
    return {
      id: `tool:${resource.id}`, resourceId: resource.id, owner: 'tool' as const,
      name: resource.alias || resource.name, originalName: resource.name, description: resource.notes,
      location: resource.rootPath, local: resource.rootPath, source: resource.repository || '', version: resource.version, type: resource.kind === 'skill' ? 'Skill · 工具登记' : resourceKinds[resource.kind],
      attention: state.attention, status: state.label, tone: state.attention ? 'amber' : 'neutral',
      statusDetail: state.detail,
    };
  });
  return [...skillEntries, ...toolEntries].sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

/** Build one sorted identity index per inventory. Filtering must not change reading order. */
export function createResourceLibrary(skills: readonly ResourceLibrarySkill[], tools: readonly Resource[]) {
  const all = resourceLibraryEntries(skills, tools);
  const byId = new Map(all.map(entry => [entry.id, entry]));
  const findSkills = createLibrarySearch(skills), findTools = createResourceSearch(tools);
  function query(draft: ResourceLibraryDraft) {
    const includeSkills = draft.kind !== 'tools';
    // Skill categories narrow the combined inventory, but never constrain tool-only searches.
    const includeTools = draft.kind === 'tools' || draft.kind === 'all' && draft.category === 'all';
    const text = draft.query.trim();
    if (!text && includeSkills && includeTools && !draft.attention) return all;
    const matchingSkills = includeSkills && (text || draft.category !== 'all')
      ? new Set(findSkills({ query: text, categoryFilter: draft.category }).map(item => item.id)) : null;
    const matchingTools = includeTools && text ? new Set(findTools(text, '').map(item => item.id)) : null;
    return all.filter(entry => (!draft.attention || entry.attention) && (entry.owner === 'skill'
      ? includeSkills && (!matchingSkills || matchingSkills.has(entry.resourceId))
      : includeTools && (!matchingTools || matchingTools.has(entry.resourceId))));
  }
  return { all, byId, query };
}

export function queryResourceLibrary(skills: readonly ResourceLibrarySkill[], tools: readonly Resource[], draft: ResourceLibraryDraft): ResourceLibraryEntry[] {
  return createResourceLibrary(skills, tools).query(draft);
}

export function resourceLibraryDraft(value?: Partial<ResourceLibraryDraft>): ResourceLibraryDraft {
  const page = value?.page ?? 1;
  const refresh = value?.refresh ?? 0;
  return {
    query: typeof value?.query === 'string' ? value.query : '',
    kind: value?.kind === 'skills' || value?.kind === 'tools' ? value.kind : 'all',
    category: value?.kind !== 'tools' && typeof value?.category === 'string' ? value.category : 'all', attention: value?.attention === true,
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: value?.pageSize === 50 || value?.pageSize === 100 ? value.pageSize : 20,
    refresh: Number.isSafeInteger(refresh) ? refresh : 0,
    reading: value?.reading && typeof value.reading.key === 'string' && Array.isArray(value.reading.ids) ? { key: value.reading.key, ids: value.reading.ids.filter(id => typeof id === 'string') } : null,
  };
}
