import { describe, expect, it } from 'vitest';
import { enlacePegado, hostPermitido, medioEnPagina, normalizarRespuesta, parametrosBusqueda, POR_PAGINA, urlApiGiphy } from '../src/core/giphy';

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `GIF ${id}`,
  images: {
    fixed_width_small: { url: `https://media1.giphy.com/media/${id}/100w.gif`, webp: `https://media1.giphy.com/media/${id}/100w.webp`, width: '100', height: '80' },
    original: { url: `https://media1.giphy.com/media/${id}/giphy.gif`, mp4: `https://media1.giphy.com/media/${id}/giphy.mp4`, webp: `https://media1.giphy.com/media/${id}/giphy.webp` },
    ...extra,
  },
});

describe('normalizarRespuesta', () => {
  it('GIF: miniatura WebP y descarga MP4', () => {
    const p = normalizarRespuesta({ data: [item('abc123')], pagination: { total_count: 1, count: 1, offset: 0 } }, 'gifs');
    expect(p.resultados).toEqual([
      {
        id: 'abc123',
        titulo: 'GIF abc123',
        vista: 'https://media1.giphy.com/media/abc123/100w.webp',
        vistaAncho: 100,
        vistaAlto: 80,
        descarga: 'https://media1.giphy.com/media/abc123/giphy.mp4',
        tipoDescarga: 'video/mp4',
      },
    ]);
    expect(p.siguiente).toBeNull();
  });

  it('stickers: descarga WebP (con transparencia)', () => {
    const p = normalizarRespuesta({ data: [item('st1')] }, 'stickers');
    expect(p.resultados[0]).toMatchObject({ descarga: 'https://media1.giphy.com/media/st1/giphy.webp', tipoDescarga: 'image/webp' });
  });

  it('descarta lo que no trae enlaces de GIPHY', () => {
    const malo = { id: 'x', images: { fixed_width_small: { url: 'https://malo.com/a.gif' }, original: { mp4: 'https://malo.com/a.mp4' } } };
    expect(normalizarRespuesta({ data: [malo, null, 3] }, 'gifs').resultados).toEqual([]);
  });

  it('página siguiente si quedan resultados', () => {
    const data = Array.from({ length: POR_PAGINA }, (_, i) => item(`id${i}xx`));
    expect(normalizarRespuesta({ data, pagination: { total_count: 100, count: POR_PAGINA, offset: 24 } }, 'gifs').siguiente).toBe(48);
    expect(normalizarRespuesta({ data, pagination: { total_count: 48, count: POR_PAGINA, offset: 24 } }, 'gifs').siguiente).toBeNull();
  });

  it('respuesta rara: página vacía', () => {
    expect(normalizarRespuesta(null, 'gifs')).toEqual({ resultados: [], siguiente: null });
    expect(normalizarRespuesta({ data: 'x' }, 'gifs')).toEqual({ resultados: [], siguiente: null });
  });
});

describe('parámetros y URL de la API', () => {
  it('limpia la búsqueda', () => {
    expect(parametrosBusqueda(new URLSearchParams('q=  hola  &tipo=stickers&offset=24'))).toEqual({ q: 'hola', tipo: 'stickers', offset: 24 });
    expect(parametrosBusqueda(new URLSearchParams('tipo=otro&offset=-5'))).toEqual({ q: '', tipo: 'gifs', offset: 0 });
  });
  it('tendencias sin texto, búsqueda con texto', () => {
    expect(urlApiGiphy('K', { q: '', tipo: 'gifs', offset: 0 })).toContain('/v1/gifs/trending?api_key=K');
    const u = urlApiGiphy('K', { q: 'gato feliz', tipo: 'stickers', offset: 24 });
    expect(u).toContain('/v1/stickers/search?');
    expect(u).toContain('q=gato+feliz');
    expect(u).toContain('offset=24');
  });
});

describe('enlaces pegados', () => {
  it('página de GIPHY → WebP', () => {
    expect(enlacePegado('mira https://giphy.com/gifs/cat-funny-JIX9t2j0ZTN9S')).toBe('https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.webp');
    expect(enlacePegado('https://giphy.com/stickers/hello-l0MYt5jPR6QX5pnqM')).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.webp');
  });
  it('archivo directo de GIPHY o Tenor, tal cual', () => {
    expect(enlacePegado('https://media.tenor.com/abc/x.gif')).toBe('https://media.tenor.com/abc/x.gif');
    expect(enlacePegado('https://media2.giphy.com/media/ID/giphy.gif')).toBe('https://media2.giphy.com/media/ID/giphy.gif');
  });
  it('página de Tenor, tal cual (la función la resuelve)', () => {
    expect(enlacePegado('https://tenor.com/view/gato-gif-12345')).toBe('https://tenor.com/view/gato-gif-12345');
  });
  it('otros sitios o texto: null', () => {
    expect(enlacePegado('https://ejemplo.com/a.gif')).toBeNull();
    expect(enlacePegado('hola')).toBeNull();
  });
  it('hosts permitidos', () => {
    expect(hostPermitido('https://media.giphy.com/a')).toBe(true);
    expect(hostPermitido('http://media.giphy.com/a')).toBe(false);
    expect(hostPermitido('https://giphy.com.malo.net/a')).toBe(false);
  });
});

describe('medioEnPagina', () => {
  it('lee og:video o og:image de Tenor', () => {
    const html = '<head><meta property="og:image" content="https://media.tenor.com/x/a.gif"><meta content="https://media.tenor.com/x/a.mp4" property="og:video"></head>';
    expect(medioEnPagina(html)).toBe('https://media.tenor.com/x/a.mp4');
  });
  it('ignora enlaces de otros sitios', () => {
    expect(medioEnPagina('<meta property="og:image" content="https://malo.com/a.gif">')).toBeNull();
  });
});
