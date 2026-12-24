import type { Calidad } from './core/recorte';

/*
 * Lo que queda en este navegador: las preferencias (tema y calidad del video).
 * Los GIF, audios y videos nunca salen del teléfono ni se guardan.
 */

const CLAVE_PREFERENCIAS = 'mcl-sticker-wsp:preferencias';

export type Tema = 'claro' | 'oscuro';

export interface Preferencias {
  tema: Tema;
  calidad: Calidad;
}

export function preferenciasPorDefecto(): Preferencias {
  return { tema: 'oscuro', calidad: 'normal' };
}

export function normalizarPreferencias(entrada: unknown): Preferencias {
  const d = preferenciasPorDefecto();
  if (typeof entrada !== 'object' || entrada === null) return d;
  const e = entrada as Partial<Record<keyof Preferencias, unknown>>;
  return {
    tema: e.tema === 'claro' ? 'claro' : e.tema === 'oscuro' ? 'oscuro' : d.tema,
    calidad: e.calidad === 'ligera' ? 'ligera' : e.calidad === 'normal' ? 'normal' : d.calidad,
  };
}

function leer(clave: string): unknown {
  try {
    const texto = localStorage.getItem(clave);
    return texto ? JSON.parse(texto) : null;
  } catch {
    return null;
  }
}

function escribir(clave: string, valor: unknown): void {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

export const leerPreferencias = () => normalizarPreferencias(leer(CLAVE_PREFERENCIAS));
export const guardarPreferencias = (p: Preferencias) => escribir(CLAVE_PREFERENCIAS, p);

export function aplicarPreferencias(p: Preferencias): void {
  document.documentElement.dataset.tema = p.tema;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p.tema === 'oscuro' ? '#000000' : '#f4f7f5');
}
