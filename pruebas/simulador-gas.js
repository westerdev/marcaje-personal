/**
 * Simulador mínimo de Google Apps Script + Sheets para probar backend/Codigo.gs
 * sin tocar la hoja real. Carga el archivo tal cual en un contexto aislado (vm)
 * con versiones en memoria de SpreadsheetApp, PropertiesService, CacheService, etc.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RUTA_CODIGO = path.join(__dirname, '..', 'backend', 'Codigo.gs');
const ZONA = 'America/El_Salvador';

const aFirmados = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const aBuffer = (arr) => Buffer.from(Array.from(arr, (b) => b & 0xff));

/** Utilities.formatDate con los patrones que usa Codigo.gs */
function formatDate(fecha, zona, patron) {
  const partes = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date(fecha.getTime())).forEach((p) => { partes[p.type] = p.value; });
  const dia = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[partes.weekday];
  return patron.replace(/yyyy|MM|dd|HH|mm|ss|u/g, (t) => ({
    yyyy: partes.year, MM: partes.month, dd: partes.day, HH: partes.hour, mm: partes.minute, ss: partes.second, u: String(dia),
  })[t]);
}

/** Objeto que acepta cualquier método de formato y se devuelve a sí mismo (setFontWeight, setBackground…) */
function encadenable(base) {
  return new Proxy(base || {}, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (typeof prop === 'symbol') return undefined;
      return function () { return this; };
    },
  });
}

class Hoja {
  constructor(nombre, ss) { this.nombre = nombre; this.ss = ss; this.celdas = []; }
  getName() { return this.nombre; }
  getSheetId() { return 1; }
  getLastRow() {
    for (let i = this.celdas.length - 1; i >= 0; i--) {
      if ((this.celdas[i] || []).some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
    }
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.celdas.map((f) => (f || []).length)); }
  leer(f, c) { return ((this.celdas[f - 1] || [])[c - 1]) ?? ''; }
  escribir(f, c, v) {
    if (typeof v === 'string' && v.startsWith("'")) v = v.substring(1); // Sheets guarda el texto sin el apóstrofo
    (this.celdas[f - 1] = this.celdas[f - 1] || [])[c - 1] = v;
  }
  appendRow(valores) { const f = this.getLastRow() + 1; valores.forEach((v, i) => this.escribir(f, i + 1, v)); return this; }
  clear() { this.celdas = []; return this; }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(f, c, nf, nc) {
    if (typeof f === 'string') return encadenable(); // 'A:C' solo se usa para dar formato
    return new Rango(this, f, c, nf || 1, nc || 1);
  }
  activate() { return this; }
  // Valores visibles de una fila como texto (útil en las pruebas)
  filas() { return Array.from(this.celdas, (f) => Array.from(f || [], (v) => mostrar(v, this.ss.zona))); }
}
// Formato: todos los demás métodos (setFrozenRows, autoResizeColumns…) no hacen nada
Object.setPrototypeOf(Hoja.prototype, encadenable(Object.create(Object.prototype)));

function mostrar(v, zona) {
  if (v instanceof Date || (v && typeof v.getTime === 'function')) return formatDate(v, zona, 'yyyy-MM-dd HH:mm:ss');
  return v === undefined || v === null ? '' : String(v);
}

class Rango {
  constructor(hoja, f, c, nf, nc) { Object.assign(this, { hoja, f, c, nf, nc }); return encadenable(this); }
  recorrer(fn) {
    const r = [];
    for (let i = 0; i < this.nf; i++) { const fila = []; for (let j = 0; j < this.nc; j++) fila.push(fn(this.f + i, this.c + j)); r.push(fila); }
    return r;
  }
  getValues() { return this.recorrer((f, c) => this.hoja.leer(f, c)); }
  getDisplayValues() { return this.recorrer((f, c) => mostrar(this.hoja.leer(f, c), this.hoja.ss.zona)); }
  setValues(v) {
    if (v.length !== this.nf || v.some((fila) => fila.length !== this.nc)) throw new Error('setValues: dimensiones incorrectas');
    v.forEach((fila, i) => fila.forEach((x, j) => this.hoja.escribir(this.f + i, this.c + j, x)));
    return this;
  }
  setValue(x) { this.hoja.escribir(this.f, this.c, x); return this; }
  clearContent() { this.recorrer((f, c) => this.hoja.escribir(f, c, '')); return this; }
}

class LibroDeCalculo {
  constructor() { this.hojas = []; this.zona = ZONA; }
  getSheetByName(n) { return this.hojas.find((h) => h.nombre === n) || null; }
  insertSheet(n) { const h = new Hoja(n, this); this.hojas.push(h); return h; }
  deleteSheet(h) { this.hojas = this.hojas.filter((x) => x !== h); }
  getSheets() { return this.hojas.slice(); }
  getSpreadsheetTimeZone() { return this.zona; }
  getActiveSheet() { return this.hojas[0]; }
  getId() { return 'libro-de-prueba'; }
}

/**
 * Crea un "proyecto de Apps Script" nuevo, con su propia hoja vacía.
 * @param {{ahora?: string|Date}} opciones  ahora = hora simulada del servidor
 */
function crearProyecto(opciones = {}) {
  let ahoraMs = opciones.ahora ? new Date(opciones.ahora).getTime() : Date.now();
  const RealDate = Date;
  class FechaSimulada extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(ahoraMs); }
    static now() { return ahoraMs; }
  }

  const ss = new LibroDeCalculo();
  const propiedades = {};
  const cache = {};
  const alertas = [];
  const respuestasPrompt = [];

  const ctx = {
    console, BigInt, JSON, Math, Number, String, Array, Object, Error, parseInt, parseFloat, isNaN,
    Date: FechaSimulada,
    SpreadsheetApp: {
      getActive: () => ss,
      flush: () => {},
      getUi: () => ({
        alert: (m) => { alertas.push(m); },
        prompt: () => {
          const texto = respuestasPrompt.shift() ?? '';
          return { getSelectedButton: () => 'OK', getResponseText: () => texto };
        },
        Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 'OK_CANCEL' },
        createMenu: () => encadenable(),
      }),
      newConditionalFormatRule: () => encadenable(),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in propiedades ? propiedades[k] : null),
        setProperty: (k, v) => { propiedades[k] = String(v); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        put: (k, v, seg) => { cache[k] = { v: String(v), vence: ahoraMs + (seg || 600) * 1000 }; },
        get: (k) => (cache[k] && cache[k].vence > ahoraMs ? cache[k].v : null),
        remove: (k) => { delete cache[k]; },
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }),
    },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      base64DecodeWebSafe: (s) => aFirmados(Buffer.from(s, 'base64url')),
      base64EncodeWebSafe: (s) => { // Apps Script devuelve base64url con relleno '='
        const e = Buffer.from(typeof s === 'string' ? s : aBuffer(s)).toString('base64url');
        return e + '='.repeat((4 - (e.length % 4)) % 4);
      },
      base64Decode: (s) => aFirmados(Buffer.from(s, 'base64')),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, datos) => aFirmados(crypto.createHash('sha256')
        .update(typeof datos === 'string' ? Buffer.from(datos, 'utf8') : aBuffer(datos)).digest()),
      newBlob: (bytes) => encadenable({ getDataAsString: () => aBuffer(bytes).toString('utf8') }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(RUTA_CODIGO, 'utf8'), ctx, { filename: 'Codigo.gs' });

  return {
    ss, ctx, alertas, propiedades,
    /** Ejecuta una función global de Codigo.gs (p. ej. prepararHojas) */
    ejecutar: (nombre, ...args) => ctx[nombre](...args),
    /** Llama a la API como lo hace la página: POST con JSON; devuelve el JSON de respuesta */
    api: (datos) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(datos) } }).getContent()),
    /** Cuerpo crudo (texto) -> texto de respuesta, para conectarlo al navegador */
    postCrudo: (texto) => ctx.doPost({ postData: { contents: texto } }).getContent(),
    responderPrompt: (t) => respuestasPrompt.push(t),
    fijarHora: (h) => { ahoraMs = new Date(h).getTime(); },
    avanzarMinutos: (m) => { ahoraMs += m * 60000; },
    hoja: (n) => ss.getSheetByName(n),
    /** Cambia un valor de la hoja Config */
    config: (clave, valor) => {
      const h = ss.getSheetByName('Config');
      const i = h.celdas.findIndex((f) => f && f[0] === clave);
      if (i === -1) h.appendRow([clave, valor]); else h.escribir(i + 1, 2, valor);
    },
  };
}

/**
 * Autenticador falso (como el sensor de huella de un celular), con Node crypto.
 * Produce exactamente lo que el navegador manda al servidor.
 */
function crearAutenticador(rpId) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credId = crypto.randomBytes(32).toString('base64url');
  return {
    credId,
    registro: () => ({
      credId, rpId,
      clave: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    }),
    firmar(reto, opciones = {}) {
      const cd = Buffer.from(JSON.stringify({
        type: opciones.tipo || 'webauthn.get', challenge: reto, origin: opciones.origin || 'https://' + rpId,
      }));
      const auth = Buffer.concat([
        crypto.createHash('sha256').update(opciones.rpId || rpId).digest(),
        Buffer.from([opciones.flags ?? 0x05]), Buffer.from([0, 0, 0, 7]),
      ]);
      const firma = crypto.sign('sha256', Buffer.concat([auth, crypto.createHash('sha256').update(cd).digest()]),
        opciones.clavePrivada || privateKey);
      return {
        credId: opciones.credId || credId,
        clientData: cd.toString('base64url'), authData: auth.toString('base64url'), firma: firma.toString('base64url'),
      };
    },
  };
}

module.exports = { crearProyecto, crearAutenticador, formatDate };
