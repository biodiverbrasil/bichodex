// Service worker do endereço antigo: substitui o do app (public/sw.js), apaga o cache dele e se remove.
// Só mexe nos caches do Bichodex: este endereço é dividido com outros sites.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('bichodex-')).map((key) => caches.delete(key))))
      .then(() => self.registration.unregister()),
  );
});
