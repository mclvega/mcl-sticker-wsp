import { boton, h } from './dom';

/*
 * Pantalla de carga: una capa a pantalla completa, igual para todas las esperas de la app
 * (cargar archivos, descargar un GIF, leer el audio, crear el video, abrir lo compartido).
 * Bloquea los toques y el scroll mientras dura. Si hay varias cargas a la vez se apilan:
 * se ve la última y la capa se va cuando termina la última.
 */

export interface Carga {
  /** `fraccion` entre 0 y 1, o null para una barra indeterminada. */
  actualizar: (fraccion: number | null, texto?: string) => void;
  cerrar: () => void;
}

interface Estado {
  texto: string;
  fraccion: number | null;
  ayuda?: string;
  cancelar?: () => void;
}

/** Las cargas más rápidas que esto no llegan a mostrarse (evita el parpadeo). */
const RETARDO_MS = 150;

const pila: Estado[] = [];
let capa: HTMLElement | null = null;
let temporizador = 0;
let cancelarPintado: (() => void) | undefined;

function pintar(): void {
  const e = pila[pila.length - 1];
  if (!e) return;
  if (!capa) {
    capa = h(
      'div',
      { class: 'carga', role: 'status', 'aria-live': 'polite' },
      h(
        'div',
        { class: 'carga-caja' },
        h('div', { class: 'carga-giro', 'aria-hidden': 'true' }),
        h('p', { class: 'carga-texto' }),
        h('div', { class: 'progreso-pista' }, h('div', { class: 'progreso-barra' })),
        h('p', { class: 'carga-porcentaje' }),
        h('p', { class: 'carga-ayuda ayuda-texto' }),
        h('div', { class: 'carga-cancelar' }),
      ),
    );
    document.body.append(capa);
    document.body.classList.add('cargando');
    document.getElementById('app')?.setAttribute('aria-busy', 'true');
  }
  capa.querySelector('.carga-texto')!.textContent = e.texto;
  const pista = capa.querySelector<HTMLElement>('.progreso-pista')!;
  const barra = capa.querySelector<HTMLElement>('.progreso-barra')!;
  const porcentaje = capa.querySelector<HTMLElement>('.carga-porcentaje')!;
  if (e.fraccion === null) {
    pista.classList.add('indeterminada');
    barra.style.width = '';
    porcentaje.textContent = '';
    pista.removeAttribute('aria-valuenow');
  } else {
    const pct = Math.round(Math.max(0, Math.min(1, e.fraccion)) * 100);
    pista.classList.remove('indeterminada');
    // Al empezar una etapa nueva (la barra vuelve atrás) no se anima: así coincide con el porcentaje.
    const anterior = Number.parseFloat(barra.style.width) || 0;
    barra.style.transition = pct < anterior ? 'none' : '';
    barra.style.width = `${pct}%`;
    porcentaje.textContent = `${pct} %`;
    pista.setAttribute('aria-valuenow', String(pct));
  }
  capa.querySelector('.carga-ayuda')!.textContent = e.ayuda ?? '';
  // El botón se crea solo cuando cambia la carga visible (rehacerlo en cada avance hacía fallar los toques).
  if (cancelarPintado !== e.cancelar) {
    cancelarPintado = e.cancelar;
    capa.querySelector('.carga-cancelar')!.replaceChildren(e.cancelar ? boton('Cancelar', e.cancelar, { icono: '✕', variante: 'secundario' }) : '');
  }
}

function quitar(): void {
  clearTimeout(temporizador);
  temporizador = 0;
  capa?.remove();
  capa = null;
  cancelarPintado = undefined;
  document.body.classList.remove('cargando');
  document.getElementById('app')?.removeAttribute('aria-busy');
}

export function mostrarCarga(texto: string, opciones: { ayuda?: string; cancelar?: () => void; fraccion?: number | null } = {}): Carga {
  const estado: Estado = { texto, fraccion: opciones.fraccion ?? null, ayuda: opciones.ayuda, cancelar: opciones.cancelar };
  pila.push(estado);
  if (capa) pintar();
  else if (!temporizador) temporizador = window.setTimeout(() => {
    temporizador = 0;
    pintar();
  }, RETARDO_MS);
  let cerrada = false;
  return {
    actualizar: (fraccion, nuevoTexto) => {
      if (cerrada) return;
      estado.fraccion = fraccion;
      if (nuevoTexto) estado.texto = nuevoTexto;
      if (capa && pila[pila.length - 1] === estado) pintar();
    },
    cerrar: () => {
      if (cerrada) return;
      cerrada = true;
      pila.splice(pila.indexOf(estado), 1);
      if (pila.length) {
        if (capa) pintar();
      } else quitar();
    },
  };
}

/** Corre una tarea con la pantalla de carga y la cierra al terminar (también si falla). */
export async function conCarga<T>(texto: string, tarea: (carga: Carga) => Promise<T>, opciones: { ayuda?: string; cancelar?: () => void } = {}): Promise<T> {
  const carga = mostrarCarga(texto, opciones);
  try {
    return await tarea(carga);
  } finally {
    carga.cerrar();
  }
}
