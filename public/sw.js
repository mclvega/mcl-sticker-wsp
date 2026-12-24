/*
 * Service worker mínimo: la app es solo online (no guarda nada para usarla sin conexión).
 * Solo existe para recibir lo que se comparte desde otra app (share_target del manifiesto):
 * guarda los archivos en una caché temporal y abre la app, que los toma y la vacía.
 */
const CACHE_COMPARTIDOS = 'mcl-sticker-wsp-compartidos';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function recibirCompartidos(request) {
  try {
    const datos = await request.formData();
    const cache = await caches.open(CACHE_COMPARTIDOS);
    for (const vieja of await cache.keys()) await cache.delete(vieja);
    let n = 0;
    for (const archivo of datos.getAll('archivos')) {
      if (!(archivo instanceof File)) continue;
      await cache.put(
        `/compartido/${n++}`,
        new Response(archivo, { headers: { 'content-type': archivo.type || 'application/octet-stream', 'x-nombre': encodeURIComponent(archivo.name) } }),
      );
    }
    // Un enlace compartido (p. ej. desde GIPHY o Tenor) llega como texto.
    const texto = [datos.get('texto'), datos.get('url'), datos.get('titulo')].filter(Boolean).join(' ');
    if (texto) await cache.put('/compartido/texto', new Response(String(texto)));
  } catch {
    /* si algo falla se abre la app igual */
  }
  return Response.redirect('/?compartido=1', 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/compartir') {
    event.respondWith(recibirCompartidos(event.request));
  }
});
