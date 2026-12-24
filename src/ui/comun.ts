import { app, type NombrePantalla, type Visual } from '../app';
import { h } from './dom';

/** Piezas que comparten las pantallas: cabecera con los pasos, vista previa del GIF y barra inferior. */

const PASOS: [NombrePantalla, string, string][] = [
  ['gif', '1', 'GIF'],
  ['audio', '2', 'Audio'],
  ['resultado', '3', 'Enviar'],
];

/** ¿Se puede ir a ese paso con lo que hay elegido? */
export function pasoDisponible(paso: NombrePantalla): boolean {
  const p = app.proyecto;
  if (paso === 'audio') return p.visuales.length > 0;
  if (paso === 'resultado') return p.visuales.length > 0 && p.audio !== null;
  return true;
}

export function cabecera(actual: NombrePantalla): HTMLElement {
  return h(
    'header',
    { class: 'cabecera' },
    h(
      'div',
      { class: 'cabecera-fila' },
      h('h1', { class: 'titulo' }, h('span', { class: 'titulo-icono', 'aria-hidden': 'true', text: '🎞️' }), h('span', { text: 'GIF con audio' })),
      h('button', {
        type: 'button',
        class: 'btn-icono-solo',
        'aria-label': 'Configuración',
        text: '⚙',
        onclick: () => app.ir('configuracion'),
      }),
    ),
    h(
      'nav',
      { class: 'pasos', 'aria-label': 'Pasos' },
      ...PASOS.map(([nombre, numero, texto]) =>
        h(
          'button',
          {
            type: 'button',
            class: `paso ${nombre === actual ? 'activo' : ''}`,
            'aria-current': nombre === actual ? 'step' : undefined,
            disabled: nombre !== actual && !pasoDisponible(nombre),
            onclick: () => nombre !== actual && app.ir(nombre),
          },
          h('span', { class: 'paso-numero', text: numero }),
          h('span', { class: 'paso-texto', text: texto }),
        ),
      ),
    ),
  );
}

/** Vista previa en bucle de un GIF, video o foto. */
export function vistaVisual(v: Visual, clase = ''): HTMLElement {
  const fondo = app.proyecto.opciones.fondo;
  const estilo = { aspectRatio: `${v.ancho} / ${v.alto}` };
  const medio = v.esVideo
    ? h('video', { class: 'vista-medio', src: v.url, autoplay: true, loop: true, muted: true, playsinline: true, style: estilo })
    : h('img', { class: 'vista-medio', src: v.url, alt: v.nombre, style: estilo });
  if (medio instanceof HTMLVideoElement) {
    medio.muted = true; // el atributo no basta en todos los navegadores para que arranque solo
    void medio.play().catch(() => undefined);
  }
  return h('div', { class: `vista fondo-${fondo} ${app.proyecto.opciones.ajuste === 'cuadrado' ? 'cuadrado' : ''} ${clase}` }, medio);
}

/** Barra fija abajo con los botones de avanzar y volver. */
export function barraInferior(...botones: (HTMLElement | null)[]): HTMLElement {
  return h('div', { class: 'barra-inferior' }, h('div', { class: 'barra-inferior-contenido' }, ...botones));
}

/** «1,5 MB». */
export function formatearPeso(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** Tarjeta de espera con barra de progreso. */
export function tarjetaProgreso(): { el: HTMLElement; actualizar: (fraccion: number, texto: string) => void } {
  const texto = h('p', { class: 'progreso-texto', 'aria-live': 'polite', text: 'Preparando…' });
  const barra = h('div', { class: 'progreso-barra' });
  const el = h('div', { class: 'progreso' }, texto, h('div', { class: 'progreso-pista', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, barra));
  return {
    el,
    actualizar: (fraccion, t) => {
      texto.textContent = t;
      const pct = Math.round(Math.max(0, Math.min(1, fraccion)) * 100);
      barra.style.width = `${pct}%`;
      barra.parentElement!.setAttribute('aria-valuenow', String(pct));
    },
  };
}
