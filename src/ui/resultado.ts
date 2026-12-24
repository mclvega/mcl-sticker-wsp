import { app } from '../app';
import { CALIDADES, LADO_CUADRADO } from '../core/visual';
import { compartir, descargar, puedeCompartir, URL_WHATSAPP_WEB } from '../media/compartir';
import { cancelar, ErrorCancelado, exportar } from '../media/ffmpeg';
import { mostrarCarga } from './carga';
import { barraInferior, cabecera, formatearPeso } from './comun';
import { avisar, boton, h } from './dom';

/*
 * Paso 3: crear el MP4 con ffmpeg.wasm y compartirlo en WhatsApp.
 * El video se crea una sola vez: si se vuelve a esta pantalla sin cambiar nada, se reutiliza.
 */

/** Exportación en curso (sobrevive a redibujar la pantalla). */
let enCurso: Promise<void> | null = null;
let error: string | null = null;

/** Crea el video mostrando la pantalla de carga (con «Cancelar») hasta que termina. */
function crearVideo(): void {
  if (enCurso) return;
  error = null;
  const proyecto = app.proyecto;
  let cancelando = false;
  const carga = mostrarCarga('Preparando…', {
    fraccion: 0,
    ayuda: 'Todo se hace en tu teléfono: tus archivos no se suben a ningún lado. La primera vez se descarga el motor de video (unos 35 MB).',
    cancelar: () => {
      cancelando = true;
      cancelar();
    },
  });
  enCurso = exportar(proyecto, app.preferencias.calidad, (f, t) => carga.actualizar(f, t))
    .then(({ archivo, duracion }) => {
      // Si mientras tanto se empezó otro proyecto, este video ya no sirve.
      if (app.proyecto !== proyecto) return;
      app.descartarResultado();
      proyecto.resultado = { archivo, url: URL.createObjectURL(archivo), duracion };
    })
    .catch((e: unknown) => {
      if (cancelando || e instanceof ErrorCancelado) return;
      console.error(e);
      error = 'No se pudo crear el video. Prueba con la calidad Ligera (⚙) o con otro GIF o audio.';
    })
    .finally(() => {
      enCurso = null;
      carga.cerrar();
      if (cancelando) {
        avisar('Se canceló la creación del video.');
        if (app.actual === 'resultado') app.ir('audio');
      } else if (app.actual === 'resultado') app.refrescar();
    });
}

/** Detrás de la pantalla de carga queda el paso 3 con su cabecera. */
function pantallaCreando(raiz: HTMLElement): void {
  raiz.append(cabecera('resultado'), h('section', { class: 'seccion' }, h('h2', { class: 'subtitulo', text: '🎬 Creando tu video…' })));
}

function pantallaError(raiz: HTMLElement): () => void {
  raiz.append(
    cabecera('resultado'),
    h('section', { class: 'seccion' }, h('p', { class: 'aviso-fijo', text: `⚠️ ${error}` })),
    barraInferior(
      boton('Volver', () => app.ir('audio'), { icono: '◀', variante: 'secundario' }),
      boton('Reintentar', () => {
        crearVideo();
        app.refrescar();
      }, { icono: '↻', variante: 'primario' }),
    ),
  );
  // Al salir se olvida el error: la próxima vez se vuelve a intentar.
  return () => {
    if (!enCurso) error = null;
  };
}

export function pantallaResultado(raiz: HTMLElement): void | (() => void) {
  const p = app.proyecto;
  if (!p.visuales.length || !p.audio) {
    queueMicrotask(() => app.ir(p.visuales.length ? 'audio' : 'gif'));
    return;
  }
  if (!p.resultado) {
    if (error && !enCurso) return pantallaError(raiz);
    crearVideo();
    return pantallaCreando(raiz);
  }

  const r = p.resultado;
  const video = h('video', { class: 'video-final', src: r.url, controls: true, loop: true, playsinline: true, autoplay: true }) as HTMLVideoElement;
  void video.play().catch(() => undefined); // sin gesto previo el navegador puede no dejar que suene: se toca ▶

  const sePuedeCompartir = puedeCompartir(r.archivo);
  const enviar = boton('Compartir en WhatsApp', async () => {
    const res = await compartir(r.archivo);
    if (res === 'no-disponible') {
      descargar(r.archivo, r.url);
      avisar('Tu navegador no deja compartir archivos: se descargó el video.', 4000);
    }
  }, { icono: '💬', variante: 'primario', clase: 'btn-whatsapp btn-ancho' });

  raiz.append(
    cabecera('resultado'),
    h(
      'section',
      { class: 'seccion' },
      h('div', { class: 'video-caja' }, video),
      h('p', { class: 'ayuda-texto centrado', text: `MP4 · ${String(r.duracion).replace('.', ',')} s · ${formatearPeso(r.archivo.size)} · ${app.proyecto.opciones.ajuste === 'cuadrado' ? `${LADO_CUADRADO} × ${LADO_CUADRADO} px` : CALIDADES[app.preferencias.calidad].nombre}` }),
      sePuedeCompartir
        ? enviar
        : h(
            'div',
            { class: 'pila-chica' },
            boton('Descargar el video', () => descargar(r.archivo, r.url), { icono: '⬇', variante: 'primario', clase: 'btn-ancho' }),
            h('p', { class: 'ayuda-texto', text: 'En el computador: descárgalo y en WhatsApp Web toca 📎 → «Fotos y videos» y elige el archivo. En el teléfono se comparte directo.' }),
            h('a', { class: 'btn btn-whatsapp btn-ancho', href: URL_WHATSAPP_WEB, target: '_blank', rel: 'noopener' }, h('span', { class: 'btn-icono', 'aria-hidden': 'true', text: '💬' }), h('span', { class: 'btn-texto', text: 'Abrir WhatsApp Web' })),
          ),
      sePuedeCompartir ? boton('Descargar', () => descargar(r.archivo, r.url), { icono: '⬇', variante: 'suave', clase: 'btn-ancho' }) : null,
      h('p', { class: 'ayuda-texto', text: 'WhatsApp no tiene «GIF con sonido»: llega como un video corto que se repite con su audio.' }),
    ),
    barraInferior(
      boton('Editar', () => app.ir('audio'), { icono: '◀', variante: 'secundario' }),
      boton('Nuevo', () => {
        app.nuevoProyecto();
        app.ir('gif');
      }, { icono: '✨', variante: 'secundario' }),
    ),
  );
  return () => video.pause();
}
