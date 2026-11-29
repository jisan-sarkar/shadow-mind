import { useEffect, useState } from 'react';
import { readTheme, writeTheme } from '../lib/storage';
import type { Theme } from '../lib/storage';
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    writeTheme(theme);
  }, [theme]);
  return { theme, setTheme };
}
