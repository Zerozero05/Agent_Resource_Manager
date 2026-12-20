import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight, CircleAlert, CircleHelp, Clock3, Files, Folder, GitBranch, ListChecks, RefreshCw, Search } from 'lucide-react';
import { changePrimaryAction, changeReason, changesGroup, changesSummary, createLibrarySearch, displayStatus, reviewStatus, paginateLibrary, queryChanges, statusExplanation, statusFilterLabel, type ChangesFilter, type ChangesGroup, type LibraryItem } from './library';
import './updates-v025.css';

export type ChangesSourceError = { id: string; repo: string; error?: string | null; lastChecked?: string | null; branch?: string };
export type CheckSummary = { checkedAt?: string; newLocal?: number; newRemote?: number; associated?: number; docsUpdated?: number; needsAttention?: number; errors?: number; rootErrors?: string[] };
export type ChangesPanelProps<T extends LibraryItem> = {
  skills: readonly T[];
  sourceErrors?: readonly ChangesSourceError[];
  busy?: boolean;
  onOpen: (skill: T, section?: 'docs' | 'files' | 'source') => void;
  onCompare: (skill: T) => void | Promise<unknown>;
  onUpload: (skill: T) => void | Promise<unknown>;
  onDocs: (skill: T) => void;
  onFiles: (skill: T) => void;
  onRelocate?: (skill: T) => void;
  onCheck: (skill: T) => void | Promise<unknown>;
  onCheckSource?: (source: ChangesSourceError) => void | Promise<unknown>;
  checkSummary?: CheckSummary;
  onCheckMany?: (skillIds: string[]) => void | Promise<unknown>;
};
const groups: ChangesGroup[] = ['changed', 'review', 'problem'];
const icons = { changed: ArrowLeftRight, review: CircleHelp, problem: CircleAlert };
const checked = (value?: string | null) => { const date = value ? new Date(value) : null; return date && Number.isFinite(date.valueOf()) ? date.toLocaleString('zh-CN', {hour12:false}) : '尚无检查记录'; };

export function ChangesPanel<T extends LibraryItem>({ skills, sourceErrors = [], busy = false, onOpen, onCompare, onUpload, onDocs, onFiles, onRelocate, onCheck, onCheckSource, checkSummary, onCheckMany }: ChangesPanelProps<T>) {
  const [query, setQuery] = useState(''), [group, setGroup] = useState<ChangesFilter>('all'), [page, setPage] = useState(1), [pageSize, setPageSize] = useState(20);
  const [selection, setSelection] = useState<string[]>([]);
  const [batchMode, setBatchMode] = useState(false);
  const batchButton = useRef<HTMLButtonElement>(null), selectAllButton = useRef<HTMLButtonElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const focusSelection = useRef(false);
  const pending = useMemo(() => queryChanges(skills), [skills]);
  const pendingIds = useMemo(() => new Set(pending.map(skill => skill.id)), [pending]);
  const search = useMemo(() => createLibrarySearch(pending), [pending]);
  const matching = useMemo(() => search({ query }), [search, query]);
  const counts = useMemo(() => changesSummary(matching), [matching]);
  const filtered = useMemo(() => group === 'all' ? matching : matching.filter(skill => changesGroup(skill) === group), [matching, group]);
  const retryIds = useMemo(() => filtered.filter(skill => changesGroup(skill) === 'problem').map(skill => skill.id), [filtered]);
  const result = paginateLibrary(filtered, page, pageSize);
  const sources = sourceErrors.filter(source => !!source.error);
  const selected = useMemo(() => selection.filter(id => pendingIds.has(id)), [selection, pendingIds]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const hidden = useMemo(() => selectedIds.size ? selectedIds.size - filtered.reduce((n, skill) => n + Number(selectedIds.has(skill.id)), 0) : 0, [filtered, selectedIds]);
  useEffect(() => { if (page !== result.page) setPage(result.page); }, [page, result.page]);
  useEffect(() => {
    setSelection(previous => previous.every(id => pendingIds.has(id)) ? previous : previous.filter(id => pendingIds.has(id)));
  }, [pendingIds]);
  useEffect(() => { if (!pending.length) setBatchMode(false); }, [pending.length]);
  function selectGroup(value: ChangesFilter) { setGroup(value); setPage(1); }
  useLayoutEffect(() => {
    if (!focusSelection.current) return;
    focusSelection.current = false;
    (batchMode ? selectAllButton.current : batchButton.current || rows.current)?.focus({ preventScroll: true });
  }, [batchMode]);
  function startSelection() {
    focusSelection.current = true;
    setBatchMode(true);
  }
  function exitSelection() {
    focusSelection.current = true;
    setSelection([]); setBatchMode(false);
  }
  function runPrimary(skill: T) {
    const action = changePrimaryAction(skill, !!onRelocate);
    if (action.kind === 'compare') void onCompare(skill);
    else if (action.kind === 'docs') onDocs(skill);
    else if (action.kind === 'files') onFiles(skill);
    else if (action.kind === 'relocate') onRelocate?.(skill);
    else if (action.kind === 'check') void onCheck(skill);
    else onOpen(skill, skill.associationPending || displayStatus(skill).key === 'unknown_baseline' ? 'source' : undefined);
  }
  return <section className="changes-panel" aria-label="变化与待核对" onKeyDown={event => { if (event.key === 'Escape' && !busy && (batchMode || selection.length) && !(event.target as HTMLElement).matches('input:not([type="checkbox"]),textarea,select,[contenteditable="true"]')) { event.preventDefault(); event.stopPropagation(); exitSelection(); } }}>
    {checkSummary && <details className="check-recap" data-fold-key="recent-check"><summary><strong>最近检查</strong><span>{checked(checkSummary.checkedAt)}</span></summary><dl><div><dt>新登记</dt><dd>{(checkSummary.newLocal || 0) + (checkSummary.newRemote || 0)}</dd></div><div><dt>新关联</dt><dd>{checkSummary.associated || 0}</dd></div>{checkSummary.docsUpdated !== undefined && <div><dt>已处理说明</dt><dd>{checkSummary.docsUpdated}</dd></div>}<div><dt>需处理</dt><dd>{checkSummary.needsAttention || 0}</dd></div><div><dt>异常</dt><dd>{checkSummary.errors || 0}</dd></div></dl>{checkSummary.rootErrors?.map((error, index) => <p className="error-text" key={index}>{error}</p>)}</details>}
    <div className="changes-results">
      {(!!pending.length || query || group !== 'all') && <div className="changes-toolbar">
        <div className="changes-overview" role="group" aria-label="需要关注的 Skill 分类">
          <button className="changes-overview-item" type="button" aria-label={`全部需要关注 ${counts.total}`} aria-pressed={group === 'all'} onClick={() => selectGroup('all')}>全部 <strong>{counts.total}</strong></button>
          {groups.map(value => {
            const Icon = icons[value];
            return <button key={value} className={`changes-overview-item is-${value}`} type="button" aria-pressed={group === value} onClick={() => selectGroup(group === value ? 'all' : value)}>
              <Icon size={15} aria-hidden="true" />{statusFilterLabel(value)} <strong>{counts[value]}</strong>
            </button>;
          })}
        </div>
        <div className="changes-search-group">
          <label className="changes-search"><Search size={16} aria-hidden="true" /><input aria-label="搜索变化中的 Skill" placeholder="搜索名称、别名、来源或路径" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
          {(query || group !== 'all') && <button className="text-button" type="button" onClick={() => { setQuery(''); selectGroup('all'); }}>清除筛选</button>}
        </div>
      </div>}
      {!!pending.length && <div className="changes-list-heading">
        <span role="status">{query ? '搜索结果' : group === 'all' ? '待处理' : statusFilterLabel(group)} · {result.total} 个 Skill</span>
        {!batchMode && onCheckMany && filtered.length > 1 && <button ref={batchButton} className="text-button changes-list-action" type="button" aria-label="批量选择 Skill" disabled={busy} onClick={startSelection}><ListChecks size={15} aria-hidden="true" />批量选择</button>}
        {!batchMode && onCheckMany && retryIds.length > 1 && <button className="text-button changes-list-action"
          type="button" disabled={busy} onClick={() => void onCheckMany(retryIds)}>
          <RefreshCw size={14} />重试异常 ({retryIds.length})
        </button>}
      </div>}
      {onCheckMany && batchMode && !!pending.length && <div className="changes-selection" role="toolbar" aria-label="变化批量选择"><div className="changes-selection-controls"><button ref={selectAllButton} type="button" className="text-button" disabled={busy || !filtered.length} onClick={() => setSelection(filtered.map(skill => skill.id))}>选择当前结果 ({filtered.length})</button><button type="button" className="text-button" disabled={busy || !selected.length} onClick={() => setSelection([])}>清空</button></div><span className="changes-selection-count" role="status">已选 {selected.length} 项{hidden > 0 && ` · 筛选外 ${hidden} 项`}</span><div className="changes-selection-actions"><button type="button" className="button" aria-label="检查所选 Skill" disabled={busy || !selected.length} onClick={() => void onCheckMany(selected)}><RefreshCw size={14} />检查所选</button><button type="button" className="text-button" disabled={busy} onClick={exitSelection}>退出选择</button></div></div>}
      <div ref={rows} className="changes-rows" tabIndex={onCheckMany ? 0 : undefined} aria-label="待处理 Skill 列表" onKeyDown={event => { if ((event.target as HTMLElement).matches('input,textarea,select,[contenteditable="true"]') || busy) return; if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && onCheckMany && filtered.length) { event.preventDefault(); event.stopPropagation(); setBatchMode(true); setSelection(filtered.map(skill => skill.id)); } if (event.key === 'Escape' && (batchMode || selection.length)) { event.preventDefault(); event.stopPropagation(); exitSelection(); } }}>{result.items.map(skill => {
        const status = reviewStatus(skill), action = changePrimaryAction(skill, !!onRelocate), reason = changeReason(skill);
        const name = skill.alias || skill.displayName || skill.name;
        const blocked = busy || action.kind === 'compare' && !!skill.readOnly;
        const changedPaths = [...new Set((skill.changeDetails || []).filter(file => file.change !== 'unchanged').map(file => file.path))];
        return <article className="changes-item" key={skill.id} data-change-skill={skill.id} data-change-group={changesGroup(skill)}>
          <div className="changes-item-heading">
            {onCheckMany && batchMode && <input type="checkbox" aria-label={`选择变化 ${name}`} disabled={busy} checked={selectedIds.has(skill.id)} onChange={event => setSelection(previous => event.target.checked ? [...previous, skill.id] : previous.filter(id => id !== skill.id))} />}
            <button className="changes-skill-name" type="button" title={name} onClick={() => onOpen(skill)}>{name}</button>
            <span className={`badge ${status.tone}`} title={statusExplanation(skill)} data-status={status.key} data-status-group={status.group}><span className="status-dot" />{status.label}</span>
          </div>
          <p className="changes-reason">{reason}</p>
          <div className="changes-item-meta">
            <span className="changes-origin" title={skill.repo ? `${skill.repo}/${skill.remotePath || ''}` : skill.localPath || undefined}>{skill.repo ? <GitBranch size={13} /> : <Folder size={13} />}{skill.repo || (skill.localPath ? '本地目录' : '来源待核对')}</span>
            {changedPaths.length > 0 && <span title={changedPaths.join('\n')}>{changedPaths.length} 个差异文件</span>}
            <span><Files size={13} />{skill.comparisonScope?.length ? `比较范围 ${skill.comparisonScope.length} 个文件` : '比较范围待核对'}</span>
            {skill.lastChecked && <span><Clock3 size={13} />最近记录 {checked(skill.lastChecked)}</span>}
          </div>
          <div className="changes-actions">
            <button className="button primary" type="button" disabled={blocked} title={skill.readOnly && action.kind === 'compare' ? '应用托管 Skill 保持只读，可查看详情与来源' : undefined} onClick={() => runPrimary(skill)}>{action.kind === 'check' && <RefreshCw size={14} />}{action.label}</button>
            {status.key === 'local_modified' && skill.sourceId && skill.localPath && <button className="button secondary" type="button" disabled={busy || skill.readOnly} title={skill.readOnly ? '应用托管 Skill 不能提交修改' : '先选择并预览，再确认提交'} onClick={() => void onUpload(skill)}>预览提交</button>}
            {!batchMode && (filtered.length === 1 || action.kind === 'relocate') && action.kind !== 'check' && <button className="text-button changes-list-action" type="button" disabled={busy} onClick={() => void onCheck(skill)}><RefreshCw size={14} />重新检查</button>}
          </div>
          <details className="changes-evidence" data-fold-key={`change:${skill.id}:evidence`}>
            <summary>比较依据与说明</summary>
            <div className="changes-evidence-body">
              <button type="button" className="text-button" disabled={busy} onClick={() => onOpen(skill)}>查看详情</button>
              {name !== skill.name && <p>原名　{skill.name}</p>}
              <p>{statusExplanation(skill)}</p>
              {skill.associationNote && <p>{skill.associationNote}</p>}
              {skill.localPath && <p>本地目录　<code>{skill.localPath}</code></p>}
              {skill.repo && <p>GitHub　<code>{[skill.repo, skill.remotePath].filter(Boolean).join('/')}</code></p>}
              {changedPaths.length > 0 && <ul aria-label="差异文件">{changedPaths.map(path => <li key={path}><code>{path}</code></li>)}</ul>}
            </div>
          </details>
        </article>;
      })}</div>
      {!result.items.length && <div className="changes-empty"><CircleHelp size={24} aria-hidden="true" /><strong>{query || group !== 'all' ? '当前筛选没有匹配的 Skill' : sources.length ? '暂无待处理的 Skill，来源检查仍未完成' : '当前没有需要处理的 Skill'}</strong>{(query || group !== 'all') && <p>清除筛选可查看其他需要关注的条目。</p>}</div>}
      {result.total > 0 && <div className="changes-pagination"><span>{result.total ? `${result.start}–${result.end} / ${result.total}` : '0 个 Skill'}</span><label>每页 <select aria-label="变化页每页数量" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}>{[20,50,100].map(value => <option key={value} value={value}>{value} 项</option>)}</select></label><div><button className="icon-button" type="button" aria-label="上一页变化" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}><ChevronLeft size={17} /></button><span>第 {result.page} / {result.pageCount} 页</span><button className="icon-button" type="button" aria-label="下一页变化" disabled={result.page >= result.pageCount} onClick={() => setPage(result.page + 1)}><ChevronRight size={17} /></button></div></div>}
    </div>
    {sources.length > 0 && <section className="changes-source-errors" aria-label="来源检查未完成"><div className="changes-source-heading"><CircleAlert size={17} /><strong>来源检查未完成</strong><span>{sources.length} 个来源 · 单独统计</span></div>{sources.map(source => <div className="changes-source-item" key={source.id} data-change-source={source.id}><div><strong>{source.repo}{source.branch && <small> · {source.branch}</small>}</strong><p>{source.error}</p><span>{checked(source.lastChecked)}</span></div>{onCheckSource && <button className="button secondary" type="button" disabled={busy} onClick={() => void onCheckSource(source)}><RefreshCw size={14} />重试检查</button>}</div>)}{!onCheckSource && <p className="changes-source-note">可使用页面上方的“检查更新”重新核对来源。</p>}</section>}
  </section>;
}
