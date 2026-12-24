import { app, type Visual } from '../app';
import { enlacePegado, type PaginaGif, type ResultadoGif, type TipoBusqueda } from '../core/giphy';
import { cargarVisual, descargarDeInternet, ErrorArchivo, esVisual, tipoDe } from '../media/visual';
import { barraInferior, cabecera, vistaVisual } from './comun';
import { conCarga, mostrarCarga } from './carga';
import { avisar, boton, h } from './dom';

/*
 * Paso 1: elegir el GIF (o fotos, o un video corto).
 * - 📁 Subir: uno o varios archivos (varios = secuencia).
 * - 📋 Pegar: imagen del portapapeles o enlace de GIPHY/Tenor (también con Ctrl+V).
 * - 🔍 Buscar en internet: GIF y stickers de GIPHY.
 */

type Pestana = 'subir' | 'buscar';
let pestana: Pestana = 'subir';

/** Estado de la búsqueda (se conserva al ir y volver de otras pantallas). */
const busqueda = {
  texto: '',
  tipo: 'gifs' as TipoBusqueda,
  resultados: [] as ResultadoGif[],
  siguiente: null as number | null,
  cargada: false,
};

const ACEPTA = 'image/*,video/*,.gif,.webp,.heic';
let cargando = false;

/** Carga archivos y los pone en el proyecto. `agregar`: se suman a los que había (secuencia). */
export async function usarArchivos(archivos: { archivo: Blob; nombre: string }[], agregar = false): Promise<boolean> {
  const validos = archivos.filter((a) => esVisual(tipoDe(a.archivo, a.nombre)));
  if (!validos.length) {
    avisar('Elige un GIF, una imagen o un video.');
    return false;
  }
  if (cargando) return false;
  cargando = true;
  const varios = validos.length > 1;
  const carga = mostrarCarga(varios ? `Cargando 1 de ${validos.length}…` : 'Cargando…', { fraccion: varios ? 0 : null });
  const nuevos: Visual[] = [];
  let error = '';
  try {
    for (const [i, a] of validos.entries()) {
      if (varios) carga.actualizar(i / validos.length, `Cargando ${i + 1} de ${validos.length}…`);
      try {
        nuevos.push(await cargarVisual(a.archivo, a.nombre));
      } catch (e) {
        error = e instanceof ErrorArchivo ? e.message : 'No se pudo abrir uno de los archivos.';
      }
    }
  } finally {
    cargando = false;
    carga.cerrar();
  }
  if (error) avisar(error, 4000);
  if (!nuevos.length) return false;
  app.descartarResultado();
  const p = app.proyecto;
  if (!agregar) {
    for (const v of p.visuales) URL.revokeObjectURL(v.url);
    p.visuales = [];
  }
  p.visuales.push(...nuevos);
  // Un video con sonido trae su propio audio: se ofrece en el paso 2.
  if (app.actual === 'gif') app.refrescar();
  return true;
}

async function usarEnlace(texto: string): Promise<boolean> {
  const url = enlacePegado(texto);
  if (!url) {
    avisar('Pega un enlace de GIPHY o Tenor, o una imagen copiada.', 3500);
    return false;
  }
  try {
    return await conCarga('Descargando el GIF…', async () => usarArchivos([await descargarDeInternet(url, 'pegado')], app.proyecto.visuales.length > 1));
  } catch (e) {
    avisar(e instanceof ErrorArchivo ? e.message : 'No se pudo descargar.', 4000);
    return false;
  }
}

/** Botón «Pegar»: lee una imagen o un enlace del portapapeles. */
async function pegarDelPortapapeles(): Promise<void> {
  try {
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const tipo = item.types.find((t) => t.startsWith('image/') || t.startsWith('video/'));
        if (tipo) {
          const blob = await item.getType(tipo);
          await usarArchivos([{ archivo: blob, nombre: `pegado.${tipo.split('/')[1]}` }], app.proyecto.visuales.length > 1);
          return;
        }
      }
      for (const item of items) {
        if (item.types.includes('text/plain')) {
          await usarEnlace(await (await item.getType('text/plain')).text());
          return;
        }
      }
    }
    const texto = await navigator.clipboard.readText();
    if (texto) await usarEnlace(texto);
    else avisar('El portapapeles está vacío.');
  } catch {
    avisar('Tu navegador no dejó leer el portapapeles: mantén presionado aquí y elige «Pegar», o usa Ctrl+V.', 4500);
  }
}

/* ---------- Búsqueda en GIPHY ---------- */

async function buscar(desde: number): Promise<PaginaGif> {
  const params = new URLSearchParams({ tipo: busqueda.tipo, offset: String(desde) });
  if (busqueda.texto) params.set('q', busqueda.texto);
  const r = await fetch(`/api/giphy?${params}`);
  const datos = (await r.json().catch(() => null)) as (PaginaGif & { error?: string; mensaje?: string }) | null;
  if (!r.ok || !datos) {
    throw new Error(datos?.error === 'sin-clave' ? 'La búsqueda aún no está configurada (falta la clave de GIPHY).' : (datos?.mensaje ?? 'No se pudo buscar.'));
  }
  return datos;
}

function panelBuscar(): HTMLElement {
  const grilla = h('div', { class: 'grilla-gif' });
  const estado = h('p', { class: 'ayuda-texto', 'aria-live': 'polite' });
  const masBtn = boton('Cargar más', () => void cargar(true), { variante: 'suave', clase: 'btn-ancho' });
  const campo = h('input', {
    class: 'campo',
    type: 'search',
    enterkeyhint: 'search',
    placeholder: 'Buscar: risa, gato, feliz cumpleaños…',
    'aria-label': 'Buscar GIF',
    value: busqueda.texto,
  }) as HTMLInputElement;

  /*
   * Columnas fijas: cada GIF va al final de la columna más corta. Así, al «Cargar más»,
   * los nuevos aparecen abajo y los que ya estaban no se mueven (con CSS columns se reordenaban).
   */
  let columnas: HTMLElement[] = [];
  let altos: number[] = [];
  const celda = (g: ResultadoGif) =>
    h(
      'button',
      {
        type: 'button',
        class: 'celda-gif',
        title: g.titulo,
        'aria-label': g.titulo || 'GIF',
        style: { aspectRatio: `${g.vistaAncho} / ${g.vistaAlto}` },
        onclick: () => void elegir(g),
      },
      h('img', { src: g.vista, alt: '', loading: 'lazy', width: String(g.vistaAncho), height: String(g.vistaAlto) }),
    );
  const agregarCeldas = (lista: ResultadoGif[]) => {
    for (const g of lista) {
      const i = altos.indexOf(Math.min(...altos));
      columnas[i].append(celda(g));
      altos[i] += g.vistaAlto / g.vistaAncho;
    }
    masBtn.style.display = busqueda.siguiente !== null ? '' : 'none';
  };
  /** Vacía la cuadrícula y vuelve a poner todos los resultados (búsqueda nueva o volver a la pestaña). */
  const pintar = () => {
    const n = window.innerWidth < 380 ? 2 : 3;
    columnas = Array.from({ length: n }, () => h('div', { class: 'columna-gif' }));
    altos = new Array<number>(n).fill(0);
    grilla.replaceChildren(...columnas);
    agregarCeldas(busqueda.resultados);
  };

  let pidiendo = false;
  const cargar = async (mas = false) => {
    if (pidiendo) return;
    pidiendo = true;
    // La búsqueda no usa la pantalla de carga (taparía el teclado en cada letra): solo un giro pequeño.
    if (mas) {
      masBtn.disabled = true;
      masBtn.querySelector('.btn-texto')!.replaceChildren(h('span', { class: 'giro-chico', 'aria-hidden': 'true' }), ' Cargando más…');
    } else {
      estado.replaceChildren(h('span', { class: 'giro-chico', 'aria-hidden': 'true' }), ' Buscando…');
    }
    try {
      const pagina = await buscar(mas ? (busqueda.siguiente ?? 0) : 0);
      busqueda.resultados = mas ? [...busqueda.resultados, ...pagina.resultados] : pagina.resultados;
      busqueda.siguiente = pagina.siguiente;
      busqueda.cargada = true;
      estado.textContent = busqueda.resultados.length ? (busqueda.texto ? '' : '🔥 Tendencias') : 'No se encontró nada. Prueba con otra palabra.';
      // «Cargar más» solo agrega abajo; una búsqueda nueva empieza la cuadrícula de cero.
      if (mas) agregarCeldas(pagina.resultados);
      else pintar();
    } catch (e) {
      estado.textContent = e instanceof Error ? e.message : 'No se pudo buscar.';
    } finally {
      pidiendo = false;
      masBtn.disabled = false;
      masBtn.querySelector('.btn-texto')!.textContent = 'Cargar más';
    }
  };

  const elegir = async (g: ResultadoGif) => {
    try {
      const listo = await conCarga('Descargando el GIF…', async () => usarArchivos([await descargarDeInternet(g.descarga, g.id)], app.proyecto.visuales.length > 1));
      if (listo) window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      avisar(e instanceof ErrorArchivo ? e.message : 'No se pudo descargar.', 4000);
    }
  };

  let espera = 0;
  campo.addEventListener('input', () => {
    clearTimeout(espera);
    espera = window.setTimeout(() => {
      busqueda.texto = campo.value.trim();
      void cargar();
    }, 450);
  });
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      clearTimeout(espera);
      busqueda.texto = campo.value.trim();
      campo.blur();
      void cargar();
    }
  });

  const tipos = h(
    'div',
    { class: 'segmentado', role: 'tablist' },
    ...(
      [
        ['gifs', 'GIF'],
        ['stickers', 'Stickers'],
      ] as [TipoBusqueda, string][]
    ).map(([tipo, texto]) =>
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(busqueda.tipo === tipo),
        text: texto,
        onclick: (ev: MouseEvent) => {
          if (busqueda.tipo === tipo) return;
          busqueda.tipo = tipo;
          for (const b of tipos.children) b.setAttribute('aria-selected', String(b === ev.currentTarget));
          void cargar();
        },
      }),
    ),
  );

  if (busqueda.cargada) {
    pintar();
    if (!busqueda.texto) estado.textContent = '🔥 Tendencias';
  } else {
    masBtn.style.display = 'none';
    void cargar();
  }

  return h(
    'section',
    { class: 'seccion' },
    h('div', { class: 'fila-busqueda' }, campo),
    tipos,
    estado,
    grilla,
    masBtn,
    h('p', { class: 'atribucion', text: 'Con la tecnología de GIPHY' }),
  );
}

/* ---------- Subir y pegar ---------- */

function selectorArchivos(alElegir: (archivos: File[]) => void): HTMLInputElement {
  const input = h('input', { type: 'file', accept: ACEPTA, multiple: true, class: 'oculto-visual', tabindex: '-1' }) as HTMLInputElement;
  input.addEventListener('change', () => {
    if (input.files?.length) alElegir([...input.files]);
    input.value = '';
  });
  return input;
}

function panelSubir(): HTMLElement {
  const input = selectorArchivos((archivos) => void usarArchivos(archivos.map((f) => ({ archivo: f, nombre: f.name }))));
  const zona = h(
    'div',
    { class: 'zona-soltar' },
    h('p', { class: 'zona-icono', 'aria-hidden': 'true', text: '🖼️' }),
    h('p', { class: 'texto-grande', text: 'GIF, foto o video corto' }),
    h('p', { class: 'ayuda-texto', text: 'Varias fotos a la vez forman una secuencia. También puedes arrastrarlas aquí.' }),
    boton('Subir archivo', () => input.click(), { icono: '📁', variante: 'primario', clase: 'btn-ancho' }),
    boton('Pegar', () => void pegarDelPortapapeles(), { icono: '📋', variante: 'secundario', clase: 'btn-ancho' }),
    h('p', { class: 'ayuda-texto', text: 'Pega una imagen copiada o un enlace de GIPHY o Tenor.' }),
    input,
  );
  zona.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    zona.classList.add('encima');
  });
  zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
  zona.addEventListener('drop', (ev) => {
    ev.preventDefault();
    zona.classList.remove('encima');
    const archivos = [...(ev.dataTransfer?.files ?? [])];
    if (archivos.length) void usarArchivos(archivos.map((f) => ({ archivo: f, nombre: f.name })));
  });
  return zona;
}

/* ---------- Lo elegido ---------- */

function elegidos(): HTMLElement | null {
  const p = app.proyecto;
  if (!p.visuales.length) return null;
  const agregar = selectorArchivos((archivos) => void usarArchivos(archivos.map((f) => ({ archivo: f, nombre: f.name })), true));

  const mover = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= p.visuales.length) return;
    [p.visuales[i], p.visuales[j]] = [p.visuales[j], p.visuales[i]];
    app.descartarResultado();
    app.refrescar();
  };
  const quitar = (i: number) => {
    URL.revokeObjectURL(p.visuales[i].url);
    p.visuales.splice(i, 1);
    app.descartarResultado();
    app.refrescar();
  };

  if (p.visuales.length === 1) {
    const v = p.visuales[0];
    return h(
      'section',
      { class: 'elegido' },
      vistaVisual(v, 'vista-grande'),
      h(
        'div',
        { class: 'fila-botones' },
        boton('Cambiar', () => {
          quitar(0);
        }, { icono: '✕', variante: 'suave' }),
        boton('Agregar foto', () => agregar.click(), { icono: '➕', variante: 'suave', etiqueta: 'Agregar otra imagen para hacer una secuencia' }),
      ),
      agregar,
    );
  }

  return h(
    'section',
    { class: 'elegido' },
    h('p', { class: 'etiqueta', text: `🎞️ Secuencia de ${p.visuales.length} imágenes (en este orden)` }),
    h(
      'ol',
      { class: 'lista-secuencia' },
      ...p.visuales.map((v, i) =>
        h(
          'li',
          { class: 'item-secuencia' },
          vistaVisual(v, 'vista-mini'),
          h('span', { class: 'item-numero', text: String(i + 1) }),
          h(
            'div',
            { class: 'item-botones' },
            h('button', { type: 'button', class: 'btn-mini', 'aria-label': `Mover la ${i + 1} antes`, text: '◀', disabled: i === 0, onclick: () => mover(i, -1) }),
            h('button', { type: 'button', class: 'btn-mini peligro', 'aria-label': `Quitar la ${i + 1}`, text: '✕', onclick: () => quitar(i) }),
            h('button', { type: 'button', class: 'btn-mini', 'aria-label': `Mover la ${i + 1} después`, text: '▶', disabled: i === p.visuales.length - 1, onclick: () => mover(i, 1) }),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'fila-botones' },
      boton('Agregar', () => agregar.click(), { icono: '➕', variante: 'suave' }),
      boton('Quitar todo', () => {
        app.nuevoProyecto();
        app.refrescar();
      }, { icono: '🗑', variante: 'peligro' }),
    ),
    agregar,
  );
}

export function pantallaGif(raiz: HTMLElement): () => void {
  const hay = app.proyecto.visuales.length > 0;
  const contenido = h('div', { class: 'pestana-contenido' }, pestana === 'subir' ? panelSubir() : panelBuscar());
  const pestanas = h(
    'div',
    { class: 'pestanas', role: 'tablist' },
    ...(
      [
        ['subir', '📁', 'Subir o pegar'],
        ['buscar', '🔍', 'Buscar en internet'],
      ] as [Pestana, string, string][]
    ).map(([id, icono, texto]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'pestana',
          role: 'tab',
          'aria-selected': String(pestana === id),
          onclick: () => {
            if (pestana === id) return;
            pestana = id;
            app.refrescar();
          },
        },
        h('span', { 'aria-hidden': 'true', text: icono }),
        h('span', { text: texto }),
      ),
    ),
  );

  raiz.append(
    cabecera('gif'),
    elegidos() ?? h('p', { class: 'intro', text: 'Elige un GIF, una foto o varias, y en el paso siguiente le pones el audio que quieras.' }),
    h('h2', { class: 'subtitulo', text: hay ? (app.proyecto.visuales.length > 1 ? 'Agregar o cambiar' : 'Cambiar el GIF') : 'Elige tu GIF' }),
    pestanas,
    contenido,
    barraInferior(boton('Siguiente: el audio', () => app.ir('audio'), { icono: '▶', variante: 'primario', clase: 'btn-icono-derecha btn-ancho', deshabilitado: !hay })),
  );

  // Ctrl+V o «Pegar» del menú del teclado en cualquier parte de la pantalla.
  const alPegar = (ev: ClipboardEvent) => {
    const destino = ev.target as HTMLElement | null;
    if (destino?.closest('input, textarea')) return;
    const archivos = [...(ev.clipboardData?.files ?? [])];
    if (archivos.length) {
      ev.preventDefault();
      void usarArchivos(archivos.map((f) => ({ archivo: f, nombre: f.name || 'pegado' })), app.proyecto.visuales.length > 1);
      return;
    }
    const texto = ev.clipboardData?.getData('text/plain');
    if (texto) {
      ev.preventDefault();
      void usarEnlace(texto);
    }
  };
  document.addEventListener('paste', alPegar);
  return () => document.removeEventListener('paste', alPegar);
}
