import { memo, useId, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import {
  ArrowDown, ArrowLeftRight, ArrowUp, Box, ChevronDown, Pin, Search, Ellipsis, Folder, GripVertical,
  Layers3, LayoutGrid, LayoutPanelLeft, Monitor, Plus, Settings2, Star, X,
} from 'lucide-react';
import type { Category, CategoryColor } from './categories';
import type { OpenMenu } from './FloatingMenu';

const navigation = [
  { id: 'dashboard', label: '总览', icon: <LayoutGrid size={19} /> },
  { id: 'resources', label: '全部资源', icon: <LayoutPanelLeft size={19} /> },
  { id: 'skills', label: '技能库', icon: <Box size={19} /> },
  { id: 'tools', label: '工具', icon: <Layers3 size={19} /> },
  { id: 'changes', label: '变化', icon: <ArrowLeftRight size={19} /> },
  { id: 'clients', label: '客户端', icon: <Monitor size={19} /> },
  { id: 'settings', label: '设置', icon: <Settings2 size={19} /> },
] as const;

const builtIn: readonly Category[] = [
  { id: 'favorites', name: '收藏' }, { id: 'uncategorized', name: '未分类' },
];

export type View = typeof navigation[number]['id'];
type MenuEvent = MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>;

export type NavigationActions = {
  navigate(view: View): void;
  selectCategory(id: string): void;
  editCategory(category?: Category): void;
  removeCategory(category: Category): void;
  moveCategory(id: string, target: string, after: boolean, peers: string[]): void;
  toggleCategories(): void;
  togglePin(key: string): void;
  menuToggle(event: MenuEvent, menu: Omit<OpenMenu, 'anchor'>): void;
  closeFlyout(): void;
  startCategoryDrag(event: DragEvent, category: Category): void;
  endCategoryDrag(): void;
  overCategoryOrder(event: DragEvent, id: string, peers: string[]): void;
  overCategory(event: DragEvent, id: string): void;
  leaveCategory(): void;
  dropCategoryOrder(event: DragEvent, id: string, peers: string[]): void;
  dropIntoCategory(event: DragEvent, id: string): void;
};

type Actions = RefObject<NavigationActions>;

const pages = navigation.filter(item => item.id !== 'settings');
const required = ['skills', 'tools', 'changes'];
function orderedPages(order?: readonly string[]) {
  if (!order || !required.every(id => order.includes(id))) return pages;
  return [...new Set(order)].flatMap(id => pages.filter(item => item.id === id));
}

export const MainNavigation = memo(function MainNavigation({ view, total, attention, actions, order, footer = false }: {
  view: View; total?: number; attention?: number; actions: Actions; order?: string[]; footer?: boolean;
}) {
  const items = footer ? navigation.filter(item => item.id === 'settings') : orderedPages(order);
  return <nav aria-label={footer ? '应用设置' : '主要导航'} className={footer ? 'sidebar-settings' : 'sidebar-pages'}>
    {items.map(item => {
      const count = item.id === 'skills' ? total : item.id === 'changes' ? attention : undefined;
      const title = item.id === 'skills' && view === 'skills' ? '查看全部技能' : item.label;
      return <button key={item.id} title={count ? `${title} · ${count}` : title} aria-label={item.label}
        aria-current={view === item.id ? 'page' : undefined} className={`nav-item ${view === item.id ? 'active' : ''}`}
        onClick={() => actions.current.navigate(item.id)}>
        {item.icon}<span>{item.label}</span>{!!count && <span className={`nav-count ${item.id === 'changes' ? 'attention-count' : ''}`}>{count}</span>}
      </button>;
    })}
  </nav>;
});

export function SidebarOptions({ order, disabled, onChange }: {
  order?: string[]; disabled: boolean; onChange: (order: string[]) => void;
}) {
  const selected = orderedPages(order);
  const rows = [...selected, ...pages.filter(item => !selected.includes(item))];
  const keys = selected.map(item => item.id);
  function move(index: number, step: number) {
    const next = keys.slice();
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onChange(next);
  }
  return <details className="settings-secondary sidebar-options">
    <summary>自定义侧栏</summary>
    <p className="muted small-text">用箭头调整顺序。隐藏的页面仍可用 Ctrl+K 打开。更改自动保存。</p>
    {rows.map(({ id, label, icon }, index) => {
      const checked = keys.includes(id);
      return <div className="sidebar-option" key={id}>
        <label><input type="checkbox" checked={checked} disabled={disabled || required.includes(id)}
          onChange={() => onChange(checked ? keys.filter(key => key !== id) : [...keys, id])} />{icon}{label}</label>
        {checked && <><button type="button" className="icon-button" disabled={disabled || !index} aria-label={`上移${label}`} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
          <button type="button" className="icon-button" disabled={disabled || index === keys.length - 1} aria-label={`下移${label}`} onClick={() => move(index, 1)}><ArrowDown size={15} /></button></>}
      </div>;
    })}
    <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(pages.map(item => item.id))}>恢复侧栏顺序与显示</button>
  </details>;
}

type CategoryPanelProps = {
  categories: readonly Category[]; colors: ReadonlyMap<string, CategoryColor>; counts: ReadonlyMap<string, number>;
  active?: string; openMenu?: string; compact: boolean; busy: boolean; actions: Actions;
  collapsed: boolean; pins: readonly string[]; readOnly: boolean;
  dragging: number; dropTarget: string | null; orderTarget: { id: string; position: 'before' | 'after' } | null;
};

export const CategoryPanel = memo(function CategoryPanel({
  categories, colors, counts, active, openMenu, compact, busy, actions, dragging, dropTarget, orderTarget, collapsed, pins, readOnly,
}: CategoryPanelProps) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const filtering = categories.length >= 10 && !dragging;
  const term = filtering ? query.trim().toLocaleLowerCase() : '';
  const pinned = (id: string) => pins.includes('category:' + id);
  const matching = categories.filter(item => !term || item.name.toLocaleLowerCase().includes(term));
  const first = matching.filter(category => pinned(category.id));
  const rest = matching.filter(category => !pinned(category.id));
  const pinnedIds = first.map(category => category.id);
  const regularIds = rest.map(category => category.id);
  const peers = (id: string) => pinned(id) ? pinnedIds : regularIds;
  const expanded = compact || !collapsed || !!dragging;
  function manage(event: MenuEvent, category: Category) {
    if ('key' in event && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const group = peers(category.id);
    const index = group.indexOf(category.id);
    const edit = () => actions.current.editCategory(category);
    actions.current.menuToggle(event, {
      id: `category:${category.id}`, label: `管理分类 ${category.name}`, side: 'right',
      items: [
        { id: 'pin', label: pinned(category.id) ? '取消置顶' : '置顶分类', disabled: busy || readOnly, action: () => actions.current.togglePin('category:' + category.id) },
        { id: 'rename', label: '重命名', disabled: busy, action: edit },
        { id: 'color', label: '设置颜色', disabled: busy, action: edit },
        { id: 'up', label: <><ArrowUp size={13} />上移</>, disabled: busy || index <= 0, action: () => actions.current.moveCategory(category.id, group[index - 1], false, group) },
        { id: 'down', label: <><ArrowDown size={13} />下移</>, disabled: busy || index === group.length - 1, action: () => actions.current.moveCategory(category.id, group[index + 1], true, group) },
        { id: 'remove', label: '移除分类', disabled: busy, danger: true, action: () => actions.current.removeCategory(category) },
      ],
    });
  }

  function item(category: Category) {
    const { id, name } = category;
    const count = counts.get(id) ?? 0;
    const custom = id !== 'favorites' && id !== 'uncategorized';
    const acceptsSkills = custom || id === 'uncategorized';
    const reorder = (event: DragEvent) => custom && event.dataTransfer.types.includes('application/x-skill-manager-category');
    const open = (event: MenuEvent) => manage(event, category);
    return <div key={id} data-category-id={id} data-category-color={colors.get(id)}
      data-drop-position={orderTarget?.id === id ? orderTarget.position : undefined}
      className={`category-item ${custom ? 'is-sortable' : ''} ${active === id ? 'is-active' : ''} ${dropTarget === id ? 'is-drop-target' : ''} ${orderTarget?.id === id ? 'is-category-drop-target' : ''}`}
      onDragOver={event => {
        if (reorder(event)) actions.current.overCategoryOrder(event, id, peers(id));
        else if (acceptsSkills) actions.current.overCategory(event, id);
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) actions.current.leaveCategory(); }}
      onDrop={event => {
        if (reorder(event)) actions.current.dropCategoryOrder(event, id, peers(id));
        else if (acceptsSkills) actions.current.dropIntoCategory(event, id);
      }}>
      {custom && <button className="icon-button category-order-handle" draggable={!busy} disabled={busy}
        aria-label={`拖动调整 ${name} 顺序`} title="拖动调整分类顺序；也可在菜单中上移或下移"
        onDragStart={event => actions.current.startCategoryDrag(event, category)} onDragEnd={() => actions.current.endCategoryDrag()}>
        <GripVertical size={13} />
      </button>}
      <button className="category-select" title={`${name} · ${count} 个 Skill`} aria-pressed={active === id}
        onClick={() => actions.current.selectCategory(id)}>
        {id === 'favorites' ? <Star size={15} /> : custom ? <span className="category-color-dot" aria-hidden="true" /> : <Folder size={15} />}
        <span>{name}</span>{custom && pinned(id) && <Pin size={12} aria-label="已置顶" />}{count > 0 && <small>{count}</small>}
      </button>
      {custom && <button className="icon-button category-actions" aria-label={`管理分类 ${name}`} title={`管理分类 ${name}`}
        aria-haspopup="menu" aria-expanded={openMenu === `category:${id}`} disabled={busy} onClick={open} onKeyDown={open}>
        <Ellipsis size={16} />
      </button>}
    </div>;
  }

  return <section className="category-panel" aria-label="Skill 分类" data-folded={!expanded || undefined}>
    <div className="category-heading">
      {compact ? <strong>技能分类</strong> : <button type="button" className="category-fold" aria-expanded={expanded} aria-controls={listId} onClick={() => actions.current.toggleCategories()}>
        <ChevronDown size={14} />技能分类
      </button>}
      <button className="icon-button" aria-label="创建分类" title="创建分类" disabled={busy} onClick={() => actions.current.editCategory()}><Plus size={16} /></button>
      {compact && <button className="icon-button" aria-label="关闭分类面板" onClick={() => actions.current.closeFlyout()}><X size={15} /></button>}
    </div>
    {expanded && filtering && <label className="category-query"><Search size={14} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="查找分类" aria-label="查找分类" /></label>}
    <div id={listId} className="category-list" hidden={!expanded}>
      {expanded && <>
        {!term && builtIn.map(item)}
        {first.map(item)}
        {rest.map(item)}
        {term && !matching.length && <p className="muted small-text" role="status">没有匹配的分类</p>}
      </>}
    </div>
    {!!dragging && <p className="category-drop-hint" role="status">{dropTarget
      ? `移入“${dropTarget === 'uncategorized' ? '未分类' : categories.find(category => category.id === dropTarget)?.name || '此分类'}” · ${dragging} 项`
      : `将 ${dragging} 个 Skill 拖入分类`}</p>}
  </section>;
});
