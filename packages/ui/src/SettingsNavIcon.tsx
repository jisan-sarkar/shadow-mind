const iconPaths: Record<string, string[]> = {
  ai: ['M12 3 4 7l8 4 8-4-8-4Z', 'm4 12 8 4 8-4', 'm4 17 8 4 8-4'],
  capture: ['M4 7h3l1.5-2h7L17 7h3v12H4z', 'M12 10a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z'],
  behavior: [
    'm12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3Z',
    'm19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z',
  ],
  shortcuts: [
    'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z',
    'M6 10h1m3 0h1m3 0h1m3 0h1M7 14h10',
  ],
  appearance: ['M3 4h18v13H3z', 'M8 21h8', 'M12 17v4'],
  voice: ['M4 10v4', 'M8 6v12', 'M12 3v18', 'M16 7v10', 'M20 10v4'],
  data: ['M12 3 20 6v5c0 5-3.4 8.2-8 10-4.6-1.8-8-5-8-10V6z', 'm8.5 12 2.2 2.2 4.8-5'],
  server: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 11v5', 'M12 7h.01'],
};
export function SettingsNavIcon({ section }: { section: string }) {
  return (
    <svg
      className="settings-nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {(iconPaths[section] ?? iconPaths.server!).map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}
