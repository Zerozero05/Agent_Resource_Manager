import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { paginateLibrary } from './library';
import './resource-library.css';

type PageSize = 20 | 50 | 100;

export function ResourcePagination({ label, page, pageSize, change }: {
  label: '资源' | '工具' | '可连接 Skill'; page: ReturnType<typeof paginateLibrary>; pageSize: PageSize;
  change: (patch: { page?: number; pageSize?: PageSize }) => void;
}) {
  return <nav className="unified-pagination" aria-label={`${label}分页`}>
    <span aria-live="polite" aria-atomic="true">{page.total ? `${page.start}–${page.end} / ${page.total}` : '0 项'}</span>
    <label>每页<select aria-label={label === '资源' ? '全部资源每页数量' : `${label}每页数量`} value={pageSize}
      onChange={event => change({ pageSize: Number(event.target.value) as PageSize })}>
      {[20, 50, 100].map(size => <option key={size} value={size}>{size} 项</option>)}
    </select></label>
    <div>
      <button className="icon-button" type="button" aria-label={`上一页${label}`} disabled={page.page <= 1} onClick={() => change({ page: page.page - 1 })}><ChevronLeft size={17} /></button>
      <span>{page.page} / {page.pageCount}</span>
      <button className="icon-button" type="button" aria-label={`下一页${label}`} disabled={page.page >= page.pageCount} onClick={() => change({ page: page.page + 1 })}><ChevronRight size={17} /></button>
    </div>
  </nav>;
}
