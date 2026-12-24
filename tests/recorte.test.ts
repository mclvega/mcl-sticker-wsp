import { describe, expect, it } from 'vitest';
import {
  DURACION_MAXIMA,
  DURACION_MINIMA,
  duracionFinal,
  formatearTiempo,
  fundidos,
  largo,
  limitarRecorte,
  maximoTramo,
  normalizarOpciones,
  opcionesPorDefecto,
  picos,
  recorteInicial,
} from '../src/core/recorte';

describe('recorteInicial', () => {
  it('toma hasta 15 s desde el principio', () => {
    expect(recorteInicial(40)).toEqual({ inicio: 0, fin: 15 });
    expect(recorteInicial(7.34)).toEqual({ inicio: 0, fin: 7.3 });
  });
});

describe('limitarRecorte', () => {
  it('deja el tramo dentro del audio', () => {
    expect(limitarRecorte({ inicio: -3, fin: 99 }, 30)).toEqual({ inicio: 0, fin: 30 });
  });

  it('nunca deja un tramo más corto que el mínimo', () => {
    const r = limitarRecorte({ inicio: 10, fin: 10.1 }, 30, 'inicio');
    expect(largo(r)).toBeGreaterThanOrEqual(DURACION_MINIMA);
    expect(r.inicio).toBe(10);
  });

  it('al mover el fin conserva el fin y corre el inicio', () => {
    const r = limitarRecorte({ inicio: 10, fin: 9 }, 30, 'fin');
    expect(r).toEqual({ inicio: 8.5, fin: 9 });
  });

  it('no pasa de la duración máxima: ajusta el extremo que no se tocó', () => {
    expect(limitarRecorte({ inicio: 0, fin: 100 }, 200, 'fin')).toEqual({ inicio: 100 - DURACION_MAXIMA, fin: 100 });
    expect(limitarRecorte({ inicio: 20, fin: 150 }, 200, 'inicio')).toEqual({ inicio: 20, fin: 20 + DURACION_MAXIMA });
  });

  it('audio muy corto: todo el audio', () => {
    expect(limitarRecorte({ inicio: 0.1, fin: 0.2 }, 0.4)).toEqual({ inicio: 0, fin: 0.4 });
  });

  it('redondea a décimas', () => {
    expect(limitarRecorte({ inicio: 1.23456, fin: 4.56789 }, 10)).toEqual({ inicio: 1.2, fin: 4.6 });
  });
});

describe('duracionFinal', () => {
  const op = opcionesPorDefecto();
  it('según el audio: lo que dura el tramo', () => {
    expect(duracionFinal({ inicio: 2, fin: 9 }, op, 1.5)).toBe(7);
  });
  it('según el GIF: una vuelta, si es más corta que el tramo', () => {
    expect(duracionFinal({ inicio: 2, fin: 9 }, { ...op, duracionSegun: 'visual' }, 1.5)).toBe(1.5);
    expect(duracionFinal({ inicio: 2, fin: 3 }, { ...op, duracionSegun: 'visual' }, 4)).toBe(1);
  });
  it('según el GIF sin duración conocida (foto): el tramo', () => {
    expect(duracionFinal({ inicio: 0, fin: 5 }, { ...op, duracionSegun: 'visual' }, null)).toBe(5);
  });
});

describe('fundidos', () => {
  it('se reparten si no caben', () => {
    const f = fundidos({ ...opcionesPorDefecto(), fundidoEntrada: 3, fundidoSalida: 3 }, 4);
    expect(f.entrada + f.salida).toBeLessThanOrEqual(4);
    expect(f.entrada).toBe(2);
  });
  it('sin cambios si caben', () => {
    expect(fundidos({ ...opcionesPorDefecto(), fundidoEntrada: 1, fundidoSalida: 0.5 }, 10)).toEqual({ entrada: 1, salida: 0.5 });
  });
});

describe('normalizarOpciones', () => {
  it('valores por defecto si no hay nada', () => {
    expect(normalizarOpciones(null)).toEqual(opcionesPorDefecto());
    expect(normalizarOpciones('x')).toEqual(opcionesPorDefecto());
  });
  it('limita y corrige valores', () => {
    const o = normalizarOpciones({ volumen: 999, fundidoEntrada: -1, fundidoSalida: 9, duracionSegun: 'otro', ajuste: 'cuadrado', fondo: 'blanco', zoom: 'si', segundosPorImagen: 0.1, transicion: 'corte' });
    expect(o).toMatchObject({ volumen: 200, fundidoEntrada: 0, fundidoSalida: 5, duracionSegun: 'audio', ajuste: 'cuadrado', fondo: 'blanco', zoom: true, segundosPorImagen: 0.5, transicion: 'corte' });
  });
  it('0 segundos por imagen = repartir', () => {
    expect(normalizarOpciones({ segundosPorImagen: -2 }).segundosPorImagen).toBe(0);
  });
});

describe('formatearTiempo', () => {
  it('minutos y segundos con décimas', () => {
    expect(formatearTiempo(0)).toBe('0:00.0');
    expect(formatearTiempo(7.44)).toBe('0:07.4');
    expect(formatearTiempo(75.25)).toBe('1:15.3');
  });
});

describe('picos', () => {
  it('normaliza al más alto', () => {
    const m = new Float32Array([0, 0.1, -0.5, 0.25, 0, 0, 0.05, -0.1]);
    const p = picos(m, 4);
    expect(p).toHaveLength(4);
    expect(Math.max(...p)).toBe(1);
    expect(p[1]).toBeCloseTo(1);
    expect(p[2]).toBe(0);
  });
  it('silencio o vacío: ceros', () => {
    expect(picos(new Float32Array(10), 3)).toEqual([0, 0, 0]);
    expect(picos(new Float32Array(0), 2)).toEqual([0, 0]);
  });
});

describe('velocidad', () => {
  const op = opcionesPorDefecto();
  it('por defecto 1 y solo valores de la lista', () => {
    expect(op.velocidad).toBe(1);
    expect(normalizarOpciones({ velocidad: 1.5 }).velocidad).toBe(1.5);
    expect(normalizarOpciones({ velocidad: 3 }).velocidad).toBe(1);
    expect(normalizarOpciones({ velocidad: 1.1 }).velocidad).toBe(1);
  });
  it('el video dura el tramo dividido por la velocidad', () => {
    expect(duracionFinal({ inicio: 0, fin: 8 }, { ...op, velocidad: 2 }, null)).toBe(4);
    expect(duracionFinal({ inicio: 0, fin: 2 }, { ...op, velocidad: 0.5 }, null)).toBe(4);
    expect(duracionFinal({ inicio: 0, fin: 90 }, { ...op, velocidad: 2 }, null)).toBe(45);
  });
  it('nunca pasa de 60 s de video', () => {
    expect(duracionFinal({ inicio: 0, fin: 50 }, { ...op, velocidad: 0.5 }, null)).toBe(DURACION_MAXIMA);
  });
  it('el tramo máximo depende de la velocidad', () => {
    expect(maximoTramo(2)).toBe(120);
    expect(maximoTramo(0.5)).toBe(30);
    expect(limitarRecorte({ inicio: 0, fin: 200 }, 300, 'inicio', 2)).toEqual({ inicio: 0, fin: 120 });
    expect(limitarRecorte({ inicio: 10, fin: 100 }, 300, 'inicio', 0.5)).toEqual({ inicio: 10, fin: 40 });
  });
  it('según el GIF también con velocidad', () => {
    expect(duracionFinal({ inicio: 0, fin: 10 }, { ...op, velocidad: 2, duracionSegun: 'visual' }, 1.5)).toBe(1.5);
  });
});
