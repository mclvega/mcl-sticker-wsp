import { app } from '../app';
import type { Calidad } from '../core/recorte';
import { CALIDADES } from '../core/visual';
import { aplicarPreferencias, guardarPreferencias, type Tema } from '../storage';
import { VERSION } from '../version';
import { h } from './dom';
import { opcionesInstalar } from './instalar';

/*
 * Configuración: tema, calidad del video e instalar como app.
 * Cada cambio se guarda al momento en este navegador.
 */

function grupo<T extends string>(nombre: string, valor: T, opciones: [T, string][], alCambiar: (v: T) => void): HTMLElement {
  return h(
    'div',
    { class: 'segmentado', role: 'radiogroup', 'aria-label': nombre },
    ...opciones.map(([v, texto]) =>
      h('button', {
        type: 'button',
        role: 'radio',
        'aria-checked': String(v === valor),
        text: texto,
        onclick: (ev: MouseEvent) => {
          const boton = ev.currentTarget as HTMLElement;
          for (const b of boton.parentElement!.children) b.setAttribute('aria-checked', String(b === boton));
          alCambiar(v);
        },
      }),
    ),
  );
}

export function pantallaConfiguracion(raiz: HTMLElement): void {
  const pref = app.preferencias;
  const guardar = () => {
    guardarPreferencias(pref);
    aplicarPreferencias(pref);
  };

  raiz.append(
    h(
      'header',
      { class: 'cabecera cabecera-config' },
      h(
        'div',
        { class: 'cabecera-fila' },
        h('button', { type: 'button', class: 'btn-icono-solo', 'aria-label': 'Volver', text: '◀', onclick: () => app.ir(app.anterior) }),
        h('h1', { class: 'titulo', text: '⚙ Configuración' }),
      ),
    ),
    h(
      'section',
      { class: 'seccion' },
      h(
        'div',
        { class: 'opcion-config' },
        h('span', { class: 'etiqueta', text: '👓 Pantalla' }),
        grupo<Tema>('Tema', pref.tema, [['oscuro', '🌙 Oscuro'], ['claro', '☀️ Claro']], (v) => {
          pref.tema = v;
          guardar();
        }),
      ),
      h(
        'div',
        { class: 'opcion-config' },
        h('span', { class: 'etiqueta', text: '🎬 Calidad del video' }),
        grupo<Calidad>('Calidad', pref.calidad, (Object.keys(CALIDADES) as Calidad[]).map((c) => [c, CALIDADES[c].nombre]), (v) => {
          pref.calidad = v;
          guardar();
          app.descartarResultado();
        }),
        h('p', { class: 'ayuda-texto', text: 'Ligera crea el video más rápido y pesa menos; úsala si tu teléfono se demora mucho. El video cuadrado mide 512 × 512 px en las dos.' }),
      ),
      opcionesInstalar(),
      h(
        'div',
        { class: 'opcion-config' },
        h('span', { class: 'etiqueta', text: '🔒 Privacidad' }),
        h('p', { class: 'ayuda-texto', text: 'Tus GIF, fotos y audios se procesan en tu teléfono y no se suben a ningún servidor. Solo la búsqueda de GIF usa internet (GIPHY).' }),
      ),
    ),
    h('p', { class: 'pie', text: `Sticker WSP · GIF con audio para WhatsApp · v${VERSION}` }),
  );
}
