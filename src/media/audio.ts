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
  /** Segundo del audio original que suena ahora (null si ya terminó). */
  posicion: () => number | null;
}

/**
 * Hace sonar el tramo con la velocidad, el volumen y los fundidos elegidos (lo mismo que tendrá el video).
 * Se usa un <audio> con `preservesPitch`: a otra velocidad la voz mantiene su tono (como atempo en ffmpeg).
 * `duracion` es lo que dura en el video, ya con la velocidad aplicada.
 */
export function escucharTramo(archivo: Blob, recorte: Recorte, duracion: number, opciones: OpcionesEdicion, alTerminar: () => void): Reproduccion {
  const ctx = contextoAudio();
  const velocidad = opciones.velocidad || 1;
  const fin = recorte.inicio + duracion * velocidad;
  const url = URL.createObjectURL(archivo);
  const el = new Audio();
  el.preload = 'auto';
  el.preservesPitch = true;
  el.src = url;
  const fuente = ctx.createMediaElementSource(el);
  const ganancia = ctx.createGain();
  fuente.connect(ganancia).connect(ctx.destination);
  const volumen = opciones.volumen / 100;
  ganancia.gain.value = 0;

  let activa = true;
  let cuadro = 0;
  let reserva = 0;
  const terminar = (avisar: boolean) => {
    if (!activa) return;
    activa = false;
    cancelAnimationFrame(cuadro);
    clearTimeout(reserva);
    el.pause();
    fuente.disconnect();
    ganancia.disconnect();
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
    if (avisar) alTerminar();
  };
  const vigilar = () => {
    if (!activa) return;
    if (el.ended || el.currentTime >= fin) terminar(true);
    else cuadro = requestAnimationFrame(vigilar);
  };

  el.addEventListener(
    'loadedmetadata',
    () => {
      el.currentTime = recorte.inicio;
      el.playbackRate = velocidad;
      void el
        .play()
        .then(() => {
          if (!activa) return;
          // Los fundidos se programan desde que empieza a sonar, en tiempo real (ya con la velocidad).
          const ahora = ctx.currentTime;
          const f = fundidos(opciones, duracion);
          ganancia.gain.setValueAtTime(f.entrada > 0 ? 0 : volumen, ahora);
          if (f.entrada > 0) ganancia.gain.linearRampToValueAtTime(volumen, ahora + f.entrada);
          if (f.salida > 0) {
            ganancia.gain.setValueAtTime(volumen, ahora + duracion - f.salida);
            ganancia.gain.linearRampToValueAtTime(0, ahora + duracion);
          }
          // Por si el navegador no avisa a tiempo del final del tramo.
          reserva = window.setTimeout(() => terminar(true), duracion * 1000 + 400);
          cuadro = requestAnimationFrame(vigilar);
        })
        .catch(() => terminar(true));
    },
    { once: true },
  );
  el.addEventListener('error', () => terminar(true), { once: true });

  return {
    detener: () => terminar(false),
    posicion: () => (activa ? Math.max(recorte.inicio, el.currentTime) : null),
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
