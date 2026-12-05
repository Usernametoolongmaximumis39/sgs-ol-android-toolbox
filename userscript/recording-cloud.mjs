import { createDevAppearanceSync, createDevLedgerSync, syncGameAccountKey } from '@toolbox/src/core/dev-appearance-sync.js';
import { createManagedSync } from '@toolbox/src/core/managed-sync.js';
import { openSyncBackupCache } from '@toolbox/src/core/sync-backup-cache.js';
import { createPreferenceSync } from '@toolbox/src/core/sync-preferences.js';
import { BACKUP_RESTORED, SYNC_HISTORY_UPDATED } from '@toolbox/src/shared/sync-paths.js';

export function createRecordingCloud(window, scope, account, {
  privateHttp,
  onDownloaded = () => window.dispatchEvent(new window.CustomEvent(BACKUP_RESTORED)),
  onUpdated = kinds => window.dispatchEvent(new window.CustomEvent(SYNC_HISTORY_UPDATED, { detail: kinds })),
} = {}) {
  const gameAccountKey = id => syncGameAccountKey(window, id);
  const managed = createManagedSync(window, scope, account, gameAccountKey, privateHttp,
    { database: 'sgs-toolbox-remake-managed-sync', localNetwork: true });
  const backup = createPreferenceSync({ sync: managed, gameAccountKey, scope,
    cache: openSyncBackupCache(window, scope, 'sgs-toolbox-remake-cloud-backups'), onDownloaded, onUpdated });
  scope.listen(window, 'online', backup.reconnect);
  return { managed, backup, ledger: createDevLedgerSync(window, managed, backup), matches: createDevAppearanceSync(window, managed, backup) };
}
