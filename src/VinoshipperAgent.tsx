import React, { useState, useRef, useEffect } from 'react';
import { Client } from './types';
import { parseCSV, CSVParseError } from './utils/csvParser';
import {
  useClients,
  useInventory,
  useSyncLogs,
  useConfiguration,
} from './hooks';
import {
  performFullSync,
  performPartialSync,
  checkAllClients,
} from './services';
import { migrateFromLocalStorage } from './services/keyringService';
import {
  Header,
  Settings,
  SimpleActionBar,
  InventoryPanel,
} from './components';

const VinoshipperAgent: React.FC = () => {
  const [showSettings, setShowSettings] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    isConfigured,
    setIsConfigured,
  } = useConfiguration();

  const {
    clients,
    selectedClient,
    setSelectedClient,
    loadClients,
    saveClients,
    addClient,
    removeClient,
    switchClient,
  } = useClients();

  const {
    inventory,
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
  } = useInventory();

  const { syncLogs, addSyncLog } = useSyncLogs();

  const refreshInventory = async (client: Client) => {
    const result = await loadInventory(client.id, client.apiKey);
    if (result.success || result.superseded) return;

    addSyncLog(
      `Failed to load inventory for ${client.name}: ${result.error}` +
        (result.fromCache ? ' (showing cached inventory)' : ''),
      'error'
    );
  };

  // Without live inventory, a sync would create products that already exist or skip ones that differ
  const requireLiveInventory = (client: Client, action: string): boolean => {
    if (!isInventoryLive) {
      addSyncLog(
        `Cannot ${action}: inventory for ${client.name} is not loaded from Vinoshipper. ` +
          'If loading failed, open Settings and click Save & Connect to try again.',
        'error'
      );
    }
    return isInventoryLive;
  };

  // Initialize on mount
  useEffect(() => {
    const initialize = async () => {
      // Attempt to migrate from localStorage to keyring
      try {
        const migrated = await migrateFromLocalStorage();
        if (migrated) {
          console.log('Successfully migrated credentials to secure storage');
        }
      } catch (error) {
        console.error('Migration failed:', error);
      }

      // Load clients
      const savedClients = await loadClients();

      if (savedClients.length > 0) {
        setIsConfigured(true);
        addSyncLog(`Managing ${savedClients.length} client account(s). Active: ${savedClients[0].name}`, 'info');
        refreshInventory(savedClients[0]);
      }
    };

    initialize();
  }, []);

  // Demo mode handler
  const handleEnterDemoMode = async () => {
    // Set up demo clients
    const demoClients: Client[] = [
      { id: 'demo-1', name: 'Demo Winery', apiKey: 'demo-key', fulfillment: 'Hydra (NY)' },
      { id: 'demo-2', name: 'Sample Vineyards', apiKey: 'demo-key-2', fulfillment: 'ShipEz (CA)' },
    ];

    await saveClients(demoClients);
    setSelectedClient(demoClients[0]);
    setIsDemoMode(true);
    setIsConfigured(true);

    addSyncLog('Demo mode activated with 2 sample accounts', 'success');
  };

  // Handlers
  const handleSaveConfiguration = async () => {
    if (clients.length === 0) {
      alert('Please add at least one client account');
      return;
    }

    // Start before the save: the user can cancel and switch client while it runs
    if (selectedClient) {
      refreshInventory(selectedClient);
    }

    try {
      await saveClients(clients);
      setIsConfigured(true);
      setShowSettings(false);
      addSyncLog(`Configuration saved! Managing ${clients.length} client(s)`, 'success');
    } catch (error) {
      console.error('Failed to save configuration:', error);
      alert('Failed to save configuration. Please try again.');
    }
  };

  const handleAddClient = async (name: string, apiKey: string, fulfillment: string) => {
    try {
      const newClient = await addClient(name, apiKey, fulfillment);
      addSyncLog(`Added client: ${newClient.name}`, 'success');
    } catch (error) {
      console.error('Failed to add client:', error);
      alert('Failed to add client. Please try again.');
    }
  };

  const handleRemoveClient = async (clientId: string) => {
    try {
      const updatedClients = await removeClient(clientId);

      if (selectedClient?.id === clientId) {
        clearCsvInventory();
        if (updatedClients.length > 0) {
          refreshInventory(updatedClients[0]);
        } else {
          clearInventory();
        }
      }
    } catch (error) {
      console.error('Failed to remove client:', error);
      alert('Failed to remove client. Please try again.');
    }
  };

  const handleSwitchClient = (client: Client) => {
    switchClient(client);
    addSyncLog(`Switched to client: ${client.name}`, 'info');
    refreshInventory(client);
    clearCsvInventory();
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !selectedClient) return;

    const thisCsv = ++latestCsv.current;

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    try {
      const parsed = parseCSV(await file.text());
      if (thisCsv !== latestCsv.current) return;
      setCsvInventory(parsed);
      setCsvFileName(file.name);
      addSyncLog(`CSV uploaded: ${parsed.length} items for ${selectedClient.name}`, 'success');
    } catch (error) {
      if (thisCsv !== latestCsv.current) return;
      clearCsvInventory();
      const errorMsg = error instanceof CSVParseError ? error.message : String(error);
      addSyncLog(`CSV upload failed: ${errorMsg}`, 'error');
    }
  };

  const handleSyncAll = async () => {
    if (!csvInventory || !selectedClient || isProcessing) return;
    if (!requireLiveInventory(selectedClient, 'sync')) return;

    setIsProcessing(true);
    addSyncLog('Starting full sync...', 'info');

    try {
      const failed = await performFullSync(selectedClient, csvInventory, inventory, {
        onLog: addSyncLog,
        onInventoryUpdate: updateInventoryItem,
      });
      if (failed === 0) {
        addSyncLog('Full sync completed successfully', 'success');
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      addSyncLog(`Sync failed: ${errorMsg}`, 'error');
    }

    setIsProcessing(false);
  };

  const handleCompare = () => {
    if (!csvInventory || !selectedClient) return;
    if (!requireLiveInventory(selectedClient, 'compare')) return;

    addSyncLog('Comparing CSV with Vinoshipper inventory...', 'info');

    const differences = csvInventory.filter(csvItem => {
      const vItem = inventory.find(i => i.sku === csvItem.sku);
      return !vItem || vItem.quantity !== csvItem.quantity;
    });

    if (differences.length === 0) {
      addSyncLog('✓ Inventories match perfectly!', 'success');
    } else {
      addSyncLog(`Found ${differences.length} item(s) with different quantities`, 'info');
      differences.slice(0, 5).forEach(item => {
        const vItem = inventory.find(i => i.sku === item.sku);
        if (vItem) {
          addSyncLog(`  ${item.sku}: CSV=${item.quantity}, Vinoshipper=${vItem.quantity}`, 'info');
        } else {
          addSyncLog(`  ${item.sku}: Not in Vinoshipper`, 'info');
        }
      });
      if (differences.length > 5) {
        addSyncLog(`  ... and ${differences.length - 5} more`, 'info');
      }
    }
  };

  const handleCheckAllClients = async () => {
    if (isProcessing) return;

    setIsProcessing(true);
    addSyncLog('Checking inventory for all clients...', 'info');

    try {
      await checkAllClients(clients, addSyncLog);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      addSyncLog(`Check failed: ${errorMsg}`, 'error');
    }

    setIsProcessing(false);
  };

  // Render settings screen
  if (showSettings || !isConfigured) {
    return (
      <Settings
        clients={clients}
        onAddClient={handleAddClient}
        onRemoveClient={handleRemoveClient}
        onSave={handleSaveConfiguration}
        onCancel={isConfigured ? () => setShowSettings(false) : undefined}
        onDemoMode={handleEnterDemoMode}
        isConfigured={isConfigured}
      />
    );
  }

  // Render main interface
  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-900 via-purple-800 to-indigo-900 p-4">
      <div className="max-w-7xl mx-auto">
        <div className="bg-white rounded-lg shadow-2xl overflow-hidden">
          <Header
            clients={clients}
            selectedClient={selectedClient}
            onClientSwitch={handleSwitchClient}
            onUpload={() => fileInputRef.current?.click()}
            onSettings={() => setShowSettings(true)}
            csvFileName={csvFileName}
            csvItemCount={csvInventory?.length || 0}
            onClearCsv={() => {
              clearCsvInventory();
              addSyncLog('CSV cleared', 'info');
            }}
            isProcessing={isProcessing}
            fileInputRef={fileInputRef}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={handleFileUpload}
            style={{ display: 'none' }}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
            <SimpleActionBar
              selectedClient={selectedClient}
              csvFileName={csvFileName}
              hasCsvData={!!csvInventory && csvInventory.length > 0}
              onFileUpload={handleFileUpload}
              onSyncAll={handleSyncAll}
              onCompare={handleCompare}
              onCheckAllClients={handleCheckAllClients}
              isProcessing={isProcessing}
              fileInputRef={fileInputRef}
            />

            <div className="lg:col-span-2">
              <InventoryPanel
                selectedClient={selectedClient}
                inventory={inventory}
                csvInventory={csvInventory}
                syncLogs={syncLogs}
                lastFetched={lastFetched}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VinoshipperAgent;
