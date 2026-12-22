import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import VinoshipperAgent from './VinoshipperAgent';
import * as keyringService from './services/keyringService';
import { setInventoryCache, getInventoryCache } from './services/inventoryCache';
import { Client } from './types';

vi.mock('./services/keyringService');
vi.mock('./constants', async importOriginal => ({
  ...(await importOriginal<typeof import('./constants')>()),
  SYNC_DELAY_MS: 20,
}));

const winery = (id: string): Client => ({
  id,
  name: `Winery ${id}`,
  apiKey: `key-${id}`,
  fulfillment: 'Hydra (NY)',
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const products = (...items: [string, number][]) =>
  json({ products: items.map(([sku, quantity]) => ({ sku, name: sku, quantity })) });

describe('VinoshipperAgent', () => {
  // What GET /products answers for each account, and every write the app sends
  let inventoryOf: Record<string, () => Response | Promise<Response>>;
  let onWrite: () => Response | Promise<Response>;
  let writes: string[];

  beforeEach(() => {
    inventoryOf = {
      A: () => products(['X', 100]),
      B: () => products(['X', 100]),
    };
    onWrite = () => json({});
    writes = [];

    vi.spyOn(keyringService, 'getCredential').mockResolvedValue(
      JSON.stringify([winery('A'), winery('B')])
    );
    vi.spyOn(keyringService, 'saveCredential').mockResolvedValue();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('confirm', () => true);
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      const auth = (options.headers as Record<string, string>).Authorization;
      const id = atob(auth.replace('Basic ', '')).replace(/^key-|:$/g, '');
      if (options.method === 'GET') return inventoryOf[id]();
      writes.push(`${id} ${options.method} ${url.split('/api')[1]} ${options.body}`);
      return onWrite();
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  const renderApp = async () => {
    render(<VinoshipperAgent />);
    await screen.findByText(/Managing 2 client account/);
  };

  const upload = (name: string, text: string, readText = async () => text) => {
    // jsdom's File has no text()
    const file = Object.assign(new File([text], name), { text: readText });
    const input = screen
      .getByText('Upload CSV Inventory')
      .parentElement!.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
  };

  const removeActiveClient = () => {
    click('Manage Clients');
    fireEvent.click(screen.getByText('Winery A').closest('.flex-1')!.nextElementSibling!);
  };

  const settingsButton = () => screen.getByRole('button', { name: 'Upload CSV' }).nextElementSibling!;

  it('syncs the CSV against the live inventory', async () => {
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');
    upload('a.csv', 'sku,quantity\nX,5\nY,2');
    await screen.findByText('Loaded: a.csv');

    click(/Sync All/);
    await screen.findByText('Full sync completed successfully');

    expect(writes).toEqual([
      'A PUT /products/X {"quantity":5}',
      'A POST /products {"sku":"Y","name":"Y","quantity":2}',
    ]);
  });

  it('leaves the settings screen after first-time setup and loads the inventory', async () => {
    vi.spyOn(keyringService, 'getCredential').mockResolvedValue(null);
    render(<VinoshipperAgent />);

    click('Manage Clients');
    fireEvent.change(screen.getByPlaceholderText(/Client Name/), { target: { value: 'Winery A' } });
    fireEvent.change(screen.getByPlaceholderText(/API Key/), { target: { value: 'key-A' } });
    click('Add Client');
    await screen.findByText('Winery A');
    click('Save & Connect');

    await screen.findByText('1 products in Vinoshipper');
    expect(screen.queryByText('Save & Connect')).not.toBeInTheDocument();
  });

  it('unloads the CSV when the client it was loaded for is removed', async () => {
    await renderApp();
    upload('a.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: a.csv');

    fireEvent.click(settingsButton());
    removeActiveClient();
    await screen.findByText('Client Accounts (1)');
    click('Cancel');

    await screen.findByText('1 products in Vinoshipper');
    expect(screen.queryByText(/a\.csv/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync All/ })).toBeDisabled();
  });

  it('does not report success when items failed', async () => {
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');
    upload('a.csv', 'sku,quantity\nX,5\nY,2\nZ,3');
    await screen.findByText('Loaded: a.csv');
    onWrite = () => (writes.length === 2 ? json({}) : json({ message: 'Key revoked' }, 401));

    click(/Sync All/);
    expect(
      await screen.findByText('Sync finished for Winery A: 2 of 3 items failed')
    ).toHaveClass('text-red-700');
    await waitFor(() => expect(screen.getByRole('button', { name: /Sync All/ })).toBeEnabled());
    expect(screen.queryByText(/completed/)).not.toBeInTheDocument();
  });

  it.each([
    ['is read', (finish: () => void) => finish()],
    ['cannot be read', (_: () => void, fail: () => void) => fail()],
  ])('ignores a CSV chosen for the previous client that %s after switching', async (_, settle) => {
    let finish!: () => void;
    let fail!: () => void;
    const reading = new Promise<string>((resolve, reject) => {
      finish = () => resolve('sku,quantity\nX,5');
      fail = () => reject(new Error('NotReadableError'));
    });
    await renderApp();
    upload('a.csv', '', () => reading);
    click('Winery B');
    await screen.findByText('1 products in Vinoshipper');
    upload('b.csv', 'sku,quantity\nX,7');
    await screen.findByText('Loaded: b.csv');

    await act(async () => settle(finish, fail));

    expect(screen.getByText('Loaded: b.csv')).toBeInTheDocument();
    expect(screen.queryByText(/CSV upload failed/)).not.toBeInTheDocument();
    click(/Sync All/);
    await screen.findByText('Full sync completed successfully');
    expect(writes).toEqual(['B PUT /products/X {"quantity":7}']);
  });

  it('leaves the new client without a CSV when it has chosen none', async () => {
    let finish!: (text: string) => void;
    await renderApp();
    upload('a.csv', '', () => new Promise<string>(resolve => (finish = resolve)));
    click('Winery B');

    await act(async () => finish('sku,quantity\nX,5'));

    expect(screen.queryByText(/a\.csv/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync All/ })).toBeDisabled();
  });

  it('clears the inventory when the last client is removed', async () => {
    vi.spyOn(keyringService, 'getCredential').mockResolvedValue(JSON.stringify([winery('A')]));
    render(<VinoshipperAgent />);
    await screen.findByText('1 products in Vinoshipper');

    fireEvent.click(settingsButton());
    removeActiveClient();
    await screen.findByText('Client Accounts (0)');
    click('Cancel');

    expect(screen.getByText('No inventory loaded')).toBeInTheDocument();
  });

  it.each([
    ['is refused', () => json({ message: 'Bad key' }, 401), /Bad key/],
    ['has an unexpected format', () => json([{ sku: 'X', quantity: 100 }]), /unexpected format/],
  ])('reports the failure and does not sync when the inventory load %s', async (_, answer, reason) => {
    inventoryOf.A = answer;
    await renderApp();
    expect(await screen.findByText(reason)).toBeInTheDocument();
    upload('a.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: a.csv');

    click(/Sync All/);
    expect(await screen.findByText(/Cannot sync/)).toBeInTheDocument();
    click('Compare Inventory');
    expect(await screen.findByText(/Cannot compare/)).toBeInTheDocument();
    expect(writes).toEqual([]);

    // Saving the settings loads again, with the CSV still in place
    inventoryOf.A = () => products(['X', 100]);
    fireEvent.click(settingsButton());
    click('Save & Connect');
    await screen.findByText('1 products in Vinoshipper');
    click(/Sync All/);
    await screen.findByText('Full sync completed successfully');
    expect(writes).toEqual(['A PUT /products/X {"quantity":5}']);
  });

  it('shows cached inventory after a failed load but does not sync against it', async () => {
    setInventoryCache('A', [{ sku: 'X', name: 'X', quantity: 5 }]);
    inventoryOf.A = () => json([]);
    await renderApp();
    expect(await screen.findByText(/showing cached inventory/i)).toBeInTheDocument();
    expect(screen.getByText('1 products in Vinoshipper')).toBeInTheDocument();
    expect(getInventoryCache('A')?.items).toHaveLength(1);
    upload('a.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: a.csv');

    click(/Sync All/);
    expect(await screen.findByText(/Cannot sync/)).toBeInTheDocument();
    expect(screen.queryByText(/already in sync/)).not.toBeInTheDocument();
  });

  it("ignores a slow load that finishes after switching to another client", async () => {
    let answerA!: (response: Response) => void;
    inventoryOf.A = () => new Promise(resolve => (answerA = resolve));
    await renderApp();
    click('Winery B');
    await screen.findByText('1 products in Vinoshipper');

    answerA(products(['X', 5], ['A-only', 1]));
    await waitFor(() => expect(getInventoryCache('A')?.items).toHaveLength(2));
    expect(screen.getByText('1 products in Vinoshipper')).toBeInTheDocument();

    upload('b.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: b.csv');
    click(/Sync All/);
    await screen.findByText('Full sync completed successfully');
    expect(writes).toEqual(['B PUT /products/X {"quantity":5}']);
  });

  it('keeps the inventory of the client switched to while the settings were still being saved', async () => {
    let finishSave!: () => void;
    inventoryOf.B = () => products(['X', 5], ['B-only', 1]);
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');

    vi.spyOn(keyringService, 'saveCredential').mockReturnValue(
      new Promise(resolve => (finishSave = resolve))
    );
    fireEvent.click(settingsButton());
    click('Save & Connect');
    click('Cancel');
    click('Winery B');
    await screen.findByText('2 products in Vinoshipper');

    await act(async () => finishSave());
    await screen.findByText(/Configuration saved/);

    expect(screen.getByText('2 products in Vinoshipper')).toBeInTheDocument();
    upload('b.csv', 'sku,quantity\nX,100');
    await screen.findByText('Loaded: b.csv');
    click(/Sync All/);
    await screen.findByText('Full sync completed successfully');
    expect(writes).toEqual(['B PUT /products/X {"quantity":100}']);
  });

  it('does not show or sync against the previous client while the next one loads', async () => {
    inventoryOf.B = () => new Promise(() => {});
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');
    click('Winery B');
    expect(screen.getByText('No inventory loaded')).toBeInTheDocument();

    upload('b.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: b.csv');
    click(/Sync All/);
    expect(await screen.findByText(/Cannot sync/)).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it('does not allow changing client while a sync is running', async () => {
    let finishWrite!: (response: Response) => void;
    onWrite = () => new Promise(resolve => (finishWrite = resolve));
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');
    upload('a.csv', 'sku,quantity\nX,7');
    await screen.findByText('Loaded: a.csv');
    click(/Sync All/);
    await waitFor(() => expect(writes).toHaveLength(1));

    expect(screen.getByRole('button', { name: 'Winery B' })).toBeDisabled();
    expect(settingsButton()).toBeDisabled();

    finishWrite(json({}));
    await screen.findByText('Full sync completed successfully');
    expect(screen.getByRole('button', { name: 'Winery B' })).toBeEnabled();
    expect(settingsButton()).toBeEnabled();
  });

  it.each([
    ['rejected', async () => 'sku;quantity\nX;9'],
    ['unreadable', () => Promise.reject(new Error('NotReadableError'))],
  ])('unloads the previous CSV when a new one is %s', async (_, readText) => {
    await renderApp();
    await screen.findByText('1 products in Vinoshipper');
    upload('old.csv', 'sku,quantity\nX,5');
    await screen.findByText('Loaded: old.csv');

    upload('new.csv', '', readText);
    await screen.findByText(/CSV upload failed/);

    expect(screen.queryByText(/Loaded:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ready to sync/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync All/ })).toBeDisabled();
  });
});
