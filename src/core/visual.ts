import { duracionFinal, fundidos, largo, type Calidad, type OpcionesEdicion, type Recorte } from './recorte';

/*
 * La parte visual del video y el comando de ffmpeg (lógica pura: tests/visual.test.ts).
 * - Un GIF o video: se repite en bucle durante todo el audio.
 * - Una imagen fija: queda quieta (o con un zoom lento) durante todo el audio.
 * - Varias imágenes o GIF: una secuencia con corte o fundido entre ellas.
 */

export type TipoVisual = 'animado' | 'imagen';

/** Un archivo visual ya escrito en el sistema de archivos de ffmpeg. */
export interface EntradaVisual {
  /** Nombre dentro de ffmpeg (p. ej. «v0.gif»). */
  archivo: string;
  tipo: TipoVisual;
  ancho: number;
  alto: number;
  /** Lo que dura una vuelta (GIF o video); null en imágenes fijas. */
  duracion: number | null;
}

export interface PedidoExportar {
  visuales: EntradaVisual[];
  /** Nombre del audio dentro de ffmpeg (puede ser el mismo video que la parte visual). */
  audio: string;
  recorte: Recorte;
  opciones: OpcionesEdicion;
  calidad: Calidad;
  salida: string;
}

/** Ajustes de codificación por calidad: lado mayor del video, CRF de x264 y bitrate del audio. */
export const CALIDADES: Record<Calidad, { nombre: string; lado: number; crf: number; audio: string; preset: string }> = {
  ligera: { nombre: 'Ligera (480 px, más rápida)', lado: 480, crf: 28, audio: '96k', preset: 'veryfast' },
  normal: { nombre: 'Normal (720 px)', lado: 720, crf: 24, audio: '128k', preset: 'veryfast' },
};

/** Lado del video cuadrado (medida de sticker), igual en las dos calidades. */
export const LADO_CUADRADO = 512;
export const FPS = 25;
/** Duración del fundido entre imágenes de una secuencia. */
export const FUNDIDO_SECUENCIA = 0.5;
/** Tope de tramos en una secuencia (las imágenes se repiten en orden hasta cubrir el audio). */
export const MAXIMO_TRAMOS = 60;
/** Zoom final de una imagen fija con «zoom lento». */
export const ZOOM_FINAL = 1.15;

const COLOR_FONDO = { negro: 'black', blanco: 'white' } as const;

/* ---------- Tipos de archivo ---------- */

/** Extensión para el archivo dentro de ffmpeg, según su tipo MIME (o el nombre). */
export function extension(mime: string, nombre = ''): string {
  const porMime: Record<string, string> = {
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/png': 'png',
    'image/apng': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-matroska': 'mkv',
    'video/3gpp': '3gp',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/webm': 'webm',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/amr': 'amr',
    'audio/3gpp': '3gp',
  };
  const base = mime.split(';')[0].trim().toLowerCase();
  if (porMime[base]) return porMime[base];
  const delNombre = /\.([a-z0-9]{2,5})$/i.exec(nombre)?.[1]?.toLowerCase();
  if (delNombre) return delNombre === 'jpeg' ? 'jpg' : delNombre;
  if (base.startsWith('video/')) return 'mp4';
  if (base.startsWith('audio/')) return 'm4a';
  return 'bin';
}

export const esVideo = (mime: string) => mime.toLowerCase().startsWith('video/');
export const esImagen = (mime: string) => mime.toLowerCase().startsWith('image/');

/** GIF y video se tratan como animados; WebP solo si sus bytes lo dicen; el resto, imagen fija. */
export function tipoVisual(mime: string, bytes?: Uint8Array): TipoVisual {
  const m = mime.toLowerCase();
  if (m.startsWith('video/') || m === 'image/gif') return 'animado';
  if (m === 'image/webp' && bytes && esWebpAnimado(bytes)) return 'animado';
  return 'imagen';
}

const texto = (b: Uint8Array, desde: number, largoTexto: number) => String.fromCharCode(...b.subarray(desde, desde + largoTexto));

/** Recorre los bloques RIFF de un WebP y llama a `alBloque(tipo, inicioDatos, largoDatos)`. */
function bloquesWebp(b: Uint8Array, alBloque: (tipo: string, inicio: number, largoDatos: number) => void): boolean {
  if (b.length < 16 || texto(b, 0, 4) !== 'RIFF' || texto(b, 8, 4) !== 'WEBP') return false;
  let p = 12;
  while (p + 8 <= b.length) {
    const tipo = texto(b, p, 4);
    const tam = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24);
    if (tam < 0) break;
    alBloque(tipo, p + 8, tam);
    p += 8 + tam + (tam & 1);
  }
  return true;
}

export function esWebpAnimado(b: Uint8Array): boolean {
  let animado = false;
  bloquesWebp(b, (tipo, inicio) => {
    if (tipo === 'VP8X' && b[inicio] & 0x02) animado = true;
    if (tipo === 'ANMF') animado = true;
  });
  return animado;
}

/** Duración de una vuelta de un WebP animado (suma de los cuadros), o null. */
export function duracionWebp(b: Uint8Array): number | null {
  let total = 0;
  let cuadros = 0;
  bloquesWebp(b, (tipo, inicio, tam) => {
    if (tipo === 'ANMF' && tam >= 16) {
      total += b[inicio + 12] | (b[inicio + 13] << 8) | (b[inicio + 14] << 16);
      cuadros++;
    }
  });
  return cuadros > 1 && total > 0 ? total / 1000 : null;
}

/**
 * Duración de una vuelta de un GIF animado (suma de los retardos de cada cuadro), o null si es fijo.
 * Los retardos de 0 o 1 centésima se cuentan como 10, igual que hacen los navegadores y ffmpeg.
 */
export function duracionGif(b: Uint8Array): number | null {
  if (b.length < 13 || texto(b, 0, 3) !== 'GIF') return null;
  let p = 13;
  if (b[10] & 0x80) p += 3 * (1 << ((b[10] & 0x07) + 1));
  let centesimas = 0;
  let cuadros = 0;
  let retardo = 0;
  const saltarSubbloques = () => {
    while (p < b.length && b[p] !== 0) p += b[p] + 1;
    p++;
  };
  while (p < b.length) {
    const marca = b[p];
    if (marca === 0x3b) break; // fin del archivo
    if (marca === 0x21) {
      // Extensión: 0xF9 = control gráfico (trae el retardo del cuadro siguiente).
      if (b[p + 1] === 0xf9 && p + 5 < b.length) retardo = b[p + 4] | (b[p + 5] << 8);
      p += 2;
      saltarSubbloques();
    } else if (marca === 0x2c) {
      cuadros++;
      centesimas += retardo < 2 ? 10 : retardo;
      retardo = 0;
      const banderas = b[p + 9];
      p += 10;
      if (banderas & 0x80) p += 3 * (1 << ((banderas & 0x07) + 1));
      p++; // tamaño mínimo del código LZW
      saltarSubbloques();
    } else {
      break; // archivo dañado: nos quedamos con lo leído
    }
  }
  return cuadros > 1 ? centesimas / 100 : null;
}

/* ---------- Tamaño y tiempos ---------- */

const par = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Tamaño del video: cuadrado de `LADO_CUADRADO`, o con la forma del primer archivo y su lado mayor en `lado`.
 * Siempre en números pares (lo exige H.264 con yuv420p).
 */
export function tamanoSalida(ancho: number, alto: number, lado: number, ajuste: OpcionesEdicion['ajuste']): { ancho: number; alto: number } {
  if (ajuste === 'cuadrado') return { ancho: LADO_CUADRADO, alto: LADO_CUADRADO };
  if (!(ancho > 0) || !(alto > 0)) return { ancho: par(lado), alto: par(lado) };
  return ancho >= alto ? { ancho: par(lado), alto: par((lado * alto) / ancho) } : { ancho: par((lado * ancho) / alto), alto: par(lado) };
}

export interface Secuencia {
  /** Índice del archivo de cada tramo, en orden (se repiten si hace falta cubrir el audio). */
  indices: number[];
  /** Segundos de cada tramo (incluido el fundido). */
  porTramo: number;
  /** Segundos de fundido entre tramos (0 = corte). */
  solape: number;
  /** Lo que dura una pasada por todas las imágenes. */
  unaPasada: number;
}

/**
 * Reparte el tiempo entre `n` imágenes para cubrir `duracion` segundos.
 * - `segundosPorImagen` 0: una sola pasada que dura exactamente lo mismo que el audio.
 * - Si no, cada imagen dura eso y la secuencia se repite en orden hasta cubrir el audio.
 */
export function secuencia(n: number, duracion: number, segundosPorImagen: number, transicion: OpcionesEdicion['transicion']): Secuencia {
  const cantidad = Math.max(1, Math.floor(n));
  if (segundosPorImagen <= 0) {
    const solape = transicion === 'fundido' && cantidad > 1 ? Math.min(FUNDIDO_SECUENCIA, duracion / cantidad / 3) : 0;
    const porTramo = (duracion + (cantidad - 1) * solape) / cantidad;
    return { indices: [...Array(cantidad).keys()], porTramo, solape, unaPasada: duracion };
  }
  const porTramo = segundosPorImagen;
  const solape = transicion === 'fundido' && cantidad > 1 ? Math.min(FUNDIDO_SECUENCIA, porTramo / 3) : 0;
  const unaPasada = cantidad * porTramo - (cantidad - 1) * solape;
  const indices: number[] = [];
  // Tramos necesarios: el primero aporta porTramo y cada uno de los siguientes, porTramo - solape.
  const necesarios = Math.max(1, Math.ceil((duracion - solape) / (porTramo - solape) - 1e-9));
  for (let i = 0; i < Math.min(necesarios, MAXIMO_TRAMOS); i++) indices.push(i % cantidad);
  return { indices, porTramo, solape, unaPasada };
}

/** Duración de una vuelta de la parte visual (null si no tiene: imagen fija o secuencia repartida). */
export function duracionVisual(visuales: EntradaVisual[], opciones: OpcionesEdicion): number | null {
  if (visuales.length === 1) return visuales[0].tipo === 'animado' ? visuales[0].duracion : null;
  if (visuales.length > 1 && opciones.segundosPorImagen > 0) return secuencia(visuales.length, Infinity, opciones.segundosPorImagen, opciones.transicion).unaPasada;
  return null;
}

/* ---------- Comando de ffmpeg ---------- */

const num = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * Opciones para repetir un archivo animado sin fin. El demuxer de WebP animado no admite
 * `-stream_loop` (se cuelga): se le pide que respete su propio bucle con `-ignore_loop 0`.
 */
export const bucle = (archivo: string) => (/\.webp$/i.test(archivo) ? ['-ignore_loop', '0'] : ['-stream_loop', '-1']);

/** Escala un archivo al tamaño del video: encaja con bordes transparentes o recorta para llenar. */
function filtroEscala(ancho: number, alto: number, ajuste: OpcionesEdicion['ajuste']): string {
  return ajuste === 'cuadrado'
    ? `scale=${ancho}:${alto}:force_original_aspect_ratio=increase,crop=${ancho}:${alto}`
    : `scale=${ancho}:${alto}:force_original_aspect_ratio=decrease,pad=${ancho}:${alto}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
}

/** Pone el cuadro (con transparencia) sobre el color de fondo y lo deja listo para H.264. */
function aplanar(entrada: string, salida: string, ancho: number, alto: number, fondo: OpcionesEdicion['fondo'], segundos: number, id: string): string {
  return (
    `color=c=${COLOR_FONDO[fondo]}:s=${ancho}x${alto}:r=${FPS}:d=${num(segundos)}[fondo${id}];` +
    `[fondo${id}][${entrada}]overlay=shortest=1:format=auto,scale=out_range=tv,format=yuv420p,setsar=1[${salida}]`
  );
}

/** Argumentos completos de ffmpeg para exportar el MP4 (H.264 + AAC) que acepta WhatsApp. */
export function argsExportar(p: PedidoExportar): string[] {
  const { visuales, opciones } = p;
  if (!visuales.length) throw new Error('Falta el GIF o la imagen');
  const calidad = CALIDADES[p.calidad];
  const duracion = duracionFinal(p.recorte, opciones, duracionVisual(visuales, opciones));
  const tam = tamanoSalida(visuales[0].ancho, visuales[0].alto, calidad.lado, opciones.ajuste);
  const escala = filtroEscala(tam.ancho, tam.alto, opciones.ajuste);
  const entradas: string[] = [];
  const filtros: string[] = [];

  if (visuales.length === 1) {
    const v = visuales[0];
    if (v.tipo === 'animado') {
      entradas.push(...bucle(v.archivo), '-i', v.archivo);
      filtros.push(`[0:v]fps=${FPS},format=rgba,${escala}[capa0]`);
    } else if (opciones.zoom) {
      // Zoom lento: se trabaja al doble de tamaño para que el movimiento no tiemble.
      const cuadros = Math.max(1, Math.round(duracion * FPS));
      const paso = (ZOOM_FINAL - 1) / cuadros;
      entradas.push('-i', v.archivo);
      filtros.push(
        `[0:v]format=rgba,${filtroEscala(tam.ancho * 2, tam.alto * 2, opciones.ajuste)},` +
          `zoompan=z='min(zoom+${paso.toFixed(6)},${ZOOM_FINAL})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${cuadros}:s=${tam.ancho}x${tam.alto}:fps=${FPS}[capa0]`,
      );
    } else {
      entradas.push('-loop', '1', '-framerate', String(FPS), '-i', v.archivo);
      filtros.push(`[0:v]format=rgba,${escala}[capa0]`);
    }
    filtros.push(aplanar('capa0', 'v', tam.ancho, tam.alto, opciones.fondo, duracion, '0'));
  } else {
    const s = secuencia(visuales.length, duracion, opciones.segundosPorImagen, opciones.transicion);
    s.indices.forEach((indice, k) => {
      const v = visuales[indice];
      if (v.tipo === 'animado') entradas.push(...bucle(v.archivo), '-t', num(s.porTramo), '-i', v.archivo);
      else entradas.push('-loop', '1', '-framerate', String(FPS), '-t', num(s.porTramo), '-i', v.archivo);
      filtros.push(`[${k}:v]fps=${FPS},format=rgba,${escala}[capa${k}]`);
      filtros.push(aplanar(`capa${k}`, `tramo${k}`, tam.ancho, tam.alto, opciones.fondo, s.porTramo, String(k)));
    });
    const n = s.indices.length;
    if (n === 1) {
      filtros.push('[tramo0]null[v]');
    } else if (s.solape > 0) {
      // Cadena de fundidos: cada uno empieza cuando termina el tramo anterior, menos el solape.
      let anterior = 'tramo0';
      for (let k = 1; k < n; k++) {
        const salida = k === n - 1 ? 'v' : `x${k}`;
        const desde = k * (s.porTramo - s.solape);
        filtros.push(`[${anterior}][tramo${k}]xfade=transition=fade:duration=${num(s.solape)}:offset=${num(desde)}[${salida}]`);
        anterior = salida;
      }
    } else {
      filtros.push(`${s.indices.map((_, k) => `[tramo${k}]`).join('')}concat=n=${n}:v=1:a=0[v]`);
    }
  }

  // Audio: el tramo elegido, con velocidad, volumen y fundidos.
  const indiceAudio = entradas.filter((a) => a === '-i').length;
  // Se lee el pedazo del audio original que llena el video a esa velocidad.
  const velocidad = opciones.velocidad || 1;
  entradas.push('-ss', num(p.recorte.inicio), '-t', num(Math.min(largo(p.recorte), duracion * velocidad)), '-i', p.audio);
  const f = fundidos(opciones, duracion);
  const audio = [`aresample=44100`];
  // atempo cambia la velocidad sin cambiar el tono; los fundidos van después, sobre la duración final.
  if (velocidad !== 1) audio.push(`atempo=${num(velocidad)}`);
  if (opciones.volumen !== 100) audio.push(`volume=${num(opciones.volumen / 100)}`);
  if (f.entrada > 0) audio.push(`afade=t=in:st=0:d=${num(f.entrada)}`);
  if (f.salida > 0) audio.push(`afade=t=out:st=${num(duracion - f.salida)}:d=${num(f.salida)}`);
  filtros.push(`[${indiceAudio}:a]${audio.join(',')}[a]`);

  return [
    ...entradas,
    '-filter_complex', filtros.join(';'),
    '-map', '[v]',
    '-map', '[a]',
    '-c:v', 'libx264',
    '-preset', calidad.preset,
    '-profile:v', 'main',
    '-crf', String(calidad.crf),
    '-pix_fmt', 'yuv420p',
    '-r', String(FPS),
    '-c:a', 'aac',
    '-b:a', calidad.audio,
    '-ac', '2',
    '-t', num(duracion),
    '-movflags', '+faststart',
    p.salida,
  ];
}
