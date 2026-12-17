import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LiveSnapshot } from '@shadow-mind/shared';

// Newest-first selection by immutable ID, shared by popup and web companion.
export function useSingleAnswerReader(live: LiveSnapshot | null) {
  const cards = [...(live?.cards ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  const [selected, setSelected] = useState<string | null>(null);
  const [latestWhenBrowsing, setLatestWhenBrowsing] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const index = Math.max(0, cards.findIndex(({ id }) => id === selected));
  const card = cards[index];
  const latest = cards[0]?.id;
  const unread = index > 0 && latestWhenBrowsing !== latest;
  const lastWheel = useRef(-Infinity);
  const restoreReadingFocus = useRef(false);
  const nav = useRef<{ index: number; count: number; move: (direction: number) => void }>({ index, count: cards.length, move: () => {} });
  function select(next: number) {
    if (next < 0 || next >= cards.length || next === index) return;
    if (index === 0 && next > 0) setLatestWhenBrowsing(latest ?? null);
    if (next === 0) setLatestWhenBrowsing(null);
    // Keep keyboard focus on the reader when the old card's controls unmount.
    if (document.activeElement?.closest('.b07-answer, .sm-live-answer')) restoreReadingFocus.current = true;
    setSelected(next === 0 ? null : cards[next]!.id);
  }
  useLayoutEffect(() => {
    nav.current = { index, count: cards.length, move: (direction) => select(index + direction) };
  });
  useLayoutEffect(() => {
    if (selected && !cards.some(({ id }) => id === selected)) {
      setSelected(null);
      setLatestWhenBrowsing(null);
    }
  }, [live, selected]);
  useLayoutEffect(() => {
    if (viewport.current) {
      viewport.current.scrollTop = 0;
      if (restoreReadingFocus.current) viewport.current.focus({ preventScroll: true });
    }
    restoreReadingFocus.current = false;
  }, [card?.id]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    let touch: { y: number; x: number; atTop: boolean; atBottom: boolean } | undefined;
    const atTop = () => element.scrollTop <= 2;
    const atBottom = () => element.scrollHeight - element.clientHeight - element.scrollTop <= 2;
    const move = (direction: number) => {
      const { index: position, count, move: navigate } = nav.current;
      if ((direction < 0 && position === 0) || (direction > 0 && position >= count - 1)) return false;
      restoreReadingFocus.current = document.activeElement === element;
      navigate(direction);
      return true;
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      // Nested code and table scrollers retain their own wheel handling.
      if (event.target instanceof Element && event.target.closest('pre, .b05-table, .table-scroll')) return;
      const now = performance.now();
      const fresh = now - lastWheel.current > 220;
      lastWheel.current = now;
      // A fresh gesture at the reading boundary changes exactly one answer.
      if (fresh && ((event.deltaY > 0 && atBottom()) || (event.deltaY < 0 && atTop()))) {
        if (move(Math.sign(event.deltaY))) event.preventDefault();
      }
    };
    const touchStart = (event: TouchEvent) => {
      const point = event.touches[0];
      touch = event.touches.length === 1 && point
        ? { y: point.clientY, x: point.clientX, atTop: atTop(), atBottom: atBottom() }
        : undefined;
    };
    const touchEnd = (event: TouchEvent) => {
      const start = touch;
      touch = undefined;
      const point = event.changedTouches[0];
      if (!start || !point) return;
      const dy = start.y - point.clientY;
      if (Math.abs(dy) < 36 || Math.abs(dy) <= Math.abs(start.x - point.clientX)) return;
      if ((dy > 0 && start.atBottom) || (dy < 0 && start.atTop)) move(Math.sign(dy));
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.target !== element || event.altKey || event.ctrlKey || event.metaKey) return;
      const direction = ['ArrowDown', 'PageDown'].includes(event.key) ? 1
        : ['ArrowUp', 'PageUp'].includes(event.key) ? -1 : 0;
      if (direction && (direction > 0 ? atBottom() : atTop()) && move(direction)) event.preventDefault();
    };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('touchstart', touchStart, { passive: true });
    element.addEventListener('touchend', touchEnd, { passive: true });
    element.addEventListener('keydown', keyboard);
    return () => {
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', touchStart);
      element.removeEventListener('touchend', touchEnd);
      element.removeEventListener('keydown', keyboard);
    };
  }, [card?.id]);
  return { cards, index, card, unread, viewport, select };
}
