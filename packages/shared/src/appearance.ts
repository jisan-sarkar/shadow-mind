export const themes = ['system', 'light', 'dark'] as const;
export const answerSizes = ['small', 'medium', 'large'] as const;
export const overlaySizes = ['compact', 'medium', 'large'] as const;

export type Appearance = {
  theme: (typeof themes)[number];
  answerSize: (typeof answerSizes)[number];
  overlaySize: (typeof overlaySizes)[number];
};
export const defaultAppearance: Appearance = {
  theme: 'system',
  answerSize: 'medium',
  overlaySize: 'medium',
};

export function readAppearance(value: unknown): Appearance {
  const saved =
    typeof value === 'object' && value !== null ? (value as Partial<Appearance>) : { theme: value };
  const { theme, answerSize, overlaySize } = saved as Partial<Appearance>;
  return {
    theme: theme === 'light' || theme === 'dark' ? theme : defaultAppearance.theme,
    answerSize:
      answerSize === 'small' || answerSize === 'large' ? answerSize : defaultAppearance.answerSize,
    overlaySize:
      overlaySize === 'compact' || overlaySize === 'large'
        ? overlaySize
        : defaultAppearance.overlaySize,
  };
}
