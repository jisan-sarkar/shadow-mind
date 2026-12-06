import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

const paths = {
  audio: 'M3 10h4l5-4v12l-5-4H3zM16 9a4 4 0 0 1 0 6',
  pause: 'M9 5v14M15 5v14',
  play: 'M8 5l11 7-11 7z',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  attach: 'm8 12.5 6.7-6.7a3.2 3.2 0 0 1 4.5 4.5l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.1-8.1',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8',
  menu: 'M5 12h.01M12 12h.01M19 12h.01',
  arrow: 'M12 19V5m-6 6 6-6 6 6',
  stop: 'M6 6h12v12H6z',
  shot: 'M4 7h4l2-3h4l2 3h4v13H4zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  text: 'M4 5h16M4 12h12M4 19h16',
  video: 'M3 5h18v12H3zM8 21h8M12 17v4',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8',
  image: 'M3 3h18v18H3z M3 16l5-5 4 4 3-3 6 6 M15 8h.01',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'm5 12 4 4L19 6',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 11v5M12 7h.01',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  refresh: 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2',
  jump: 'M12 19V5 M5 12l7-7 7 7',
  short: 'M4 6h16 M4 12h10 M4 18h6',
  long: 'M4 6h16 M4 12h16 M4 18h16',
  bulb: 'M9 18h6 M10 22h4 M8 15a6 6 0 1 1 8 0l-1 3H9z',
};

export function PopupAskIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function PopupAskMenu({
  label,
  kind,
  disabled,
  children,
}: {
  label: string;
  kind: 'input' | 'answer';
  disabled?: boolean | undefined;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const menu = panel.current;
    const button = trigger.current;
    // Use viewport coordinates rather than clipping the menu in the scrollable feed/composer.
    function place() {
      if (!button.isConnected || !menu.isConnected) return;
      const rect = button.getBoundingClientRect();
      const viewport = document.documentElement;
      const width = Math.min(210, Math.max(80, viewport.clientWidth - 16));
      const above = rect.top - 12;
      const below = viewport.clientHeight - rect.bottom - 12;
      if (rect.bottom < 0 || rect.top > viewport.clientHeight) {
        setOpen(false);
        return;
      }
      const naturalHeight = menu.scrollHeight + 2;
      const up =
        kind === 'input'
          ? above >= Math.min(naturalHeight, 120) || above > below
          : below < naturalHeight && above > below;
      const left = Math.max(
        8,
        Math.min(
          viewport.clientWidth - width - 8,
          kind === 'input' ? rect.left : rect.right - width,
        ),
      );
      const maxHeight = Math.max(40, up ? above : below);
      Object.assign(menu.style, {
        position: 'fixed',
        left: left + 'px',
        right: 'auto',
        width: width + 'px',
        maxWidth: width + 'px',
        top: up ? 'auto' : rect.bottom + 5 + 'px',
        bottom: up ? viewport.clientHeight - rect.top + 5 + 'px' : 'auto',
        maxHeight: maxHeight + 'px',
        overflowY: 'auto',
      });
    }
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      menu.removeAttribute('style');
    };
  }, [open, kind]);
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLElement>('button:not(:disabled), summary')
      ?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setOpen(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
        event.stopPropagation();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const items = Array.from(
          panel.current?.querySelectorAll<HTMLElement>(
            ':scope > button:not(:disabled), :scope > details > summary',
          ) ?? [],
        );
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (index < 0 || !items.length) return;
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={anchor} className="b05-menu-anchor">
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-controls={id}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <PopupAskIcon name="menu" />
      </button>
      <div ref={panel} id={id} className={'b05-menu b05-' + kind + '-menu'} hidden={!open}>
        {children(close)}
      </div>
    </div>
  );
}
