import { useLayoutEffect, useRef, useState } from 'react';
import type { LiveSnapshot } from '@shadow-mind/shared';

type Anchor = { id: string; offset: number; order: string[] };
const nearLatest = 32;

export function useFeedScroll(
  live: LiveSnapshot | null,
  notice: string | undefined,
  visible = true,
) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const anchor = useRef<Anchor | null>(null);
  const layout = useRef({ width: 0, height: 0, contentHeight: 0 });
  const restoredTop = useRef<number | null>(null);
  const following = useRef(true);
  const bottomOfAnswer = useRef<string | null>(null);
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
      const newest = list.current?.lastElementChild;
      const bottom = container.scrollHeight - container.clientHeight;
      // Start a new answer at its question when the entire card cannot fit in the feed.
      const start =
        newest && bottomOfAnswer.current !== newest.getAttribute('data-answer-id')
          ? newest.getBoundingClientRect().top -
            container.getBoundingClientRect().top +
            container.scrollTop
          : bottom;
      container.scrollTop = Math.min(start, bottom);
      restoredTop.current = container.scrollTop;
      return;
    }
    const saved = anchor.current;
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-answer-id]');
    if (!rows || !saved) return;
    const byId = new Map(Array.from(rows, (row) => [row.dataset.answerId, row]));
    const index = saved.order.indexOf(saved.id);
    const nearby = [...saved.order.slice(0, index).reverse(), ...saved.order.slice(index + 1)];
    const sameRow = byId.get(saved.id);
    const target = sameRow ?? nearby.map((id) => byId.get(id)).find(Boolean);
    if (!target) return;
    const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    if (Math.abs(offset - saved.offset) >= 0.5) container.scrollTop += offset - saved.offset;
    restoredTop.current = container.scrollTop;
    if (!sameRow) remember();
  }
  useLayoutEffect(() => {
    if (!live) {
      following.current = true;
      anchor.current = null;
      bottomOfAnswer.current = null;
      restoredTop.current = null;
      setAtLatest(true);
    }
    restore();
  }, [live, notice, visible]);
  useLayoutEffect(() => {
    if (!viewport.current || !list.current) return;
    const observer = new ResizeObserver(restore);
    observer.observe(viewport.current);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [hasLive, visible]);

  function handleScroll() {
    const container = viewport.current;
    if (!container) return;
    const adjusted = restoredTop.current;
    restoredTop.current = null;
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
    // A restore can dispatch a scroll event. Keep the original anchor across repeated reflows.
    if (adjusted === container.scrollTop) return;
    const latest =
      container.scrollHeight - container.clientHeight - container.scrollTop <= nearLatest;
    following.current = latest;
    setAtLatest(latest);
    if (latest) {
      bottomOfAnswer.current =
        list.current?.lastElementChild?.getAttribute('data-answer-id') ?? null;
    } else remember();
  }
  function jumpToLatest() {
    following.current = true;
    anchor.current = null;
    bottomOfAnswer.current = list.current?.lastElementChild?.getAttribute('data-answer-id') ?? null;
    setAtLatest(true);
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    viewport.current?.focus({ preventScroll: true });
  }
  return { viewport, list, atLatest, handleScroll, jumpToLatest };
}
