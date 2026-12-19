import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { paginateLibrary } from './library';
import type { SkillAnnotation } from './management-data';
import './resources.css';

export type RelationEndpoint = { kind: 'skill' | 'tool'; id: string };
export type RelationSummary = RelationEndpoint & { name: string; alias?: string; originalName?: string; exists: boolean; ownership: 'managed' | 'external' | 'unknown'; shared: boolean };
export type ResourceRelation = { id: string; dependent: RelationSummary; dependency: RelationSummary; createdAt: string };
export type ResourceRelationsSnapshot = { revision: number; endpoint: RelationSummary; dependencies: ResourceRelation[]; dependents: ResourceRelation[]; candidates: RelationSummary[] };
type Action = <T>(label: string, action: string, args: Record<string, unknown>) => Promise<T>;
export type ResourceRelationsProps = { endpoint: RelationEndpoint; onNavigate?: (endpoint: RelationEndpoint) => void; action: Action; annotations?: readonly SkillAnnotation[]; revision?: number; readOnly?: boolean; visible?: boolean };
const endpointKey = (endpoint: RelationEndpoint) => JSON.stringify([endpoint.kind, endpoint.id]);
const sameEndpoint = (left: RelationEndpoint, right: RelationEndpoint) => left.kind === right.kind && left.id === right.id;
const kindLabel = (kind: RelationEndpoint['kind']) => kind === 'skill' ? 'Skill' : '工具';
const ownershipLabel = { managed: '有安装归属记录', external: '外部资源', unknown: '归属未知' };

function Summary({ value, aliases, onNavigate }: { value: RelationSummary; aliases: ReadonlyMap<string, string>; onNavigate?: ResourceRelationsProps['onNavigate'] }) {
  const alias = value.exists && (value.kind === 'skill' ? aliases.get(value.id) : value.alias);
  const label = alias || value.name || value.id;
  return <span className="relation-summary">{value.exists && onNavigate ?
    <button type="button" className="relation-name" title={`${value.name} · ${value.id}`} aria-label={`查看${kindLabel(value.kind)}「${label}」详情`}
      onClick={() => onNavigate({ kind: value.kind, id: value.id })}>
      <strong>{label}</strong><ArrowUpRight size={14} aria-hidden="true" />
    </button> : <strong>{label}</strong>}{alias && alias !== value.name && <span>{value.name}</span>}<span>{kindLabel(value.kind)} · {ownershipLabel[value.ownership]}</span>{value.shared && <span className="relation-shared">共享使用</span>}{!value.exists && <span className="relation-missing">失效引用</span>}</span>;
}

export function ResourceRelations(props: ResourceRelationsProps) { return <RelationsEditor key={endpointKey(props.endpoint)} {...props} />; }

function RelationsEditor({ endpoint, action, annotations, onNavigate, revision = 0, readOnly = false, visible = true }: ResourceRelationsProps) {
  const [expanded, setExpanded] = useState(false), [data, setData] = useState<ResourceRelationsSnapshot | null>(null);
  const [selectedKey, setSelectedKey] = useState(''), [loading, setLoading] = useState(false), [writing, setWriting] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [conflict, setConflict] = useState(false);
  const [search, setSearch] = useState(''), [pageNumber, setPageNumber] = useState(1);
  const [stale, setStale] = useState(false);
  const contentId = useId();
  const alive = useRef(true), readPending = useRef(false), writeLock = useRef(false), queuedRead = useRef(false), epoch = useRef(0);
  const dataRef = useRef(data), actionRef = useRef(action), current = useRef({ visible, expanded, readOnly });
  actionRef.current = action; current.current = { visible, expanded, readOnly };
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current++; }; }, []);
  function accept(value: ResourceRelationsSnapshot) {
    if (!sameEndpoint(value.endpoint, endpoint)) throw new Error('关系结果不属于当前资源，请刷新后重试。');
    if (dataRef.current && value.revision < dataRef.current.revision) throw new Error('收到旧版本的依赖关系，请刷新后重试。');
    dataRef.current = value; setData(value); setConflict(false); setStale(false);
  }
  function active() { return alive.current && current.current.visible && current.current.expanded; }
  async function reload() {
    if (!active()) return;
    if (readPending.current || writeLock.current) { queuedRead.current = true; return; }
    readPending.current = true; queuedRead.current = false;
    const started = epoch.current;
    setLoading(true); setError('');
    try {
      const value = await actionRef.current<ResourceRelationsSnapshot>('读取资源依赖关系', 'resource_relations', { endpoint });
      if (active() && started === epoch.current) accept(value);
    } catch (cause) { if (active() && started === epoch.current) { setError(String(cause)); setStale(true); } }
    finally {
      readPending.current = false;
      if (alive.current) setLoading(false);
      if (queuedRead.current && active()) void reload();
    }
  }
  useEffect(() => {
    epoch.current++;
    if (visible && expanded) void reload();
  }, [visible, expanded, revision]);
  const aliases = useMemo(() => new Map(expanded ? annotations?.map(item => [item.skillId, item.alias]) : []), [annotations, expanded]);
  const candidates = useMemo(() => {
    if (!data || !expanded || readOnly) return [];
    const existing = new Set(data.dependencies.map(edge => endpointKey(edge.dependency)));
    const labels = new Set<string>(), duplicates = new Set<string>();
    const choices = [];
    for (const candidate of data.candidates) {
      const key = endpointKey(candidate);
      if (!candidate.exists || sameEndpoint(candidate, data.endpoint) || existing.has(key)) continue;
      const alias = candidate.kind === 'skill' ? aliases.get(candidate.id) : candidate.alias;
      const name = candidate.name || candidate.id;
      const label = `${kindLabel(candidate.kind)} · ${alias && alias !== name ? `${alias}（${name}）` : name}`;
      if (labels.has(label)) duplicates.add(label);
      labels.add(label);
      choices.push({ candidate, key, label, text: `${label} ${candidate.originalName || ''} ${candidate.id}`.toLocaleLowerCase() });
    }
    for (const item of choices) if (duplicates.has(item.label)) item.label += ` · ${item.candidate.id}`;
    return choices;
  }, [aliases, expanded, readOnly, data]);
  const matches = useMemo(() => {
    const terms = search.toLocaleLowerCase().match(/\S+/g);
    return terms ? candidates.filter(item => terms.every(term => item.text.includes(term))) : candidates;
  }, [candidates, search]);
  const selectedIndex = selectedKey ? matches.findIndex(item => item.key === selectedKey) : -1;
  const selected = matches[selectedIndex]?.candidate;
  const page = paginateLibrary(matches, selectedIndex < 0 ? pageNumber : Math.floor(selectedIndex / 40) + 1, 40);
  function filterChoices(value: string, nextPage = 1) {
    setSearch(value); setPageNumber(nextPage); setSelectedKey('');
  }
  const canOpen = visible && !loading && !writing && !conflict && !stale;
  const blocked = !canOpen || readOnly;
  async function mutate(edge?: ResourceRelation, incoming = false) {
    if (blocked || !active() || !data || readPending.current || writeLock.current || (edge ? !(incoming ? data.dependents : data.dependencies).some(item => item.id === edge.id) : !selected || !data.endpoint.exists)) return;
    writeLock.current = true; setWriting(true); setError(''); setNotice('');
    const started = epoch.current;
    try {
      const value = await actionRef.current<ResourceRelationsSnapshot>(edge ? '移除管理依赖关系' : '添加管理依赖关系', edge ? 'resource_relation_remove' : 'resource_relation_add', edge
        ? { id: edge.id, expectedRevision: data.revision }
        : { dependent: endpoint, dependency: { kind: selected!.kind, id: selected!.id }, expectedRevision: data.revision });
      if (alive.current) {
        if (!sameEndpoint(value.endpoint, edge?.dependent || endpoint)) throw new Error(incoming ? '关系结果不属于该使用者，请刷新后重试。' : '关系结果不属于当前资源，请刷新后重试。');
        if (incoming) queuedRead.current = true;
        else if (active() && started === epoch.current) accept(value);
        if (!edge) setSelectedKey('');
        setNotice(edge ? '管理关系已移除。' : '管理关系已添加。');
      }
    } catch (cause) {
      if (alive.current) { setError(String(cause)); if (/revision|conflict|变化|更改|冲突|过期/i.test(String(cause))) setConflict(true); }
    } finally {
      writeLock.current = false;
      if (alive.current) setWriting(false);
      if (queuedRead.current && active()) void reload();
    }
  }
  return <section className="resource-relations" aria-label="资源依赖关系">
    <button className="button" type="button" aria-expanded={expanded} aria-controls={contentId} disabled={!visible || writing} onClick={() => setExpanded(previous => !previous)}>依赖关系</button>
    {expanded && <div id={contentId} className="resource-relations-content" aria-busy={loading || writing}>
      <div className="resource-detail-actions"><p className="muted">这里只记录管理关系，不改动文件，也不授予删除权限。</p><button className="button" type="button" disabled={!visible || loading || writing} onClick={() => void reload()}>刷新关系</button></div>
      {data && <>
        <div className="relation-endpoint"><Summary aliases={aliases} value={data.endpoint} /></div>
        <div className="relation-columns">
          <section aria-label="依赖什么"><h4>依赖什么 <span>{data.dependencies.length}</span></h4>{data.dependencies.length ? <ul>{data.dependencies.map(edge => <li key={edge.id}><Summary aliases={aliases} onNavigate={canOpen ? onNavigate : undefined} value={edge.dependency} />{!readOnly && <button className="button" type="button" aria-label={`移除对${edge.dependency.name || edge.dependency.id}的依赖关系`} disabled={blocked} onClick={() => void mutate(edge)}>移除关系</button>}</li>)}</ul> : <p className="muted">尚未记录依赖。</p>}</section>
          <section aria-label="被谁使用"><h4>被谁使用 <span>{data.dependents.length}</span></h4>{data.dependents.length ? <ul>{data.dependents.map(edge => <li key={edge.id}><Summary aliases={aliases} onNavigate={canOpen ? onNavigate : undefined} value={edge.dependent} />{!readOnly && <button className="button" type="button" aria-label={`移除来自${edge.dependent.name || edge.dependent.id}的管理关系`} title={`移除来自${edge.dependent.name || edge.dependent.id}的管理关系`} disabled={blocked} onClick={() => void mutate(edge, true)}>移除关系</button>}</li>)}</ul> : <p className="muted">尚未记录使用者。</p>}</section>
        </div>
        {!readOnly && <div className="relation-add">
          {(candidates.length > 40 || search) && <div className="relation-search">
            <input type="search" aria-label="搜索依赖资源" value={search} disabled={writing || !visible} placeholder="按名称、别名、类型或 ID 查找" onChange={event => filterChoices(event.target.value)} />
            <span role="status">{page.total ? `${page.start}–${page.end} / ${page.total}` : '未找到匹配资源'}</span>
            {page.pageCount > 1 && <>
              <button className="icon-button" type="button" aria-label="上一组依赖资源" disabled={page.page === 1 || writing} onClick={() => filterChoices(search, page.page - 1)}><ChevronLeft size={16} /></button>
              <button className="icon-button" type="button" aria-label="下一组依赖资源" disabled={page.page === page.pageCount || writing} onClick={() => filterChoices(search, page.page + 1)}><ChevronRight size={16} /></button>
            </>}
          </div>}
          <label>添加依赖<select aria-label="选择依赖资源" value={selectedKey} disabled={blocked || !data.endpoint.exists || !page.total} onChange={event => setSelectedKey(event.target.value)}>
            <option value="">{!candidates.length ? '暂无可添加的资源' : !page.total ? '请更换搜索词' : '选择已登记的 Skill 或工具'}</option>
            {selectedKey && !selected && <option value={selectedKey} disabled>所选资源当前不可用，请重新选择</option>}
            {page.items.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select></label>
          <button className="button" type="button" disabled={blocked || !selected || !data.endpoint.exists} onClick={() => void mutate()}>添加关系</button>
        </div>}
      </>}
      {loading && <p className="muted" role="status">正在读取依赖关系…</p>}
      {stale && data && <p className="muted">显示上次的结果。刷新关系成功后可继续修改。</p>}
      {conflict && <p className="muted">关系已在其他位置更改，选择已保留；刷新后可继续。</p>}
      {error && <p className="resource-error" role="alert">{error}</p>}
      {notice && <p className="resource-notice" role="status">{notice}</p>}
    </div>}
  </section>;
}
