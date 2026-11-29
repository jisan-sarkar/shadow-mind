import { useLayoutEffect, useRef } from 'react';
export function useAutoScroll(revision: number, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (enabled && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [revision, enabled]);
  return ref;
}
