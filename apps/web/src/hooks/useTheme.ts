import { useEffect } from 'react';
import { appearanceChanged, readWebAppearance } from '../lib/storage';

export function useTheme() {
  useEffect(() => {
    const apply = () => {
      const { theme, answerSize } = readWebAppearance();
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.answerSize = answerSize;
    };
    apply();
    window.addEventListener('storage', apply);
    window.addEventListener(appearanceChanged, apply);
    return () => {
      window.removeEventListener('storage', apply);
      window.removeEventListener(appearanceChanged, apply);
    };
  }, []);
}
