import { byId } from '../dom.ts';

const shortcutsPreference = 'particle-lab:studio-shortcuts';

const shortcutActions: Readonly<Record<string, string>> = {
  ' ': 'toggle-preview',
  r: 'reset-preview',
  '1': 'mode-attractor',
  '2': 'mode-vortex',
  '?': 'studio-shortcuts',
};

export function bindStudio(): () => void {
  const events = new AbortController();
  const { signal } = events;
  const shell = byId<HTMLElement>('lab-shell');
  const hud = byId<HTMLElement>('studio-hud');
  const drawer = byId<HTMLElement>('studio-inspector');
  const toggle = byId<HTMLButtonElement>('studio-inspector-toggle');
  const showHud = byId<HTMLButtonElement>('studio-show-hud');
  const hideHud = byId<HTMLButtonElement>('studio-hide-hud');
  const theater = byId<HTMLButtonElement>('studio-theater');
  const help = byId<HTMLDialogElement>('studio-help-dialog');
  const shortcuts = byId<HTMLButtonElement>('studio-shortcuts');
  const shortcutsEnabled = byId<HTMLInputElement>('studio-shortcuts-enabled');
  try { shortcutsEnabled.checked = localStorage.getItem(shortcutsPreference) !== 'off'; }
  catch { /* Storage may be blocked by the browser. Use the checkbox for this session. */ }
  const tabs = [...drawer.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  let index = 0;
  let theaterPending = false;

  function selectTab(next: number): void {
    index = (next + tabs.length) % tabs.length;
    tabs.forEach((tab, current) => {
      const active = index === current;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute('aria-selected', String(active));
      const panel = byId<HTMLElement>(tab.getAttribute('aria-controls')!);
      panel.hidden = !active;
    });
    tabs[index].focus();
  }

  function setDrawer(open: boolean): void {
    drawer.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    (open ? tabs[index] : toggle).focus();
  }

  function setHud(visible: boolean): void {
    hud.hidden = !visible;
    showHud.hidden = visible;
    (visible ? hideHud : showHud).focus();
  }

  function syncTheater(): void {
    theater.setAttribute('aria-pressed', String(document.fullscreenElement === shell || shell.hasAttribute('data-theater')));
  }

  toggle.addEventListener('click', () => setDrawer(drawer.hidden), { signal });
  byId('studio-inspector-close').addEventListener('click', () => setDrawer(false), { signal });
  tabs.forEach((tab, i) => tab.addEventListener('click', () => selectTab(i), { signal }));
  drawer.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setDrawer(false);
      return;
    }
    if (!tabs.includes(event.target as HTMLButtonElement)) return;
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
    if (Object.hasOwn(next, event.key)) {
      event.preventDefault();
      selectTab(next[event.key as keyof typeof next]);
    }
  }, { signal });

  showHud.addEventListener('click', () => setHud(true), { signal });
  hideHud.addEventListener('click', () => setHud(false), { signal });
  shortcuts.addEventListener('click', () => { if (!help.open) help.showModal(); }, { signal });
  help.addEventListener('close', () => shortcuts.focus(), { signal });
  shortcutsEnabled.addEventListener('change', () => {
    try { localStorage.setItem(shortcutsPreference, shortcutsEnabled.checked ? 'on' : 'off'); }
    catch { /* The preference still applies until this page is closed. */ }
  }, { signal });

  document.addEventListener('fullscreenchange', syncTheater, { signal });
  theater.addEventListener('click', async () => {
    if (theaterPending) return;
    theaterPending = true;
    try {
      if (document.fullscreenElement === shell) await document.exitFullscreen();
      else if (shell.hasAttribute('data-theater')) shell.removeAttribute('data-theater');
      else if (document.fullscreenEnabled) await shell.requestFullscreen();
      else shell.setAttribute('data-theater', '');
    } catch {
      if (!signal.aborted && document.fullscreenElement !== shell) shell.setAttribute('data-theater', '');
    } finally {
      theaterPending = false;
      if (signal.aborted && document.fullscreenElement === shell) {
        void document.exitFullscreen().catch(() => {});
      } else if (!signal.aborted) {
        syncTheater();
      }
    }
  }, { signal });

  document.addEventListener('keydown', event => {
    if (!shortcutsEnabled.checked || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229
      || event.ctrlKey || event.metaKey || event.altKey || help.open) return;
    const key = event.key.toLowerCase();
    const target = event.target;
    if (target instanceof HTMLElement && (
      target.isContentEditable || target.closest('input, select, textarea, [role="slider"]')
      || key === ' ' && target.closest('button, a[href]')
    )) return;
    if (key === 'h' && !shell.hasAttribute('data-theater')) {
      event.preventDefault();
      setHud(hud.hidden);
      return;
    }
    if (key === 'f') {
      event.preventDefault();
      theater.click();
      return;
    }
    if (hud.hidden || shell.hasAttribute('data-theater')) return;
    if (key === '[' || key === ']') {
      event.preventDefault();
      if (drawer.hidden) setDrawer(true);
      else selectTab(index + (key === '[' ? -1 : 1));
      return;
    }
    const id = Object.hasOwn(shortcutActions, key) && shortcutActions[key];
    if (!id) return;
    event.preventDefault();
    byId<HTMLButtonElement>(id).click();
  }, { signal });

  return () => {
    events.abort();
    if (help.open) help.close();
    if (document.fullscreenElement === shell) void document.exitFullscreen().catch(() => {});
  };
}
