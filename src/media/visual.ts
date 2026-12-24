import { nuevoId, type Visual } from '../app';
import { duracionGif, duracionWebp, esImagen, esVideo, extension, tipoVisual } from '../core/visual';

/*
 * Lee un archivo elegido (subido, pegado, buscado o compartido) y lo deja listo para la vista previa y ffmpeg.
 * Las fotos se convierten a PNG en el navegador: así se respeta la orientación de la cámara, se aceptan
 * los formatos que entienda el navegador (HEIC en iPhone, AVIF…) y se achican las fotos enormes.
 */

/** Lado mayor de una foto al pasarla a ffmpeg (el doble del video Normal, para el zoom). */
const LADO_FOTO = 1440;
/** Tope de un GIF o video (lo demás ralentiza demasiado el teléfono). */
export const MAXIMO_VISUAL = 60 * 1024 * 1024;
export const MAXIMO_VIDEO_SEGUNDOS = 60;

export class ErrorArchivo extends Error {}

/** Tipo MIME del archivo, deducido del nombre si el navegador no lo da. */
export function tipoDe(archivo: Blob, nombre: string): string {
  if (archivo.type) return archivo.type.toLowerCase();
  const ext = extension('', nombre);
  const mapa: Record<string, string> = {
    gif: 'image/gif', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', heic: 'image/heic', avif: 'image/avif',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac', amr: 'audio/amr',
  };
  return mapa[ext] ?? '';
}

export const esVisual = (tipo: string) => esImagen(tipo) || esVideo(tipo);

function medidasVideo(url: string): Promise<{ ancho: number; alto: number; duracion: number }> {
  return new Promise((resolver, rechazar) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => resolver({ ancho: v.videoWidth, alto: v.videoHeight, duracion: v.duration });
    v.onerror = () => rechazar(new ErrorArchivo('Este video no se puede abrir en tu navegador.'));
    v.src = url;
  });
}

async function fotoAPng(archivo: Blob): Promise<{ png: Blob; ancho: number; alto: number }> {
  let imagen: ImageBitmap;
  try {
    imagen = await createImageBitmap(archivo);
  } catch {
    throw new ErrorArchivo('Esta imagen no se puede abrir en tu navegador.');
  }
  const escala = Math.min(1, LADO_FOTO / Math.max(imagen.width, imagen.height));
  const ancho = Math.max(2, Math.round(imagen.width * escala));
  const alto = Math.max(2, Math.round(imagen.height * escala));
  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;
  lienzo.getContext('2d')!.drawImage(imagen, 0, 0, ancho, alto);
  imagen.close();
  const png = await new Promise<Blob | null>((r) => lienzo.toBlob(r, 'image/png'));
  if (!png) throw new ErrorArchivo('No se pudo preparar la imagen.');
  return { png, ancho, alto };
}

/** Convierte un archivo en un Visual (lanza ErrorArchivo con un mensaje para mostrar). */
export async function cargarVisual(archivo: Blob, nombre: string): Promise<Visual> {
  const mime = tipoDe(archivo, nombre);
  if (!esVisual(mime)) throw new ErrorArchivo('Elige un GIF, una imagen o un video.');
  if (archivo.size > MAXIMO_VISUAL) throw new ErrorArchivo('El archivo pesa más de 60 MB.');

  if (esVideo(mime)) {
    const url = URL.createObjectURL(archivo);
    try {
      const m = await medidasVideo(url);
      if (!Number.isFinite(m.duracion) || m.duracion <= 0) throw new ErrorArchivo('No se pudo leer la duración del video.');
      if (m.duracion > MAXIMO_VIDEO_SEGUNDOS * 3) throw new ErrorArchivo('El video es muy largo: usa uno de menos de 3 minutos.');
      return { id: nuevoId(), archivo, nombre, extension: extension(mime, nombre), tipo: 'animado', url, esVideo: true, ancho: m.ancho, alto: m.alto, duracion: m.duracion };
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  }

  const bytes = mime === 'image/gif' || mime === 'image/webp' ? new Uint8Array(await archivo.arrayBuffer()) : undefined;
  const tipo = tipoVisual(mime, bytes);
  if (tipo === 'animado') {
    let medidas: ImageBitmap;
    try {
      medidas = await createImageBitmap(archivo);
    } catch {
      throw new ErrorArchivo('Este GIF no se puede abrir.');
    }
    const { width: ancho, height: alto } = medidas;
    medidas.close();
    const duracion = (mime === 'image/gif' ? duracionGif(bytes!) : duracionWebp(bytes!)) ?? null;
    // Un GIF de un solo cuadro es en realidad una foto.
    if (duracion !== null) {
      return { id: nuevoId(), archivo, nombre, extension: extension(mime, nombre), tipo: 'animado', url: URL.createObjectURL(archivo), esVideo: false, ancho, alto, duracion };
    }
  }

  const { png, ancho, alto } = await fotoAPng(archivo);
  return { id: nuevoId(), archivo: png, nombre, extension: 'png', tipo: 'imagen', url: URL.createObjectURL(png), esVideo: false, ancho, alto, duracion: null };
}

/** Descarga un archivo de GIPHY o Tenor a través de /api/archivo. */
export async function descargarDeInternet(url: string, nombre = 'gif'): Promise<{ archivo: Blob; nombre: string }> {
  let r: Response;
  try {
    r = await fetch(`/api/archivo?url=${encodeURIComponent(url)}`);
  } catch {
    throw new ErrorArchivo('Sin conexión: no se pudo descargar.');
  }
  if (!r.ok) {
    const datos = (await r.json().catch(() => null)) as { mensaje?: string } | null;
    throw new ErrorArchivo(datos?.mensaje ?? 'No se pudo descargar el GIF.');
  }
  const archivo = await r.blob();
  const ext = extension(archivo.type);
  return { archivo, nombre: `${nombre}.${ext}` };
}
