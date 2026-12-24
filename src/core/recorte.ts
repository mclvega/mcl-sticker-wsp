/*
 * Recorte del audio y opciones de edición (lógica pura, sin DOM: se prueba en tests/recorte.test.ts).
 * Los tiempos van en segundos y se redondean a décimas, que es la precisión del recortador.
 */

/** Duración máxima del video: así el MP4 queda muy por debajo del límite de WhatsApp. */
export const DURACION_MAXIMA = 60;
/** Tramo mínimo que se puede elegir. */
export const DURACION_MINIMA = 0.5;
/** Duración de un tramo nuevo si el audio es más largo (lo típico de un GIF con audio). */
export const DURACION_INICIAL = 15;

export interface Recorte {
  inicio: number;
  fin: number;
}

export type DuracionSegun = 'audio' | 'visual';
export type Ajuste = 'original' | 'cuadrado';
export type Fondo = 'negro' | 'blanco';
export type Transicion = 'corte' | 'fundido';
export type Calidad = 'ligera' | 'normal';

/** Lo que el usuario elige en el paso 2 (además del recorte). */
export interface OpcionesEdicion {
  /** Volumen en % (100 = sin cambios). */
  volumen: number;
  fundidoEntrada: number;
  fundidoSalida: number;
  /** 'audio': el GIF se repite todo el tramo; 'visual': dura lo que el GIF (si es más corto que el tramo). */
  duracionSegun: DuracionSegun;
  ajuste: Ajuste;
  /** Color que queda detrás de las partes transparentes (stickers, PNG). */
  fondo: Fondo;
  /** Zoom lento sobre una imagen fija. */
  zoom: boolean;
  /** Segundos por imagen en una secuencia; 0 = repartir el audio entre todas. */
  segundosPorImagen: number;
  transicion: Transicion;
  /** Velocidad del audio (1 = normal); se mantiene el tono. Ver VELOCIDADES. */
  velocidad: number;
}

export const VOLUMEN = { min: 0, max: 200, paso: 10 } as const;
export const FUNDIDO_MAXIMO = 5;
export const SEGUNDOS_POR_IMAGEN = { min: 0.5, max: 10 } as const;
/** Velocidades que se pueden elegir (atempo de ffmpeg admite de 0,5 a 2 en un solo paso). */
export const VELOCIDADES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function opcionesPorDefecto(): OpcionesEdicion {
  return {
    volumen: 100,
    fundidoEntrada: 0,
    fundidoSalida: 0,
    duracionSegun: 'audio',
    ajuste: 'cuadrado',
    fondo: 'negro',
    zoom: true,
    segundosPorImagen: 0,
    transicion: 'fundido',
    velocidad: 1,
  };
}

const entre = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const numero = (v: unknown, defecto: number) => (typeof v === 'number' && Number.isFinite(v) ? v : defecto);

/** Redondea a décimas (evita 1.2000000000000002 en los campos). */
export const redondear = (t: number) => Math.round(t * 10) / 10;

export function normalizarOpciones(entrada: unknown): OpcionesEdicion {
  const d = opcionesPorDefecto();
  if (typeof entrada !== 'object' || entrada === null) return d;
  const e = entrada as Partial<Record<keyof OpcionesEdicion, unknown>>;
  const spi = numero(e.segundosPorImagen, d.segundosPorImagen);
  return {
    volumen: Math.round(entre(numero(e.volumen, d.volumen), VOLUMEN.min, VOLUMEN.max)),
    fundidoEntrada: redondear(entre(numero(e.fundidoEntrada, d.fundidoEntrada), 0, FUNDIDO_MAXIMO)),
    fundidoSalida: redondear(entre(numero(e.fundidoSalida, d.fundidoSalida), 0, FUNDIDO_MAXIMO)),
    duracionSegun: e.duracionSegun === 'visual' ? 'visual' : 'audio',
    ajuste: e.ajuste === 'original' ? 'original' : 'cuadrado',
    fondo: e.fondo === 'blanco' ? 'blanco' : 'negro',
    zoom: typeof e.zoom === 'boolean' ? e.zoom : d.zoom,
    segundosPorImagen: spi <= 0 ? 0 : redondear(entre(spi, SEGUNDOS_POR_IMAGEN.min, SEGUNDOS_POR_IMAGEN.max)),
    transicion: e.transicion === 'corte' ? 'corte' : 'fundido',
    velocidad: (VELOCIDADES as readonly number[]).includes(e.velocidad as number) ? (e.velocidad as number) : 1,
  };
}

/** Tramo con el que empieza un audio recién elegido: desde el principio, hasta 15 s. */
export function recorteInicial(duracionAudio: number): Recorte {
  return { inicio: 0, fin: redondear(Math.min(duracionAudio, DURACION_INICIAL)) };
}

/**
 * Deja el tramo dentro del audio, con al menos DURACION_MINIMA y como mucho lo que llena
 * DURACION_MAXIMA de video a esa velocidad (a 2× caben 120 s de audio; a 0,5×, 30 s).
 * El tramo va en segundos del audio original. `mover` indica qué extremo se acaba de tocar,
 * para conservarlo y ajustar el otro.
 */
export function limitarRecorte(r: Recorte, duracionAudio: number, mover: 'inicio' | 'fin' = 'fin', velocidad = 1): Recorte {
  const maximo = maximoTramo(velocidad);
  const total = Math.max(0, duracionAudio);
  if (total <= DURACION_MINIMA) return { inicio: 0, fin: redondear(total) };
  let inicio = entre(numero(r.inicio, 0), 0, total - DURACION_MINIMA);
  let fin = entre(numero(r.fin, total), DURACION_MINIMA, total);
  if (mover === 'inicio') {
    fin = entre(fin, inicio + DURACION_MINIMA, Math.min(total, inicio + maximo));
  } else {
    inicio = entre(inicio, Math.max(0, fin - maximo), fin - DURACION_MINIMA);
  }
  return { inicio: redondear(inicio), fin: redondear(fin) };
}

export const largo = (r: Recorte) => redondear(r.fin - r.inicio);

/** Segundos del audio original que caben en el video más largo a esa velocidad. */
export const maximoTramo = (velocidad = 1) => redondear(DURACION_MAXIMA * velocidad);

/**
 * Duración final del video.
 * - Imagen fija o secuencia: lo que dura el tramo de audio.
 * - GIF o video: el tramo de audio; con «según el GIF», lo que dura una vuelta del GIF si es más corta.
 */
export function duracionFinal(recorte: Recorte, opciones: OpcionesEdicion, duracionVisual: number | null): number {
  // El tramo acelerado o ralentizado dura largo / velocidad.
  const tramo = Math.min(largo(recorte) / (opciones.velocidad || 1), DURACION_MAXIMA);
  if (opciones.duracionSegun === 'visual' && duracionVisual && duracionVisual > 0) {
    return redondear(Math.max(DURACION_MINIMA, Math.min(tramo, duracionVisual)));
  }
  return redondear(tramo);
}

/** Los fundidos no pueden pisarse entre sí ni pasar del largo del video. */
export function fundidos(opciones: OpcionesEdicion, duracion: number): { entrada: number; salida: number } {
  let entrada = Math.min(opciones.fundidoEntrada, duracion);
  let salida = Math.min(opciones.fundidoSalida, duracion);
  if (entrada + salida > duracion) {
    const factor = duracion / (entrada + salida);
    entrada *= factor;
    salida *= factor;
  }
  return { entrada: redondear(entrada * 100) / 100, salida: redondear(salida * 100) / 100 };
}

/** «0:07.4» para mostrar tiempos. */
export function formatearTiempo(segundos: number): string {
  const s = Math.max(0, redondear(segundos));
  const min = Math.floor(s / 60);
  const resto = s - min * 60;
  return `${min}:${resto < 10 ? '0' : ''}${resto.toFixed(1)}`;
}

/**
 * Picos de la forma de onda: `n` valores entre 0 y 1 (el máximo absoluto de cada tramo),
 * normalizados para que el más alto llegue a 1.
 */
export function picos(muestras: Float32Array, n: number): number[] {
  const salida = new Array<number>(n).fill(0);
  if (!muestras.length || n <= 0) return salida;
  const porTramo = muestras.length / n;
  let maximo = 0;
  for (let i = 0; i < n; i++) {
    const desde = Math.floor(i * porTramo);
    const hasta = Math.max(desde + 1, Math.floor((i + 1) * porTramo));
    // En audios largos basta con mirar una parte de las muestras de cada tramo.
    const paso = Math.max(1, Math.floor((hasta - desde) / 400));
    let m = 0;
    for (let j = desde; j < hasta && j < muestras.length; j += paso) {
      const v = Math.abs(muestras[j]);
      if (v > m) m = v;
    }
    salida[i] = m;
    if (m > maximo) maximo = m;
  }
  return maximo > 0 ? salida.map((v) => v / maximo) : salida;
}
