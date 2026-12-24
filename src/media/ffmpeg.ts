import type { FFmpeg } from '@ffmpeg/ffmpeg';
import coreURL from '@ffmpeg/core?url';
import wasmURL from '@ffmpeg/core/wasm?url';
import { argsExportar, type EntradaVisual } from '../core/visual';
import { duracionFinal, type Calidad } from '../core/recorte';
import { duracionVisual } from '../core/visual';
import type { Proyecto } from '../app';

/*
 * ffmpeg.wasm alojado en el propio sitio (un solo hilo: no necesita COOP/COEP).
 * El motor (~35 MB) solo se descarga al exportar o al leer un audio que el navegador no entiende;
 * después queda en la caché del navegador (/assets/* es inmutable).
 */

export type AlProgreso = (fraccion: number, texto: string) => void;

let motor: Promise<FFmpeg> | null = null;
/** El motor ya cargado (para poder detenerlo con cancelar()). */
let instancia: FFmpeg | null = null;
let cancelado = false;
let ocupado: Promise<unknown> = Promise.resolve();

/** Error que lanza exportar() cuando el usuario pulsa «Cancelar». */
export class ErrorCancelado extends Error {
  constructor() {
    super('Cancelado');
  }
}

/** Descarga el .wasm leyendo el avance (así se puede mostrar), y lo deja en la caché del navegador. */
async function descargarWasm(alProgreso?: AlProgreso): Promise<string> {
  const r = await fetch(wasmURL);
  if (!r.ok || !r.body) throw new Error('No se pudo descargar el motor de video');
  const total = Number(r.headers.get('content-length') ?? 0) || 35e6;
  const lector = r.body.getReader();
  const partes: Uint8Array[] = [];
  let recibido = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value);
    recibido += value.length;
    alProgreso?.(Math.min(0.99, recibido / total), `Preparando el motor de video… ${Math.round((recibido / 1e6) * 10) / 10} MB`);
  }
  // Se carga desde la memoria (blob:) para no descargarlo dos veces si la caché no lo guardó.
  return URL.createObjectURL(new Blob(partes as BlobPart[], { type: 'application/wasm' }));
}

/** Carga el motor una sola vez (las llamadas siguientes reutilizan la misma promesa). */
export function cargarMotor(alProgreso?: AlProgreso): Promise<FFmpeg> {
  motor ??= (async () => {
    const [{ FFmpeg }, wasm] = await Promise.all([import('@ffmpeg/ffmpeg'), descargarWasm(alProgreso)]);
    const ff = new FFmpeg();
    alProgreso?.(1, 'Iniciando el motor de video…');
    await ff.load({ coreURL, wasmURL: wasm });
    URL.revokeObjectURL(wasm);
    instancia = ff;
    return ff;
  })().catch((e: unknown) => {
    motor = null;
    throw e;
  });
  return motor;
}

/**
 * Detiene al instante lo que esté haciendo el motor (termina su worker). La próxima vez se carga
 * de nuevo, ya sin descargarlo: el .wasm queda en la caché del navegador.
 */
export function cancelar(): void {
  cancelado = true;
  instancia?.terminate();
  instancia = null;
  motor = null;
}

export const motorCargado = () => motor !== null;

/** Corre una tarea con el motor de a una (el core no admite dos comandos a la vez). */
function enCola<T>(tarea: () => Promise<T>): Promise<T> {
  const siguiente = ocupado.then(tarea, tarea);
  ocupado = siguiente.catch(() => undefined);
  return siguiente;
}

const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/** Segundos del «time=00:00:03.20» que escribe ffmpeg mientras trabaja. */
function tiempoEnLog(linea: string): number | null {
  const m = /time=\s*(\d+):(\d+):([\d.]+)/.exec(linea);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Corre ffmpeg y lanza un error con las últimas líneas del log si falla. */
async function correr(ff: FFmpeg, args: string[], duracion: number, alProgreso?: AlProgreso): Promise<void> {
  const log: string[] = [];
  const avanzar = (t: number) => {
    if (duracion > 0 && t >= 0) alProgreso?.(Math.min(0.99, t / duracion), 'Creando el video…');
  };
  const alLog = ({ message }: { message: string }) => {
    log.push(message);
    if (log.length > 60) log.shift();
    const t = tiempoEnLog(message);
    if (t !== null) avanzar(t);
  };
  // El core 0.13 no escribe «time=» en el log mientras trabaja: el avance llega por este evento,
  // con `time` en microsegundos del video ya creado (su `progress` no sirve con entradas en bucle).
  const alProgresar = ({ time }: { time: number }) => avanzar(time / 1e6);
  ff.on('log', alLog);
  ff.on('progress', alProgresar);
  try {
    const codigo = await ff.exec(args);
    if (codigo !== 0) {
      console.error(log.join('\n'));
      throw new Error('ffmpeg no pudo procesar los archivos');
    }
  } finally {
    ff.off('log', alLog);
    ff.off('progress', alProgresar);
  }
}

/** Convierte un audio (o el audio de un video) que el navegador no sabe leer a WAV. */
export function convertirAWav(archivo: Blob, extension: string, alProgreso?: AlProgreso): Promise<Blob> {
  return enCola(async () => {
    const ff = await cargarMotor(alProgreso);
    const entrada = `conv-entrada.${extension}`;
    await ff.writeFile(entrada, await bytes(archivo));
    try {
      await correr(ff, ['-i', entrada, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', 'conv.wav'], 0);
      const datos = (await ff.readFile('conv.wav')) as Uint8Array;
      return new Blob([datos as BlobPart], { type: 'audio/wav' });
    } finally {
      await ff.deleteFile(entrada).catch(() => undefined);
      await ff.deleteFile('conv.wav').catch(() => undefined);
    }
  });
}

/** Crea el MP4 (H.264 + AAC) del proyecto. */
export function exportar(p: Proyecto, calidad: Calidad, alProgreso?: AlProgreso): Promise<{ archivo: File; duracion: number }> {
  return enCola(async () => {
    if (!p.visuales.length || !p.audio) throw new Error('Falta el GIF o el audio');
    cancelado = false;
    try {
      return await exportarCon(p, calidad, alProgreso);
    } catch (e) {
      if (cancelado) throw new ErrorCancelado();
      throw e;
    }
  });
}

async function exportarCon(p: Proyecto, calidad: Calidad, alProgreso?: AlProgreso): Promise<{ archivo: File; duracion: number }> {
  const audioElegido = p.audio!;
  const ff = await cargarMotor(alProgreso);
  if (cancelado) throw new ErrorCancelado();
  alProgreso?.(0, 'Creando el video…');
  const escritos: string[] = [];
  const escribir = async (nombre: string, b: Blob) => {
    await ff.writeFile(nombre, await bytes(b));
    escritos.push(nombre);
  };
  try {
    const visuales: EntradaVisual[] = [];
    for (const [i, v] of p.visuales.entries()) {
      const nombre = `v${i}.${v.extension}`;
      await escribir(nombre, v.archivo);
      visuales.push({ archivo: nombre, tipo: v.tipo, ancho: v.ancho, alto: v.alto, duracion: v.duracion });
    }
    const audio = `audio.${audioElegido.extension}`;
    await escribir(audio, audioElegido.archivo);
    const salida = 'salida.mp4';
    const duracion = duracionFinal(p.recorte, p.opciones, duracionVisual(visuales, p.opciones));
    await correr(ff, argsExportar({ visuales, audio, recorte: p.recorte, opciones: p.opciones, calidad, salida }), duracion, alProgreso);
    escritos.push(salida);
    const datos = (await ff.readFile(salida)) as Uint8Array;
    const fecha = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    alProgreso?.(1, '¡Listo!');
    return { archivo: new File([datos as BlobPart], `gif-audio-${fecha}.mp4`, { type: 'video/mp4' }), duracion };
  } finally {
    // Tras cancelar, el motor ya no existe: no hay nada que borrar.
    if (!cancelado) for (const nombre of escritos) await ff.deleteFile(nombre).catch(() => undefined);
  }
}
