import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';

const paths = {
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l.8 2.5 2.6 1.5 2.6-.6 2 3.5-1.8 2v2.2l1.8 2-2 3.5-2.6-.6-2.6 1.5L15 23H9l-.8-2.5-2.6-1.5-2.6.6-2-3.5 1.8-2v-2.2L1 10l2-3.5 2.6.6 2.6-1.5Z',
  menu: 'M5 12h.01M12 12h.01M19 12h.01',
  share: 'M12 16V3m-5 5 5-5 5 5M5 13v7h14v-7',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  shortcuts: 'M3 6h18v12H3zM6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10',
  ai: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  behavior: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9M10 3v6m4 0v6m-7 0v6',
  appearance: 'M3 4h18v16H3zM12 10h9v10',
  privacy: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z',
  chevron: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6 6 18',
};

export const workspaceSettings = [
  ['ai', 'AI Configuration'],
  ['behavior', 'AI Behavior'],
  ['appearance', 'Appearance'],
  ['privacy', 'Privacy & Permissions'],
] as const;

export type WorkspaceSetting = (typeof workspaceSettings)[number][0];

export const workspaceActions = [
  ['share', 'Share session'],
  ['history', 'Session history'],
  ['shortcuts', 'Keyboard shortcuts'],
] as const;

export function WorkspaceIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

export function SettingsNavigation({ onSelect }: { onSelect: (section: WorkspaceSetting) => void }) {
  return (
    <nav className="sm-settings-navigation" aria-label="Settings categories">
      {workspaceSettings.map(([key, label]) => (
        <button key={key} className="nested-link sm-settings-link" type="button" onClick={() => onSelect(key)}>
          <WorkspaceIcon name={key} />
          <span>{label}</span>
          <WorkspaceIcon name="chevron" />
        </button>
      ))}
    </nav>
  );
}

export type WorkspaceMenu = 'settings' | 'more';

export function WorkspaceHeaderActions({
  onSettings,
  onShare,
  onHistory,
  onShortcuts,
  onOpen,
  triggerRef,
  initialMenu,
  iconSize = 16,
}: {
  onSettings: (section: WorkspaceSetting) => void;
  onShare: () => void;
  onHistory: () => void;
  onShortcuts: () => void;
  onOpen?: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  initialMenu?: WorkspaceMenu | undefined;
  iconSize?: number;
}) {
  const [open, setOpen] = useState<WorkspaceMenu | null>(initialMenu ?? null);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const localTrigger = useRef<HTMLButtonElement>(null);
  const moreTrigger = triggerRef ?? localTrigger;
  const settingsPanel = useRef<HTMLDivElement>(null);
  const morePanel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const panel = open === 'settings' ? settingsPanel.current : morePanel.current;
    const trigger = open === 'settings' ? settingsTrigger.current : moreTrigger.current;
    panel?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel?.contains(event.target) &&
        !settingsTrigger.current?.contains(event.target) &&
        !moreTrigger.current?.contains(event.target)
      ) {
        setOpen(null);
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(null);
        trigger?.focus({ preventScroll: true });
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const buttons = Array.from(panel?.querySelectorAll('button') ?? []);
        const index = buttons.findIndex((button) => button === document.activeElement);
        if (index < 0 || !buttons.length) return;
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open, moreTrigger]);

  function toggle(menu: WorkspaceMenu) {
    if (open !== menu) onOpen?.();
    setOpen(open === menu ? null : menu);
  }

  function choose(menu: WorkspaceMenu, action: () => void) {
    setOpen(null);
    (menu === 'settings' ? settingsTrigger : moreTrigger).current?.focus({ preventScroll: true });
    action();
  }

  const actions = { share: onShare, history: onHistory, shortcuts: onShortcuts };
  return (
    <>
      <button
        ref={settingsTrigger}
        className="icon sm-action-trigger"
        type="button"
        aria-label="Settings"
        title="Settings"
        aria-expanded={open === 'settings'}
        aria-controls={id + '-settings'}
        onClick={() => toggle('settings')}
      >
        <WorkspaceIcon name="settings" size={iconSize} />
      </button>
      <button
        ref={moreTrigger}
        className="icon sm-action-trigger"
        type="button"
        aria-label="More actions"
        title="More actions"
        aria-expanded={open === 'more'}
        aria-controls={id + '-more'}
        onClick={() => toggle('more')}
      >
        <WorkspaceIcon name="menu" size={iconSize} />
      </button>
      <div
        id={id + '-settings'}
        ref={settingsPanel}
        hidden={open !== 'settings'}
        className="sm-workspace-menu sm-settings-menu b04-popover"
        role="group"
        aria-label="Settings categories"
      >
        {workspaceSettings.map(([key, label]) => (
          <button key={key} type="button" onClick={() => choose('settings', () => onSettings(key))}>
            <WorkspaceIcon name={key} />
            <span>{label}</span>
            <WorkspaceIcon name="chevron" size={13} />
          </button>
        ))}
      </div>
      <div
        id={id + '-more'}
        ref={morePanel}
        hidden={open !== 'more'}
        className="sm-workspace-menu sm-more-menu b04-popover b04-more"
        role="group"
        aria-label="More actions"
      >
        {workspaceActions.map(([key, label]) => (
          <button key={key} type="button" onClick={() => choose('more', actions[key])}>
            <WorkspaceIcon name={key} />
            <span>{label}</span>
            <WorkspaceIcon name="chevron" size={13} />
          </button>
        ))}
      </div>
    </>
  );
}
