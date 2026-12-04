import { invoke } from '@tauri-apps/api/core';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const input = () => document.querySelector<HTMLInputElement>('input[aria-label="搜索 Skill"]');
const rows = () => document.querySelectorAll('tr[data-skill-id]');
const documentSelector = '.workspace-page[data-pane-kind="detail"] article[data-outline-document]';
const tabs = () => document.querySelectorAll('[data-workspace-tab]').length;
const checkButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="检查本地与 GitHub 变化"]');
const probe = <T>(operation: string, data?: unknown) => invoke<T>('renderer_memory_probe', { operation, data });

async function until<T>(description: string, read: () => T | Promise<T>, timeoutMs = 15_000): Promise<NonNullable<T>> {
  const deadline = performance.now() + timeoutMs;
  do {
    const value = await read();
    if (value) return value as NonNullable<T>;
    await sleep(45);
  } while (performance.now() < deadline);
  throw new Error('Timed out waiting for ' + description);
}

async function click(selector: string) {
  (await until(selector, () => find(selector))).click();
  await paint();
}

function filter(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.source-filters button'))
    .find(button => button.textContent?.trim() === label);
}

async function setSearch(value: string) {
  const field = await until('the search field', input);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('The input setter is unavailable');
  field.focus({ preventScroll: true });
  setter.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await paint();
}

async function searchAndFilter(index: number) {
  const key = 'perf-skill-' + String(index).padStart(4, '0');
  await setSearch('perf-skill-');
  await setSearch(key);
  await until('the single matching skill', () => rows().length === 1 && rows()[0].getAttribute('data-skill-id') === key);
  await click('button[aria-label="清空搜索"]');
  await until('the full library', () => rows().length === 20 && input()?.value === '');
  (await until('the GitHub filter', () => filter('GitHub'))).click();
  await until('the empty GitHub filter', () => filter('GitHub')?.ariaPressed === 'true' && !!find('[data-filtered-empty]') && rows().length === 0);
  (await until('the all-sources filter', () => filter('全部'))).click();
  await until('the library after restoring all sources', () => filter('全部')?.ariaPressed === 'true' && rows().length === 20);
}

async function readDocument() {
  const open = await until('the first synthetic Skill', () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('tr[data-skill-id="perf-skill-0000"] button'))
      .find(button => button.textContent?.trim() === 'Perf Skill 0000'));
  open.click();
  await until('the rendered document', () => find(documentSelector + ' h1')?.textContent === 'Perf Skill 0000');
  await click('[data-workspace-tab="home"] .workspace-tab-select');
  await until('the home tab', () => find(documentSelector)?.closest<HTMLElement>('.workspace-page')?.hidden);
  await click('[data-workspace-tab][data-home="false"] .workspace-tab-select');
  await until('the selected document tab', () => {
    const article = find(documentSelector);
    return article && !article.closest<HTMLElement>('.workspace-page')?.hidden;
  });
  await click('button[aria-label="关闭 Perf Skill 0000"]');
  await until('the closed document and restored library', () => !find(documentSelector) && rows().length === 20 && tabs() === 1);
}

async function checkLocal() {
  const button = await until('the enabled local check', () => {
    const control = checkButton();
    return control && !control.disabled ? control : null;
  });
  button.click();
  await until('the started local check', () => checkButton()?.disabled);
  await until('the completed local check', () => checkButton()?.disabled === false, 60_000);
}

async function quit() {
  await click('button[aria-label="工作区快捷键"]');
  const button = await until('normal exit', () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.workspace-help button'))
      .find(item => item.textContent === '完全退出管理器'));
  button.click();
}

export async function run() {
  const { variant, pid } = await probe<{ variant: string; pid: number }>('start');
  const started = performance.now();
  const operations = { search: 0, document: 0, check: 0 };
  let phase = 'warmup';
  const boundary = async (stage: string) => {
    if (tabs() !== 1 || find(documentSelector) || rows().length !== 20 || input()?.value !== ''
        || checkButton()?.disabled !== false || document.visibilityState !== 'visible') {
      throw new Error('Unexpected workspace state at ' + stage);
    }
    const heap = await probe('heap');
    const dom = await probe('dom');
    await probe('report', {
      stage, variant, pid, time: new Date().toISOString(), elapsedMs: performance.now() - started,
      heap, dom, operations, tabs: tabs(), rows: rows().length, liveElements: document.getElementsByTagName('*').length,
      userAgent: navigator.userAgent,
    });
    await until('native sampling acknowledgement for ' + stage, () => {
      return probe<boolean>('received', { stage }).then(value => value || null);
    }, 10_000);
  };
  const measure = async (sampling: boolean) => {
    await sleep(500);
    await paint();
    await boundary(phase + '-natural');
    await probe('collect');
    await sleep(150);
    await probe('collect');
    await boundary(phase + '-collected');
    if (sampling) {
      const profile = await probe('sample-stop');
      await probe('report', { stage: phase + '-profile', variant, pid, profile });
    }
  };
  try {
    await click('button.nav-item[aria-label="Skills"]');
    await until('the prepared 1000 Skills', () => find('button.nav-item[aria-label="Skills"] .nav-count')?.textContent === '1000', 40_000);
    await checkLocal();
    await searchAndFilter(0);
    await readDocument();
    phase = 'baseline';
    await measure(false);

    phase = 'idle';
    await probe('sample-start');
    await sleep(20_000);
    await measure(true);
    const order = variant === 'search-first' ? (['search', 'document', 'check'] as const) : (['check', 'document', 'search'] as const);
    for (const measured of order) {
      phase = measured;
      await probe('sample-start');
      if (measured === 'search') {
        for (let index = 1; index <= 12; index++) {
          await searchAndFilter(index);
          operations.search++;
        }
      } else if (measured === 'document') {
        for (let index = 0; index < 12; index++) {
          await readDocument();
          operations.document++;
        }
      } else {
        for (let index = 0; index < 6; index++) {
          await checkLocal();
          operations.check++;
        }
      }
      await measure(true);
    }
  } catch (error) {
    await probe('report', { stage: 'failure', variant, pid, phase, operations, reason: String(error) });
  } finally {
    await quit();
  }
}
