import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsNavigation, WorkspaceHeaderActions } from '@shadow-mind/ui';

const mounted: Array<() => void> = [];
function mount(initialMenu?: 'settings' | 'more') {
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
      <WorkspaceHeaderActions initialMenu={initialMenu} onSettings={settings} onShare={share} onHistory={history} onShortcuts={shortcuts} />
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
    const settingsPanel = container.querySelector<HTMLDivElement>('.sm-settings-menu')!;
    expect(settings).not.toHaveBeenCalled();
    expect(settingsPanel.hidden).toBe(false);
    expect(panel.hidden).toBe(true);
    expect(Array.from(settingsPanel.querySelectorAll('button')).map((button) => button.textContent)).toEqual(['AI Configuration', 'AI Behavior', 'Appearance', 'Privacy & Permissions']);
    act(() => settingsPanel.querySelector('button')!.click());
    expect(settings).toHaveBeenCalledWith('ai');
    expect(settingsPanel.hidden).toBe(true);
    for (const [index, callback] of [share, history, shortcuts].entries()) {
      act(() => trigger.click());
      act(() => buttons[index]!.click());
      expect(callback).toHaveBeenCalledOnce();
      expect(panel.hidden).toBe(true);
    }
    act(() => container.querySelector<HTMLButtonElement>('.sm-settings-link')!.click());
    expect(select).toHaveBeenCalledWith('ai');
  });
  it('switches between both popovers, dismisses outside, and selects a settings section', () => {
    const { container, settings } = mount();
    const gear = container.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!;
    const more = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    const settingPanel = container.querySelector<HTMLDivElement>('.sm-settings-menu')!;
    const morePanel = container.querySelector<HTMLDivElement>('.sm-more-menu')!;
    act(() => gear.click());
    expect(document.activeElement).toBe(settingPanel.querySelector('button'));
    act(() => more.click());
    expect(settingPanel.hidden).toBe(true);
    expect(morePanel.hidden).toBe(false);
    act(() => gear.click());
    expect(morePanel.hidden).toBe(true);
    expect(settingPanel.hidden).toBe(false);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(document.activeElement).toBe(settingPanel.querySelector('button:last-child'));
    act(() => (document.activeElement as HTMLButtonElement).click());
    expect(settings).toHaveBeenCalledWith('privacy');
    expect(document.activeElement).toBe(gear);
    act(() => gear.click());
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(settingPanel.hidden).toBe(true);
  });
  it.each(['settings', 'more'] as const)('restores the %s menu when returning from its selected page', (menu) => {
    const { container } = mount(menu);
    const panel = container.querySelector<HTMLDivElement>(menu === 'settings' ? '.sm-settings-menu' : '.sm-more-menu')!;
    const other = container.querySelector<HTMLDivElement>(menu === 'settings' ? '.sm-more-menu' : '.sm-settings-menu')!;
    expect(panel.hidden).toBe(false);
    expect(other.hidden).toBe(true);
    expect(document.activeElement).toBe(panel.querySelector('button'));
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
