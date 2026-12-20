import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, ArrowLeftRight, Boxes, ChevronDown, Clock3, FolderOpen, Github, ListTree, Network, Palette, Search, Settings2, SlidersHorizontal } from 'lucide-react';
import { findSettingsSections, SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsSectionKey } from './settings-sections.ts';
import { outlineId } from './workspace';
import './settings.css';

type SectionProps = { sectionKey: SettingsSectionKey; children: ReactNode };
const SettingsContext = createContext<{ paneId: string; activeSection: SettingsSectionKey } | null>(null);
const panelId = (paneId: string, key: SettingsSectionKey) => `settings-${encodeURIComponent(paneId)}-${encodeURIComponent(key)}`;
const sectionIcons = { general: SlidersHorizontal, display: Palette, maintenance: Clock3, scenes: Boxes, storage: FolderOpen, network: Network, github: Github, configuration: ArrowLeftRight, diagnostics: Activity } satisfies Record<SettingsSectionKey, typeof Activity>;

/** One functional group at a time, using the existing Home scroller. */
export function SettingsLayout({ paneId, expanded, onExpandedChange, activeSection, onActiveSectionChange, children }: {
  paneId: string; expanded?: boolean;
  onExpandedChange: (expanded: boolean) => void; activeSection: SettingsSectionKey;
  onActiveSectionChange: (section: SettingsSectionKey) => void; children: ReactNode;
}) {
  const current = SETTINGS_SECTIONS[activeSection];
  const sectionGroup = SETTINGS_GROUPS.find(group => group.sections.includes(activeSection))?.title;
  const [openGroup, setOpenGroup] = useState(sectionGroup);
  const [query, setQuery] = useState('');
  const results = query.trim() ? findSettingsSections(query) : null;
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setOpenGroup(sectionGroup);
    setQuery('');
  }, [activeSection, sectionGroup]);
  const [narrow, setNarrow] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(expanded ?? false);
  const [fitsColumn, setFitsColumn] = useState(false);
  // A visible desktop column must not turn into a popup over the active field.
  const visible = narrow ? overlayOpen : (expanded ?? fitsColumn);
  const shell = useRef<HTMLElement>(null), navigation = useRef<HTMLElement>(null), controls = useRef<HTMLElement>(null), toggle = useRef<HTMLButtonElement>(null);
  const directory = useRef<HTMLDivElement>(null);
  const navigationId = useId(), scrollPositions = useRef(new Map<SettingsSectionKey, number>()), previousSection = useRef(activeSection);

  useLayoutEffect(() => {
    const root = shell.current, nav = navigation.current, header = controls.current;
    const scroll = root?.closest<HTMLElement>('[data-pane-scroll]');
    if (!root || !nav || !header || !scroll) return;
    let frame = 0, wasWide = false;
    const measure = () => {
      const padding = Number.parseFloat(getComputedStyle(scroll).paddingTop) || 0;
      root.style.setProperty('--settings-scroll-padding', `${padding}px`);
      root.style.setProperty('--settings-navigation-height', `${header.offsetHeight}px`);
      root.style.setProperty('--settings-viewport-height', `${scroll.clientHeight}px`);
      root.dataset.navigationFits = String(nav.offsetHeight + header.offsetHeight + 16 <= scroll.clientHeight - padding * 2);
      if (root.clientWidth > 0) {
        const unit = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const compact = root.clientWidth < Math.max(720, 40 * unit);
        // An explicit user choice wins. Opening a wide window may reveal a
        // column, but auto sizing must never open a floating menu over a field.
        setFitsColumn(root.clientWidth >= 54 * unit || nav.contains(document.activeElement));
        if (compact && wasWide) {
          if (nav.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true });
          setOverlayOpen(false);
        }
        wasWide = !compact;
        setNarrow(compact);
      }
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule); resize.observe(root); resize.observe(scroll); resize.observe(nav); resize.observe(header);
    const appearance = new MutationObserver(schedule);
    appearance.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    measure();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); appearance.disconnect(); };
  }, []);

  useLayoutEffect(() => {
    const scroll = shell.current?.closest<HTMLElement>('[data-pane-scroll]');
    if (!scroll) return;
    if (previousSection.current !== activeSection) scroll.scrollTop = scrollPositions.current.get(activeSection) || 0;
    previousSection.current = activeSection;
    const remember = () => scrollPositions.current.set(activeSection, scroll.scrollTop);
    scroll.addEventListener('scroll', remember, { passive: true });
    return () => scroll.removeEventListener('scroll', remember);
  }, [activeSection]);

  useEffect(() => {
    if (!narrow || !overlayOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !directory.current?.contains(event.target)) setOverlayOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [narrow, overlayOpen]);

  function dismissDirectory() {
    setOverlayOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  function activate(key: SettingsSectionKey) {
    const scroll = shell.current?.closest<HTMLElement>('[data-pane-scroll]');
    if (scroll) scrollPositions.current.set(activeSection, scroll.scrollTop);
    if (query) {
      setQuery('');
      if (!narrow) search.current?.focus({ preventScroll: true });
    }
    onActiveSectionChange(key);
    if (narrow) dismissDirectory();
  }

  function sectionButton(key: SettingsSectionKey) {
    const Icon = sectionIcons[key];
    return <button type="button" key={key} aria-current={activeSection === key ? 'page' : undefined}
      aria-controls={panelId(paneId, key)} onClick={() => activate(key)}>
      <Icon size={16} aria-hidden="true" /><span>{SETTINGS_SECTIONS[key].title}</span>
    </button>;
  }

  return <SettingsContext.Provider value={{ paneId, activeSection }}>
    <section ref={shell} className="settings-shell" data-narrow={narrow || undefined} data-expanded={visible} aria-label="偏好设置">
      <div ref={directory} className="settings-directory" data-pane-sticky={narrow ? '' : undefined} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        if (query) {
          event.preventDefault();
          event.stopPropagation();
          setQuery('');
          search.current?.focus({ preventScroll: true });
          return;
        }
        if (!narrow || !overlayOpen) return;
        event.preventDefault();
        event.stopPropagation();
        dismissDirectory();
      }} onBlur={event => {
        if (narrow && overlayOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOverlayOpen(false);
      }}>
        <header ref={controls} className="settings-navigation-heading" data-pane-sticky={narrow ? undefined : ''}>
          <button ref={toggle} type="button" className="settings-navigation-toggle" aria-label={`设置分类：${current.title}`} title={visible ? '收起设置分类' : '展开设置分类'} aria-expanded={visible} aria-controls={navigationId} onClick={() => narrow ? setOverlayOpen(!overlayOpen) : onExpandedChange(!visible)}>
            <span><ListTree size={16} aria-hidden="true" />{visible && !narrow ? '设置分类' : current.title}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </header>
        <aside ref={navigation} className="settings-navigation" hidden={!visible}>
          <nav id={navigationId} className="settings-navigation-items" aria-label="设置分类" hidden={!visible} inert={!visible}>
            <label className="settings-search">
              <Search size={15} aria-hidden="true" />
              <input type="search" value={query} ref={search} aria-label="搜索设置" placeholder="搜索设置" onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && results?.length && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    activate(results[0]);
                  }
                }} />
            </label>
            {results ? <div className="settings-navigation-group" role="group" aria-label="搜索结果">
              {results.map(sectionButton)}
              {!results.length && <p className="muted" role="status">没有匹配的设置</p>}
            </div> : SETTINGS_GROUPS.map((group, index) => {
              const open = openGroup === group.title;
              const Icon = group.sections.includes('storage') ? Boxes : group.sections.includes('network') ? Network : Settings2;
              const id = navigationId + '-group-' + index;
              return <div className="settings-navigation-group" role="group" aria-label={group.title} key={group.title}>
                {group.sections.length === 1 ? sectionButton(group.sections[0]) : <>
                  <button type="button" className="settings-group-toggle" data-current={sectionGroup === group.title || undefined}
                    aria-expanded={open} aria-controls={id} onClick={() => setOpenGroup(open ? undefined : group.title)}>
                    <Icon size={16} aria-hidden="true" /><span>{group.title}</span><ChevronDown size={14} aria-hidden="true" />
                  </button>
                  <div className="settings-navigation-group settings-subgroup" hidden={!open} id={id}>
                    {group.sections.map(sectionButton)}
                  </div>
                </>}
              </div>;
            })}
          </nav>
        </aside>
      </div>
      <div className="settings-content">{children}</div>
    </section>
  </SettingsContext.Provider>;
}

export function SettingsSection({ sectionKey, children }: SectionProps) {
  const setting = SETTINGS_SECTIONS[sectionKey], { title } = setting;
  const context = useContext(SettingsContext), section = useRef<HTMLElement>(null);
  const [needsHeading, setNeedsHeading] = useState(false);
  const paneId = context?.paneId || 'settings', active = !context || context.activeSection === sectionKey;
  const [visited, setVisited] = useState(active);
  useLayoutEffect(() => { if (active) setVisited(true); }, [active]);
  const headingId = outlineId(`${paneId}:settings`, 'anchorLabel' in setting ? setting.anchorLabel : title, 0, `settings:${sectionKey}`);
  useLayoutEffect(() => {
    const decorate = () => {
      const root = section.current;
      if (!root) return;
      const contentHeading = root.querySelector<HTMLElement>('h2:not([data-settings-fallback]),h3');
      const fallback = root.querySelector<HTMLElement>('[data-settings-fallback]');
      setNeedsHeading(!contentHeading);
      const heading = contentHeading || fallback;
      if (!heading) return;
      if (contentHeading && fallback) { fallback.removeAttribute('id'); fallback.removeAttribute('data-outline-key'); }
      heading.dataset.outlineKey = `settings:${sectionKey}`;
      heading.dataset.outlineLabel = title;
      heading.dataset.outlineLevel = '1';
      for (const node of root.querySelectorAll<HTMLElement>('[data-outline-key]')) {
        const key = node.dataset.outlineKey!;
        const id = node === heading ? headingId : outlineId(`${paneId}:settings`, node.dataset.outlineLabel || node.textContent?.trim() || title, 0, key);
        if (node.id && node.id !== id && !node.id.startsWith(`pane-${encodeURIComponent(`${paneId}:settings`)}-`) && !node.dataset.workspaceOriginalId) node.dataset.workspaceOriginalId = node.id;
        node.id = id;
      }
      for (const card of root.querySelectorAll<HTMLElement>('.card,.panel')) card.dataset.outlineScrollStart = '';
    };
    decorate(); const observer = new MutationObserver(decorate);
    if (section.current) observer.observe(section.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [sectionKey, title, headingId, paneId]);
  return <section ref={section} id={panelId(paneId, sectionKey)} className="settings-section" data-settings-section={sectionKey} aria-labelledby={headingId} hidden={!active} inert={!active} aria-hidden={!active || undefined}>{needsHeading && <h2 className="settings-section-title" data-settings-fallback>{title}</h2>}{(active || visited) && children}</section>;
}
