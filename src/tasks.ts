import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri, invoke } from '@tauri-apps/api/core';

export type TaskOrigin = { view?: string; skillId?: string; tab?: string; clientId?: string; sourceId?: string; resourceId?: string; paneId?: string; windowLabel?: string };
export type CheckCompletionStamp = { stateRevision: number; readGeneration: number | null };
export type ManagerTask = { id: string; action: string; label: string; status: string; stage: string; createdAt: string; startedAt?: string; finishedAt?: string; origin: TaskOrigin; progress?: { completed: number; total: number }; cancellable: boolean; cancelRequested?: boolean; error?: string; resultAvailable?: boolean; resultExpired?: boolean; resultFiles?: { id: string; label: string; path: string }[]; resources?: string[]; hidden?: boolean; result?: unknown; completionStamp?: CheckCompletionStamp };
export const terminalTask = (task: ManagerTask) => !['queued', 'running'].includes(task.status);
export const taskStatus: Record<string, string> = { queued: '排队中', running: '进行中', succeeded: '完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '已中断 · 需核实' };
const api = <T,>(action: string, args: Record<string, unknown> = {}) => invoke<T>('manager_request', { request: { action, ...args } });
function recentTasks(tasks: ManagerTask[]) {
  tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const historyLimit = 100;
  if (tasks.length <= historyLimit) return tasks;
  let completed = 0;
  return tasks.filter(task => {
    if (!terminalTask(task)) return true;
    completed++;
    return completed <= historyLimit;
  });
}

const inventoryResponses = new Set([
  'check_now', 'resource_list', 'resource_relations', 'resource_scenes', 'management_data',
  'set_settings', 'set_favorite', 'assign_category', 'restore_category_assignments',
  'create_category', 'rename_category', 'delete_category', 'reorder_categories', 'set_category_color',
]);

function containsInventory(result: unknown) {
  if (!result || typeof result !== 'object') return false;
  const fields = result as Record<string, unknown>;
  // Mirror the backend's top-level and nested state response envelopes.
  return [fields, fields.stateSnapshot, fields.snapshot].some(item => {
    if (!item || typeof item !== 'object') return false;
    const state = item as Record<string, unknown>;
    return Array.isArray(state.skills) && Array.isArray(state.sources) && Array.isArray(state.connections);
  });
}

function taskForList(task: ManagerTask): ManagerTask {
  // Scheduling keys remain available in the original API response and backend.
  const { resources: _resources, completionStamp: _completionStamp, ...metadata } = task;
  // Complete inventory snapshots belong to the active view. Keeping 100 older
  // copies here would pin every resource tree. Both run and inspect still
  // return the original result, including any historical snapshot.
  if (metadata.result === undefined || (!inventoryResponses.has(metadata.action) && !containsInventory(metadata.result))) return metadata;
  const { result: _result, ...listed } = metadata;
  return { ...listed, resultAvailable: metadata.resultAvailable ?? !metadata.resultExpired };
}

function checkCompletionStamp(stamp: CheckCompletionStamp | undefined): CheckCompletionStamp | null {
  if (!stamp || !Number.isSafeInteger(stamp.stateRevision) || stamp.stateRevision < 0) return null;
  if (stamp.readGeneration !== null && (!Number.isSafeInteger(stamp.readGeneration) || stamp.readGeneration < 0)) return null;
  return stamp;
}

export function useTasks() {
  const [tasks, setTasks] = useState<ManagerTask[]>([]);
  const mounted = useRef(true);
  const waiters = useRef(new Set<(task: ManagerTask) => void>());
  const clearedIds = useRef(new Set<string>());
  const accept = useCallback((task: ManagerTask) => { for (const waiter of waiters.current) waiter(task); if (mounted.current) setTasks(previous => {
    const existing = previous.find(item => item.id === task.id);
    if (task.hidden || clearedIds.current.has(task.id)) return existing ? previous.filter(item => item.id !== task.id) : previous;
    if (existing && (terminalTask(existing) && !terminalTask(task) || existing.status === 'running' && task.status === 'queued')) return previous;
    const listed = taskForList(task);
    const current = !inventoryResponses.has(listed.action) && listed.result === undefined && !listed.resultExpired && listed.resultAvailable !== false && existing?.result !== undefined ? { ...listed, result: existing.result } : listed;
    // Events and polling can report the same state. Keep consumer identities stable
    // without serializing potentially large results or hiding actual progress changes.
    if (existing && existing.result === current.result && JSON.stringify({ ...existing, result: undefined }) === JSON.stringify({ ...current, result: undefined })) return previous;
    return recentTasks([current, ...previous.filter(item => item.id !== task.id)]);
  }); }, []);
  const acceptClear = useCallback((value: { tasks?: ManagerTask[]; clearedTaskIds: string[] }) => {
    for (const id of value.clearedTaskIds) clearedIds.current.add(id);
    while (clearedIds.current.size > 2000) clearedIds.current.delete(clearedIds.current.values().next().value!);
    const current = (value.tasks || []).filter(task => !task.hidden && !clearedIds.current.has(task.id)).map(taskForList);
    const currentIds = new Set(current.map(task => task.id));
    if (mounted.current) setTasks(previous => recentTasks([...current, ...previous.filter(task => !clearedIds.current.has(task.id) && !currentIds.has(task.id))]));
  }, []);
  useEffect(() => {
    mounted.current = true;
    if (!isTauri()) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    let stopClear: (() => void) | undefined;
    void api<{ tasks: ManagerTask[] }>('list_tasks').then(value => {
      if (disposed) return;
      setTasks(previous => {
        const existing = new Set(previous.map(task => task.id));
        const incoming = value.tasks.filter(task => !task.hidden && !clearedIds.current.has(task.id) && !existing.has(task.id));
        return incoming.length ? recentTasks([...previous, ...incoming.map(taskForList)]) : previous;
      });
    }).catch(() => undefined);
    void listen<{ task: ManagerTask }>('task-updated', event => { if (!disposed) accept(event.payload.task); }).then(unlisten => { if (!disposed) stop = unlisten; else unlisten(); }).catch(() => undefined);
    void listen<{ tasks: ManagerTask[]; clearedTaskIds: string[] }>('task-history-cleared', event => { if (!disposed) acceptClear(event.payload); }).then(unlisten => { if (!disposed) stopClear = unlisten; else unlisten(); }).catch(() => undefined);
    return () => { disposed = true; mounted.current = false; stop?.(); stopClear?.(); };
  }, [accept, acceptClear]);
  const execute = useCallback(async <T,>(label: string, action: string, args: Record<string, unknown>, origin: TaskOrigin, foreground: boolean, onStarted?: (task: ManagerTask) => void, statusOnly = false): Promise<T> => {
    let task: ManagerTask | undefined;
    let readTerminalStatus = false;
    // Events can precede the start acknowledgement. Keep only the latest record
    // per ID until that acknowledgement identifies this run, then release them.
    const early = new Map<string, ManagerTask>();
    let version = 0, wake: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const merge = (previous: ManagerTask, next: ManagerTask): ManagerTask => {
      const merged = terminalTask(previous) && !terminalTask(next) || previous.status === 'running' && next.status === 'queued'
        ? { ...next, ...previous } : { ...previous, ...next };
      if (merged.resultExpired || merged.resultAvailable === false) delete merged.result;
      return merged;
    };
    const receive = (next: ManagerTask) => {
      if (!task) { const previous = early.get(next.id); early.set(next.id, previous ? merge(previous, next) : next); return; }
      if (next.id !== task.id) return;
      task = merge(task, next); version++; wake?.();
    };
    waiters.current.add(receive);
    try {
      const started = await api<{ task: ManagerTask }>('start_task', { request: { action, ...args }, label, origin, foreground, ...(statusOnly && { statusOnly }) });
      task = started.task;
      const pending = early.get(task.id); early.clear();
      if (pending) task = merge(task, pending);
      accept(task); onStarted?.(started.task);
      const read = async () => {
        const before = version;
        const next = (await api<{ task: ManagerTask }>('get_task', { taskId: task!.id, ...(statusOnly && { statusOnly }) })).task;
        readTerminalStatus = terminalTask(next);
        // A later event wins over a read that began earlier; a terminal response
        // still wins over an older non-terminal event. Full response fields stay.
        task = before === version ? merge(task!, next) : merge(next, task!);
        accept(task);
      };
      if (!terminalTask(task)) await read();
      while (!terminalTask(task!)) {
        const notified = await new Promise<boolean>(resolve => {
          const finish = (event: boolean) => { if (timer !== undefined) clearTimeout(timer); timer = undefined; wake = undefined; resolve(event); };
          wake = () => finish(true); timer = setTimeout(() => finish(false), 700);
        });
        if (!notified) await read();
      }
      if (statusOnly) {
        // Status events carry no check completion stamp. A compact terminal read
        // can also legitimately complete without one, so do not fetch it twice.
        if (['succeeded', 'partial'].includes(task!.status) && !readTerminalStatus && task!.completionStamp === undefined) await read();
      } else if (!['cancelled', 'failed', 'interrupted'].includes(task!.status) && task!.result === undefined) await read();
      if (task!.status === 'cancelled') throw new Error('任务已取消');
      if (task!.status === 'failed' || task!.status === 'interrupted') throw new Error(task!.error || task!.stage || '任务未完成');
      if (statusOnly && !['succeeded', 'partial'].includes(task!.status)) throw new Error(task!.error || task!.stage || '检查未完成');
      return (statusOnly ? checkCompletionStamp(task!.completionStamp) : task!.result) as T;
    } finally {
      waiters.current.delete(receive); early.clear();
      if (timer !== undefined) clearTimeout(timer);
      wake = undefined;
    }
  }, [accept]);
  const run = useCallback(<T,>(label: string, action: string, args: Record<string, unknown>, origin: TaskOrigin, foreground = true, onStarted?: (task: ManagerTask) => void) =>
    execute<T>(label, action, args, origin, foreground, onStarted), [execute]);
  const runCheck = useCallback((label: string, origin: TaskOrigin) =>
    execute<CheckCompletionStamp | null>(label, 'check_now', {}, origin, true, undefined, true), [execute]);
  const inspect = useCallback(async (id: string) => { const task = (await api<{ task: ManagerTask }>('get_task', { taskId: id })).task; accept(task); return task; }, [accept]);
  const cancel = useCallback(async (id: string) => { accept((await api<{ task: ManagerTask }>('cancel_task', { taskId: id })).task); }, [accept]);
  const clear = useCallback(async () => {
    const value = await api<{ tasks: ManagerTask[]; clearedTaskIds: string[] }>('clear_task_history');
    acceptClear(value);
  }, [acceptClear]);
  return { tasks, run, runCheck, inspect, cancel, clear };
}
