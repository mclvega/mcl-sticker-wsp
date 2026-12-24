# Sticker WSP · GIF con audio para WhatsApp

Crea «GIF con audio» y compártelos directo en WhatsApp: eliges un GIF (o fotos, o un video corto), le pones el audio que quieras, lo recortas y lo envías.

Sitio: https://mcl-sticker-wsp.netlify.app

WhatsApp no tiene GIF con sonido (sus «GIF» son MP4 mudos), así que el resultado es un **MP4 (H.264 + AAC)** con el GIF en bucle durante todo el audio. En el chat se ve como un video corto que se repite con su sonido.

## Uso

1. **GIF**
   - **📁 Subir o pegar**: un GIF, WebP animado, foto (PNG, JPG, HEIC…) o video corto. Varias fotos a la vez forman una **secuencia** (se ordenan con ◀ ▶). **📋 Pegar** (o Ctrl+V) acepta una imagen copiada o un enlace de GIPHY o Tenor.
   - **🔍 Buscar en internet**: GIF y stickers de GIPHY, con tendencias al abrir.
2. **Audio**
   - **🎵 Subir audio** (MP3, M4A, OGG/Opus como las notas de voz de WhatsApp, WAV… o un video, del que se toma el sonido), **🎙️ Grabar** con el micrófono o **🎬 Sonido del video** elegido en el paso 1.
   - **Recortar**: arrastrar las asas de la forma de onda (o el tramo entero), los campos Inicio y Fin con ±0,1 s, **🔍 Acercar** para afinar y **▶ Escuchar** el tramo con la vista previa sincronizada. Máximo 60 s.
   - **⚙ Opciones**: volumen (0–200 %), velocidad (0,5× a 2×, la voz mantiene su tono: a 2× un tramo de 20 s dura 10 s en el video), fundidos al empezar y al terminar, duración (lo que dura el audio o una vuelta del GIF), forma (cuadrado de 512 × 512, la inicial, o como el original), fondo de lo transparente (negro o blanco), zoom lento en una foto, y en las secuencias el tiempo por imagen y el paso entre imágenes (fundido o corte).
3. **Enviar**: se crea el video y **💬 Compartir en WhatsApp** abre el menú «Compartir» del teléfono. En el computador se descarga y se adjunta en WhatsApp Web.

- **⚙ Configuración**: tema oscuro (negro AMOLED) o claro, calidad (Ligera 480 px o Normal 720 px; el cuadrado mide 512 × 512 en las dos) e **📲 Instalar como app**. Instalada, aparece en el menú «Compartir» de otras apps: compartes un GIF, una foto, un audio o un enlace de GIPHY o Tenor y se abre aquí.

## Técnica

- Vite + TypeScript estricto, sin framework (patrón de `proyectos/netlify` y `calendario_iglesia`).
- **Pantalla de carga** (`src/ui/carga.ts`): cubre la app en cada espera (cargar archivos, descargar un GIF, leer el audio, abrir lo compartido y crear el video). Muestra barra y porcentaje cuando se conoce el avance, y la creación del video tiene botón **Cancelar**, que detiene el worker de ffmpeg. La búsqueda solo usa una animación de giro pequeña. El avance de ffmpeg se lee del evento `progress` (`time` en µs), porque el core 0.13 no escribe `time=` en el log.
- **Solo online**: no hay modo sin conexión. `public/sw.js` es un service worker mínimo que solo recibe lo compartido desde otras apps (`share_target` del manifiesto).
- **ffmpeg.wasm** (`@ffmpeg/ffmpeg` + `@ffmpeg/core` 0.13, FFmpeg 9, un solo hilo) alojado en el propio sitio. Todo el procesado ocurre en el navegador y los archivos no se suben. El motor (~35 MB) se descarga con barra de progreso al crear el primer video y queda en la caché del navegador.
- Lógica pura y testeable en `src/core/`:
  - `recorte.ts`: tramo, opciones (incluida la velocidad), fundidos y forma de onda.
  - `visual.ts`: tipos de archivo, duración de GIF y WebP, tamaño, secuencias y **el comando de ffmpeg**.
  - `giphy.ts`: normalización de GIPHY y enlaces pegados.
- Comando: cada capa se escala, se aplana sobre el color de fondo (`overlay` sobre `color`) y pasa a `yuv420p` de rango limitado. Los GIF y videos se repiten con `-stream_loop -1` y los WebP animados con `-ignore_loop 0`, porque `-stream_loop` cuelga su demuxer. Las fotos fijas usan `zoompan` o `-loop 1`, y las secuencias `xfade` o `concat`. El audio va con `-ss/-t`, `volume` y `afade`. Salida con libx264 main, AAC y `+faststart`.
- **GIPHY** a través de `netlify/functions/giphy.mts`:
  - `GET /api/giphy?q=&tipo=gifs|stickers&offset=` (sin `q`: tendencias).
  - `GET /api/archivo?url=` descarga solo desde GIPHY o Tenor. En las páginas de Tenor busca el archivo en las etiquetas `og:`.
  - La API key va en la variable `GIPHY_API_KEY` (en Netlify y en `.env`; ver `.env.example`). Sin ella, la búsqueda avisa y lo demás funciona igual.
- CSP: `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, miniaturas de `*.giphy.com` en `img-src` y `connect-src 'self'`.

## Desarrollo

```bash
npm install
npm test                 # lógica pura
npm run build
netlify dev --port 4310  # o el launch de VS Code; con .env para la búsqueda
```

Prueba de punta a punta con el mismo ffmpeg.wasm de la app: genera muestras y comprueba cada caso (GIF, WebP, foto, sticker, video, secuencias). Tarda unos 15 s.

```powershell
$env:PRUEBA_FFMPEG=1; npx vitest run tests/exportar.test.ts
# $env:PRUEBA_CASO='WebP'      solo los casos que contienen ese texto
# $env:PRUEBA_GUARDAR='salidas' guarda cada MP4 para mirarlo
```

Íconos: `node ../netlify/herramientas/iconos.mjs sticker public`.
