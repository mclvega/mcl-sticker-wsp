import './style.css';

import { app } from './app';
import { aplicarPreferencias } from './storage';
import { pantallaAudio, usarAudio } from './ui/audio';
import { pantallaConfiguracion } from './ui/configuracion';
import { conCarga } from './ui/carga';
import { avisar } from './ui/dom';
import { pantallaGif, usarArchivos } from './ui/gif';
import { pantallaResultado } from './ui/resultado';
import { esVisual, tipoDe } from './media/visual';
import { enlacePegado } from './core/giphy';
import { descargarDeInternet } from './media/visual';

aplicarPreferencias(app.preferencias);

app.raiz = document.getElementById('app')!;
app.registrar('gif', pantallaGif);
app.registrar('audio', pantallaAudio);
app.registrar('resultado', pantallaResultado);
app.registrar('configuracion', pantallaConfiguracion);
app.ir('gif');

/*
 * Archivos compartidos desde otra app (share_target del manifiesto): el service worker los dejó
 * en una caché temporal. Imágenes y videos van al paso 1; un audio, al paso 2.
 */
const CACHE_COMPARTIDOS = 'mcl-sticker-wsp-compartidos';

async function tomarCompartidos(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE_COMPARTIDOS);
  const visuales: { archivo: Blob; nombre: string }[] = [];
  const audios: { archivo: Blob; nombre: string }[] = [];
  let texto = '';
  for (const peticion of await cache.keys()) {
    const r = await cache.match(peticion);
    if (!r) continue;
    if (peticion.url.endsWith('/texto')) {
      texto = await r.text();
      continue;
    }
    const nombre = decodeURIComponent(r.headers.get('x-nombre') ?? 'compartido');
    const archivo = new Blob([await r.arrayBuffer()], { type: r.headers.get('content-type') ?? '' });
    (esVisual(tipoDe(archivo, nombre)) ? visuales : audios).push({ archivo, nombre });
  }
  await caches.delete(CACHE_COMPARTIDOS);

  // Un enlace de GIPHY o Tenor compartido como texto.
  const enlace = !visuales.length && texto ? enlacePegado(texto) : null;
  if (enlace) {
    try {
      visuales.push(await descargarDeInternet(enlace, 'compartido'));
    } catch {
      avisar('No se pudo descargar el GIF compartido.', 4000);
    }
  }
  if (visuales.length) await usarArchivos(visuales);
  if (audios.length) {
    const a = audios[0];
    if (await usarAudio(a.archivo, a.nombre, 'archivo')) {
      if (app.proyecto.visuales.length) app.ir('audio');
      else avisar('Audio listo. Ahora elige el GIF.', 3500);
    }
  } else if (visuales.length && app.actual === 'gif') {
    app.refrescar();
  }
}

if (new URLSearchParams(location.search).has('compartido')) {
  history.replaceState(null, '', '/');
  void conCarga('Abriendo lo compartido…', () => tomarCompartidos()).catch(() => avisar('No se pudo abrir lo compartido.', 4000));
}

// Service worker mínimo: solo recibe lo compartido desde otras apps (la app no funciona sin conexión).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
