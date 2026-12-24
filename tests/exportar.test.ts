import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { opcionesPorDefecto, type OpcionesEdicion } from '../src/core/recorte';
import { argsExportar, duracionGif, duracionWebp, type EntradaVisual } from '../src/core/visual';

/*
 * Prueba de punta a punta con el MISMO ffmpeg.wasm que usa la app (lento: ~1 min).
 * Solo corre con PRUEBA_FFMPEG=1 (npm test normal la salta):
 *   PowerShell: $env:PRUEBA_FFMPEG=1; npx vitest run tests/exportar.test.ts
 * Genera sus propias muestras (GIF con transparencia, WebP animado, fotos, video y audio)
 * y comprueba que cada caso produce un MP4 con H.264 + AAC de la duración esperada.
 */

interface Core {
  exec: (...args: string[]) => number;
  setLogger: (f: (d: { type: string; message: string }) => void) => void;
  FS: { writeFile: (p: string, d: Uint8Array) => void; readFile: (p: string) => Uint8Array; unlink: (p: string) => void };
  reset?: () => void;
}

const activo = process.env.PRUEBA_FFMPEG === '1';

async function cargarCore(): Promise<{ core: Core; log: string[] }> {
  const require = createRequire(import.meta.url);
  const ruta = require.resolve('@ffmpeg/core').replace(/umd[\\/]ffmpeg-core\.js$/, 'esm/ffmpeg-core.js');
  const { default: crear } = (await import(pathToFileURL(ruta).href)) as { default: (o: object) => Promise<Core> };
  const core = await crear({});
  const log: string[] = [];
  core.setLogger((d) => {
    log.push(d.message);
    if (log.length > 400) log.splice(0, 200);
  });
  return { core, log };
}

function correr(c: { core: Core; log: string[] }, args: string[]): string {
  c.log.length = 0;
  const codigo = c.core.exec(...args);
  c.core.reset?.();
  const salida = c.log.join('\n');
  if (codigo !== 0) throw new Error(`ffmpeg terminó con ${codigo}:\n${salida.slice(-3000)}`);
  return salida;
}

/** Datos del MP4 leyendo el log de `ffmpeg -i`. */
function sondear(c: { core: Core; log: string[] }, archivo: string) {
  c.log.length = 0;
  c.core.exec('-hide_banner', '-i', archivo);
  c.core.reset?.();
  const t = c.log.join('\n');
  const [, hh, mm, ss] = /Duration: (\d+):(\d+):([\d.]+)/.exec(t) ?? [];
  return {
    duracion: Number(hh) * 3600 + Number(mm) * 60 + Number(ss),
    h264: /Video: h264/.test(t),
    // yuv420p con rango limitado (tv); yuvj420p (rango completo) da colores raros en algunos móviles.
    yuv420p: /yuv420p\((tv|progressive)/.test(t) && !/yuvj420p/.test(t),
    aac: /Audio: aac/.test(t),
    tamano: /, (\d+)x(\d+)/.exec(t)?.slice(1).map(Number),
    texto: t,
  };
}

const pedido = (visuales: EntradaVisual[], cambios: Partial<OpcionesEdicion> = {}, recorte = { inicio: 1, fin: 5 }) =>
  argsExportar({ visuales, audio: 'audio.mp3', recorte, opciones: { ...opcionesPorDefecto(), ajuste: 'original', ...cambios }, calidad: 'ligera', salida: 'salida.mp4' });

// describe.skipIf() de vitest 5 pierde el `this` del método: se elige entre describe y describe.skip.
function pruebas() {
  let c: { core: Core; log: string[] };

  it('prepara las muestras', async () => {
    c = await cargarCore();
    // GIF de 1 s con fondo transparente (un círculo que se mueve), WebP animado, fotos, video y audio.
    correr(c, ['-f', 'lavfi', '-i', "color=c=red@0.0:s=160x120:d=1:r=10,format=rgba,geq=r='255':g='0':b='0':a='if(lt(hypot(X-80-30*sin(2*PI*T),Y-60),30),255,0)'", '-vf', 'split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse', 'anim.gif']);
    correr(c, ['-f', 'lavfi', '-i', 'testsrc=s=200x150:d=1.2:r=10', '-c:v', 'libwebp', '-loop', '0', 'anim.webp']);
    correr(c, ['-f', 'lavfi', '-i', 'testsrc=s=320x240', '-frames:v', '1', 'foto.jpg']);
    correr(c, ['-f', 'lavfi', '-i', 'color=c=blue@0.5:s=100x200,format=rgba', '-frames:v', '1', 'sticker.png']);
    correr(c, ['-f', 'lavfi', '-i', 'testsrc=s=240x240:d=2:r=25', '-f', 'lavfi', '-i', 'sine=f=330:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', 'clip.mp4']);
    correr(c, ['-f', 'lavfi', '-i', 'sine=f=440:d=10', '-c:a', 'libmp3lame', 'audio.mp3']);
    expect(duracionGif(c.core.FS.readFile('anim.gif'))).toBeCloseTo(1, 1);
    expect(duracionWebp(c.core.FS.readFile('anim.webp'))).toBeCloseTo(1.2, 1);
  }, 120_000);

  const gif: EntradaVisual = { archivo: 'anim.gif', tipo: 'animado', ancho: 160, alto: 120, duracion: 1 };
  const webp: EntradaVisual = { archivo: 'anim.webp', tipo: 'animado', ancho: 200, alto: 150, duracion: 1.2 };
  const foto: EntradaVisual = { archivo: 'foto.jpg', tipo: 'imagen', ancho: 320, alto: 240, duracion: null };
  const sticker: EntradaVisual = { archivo: 'sticker.png', tipo: 'imagen', ancho: 100, alto: 200, duracion: null };
  const clip: EntradaVisual = { archivo: 'clip.mp4', tipo: 'animado', ancho: 240, alto: 240, duracion: 2 };

  const casos: [string, () => string[], number, [number, number]][] = [
    ['GIF en bucle durante el audio', () => pedido([gif]), 4, [480, 360]],
    ['GIF «según el GIF» (1 vuelta)', () => pedido([gif], { duracionSegun: 'visual' }), 1, [480, 360]],
    ['WebP animado, cuadrado, fondo blanco', () => pedido([webp], { ajuste: 'cuadrado', fondo: 'blanco' }), 4, [512, 512]],
    ['Foto con zoom lento y fundidos', () => pedido([foto], { fundidoEntrada: 1, fundidoSalida: 1, volumen: 150 }), 4, [480, 360]],
    ['Sticker PNG sin zoom', () => pedido([sticker], { zoom: false }), 4, [240, 480]],
    ['Video con su propio audio', () => argsExportar({ visuales: [clip], audio: 'clip.mp4', recorte: { inicio: 0, fin: 2 }, opciones: opcionesPorDefecto(), calidad: 'ligera', salida: 'salida.mp4' }), 2, [512, 512]],
    ['Secuencia repartida con fundido', () => pedido([foto, sticker, gif]), 4, [480, 360]],
    ['Secuencia de 1,5 s por imagen, con corte, repetida', () => pedido([foto, sticker], { segundosPorImagen: 1.5, transicion: 'corte' }), 4, [480, 360]],
    ['Audio a 2× (8 s de audio → 4 s)', () => pedido([gif], { velocidad: 2 }, { inicio: 1, fin: 9 }), 4, [480, 360]],
    ['Audio a 0,5× (2 s de audio → 4 s)', () => pedido([gif], { velocidad: 0.5, fundidoSalida: 1 }, { inicio: 1, fin: 3 }), 4, [480, 360]],
  ];

  // PRUEBA_CASO=texto corre solo los casos cuyo nombre lo contiene.
  const filtro = process.env.PRUEBA_CASO ?? '';
  for (const [nombre, args, duracion, tamano] of casos.filter(([n]) => n.includes(filtro))) {
    it(nombre, () => {
      correr(c, args());
      const r = sondear(c, 'salida.mp4');
      expect(r.h264, r.texto).toBe(true);
      expect(r.yuv420p, r.texto).toBe(true);
      expect(r.aac).toBe(true);
      expect(r.tamano).toEqual(tamano);
      expect(r.duracion).toBeGreaterThan(duracion - 0.15);
      expect(r.duracion).toBeLessThan(duracion + 0.15);
      // PRUEBA_GUARDAR=carpeta deja cada MP4 para mirarlo.
      const guardar = process.env.PRUEBA_GUARDAR;
      if (guardar) {
        mkdirSync(guardar, { recursive: true });
        writeFileSync(join(guardar, `${nombre.replace(/[^a-z0-9]+/gi, '-')}.mp4`), c.core.FS.readFile('salida.mp4'));
      }
      c.core.FS.unlink('salida.mp4');
    }, 180_000);
  }
}

if (activo) describe('exportar con ffmpeg.wasm', pruebas);
else describe.skip('exportar con ffmpeg.wasm', pruebas);
