import { opcionesPorDefecto, type OpcionesEdicion, type Recorte } from './core/recorte';
import type { TipoVisual } from './core/visual';
import { leerPreferencias, type Preferencias } from './storage';

/** Navegación entre pantallas y estado compartido de la app (el proyecto que se está armando). */

export type NombrePantalla = 'gif' | 'audio' | 'resultado' | 'configuracion';

/** Dibuja la pantalla en `raiz`; puede devolver una función de limpieza. */
type Pintor = (raiz: HTMLElement) => void | (() => void);

/** Un GIF, video o imagen elegido en el paso 1. */
export interface Visual {
  id: number;
  /** Lo que se le pasa a ffmpeg (las fotos ya vienen convertidas a PNG y achicadas). */
  archivo: Blob;
  nombre: string;
  extension: string;
  tipo: TipoVisual;
  /** URL para la vista previa. */
  url: string;
  esVideo: boolean;
  ancho: number;
  alto: number;
  /** Lo que dura una vuelta (GIF o video); null en fotos. */
  duracion: number | null;
}

export type OrigenAudio = 'archivo' | 'grabacion' | 'video';

/** El audio elegido en el paso 2, ya decodificado para la forma de onda y la vista previa. */
export interface AudioElegido {
  archivo: Blob;
  nombre: string;
  extension: string;
  origen: OrigenAudio;
  buffer: AudioBuffer;
  picos: number[];
}

export interface Resultado {
  archivo: File;
  url: string;
  duracion: number;
}

export interface Proyecto {
  visuales: Visual[];
  audio: AudioElegido | null;
  recorte: Recorte;
  opciones: OpcionesEdicion;
  resultado: Resultado | null;
}

const pantallas = new Map<NombrePantalla, Pintor>();
let limpiar: void | (() => void);
let siguienteId = 1;

export const nuevoId = () => siguienteId++;

export function proyectoVacio(opciones = opcionesPorDefecto()): Proyecto {
  return { visuales: [], audio: null, recorte: { inicio: 0, fin: 0 }, opciones, resultado: null };
}

export const app = {
  proyecto: proyectoVacio(),
  preferencias: leerPreferencias() as Preferencias,
  actual: 'gif' as NombrePantalla,
  /** Pantalla a la que vuelve Configuración. */
  anterior: 'gif' as NombrePantalla,
  raiz: null as HTMLElement | null,

  registrar(nombre: NombrePantalla, pintor: Pintor): void {
    pantallas.set(nombre, pintor);
  },

  ir(nombre: NombrePantalla): void {
    if (!this.raiz) return;
    limpiar?.();
    if (nombre === 'configuracion' && this.actual !== 'configuracion') this.anterior = this.actual;
    this.actual = nombre;
    this.raiz.replaceChildren();
    limpiar = pantallas.get(nombre)!(this.raiz);
    window.scrollTo(0, 0);
  },

  /** Vuelve a dibujar la pantalla actual. */
  refrescar(): void {
    const y = window.scrollY;
    this.ir(this.actual);
    window.scrollTo(0, y);
  },

  /** El resultado deja de valer cuando cambia algo del proyecto. */
  descartarResultado(): void {
    if (this.proyecto.resultado) URL.revokeObjectURL(this.proyecto.resultado.url);
    this.proyecto.resultado = null;
  },

  /** Empieza de cero (conserva las opciones de edición elegidas). */
  nuevoProyecto(): void {
    this.descartarResultado();
    for (const v of this.proyecto.visuales) URL.revokeObjectURL(v.url);
    this.proyecto = proyectoVacio(this.proyecto.opciones);
  },
};
