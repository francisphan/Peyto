import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VinoshipperClient } from './VinoshipperClient';

const product = { sku: 'A1', name: 'Malbec', quantity: 24 };

describe('VinoshipperClient retries', () => {
  const fetchMock = vi.fn();
  let client: VinoshipperClient;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    client = new VinoshipperClient('key:secret', 'https://api.example.com', {
      initialDelayMs: 0,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('createProduct', () => {
    it('should treat an empty successful response as success', async () => {
      fetchMock.mockImplementation(async () => new Response('', { status: 201 }));

      await expect(client.createProduct(product)).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should not resend after a successful response that is not JSON', async () => {
      fetchMock.mockImplementation(async () => new Response('<html>', { status: 200 }));

      await expect(client.createProduct(product)).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([500, 502, 503, 504])('should not resend after a %i', async status => {
      fetchMock.mockImplementation(async () => new Response('{}', { status }));

      await expect(client.createProduct(product)).rejects.toMatchObject({ statusCode: status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should not resend after a dropped connection', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(client.createProduct(product)).rejects.toThrow('Network error');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should resend after a 429', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response('{}', { status: 429 }))
        .mockResolvedValueOnce(new Response('{"sku":"A1"}', { status: 201 }));

      await expect(client.createProduct(product)).resolves.toEqual({ sku: 'A1' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('updateInventory', () => {
    // "Load failed" is what WebKit (macOS and Linux builds) reports
    it.each(['Failed to fetch', 'Load failed'])('should retry after "%s"', async message => {
      fetchMock
        .mockRejectedValueOnce(new TypeError(message))
        .mockResolvedValueOnce(new Response('{}', { status: 200 }));

      await client.updateInventory('A1', 24);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should retry after a 504', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response('{}', { status: 504 }))
        .mockResolvedValueOnce(new Response('{}', { status: 200 }));

      await client.updateInventory('A1', 24);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  it('should not treat an empty product list response as an empty inventory', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 200 }));

    await expect(client.getInventory()).rejects.toMatchObject({ name: 'VinoshipperApiError' });
  });
});
