import { describe, expect, it } from 'vitest';
import { opcionesPorDefecto } from '../src/core/recorte';
import {
  argsExportar,
  duracionGif,
  duracionVisual,
  duracionWebp,
  esWebpAnimado,
  extension,
  secuencia,
  tamanoSalida,
  tipoVisual,
  type EntradaVisual,
} from '../src/core/visual';

/** GIF mínimo con un cuadro por retardo (en centésimas). */
function gif(retardos: number[]): Uint8Array {
  const b: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
  b.push(1, 0, 1, 0, 0, 0, 0); // 1×1, sin paleta global
  for (const r of retardos) {
    b.push(0x21, 0xf9, 4, 0, r & 0xff, r >> 8, 0, 0);
    b.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80); // con paleta local de 2 colores
    b.push(0, 0, 0, 255, 255, 255);
    b.push(2, 2, 0x44, 0x01, 0);
  }
  b.push(0x3b);
  return new Uint8Array(b);
}

/** WebP mínimo con bloques VP8X y ANMF (solo lo que se lee: banderas y duraciones). */
function webp(duraciones: number[], animado = true): Uint8Array {
  const bloques: number[] = [];
  const bloque = (tipo: string, datos: number[]) => {
    const t = datos.length;
    bloques.push(...[...tipo].map((c) => c.charCodeAt(0)), t & 0xff, (t >> 8) & 0xff, 0, 0, ...datos);
    if (t & 1) bloques.push(0);
  };
  bloque('VP8X', [animado ? 0x02 : 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (const d of duraciones) bloque('ANMF', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, d & 0xff, (d >> 8) & 0xff, (d >> 16) & 0xff, 0]);
  const tam = bloques.length + 4;
  return new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([tam & 0xff, (tam >> 8) & 0xff, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)), bloques));
}

describe('duracionGif', () => {
  it('suma los retardos', () => {
    expect(duracionGif(gif([10, 20, 30]))).toBeCloseTo(0.6);
  });
  it('retardos de 0 o 1 cuentan como 10', () => {
    expect(duracionGif(gif([0, 1, 5]))).toBeCloseTo(0.25);
  });
  it('un solo cuadro: GIF fijo', () => {
    expect(duracionGif(gif([50]))).toBeNull();
  });
  it('no es GIF', () => {
    expect(duracionGif(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('WebP', () => {
  it('detecta el animado y suma la duración', () => {
    const b = webp([100, 250, 150]);
    expect(esWebpAnimado(b)).toBe(true);
    expect(duracionWebp(b)).toBeCloseTo(0.5);
  });
  it('WebP fijo', () => {
    const b = webp([], false);
    expect(esWebpAnimado(b)).toBe(false);
    expect(duracionWebp(b)).toBeNull();
    expect(tipoVisual('image/webp', b)).toBe('imagen');
  });
});

describe('tipos de archivo', () => {
  it('GIF y video son animados; las fotos, fijas', () => {
    expect(tipoVisual('image/gif')).toBe('animado');
    expect(tipoVisual('video/mp4')).toBe('animado');
    expect(tipoVisual('image/jpeg')).toBe('imagen');
    expect(tipoVisual('image/webp', webp([100, 100]))).toBe('animado');
  });
  it('extensión por MIME o por nombre', () => {
    expect(extension('image/gif')).toBe('gif');
    expect(extension('audio/ogg; codecs=opus')).toBe('ogg');
    expect(extension('', 'nota.OPUS')).toBe('opus');
    expect(extension('', 'foto.jpeg')).toBe('jpg');
    expect(extension('video/x-algo')).toBe('mp4');
  });
});

describe('tamanoSalida', () => {
  it('lado mayor fijo y números pares', () => {
    expect(tamanoSalida(160, 120, 480, 'original')).toEqual({ ancho: 480, alto: 360 });
    expect(tamanoSalida(99, 200, 480, 'original')).toEqual({ ancho: 238, alto: 480 });
    expect(tamanoSalida(500, 281, 720, 'original')).toEqual({ ancho: 720, alto: 404 });
  });
  it('cuadrado', () => {
    expect(tamanoSalida(160, 120, 480, 'cuadrado')).toEqual({ ancho: 512, alto: 512 });
    expect(tamanoSalida(160, 120, 720, 'cuadrado')).toEqual({ ancho: 512, alto: 512 });
  });
  it('sin medidas: cuadrado', () => {
    expect(tamanoSalida(0, 0, 480, 'original')).toEqual({ ancho: 480, alto: 480 });
  });
});

describe('secuencia', () => {
  it('repartida: una pasada que dura lo mismo que el audio', () => {
    const s = secuencia(3, 6, 0, 'fundido');
    expect(s.indices).toEqual([0, 1, 2]);
    expect(s.solape).toBe(0.5);
    expect(3 * s.porTramo - 2 * s.solape).toBeCloseTo(6);
  });
  it('repartida con corte', () => {
    const s = secuencia(4, 8, 0, 'corte');
    expect(s).toMatchObject({ porTramo: 2, solape: 0 });
  });
  it('segundos fijos: se repite en orden hasta cubrir el audio', () => {
    const s = secuencia(2, 4, 1.5, 'corte');
    expect(s.indices).toEqual([0, 1, 0]);
    expect(s.unaPasada).toBe(3);
  });
  it('segundos fijos con fundido', () => {
    const s = secuencia(2, 5, 2, 'fundido');
    // 2 + 1.5 + 1.5 = 5 → 3 tramos
    expect(s.indices).toEqual([0, 1, 0]);
    expect(s.indices.length * s.porTramo - (s.indices.length - 1) * s.solape).toBeGreaterThanOrEqual(5);
  });
  it('el fundido nunca ocupa más de un tercio del tramo', () => {
    const s = secuencia(10, 2, 0, 'fundido');
    expect(s.solape).toBeLessThanOrEqual(s.porTramo / 3 + 1e-9);
  });
});

describe('duracionVisual', () => {
  const g: EntradaVisual = { archivo: 'v0.gif', tipo: 'animado', ancho: 1, alto: 1, duracion: 2 };
  const f: EntradaVisual = { archivo: 'v0.jpg', tipo: 'imagen', ancho: 1, alto: 1, duracion: null };
  it('GIF: su vuelta; foto: ninguna', () => {
    expect(duracionVisual([g], opcionesPorDefecto())).toBe(2);
    expect(duracionVisual([f], opcionesPorDefecto())).toBeNull();
  });
  it('secuencia con segundos fijos: una pasada', () => {
    expect(duracionVisual([f, f, f], { ...opcionesPorDefecto(), segundosPorImagen: 2, transicion: 'corte' })).toBe(6);
  });
});

describe('argsExportar', () => {
  const g: EntradaVisual = { archivo: 'v0.gif', tipo: 'animado', ancho: 160, alto: 120, duracion: 1 };
  const w: EntradaVisual = { archivo: 'v0.webp', tipo: 'animado', ancho: 160, alto: 120, duracion: 1 };
  const f: EntradaVisual = { archivo: 'v1.jpg', tipo: 'imagen', ancho: 320, alto: 240, duracion: null };
  const base = { audio: 'audio.mp3', recorte: { inicio: 2, fin: 7 }, opciones: opcionesPorDefecto(), calidad: 'normal' as const, salida: 'salida.mp4' };

  it('GIF en bucle con el tramo de audio', () => {
    const a = argsExportar({ ...base, visuales: [g] });
    expect(a.slice(0, 4)).toEqual(['-stream_loop', '-1', '-i', 'v0.gif']);
    expect(a).toContain('libx264');
    expect(a).toContain('aac');
    expect(a.join(' ')).toContain('-ss 2 -t 5 -i audio.mp3');
    expect(a[a.indexOf('-t', 6) + 1]).toBe('5');
    expect(a.at(-1)).toBe('salida.mp4');
    expect(a.join(' ')).toContain('+faststart');
    expect(a.join(' ')).toContain('scale=512:512');
    const original = argsExportar({ ...base, visuales: [g], opciones: { ...base.opciones, ajuste: 'original' } });
    expect(original.join(' ')).toContain('scale=720:540');
  });

  it('WebP animado usa -ignore_loop 0 (no -stream_loop)', () => {
    const a = argsExportar({ ...base, visuales: [w] });
    expect(a.slice(0, 4)).toEqual(['-ignore_loop', '0', '-i', 'v0.webp']);
  });

  it('foto con zoom: zoompan con los cuadros de todo el video', () => {
    const a = argsExportar({ ...base, visuales: [f] }).join(' ');
    expect(a).toContain('zoompan=');
    expect(a).toContain(`d=${5 * 25}`);
  });

  it('foto sin zoom: -loop 1', () => {
    const a = argsExportar({ ...base, visuales: [f], opciones: { ...base.opciones, zoom: false } });
    expect(a.slice(0, 6)).toEqual(['-loop', '1', '-framerate', '25', '-i', 'v1.jpg']);
  });

  it('volumen y fundidos en el audio', () => {
    const a = argsExportar({ ...base, visuales: [g], opciones: { ...base.opciones, volumen: 150, fundidoEntrada: 1, fundidoSalida: 2 } }).join(' ');
    expect(a).toContain('volume=1.5');
    expect(a).toContain('afade=t=in:st=0:d=1');
    expect(a).toContain('afade=t=out:st=3:d=2');
  });

  it('sin cambiar el volumen no se agrega el filtro', () => {
    expect(argsExportar({ ...base, visuales: [g] }).join(' ')).not.toContain('volume=');
  });

  it('secuencia con fundido: xfade; con corte: concat', () => {
    expect(argsExportar({ ...base, visuales: [g, f] }).join(' ')).toContain('xfade=transition=fade');
    expect(argsExportar({ ...base, visuales: [g, f], opciones: { ...base.opciones, transicion: 'corte' } }).join(' ')).toContain('concat=n=2');
  });

  it('el audio es la última entrada', () => {
    const a = argsExportar({ ...base, visuales: [g, f, f] });
    const entradas = a.filter((x) => x === '-i').length;
    expect(a.join(' ')).toContain(`[${entradas - 1}:a]`);
  });

  it('sin visuales, error', () => {
    expect(() => argsExportar({ ...base, visuales: [] })).toThrow();
  });

  it('velocidad: atempo y el -t del audio es duración × velocidad', () => {
    const rapido = argsExportar({ ...base, visuales: [g], recorte: { inicio: 2, fin: 10 }, opciones: { ...base.opciones, velocidad: 2 } });
    const t = rapido.join(' ');
    expect(t).toContain('atempo=2');
    expect(t).toContain('-ss 2 -t 8 -i audio.mp3');
    expect(rapido[rapido.lastIndexOf('-t') + 1]).toBe('4');
    const lento = argsExportar({ ...base, visuales: [g], recorte: { inicio: 0, fin: 3 }, opciones: { ...base.opciones, velocidad: 0.5 } }).join(' ');
    expect(lento).toContain('atempo=0.5');
    expect(lento).toContain('-ss 0 -t 3 -i audio.mp3');
  });

  it('a 1× no se agrega atempo', () => {
    expect(argsExportar({ ...base, visuales: [g] }).join(' ')).not.toContain('atempo');
  });

  it('los fundidos usan la duración final (ya con la velocidad)', () => {
    const a = argsExportar({ ...base, visuales: [g], recorte: { inicio: 0, fin: 8 }, opciones: { ...base.opciones, velocidad: 2, fundidoSalida: 1 } }).join(' ');
    expect(a).toContain('atempo=2,afade=t=out:st=3:d=1');
  });
});
