# Audio oficial B1 — operación

Alcance comercial: Goethe B1 (`de/B1`) y Cambridge B1 (`en/B1`).

## Garantía en runtime

- El manifest versionado `data/exams/tts-manifest-b1.json` contiene los hashes exactos de voz+transcript que la app puede pedir para exámenes B1 servidos.
- La función TTS sirve esos clips sin exigir Pro ni créditos IA: primero caché/blobs/bundle y, si falta, síntesis servidor allowlist con caché posterior en Blobs.
- Texto arbitrario o personalizado no puede usar la ruta oficial; sigue la ruta Pro/créditos existente.
- El contador de reproducciones solo baja tras inicio confirmado en audio simple, o tras sonar todos los segmentos en multivocal. Un fallo no consume intento.
- El fallback del navegador exige voz del idioma correcto; nunca lee alemán con voz inglesa ni viceversa.

## Gate de publicación

Tras cambiar cualquier transcript, voz o examen servido B1:

```bash
npm run build:exam-audio-manifest
npm run validate:exam-audio-manifest
npm run test:listening-guaranteed
```

`validate:exam-audio-manifest` también forma parte de `npm run ci:content`. Si falla, no publicar: el hash servido ya no coincide con el manifest allowlist.

## Pregeneración y subida antes de merge/deploy

La cobertura local se comprueba con:

```bash
npm run verify:tts:b1
```

Si faltan clips, generarlos con el proveedor configurado por Marcos y subirlos a Blobs:

```bash
node scripts/pregenerate-tts.mjs --lang de --level B1
node scripts/pregenerate-tts.mjs --lang en --level B1
npm run verify:tts:b1
node scripts/upload-tts-cache-to-blobs.mjs --lang de --level B1
node scripts/upload-tts-cache-to-blobs.mjs --lang en --level B1
node scripts/upload-tts-cache-to-blobs.mjs --lang de --level B1 --apply
node scripts/upload-tts-cache-to-blobs.mjs --lang en --level B1 --apply
```

No mergear/desplegar como “audio pregenerado garantizado” hasta que `verify:tts:b1` pase y la subida a Blobs confirme cobertura. La síntesis allowlist en primera reproducción es red de seguridad, no sustituto de pregenerar: depende del proveedor y de su saldo/capacidad.
