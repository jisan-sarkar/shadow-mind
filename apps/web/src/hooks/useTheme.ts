import { useEffect } from 'react';
import { readTheme } from '../lib/storage';

export function useTheme() {
  useEffect(() => {
    const apply = () => {
      const theme = readTheme();
      if (theme === 'system') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
    };
    apply();
    window.addEventListener('storage', apply);
    return () => window.removeEventListener('storage', apply);
  }, []);
}
