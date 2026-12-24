/*
 * Búsqueda en GIPHY y enlaces pegados (lógica pura, la usan el navegador y netlify/functions/giphy.mts).
 * La API key solo vive en la función de Netlify: el navegador habla con /api/giphy y /api/archivo.
 */

export type TipoBusqueda = 'gifs' | 'stickers';

export interface ResultadoGif {
  id: string;
  titulo: string;
  /** Miniatura para la cuadrícula. */
  vista: string;
  vistaAncho: number;
  vistaAlto: number;
  /** Archivo que se descarga al elegirlo (MP4 en los GIF, WebP animado con transparencia en los stickers). */
  descarga: string;
  tipoDescarga: string;
}

export interface PaginaGif {
  resultados: ResultadoGif[];
  /** offset de la página siguiente, o null si no hay más. */
  siguiente: number | null;
}

export const POR_PAGINA = 24;
/** Tope de lo que se descarga a través de /api/archivo. */
export const MAXIMO_BYTES = 20 * 1024 * 1024;

/** Hosts desde los que /api/archivo acepta descargar (no es un proxy abierto). */
export function hostPermitido(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return /(^|\.)giphy\.com$/i.test(u.hostname) || /(^|\.)tenor\.com$/i.test(u.hostname) || /(^|\.)tenor\.googleapis\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

const textoLimpio = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const entero = (v: unknown) => {
  const n = typeof v === 'string' ? Number.parseInt(v, 10) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const urlGiphy = (v: unknown) => {
  const u = textoLimpio(v, 2000);
  return u && hostPermitido(u) ? u : '';
};

type Imagen = Partial<Record<'url' | 'webp' | 'mp4' | 'width' | 'height', unknown>>;

/** Convierte la respuesta de la API de GIPHY en una página limpia (descarta lo que no sirve). */
export function normalizarRespuesta(entrada: unknown, tipo: TipoBusqueda): PaginaGif {
  const vacia: PaginaGif = { resultados: [], siguiente: null };
  if (typeof entrada !== 'object' || entrada === null) return vacia;
  const e = entrada as { data?: unknown; pagination?: Partial<Record<'total_count' | 'count' | 'offset', unknown>> };
  if (!Array.isArray(e.data)) return vacia;

  const resultados: ResultadoGif[] = [];
  for (const item of e.data) {
    if (typeof item !== 'object' || item === null) continue;
    const g = item as { id?: unknown; title?: unknown; images?: Record<string, Imagen | undefined> };
    const imgs = g.images ?? {};
    const chica = imgs.fixed_width_small ?? imgs.fixed_width ?? imgs.preview_gif ?? {};
    const vista = urlGiphy(chica.webp) || urlGiphy(chica.url);
    const original = imgs.original ?? {};
    let descarga = '';
    let tipoDescarga = '';
    if (tipo === 'stickers') {
      // El WebP conserva la transparencia y pesa mucho menos que el GIF.
      if ((descarga = urlGiphy(original.webp))) tipoDescarga = 'image/webp';
      else if ((descarga = urlGiphy(imgs.downsized_medium?.url) || urlGiphy(original.url))) tipoDescarga = 'image/gif';
    } else {
      if ((descarga = urlGiphy(original.mp4))) tipoDescarga = 'video/mp4';
      else if ((descarga = urlGiphy(imgs.downsized_medium?.url) || urlGiphy(original.url))) tipoDescarga = 'image/gif';
    }
    const id = textoLimpio(g.id, 80);
    if (!id || !vista || !descarga) continue;
    resultados.push({
      id,
      titulo: textoLimpio(g.title, 140),
      vista,
      vistaAncho: entero(chica.width) || 100,
      vistaAlto: entero(chica.height) || 100,
      descarga,
      tipoDescarga,
    });
  }

  const p = e.pagination ?? {};
  const offset = entero(p.offset);
  const cantidad = entero(p.count) || e.data.length;
  const total = entero(p.total_count);
  const siguiente = cantidad > 0 && (total === 0 || offset + cantidad < total) && e.data.length >= POR_PAGINA ? offset + cantidad : null;
  return { resultados, siguiente };
}

/** Valida los parámetros de búsqueda que llegan a la función. */
export function parametrosBusqueda(params: URLSearchParams): { q: string; tipo: TipoBusqueda; offset: number } {
  const offset = entero(params.get('offset'));
  return {
    q: textoLimpio(params.get('q'), 50),
    tipo: params.get('tipo') === 'stickers' ? 'stickers' : 'gifs',
    offset: Math.min(offset, 4999), // GIPHY no pagina más allá de 4999
  };
}

/** URL de la API de GIPHY: tendencias si no hay texto, búsqueda si lo hay. */
export function urlApiGiphy(clave: string, b: { q: string; tipo: TipoBusqueda; offset: number }): string {
  const u = new URL(`https://api.giphy.com/v1/${b.tipo}/${b.q ? 'search' : 'trending'}`);
  u.searchParams.set('api_key', clave);
  if (b.q) {
    u.searchParams.set('q', b.q);
    u.searchParams.set('lang', 'es');
  }
  u.searchParams.set('limit', String(POR_PAGINA));
  u.searchParams.set('offset', String(b.offset));
  u.searchParams.set('rating', 'pg-13');
  u.searchParams.set('bundle', 'messaging_non_clips');
  return u.toString();
}

/**
 * De un texto pegado, el enlace a descargar:
 * - página de GIPHY (giphy.com/gifs/…-ID o /stickers/…-ID) → su WebP animado
 * - archivo directo de GIPHY o Tenor → tal cual
 * - página de Tenor (tenor.com/view/…) → tal cual (la función busca el archivo dentro de la página)
 * null si no es un enlace de GIPHY o Tenor.
 */
export function enlacePegado(texto: string): string | null {
  const encontrado = /https?:\/\/[^\s"'<>]+/i.exec(texto.trim())?.[0];
  if (!encontrado) return null;
  let u: URL;
  try {
    u = new URL(encontrado.replace(/^http:/i, 'https:'));
  } catch {
    return null;
  }
  if (!hostPermitido(u.href)) return null;
  const host = u.hostname.toLowerCase();
  if (host === 'giphy.com' || host === 'www.giphy.com') {
    const m = /^\/(?:gifs|stickers|embed|clips)\/(?:[^/]*-)?([a-z0-9]{6,})\/?/i.exec(u.pathname);
    return m ? `https://media.giphy.com/media/${m[1]}/giphy.webp` : null;
  }
  return u.href;
}

/** En el HTML de una página de Tenor, el enlace al GIF o MP4 (etiquetas og:). */
export function medioEnPagina(html: string): string | null {
  for (const prop of ['og:video:secure_url', 'og:video', 'og:image']) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
    const url = (re.exec(html) ?? re2.exec(html))?.[1]?.replace(/&amp;/g, '&');
    if (url && hostPermitido(url)) return url;
  }
  return null;
}
