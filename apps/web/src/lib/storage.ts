export function readTheme(): 'system' | 'light' | 'dark' {
  try {
    const value = localStorage.getItem('shadow-mind.theme');
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
