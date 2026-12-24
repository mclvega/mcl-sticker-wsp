import { hostPermitido, MAXIMO_BYTES, medioEnPagina, normalizarRespuesta, parametrosBusqueda, urlApiGiphy } from '../../src/core/giphy';

// Búsqueda de GIF y stickers en GIPHY sin exponer la API key (variable GIPHY_API_KEY en Netlify y en .env).
// GET /api/giphy?q=&tipo=gifs|stickers&offset=   → página normalizada (sin q: tendencias).
// GET /api/archivo?url=                          → descarga un GIF/MP4/WebP de GIPHY o Tenor (solo esos hosts).
//   Así el navegador nunca habla con otros dominios y la CSP queda en connect-src 'self'.

const json = (datos: unknown, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });

async function buscar(req: Request): Promise<Response> {
  const clave = Netlify.env.get('GIPHY_API_KEY');
  if (!clave) return json({ error: 'sin-clave', mensaje: 'Falta GIPHY_API_KEY en el servidor' }, 503);
  const b = parametrosBusqueda(new URL(req.url).searchParams);
  const r = await fetch(urlApiGiphy(clave, b)).catch(() => null);
  if (!r) return json({ error: 'red', mensaje: 'No se pudo conectar con GIPHY' }, 502);
  if (r.status === 429) return json({ error: 'limite', mensaje: 'GIPHY pidió esperar un momento' }, 429);
  if (!r.ok) return json({ error: 'giphy', mensaje: `GIPHY respondió ${r.status}` }, 502);
  // Las tendencias cambian poco: unos minutos de caché en el CDN alivian el límite de la API.
  return json(normalizarRespuesta(await r.json(), b.tipo), 200, 'public, max-age=300');
}

async function descargar(req: Request): Promise<Response> {
  let url = new URL(req.url).searchParams.get('url') ?? '';
  if (!hostPermitido(url)) return json({ error: 'host', mensaje: 'Solo enlaces de GIPHY o Tenor' }, 400);

  let r = await fetch(url, { redirect: 'follow' }).catch(() => null);
  // Página de Tenor (o de GIPHY): se busca el archivo en sus etiquetas og:.
  if (r?.ok && (r.headers.get('content-type') ?? '').includes('text/html')) {
    const medio = medioEnPagina(await r.text());
    if (!medio) return json({ error: 'pagina', mensaje: 'No se encontró el GIF en esa página' }, 404);
    url = medio;
    r = await fetch(url, { redirect: 'follow' }).catch(() => null);
  }
  if (!r) return json({ error: 'red', mensaje: 'No se pudo descargar' }, 502);
  if (!r.ok || !r.body) return json({ error: 'descarga', mensaje: `El servidor respondió ${r.status}` }, 502);
  if (!hostPermitido(r.url || url)) return json({ error: 'host', mensaje: 'Redirección no permitida' }, 400);

  const tipo = r.headers.get('content-type') ?? 'application/octet-stream';
  if (!/^(image|video)\//i.test(tipo)) return json({ error: 'tipo', mensaje: 'El enlace no es un GIF, imagen o video' }, 415);
  const largo = Number(r.headers.get('content-length') ?? 0);
  if (largo > MAXIMO_BYTES) return json({ error: 'grande', mensaje: 'El archivo pesa más de 20 MB' }, 413);

  // Se reenvía en streaming (las funciones de Netlify admiten hasta 20 MB así).
  return new Response(r.body, {
    headers: {
      'content-type': tipo,
      'cache-control': 'public, max-age=86400',
      ...(largo ? { 'content-length': String(largo) } : {}),
    },
  });
}

export default async (req: Request) => {
  if (req.method !== 'GET') return json({ error: 'metodo', mensaje: 'Método no permitido' }, 405);
  const ruta = new URL(req.url).pathname;
  if (ruta === '/api/archivo') return descargar(req);
  return buscar(req);
};

export const config = { path: ['/api/giphy', '/api/archivo'] };
