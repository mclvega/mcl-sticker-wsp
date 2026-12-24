import { app, type AudioElegido, type OrigenAudio } from '../app';
import {
  DURACION_MAXIMA,
  duracionFinal,
  FUNDIDO_MAXIMO,
  formatearTiempo,
  largo,
  limitarRecorte,
  normalizarOpciones,
  picos,
  recorteInicial,
  redondear,
  VELOCIDADES,
  VOLUMEN,
  type OpcionesEdicion,
  type Recorte,
} from '../core/recorte';
import { duracionVisual, extension, type EntradaVisual } from '../core/visual';
import { decodificar, escucharTramo, grabar, mono, puedeGrabar, tieneSonido, type Reproduccion } from '../media/audio';
import { tipoDe } from '../media/visual';
import { conCarga } from './carga';
import { barraInferior, cabecera, vistaVisual } from './comun';
import { abrirModal, avisar, boton, h } from './dom';

/*
 * Paso 2: el audio.
 * - Fuente: subir un audio (o un video, del que se toma el sonido), grabar con el micrófono
 *   o usar el sonido del propio video elegido en el paso 1.
 * - Recortador: forma de onda con dos asas, campos con décimas, ajuste fino y «Acercar».
 * - Opciones: volumen, velocidad (con el mismo tono), fundidos, duración, ajuste, fondo, zoom y secuencia.
 */

const MAXIMO_AUDIO = 100 * 1024 * 1024;
const muestrasMono = new WeakMap<AudioBuffer, Float32Array>();
const datosMono = (b: AudioBuffer) => {
  let m = muestrasMono.get(b);
  if (!m) muestrasMono.set(b, (m = mono(b)));
  return m;
};

/** Qué parte del audio se ve en la forma de onda (para acercarse al tramo). */
let vista: { desde: number; hasta: number } | null = null;
let reproduccion: Reproduccion | null = null;

const entradas = (): EntradaVisual[] => app.proyecto.visuales.map((v, i) => ({ archivo: `v${i}`, tipo: v.tipo, ancho: v.ancho, alto: v.alto, duracion: v.duracion }));
export const duracionDelVideo = () => duracionFinal(app.proyecto.recorte, app.proyecto.opciones, duracionVisual(entradas(), app.proyecto.opciones));

function detenerReproduccion(): void {
  reproduccion?.detener();
  reproduccion = null;
}

/** Decodifica y deja el audio en el proyecto. */
async function usarAudio(archivo: Blob, nombre: string, origen: OrigenAudio, progreso?: (f: number, t: string) => void): Promise<boolean> {
  if (archivo.size > MAXIMO_AUDIO) {
    avisar('El audio pesa más de 100 MB.', 3500);
    return false;
  }
  try {
    const d = await decodificar(archivo, extension(tipoDe(archivo, nombre), nombre), progreso);
    if (origen === 'video' && !tieneSonido(d.buffer)) {
      avisar('Este video no tiene sonido.', 3500);
      return false;
    }
    if (d.buffer.duration < 0.3) {
      avisar('El audio es demasiado corto.', 3500);
      return false;
    }
    detenerReproduccion();
    const audio: AudioElegido = { archivo: d.archivo, nombre, extension: d.extension, origen, buffer: d.buffer, picos: [] };
    app.proyecto.audio = audio;
    app.proyecto.recorte = recorteInicial(d.buffer.duration);
    vista = null;
    app.descartarResultado();
    return true;
  } catch {
    avisar('No se pudo leer este audio. Prueba con otro archivo (MP3, M4A, OGG, WAV…).', 4500);
    return false;
  }
}

/** Mientras se decodifica (o se descarga el motor para audios raros) se muestra una espera. */
async function conEspera(tarea: (progreso: (f: number, t: string) => void) => Promise<boolean>): Promise<void> {
  await conCarga('Leyendo el audio…', (carga) => tarea((f, t) => carga.actualizar(f, t)));
  app.refrescar();
}

/* ---------- Grabar ---------- */

async function abrirGrabadora(): Promise<void> {
  let g: Awaited<ReturnType<typeof grabar>>;
  try {
    g = await grabar();
  } catch {
    avisar('No se pudo usar el micrófono. Revisa el permiso del navegador.', 4500);
    return;
  }
  const reloj = h('p', { class: 'reloj', text: '0:00.0' });
  const medidor = h('div', { class: 'medidor-barra' });
  const inicio = performance.now();
  let cuadro = 0;
  let terminado = false;
  const animar = () => {
    const t = (performance.now() - inicio) / 1000;
    reloj.textContent = formatearTiempo(t);
    medidor.style.width = `${Math.round(g.nivel() * 100)}%`;
    if (t >= DURACION_MAXIMA * 3) void detener();
    else cuadro = requestAnimationFrame(animar);
  };
  const detener = async () => {
    if (terminado) return;
    terminado = true;
    cancelAnimationFrame(cuadro);
    const blob = await g.detener();
    modal.cerrar();
    await conEspera((p) => usarAudio(blob, `grabacion.${extension(blob.type)}`, 'grabacion', p));
  };
  const modal = abrirModal({
    titulo: '🎙️ Grabando',
    contenido: h(
      'div',
      { class: 'pila grabadora' },
      h('span', { class: 'punto-rojo', 'aria-hidden': 'true' }),
      reloj,
      h('div', { class: 'medidor' }, medidor),
      boton('Detener y usar', () => void detener(), { icono: '⏹', variante: 'primario', clase: 'btn-ancho' }),
    ),
    alCerrar: () => {
      if (!terminado) {
        terminado = true;
        cancelAnimationFrame(cuadro);
        g.cancelar();
      }
    },
  });
  cuadro = requestAnimationFrame(animar);
}

/* ---------- Recortador ---------- */

function recortador(audio: AudioElegido, alCambiar: () => void): HTMLElement {
  const p = app.proyecto;
  const total = audio.buffer.duration;
  const lienzo = h('canvas', { class: 'onda', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const ctx = lienzo.getContext('2d')!;
  let picosVista: number[] = [];
  let anchoCss = 0;
  const ALTO = 120;

  const rango = () => vista ?? { desde: 0, hasta: total };
  const aX = (t: number) => ((t - rango().desde) / (rango().hasta - rango().desde)) * anchoCss;
  const aT = (x: number) => rango().desde + (x / anchoCss) * (rango().hasta - rango().desde);

  const calcularPicos = () => {
    const datos = datosMono(audio.buffer);
    const r = rango();
    const desde = Math.floor((r.desde / total) * datos.length);
    const hasta = Math.ceil((r.hasta / total) * datos.length);
    picosVista = picos(datos.subarray(desde, hasta), Math.max(10, Math.floor(anchoCss / 3)));
  };

  const colores = () => {
    const css = getComputedStyle(document.documentElement);
    return { onda: css.getPropertyValue('--suave').trim(), activa: css.getPropertyValue('--primario').trim(), fondo: css.getPropertyValue('--seleccion').trim(), cabezal: css.getPropertyValue('--texto').trim() };
  };

  const dibujar = (cabezal: number | null = null) => {
    const dpr = window.devicePixelRatio || 1;
    if (lienzo.width !== Math.round(anchoCss * dpr)) {
      lienzo.width = Math.round(anchoCss * dpr);
      lienzo.height = Math.round(ALTO * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, anchoCss, ALTO);
    const c = colores();
    const x0 = aX(p.recorte.inicio);
    const x1 = aX(p.recorte.fin);
    ctx.fillStyle = c.fondo;
    ctx.fillRect(x0, 0, x1 - x0, ALTO);
    const paso = anchoCss / picosVista.length;
    picosVista.forEach((v, i) => {
      const x = i * paso;
      const alto = Math.max(2, v * (ALTO - 16));
      ctx.fillStyle = x + paso / 2 >= x0 && x + paso / 2 <= x1 ? c.activa : c.onda;
      ctx.fillRect(x + 0.5, (ALTO - alto) / 2, Math.max(1, paso - 1), alto);
    });
    // Asas: línea con una pestaña redonda arriba y abajo.
    for (const x of [x0, x1]) {
      ctx.fillStyle = c.activa;
      ctx.fillRect(x - 1.5, 0, 3, ALTO);
      ctx.beginPath();
      ctx.arc(x, 10, 9, 0, Math.PI * 2);
      ctx.arc(x, ALTO - 10, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    if (cabezal !== null) {
      ctx.fillStyle = c.cabezal;
      ctx.fillRect(aX(cabezal) - 1, 0, 2, ALTO);
    }
  };

  const contenedor = h('div', { class: 'onda-caja' }, lienzo);
  const medir = () => {
    anchoCss = contenedor.clientWidth || 300;
    lienzo.style.height = `${ALTO}px`;
    calcularPicos();
    dibujar();
  };
  const observador = new ResizeObserver(medir);
  observador.observe(contenedor);

  // Arrastrar las asas (o el tramo completo).
  let arrastre: { modo: 'inicio' | 'fin' | 'tramo'; t0: number; r0: Recorte } | null = null;
  lienzo.addEventListener('pointerdown', (ev) => {
    const caja = lienzo.getBoundingClientRect();
    const x = ev.clientX - caja.left;
    const x0 = aX(p.recorte.inicio);
    const x1 = aX(p.recorte.fin);
    const cerca = 28;
    let modo: 'inicio' | 'fin' | 'tramo';
    if (Math.abs(x - x0) <= cerca && Math.abs(x - x0) <= Math.abs(x - x1)) modo = 'inicio';
    else if (Math.abs(x - x1) <= cerca) modo = 'fin';
    else if (x > x0 && x < x1) modo = 'tramo';
    else modo = x < x0 ? 'inicio' : 'fin';
    arrastre = { modo, t0: aT(x), r0: { ...p.recorte } };
    lienzo.setPointerCapture(ev.pointerId);
    mover(ev);
  });
  const mover = (ev: PointerEvent) => {
    if (!arrastre) return;
    const caja = lienzo.getBoundingClientRect();
    const t = Math.max(0, Math.min(total, aT(ev.clientX - caja.left)));
    const r = arrastre.r0;
    if (arrastre.modo === 'tramo') {
      const d = Math.max(-r.inicio, Math.min(total - r.fin, t - arrastre.t0));
      p.recorte = { inicio: redondear(r.inicio + d), fin: redondear(r.inicio + d + (r.fin - r.inicio)) };
    } else {
      p.recorte = limitarRecorte({ ...p.recorte, [arrastre.modo]: t }, total, arrastre.modo, p.opciones.velocidad);
    }
    dibujar();
    alCambiar();
  };
  lienzo.addEventListener('pointermove', mover);
  const soltar = () => (arrastre = null);
  lienzo.addEventListener('pointerup', soltar);
  lienzo.addEventListener('pointercancel', soltar);

  const lupa = boton(vista ? 'Ver todo' : 'Acercar', () => {
    if (vista) vista = null;
    else {
      const margen = Math.max(1.5, largo(p.recorte) * 0.3);
      vista = { desde: Math.max(0, p.recorte.inicio - margen), hasta: Math.min(total, p.recorte.fin + margen) };
    }
    lupa.querySelector('.btn-texto')!.textContent = vista ? 'Ver todo' : 'Acercar';
    calcularPicos();
    dibujar();
  }, { icono: '🔍', variante: 'suave', clase: 'btn-chico' });

  const el = h('div', { class: 'recortador' }, contenedor, h('div', { class: 'onda-pie' }, h('span', { class: 'ayuda-texto', text: `Audio: ${formatearTiempo(total)}` }), lupa));
  // Para que la pantalla pueda redibujar (campos, reproducción) y soltar el observador al salir.
  Object.assign(el, { dibujar, liberar: () => observador.disconnect() });
  return el;
}

type ElRecortador = HTMLElement & { dibujar: (cabezal?: number | null) => void; liberar: () => void };

/** Campo de tiempo con botones de ajuste fino (±0,1 s). */
function campoTiempo(etiqueta: string, extremo: 'inicio' | 'fin', alCambiar: () => void): { el: HTMLElement; refrescar: () => void } {
  const p = app.proyecto;
  const total = () => p.audio?.buffer.duration ?? 0;
  const entrada = h('input', { class: 'campo campo-tiempo', type: 'number', inputmode: 'decimal', step: '0.1', min: '0', 'aria-label': `${etiqueta} (segundos)` }) as HTMLInputElement;
  const fijar = (t: number) => {
    p.recorte = limitarRecorte({ ...p.recorte, [extremo]: t }, total(), extremo, p.opciones.velocidad);
    alCambiar();
  };
  entrada.addEventListener('change', () => fijar(Number(entrada.value.replace(',', '.'))));
  const ajuste = (d: number) => h('button', { type: 'button', class: 'btn-mini', 'aria-label': `${etiqueta} ${d > 0 ? 'más' : 'menos'} 0,1 segundos`, text: d > 0 ? '+' : '−', onclick: () => fijar(p.recorte[extremo] + d) });
  return {
    el: h('label', { class: 'tiempo' }, h('span', { class: 'etiqueta-chica', text: etiqueta }), h('div', { class: 'tiempo-fila' }, ajuste(-0.1), entrada, ajuste(0.1))),
    refrescar: () => {
      entrada.value = p.recorte[extremo].toFixed(1);
      entrada.max = String(redondear(total()));
    },
  };
}

/* ---------- Opciones ---------- */

function selector<T extends string | number>(etiqueta: string, valor: T, opciones: [T, string][], alCambiar: (v: T) => void): HTMLElement {
  const sel = h('select', { class: 'campo', 'aria-label': etiqueta }, ...opciones.map(([v, t]) => h('option', { value: String(v), text: t, selected: v === valor }))) as HTMLSelectElement;
  sel.addEventListener('change', () => alCambiar(opciones[sel.selectedIndex][0]));
  return h('label', { class: 'opcion' }, h('span', { class: 'etiqueta-chica', text: etiqueta }), sel);
}

function panelOpciones(alCambiar: () => void): HTMLElement {
  const p = app.proyecto;
  const o = p.opciones;
  const cambiar = (cambio: Partial<OpcionesEdicion>, redibujar = false) => {
    p.opciones = normalizarOpciones({ ...p.opciones, ...cambio });
    app.descartarResultado();
    if (redibujar) app.refrescar();
    else alCambiar();
  };
  const unaFoto = p.visuales.length === 1 && p.visuales[0].tipo === 'imagen';
  const animado = p.visuales.length === 1 && p.visuales[0].tipo === 'animado';
  const secuencia = p.visuales.length > 1;
  const fundidosLista: [number, string][] = [0, 0.5, 1, 2, 3, FUNDIDO_MAXIMO].map((s) => [s, s ? `${String(s).replace('.', ',')} s` : 'No']);

  const volumenTexto = h('span', { class: 'valor', text: `${o.volumen} %` });
  const volumen = h('input', { type: 'range', class: 'deslizador', min: String(VOLUMEN.min), max: String(VOLUMEN.max), step: String(VOLUMEN.paso), value: String(o.volumen), 'aria-label': 'Volumen' }) as HTMLInputElement;
  volumen.addEventListener('input', () => {
    volumenTexto.textContent = `${volumen.value} %`;
    cambiar({ volumen: Number(volumen.value) });
  });

  return h(
    'section',
    { class: 'opciones' },
    h('h2', { class: 'subtitulo', text: '⚙ Opciones' }),
    h('label', { class: 'opcion opcion-ancha' }, h('span', { class: 'etiqueta-chica' }, '🔊 Volumen ', volumenTexto), volumen),
    h(
      'div',
      { class: 'opcion opcion-ancha' },
      h('span', { class: 'etiqueta-chica', text: '⏩ Velocidad (la voz mantiene su tono)' }),
      h(
        'div',
        { class: 'segmentado segmentado-velocidad', role: 'radiogroup', 'aria-label': 'Velocidad del audio' },
        ...VELOCIDADES.map((v) =>
          h('button', {
            type: 'button',
            role: 'radio',
            'aria-checked': String(v === o.velocidad),
            text: `${String(v).replace('.', ',')}×`,
            onclick: (ev: MouseEvent) => {
              if (p.opciones.velocidad === v) return;
              const b = ev.currentTarget as HTMLElement;
              for (const otro of b.parentElement!.children) otro.setAttribute('aria-checked', String(otro === b));
              // A otra velocidad cabe otro largo de audio en los 60 s de video: se ajusta el tramo.
              if (p.audio) p.recorte = limitarRecorte(p.recorte, p.audio.buffer.duration, 'inicio', v);
              cambiar({ velocidad: v });
            },
          }),
        ),
      ),
    ),
    h(
      'div',
      { class: 'grilla-opciones' },
      selector('Fundido al empezar', o.fundidoEntrada, fundidosLista, (v) => cambiar({ fundidoEntrada: v })),
      selector('Fundido al terminar', o.fundidoSalida, fundidosLista, (v) => cambiar({ fundidoSalida: v })),
      animado || (secuencia && o.segundosPorImagen > 0)
        ? selector<OpcionesEdicion['duracionSegun']>('Duración del video', o.duracionSegun, [['audio', 'Lo que dura el audio (el GIF se repite)'], ['visual', animado ? 'Una vuelta del GIF' : 'Una pasada por las imágenes']], (v) => cambiar({ duracionSegun: v }))
        : null,
      selector<OpcionesEdicion['ajuste']>('Forma', o.ajuste, [['cuadrado', 'Cuadrado 512 × 512 (recortar)'], ['original', 'Como el original']], (v) => cambiar({ ajuste: v }, true)),
      selector<OpcionesEdicion['fondo']>('Fondo de lo transparente', o.fondo, [['negro', 'Negro'], ['blanco', 'Blanco']], (v) => cambiar({ fondo: v }, true)),
      unaFoto ? selector('Movimiento de la foto', o.zoom ? 1 : 0, [[1, 'Zoom lento'], [0, 'Quieta']], (v) => cambiar({ zoom: v === 1 })) : null,
      secuencia
        ? selector('Tiempo por imagen', o.segundosPorImagen, [[0, 'Repartir el audio'], [1, '1 s'], [1.5, '1,5 s'], [2, '2 s'], [3, '3 s'], [5, '5 s']], (v) => cambiar({ segundosPorImagen: v }, true))
        : null,
      secuencia ? selector<OpcionesEdicion['transicion']>('Paso entre imágenes', o.transicion, [['fundido', 'Fundido'], ['corte', 'Corte']], (v) => cambiar({ transicion: v })) : null,
    ),
  );
}

/* ---------- Pantalla ---------- */

export function pantallaAudio(raiz: HTMLElement): () => void {
  const p = app.proyecto;
  if (!p.visuales.length) {
    queueMicrotask(() => app.ir('gif'));
    return () => undefined;
  }
  const audio = p.audio;

  const input = h('input', { type: 'file', accept: 'audio/*,video/*,.mp3,.m4a,.ogg,.opus,.wav,.aac,.flac,.amr', class: 'oculto-visual', tabindex: '-1' }) as HTMLInputElement;
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.value = '';
    if (f) void conEspera((progreso) => usarAudio(f, f.name, 'archivo', progreso));
  });
  const video = p.visuales.length === 1 && p.visuales[0].esVideo ? p.visuales[0] : null;
  const fuentes = h(
    'div',
    { class: 'fuentes' },
    boton(audio ? 'Otro audio' : 'Subir audio', () => input.click(), { icono: '🎵', variante: audio ? 'secundario' : 'primario' }),
    puedeGrabar() ? boton('Grabar', () => void abrirGrabadora(), { icono: '🎙️', variante: 'secundario' }) : null,
    video && audio?.origen !== 'video' ? boton('Sonido del video', () => void conEspera((progreso) => usarAudio(video.archivo, video.nombre, 'video', progreso)), { icono: '🎬', variante: 'secundario' }) : null,
    input,
  );

  const vistaPrevia = vistaVisual(p.visuales[0], 'vista-media');
  const resumen = h('p', { class: 'resumen-duracion', 'aria-live': 'polite' });
  let elRecortador: ElRecortador | null = null;
  let campos: ReturnType<typeof campoTiempo>[] = [];
  let escuchar: HTMLButtonElement | null = null;
  let cuadro = 0;

  /** `cambio` false solo al dibujar la pantalla: así no se pierde el video ya creado. */
  const actualizar = (cambio = true) => {
    if (!p.audio) return;
    if (cambio) app.descartarResultado();
    for (const c of campos) c.refrescar();
    elRecortador?.dibujar();
    const d = duracionDelVideo();
    const v = p.opciones.velocidad;
    resumen.textContent = `Tramo: ${formatearTiempo(p.recorte.inicio)} → ${formatearTiempo(p.recorte.fin)}${v !== 1 ? ` · a ${String(v).replace('.', ',')}×` : ''} · el video durará ${String(d).replace('.', ',')} s`;
    if (reproduccion) {
      detenerReproduccion();
      pintarEscuchar();
    }
  };

  const pintarEscuchar = () => {
    if (!escuchar) return;
    escuchar.querySelector('.btn-icono')!.textContent = reproduccion ? '⏹' : '▶';
    escuchar.querySelector('.btn-texto')!.textContent = reproduccion ? 'Detener' : 'Escuchar';
  };

  /** Reinicia el GIF de la vista previa para que coincida con el audio. */
  const reiniciarVista = () => {
    const medio = vistaPrevia.querySelector<HTMLImageElement | HTMLVideoElement>('.vista-medio');
    if (medio instanceof HTMLVideoElement) {
      medio.currentTime = 0;
      void medio.play().catch(() => undefined);
    } else if (medio) {
      const src = medio.src;
      medio.src = '';
      medio.src = src;
    }
  };

  let bloque: HTMLElement;
  if (audio) {
    elRecortador = recortador(audio, () => actualizar()) as ElRecortador;
    campos = [campoTiempo('Inicio', 'inicio', () => actualizar()), campoTiempo('Fin', 'fin', () => actualizar())];
    escuchar = boton('Escuchar', () => {
      if (reproduccion) {
        detenerReproduccion();
        pintarEscuchar();
        elRecortador?.dibujar();
        return;
      }
      reiniciarVista();
      reproduccion = escucharTramo(audio.archivo, p.recorte, duracionDelVideo(), p.opciones, () => {
        reproduccion = null;
        cancelAnimationFrame(cuadro);
        pintarEscuchar();
        elRecortador?.dibujar();
      });
      pintarEscuchar();
      const animar = () => {
        const t = reproduccion?.posicion();
        if (t === null || t === undefined) return;
        elRecortador?.dibujar(t);
        cuadro = requestAnimationFrame(animar);
      };
      cuadro = requestAnimationFrame(animar);
    }, { icono: '▶', variante: 'secundario', clase: 'btn-escuchar' });
    const origen = { archivo: '🎵', grabacion: '🎙️', video: '🎬' }[audio.origen];
    bloque = h(
      'section',
      { class: 'seccion' },
      h('p', { class: 'nombre-audio' }, `${origen} `, h('span', { text: audio.origen === 'grabacion' ? 'Tu grabación' : audio.origen === 'video' ? 'Sonido del video' : audio.nombre })),
      elRecortador,
      h('div', { class: 'fila-tiempos' }, ...campos.map((c) => c.el)),
      resumen,
      escuchar,
    );
  } else {
    bloque = h(
      'section',
      { class: 'zona-soltar' },
      h('p', { class: 'zona-icono', 'aria-hidden': 'true', text: '🎵' }),
      h('p', { class: 'texto-grande', text: 'Elige el audio' }),
      h('p', { class: 'ayuda-texto', text: 'Una canción, una nota de voz de WhatsApp, un audio grabado ahora… Después eliges el pedazo que quieres.' }),
    );
  }

  raiz.append(
    cabecera('audio'),
    h('div', { class: 'audio-cabeza' }, vistaPrevia, fuentes),
    bloque,
    audio ? panelOpciones(() => actualizar()) : '',
    barraInferior(
      boton('Volver', () => app.ir('gif'), { icono: '◀', variante: 'secundario' }),
      boton('Crear video', () => app.ir('resultado'), { icono: '▶', variante: 'primario', clase: 'btn-icono-derecha', deshabilitado: !audio }),
    ),
  );
  actualizar(false);

  return () => {
    cancelAnimationFrame(cuadro);
    detenerReproduccion();
    elRecortador?.liberar();
  };
}

/** Para archivos compartidos desde otra app. */
export { usarAudio };
