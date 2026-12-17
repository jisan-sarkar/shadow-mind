import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PairingForm } from '../src/components/PairingForm';
import { pairSession } from '../src/lib/api';

const mounted: Array<() => void> = [];
function mount() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const pair = vi.fn(async () => {});
  act(() => root.render(<PairingForm busy={false} notice="" onPair={pair} />));
  mounted.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return { container, pair };
}
afterEach(() => {
  mounted.splice(0).forEach((close) => close());
  vi.unstubAllGlobals();
});

describe('pairing', () => {
  it('requires a code and uses a numeric field', () => {
    const { container } = mount();
    expect(container.querySelector('button')?.disabled).toBe(true);
    expect(container.querySelector('input[inputmode=numeric]')).not.toBeNull();
    expect(container.querySelector('input[type=checkbox]')).toBeNull();
    expect(container.querySelector('label[for=pair-code]')?.textContent).toBe('Pairing code');
  });
  it('rejects malformed codes before networking', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(pairSession('bad', new AbortController().signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('propagates cancellation to the pending pairing fetch', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(
      (_url: string, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new Error('Aborted')), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const pending = pairSession('012345', controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('uses the same-origin pairing route and rejects invalid credentials', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ token: 'bad' }) }));
    vi.stubGlobal('fetch', fetcher);
    await expect(pairSession('012345', new AbortController().signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledWith(
      '/api/sessions/pair',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      }),
    );
  });
});
