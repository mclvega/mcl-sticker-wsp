/*
 * Compartir el MP4 en WhatsApp.
 * En el móvil se usa el menú «Compartir» del sistema (Web Share API con archivos): se elige WhatsApp
 * y el video llega con su audio. Donde no se puede (casi todos los navegadores de escritorio), se descarga.
 */

export function puedeCompartir(archivo: File): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [archivo] });
}

export type ResultadoCompartir = 'compartido' | 'cancelado' | 'no-disponible';

export async function compartir(archivo: File): Promise<ResultadoCompartir> {
  if (!puedeCompartir(archivo)) return 'no-disponible';
  try {
    // Sin texto ni título: WhatsApp lo trata como un video y no como un mensaje con enlace.
    await navigator.share({ files: [archivo] });
    return 'compartido';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelado';
    return 'no-disponible';
  }
}

export function descargar(archivo: File, url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = archivo.name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** WhatsApp Web, para adjuntar el video descargado desde el computador. */
export const URL_WHATSAPP_WEB = 'https://web.whatsapp.com/';
