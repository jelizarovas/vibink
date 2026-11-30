// Non-sensitive preferences shared only in memory by this local preview gallery.
const previewPreferences = window.parent.__vibinkPreviewPreferences ||= { values: {}, listeners: new Set() };
const ownPreferenceListeners = new Set();
globalThis.previewStorage = {
  local: {
    async get(keys) { const names = typeof keys === 'string' ? [keys] : keys; return Object.fromEntries((names || Object.keys(previewPreferences.values)).filter(k => k in previewPreferences.values).map(k => [k, previewPreferences.values[k]])); },
    async set(values) {
      const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { oldValue: previewPreferences.values[key], newValue: value }]));
      Object.assign(previewPreferences.values, values);
      for (const listener of previewPreferences.listeners) listener(changes, 'local');
    },
  },
  onChanged: { addListener(listener) { ownPreferenceListeners.add(listener); previewPreferences.listeners.add(listener); } },
};
window.addEventListener('pagehide', () => { for (const listener of ownPreferenceListeners) previewPreferences.listeners.delete(listener); });
