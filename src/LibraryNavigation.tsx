import { memo, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import {
  ArrowDown, ArrowLeftRight, ArrowUp, Box, Ellipsis, Folder, GripVertical,
  Layers3, LayoutGrid, LayoutPanelLeft, Monitor, Plus, Settings2, Star, X,
} from 'lucide-react';
import type { Category, CategoryColor } from './categories';
import type { OpenMenu } from './FloatingMenu';

const navigation = [
  { id: 'dashboard', label: '总览', icon: <LayoutGrid size={19} /> },
  { id: 'resources', label: '全部资源', icon: <LayoutPanelLeft size={19} /> },
  { id: 'skills', label: 'Skills', icon: <Box size={19} /> },
  { id: 'tools', label: '工具', icon: <Layers3 size={19} /> },
  { id: 'changes', label: '变化', icon: <ArrowLeftRight size={19} /> },
  { id: 'clients', label: '客户端', icon: <Monitor size={19} /> },
  { id: 'settings', label: '设置', icon: <Settings2 size={19} /> },
] as const;

const builtIn: readonly Category[] = [
  { id: 'all', name: '全部 Skills' }, { id: 'favorites', name: '收藏' }, { id: 'uncategorized', name: '未分类' },
];

export type View = typeof navigation[number]['id'];
type MenuEvent = MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>;

export type NavigationActions = {
  navigate(view: View): void;
  selectCategory(id: string): void;
  editCategory(category?: Category): void;
  removeCategory(category: Category): void;
  moveCategory(id: string, offset: number): void;
  menuToggle(event: MenuEvent, menu: Omit<OpenMenu, 'anchor'>): void;
  closeFlyout(): void;
  startCategoryDrag(event: DragEvent, category: Category): void;
  endCategoryDrag(): void;
  overCategoryOrder(event: DragEvent, id: string): void;
  overCategory(event: DragEvent, id: string): void;
  leaveCategory(): void;
  dropCategoryOrder(event: DragEvent, id: string): void;
  dropIntoCategory(event: DragEvent, id: string): void;
};

type Actions = RefObject<NavigationActions>;

export const MainNavigation = memo(function MainNavigation({ view, total, attention, actions }: {
  view: View; total: number; attention: number; actions: Actions;
}) {
  return <nav aria-label="主要导航">
    {navigation.map(item => {
      const count = item.id === 'skills' ? total : item.id === 'changes' && attention ? attention : undefined;
      return <button key={item.id} title={item.label} aria-label={item.label}
        aria-current={view === item.id ? 'page' : undefined} className={`nav-item ${view === item.id ? 'active' : ''}`}
        onClick={() => actions.current.navigate(item.id)}>
        {item.icon}<span>{item.label}</span>{count !== undefined && <span className="nav-count">{count}</span>}
      </button>;
    })}
  </nav>;
});

type CategoryPanelProps = {
  categories: readonly Category[]; colors: ReadonlyMap<string, CategoryColor>; counts: ReadonlyMap<string, number>;
  active?: string; openMenu?: string; compact: boolean; busy: boolean; actions: Actions;
  dragging: number; dropTarget: string | null; orderTarget: { id: string; position: 'before' | 'after' } | null;
};

export const CategoryPanel = memo(function CategoryPanel({
  categories, colors, counts, active, openMenu, compact, busy, actions, dragging, dropTarget, orderTarget,
}: CategoryPanelProps) {
  function manage(event: MenuEvent, category: Category) {
    if ('key' in event && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const edit = () => actions.current.editCategory(category);
    actions.current.menuToggle(event, {
      id: `category:${category.id}`, label: `管理分类 ${category.name}`, side: 'right',
      items: [
        { id: 'rename', label: '重命名', disabled: busy, action: edit },
        { id: 'color', label: '设置颜色', disabled: busy, action: edit },
        { id: 'up', label: <><ArrowUp size={13} />上移</>, disabled: busy || categories[0]?.id === category.id, action: () => actions.current.moveCategory(category.id, -1) },
        { id: 'down', label: <><ArrowDown size={13} />下移</>, disabled: busy || categories.at(-1)?.id === category.id, action: () => actions.current.moveCategory(category.id, 1) },
        { id: 'remove', label: '移除分类', disabled: busy, danger: true, action: () => actions.current.removeCategory(category) },
      ],
    });
  }

  function item(category: Category) {
    const { id, name } = category;
    const count = counts.get(id) ?? 0;
    const custom = id !== 'all' && id !== 'favorites' && id !== 'uncategorized';
    const acceptsSkills = custom || id === 'uncategorized';
    const reorder = (event: DragEvent) => custom && event.dataTransfer.types.includes('application/x-skill-manager-category');
    const open = (event: MenuEvent) => manage(event, category);
    return <div key={id} data-category-id={id} data-category-color={colors.get(id)}
      data-drop-position={orderTarget?.id === id ? orderTarget.position : undefined}
      className={`category-item ${custom ? 'is-sortable' : ''} ${active === id ? 'is-active' : ''} ${dropTarget === id ? 'is-drop-target' : ''} ${orderTarget?.id === id ? 'is-category-drop-target' : ''}`}
      onDragOver={event => {
        if (reorder(event)) actions.current.overCategoryOrder(event, id);
        else if (acceptsSkills) actions.current.overCategory(event, id);
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) actions.current.leaveCategory(); }}
      onDrop={event => {
        if (reorder(event)) actions.current.dropCategoryOrder(event, id);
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
        <span>{name}</span><small>{count}</small>
      </button>
      {custom && <button className="icon-button category-actions" aria-label={`管理分类 ${name}`} title={`管理分类 ${name}`}
        aria-haspopup="menu" aria-expanded={openMenu === `category:${id}`} disabled={busy} onClick={open} onKeyDown={open}>
        <Ellipsis size={16} />
      </button>}
    </div>;
  }

  return <section className="category-panel" aria-label="Skill 分类">
    <div className="category-heading"><strong>分类</strong>
      <button className="icon-button" aria-label="创建分类" title="创建分类" disabled={busy} onClick={() => actions.current.editCategory()}><Plus size={16} /></button>
      {compact && <button className="icon-button" aria-label="关闭分类面板" onClick={() => actions.current.closeFlyout()}><X size={15} /></button>}
    </div>
    <div className="category-list">{[...builtIn, ...categories].map(item)}</div>
    {!!dragging && <p className="category-drop-hint" role="status">{dropTarget
      ? `移入“${dropTarget === 'uncategorized' ? '未分类' : categories.find(category => category.id === dropTarget)?.name || '此分类'}” · ${dragging} 项`
      : `将 ${dragging} 个 Skill 拖入分类`}</p>}
  </section>;
});
