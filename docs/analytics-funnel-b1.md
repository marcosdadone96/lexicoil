# Analítica del embudo B1 (taxonomía v2)

Destino: GA4 existente (`js/ui/consent/analyticsConfig.js`), cargado solo tras
consentimiento de analítica. No hay proveedor ni clave nuevos. Sin
consentimiento no se envía ni se guarda contexto UTM.

Implementación: `js/analytics/lcAnalytics.js` (`LcAnalytics`), compartida por
landing, demo y app. Solo viajan propiedades allowlist con forma de slug:
`certification`, `plan`, `source`, `utm_source/medium/campaign`, `exam_type`,
`step`, `error_code`, `device_class`, `score`, `module`, `surface`,
`taxonomy_version`. Nunca email, nombre, texto del usuario, prompts,
transcripts, respuestas, tokens ni IDs sensibles. Las claves de deduplicación
se hashean antes de guardarse en el navegador.

Certificaciones canónicas: `goethe_b1` y `cambridge_b1`. Los eventos marcados
como «certificación requerida» se descartan si no puede determinarse, para no
mezclar otros niveles en los embudos de la beta.

## Eventos

| Evento | Cuándo | Certificación |
|---|---|---|
| `landing_view` | Home y landings `/exams/goethe-b1`, `/exams/cambridge-b1` | opcional |
| `pricing_viewed` | Sección de precios visible en landing (una vez) | opcional |
| `demo_started` | Inicio de la demo interactiva | requerida |
| `demo_completed` | Sección final de la demo visible (una vez por inicio) | requerida |
| `signup_started` | Envío del formulario de registro (landing/app) | opcional |
| `signup_completed` | Cuenta creada con sesión usable; no cuenta confirmación pendiente | opcional, dedupe persistente |
| `certification_selected` | Objetivo creado en el asistente | requerida |
| `onboarding_completed` | Primer objetivo creado | requerida, dedupe persistente |
| `first_exam_started` / `first_exam_completed` | Primer examen por certificación en este navegador | requerida, dedupe persistente |
| `exam_started` / `exam_completed` | Cada examen (con `score` al completar) | requerida |
| `word_saved` | Palabra nueva guardada en el mazo (sin la palabra) | requerida |
| `personalized_practice_viewed` | Apertura desde dashboard | requerida |
| `personalized_practice_started` | Examen personalizado generado | requerida |
| `personalized_practice_completed` | Examen personalizado completado | requerida |
| `personalized_exam_generated` | Generación personalizada (compatibilidad) | requerida |
| `paywall_viewed` | Modal de upgrade abierto | opcional |
| `upgrade_clicked` | Clic de upgrade/checkout de créditos | opcional |
| `checkout_started` | Inicio de Stripe Checkout | opcional, dedupe por sesión |
| `checkout_completed` | Retorno con activación confirmada | opcional, dedupe persistente |
| `billing_portal_opened` | Apertura del portal de facturación | opcional |
| `subscription_cancelled` | Definido; ver «pendiente» abajo | opcional, dedupe persistente |
| `ai_error_shown` | Error IA mostrado, solo `error_code` seguro | opcional |
| `credits_exhausted` / `quota_exhausted` | Modal/límite alcanzado | opcional |
| `audio_play_succeeded` / `audio_play_failed` | Listening servidor/multivocal o fallback navegador | requerida |
| `exam_unavailable` | Biblioteca de exámenes no disponible | requerida |
| `content_quarantined` | Definido; enganche tras PR de contenido | requerida |

Los nombres legacy `sign_up` dejan de emitirse: `trackSignUp` emite
`signup_completed`. Hay ruptura de serie histórica deliberada para no contar
doble; comparar antes/después exige anotar la fecha de despliegue de v2.

`first_exam_*` se deduplica por navegador/certificación. Quien ya hizo
exámenes antes de v2 contará su siguiente como «primero» una vez: es la línea
base de la beta, no un histórico exacto por cuenta.

## Embudo beta (20 activados: 10 Goethe + 10 Cambridge)

Segmentar siempre por `certification`. Definiciones:

- **Activación** = `first_exam_completed` y después
  `personalized_practice_viewed` o `personalized_practice_started`.
- **Conversión** = `paywall_viewed → checkout_started → checkout_completed`.
- **Fiabilidad** = `ai_error_shown`, `audio_play_failed`,
  `exam_unavailable`, `content_quarantined`, `credits_exhausted`,
  `quota_exhausted` por certificación y `error_code`, sobre
  `exam_started`/`audio_play_succeeded` como denominadores.

Pasos del embudo en GA4 (Exploraciones → embudo, por certificación):
`landing_view → demo_started → demo_completed → signup_started →
signup_completed → onboarding_completed → first_exam_started →
first_exam_completed → personalized_practice_started → paywall_viewed →
checkout_started → checkout_completed`.

Registrar en GA4 como dimensiones personalizadas de evento:
`certification`, `plan`, `source`, `exam_type`, `error_code`, `surface`,
`device_class`. Sin esa configuración los eventos llegan pero no se pueden
segmentar cómodamente en la interfaz.

## Pendiente tras merge de otros PR

- **PR #41 (IA):** llamar `trackAiErrorShown(codigoSeguro, {lang, level,
  surface})` donde la UI muestre el nuevo contrato de error. No pasar nunca el
  mensaje del proveedor; la capa mapea códigos desconocidos a `unknown`.
- **PR #42 (listening):** mover `audio_play_succeeded/failed` al punto donde
  se confirme inicio real de audio / fallo total multivocal, sustituyendo los
  enganches actuales de `playListeningPassage`.
- **PR #43 (contenido):** llamar `trackContentQuarantined({lang, level})`
  cuando el gate excluya un examen y `trackExamUnavailable` si no queda
  ninguno servible.
- **Cancelación:** `subscription_cancelled` no se emite desde el cliente: el
  retorno `?cancelled=1` es abandono de checkout, no cancelación. Emitirlo
  exige webhook de Stripe → Measurement Protocol con secreto en servidor
  (configuración de Marcos; no inventar credenciales) o reconciliación manual
  en Stripe durante la beta.
- **Checkout completado** depende del retorno al navegador con activación
  confirmada; pagos sin retorno se reconcilian en Stripe hasta tener
  Measurement Protocol.
