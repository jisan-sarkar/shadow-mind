export const themes = ['system', 'light', 'dark'] as const;
export const answerSizes = ['small', 'medium', 'large'] as const;
export const overlaySizes = ['compact', 'medium', 'large'] as const;

export type Appearance = {
  theme: (typeof themes)[number];
  answerSize: (typeof answerSizes)[number];
  overlaySize: (typeof overlaySizes)[number];
  overlayOpacity?: number;
};
export const defaultAppearance: Appearance = {
  theme: 'system',
  answerSize: 'medium',
  overlaySize: 'medium',
  overlayOpacity: 85,
};

export function readAppearance(value: unknown): Appearance {
  const saved =
    typeof value === 'object' && value !== null ? (value as Partial<Appearance>) : { theme: value };
  const { theme, answerSize, overlaySize, overlayOpacity } = saved as Partial<Appearance>;
  return {
    theme: theme === 'light' || theme === 'dark' ? theme : defaultAppearance.theme,
    answerSize:
      answerSize === 'small' || answerSize === 'large' ? answerSize : defaultAppearance.answerSize,
    overlaySize:
      overlaySize === 'compact' || overlaySize === 'large'
        ? overlaySize
        : defaultAppearance.overlaySize,
    overlayOpacity:
      typeof overlayOpacity === 'number' &&
      Number.isFinite(overlayOpacity) &&
      overlayOpacity >= 75 &&
      overlayOpacity <= 100
        ? Math.round(overlayOpacity)
        : 85,
  };
}
