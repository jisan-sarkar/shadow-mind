import { useEffect, useRef } from 'react';

export function useLeaveViewer(leave: (() => void) | null): void {
  const leaveRef = useRef(leave);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    leaveRef.current = leave;
  }, [leave]);
  useEffect(() => {
    // Strict Mode replays effects without actually leaving the route.
    if (timer.current !== null) clearTimeout(timer.current);
    return () => {
      timer.current = setTimeout(() => leaveRef.current?.(), 0);
    };
  }, []);
}
