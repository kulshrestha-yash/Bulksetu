const { createModel } = require('./store');

const StoreSettings = createModel('StoreSettings', 'app_store_settings');
StoreSettings.getSettings = async function getSettings() {
  let settings = await StoreSettings.findOne({ singletonKey: 'GLOBAL_SETTINGS' });
  if (!settings) settings = await StoreSettings.create({ singletonKey: 'GLOBAL_SETTINGS' });
  return settings;
};

module.exports = StoreSettings;
