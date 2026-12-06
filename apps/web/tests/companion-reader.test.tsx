import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SessionAnswerPreferences, useSingleAnswerReader } from '@shadow-mind/ui';
import { defaultAnswerPreferences } from '@shadow-mind/shared';
import type { LiveSnapshot } from '@shadow-mind/shared';

function snapshot(...ids: string[]): LiveSnapshot {
  return {
    armed: false,
    revision: 0,
    notice: null,
    cards: ids.map((id) => ({
      id,
      question: 'Question ' + id,
      text: 'Answer ' + id,
      status: 'completed',
      createdAt: Number(id),
    })),
  };
}

function Reader({ live }: { live: LiveSnapshot }) {
  const { card, cards, index, unread, select, viewport } = useSingleAnswerReader(live);
  return (
    <div>
      <div ref={viewport} tabIndex={0} data-answer={card?.id}>{card?.text}</div>
      <output>{index + 1}/{cards.length}</output>
      <button onClick={() => select(index + 1)} disabled={index === cards.length - 1}>Older</button>
      <button onClick={() => select(index - 1)} disabled={index === 0}>Newer</button>
      {index > 0 && <button onClick={() => select(0)}>{unread ? 'New answer' : 'Latest'}</button>}
    </div>
  );
}

it('shows only the selected answer and preserves its ID when a new answer arrives', () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label)!;
  try {
    act(() => root.render(<Reader live={snapshot('1', '2', '3')} />));
    expect(container.querySelector('[data-answer]')?.textContent).toBe('Answer 3');
    expect(container.querySelector('output')?.textContent).toBe('1/3');
    act(() => button('Older').click());
    expect(container.querySelector('[data-answer]')?.textContent).toBe('Answer 2');
    act(() => root.render(<Reader live={snapshot('1', '2', '3', '4')} />));
    expect(container.querySelector('[data-answer]')?.textContent).toBe('Answer 2');
    expect(container.querySelector('output')?.textContent).toBe('3/4');
    act(() => button('New answer').click());
    expect(container.querySelector('[data-answer]')?.textContent).toBe('Answer 4');
    expect(button('Newer').disabled).toBe(true);
    act(() => root.render(<Reader live={snapshot('1', '2', '3', '4', '5')} />));
    expect(container.querySelector('[data-answer]')?.textContent).toBe('Answer 5');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('applies session answer length without overwriting other preferences', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const savePreferences = vi.fn(async () => true);
  const saveInstructions = vi.fn(async () => true);
  const onApplied = vi.fn();
  try {
    act(() => root.render(
      <SessionAnswerPreferences preferences={defaultAnswerPreferences} instructions="Existing instructions"
        savePreferences={savePreferences} saveInstructions={saveInstructions} onApplied={onApplied} />,
    ));
    const select = container.querySelector('select')!;
    act(() => {
      select.value = 'detailed';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(savePreferences).toHaveBeenCalledWith({ ...defaultAnswerPreferences, length: 'detailed' });
    expect(saveInstructions).not.toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
