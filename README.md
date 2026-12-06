# Marcaje de personal

Sistema de control de asistencia **sin costo y sin servidores** para empresas pequeñas (probado para 30-100 empleados).

- **Datos y reportes:** una hoja de Google Sheets (solo la ve el administrador).
- **Backend:** Google Apps Script (gratis, lo ejecuta Google).
- **Pantalla de marcaje:** página web estática en GitHub Pages (carpeta `docs/`) (gratis), instalable en el celular como app.

```
 Celular del empleado ─┐                       ┌─> Hoja "Marcas"
 (token + GPS)         ├──> Apps Script (API) ─┤
 Tablet de la entrada ─┘                       └─> Fotos en Drive
 (PIN + foto)                                       Reportes PDF/Excel
```

**Manual de uso** (empleados y administrador): https://westerdev.github.io/marcaje-personal/manual.html

## Qué hace

| Función | Detalle |
|---|---|
| Marcas | Entrada, salida a almuerzo, regreso de almuerzo y salida. La hora la pone el servidor, no el dispositivo. |
| Celular | Cada empleado vincula **un solo celular** a su cuenta. Se guarda la ubicación GPS y la distancia a la oficina. |
| Huella | En el celular, cada marca se confirma con la huella (o el rostro) del propio teléfono. Ver [Huella en el celular](#huella-en-el-celular). |
| Kiosco | Tablet o PC en la entrada: el empleado escribe su PIN y la cámara toma una foto (opcional). |
| Fuera de zona | Se puede **rechazar** o solo **señalar** cada marca hecha lejos de la oficina. Los empleados con `PermiteRemoto = SI` (vendedores, técnicos) pueden marcar desde donde estén. |
| Reportes | Por mes: horas trabajadas, horas extra, atrasos, ausencias, días incompletos y marcas fuera de zona. |
| Exportar | PDF o Excel del reporte, guardado en Drive. |

## Instalación (unos 20 minutos)

### 1. Crear la hoja y el script
1. Cree una hoja nueva en [sheets.new](https://sheets.new) y póngale nombre, por ejemplo *Marcaje de personal*.
2. Abra **Extensiones → Apps Script**.
3. Borre el contenido de `Código.gs` y pegue todo el archivo [`backend/Codigo.gs`](backend/Codigo.gs). Guarde.
4. Revise que la hoja tenga la **zona horaria** correcta en **Archivo → Configuración**: para El Salvador es *(GMT-06:00) Hora de Centroamérica / America/El_Salvador*. De ella dependen todas las horas. La hoja de Wester ya está configurada.
5. Vuelva a la hoja y recárguela. Aparece el menú **Marcaje**. Ejecute **Marcaje → 1. Preparar hojas** y acepte los permisos que pide Google.

### 2. Configurar
- **Hoja `Config`:** nombre de la empresa, horarios, tolerancia y días laborales. Para la ubicación de la oficina, abra Google Maps, haga clic derecho sobre la oficina y copie las coordenadas en `OFICINA_LAT` y `OFICINA_LNG`.
- **Hoja `Empleados`:** un empleado por fila. `PIN` debe tener de 4 a 6 dígitos y no repetirse. `Activo` = SI/NO. `HoraEntrada` y `HoraSalida` se llenan solo si el empleado tiene un horario distinto al general. **No edite** las columnas `TokenDispositivo`, `VinculadoEl`, `HuellaId` ni `HuellaClave`.
- Ejecute **Marcaje → Verificar empleados** para detectar PIN repetidos.

### 3. Publicar el backend
1. En Apps Script: **Implementar → Nueva implementación → Tipo: Aplicación web**.
2. *Ejecutar como:* **Yo**. *Quién tiene acceso:* **Cualquier usuario**.
3. Copie la URL que termina en `/exec` y péguela en [`docs/config.js`](docs/config.js).

> Cada vez que cambie `Codigo.gs`, vaya a **Implementar → Gestionar implementaciones → Editar → Versión: nueva**. Así la URL no cambia.

### 4. Publicar la pantalla de marcaje (GitHub Pages)
Ya está publicada desde la carpeta `docs/` del repositorio, en **https://westerdev.github.io/marcaje-personal/**.
Cada `git push` a `main` la actualiza sola en uno o dos minutos.

Si prefiere no usar GitHub, Netlify o Cloudflare Pages también son gratis: basta con arrastrar la carpeta `docs/`. Lo único obligatorio es que la página use **HTTPS**, porque sin eso el GPS y la cámara no funcionan.

### 5. Poner en marcha
- **Kiosco:** en la tablet, abra la URL, elija *Tablet o PC de la entrada* y escriba la `CLAVE_KIOSCO` de la hoja Config. Conviene fijar la pantalla en modo kiosco (Android: *Fijar pantalla*; iPad: *Acceso guiado*).
- **Celulares:** envíe la URL a los empleados. Cada uno elige *Es mi celular* y escribe su ID y PIN. Después pueden usar **Agregar a pantalla de inicio** para tenerla como app.

## Uso diario del administrador
- **Ver marcas:** hoja `Marcas`. Las columnas `DentroZona` y `Observacion` muestran lo que hay que revisar.
- **Reporte del mes:** **Marcaje → Generar reporte mensual…**, y luego *Exportar a PDF* o *Excel*.
- **Cambio de celular:** **Marcaje → Desvincular celular de un empleado…**. Esto borra también su huella. Después el empleado vuelve a vincular el nuevo y activa la huella otra vez.
- **Empleado que se va:** ponga `Activo = NO` en lugar de borrar la fila, para conservar su historial.
- **Corregir una marca olvidada:** agregue una fila a mano en `Marcas` y escriba el motivo en `Observacion`.

## Huella en el celular

Usa WebAuthn (passkeys): el sensor de huella o de rostro que ya tiene el teléfono. No hay que comprar nada ni capturar huellas.

- **La huella nunca sale del teléfono.** Al activarla, el celular crea una clave que solo puede usar después de reconocer al dueño. A la hoja llega solo la parte pública (columnas `HuellaId` y `HuellaClave`).
- **Activarla:** después de vincular su celular, el empleado ve el botón **Activar huella**. Lo toca, pone el dedo y listo. Solo se hace una vez.
- **Marcar:** al tocar el botón de la marca, el celular pide la huella. El servidor comprueba la firma con un reto de un solo uso (vence a los 10 minutos). Si es válida, la marca queda con `Origen = CELULAR+HUELLA` en la hoja `Marcas`.
- **Exigirla:** en `Config`, `EXIGIR_HUELLA`:
  - `NO` (valor inicial): la huella es opcional. Quien la activó ya no puede marcar sin ella.
  - `SI`: nadie marca desde el celular sin huella. Conviene ponerlo cuando todos la hayan activado. Quien tenga un celular sin sensor tendrá que marcar en el kiosco.
- **Qué garantiza:** que quien marca puede desbloquear ese teléfono. El teléfono no dice *qué* dedo se usó. Si el empleado registró en su celular la huella de otra persona, o si le da a alguien el patrón o PIN de desbloqueo (Android y iPhone lo aceptan en lugar de la huella), esa persona podría marcar.
- **Requisitos:** Android 9 o más reciente con Chrome, o iPhone con iOS 16 o más reciente, y un bloqueo de pantalla configurado. El script de Apps Script debe usar el motor V8 (el que traen los proyectos nuevos).

## Pruebas automáticas (para desarrolladores)

La carpeta `pruebas/` no se publica. Prueba `backend/Codigo.gs` con un simulador de Google Sheets en memoria, sin tocar la hoja real, y prueba la pantalla en Chromium con un sensor de huella virtual.

```bash
cd pruebas
npm install
npx playwright install chromium   # solo la primera vez
npm test
```

Las capturas de pantalla quedan en `pruebas/capturas/`.

## Límites conocidos
- Los turnos que cruzan la medianoche no están soportados todavía.
- Se requiere internet para marcar.
- Google Sheets aguanta varios años de marcas de 100 empleados. Aun así, conviene archivar la hoja `Marcas` una vez al año.
- Seguridad: la hoja solo la ve su dueño, pero los PIN están en texto plano dentro de ella. No la comparta.

## Próximos pasos (fase 2)
- Marcas pendientes sin conexión (se envían al volver el internet).
- Panel web para supervisores con la asistencia del día.
