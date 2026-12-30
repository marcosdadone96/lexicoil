# Beta sin IA — 50 primeros usuarios

Estado: beta gratuita con invitación, Goethe B1 + Cambridge B1 en la misma
cuenta, sin IA y con Pro no a la venta.

## Activación (Netlify, entorno de producción)

Variables a poner a mano en Netlify (ningún valor va en el repo):

| Variable | Valor | Efecto |
|---|---|---|
| `BETA_NO_AI` | `1` | Fuerza el modo sin IA en servidor, fail-closed. Gana a `LC_AI_MODE=on`. Las rutas IA/TTS/regeneración/Stripe responden `beta_no_ai` sin cobrar créditos. |
| `BETA_INVITE_CODE` | código compartido con los revisores | Sin esta variable el registro nuevo falla cerrado (`beta_not_configured`). |
| `BETA_MAX_USERS` | `50` (opcional, es el defecto) | Cupo de cuentas nuevas admitidas. |

El cliente ya va sin IA porque `AI_LIVE = false` en `js/config/aiMode.js`;
`BETA_NO_AI=1` es la barrera de servidor equivalente.

## Cupo e invitación

- Registro por email (`auth-register`) y primer acceso Supabase/Google
  (`completeSupabaseSession`) reservan plaza en un registro CAS de Blobs
  (`beta:invite:admitted:v1`, hashes SHA-256 de email, sin emails en claro).
- Mismo email = misma plaza (idempotente). Si la creación de cuenta falla
  después de reservar, la plaza se libera.
- Al llegar al cupo: `beta_full`. Código incorrecto: `beta_invite_required`.
- Cuentas ya existentes no se bloquean nunca.
- Límite conocido: Supabase puede crear la identidad antes del primer acceso
  a la app; el acceso a LexiCoil sí queda capado. Para capar también la
  creación en Supabase, desactivar el registro público en Supabase o añadir
  un Auth Hook — pendiente operativo, no de código de la app.

## Ambas certificaciones

Mientras la beta sin IA está activa, `canAccessCombo` permite Goethe B1 y
Cambridge B1 a cuentas Free y se crean ambos perfiles. El `freeCombo`
guardado no se toca.

## Salida de la beta / vuelta al modelo comercial

1. Poner `AI_LIVE = true` en `js/config/aiMode.js` (cliente + landing).
2. Quitar `BETA_NO_AI` (o ponerla a `0`) y retirar `BETA_INVITE_CODE` en Netlify.
3. Resultado: Free vuelve a una certificación, Pro a ambas, Stripe y las
   rutas IA vuelven a responder. Sin migración de datos.
4. Restaurar la sección de planes/precios en `terms.html` antes de vender.

## Audio

Sin síntesis externa en beta: el listening solo suena con clips ya en
caché/bundle/Blobs. Antes de invitar, verificar cobertura completa de los
1.587 clips del manifiesto en Blobs (`npm run verify:tts:b1` comprueba el
repo; en el repo hay 0 MP3 locales de esos clips). Si faltan, pregenerar y
subir a Blobs fuera de la beta o no prometer listening completo.

## Pruebas

```bash
npm run test:beta-invite-50
node scripts/test-beta-no-ai.mjs
```
