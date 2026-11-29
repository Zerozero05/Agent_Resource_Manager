import type { KeyboardEvent, MouseEvent } from 'react';
import { ChevronDown, CircleAlert, Monitor } from 'lucide-react';
import { CLIENT_OPTIONS, type SkillClientEntry } from './client-selection';
import type { OpenMenu } from './FloatingMenu';

const clientName = (id: string) => CLIENT_OPTIONS.find(item => item.id === id)?.name || id;
const entryStatus = (entry: SkillClientEntry) => entry.attention
  ? `${entry.attention} 个入口待处理${entry.ready ? `，${entry.ready} 个正常` : ''}` : `${entry.ready} 个入口正常`;

export function SkillClientLinks({ entries, name, menuId, expanded, onOpen, onMenu }: {
  entries: readonly SkillClientEntry[]; name: string; menuId: string; expanded: boolean;
  onOpen: (client: string) => void;
  onMenu: (event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>, menu: Omit<OpenMenu, 'anchor'>) => void;
}) {
  if (!entries.length) return null;
  const first = entries[0], multiple = entries.length > 1;
  const attention = entries.some(entry => entry.attention > 0);
  const summary = entries.map(entry => `${clientName(entry.client)} · ${entryStatus(entry)}`).join('；');
  function openMenu(event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>) {
    if ('key' in event && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    onMenu(event, { id: menuId, label: `${name} 的客户端入口`, items: entries.map(entry => ({
      id: entry.client, label: `${clientName(entry.client)} · ${entryStatus(entry)}`, action: () => onOpen(entry.client),
    })) });
  }
  return <button type="button" className="skill-client-link" draggable={false} data-attention={attention || undefined}
    title={summary} aria-label={`${name} 的客户端入口：${summary}`} aria-haspopup={multiple ? 'menu' : undefined} aria-expanded={multiple ? expanded : undefined}
    onKeyDown={multiple ? openMenu : undefined}
    onClick={event => { event.stopPropagation(); if (multiple) openMenu(event); else onOpen(first.client); }}>
    {attention ? <CircleAlert size={13} aria-hidden="true" /> : <Monitor size={13} aria-hidden="true" />}
    <span>{clientName(first.client)}</span>{multiple && <><bdi>+{entries.length - 1}</bdi><ChevronDown size={12} aria-hidden="true" /></>}
  </button>;
}
