const { app, autoUpdater: nativeUpdater, dialog, shell } = require('electron');

const updateCheckTimeout = 8_000;

async function checkForStartupUpdate(updater) {
  let timeout;

  try {
    return await Promise.race([
      updater.checkForUpdates(),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Update check timed out')), updateCheckTimeout);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function downloadUpdate(updater, token) {
  let timeout;
  const stalled = new Promise((_resolve, reject) => {
    timeout = setTimeout(() => {
      reject(new Error('Update download stalled'));
      token.cancel();
    }, 60_000);
  });

  const resetTimeout = () => timeout.refresh();
  updater.on('download-progress', resetTimeout);
  try {
    await Promise.race([updater.downloadUpdate(token), stalled]);
  } finally {
    clearTimeout(timeout);
    updater.removeListener('download-progress', resetTimeout);
  }
}

function installAndRelaunch(updater) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Installer did not start')), 60_000);

    const finish = (error) => {
      clearTimeout(timeout);
      nativeUpdater.removeListener('before-quit-for-update', onQuitForUpdate);
      updater.removeListener('error', finish);

      if (error) reject(error);
      else resolve();
    };
    const onQuitForUpdate = () => finish();

    nativeUpdater.once('before-quit-for-update', onQuitForUpdate);
    updater.once('error', finish);

    try {
      updater.quitAndInstall(true, true);
    } catch (error) {
      finish(error);
    }
  });
}

const manualUpdates = process.platform === 'darwin' || Boolean(process.env.PORTABLE_EXECUTABLE_FILE);

async function checkForManualUpdate() {
  if (!app.isPackaged || !manualUpdates) return;

  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    // Portable builds may not include app-update.yml.
    autoUpdater.setFeedURL({ provider: 'github', owner: 'teampanfu', repo: 'panfu-desktop' });
    const update = await checkForStartupUpdate(autoUpdater);
    if (update?.isUpdateAvailable) return update.updateInfo.version;
  } catch (error) {
    console.warn('Update check failed:', error.message);
  }
}

async function offerDownload(window) {
  const version = await checkForManualUpdate();
  if (!version || window.isDestroyed()) return;

  const german = app.getLocale().startsWith('de');
  const { response } = await dialog.showMessageBox(window, {
    type: 'info',
    title: 'Panfu Desktop',
    message: german
      ? `Panfu Desktop ${version} ist verfügbar.`
      : `Panfu Desktop ${version} is available.`,
    buttons: german ? ['Herunterladen', 'Später'] : ['Download', 'Later'],
    cancelId: 1,
  });

  if (response === 0) {
    await shell.openExternal('https://github.com/teampanfu/panfu-desktop/releases/latest');
  }
}

async function installStartupUpdate() {
  if (!app.isPackaged || manualUpdates) return false;

  try {
    const { autoUpdater } = require('electron-updater');

    // A check that finishes after the startup deadline must leave the running version alone.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;

    const update = await checkForStartupUpdate(autoUpdater);
    if (!update?.isUpdateAvailable) return false;

    await downloadUpdate(autoUpdater, update.cancellationToken);
    await installAndRelaunch(autoUpdater);
    return true;
  } catch (error) {
    console.warn('Startup update failed:', error.message);
    return false;
  }
}

module.exports = { installStartupUpdate, offerDownload };
