import { useLayoutEffect, useRef, useState } from 'react';
import type { LiveSnapshot } from '@shadow-mind/shared';

type Anchor = { id: string; offset: number; order: string[] };
const nearTop = 32;

export function useFeedScroll(live: LiveSnapshot | null, notice: string | undefined) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const anchor = useRef<Anchor | null>(null);
  const layout = useRef({ width: 0, height: 0, contentHeight: 0 });
  const following = useRef(true);
  const [atLatest, setAtLatest] = useState(true);
  const hasLive = live !== null;

  function remember() {
    const container = viewport.current;
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-answer-id]');
    if (!container || !rows) return;
    const top = container.getBoundingClientRect().top;
    const visible = Array.from(rows).find((row) => row.getBoundingClientRect().bottom > top + 1);
    const id = visible?.dataset.answerId;
    if (!visible || !id) return;
    anchor.current = {
      id,
      offset: visible.getBoundingClientRect().top - top,
      order: Array.from(rows, (row) => row.dataset.answerId!),
    };
  }
  function restore() {
    const container = viewport.current;
    if (!container) return;
    layout.current = {
      width: container.clientWidth,
      height: container.clientHeight,
      contentHeight: container.scrollHeight,
    };
    if (following.current) {
      container.scrollTop = 0;
      return;
    }
    const saved = anchor.current;
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-answer-id]');
    if (!rows || !saved) return;
    const byId = new Map(Array.from(rows, (row) => [row.dataset.answerId, row]));
    const index = saved.order.indexOf(saved.id);
    const nearby = [...saved.order.slice(0, index).reverse(), ...saved.order.slice(index + 1)];
    const target = byId.get(saved.id) ?? nearby.map((id) => byId.get(id)).find(Boolean);
    if (!target) return;
    const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    if (Math.abs(offset - saved.offset) >= 1) container.scrollTop += offset - saved.offset;
    remember();
  }
  useLayoutEffect(() => {
    if (!live) {
      following.current = true;
      anchor.current = null;
      setAtLatest(true);
    }
    restore();
  }, [live, notice]);
  useLayoutEffect(() => {
    if (!viewport.current || !list.current) return;
    const observer = new ResizeObserver(restore);
    observer.observe(viewport.current);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [hasLive]);

  function handleScroll() {
    const container = viewport.current;
    if (!container) return;
    const { width, height, contentHeight } = layout.current;
    // Reflow can clamp scrollTop and dispatch a scroll event before ResizeObserver runs.
    if (
      width !== container.clientWidth ||
      height !== container.clientHeight ||
      contentHeight !== container.scrollHeight
    ) {
      restore();
      return;
    }
    const latest = container.scrollTop <= nearTop;
    following.current = latest;
    setAtLatest(latest);
    if (!latest) remember();
  }
  function jumpToLatest() {
    following.current = true;
    anchor.current = null;
    setAtLatest(true);
    viewport.current?.scrollTo({ top: 0 });
    viewport.current?.focus({ preventScroll: true });
  }
  return { viewport, list, atLatest, handleScroll, jumpToLatest };
}
