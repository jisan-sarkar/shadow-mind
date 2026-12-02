import { useLayoutEffect, useRef } from 'react';
export function useAutoScroll(revision: string, enabled: boolean, selected: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!enabled || !ref.current) return;
    ref.current.scrollTop = ref.current.scrollHeight;
  }, [revision, enabled, selected]);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !enabled) return;
    // CSS hides the transcript on small screens. Its size changes when reopened.
    const observer = new ResizeObserver(() => {
      if (panel.clientHeight > 0) panel.scrollTop = panel.scrollHeight;
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [enabled]);
  return ref;
}
