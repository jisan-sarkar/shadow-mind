export const shortcutGroups = {
  Session: {
    'assistant-toggle': {
      name: 'Start / Pause / Resume',
      description: 'Control the current session',
      key: 'Alt+Shift+S',
    },
    'generate-answer': {
      name: 'Generate Answer on Demand',
      description: 'Answer the latest captured question in On-demand mode',
    },
    'stop-generation': {
      name: 'Stop Generation',
      description: 'Stop the current answer and keep any partial response',
    },
    'regenerate-answer': {
      name: 'Regenerate Last Answer',
      description: 'Create another version of the latest completed answer',
    },
    'end-session': { name: 'End Session', description: 'Stop capture and clear the session' },
  },
  Capture: {
    'audio-toggle': {
      name: 'Toggle Audio',
      description: 'Turn approved tab audio on or off',
      key: 'Alt+Shift+A',
    },
    'video-toggle': {
      name: 'Toggle Video',
      description: 'Turn approved tab visuals on or off',
      key: 'Alt+Shift+V',
    },
    'capture-and-answer': {
      name: 'Analyze Screenshot',
      description: 'Send the visible approved tab for analysis',
      key: 'Alt+Shift+X',
    },
    'capture-attachment': {
      name: 'Add Screenshot Attachment',
      description: 'Keep a screenshot for review and batch analysis',
    },
    'analyze-selection': {
      name: 'Analyze Selected Text',
      description: 'Analyze the text selected in the approved tab',
    },
  },
  Interface: {
    'focus-ask': {
      name: 'Focus Ask AI',
      description: 'Focus the composer in the overlay or popup',
    },
    'toggle-overlay': {
      name: 'Toggle In-Tab Overlay',
      description: 'Open or close the overlay in the approved tab',
    },
    'open-companion': { name: 'Open Web Companion', description: 'Open or focus the companion' },
  },
} as const;
type Groups = typeof shortcutGroups;
export type Shortcut = { [Group in keyof Groups]: keyof Groups[Group] }[keyof Groups];
export const commands = {
  ...shortcutGroups.Session,
  ...shortcutGroups.Capture,
  ...shortcutGroups.Interface,
};
export const screenshotCommand = 'capture-and-answer';
export function isShortcut(value: string): value is Shortcut {
  return Object.hasOwn(commands, value);
}
