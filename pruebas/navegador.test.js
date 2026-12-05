/**
 * Pruebas de la pantalla de marcaje (docs/) en Chromium real, con un sensor de
 * huella virtual (WebAuthn de Chrome DevTools) y el backend simulado.
 * Guarda capturas de pantalla en pruebas/capturas/ (se usan en el manual).
 */
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { crearProyecto } = require('./simulador-gas');

const DOCS = path.join(__dirname, '..', 'docs');
const CAPTURAS = path.join(__dirname, 'capturas');
const API = /script\.google\.com\/macros\//;
const OFICINA = { latitude: 13.6929, longitude: -89.2182 };
const TIPOS_MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

let servidor, base, navegador;

before(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true });
  servidor = http.createServer((req, res) => {
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const archivo = path.join(DOCS, ruta === '/' ? 'index.html' : ruta);
    if (!archivo.startsWith(DOCS) || !fs.existsSync(archivo)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS_MIME[path.extname(archivo)] || 'application/octet-stream' });
    fs.createReadStream(archivo).pipe(res);
  });
  await new Promise((r) => servidor.listen(0, 'localhost', r));
  base = 'http://localhost:' + servidor.address().port + '/';
  navegador = await chromium.launch();
});

after(async () => {
  await navegador?.close();
  servidor?.close();
});

/** Abre la app como en un celular, conectada a un backend simulado nuevo. */
const INICIO = new Date('2026-12-07T07:55:00-06:00'); // lunes, El Salvador

async function abrir({ sensor = true, exigir = false, verificado = true, reloj = false } = {}) {
  const p = crearProyecto({ ahora: INICIO });
  p.ejecutar('prepararHojas');
  p.config('EMPRESA', 'Wester Revelado Digital');
  p.config('OFICINA_LAT', String(OFICINA.latitude));
  p.config('OFICINA_LNG', String(OFICINA.longitude));
  if (exigir) p.config('EXIGIR_HUELLA', 'SI');

  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: 'es-SV', timezoneId: 'America/El_Salvador',
    geolocation: OFICINA, permissions: ['geolocation'], serviceWorkers: 'block',
  });
  const llamadas = [];
  await contexto.route(API, async (ruta) => {
    const cuerpo = ruta.request().postData();
    llamadas.push(JSON.parse(cuerpo).accion);
    await ruta.fulfill({
      status: 200, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' }, body: p.postCrudo(cuerpo),
    });
  });
  const pagina = await contexto.newPage();
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));

  const cdp = await contexto.newCDPSession(pagina);
  let autenticador = null;
  if (sensor) {
    await cdp.send('WebAuthn.enable');
    autenticador = (await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
        hasUserVerification: true, isUserVerified: verificado, automaticPresenceSimulation: true,
      },
    })).authenticatorId;
  }
  // Con reloj = true, la hora del navegador también se controla desde la prueba
  if (reloj) await pagina.clock.install({ time: INICIO });
  await pagina.goto(base);
  return {
    p, pagina, contexto, cdp, autenticador, llamadas, errores,
    async cerrar() { assert.deepEqual(errores, [], 'errores de JavaScript en la página'); await contexto.close(); },
  };
}

const captura = (pagina, nombre) => pagina.screenshot({ path: path.join(CAPTURAS, nombre + '.png') });

async function textoAviso(pagina) {
  await pagina.locator('#aviso:not([hidden]) #aviso-cerrar:not([hidden])').waitFor();
  return (await pagina.locator('#aviso-titulo').textContent()) + ' | ' + (await pagina.locator('#aviso-texto').textContent());
}
const cerrarAviso = (pagina) => pagina.click('#aviso-cerrar');

async function vincular(pagina, id = '001', pin = '123456') {
  await pagina.click('text=Es mi celular');
  await pagina.fill('input[name=empleado]', id);
  await pagina.fill('input[name=pin]', pin);
  await pagina.click('button:has-text("Vincular")');
  const t = await textoAviso(pagina);
  assert.match(t, /Celular vinculado/);
  await cerrarAviso(pagina);
}

const ultimaMarca = (p) => { const f = p.hoja('Marcas').filas(); return f.length > 1 ? f[f.length - 1] : null; };

describe('Celular con sensor de huella', () => {
  test('flujo completo: vincular, activar huella y marcar el día', async () => {
    const s = await abrir({ reloj: true });
    const { pagina, p } = s;
    await captura(pagina, '01-inicio');
    await pagina.click('text=Es mi celular');
    await pagina.fill('input[name=empleado]', '001');
    await pagina.fill('input[name=pin]', '123456');
    await captura(pagina, '02-vincular');
    await pagina.click('button:has-text("Vincular")');
    assert.match(await textoAviso(pagina), /Celular vinculado/);
    await cerrarAviso(pagina);

    // Aviso para activar la huella
    const caja = pagina.locator('#cel-huella');
    await caja.waitFor({ state: 'visible' });
    assert.match(await caja.textContent(), /Active su huella/);
    await captura(pagina, '03-activar-huella');

    await pagina.click('#cel-huella-activar');
    assert.match(await textoAviso(pagina), /Huella activada/);
    await captura(pagina, '04-huella-activada');
    await cerrarAviso(pagina);
    await caja.waitFor({ state: 'hidden' });
    const fila = p.hoja('Empleados').filas()[1];
    assert.ok(fila[9], 'HuellaId guardado');
    assert.equal(JSON.parse(fila[10]).rp, 'localhost');

    // Botones de marca, con "Entrada" sugerida
    await pagina.locator('.marca.sugerido[data-tipo=ENTRADA]').waitFor();
    await captura(pagina, '05-pantalla-marcar');

    const dia = [['07:58', 'ENTRADA'], ['12:01', 'SALIDA_ALMUERZO'], ['12:58', 'REGRESO_ALMUERZO'], ['17:03', 'SALIDA']];
    for (const [h, tipo] of dia) {
      // Pasan horas con la app abierta: el reto viejo vence y la página pide otro antes de la huella
      const momento = new Date('2026-12-07T' + h + ':00-06:00');
      p.fijarHora(momento);
      await pagina.clock.setSystemTime(momento);
      await pagina.clock.runFor(1000); // deja que el reloj de la pantalla se actualice
      await pagina.locator('.marca.sugerido[data-tipo=' + tipo + ']').waitFor();
      await pagina.click('.marca[data-tipo=' + tipo + ']');
      const t = await textoAviso(pagina);
      assert.match(t, /¡Listo, Empleado!/, t);
      assert.match(t, new RegExp('registrada a las ' + h));
      if (tipo === 'ENTRADA') await captura(pagina, '06-marca-registrada');
      await cerrarAviso(pagina);
      assert.equal(ultimaMarca(p)[5], tipo);
      assert.equal(ultimaMarca(p)[6], 'CELULAR+HUELLA');
      assert.equal(ultimaMarca(p)[11], 'SI');
    }
    await pagina.locator('#cel-marcas li').nth(3).waitFor();
    assert.equal(await pagina.locator('.marca:disabled').count(), 4);
    await captura(pagina, '07-dia-completo');
    await s.cerrar();
  });

  test('si el teléfono no reconoce al usuario, no se registra la marca', async () => {
    const s = await abrir();
    const { pagina, p, cdp, autenticador } = s;
    await vincular(pagina);
    await pagina.click('#cel-huella-activar');
    assert.match(await textoAviso(pagina), /Huella activada/);
    await cerrarAviso(pagina);
    await pagina.locator('.marca[data-tipo=ENTRADA]').waitFor();

    await cdp.send('WebAuthn.setUserVerified', { authenticatorId: autenticador, isUserVerified: false });
    await pagina.click('.marca[data-tipo=ENTRADA]');
    const t = await textoAviso(pagina);
    assert.match(t, /No se registró la marca/, t);
    await captura(pagina, '08-huella-rechazada');
    await cerrarAviso(pagina);
    assert.equal(ultimaMarca(p), null);

    // Con la huella correcta, el siguiente intento funciona
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId: autenticador, isUserVerified: true });
    await pagina.click('.marca[data-tipo=ENTRADA]');
    assert.match(await textoAviso(pagina), /¡Listo/);
    assert.equal(ultimaMarca(p)[6], 'CELULAR+HUELLA');
    await s.cerrar();
  });

  test('si se borra la clave del teléfono, no puede marcar', async () => {
    const s = await abrir();
    const { pagina, p, cdp, autenticador } = s;
    await vincular(pagina);
    await pagina.click('#cel-huella-activar');
    await textoAviso(pagina);
    await cerrarAviso(pagina);
    await cdp.send('WebAuthn.clearCredentials', { authenticatorId: autenticador });
    await pagina.click('.marca[data-tipo=ENTRADA]');
    assert.match(await textoAviso(pagina), /No se registró la marca/);
    assert.equal(ultimaMarca(p), null);
    await s.cerrar();
  });

  test('reto vencido en el servidor: avisa y el siguiente toque funciona', async () => {
    const s = await abrir();
    const { pagina, p, llamadas } = s;
    await vincular(pagina);
    await pagina.click('#cel-huella-activar');
    await textoAviso(pagina);
    await cerrarAviso(pagina);
    await pagina.locator('.marca[data-tipo=ENTRADA]').waitFor();

    p.avanzarMinutos(11); // el reto que tiene la página ya venció en el servidor
    const n = llamadas.length;
    await pagina.click('.marca[data-tipo=ENTRADA]');
    assert.match(await textoAviso(pagina), /venció/);
    await cerrarAviso(pagina);
    // La página pide un reto nuevo en segundo plano (marcar + estado)
    for (let i = 0; i < 50 && !llamadas.slice(n).includes('estado'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(llamadas.slice(n), ['marcar', 'estado']);
    await pagina.click('.marca[data-tipo=ENTRADA]');
    assert.match(await textoAviso(pagina), /¡Listo/);
    assert.equal(ultimaMarca(p)[6], 'CELULAR+HUELLA');
    await s.cerrar();
  });

  test('EXIGIR_HUELLA = SI: los botones aparecen solo después de activarla', async () => {
    const s = await abrir({ exigir: true });
    const { pagina } = s;
    await vincular(pagina);
    await pagina.locator('#cel-huella').waitFor({ state: 'visible' });
    assert.match(await pagina.locator('#cel-huella').textContent(), /debe activar su huella/);
    assert.equal(await pagina.locator('.marca').count(), 0);
    await captura(pagina, '09-huella-obligatoria');
    await pagina.click('#cel-huella-activar');
    await textoAviso(pagina);
    await cerrarAviso(pagina);
    await pagina.locator('.marca').first().waitFor();
    assert.equal(await pagina.locator('.marca').count(), 4);
    await s.cerrar();
  });
});

describe('Celular sin sensor de huella', () => {
  test('EXIGIR_HUELLA = NO: avisa y deja marcar como antes', async () => {
    const s = await abrir({ sensor: false });
    const { pagina, p } = s;
    await vincular(pagina);
    await pagina.locator('#cel-huella').waitFor({ state: 'visible' });
    assert.match(await pagina.locator('#cel-huella').textContent(), /no permite usar huella\. Puede seguir/);
    assert.equal(await pagina.locator('#cel-huella-activar').isVisible(), false);
    await pagina.click('.marca[data-tipo=ENTRADA]');
    assert.match(await textoAviso(pagina), /¡Listo/);
    assert.equal(ultimaMarca(p)[6], 'CELULAR');
    await s.cerrar();
  });

  test('EXIGIR_HUELLA = SI: lo envía al kiosco y no muestra botones', async () => {
    const s = await abrir({ sensor: false, exigir: true });
    const { pagina } = s;
    await vincular(pagina);
    await pagina.locator('#cel-huella').waitFor({ state: 'visible' });
    assert.match(await pagina.locator('#cel-huella').textContent(), /Marque en la tablet de la entrada/);
    assert.equal(await pagina.locator('.marca').count(), 0);
    await captura(pagina, '10-sin-sensor-exigida');
    await s.cerrar();
  });
});

describe('Kiosco', () => {
  test('activar el kiosco y marcar con PIN', async () => {
    const s = await abrir({ sensor: false });
    const { pagina, p } = s;
    await pagina.setViewportSize({ width: 1024, height: 700 });
    const clave = Object.fromEntries(p.hoja('Config').filas().map((f) => [f[0], f[1]])).CLAVE_KIOSCO;
    await pagina.click('text=Tablet o PC de la entrada');
    await pagina.fill('input[name=clave]', clave);
    await pagina.click('button:has-text("Activar kiosco")');
    await pagina.locator('#kio-teclado').waitFor();
    for (const d of '123456') await pagina.click('[data-tecla="' + d + '"]');
    await captura(pagina, '11-kiosco-pin');
    await pagina.click('[data-tecla=ok]');
    await pagina.locator('#kio-empleado').waitFor();
    await pagina.click('#kio-botones .marca[data-tipo=ENTRADA]');
    await pagina.locator('#aviso.ok').waitFor();
    assert.match(await pagina.locator('#aviso-titulo').textContent(), /¡Listo/);
    assert.equal(ultimaMarca(p)[6], 'KIOSCO');
    await s.cerrar();
  });
});
