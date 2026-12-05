/**
 * Pruebas del backend (backend/Codigo.gs) con el simulador de Apps Script.
 * Ejecutar:  cd pruebas && npm test
 */
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { crearProyecto, crearAutenticador } = require('./simulador-gas');

const RP = 'westerdev.github.io';
const OFICINA = { lat: 13.6929, lng: -89.2182 };
const EN_OFICINA = { lat: 13.69295, lng: -89.21825, precision: 12 };
const LEJOS = { lat: 13.7100, lng: -89.2400, precision: 15 };
// Lunes 7 de diciembre de 2026; El Salvador = UTC-6
const hora = (hhmm, dia = '2026-12-07') => new Date(dia + 'T' + hhmm + ':00-06:00');

function nuevoSistema(opciones = {}) {
  const p = crearProyecto({ ahora: hora('07:55') });
  p.ejecutar('prepararHojas');
  p.config('OFICINA_LAT', String(OFICINA.lat));
  p.config('OFICINA_LNG', String(OFICINA.lng));
  if (opciones.exigir) p.config('EXIGIR_HUELLA', 'SI');
  return p;
}

function vincular(p, id = '001', pin = '123456') {
  const r = p.api({ accion: 'vincular', id, pin });
  assert.equal(r.ok, true, r.error);
  return r.token;
}

function conHuella(p, token) {
  const a = crearAutenticador(RP);
  const r = p.api(Object.assign({ accion: 'registrarHuella', origen: 'CELULAR', token }, a.registro()));
  assert.equal(r.ok, true, r.error);
  return a;
}

const estado = (p, token) => p.api({ accion: 'estado', origen: 'CELULAR', token });
const marcar = (p, token, tipo, extra = {}) => p.api(Object.assign(
  { accion: 'marcar', origen: 'CELULAR', token, tipo }, EN_OFICINA, extra));
const ultimaMarca = (p) => { const f = p.hoja('Marcas').filas(); return f[f.length - 1]; };
const COL = { ID: 3, TIPO: 5, ORIGEN: 6, DIST: 10, DENTRO: 11, ATRASO: 12, OBS: 14 };

describe('Preparar hojas', () => {
  test('crea hojas, columnas de huella y la opción EXIGIR_HUELLA en NO', () => {
    const p = nuevoSistema();
    const cab = p.hoja('Empleados').filas()[0];
    assert.deepEqual(cab.slice(-2), ['HuellaId', 'HuellaClave']);
    const cfg = Object.fromEntries(p.hoja('Config').filas().map((f) => [f[0], f[1]]));
    assert.equal(cfg.EXIGIR_HUELLA, 'NO');
    assert.match(cfg.CLAVE_KIOSCO, /^[0-9A-F]{12}$/);
  });

  test('volver a ejecutarla no borra datos ni duplica claves', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    conHuella(p, token);
    p.ejecutar('prepararHojas');
    const claves = p.hoja('Config').filas().map((f) => f[0]);
    assert.equal(claves.filter((c) => c === 'EXIGIR_HUELLA').length, 1);
    assert.equal(estado(p, token).huella.registrada, true);
  });
});

describe('Vincular celular', () => {
  test('ID o PIN incorrecto', () => {
    const p = nuevoSistema();
    assert.equal(p.api({ accion: 'vincular', id: '001', pin: '000000' }).error, 'ID o PIN incorrecto');
  });
  test('no permite vincular un segundo celular', () => {
    const p = nuevoSistema();
    vincular(p);
    assert.match(p.api({ accion: 'vincular', id: '001', pin: '123456' }).error, /Ya tiene un celular vinculado/);
  });
  test('token falso no sirve', () => {
    const p = nuevoSistema();
    assert.match(estado(p, 'inventado').error, /ya no está vinculado/);
  });
});

describe('Marcar sin huella (EXIGIR_HUELLA = NO)', () => {
  test('jornada completa en orden', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    let e = estado(p, token);
    assert.equal(e.sugerido, 'ENTRADA');
    assert.deepEqual(e.huella, { registrada: false, exigida: false });
    for (const [h, tipo] of [['07:58', 'ENTRADA'], ['12:00', 'SALIDA_ALMUERZO'], ['13:00', 'REGRESO_ALMUERZO'], ['17:02', 'SALIDA']]) {
      p.fijarHora(hora(h));
      const r = marcar(p, token, tipo);
      assert.equal(r.ok, true, r.error);
      assert.equal(r.hora, h);
      assert.equal(ultimaMarca(p)[COL.ORIGEN], 'CELULAR');
      assert.equal(ultimaMarca(p)[COL.DENTRO], 'SI');
    }
    e = estado(p, token);
    assert.equal(e.marcas.length, 4);
    assert.equal(e.sugerido, null);
  });

  test('atraso más allá de la tolerancia', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    p.fijarHora(hora('08:25'));
    const r = marcar(p, token, 'ENTRADA');
    assert.equal(r.atraso, 25);
  });

  test('dentro de la tolerancia no es atraso', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    p.fijarHora(hora('08:09'));
    assert.equal(marcar(p, token, 'ENTRADA').atraso, 0);
  });

  test('marca repetida se rechaza', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    marcar(p, token, 'ENTRADA');
    assert.match(marcar(p, token, 'ENTRADA').error, /Ya registró "Entrada"/);
  });

  test('fuera de zona: se señala, o se rechaza si BLOQUEAR_FUERA_ZONA = SI', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    const r = marcar(p, token, 'ENTRADA', LEJOS);
    assert.equal(r.fueraDeZona, true);
    p.config('BLOQUEAR_FUERA_ZONA', 'SI');
    assert.match(marcar(p, token, 'SALIDA_ALMUERZO', LEJOS).error, /Debe estar a menos de 150 m/);
  });

  test('sin ubicación no marca', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    assert.match(p.api({ accion: 'marcar', origen: 'CELULAR', token, tipo: 'ENTRADA' }).error, /Active la ubicación/);
  });
});

describe('Huella: activación', () => {
  test('se registra y estado devuelve reto y credencial', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    const a = conHuella(p, token);
    const e = estado(p, token);
    assert.equal(e.huella.registrada, true);
    assert.equal(e.huella.credId, a.credId);
    assert.match(e.huella.reto, /^[A-Za-z0-9_-]{40,}$/);
    const fila = p.hoja('Empleados').filas()[1];
    assert.equal(fila[9], a.credId);
    const clave = JSON.parse(fila[10]);
    assert.equal(clave.alg, 'ES256');
    assert.equal(clave.rp, RP);
  });

  test('no se puede reemplazar una huella ya activa', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    conHuella(p, token);
    const otra = crearAutenticador(RP);
    const r = p.api(Object.assign({ accion: 'registrarHuella', origen: 'CELULAR', token }, otra.registro()));
    assert.match(r.error, /ya está activa/);
  });

  test('rechaza claves que no son P-256 y datos mal formados', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' });
    const base = { accion: 'registrarHuella', origen: 'CELULAR', token, credId: 'a'.repeat(43), rpId: RP };
    assert.match(p.api(Object.assign({}, base, { clave: rsa.toString('base64url') })).error, /no compatible/);
    // Punto que no está en la curva
    const falso = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004' + '11'.repeat(64), 'hex');
    assert.match(p.api(Object.assign({}, base, { clave: falso.toString('base64url') })).error, /inválidos/);
    assert.match(p.api(Object.assign({}, base, { credId: 'x' })).error, /inválidos/);
  });

  test('requiere un celular vinculado (token válido)', () => {
    const p = nuevoSistema();
    const a = crearAutenticador(RP);
    assert.match(p.api(Object.assign({ accion: 'registrarHuella', origen: 'CELULAR', token: 'falso' }, a.registro())).error,
      /ya no está vinculado/);
  });
});

describe('Huella: marcar', () => {
  function preparado() {
    const p = nuevoSistema();
    const token = vincular(p);
    const a = conHuella(p, token);
    return { p, token, a };
  }

  test('marca válida queda como CELULAR+HUELLA', () => {
    const { p, token, a } = preparado();
    const r = marcar(p, token, 'ENTRADA', { huella: a.firmar(estado(p, token).huella.reto) });
    assert.equal(r.ok, true, r.error);
    assert.equal(ultimaMarca(p)[COL.ORIGEN], 'CELULAR+HUELLA');
  });

  test('jornada completa con huella, un reto nuevo por marca', () => {
    const { p, token, a } = preparado();
    for (const [h, tipo] of [['07:58', 'ENTRADA'], ['12:00', 'SALIDA_ALMUERZO'], ['13:00', 'REGRESO_ALMUERZO'], ['17:02', 'SALIDA']]) {
      p.fijarHora(hora(h));
      const r = marcar(p, token, tipo, { huella: a.firmar(estado(p, token).huella.reto) });
      assert.equal(r.ok, true, tipo + ': ' + r.error);
    }
  });

  test('con huella activa, no se puede marcar sin ella', () => {
    const { p, token } = preparado();
    assert.match(marcar(p, token, 'ENTRADA').error, /Falta la verificación con huella/);
  });

  test('el reto solo sirve una vez', () => {
    const { p, token, a } = preparado();
    const reto = estado(p, token).huella.reto;
    assert.equal(marcar(p, token, 'ENTRADA', { huella: a.firmar(reto) }).ok, true);
    assert.match(marcar(p, token, 'SALIDA_ALMUERZO', { huella: a.firmar(reto) }).error, /venció/);
  });

  test('el reto vence a los 10 minutos', () => {
    const { p, token, a } = preparado();
    const reto = estado(p, token).huella.reto;
    p.avanzarMinutos(11);
    assert.match(marcar(p, token, 'ENTRADA', { huella: a.firmar(reto) }).error, /venció/);
  });

  test('reto inventado', () => {
    const { p, token, a } = preparado();
    assert.match(marcar(p, token, 'ENTRADA', { huella: a.firmar('inventado') }).error, /venció/);
  });

  test('reto emitido para otro empleado', () => {
    const { p, token, a } = preparado();
    const token2 = vincular(p, '002', '654321');
    const retoAjeno = estado(p, token2).huella.reto;
    assert.equal(retoAjeno, undefined); // el 002 no tiene huella: no recibe reto
    conHuella(p, token2);
    const reto2 = estado(p, token2).huella.reto;
    assert.match(marcar(p, token, 'ENTRADA', { huella: a.firmar(reto2) }).error, /venció/);
  });

  test('firma con otra clave (otro teléfono)', () => {
    const { p, token } = preparado();
    const intruso = crearAutenticador(RP);
    const h = intruso.firmar(estado(p, token).huella.reto);
    h.credId = estado(p, token).huella.credId; // finge ser la credencial correcta
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /no se pudo verificar|venció/);
  });

  test('credencial distinta a la registrada', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto, { credId: 'otra-credencial-1234567890' });
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /no corresponde/);
  });

  test('sin verificación de usuario (UV) se rechaza', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto, { flags: 0x01 });
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /no confirmó su huella/);
  });

  test('desde otro sitio web se rechaza', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto, { origin: 'https://sitio-falso.example' });
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /sitio no autorizado/);
    const h2 = a.firmar(estado(p, token).huella.reto, { origin: 'http://' + RP });
    assert.match(marcar(p, token, 'ENTRADA', { huella: h2 }).error, /sitio no autorizado/);
  });

  test('tipo de operación incorrecto (registro en vez de firma)', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto, { tipo: 'webauthn.create' });
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /inválida/);
  });

  test('datos alterados después de firmar', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto);
    const auth = Buffer.from(h.authData, 'base64url');
    auth[36] ^= 0xff; // cambia el contador
    h.authData = auth.toString('base64url');
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /no se pudo verificar/);
  });

  test('firma corrupta', () => {
    const { p, token, a } = preparado();
    const h = a.firmar(estado(p, token).huella.reto);
    h.firma = 'AAAA';
    assert.match(marcar(p, token, 'ENTRADA', { huella: h }).error, /no se pudo verificar/);
  });

  test('una marca rechazada por zona consume el reto; con uno nuevo funciona', () => {
    const { p, token, a } = preparado();
    p.config('BLOQUEAR_FUERA_ZONA', 'SI');
    const r1 = marcar(p, token, 'ENTRADA', Object.assign({ huella: a.firmar(estado(p, token).huella.reto) }, LEJOS));
    assert.match(r1.error, /Debe estar a menos/);
    const r2 = marcar(p, token, 'ENTRADA', { huella: a.firmar(estado(p, token).huella.reto) });
    assert.equal(r2.ok, true, r2.error);
  });

  test('verificar 50 firmas seguidas (rendimiento)', () => {
    const { p, token, a } = preparado();
    const inicio = Date.now();
    for (let i = 0; i < 50; i++) {
      p.ctx.verificarHuella_({ id: '001', huellaId: a.credId, huellaClave: p.hoja('Empleados').filas()[1][10] },
        a.firmar(p.ctx.nuevoReto_('001')));
    }
    const ms = (Date.now() - inicio) / 50;
    assert.ok(ms < 100, 'promedio ' + ms + ' ms');
  });
});

describe('EXIGIR_HUELLA = SI', () => {
  test('sin huella activa no se puede marcar desde el celular', () => {
    const p = nuevoSistema({ exigir: true });
    const token = vincular(p);
    assert.deepEqual(estado(p, token).huella, { registrada: false, exigida: true });
    assert.match(marcar(p, token, 'ENTRADA').error, /Debe activar la huella/);
  });

  test('con huella activa sí', () => {
    const p = nuevoSistema({ exigir: true });
    const token = vincular(p);
    const a = conHuella(p, token);
    assert.equal(marcar(p, token, 'ENTRADA', { huella: a.firmar(estado(p, token).huella.reto) }).ok, true);
  });

  test('el kiosco sigue funcionando con PIN', () => {
    const p = nuevoSistema({ exigir: true });
    const clave = Object.fromEntries(p.hoja('Config').filas().map((f) => [f[0], f[1]])).CLAVE_KIOSCO;
    const r = p.api({ accion: 'marcar', origen: 'KIOSCO', claveKiosco: clave, pin: '123456', tipo: 'ENTRADA' });
    assert.equal(r.ok, true, r.error);
    assert.equal(ultimaMarca(p)[COL.ORIGEN], 'KIOSCO');
  });
});

describe('Kiosco', () => {
  const claveDe = (p) => Object.fromEntries(p.hoja('Config').filas().map((f) => [f[0], f[1]])).CLAVE_KIOSCO;
  test('clave de kiosco incorrecta', () => {
    const p = nuevoSistema();
    assert.match(p.api({ accion: 'verificarKiosco', claveKiosco: 'MALA' }).error, /incorrecta/);
    assert.equal(p.api({ accion: 'verificarKiosco', claveKiosco: claveDe(p) }).ok, true);
  });
  test('PIN incorrecto', () => {
    const p = nuevoSistema();
    assert.match(p.api({ accion: 'estado', origen: 'KIOSCO', claveKiosco: claveDe(p), pin: '999999' }).error, /PIN incorrecto/);
  });
});

describe('Administración', () => {
  test('Desvincular borra token y huella; el empleado puede empezar de nuevo', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    conHuella(p, token);
    p.responderPrompt('001');
    p.ejecutar('desvincularMenu');
    const fila = p.hoja('Empleados').filas()[1];
    assert.deepEqual(fila.slice(7, 11), ['', '', '', '']);
    assert.match(estado(p, token).error, /ya no está vinculado/);
    const nuevo = vincular(p);
    assert.equal(estado(p, nuevo).huella.registrada, false);
    conHuella(p, nuevo);
  });

  test('el reporte mensual cuenta las marcas hechas con huella', () => {
    const p = nuevoSistema();
    const token = vincular(p);
    const a = conHuella(p, token);
    for (const [h, tipo] of [['08:20', 'ENTRADA'], ['12:00', 'SALIDA_ALMUERZO'], ['13:00', 'REGRESO_ALMUERZO'], ['18:20', 'SALIDA']]) {
      p.fijarHora(hora(h));
      assert.equal(marcar(p, token, tipo, { huella: a.firmar(estado(p, token).huella.reto) }).ok, true);
    }
    p.fijarHora(hora('20:00'));
    p.ejecutar('generarReporte', '2026-12');
    const filas = p.hoja('Reporte 2026-12').filas();
    const resumen = filas.find((f) => f[0] === '001');
    // 1 día trabajado, 4 ausencias (1–4 dic sin marcas), 1 atraso de 20 min, 9 h trabajadas, 1 h extra
    assert.deepEqual(resumen.slice(2, 8), ['1', '4', '1', '20', '9', '1']);
  });
});
