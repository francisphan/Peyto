import { useState, useCallback, useRef } from 'react';
import { InventoryItem, CSVItem } from '../types';
import { VinoshipperClient, VinoshipperApiError } from '../client/VinoshipperClient';
import { getInventoryCache, setInventoryCache } from '../services/inventoryCache';

export const useInventory = () => {
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [csvInventory, setCsvInventory] = useState<CSVItem[] | null>(null);
  const [csvFileName, setCsvFileName] = useState('');
  // Goes up whenever a CSV is chosen or cleared, so a slower read can tell it is out of date
  const latestCsv = useRef(0);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);

  // True only when `inventory` came from Vinoshipper, not from the cache or a failed load
  const [isInventoryLive, setIsInventoryLive] = useState(false);
  const latestLoad = useRef(0);

  const clearInventory = useCallback(() => {
    latestLoad.current++; // any load still in flight is now out of date
    setInventory([]);
    setLastFetched(null);
    setIsInventoryLive(false);
  }, []);

  const loadInventory = useCallback(async (clientId: string, apiKey: string): Promise<{ success: boolean; count: number; fromCache?: boolean; superseded?: boolean; error?: string }> => {
    clearInventory();
    const thisLoad = latestLoad.current;

    try {
      const client = new VinoshipperClient(apiKey);
      const data = await client.getInventory();
      setInventoryCache(clientId, data);
      if (thisLoad !== latestLoad.current) {
        return { success: false, count: 0, superseded: true };
      }
      setInventory(data);
      setLastFetched(new Date());
      setIsInventoryLive(true);
      return { success: true, count: data.length };
    } catch (error) {
      console.error('Failed to load inventory:', error);
      if (thisLoad !== latestLoad.current) {
        return { success: false, count: 0, superseded: true };
      }

      let errorMessage = 'Unknown error';
      if (error instanceof VinoshipperApiError) {
        errorMessage = error.message;
      }

      // Try to load from cache
      const cached = getInventoryCache(clientId);
      if (cached) {
        setInventory(cached.items);
        setLastFetched(cached.fetchedAt);
        return { success: false, count: cached.items.length, fromCache: true, error: errorMessage };
      }

      // No cache available
      return { success: false, count: 0, error: errorMessage };
    }
  }, [clearInventory]);

  const updateInventoryItem = useCallback((sku: string, quantity: number) => {
    setInventory(prev => {
      const existing = prev.find(i => i.sku === sku);
      if (existing) {
        return prev.map(i =>
          i.sku === sku
            ? { ...i, quantity, lastSync: new Date() }
            : i
        );
      } else {
        const csvItem = prev.find(i => i.sku === sku);
        return [...prev, { sku, name: csvItem?.name || sku, quantity, lastSync: new Date() }];
      }
    });
  }, []);

  const clearCsvInventory = useCallback(() => {
    latestCsv.current++;
    setCsvInventory(null);
    setCsvFileName('');
  }, []);

  return {
    inventory,
    setInventory,
    csvInventory,
    setCsvInventory,
    csvFileName,
    setCsvFileName,
    latestCsv,
    lastFetched,
    isInventoryLive,
    loadInventory,
    clearInventory,
    updateInventoryItem,
    clearCsvInventory,
  };
};
