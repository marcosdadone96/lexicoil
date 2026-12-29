# Contenido servido B1 fiable (Goethe B1 + Cambridge B1)

## Gate fail-closed

`js/engine/validation/servedContentGate.js` es la única regla compartida por
runtime y CI. Un examen B1 servido debe pasar:

- conteo de partes por certificación;
- material presente (texto/transcripción/tarea) en partes puntuables;
- IDs de pregunta y Teil únicos; opciones no duplicadas;
- clave presente y dentro de las opciones; clave de anuncios dentro de los anuncios;
- referencias `passageId` resolubles cuando hay pasajes;
- sin placeholders ni claves internas visibles;
- speaking con foto: asset real o descripción textual usable (aviso
  `speaking_photo_text_fallback`, no garantía de foto);
- guardia de bundle cruzado: una parte cuyas preguntas no comparten ninguna
  palabra de contenido con su material se cuarentena
  (`material_question_mismatch_suspected`; cloze/gapped exentos).

En runtime, `ExamLibrary.loadExams` filtra los exámenes B1 que no pasan y
registra solo códigos de cuarentena. Si no queda ninguno servible, devuelve el
error seguro `exam_library_unavailable`.

En scoring, un examen B1 con claves inválidas no puntúa ni alimenta
readiness/weak areas, y enviar con más del 50 % en blanco pide confirmación.

## CI y cuarentena versionada

```bash
npm run validate:served-content        # estricto, incluido en ci:content
node scripts/validate-served-content.mjs --write-quarantine
```

`data/exams/content-quarantine-b1.json` guarda por certificación: total,
servibles, cuarentena con razones y hash del bundle servido. Cualquier cambio
de contenido cambia el hash y deja el manifiesto obsoleto: CI falla hasta
regenerarlo y revisar el diff. No regenerar a ciegas para “que pase”.

Estado al introducir el gate: Goethe B1 19/19 servibles, Cambridge B1 16/16
servibles, 0 en cuarentena estructural. Avisos abiertos:

- `ads_key_review_suspected`: revisar manualmente la situación/anuncio señalado.
- `speaking_photo_text_fallback`: Cambridge Part 2 se sirve con descripción
  textual, sin foto real. Antes de venderlo como formato fiel: añadir fotos o
  reetiquetar la tarea.

## Límite honesto

El gate es determinista y offline: detecta estructura, referencias, claves
imposibles y bundles cruzados evidentes. **No certifica que cada clave sea
semánticamente correcta.** Antes de vender, queda la reauditoría semántica
humana (o IA con revisión) de los 35 exámenes como unidades completas,
empezando por los avisos anteriores. El campo `semanticAudit` del manifiesto
queda en `pending-human-review` hasta completarla.

Nota PR 3 (listening): este PR no reescribe transcripts, así que no invalida
el manifest de audio; si la reauditoría cambia un transcript, hay que
regenerar manifest/clips TTS antes de publicar.
