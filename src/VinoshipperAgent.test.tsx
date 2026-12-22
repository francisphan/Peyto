import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VinoshipperAgent from './VinoshipperAgent';
import * as keyringService from './services/keyringService';

vi.mock('./services/keyringService');

const csvFile = (name: string, text: string) => {
  const file = new File([text], name, { type: 'text/csv' });
  // jsdom's File has no text()
  file.text = async () => text;
  return file;
};

describe('VinoshipperAgent', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"products":[]}', { status: 200 }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should leave the settings screen after first-time setup', async () => {
    vi.mocked(keyringService.getCredential).mockResolvedValue(null);
    render(<VinoshipperAgent />);

    await userEvent.click(screen.getByText('Manage Clients'));
    await userEvent.type(screen.getByPlaceholderText(/Client Name/), 'Test Winery');
    await userEvent.type(screen.getByPlaceholderText(/API Key/), 'key:secret');
    await userEvent.click(screen.getByRole('button', { name: 'Add Client' }));
    await screen.findByText('Test Winery');
    await userEvent.click(screen.getByText('Save & Connect'));

    await waitFor(() => expect(screen.queryByText('Save & Connect')).not.toBeInTheDocument());
  });

  it.each([
    ['rejected', async () => 'sku,quantity\nA1,N/A'],
    ['unreadable', () => Promise.reject(new Error('NotReadableError'))],
  ])('should not keep the previous CSV loaded when a new one is %s', async (_, readText) => {
    vi.mocked(keyringService.getCredential).mockResolvedValue(
      JSON.stringify([
        { id: '1', name: 'Test Winery', apiKey: 'key:secret', fulfillment: 'Hydra (NY)' },
      ])
    );
    const { container } = render(<VinoshipperAgent />);
    await screen.findByText(/Active: Test Winery/);
    // The header also renders a file input, with no handler; use the action bar's
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    const input = inputs[inputs.length - 1];

    await userEvent.upload(input, csvFile('good.csv', 'sku,quantity\nA1,24'));
    await screen.findByText(/CSV uploaded: 1 items/);
    expect(screen.getByRole('button', { name: /Sync All/ })).toBeEnabled();

    const badFile = csvFile('bad.csv', '');
    badFile.text = readText;
    await userEvent.upload(input, badFile);
    await screen.findByText(/CSV upload failed/);
    expect(screen.queryByText(/bad\.csv/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sync All/ })).toBeDisabled();
  });
});
