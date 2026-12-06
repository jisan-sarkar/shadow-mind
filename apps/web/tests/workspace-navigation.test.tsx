import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsNavigation, WorkspaceHeaderActions } from '@shadow-mind/ui';

const mounted: Array<() => void> = [];
function mount() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const settings = vi.fn();
  const share = vi.fn();
  const history = vi.fn();
  const shortcuts = vi.fn();
  const select = vi.fn();
  act(() => root.render(
    <div className="sm-header-host">
      <WorkspaceHeaderActions onSettings={settings} onShare={share} onHistory={history} onShortcuts={shortcuts} />
      <SettingsNavigation onSelect={select} />
    </div>,
  ));
  mounted.push(() => { act(() => root.unmount()); container.remove(); });
  return { container, settings, share, history, shortcuts, select };
}
afterEach(() => mounted.splice(0).forEach((close) => close()));

describe('approved workspace navigation', () => {
  it('keeps the approved options and invokes the shared handlers', () => {
    const { container, settings, share, history, shortcuts, select } = mount();
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    const panel = container.querySelector<HTMLDivElement>('.sm-more-menu')!;
    const buttons = Array.from(panel.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual(['Share session', 'Session history', 'Keyboard shortcuts']);
    expect(Array.from(container.querySelectorAll('.sm-settings-link')).map((button) => button.textContent)).toEqual(['AI Configuration', 'AI Behavior', 'Appearance', 'Privacy & Permissions']);
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!.click());
    expect(settings).toHaveBeenCalledOnce();
    for (const [index, callback] of [share, history, shortcuts].entries()) {
      act(() => trigger.click());
      act(() => buttons[index]!.click());
      expect(callback).toHaveBeenCalledOnce();
      expect(panel.hidden).toBe(true);
    }
    act(() => container.querySelector<HTMLButtonElement>('.sm-settings-link')!.click());
    expect(select).toHaveBeenCalledWith('ai');
  });
  it('supports keyboard navigation and focus restoration', () => {
    const { container } = mount();
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    const panel = container.querySelector<HTMLDivElement>('.sm-more-menu')!;
    const buttons = panel.querySelectorAll('button');
    act(() => trigger.click());
    expect(document.activeElement).toBe(buttons[0]);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(document.activeElement).toBe(buttons[2]);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });
});
