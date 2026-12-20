import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Box, ChevronDown, ChevronRight, Layers3, Search, SlidersHorizontal } from 'lucide-react';
import { categoryColors, type Category } from './categories';
import { CategoryChip } from './CategoryColor';
import { paginateLibrary } from './library';
import { reconcileLibraryReading } from './library-reading';
import { LibraryReadingBoundary } from './LibraryReadingBoundary';
import type { ResourceCatalogueState } from './commands';
import type { SavedView } from './management-data';
import { createResourceLibrary, resourceLibraryDraft, type ResourceLibraryDraft, type ResourceLibraryEntry, type ResourceLibraryKind, type ResourceLibrarySkill } from './resource-library';
import { CLIENT_OPTIONS, type SkillClientEntry } from './client-selection';
import { ResourcePagination } from './ResourcePagination';
import './resource-library.css';

type Props = {
  skills: readonly ResourceLibrarySkill[]; tools: ResourceCatalogueState; categories: readonly Category[];
  ready: boolean; initialDraft?: ResourceLibraryDraft; onDraft: (draft: ResourceLibraryDraft) => void;
  onAdd?: () => void;
  onOpen: (entry: ResourceLibraryEntry) => void; onRetry: () => void;
  clients?: ReadonlyMap<string, SkillClientEntry[]>; onClient?: (client: string, skillId: string) => void;
  savedViews: readonly SavedView[]; onSavedView: (id: string) => void;
  paneRoot: RefObject<HTMLElement | null>;
};

export function ResourceLibrary({ skills, tools, categories, ready, initialDraft, onDraft, onOpen, onAdd, onRetry, clients, onClient, savedViews, onSavedView, paneRoot }: Props) {
  const [draft, setDraft] = useState(() => resourceLibraryDraft(initialDraft));
  const readingRef = useRef(draft.reading);
  const searchId = useId();
  const [expanded, setExpanded] = useState(false);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const library = useMemo(() => createResourceLibrary(skills, tools.resources), [skills, tools.resources]);
  const candidates = useMemo(() => library.query(draft), [library, draft.query, draft.kind, draft.category, draft.attention]);
  const key = JSON.stringify([draft.query, draft.kind, draft.category, draft.attention, draft.refresh]);
  const reading = useMemo(() => reconcileLibraryReading(readingRef.current, library.byId, candidates.map(item => item.id), key), [library, candidates, key]);
  const page = paginateLibrary(reading.ids, draft.page, draft.pageSize);
  const items = page.items.map(id => library.byId.get(id)!);
  const byCategory = useMemo(() => new Map(categories.map(category => [category.id, category])), [categories]);
  const colors = useMemo(() => categoryColors(categories), [categories]);
  useLayoutEffect(() => {
    readingRef.current = reading;
    onDraft({ ...draft, page: page.page, reading: { key: reading.key, ids: reading.ids } });
    if (draft.page !== page.page) setDraft(previous => ({ ...previous, page: page.page }));
  }, [draft, reading, page.page, onDraft]);
  const patch = (value: Partial<ResourceLibraryDraft>) => setDraft(previous => ({ ...previous, page: 1, ...value }));
  const incomplete = !ready || !tools.loaded || tools.stale;
  const active = draft.category !== 'all' || draft.attention;
  const filtered = active || !!draft.query || draft.kind !== 'all';
  const showControls = !!library.all.length || !!filtered || incomplete || !!tools.error;
  const clear = () => patch({ query: '', category: 'all', attention: false, kind: 'all' });

  return <section className="library-panel unified-library" aria-label="全部资源">
    {showControls && <div className="unified-toolbar" onKeyDown={event => {
      if (event.key !== 'Escape' || !expanded || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.stopPropagation();
      setExpanded(false);
      filterToggle.current?.focus();
    }}>
      <label className="unified-search" htmlFor={searchId}><Search size={18} aria-hidden="true" /><input id={searchId} aria-label="搜索全部资源" value={draft.query} onChange={event => patch({ query: event.target.value })} placeholder="搜索名称、别名、路径或用途" /></label>
      <div className="option-strip">
      <div className="unified-types" role="group" aria-label="资源类型">{([['all', '全部'], ['skills', 'Skills'], ['tools', '工具']] as const).map(([kind, label]) => <button type="button" key={kind} aria-pressed={(draft.category === 'all' ? draft.kind : 'skills') === kind} onClick={() => patch({ kind: kind as ResourceLibraryKind, category: kind === 'skills' ? draft.category : 'all' })}>{label}</button>)}</div>
        <button ref={filterToggle} type="button" className="button option-toggle" aria-expanded={expanded} aria-controls={searchId + '-options'}
          onClick={() => setExpanded(value => !value)}><SlidersHorizontal size={16} />筛选<ChevronDown size={13} /></button>
      </div>
      <div id={searchId + '-options'} className="unified-filters" hidden={!expanded}>
        {draft.kind !== 'tools' && <label>Skill 分类<select aria-label="筛选Skill分类" value={draft.category} onChange={event => patch({ category: event.target.value })}><option value="all">全部分类</option><option value="favorites">收藏</option><option value="uncategorized">未分类</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>}
        <label className="unified-attention"><input type="checkbox" checked={draft.attention} onChange={event => patch({ attention: event.target.checked })} />需要处理</label>
        {savedViews.length > 0 && <label>常用筛选<select aria-label="打开常用筛选" value="" onChange={event => onSavedView(event.target.value)}><option value="" disabled>选择已保存视图</option>{savedViews.map(view => <option key={view.id} value={view.id}>{view.name} · {view.view === 'skills' ? 'Skills' : '工具'}</option>)}</select></label>}
      </div>
      <div className="unified-filters unified-results">
        {!expanded && draft.category !== 'all' && <span className="unified-filter-text">
          {draft.category === 'favorites' ? '收藏' : draft.category === 'uncategorized' ? '未分类' : byCategory.get(draft.category)?.name || '分类已移除'}
        </span>}
        {!expanded && draft.attention && <span className="unified-filter-text">需要处理</span>}
        {filtered && <button className="text-button" type="button" onClick={clear}>清除筛选</button>}
        <div className="unified-summary" role="status"><span>{page.total} 项{incomplete ? '已读取结果' : '结果'}</span>{tools.loading ? <span>正在读取工具…</span> : tools.error ? <span className="error-text">工具读取失败 <button type="button" onClick={onRetry}>重试</button></span> : tools.stale && tools.loaded ? <span>工具显示上次读取结果 <button type="button" onClick={onRetry}>刷新</button></span> : null}{reading.pending && <button type="button" onClick={() => patch({ refresh: draft.refresh + 1 })}>更新筛选结果</button>}</div>
      </div>
    </div>}
    {tools.error && <details className="unified-error"><summary>查看读取失败原因</summary><p>{tools.error}</p></details>}
    <LibraryReadingBoundary root={paneRoot} scope={`resources:${key}:${page.page}:${draft.pageSize}`} items={items}>
      <ul className="unified-list">{items.map(entry => <li data-owner={entry.owner} key={entry.id} data-skill-id={entry.id} className="unified-row">
        <span className="unified-symbol" aria-hidden="true">{entry.owner === 'skill' ? <Box size={20} /> : <Layers3 size={20} />}</span>
        <div className="unified-name">
          <button type="button" onClick={() => onOpen(entry)} title={entry.name}>{entry.name}<ChevronRight size={14} aria-hidden="true" /></button>
          {entry.description && <p title={entry.description}>{entry.description}</p>}
          <SourceInfo entry={entry} clients={entry.owner === 'skill' ? clients?.get(entry.resourceId) : undefined} onClient={onClient} />
        </div>
        <div className="unified-meta">{entry.owner === 'skill' && <CategoryChip category={byCategory.get(entry.categoryId || '')} color={colors.get(entry.categoryId || '')} />}<span className={`badge ${entry.tone}`} title={entry.statusDetail}>{entry.status}</span><span className="unified-version" title={entry.version || '版本尚未核实'}>{entry.version || '版本未知'}</span></div>
      </li>)}</ul>
    </LibraryReadingBoundary>
    {!page.items.length && <div className="unified-empty"><Box size={24} /><strong>{!ready || tools.loading || !tools.loaded && !tools.error ? '正在读取资源' : tools.error ? '已读取范围内没有匹配资源' : library.all.length ? '没有匹配的资源' : '尚未登记资源'}</strong>
      {!filtered && ready && tools.loaded && !tools.error && !incomplete && onAdd && <button className="button primary" onClick={onAdd}>添加本地目录</button>}
    </div>}
    {page.total > 20 && <ResourcePagination label="资源" page={page} pageSize={draft.pageSize} change={patch} />}
  </section>;
}

function SourceInfo({ entry, clients, onClient }: {
  entry: ResourceLibraryEntry; clients?: SkillClientEntry[]; onClient?: Props['onClient'];
}) {
  const [expanded, setExpanded] = useState(false);
  const location = entry.source && entry.local ? '本地 + GitHub' : entry.source ? 'GitHub' : entry.local ? '本地' : '来源与路径';
  return <details data-fold-key={`resource-library:${entry.id}:source`} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary aria-label={`${entry.name} 的来源与路径`}>{entry.type} · {location}{clients?.length ? ` · ${clients.length} 个客户端` : ''}</summary>
    {expanded && <dl className="unified-evidence">
      {entry.originalName !== entry.name && <><dt>原名</dt><dd>{entry.originalName}</dd></>}
      {entry.displayName && entry.displayName !== entry.name && entry.displayName !== entry.originalName && <><dt>显示名</dt><dd>{entry.displayName}</dd></>}
      {entry.description && <><dt>用途</dt><dd>{entry.description}</dd></>}
      {entry.local && <><dt>本地目录</dt><dd><code>{entry.local}</code></dd></>}
      {entry.source && <><dt>GitHub</dt><dd><code>{entry.source}</code></dd></>}
      {!entry.location && <><dt>目录</dt><dd>未记录路径</dd></>}
      {entry.version && <><dt>版本</dt><dd>{entry.version}</dd></>}
      <dt>状态</dt><dd>{entry.attention && entry.comparison && `${entry.comparison} · `}{entry.statusDetail}</dd>
      {clients?.length ? <><dt>客户端</dt><dd className="unified-clients">{clients.map(item => {
        const name = CLIENT_OPTIONS.find(option => option.id === item.client)?.name || item.client;
        return <button className="text-button" key={item.client} type="button" disabled={!onClient} onClick={() => onClient?.(item.client, entry.resourceId)}>
          {name} · {item.attention ? `${item.attention} 项待检查` : '入口正常'}<ChevronRight size={14} aria-hidden="true" />
        </button>;
      })}</dd></> : null}
    </dl>}
  </details>;
}
