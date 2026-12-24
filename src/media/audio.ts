import { fundidos, type OpcionesEdicion, type Recorte } from '../core/recorte';
import { convertirAWav, type AlProgreso } from './ffmpeg';

/*
 * Audio en el navegador (Web Audio): decodificar para la forma de onda, escuchar el tramo elegido
 * con el volumen y los fundidos, y grabar con el micrófono.
 */

let contexto: AudioContext | null = null;
export function contextoAudio(): AudioContext {
  contexto ??= new AudioContext();
  if (contexto.state === 'suspended') void contexto.resume();
  return contexto;
}

/**
 * Decodifica un audio o el audio de un video. Si el navegador no lo entiende (p. ej. .opus en Safari
 * o ciertos videos), se convierte antes a WAV con ffmpeg.
 * Devuelve también el archivo que se le pasará a ffmpeg al exportar.
 */
export async function decodificar(archivo: Blob, extension: string, alProgreso?: AlProgreso): Promise<{ buffer: AudioBuffer; archivo: Blob; extension: string }> {
  const ctx = contextoAudio();
  try {
    const buffer = await ctx.decodeAudioData(await archivo.arrayBuffer());
    return { buffer, archivo, extension };
  } catch {
    const wav = await convertirAWav(archivo, extension, alProgreso);
    const buffer = await ctx.decodeAudioData(await wav.arrayBuffer());
    return { buffer, archivo: wav, extension: 'wav' };
  }
}

/** Mezcla los canales en uno (para dibujar la forma de onda). */
export function mono(buffer: AudioBuffer): Float32Array {
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
  const salida = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const datos = buffer.getChannelData(c);
    for (let i = 0; i < datos.length; i++) salida[i] += datos[i] / buffer.numberOfChannels;
  }
  return salida;
}

/** ¿Tiene sonido de verdad? (un video sin pista de audio suele decodificarse como silencio). */
export function tieneSonido(buffer: AudioBuffer): boolean {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const datos = buffer.getChannelData(c);
    for (let i = 0; i < datos.length; i += 64) if (Math.abs(datos[i]) > 0.003) return true;
  }
  return false;
}

export interface Reproduccion {
  detener: () => void;
  /** Segundo del audio que suena ahora (null si ya terminó). */
  posicion: () => number | null;
}

/** Hace sonar el tramo con el volumen y los fundidos elegidos (lo mismo que tendrá el video). */
export function escucharTramo(buffer: AudioBuffer, recorte: Recorte, duracion: number, opciones: OpcionesEdicion, alTerminar: () => void): Reproduccion {
  const ctx = contextoAudio();
  const fuente = ctx.createBufferSource();
  fuente.buffer = buffer;
  const ganancia = ctx.createGain();
  const volumen = opciones.volumen / 100;
  const ahora = ctx.currentTime + 0.05;
  const f = fundidos(opciones, duracion);
  ganancia.gain.setValueAtTime(f.entrada > 0 ? 0 : volumen, ahora);
  if (f.entrada > 0) ganancia.gain.linearRampToValueAtTime(volumen, ahora + f.entrada);
  if (f.salida > 0) {
    ganancia.gain.setValueAtTime(volumen, ahora + duracion - f.salida);
    ganancia.gain.linearRampToValueAtTime(0, ahora + duracion);
  }
  fuente.connect(ganancia).connect(ctx.destination);
  fuente.start(ahora, recorte.inicio, duracion);
  let activa = true;
  fuente.onended = () => {
    activa = false;
    alTerminar();
  };
  return {
    detener: () => {
      if (!activa) return;
      activa = false;
      fuente.onended = null;
      try {
        fuente.stop();
      } catch {
        /* ya se había detenido */
      }
    },
    posicion: () => (activa ? recorte.inicio + Math.max(0, ctx.currentTime - ahora) : null),
  };
}

export interface Grabacion {
  detener: () => Promise<Blob>;
  cancelar: () => void;
  /** Nivel del micrófono entre 0 y 1 (para el medidor). */
  nivel: () => number;
}

export const puedeGrabar = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** Empieza a grabar con el micrófono (pide permiso la primera vez). */
export async function grabar(): Promise<Grabacion> {
  const flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const tipo = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const grabador = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
  const partes: Blob[] = [];
  grabador.ondataavailable = (e) => e.data.size && partes.push(e.data);
  grabador.start(250);

  const ctx = contextoAudio();
  const analizador = ctx.createAnalyser();
  analizador.fftSize = 512;
  const origen = ctx.createMediaStreamSource(flujo);
  origen.connect(analizador);
  const muestras = new Float32Array(analizador.fftSize);

  const cerrar = () => {
    origen.disconnect();
    for (const pista of flujo.getTracks()) pista.stop();
  };
  return {
    detener: () =>
      new Promise((resolver) => {
        grabador.onstop = () => {
          cerrar();
          resolver(new Blob(partes, { type: grabador.mimeType || tipo || 'audio/webm' }));
        };
        grabador.stop();
      }),
    cancelar: () => {
      grabador.onstop = null;
      if (grabador.state !== 'inactive') grabador.stop();
      cerrar();
    },
    nivel: () => {
      analizador.getFloatTimeDomainData(muestras);
      let m = 0;
      for (const v of muestras) m = Math.max(m, Math.abs(v));
      return Math.min(1, m * 1.5);
    },
  };
}
