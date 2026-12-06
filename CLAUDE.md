# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Sistema de control de asistencia para una empresa pequeña (Wester Revelado Digital, 30-100 empleados). Todo el código, los comentarios, los mensajes al usuario y los commits van en español.

## Restricciones del proyecto

- **Costo cero y sin servidores propios.** Backend = Google Apps Script sobre una hoja de Google Sheets; frontend = página estática en GitHub Pages. No proponer hosting de pago, hardware ni dependencias que haya que instalar.
- **Sin build ni dependencias en producción.** `docs/` es HTML/CSS/JS plano servido tal cual; `backend/Codigo.gs` es un solo archivo sin librerías (incluida la criptografía de la huella). Node/Playwright solo existen en `pruebas/`.

## Comandos

```bash
cd pruebas
npm install && npx playwright install chromium   # solo la primera vez
npm test                                          # las 46 pruebas (servidor + navegador)
node --test servidor.test.js                      # solo backend (rápido, sin navegador)
node --test navegador.test.js                     # solo pantalla en Chromium
node --test --test-name-pattern="reto" servidor.test.js   # una prueba por nombre
```

Las pruebas de navegador guardan capturas en `pruebas/capturas/` (ignorada por git); de ahí salen las imágenes de `docs/manual/`.

## Despliegue

- **Frontend:** `git push` a `main` publica `docs/` en https://westerdev.github.io/marcaje-personal/ en uno o dos minutos. Al cambiar archivos de `docs/`, subir la versión de `CACHE` en `docs/sw.js` (`marcaje-vN`).
- **Backend:** no se despliega desde git. Hay que pegar `backend/Codigo.gs` en el editor de Apps Script de la hoja y hacer **Implementar → Gestionar implementaciones → Editar → Versión: nueva** (así la URL `/exec` de `docs/config.js` no cambia). Si se agregan columnas u opciones de `Config`, el administrador debe ejecutar **Marcaje → 1. Preparar hojas** (es idempotente: solo agrega lo que falta).
- Frontend y backend se despliegan por separado: un cambio en `docs/` tiene que seguir funcionando con el `Codigo.gs` anterior (p. ej. `estado` sin el campo `huella`).

## Arquitectura

**API.** La página hace `POST` a la URL de Apps Script con `Content-Type: text/plain` (Apps Script no responde al preflight CORS) y un JSON `{accion, ...}`. `doPost` reparte a `info_`, `verificarKiosco_`, `vincular_`, `estado_`, `marcar_` y `registrarHuella_`; los errores para el usuario se lanzan como `ErrorUsuario` y vuelven como `{ok:false, error}`.

**Dos orígenes de marca**, resueltos en `identificar_`:
- `CELULAR`: el celular guarda en `localStorage` un token creado por `vincular_` (columna `TokenDispositivo`). Exige GPS; la distancia a `OFICINA_LAT/LNG` decide `DentroZona` y, con `BLOQUEAR_FUERA_ZONA=SI`, rechaza la marca (salvo `PermiteRemoto=SI`).
- `KIOSCO`: clave `CLAVE_KIOSCO` de `Config` + PIN del empleado; foto opcional que se guarda en Drive.

**Hoja de cálculo.** `CABECERAS` define las columnas de cada hoja y el objeto `E` sus índices en `Empleados`: hay que cambiarlos juntos y agregar columnas solo al final. `config_()` y `leerEmpleados_()` leen con `getDisplayValues()`, así que todo llega como texto. Los IDs, PIN y horas se guardan como texto (formato `@` y apóstrofo en `appendRow`) porque Sheets quita ceros a la izquierda; el reporte compara IDs con `normalizarId_`.

**Hora.** Siempre la del servidor, en la zona horaria de la hoja (`zonaHoraria_()` = America/El_Salvador), nunca la del dispositivo ni la del proyecto de Apps Script.

**Marcas del día.** `marcasDeHoy_`/`guardarMarcaDeHoy_` guardan las marcas de hoy por empleado en `PropertiesService` para no leer toda la hoja `Marcas` en cada petición. Una fila agregada a mano en `Marcas` no actualiza esa caché. El reporte mensual (`generarReporte`) sí lee la hoja `Marcas` completa.

**Huella (WebAuthn/passkeys), solo en el celular.**
- Activación (`registrarHuella_`): el navegador crea una credencial ES256 de plataforma con un reto aleatorio local (no se verifica la attestation) y envía la clave pública SPKI de `getPublicKey()`. El servidor solo acepta P-256 y guarda `HuellaId` y `HuellaClave` (JSON `{alg, rp, x, y}`).
- Cada marca: `estado_` entrega un reto de un solo uso (`CacheService`, 10 min, ligado al ID del empleado). `verificarHuella_` comprueba tipo, reto, origen igual al `rp` guardado (https, o `localhost` en pruebas), hash del rpId, flags UP+UV y la firma ECDSA. La curva P-256 está implementada a mano con `BigInt`, por eso el proyecto de Apps Script necesita el runtime V8.
- Si el empleado tiene huella, toda marca desde el celular la exige (origen `CELULAR+HUELLA`). Sin huella, `EXIGIR_HUELLA` decide si puede marcar.
- En `docs/app.js` la huella se pide **antes** que el GPS y sin llamadas de red previas, porque Safari solo permite WebAuthn justo después del toque. El reto se renueva al volver a la app y después de cada error.
- **Desvincular** (menú) borra token, fecha y huella.

**Pruebas.** `pruebas/simulador-gas.js` carga `backend/Codigo.gs` sin modificar en un contexto `vm`, con versiones en memoria de SpreadsheetApp, PropertiesService, CacheService, LockService y Utilities, y con hora controlable (`fijarHora`, `avanzarMinutos`). Si `Codigo.gs` empieza a usar un método nuevo de esos servicios, hay que agregarlo al simulador (los de solo formato ya los absorbe un Proxy). `navegador.test.js` sirve `docs/` en `localhost`, intercepta la URL de Apps Script con el simulador y usa el autenticador WebAuthn virtual de Chrome (CDP).

## Documentación

- `README.md`: instalación para el administrador. `docs/manual.html`: manual público para empleados y administrador. Si cambia el comportamiento visible, actualizar ambos.
- El remoto `origin` usa el alias SSH `github-westerdev` (cuenta `westerdev`).
