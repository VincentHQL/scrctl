const api = window.scrctl;

if (api) {
  document.getElementById('platform').textContent = api.platform;
  document.getElementById('electron').textContent = api.versions.electron;
  document.getElementById('chrome').textContent = api.versions.chrome;
  document.getElementById('node').textContent = api.versions.node;
}
