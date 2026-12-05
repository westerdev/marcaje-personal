/**
 * Sistema de marcaje de personal — Backend (Google Apps Script + Google Sheets)
 *
 * Hojas que usa:
 *   Config     -> parámetros (horarios, ubicación de la oficina, claves)
 *   Empleados  -> lista de empleados, PIN y celular vinculado
 *   Marcas     -> cada marca registrada (no editar a mano)
 *   Reporte AAAA-MM -> se generan desde el menú "Marcaje"
 *
 * Todas las horas se toman del servidor (no del dispositivo), en la zona
 * horaria de la hoja de cálculo (Archivo > Configuración > Zona horaria).
 */

const HOJAS = { CONFIG: 'Config', EMPLEADOS: 'Empleados', MARCAS: 'Marcas' };

const TIPOS = ['ENTRADA', 'SALIDA_ALMUERZO', 'REGRESO_ALMUERZO', 'SALIDA'];
const NOMBRE_TIPO = {
  ENTRADA: 'Entrada',
  SALIDA_ALMUERZO: 'Salida a almuerzo',
  REGRESO_ALMUERZO: 'Regreso de almuerzo',
  SALIDA: 'Salida',
};

const CABECERAS = {
  Config: ['Clave', 'Valor', 'Descripción'],
  Empleados: ['ID', 'Nombre', 'PIN', 'Activo', 'HoraEntrada', 'HoraSalida', 'PermiteRemoto', 'TokenDispositivo', 'VinculadoEl',
    'HuellaId', 'HuellaClave'],
  Marcas: ['FechaHora', 'Fecha', 'Hora', 'EmpleadoID', 'Nombre', 'Tipo', 'Origen', 'Latitud', 'Longitud',
    'PrecisionM', 'DistanciaM', 'DentroZona', 'AtrasoMin', 'Foto', 'Observacion'],
};

// Columnas (base 0) de la hoja Empleados
const E = { ID: 0, NOMBRE: 1, PIN: 2, ACTIVO: 3, H_ENT: 4, H_SAL: 5, REMOTO: 6, TOKEN: 7, VINC: 8, HUELLA_ID: 9, HUELLA_CLAVE: 10 };

function configPorDefecto_() {
  return [
    ['EMPRESA', 'Mi Empresa', 'Nombre que aparece en la pantalla de marcaje'],
    ['HORA_ENTRADA', '08:00', 'Hora de entrada general (HH:mm). Se puede cambiar por empleado.'],
    ['HORA_SALIDA', '17:00', 'Hora de salida general (HH:mm). Se puede cambiar por empleado.'],
    ['MINUTOS_ALMUERZO', '60', 'Minutos de almuerzo que no cuentan como jornada'],
    ['TOLERANCIA_MIN', '10', 'Minutos de gracia antes de contar atraso'],
    ['DIAS_LABORALES', '1,2,3,4,5', 'Días laborales: 1=lunes ... 6=sábado, 7=domingo'],
    ['OFICINA_LAT', '', 'Latitud de la oficina (ej. 13.6929 en San Salvador). Clic derecho en Google Maps.'],
    ['OFICINA_LNG', '', 'Longitud de la oficina (ej. -89.2182)'],
    ['RADIO_METROS', '150', 'Distancia máxima a la oficina para marcar desde el celular'],
    ['BLOQUEAR_FUERA_ZONA', 'NO', 'SI = rechaza marcas fuera del radio. NO = las acepta pero las señala.'],
    ['EXIGIR_HUELLA', 'NO', 'SI = desde el celular solo se marca con huella (o rostro). NO = la huella es opcional.'],
    ['FOTO_KIOSCO', 'SI', 'SI = la tablet de la entrada toma una foto en cada marca'],
    ['CLAVE_KIOSCO', generarClave_(), 'Clave para configurar la tablet/PC de la entrada como kiosco'],
    ['CARPETA_ID', '', 'Carpeta de Drive para fotos y reportes (se llena sola)'],
  ];
}

/* ===================================================================== */
/*  Menú en la hoja de cálculo                                            */
/* ===================================================================== */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Marcaje')
    .addItem('1. Preparar hojas (primera vez)', 'prepararHojas')
    .addItem('Verificar empleados (PIN duplicados)', 'verificarEmpleadosMenu')
    .addSeparator()
    .addItem('Generar reporte mensual…', 'generarReporteMenu')
    .addItem('Exportar reporte abierto a PDF', 'exportarPdfMenu')
    .addItem('Exportar reporte abierto a Excel', 'exportarExcelMenu')
    .addSeparator()
    .addItem('Desvincular celular de un empleado…', 'desvincularMenu')
    .addToUi();
}

function prepararHojas() {
  const ss = SpreadsheetApp.getActive();

  Object.keys(CABECERAS).forEach(function (nombre) {
    let hoja = ss.getSheetByName(nombre);
    if (!hoja) hoja = ss.insertSheet(nombre);
    const cab = CABECERAS[nombre];
    hoja.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#e8eef7');
    hoja.setFrozenRows(1);
  });

  // Texto plano para que Sheets no convierta horas, fechas ni PIN con ceros a la izquierda
  ss.getSheetByName(HOJAS.CONFIG).getRange('B:B').setNumberFormat('@');
  const emp = ss.getSheetByName(HOJAS.EMPLEADOS);
  emp.getRange('A:C').setNumberFormat('@');
  emp.getRange('E:F').setNumberFormat('@');
  emp.getRange('H:K').setNumberFormat('@');
  const marcas = ss.getSheetByName(HOJAS.MARCAS);
  marcas.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  marcas.getRange('B:C').setNumberFormat('@');
  marcas.getRange('D:D').setNumberFormat('@');

  // Agrega solo las claves de configuración que falten
  const hojaCfg = ss.getSheetByName(HOJAS.CONFIG);
  const existentes = hojaCfg.getRange(1, 1, Math.max(hojaCfg.getLastRow(), 1), 1).getValues().map(function (r) { return r[0]; });
  configPorDefecto_().forEach(function (fila) {
    if (existentes.indexOf(fila[0]) === -1) hojaCfg.appendRow(fila);
  });
  hojaCfg.autoResizeColumns(1, 3);

  // Empleados de ejemplo si la hoja está vacía
  if (emp.getLastRow() < 2) {
    emp.getRange(2, 1, 2, 7).setValues([
      ['001', 'Empleado de Ejemplo', '123456', 'SI', '', '', 'NO'],
      ['002', 'Vendedor de Ejemplo', '654321', 'SI', '07:30', '16:30', 'SI'],
    ]);
  }

  const sobrante = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (sobrante && ss.getSheets().length > 1 && sobrante.getLastRow() === 0) ss.deleteSheet(sobrante);

  SpreadsheetApp.getUi().alert(
    'Listo.\n\n1) Complete la hoja Config (nombre de la empresa, horarios y ubicación de la oficina).\n' +
    '2) Cargue sus empleados en la hoja Empleados (PIN único de 4 a 6 dígitos).\n' +
    '3) Publique el script como aplicación web (vea el README).');
}

function verificarEmpleadosMenu() {
  const problemas = verificarEmpleados_();
  SpreadsheetApp.getUi().alert(problemas.length ? 'Revise:\n\n' + problemas.join('\n') : 'Todo en orden: no hay PIN ni ID duplicados.');
}

function verificarEmpleados_() {
  const filas = leerEmpleados_().filas;
  const problemas = [];
  const pins = {}, ids = {};
  filas.forEach(function (f, i) {
    const n = i + 2;
    if (!f[E.ID]) problemas.push('Fila ' + n + ': falta el ID');
    if (!/^\d{4,6}$/.test(f[E.PIN])) problemas.push('Fila ' + n + ': el PIN debe tener de 4 a 6 dígitos');
    if (f[E.PIN] && pins[f[E.PIN]]) problemas.push('Fila ' + n + ': PIN repetido con la fila ' + pins[f[E.PIN]]);
    if (f[E.ID] && ids[f[E.ID]]) problemas.push('Fila ' + n + ': ID repetido con la fila ' + ids[f[E.ID]]);
    pins[f[E.PIN]] = n;
    ids[f[E.ID]] = n;
  });
  return problemas;
}

function desvincularMenu() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Desvincular celular', 'ID del empleado (podrá vincular un celular nuevo):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const id = r.getResponseText().trim();
  const datos = leerEmpleados_();
  const i = datos.filas.findIndex(function (f) { return f[E.ID] === id; });
  if (i === -1) return ui.alert('No existe un empleado con ID ' + id);
  // Borra token, fecha y huella: el celular nuevo registra su propia huella
  datos.hoja.getRange(i + 2, E.TOKEN + 1, 1, 4).clearContent();
  ui.alert('Celular desvinculado para ' + datos.filas[i][E.NOMBRE] + '.');
}

/* ===================================================================== */
/*  API web (la usa la pantalla de marcaje)                               */
/* ===================================================================== */

function doGet() {
  return json_({ ok: true, servicio: 'marcaje', empresa: config_().EMPRESA });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Solicitud inválida' });
  }
  try {
    const acciones = {
      info: info_, verificarKiosco: verificarKiosco_, vincular: vincular_, estado: estado_, marcar: marcar_,
      registrarHuella: registrarHuella_,
    };
    const fn = acciones[req.accion];
    if (!fn) throw new ErrorUsuario('Acción desconocida');
    return json_(Object.assign({ ok: true }, fn(req)));
  } catch (err) {
    if (err instanceof ErrorUsuario) return json_({ ok: false, error: err.message });
    console.error(err);
    return json_({ ok: false, error: 'Error interno. Intente de nuevo o avise al administrador.' });
  }
}

function ErrorUsuario(mensaje) { this.message = mensaje; }

function info_() {
  const c = config_();
  return {
    empresa: c.EMPRESA,
    fotoKiosco: c.FOTO_KIOSCO === 'SI',
    zonaConfigurada: !!(c.OFICINA_LAT && c.OFICINA_LNG),
    tipos: TIPOS.map(function (t) { return { id: t, nombre: NOMBRE_TIPO[t] }; }),
  };
}

function verificarKiosco_(req) {
  if (!req.claveKiosco || req.claveKiosco !== config_().CLAVE_KIOSCO) throw new ErrorUsuario('Clave de kiosco incorrecta');
  return info_();
}

function vincular_(req) {
  const id = String(req.id || '').trim();
  const pin = String(req.pin || '').trim();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const datos = leerEmpleados_();
    const i = datos.filas.findIndex(function (f) { return f[E.ID] === id && f[E.PIN] === pin; });
    if (i === -1) throw new ErrorUsuario('ID o PIN incorrecto');
    const f = datos.filas[i];
    if (f[E.ACTIVO] !== 'SI') throw new ErrorUsuario('Empleado inactivo');
    if (f[E.TOKEN]) throw new ErrorUsuario('Ya tiene un celular vinculado. Pida al administrador que lo desvincule para usar uno nuevo.');
    const token = Utilities.getUuid() + '-' + Utilities.getUuid();
    datos.hoja.getRange(i + 2, E.TOKEN + 1, 1, 2).setValues([[token, ahora_().texto]]);
    return { token: token, nombre: f[E.NOMBRE] };
  } finally {
    lock.releaseLock();
  }
}

function estado_(req) {
  const emp = identificar_(req);
  const hoy = marcasDeHoy_(emp.id);
  const r = {
    nombre: emp.nombre,
    marcas: hoy.map(function (m) { return { tipo: m.tipo, nombre: NOMBRE_TIPO[m.tipo], hora: m.hora }; }),
    sugerido: siguienteTipo_(hoy),
  };
  if (req.origen === 'CELULAR') {
    r.huella = { registrada: !!emp.huellaClave, exigida: config_().EXIGIR_HUELLA === 'SI' };
    if (emp.huellaClave) {
      r.huella.credId = emp.huellaId;
      r.huella.reto = nuevoReto_(emp.id);
    }
  }
  return r;
}

function marcar_(req) {
  const tipo = req.tipo;
  if (TIPOS.indexOf(tipo) === -1) throw new ErrorUsuario('Tipo de marca inválido');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const emp = identificar_(req);
    const c = config_();
    const t = ahora_();
    const hoy = marcasDeHoy_(emp.id);
    const obs = [];

    // Huella: si el empleado la registró, es obligatoria en cada marca desde el celular
    let origen = req.origen;
    if (req.origen === 'CELULAR') {
      if (emp.huellaClave) {
        verificarHuella_(emp, req.huella);
        origen = 'CELULAR+HUELLA';
      } else if (c.EXIGIR_HUELLA === 'SI') {
        throw new ErrorUsuario('Debe activar la huella en este celular antes de marcar.');
      }
    }

    const repetida = hoy.find(function (m) { return m.tipo === tipo; });
    if (repetida) throw new ErrorUsuario('Ya registró "' + NOMBRE_TIPO[tipo] + '" hoy a las ' + repetida.hora);
    const fueraDeOrden = validarOrden_(hoy, tipo);
    if (fueraDeOrden) obs.push(fueraDeOrden);

    // Ubicación (obligatoria desde el celular)
    let lat = '', lng = '', prec = '', dist = '', dentro = '';
    if (req.origen === 'CELULAR') {
      if (typeof req.lat !== 'number' || typeof req.lng !== 'number') {
        throw new ErrorUsuario('Active la ubicación del celular para poder marcar');
      }
      lat = req.lat; lng = req.lng; prec = Math.round(req.precision || 0);
      if (c.OFICINA_LAT && c.OFICINA_LNG) {
        dist = Math.round(distanciaMetros_(lat, lng, parseFloat(c.OFICINA_LAT), parseFloat(c.OFICINA_LNG)));
        const radio = parseFloat(c.RADIO_METROS) || 150;
        dentro = dist <= radio ? 'SI' : 'NO';
        if (dentro === 'NO' && !emp.remoto) {
          if (c.BLOQUEAR_FUERA_ZONA === 'SI') {
            throw new ErrorUsuario('Está a ' + dist + ' m de la oficina. Debe estar a menos de ' + radio + ' m para marcar.');
          }
          obs.push('Fuera de zona');
        }
      }
    } else {
      dentro = 'KIOSCO';
    }

    // Atraso (solo en la entrada)
    let atraso = 0;
    if (tipo === 'ENTRADA') {
      const minutosTarde = t.minutosDelDia - aMinutos_(emp.horaEntrada || c.HORA_ENTRADA);
      if (minutosTarde > (parseInt(c.TOLERANCIA_MIN, 10) || 0)) atraso = minutosTarde;
    }

    let foto = '';
    if (req.foto && req.origen === 'KIOSCO') foto = guardarFoto_(req.foto, emp, t);

    SpreadsheetApp.getActive().getSheetByName(HOJAS.MARCAS).appendRow([
      // El apóstrofo obliga a Sheets a guardar texto: '001' no se convierte en 1
      t.fecha, "'" + t.dia, "'" + t.hora, "'" + emp.id, emp.nombre, tipo, origen,
      lat, lng, prec, dist, dentro, atraso, foto, obs.join('; '),
    ]);
    guardarMarcaDeHoy_(emp.id, t.dia, hoy.concat([{ tipo: tipo, hora: t.hora.substring(0, 5) }]));

    return {
      nombre: emp.nombre,
      tipo: tipo,
      tipoNombre: NOMBRE_TIPO[tipo],
      hora: t.hora.substring(0, 5),
      atraso: atraso,
      fueraDeZona: dentro === 'NO',
      observacion: obs.join('; '),
    };
  } finally {
    lock.releaseLock();
  }
}

/** Busca al empleado según el origen: kiosco (clave + PIN) o celular (token). */
function identificar_(req) {
  const filas = leerEmpleados_().filas;
  let f;
  if (req.origen === 'KIOSCO') {
    if (!req.claveKiosco || req.claveKiosco !== config_().CLAVE_KIOSCO) throw new ErrorUsuario('Kiosco no autorizado');
    const pin = String(req.pin || '').trim();
    const encontrados = filas.filter(function (x) { return x[E.PIN] === pin && pin !== ''; });
    if (encontrados.length > 1) throw new ErrorUsuario('PIN duplicado. Avise al administrador.');
    f = encontrados[0];
    if (!f) throw new ErrorUsuario('PIN incorrecto');
  } else if (req.origen === 'CELULAR') {
    const token = String(req.token || '');
    f = token ? filas.find(function (x) { return x[E.TOKEN] === token; }) : null;
    if (!f) throw new ErrorUsuario('Este celular ya no está vinculado. Vuelva a vincularlo o avise al administrador.');
  } else {
    throw new ErrorUsuario('Origen inválido');
  }
  if (f[E.ACTIVO] !== 'SI') throw new ErrorUsuario('Empleado inactivo');
  return {
    id: f[E.ID],
    nombre: f[E.NOMBRE],
    horaEntrada: f[E.H_ENT],
    horaSalida: f[E.H_SAL],
    remoto: f[E.REMOTO] === 'SI',
    huellaId: f[E.HUELLA_ID],
    huellaClave: f[E.HUELLA_CLAVE],
  };
}

function siguienteTipo_(hoy) {
  const hechos = hoy.map(function (m) { return m.tipo; });
  if (hechos.indexOf('SALIDA') !== -1) return null;
  if (hechos.indexOf('ENTRADA') === -1) return 'ENTRADA';
  if (hechos.indexOf('SALIDA_ALMUERZO') === -1) return 'SALIDA_ALMUERZO';
  if (hechos.indexOf('REGRESO_ALMUERZO') === -1) return 'REGRESO_ALMUERZO';
  return 'SALIDA';
}

/** No bloquea marcas fuera de orden (alguien pudo olvidar una), solo deja constancia. */
function validarOrden_(hoy, tipo) {
  const hechos = hoy.map(function (m) { return m.tipo; });
  if (hechos.indexOf('SALIDA') !== -1) return 'Marca posterior a la salida';
  if (tipo !== 'ENTRADA' && hechos.indexOf('ENTRADA') === -1) return 'Sin entrada previa';
  if (tipo === 'REGRESO_ALMUERZO' && hechos.indexOf('SALIDA_ALMUERZO') === -1) return 'Sin salida a almuerzo';
  if (tipo === 'SALIDA' && hechos.indexOf('SALIDA_ALMUERZO') !== -1 && hechos.indexOf('REGRESO_ALMUERZO') === -1) {
    return 'Sin regreso de almuerzo';
  }
  return '';
}

/* --- Marcas del día en caché (evita leer toda la hoja Marcas en cada marca) --- */

function marcasDeHoy_(id) {
  const raw = PropertiesService.getScriptProperties().getProperty('hoy_' + id);
  if (!raw) return [];
  const d = JSON.parse(raw);
  return d.fecha === ahora_().dia ? d.marcas : [];
}

function guardarMarcaDeHoy_(id, dia, marcas) {
  PropertiesService.getScriptProperties().setProperty('hoy_' + id, JSON.stringify({ fecha: dia, marcas: marcas }));
}

/* ===================================================================== */
/*  Huella en el celular (WebAuthn / passkeys)                            */
/*                                                                        */
/*  La huella nunca sale del teléfono. Al activarla, el teléfono crea un  */
/*  par de claves y nos entrega solo la pública. En cada marca firma un   */
/*  reto de un solo uso, y solo lo hace si el sensor reconoce al dueño.   */
/*  Aquí se comprueba esa firma (ECDSA P-256 con SHA-256).                */
/* ===================================================================== */

// Encabezado DER de una clave pública EC P-256 (SubjectPublicKeyInfo); le siguen 65 bytes 04|X|Y
const SPKI_P256 = '3059301306072a8648ce3d020106082a8648ce3d030107034200';
const MINUTOS_RETO = 10;

function registrarHuella_(req) {
  if (req.origen !== 'CELULAR') throw new ErrorUsuario('La huella solo se activa desde el celular');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const emp = identificar_(req);
    if (emp.huellaClave) {
      throw new ErrorUsuario('La huella ya está activa. Para cambiarla, pida al administrador que desvincule el celular.');
    }
    const credId = String(req.credId || '');
    const spki = bytesAHex_(b64aBytes_(req.clave || ''));
    const rp = String(req.rpId || '');
    if (!/^[A-Za-z0-9_-]{16,1400}$/.test(credId)) throw new ErrorUsuario('Datos de huella inválidos');
    if (spki.length !== 182 || spki.indexOf(SPKI_P256) !== 0) {
      throw new ErrorUsuario('Este celular usa un tipo de clave no compatible. Siga marcando como hasta ahora.');
    }
    if (!/^[a-z0-9.-]+$/i.test(rp)) throw new ErrorUsuario('Datos de huella inválidos');
    const punto = spki.substring(SPKI_P256.length + 2); // sin el 04 inicial
    const q = { x: BigInt('0x' + punto.substring(0, 64)), y: BigInt('0x' + punto.substring(64)) };
    if (!p256EnCurva_(q)) throw new ErrorUsuario('Datos de huella inválidos');
    const clave = JSON.stringify({ alg: 'ES256', rp: rp, x: punto.substring(0, 64), y: punto.substring(64) });
    const datos = leerEmpleados_();
    const i = datos.filas.findIndex(function (f) { return f[E.ID] === emp.id; });
    datos.hoja.getRange(i + 2, E.HUELLA_ID + 1, 1, 2).setValues([[credId, clave]]);
    return { nombre: emp.nombre };
  } finally {
    lock.releaseLock();
  }
}

function nuevoReto_(empleadoId) {
  const reto = Utilities.base64EncodeWebSafe(Utilities.getUuid() + Utilities.getUuid()).replace(/=+$/, '');
  CacheService.getScriptCache().put('reto_' + reto, empleadoId, MINUTOS_RETO * 60);
  return reto;
}

/** Lanza ErrorUsuario si la firma de la huella no es válida para este empleado. */
function verificarHuella_(emp, h) {
  if (!h || !h.clientData || !h.authData || !h.firma) {
    throw new ErrorUsuario('Falta la verificación con huella. Actualice la página e intente de nuevo.');
  }
  if (h.credId !== emp.huellaId) throw new ErrorUsuario('La huella no corresponde a este celular');
  const clave = JSON.parse(emp.huellaClave);

  const clientDataBytes = b64aBytes_(h.clientData);
  const cd = JSON.parse(Utilities.newBlob(clientDataBytes).getDataAsString('UTF-8'));
  if (cd.type !== 'webauthn.get') throw new ErrorUsuario('Verificación de huella inválida');

  // Reto de un solo uso, emitido para este mismo empleado
  const cache = CacheService.getScriptCache();
  const dueno = cache.get('reto_' + cd.challenge);
  if (!dueno || dueno !== emp.id) throw new ErrorUsuario('La verificación venció. Toque de nuevo el botón para marcar.');
  cache.remove('reto_' + cd.challenge);

  // La página que pidió la huella debe ser la misma donde se activó
  const host = String(cd.origin || '').replace(/^https?:\/\//, '').replace(/:\d+$/, '');
  const seguro = /^https:\/\//.test(cd.origin) || host === 'localhost';
  if (!seguro || host !== clave.rp) throw new ErrorUsuario('Verificación de huella desde un sitio no autorizado');

  const auth = b64aBytes_(h.authData);
  if (auth.length < 37) throw new ErrorUsuario('Verificación de huella inválida');
  const rpHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clave.rp, Utilities.Charset.UTF_8);
  if (bytesAHex_(auth.slice(0, 32)) !== bytesAHex_(rpHash)) throw new ErrorUsuario('Verificación de huella inválida');
  const flags = auth[32] & 0xff;
  // 0x01 = el usuario tocó el sensor, 0x04 = el teléfono verificó su identidad (huella, rostro o bloqueo)
  if ((flags & 0x05) !== 0x05) throw new ErrorUsuario('El celular no confirmó su huella. Intente de nuevo.');

  // Mensaje firmado: authenticatorData || SHA-256(clientDataJSON)
  const mensaje = auth.concat(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clientDataBytes));
  const hash = BigInt('0x' + bytesAHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, mensaje)));
  const firma = derAFirma_(b64aBytes_(h.firma));
  const q = { x: BigInt('0x' + clave.x), y: BigInt('0x' + clave.y) };
  if (!firma || !p256Verificar_(q, hash, firma.r, firma.s)) throw new ErrorUsuario('La huella no se pudo verificar');
}

/** base64 o base64url (con o sin relleno) -> arreglo de bytes. */
function b64aBytes_(s) {
  s = String(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  while (s.length % 4) s += '=';
  return Utilities.base64DecodeWebSafe(s);
}

function bytesAHex_(bytes) {
  let h = '';
  for (let i = 0; i < bytes.length; i++) h += ((bytes[i] & 0xff) + 0x100).toString(16).substring(1);
  return h;
}

/** Firma DER (SEQUENCE { INTEGER r, INTEGER s }) -> { r, s } como BigInt. */
function derAFirma_(b) {
  b = b.map(function (x) { return x & 0xff; });
  if (b[0] !== 0x30 || b[2] !== 0x02) return null;
  const lr = b[3];
  if (b[4 + lr] !== 0x02) return null;
  const ls = b[5 + lr];
  if (6 + lr + ls !== b.length) return null;
  return {
    r: BigInt('0x' + bytesAHex_(b.slice(4, 4 + lr))),
    s: BigInt('0x' + bytesAHex_(b.slice(6 + lr, 6 + lr + ls))),
  };
}

/* --- Curva P-256 (NIST secp256r1) con BigInt --- */

const P256 = {
  p: BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
  n: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  b: BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
  gx: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  gy: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
};

function modP_(a, m) { const r = a % m; return r < 0n ? r + m : r; }

function invMod_(a, m) {
  let r0 = m, r1 = modP_(a, m), t0 = 0n, t1 = 1n;
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return modP_(t0, m);
}

function p256EnCurva_(q) {
  const p = P256.p;
  if (q.x < 0n || q.x >= p || q.y < 0n || q.y >= p) return false;
  return modP_(q.y * q.y - (q.x * q.x * q.x - 3n * q.x + P256.b), p) === 0n;
}

// Puntos en coordenadas jacobianas [X, Y, Z]; null = punto al infinito
function p256Doblar_(P) {
  if (!P) return null;
  const p = P256.p, X = P[0], Y = P[1], Z = P[2];
  if (Y === 0n) return null;
  const delta = Z * Z % p, gamma = Y * Y % p, beta = X * gamma % p;
  const alfa = 3n * ((X - delta) * (X + delta) % p) % p;
  const X3 = modP_(alfa * alfa - 8n * beta, p);
  const Z3 = modP_((Y + Z) * (Y + Z) - gamma - delta, p);
  const Y3 = modP_(alfa * (4n * beta - X3) - 8n * (gamma * gamma % p), p);
  return [X3, Y3, Z3];
}

function p256Sumar_(P, Q) {
  if (!P) return Q;
  if (!Q) return P;
  const p = P256.p;
  const z1z1 = P[2] * P[2] % p, z2z2 = Q[2] * Q[2] % p;
  const u1 = P[0] * z2z2 % p, u2 = Q[0] * z1z1 % p;
  const s1 = P[1] * Q[2] % p * z2z2 % p, s2 = Q[1] * P[2] % p * z1z1 % p;
  if (u1 === u2) return s1 === s2 ? p256Doblar_(P) : null;
  const h = modP_(u2 - u1, p), i = 4n * h * h % p, j = h * i % p;
  const r = modP_(2n * (s2 - s1), p), v = u1 * i % p;
  const X3 = modP_(r * r - j - 2n * v, p);
  const Y3 = modP_(r * (v - X3) - 2n * s1 * j, p);
  const Z3 = modP_(((P[2] + Q[2]) * (P[2] + Q[2]) - z1z1 - z2z2) % p * h, p);
  return [X3, Y3, Z3];
}

/** Verificación ECDSA: (u1·G + u2·Q).x mod n === r */
function p256Verificar_(q, hash, r, s) {
  const n = P256.n, p = P256.p;
  if (r <= 0n || r >= n || s <= 0n || s >= n || !p256EnCurva_(q)) return false;
  const w = invMod_(s, n);
  const u1 = modP_(hash, n) * w % n, u2 = r * w % n;
  const G = [P256.gx, P256.gy, 1n], Q = [q.x, q.y, 1n], GQ = p256Sumar_(G, Q);
  let R = null;
  for (let bit = 255; bit >= 0; bit--) { // truco de Shamir: una sola pasada para ambas multiplicaciones
    R = p256Doblar_(R);
    const a = (u1 >> BigInt(bit)) & 1n, b = (u2 >> BigInt(bit)) & 1n;
    if (a && b) R = p256Sumar_(R, GQ);
    else if (a) R = p256Sumar_(R, G);
    else if (b) R = p256Sumar_(R, Q);
  }
  if (!R) return false;
  const zi = invMod_(R[2], p);
  const x = R[0] * (zi * zi % p) % p;
  return x % n === r;
}

/* ===================================================================== */
/*  Reportes                                                              */
/* ===================================================================== */

function generarReporteMenu() {
  const ui = SpreadsheetApp.getUi();
  const sugerido = Utilities.formatDate(new Date(), zonaHoraria_(), 'yyyy-MM');
  const r = ui.prompt('Reporte mensual', 'Mes a reportar (AAAA-MM). Ejemplo: ' + sugerido, ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const mes = r.getResponseText().trim() || sugerido;
  if (!/^\d{4}-\d{2}$/.test(mes)) return ui.alert('Formato inválido. Use AAAA-MM, por ejemplo ' + sugerido);
  const hoja = generarReporte(mes);
  hoja.activate();
}

/**
 * Crea (o reemplaza) la hoja "Reporte AAAA-MM" con un resumen por empleado
 * y el detalle diario: horas trabajadas, atrasos, horas extra y ausencias.
 */
function generarReporte(mes) {
  const ss = SpreadsheetApp.getActive();
  const c = config_();
  const tz = zonaHoraria_();
  const diasLaborales = String(c.DIAS_LABORALES || '1,2,3,4,5').split(',').map(function (x) { return parseInt(x, 10); });
  const almuerzo = parseInt(c.MINUTOS_ALMUERZO, 10) || 0;

  // Agrupa marcas por empleado y día
  const hojaMarcas = ss.getSheetByName(HOJAS.MARCAS);
  const valores = hojaMarcas.getLastRow() > 1
    ? hojaMarcas.getRange(2, 1, hojaMarcas.getLastRow() - 1, CABECERAS.Marcas.length).getValues() : [];
  const porDia = {};
  valores.forEach(function (r) {
    const dia = r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1]);
    if (dia.indexOf(mes) !== 0) return;
    const clave = normalizarId_(r[3]) + '|' + dia;
    const d = porDia[clave] || (porDia[clave] = { marcas: {}, atraso: 0, fueraZona: false, obs: [] });
    if (!d.marcas[r[5]]) d.marcas[r[5]] = { fecha: r[0], hora: Utilities.formatDate(new Date(r[0]), tz, 'HH:mm') };
    if (r[5] === 'ENTRADA') d.atraso = Number(r[12]) || 0;
    if (r[11] === 'NO') d.fueraZona = true;
  });

  // Días del mes hasta hoy
  const partes = mes.split('-').map(Number);
  const hoyTxt = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dias = [];
  const diasEnMes = new Date(Date.UTC(partes[0], partes[1], 0)).getUTCDate();
  for (let n = 1; n <= diasEnMes; n++) {
    // Mediodía UTC: cae en el mismo día calendario en cualquier zona de América
    const d = new Date(Date.UTC(partes[0], partes[1] - 1, n, 12));
    const txt = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    if (txt > hoyTxt) break;
    const diaSemana = Number(Utilities.formatDate(d, tz, 'u')); // 1=lunes ... 7=domingo
    dias.push({ txt: txt, diaSemana: diaSemana, laboral: diasLaborales.indexOf(diaSemana) !== -1 });
  }
  const nombresDia = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  const empleados = leerEmpleados_().filas.filter(function (f) { return f[E.ID]; });
  const detalle = [];
  const resumen = [];

  empleados.forEach(function (f) {
    const entradaEsperada = aMinutos_(f[E.H_ENT] || c.HORA_ENTRADA);
    const salidaEsperada = aMinutos_(f[E.H_SAL] || c.HORA_SALIDA);
    const jornada = Math.max(0, salidaEsperada - entradaEsperada - almuerzo);
    const tot = { trabajados: 0, ausencias: 0, atrasos: 0, minAtraso: 0, minutos: 0, extra: 0, incompletos: 0, fueraZona: 0 };

    dias.forEach(function (dia) {
      const d = porDia[normalizarId_(f[E.ID]) + '|' + dia.txt];
      if (!d) {
        if (dia.laboral && f[E.ACTIVO] === 'SI') {
          tot.ausencias++;
          detalle.push([f[E.ID], f[E.NOMBRE], dia.txt, nombresDia[dia.diaSemana], '', '', '', '', 0, 0, 0, 'Ausente']);
        }
        return;
      }
      const m = d.marcas;
      const hora = function (t) { return m[t] ? m[t].hora : ''; };
      let minutos = 0;
      let estado = 'Completo';
      if (m.ENTRADA && m.SALIDA) {
        minutos = diffMin_(m.ENTRADA.fecha, m.SALIDA.fecha);
        if (m.SALIDA_ALMUERZO && m.REGRESO_ALMUERZO) minutos -= diffMin_(m.SALIDA_ALMUERZO.fecha, m.REGRESO_ALMUERZO.fecha);
        else if (m.SALIDA_ALMUERZO || m.REGRESO_ALMUERZO) estado = 'Almuerzo incompleto';
      } else {
        estado = 'Incompleto';
        tot.incompletos++;
      }
      minutos = Math.max(0, minutos);
      const esperado = dia.laboral ? jornada : 0;
      const extra = minutos > esperado ? minutos - esperado : 0;
      if (d.fueraZona) { estado += ' (fuera de zona)'; tot.fueraZona++; }

      tot.trabajados++;
      tot.minutos += minutos;
      tot.extra += extra;
      if (d.atraso > 0) { tot.atrasos++; tot.minAtraso += d.atraso; }

      detalle.push([f[E.ID], f[E.NOMBRE], dia.txt, nombresDia[dia.diaSemana],
        hora('ENTRADA'), hora('SALIDA_ALMUERZO'), hora('REGRESO_ALMUERZO'), hora('SALIDA'),
        redondear_(minutos / 60), d.atraso, redondear_(extra / 60), estado]);
    });

    resumen.push([f[E.ID], f[E.NOMBRE], tot.trabajados, tot.ausencias, tot.atrasos, tot.minAtraso,
      redondear_(tot.minutos / 60), redondear_(tot.extra / 60), tot.incompletos, tot.fueraZona]);
  });

  // Escribe la hoja
  const nombreHoja = 'Reporte ' + mes;
  let hoja = ss.getSheetByName(nombreHoja);
  if (hoja) hoja.clear(); else hoja = ss.insertSheet(nombreHoja);

  hoja.getRange(1, 1).setValue(c.EMPRESA + ' — Reporte de asistencia ' + mes).setFontSize(14).setFontWeight('bold');
  hoja.getRange(2, 1).setValue('Generado: ' + ahora_().texto).setFontColor('#666666');

  let fila = 4;
  hoja.getRange(fila, 1).setValue('RESUMEN POR EMPLEADO').setFontWeight('bold');
  fila++;
  const cabResumen = ['ID', 'Nombre', 'Días trabajados', 'Ausencias', 'Atrasos', 'Min. de atraso',
    'Horas trabajadas', 'Horas extra', 'Días incompletos', 'Marcas fuera de zona'];
  escribirTabla_(hoja, fila, cabResumen, resumen);
  fila += resumen.length + 3;

  hoja.getRange(fila, 1).setValue('DETALLE DIARIO').setFontWeight('bold');
  fila++;
  const cabDetalle = ['ID', 'Nombre', 'Fecha', 'Día', 'Entrada', 'Salida almuerzo', 'Regreso almuerzo',
    'Salida', 'Horas trabajadas', 'Min. de atraso', 'Horas extra', 'Estado'];
  escribirTabla_(hoja, fila, cabDetalle, detalle);

  // Resalta ausencias, incompletos y atrasos
  if (detalle.length) {
    const primera = fila + 1;
    const rango = hoja.getRange(primera, 1, detalle.length, cabDetalle.length);
    // Columna L = Estado, columna J = Min. de atraso
    hoja.setConditionalFormatRules([
      SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$L' + primera + '="Ausente"')
        .setBackground('#fde2e1').setRanges([rango]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=ISNUMBER(SEARCH("incompleto",$L' + primera + '))')
        .setBackground('#fff4ce').setRanges([rango]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0)
        .setFontColor('#b3261e').setBold(true).setRanges([hoja.getRange(primera, 10, detalle.length, 1)]).build(),
    ]);
  }

  hoja.autoResizeColumns(1, cabDetalle.length);
  return hoja;
}

function escribirTabla_(hoja, fila, cabecera, datos) {
  hoja.getRange(fila, 1, 1, cabecera.length).setValues([cabecera]).setFontWeight('bold').setBackground('#e8eef7');
  if (datos.length) hoja.getRange(fila + 1, 1, datos.length, cabecera.length).setValues(datos);
}

/* --- Exportar --- */

function exportarPdfMenu() { exportar_('pdf'); }
function exportarExcelMenu() { exportar_('xlsx'); }

function exportar_(formato) {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActive();
  const hoja = ss.getActiveSheet();
  if (hoja.getName().indexOf('Reporte ') !== 0) {
    return ui.alert('Abra primero una hoja "Reporte AAAA-MM" (o genérela desde el menú Marcaje).');
  }
  let blob;
  if (formato === 'pdf') {
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf&gid=' + hoja.getSheetId() +
      '&size=letter&portrait=false&fitw=true&gridlines=false&sheetnames=false&printtitle=false&pagenum=CENTER';
    blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
  } else {
    // Copia solo el reporte a un archivo temporal para no exportar los PIN de la hoja Empleados
    const temporal = SpreadsheetApp.create('tmp-' + hoja.getName());
    hoja.copyTo(temporal).setName(hoja.getName());
    temporal.deleteSheet(temporal.getSheets()[0]);
    SpreadsheetApp.flush();
    const url = 'https://docs.google.com/spreadsheets/d/' + temporal.getId() + '/export?format=xlsx';
    blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
    DriveApp.getFileById(temporal.getId()).setTrashed(true);
  }
  const archivo = carpeta_('Reportes').createFile(blob.setName(hoja.getName() + '.' + formato));
  const html = HtmlService.createHtmlOutput(
    '<p style="font-family:sans-serif">Archivo guardado en Drive:</p>' +
    '<p style="font-family:sans-serif"><a href="' + archivo.getUrl() + '" target="_blank">' + archivo.getName() + '</a></p>'
  ).setWidth(360).setHeight(120);
  ui.showModalDialog(html, 'Exportación lista');
}

/* ===================================================================== */
/*  Utilidades                                                            */
/* ===================================================================== */

function config_() {
  const hoja = SpreadsheetApp.getActive().getSheetByName(HOJAS.CONFIG);
  if (!hoja) throw new ErrorUsuario('El sistema no está preparado. Ejecute "Marcaje > Preparar hojas".');
  const c = {};
  hoja.getDataRange().getDisplayValues().slice(1).forEach(function (r) { if (r[0]) c[r[0]] = String(r[1]).trim(); });
  return c;
}

function leerEmpleados_() {
  const hoja = SpreadsheetApp.getActive().getSheetByName(HOJAS.EMPLEADOS);
  const filas = hoja.getLastRow() > 1
    ? hoja.getRange(2, 1, hoja.getLastRow() - 1, CABECERAS.Empleados.length).getDisplayValues()
      .map(function (r) {
        return r.map(function (v, i) { return i === E.ACTIVO || i === E.REMOTO ? String(v).trim().toUpperCase() : String(v).trim(); });
      })
    : [];
  return { hoja: hoja, filas: filas };
}

/** Zona horaria de la hoja de cálculo (Archivo > Configuración). Ej.: America/El_Salvador */
function zonaHoraria_() {
  return SpreadsheetApp.getActive().getSpreadsheetTimeZone();
}

function ahora_() {
  const d = new Date();
  const tz = zonaHoraria_();
  const hora = Utilities.formatDate(d, tz, 'HH:mm:ss');
  return {
    fecha: d,
    dia: Utilities.formatDate(d, tz, 'yyyy-MM-dd'),
    hora: hora,
    texto: Utilities.formatDate(d, tz, 'yyyy-MM-dd HH:mm'),
    minutosDelDia: aMinutos_(hora),
  };
}

/** '001', 1 y '1' son el mismo empleado (Sheets a veces quita los ceros a la izquierda). */
function normalizarId_(id) {
  return String(id).trim().replace(/^'/, '').replace(/^0+(?=.)/, '');
}

function aMinutos_(hhmm) {
  const p = String(hhmm || '00:00').split(':');
  return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
}

function diffMin_(a, b) { return Math.round((new Date(b) - new Date(a)) / 60000); }

function redondear_(n) { return Math.round(n * 100) / 100; }

function distanciaMetros_(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const rad = function (g) { return g * Math.PI / 180; };
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function guardarFoto_(dataUrl, emp, t) {
  const m = String(dataUrl).match(/^data:image\/jpeg;base64,(.+)$/);
  if (!m || m[1].length > 400000) return '';
  const blob = Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/jpeg',
    t.dia + '_' + t.hora.replace(/:/g, '') + '_' + emp.id + '.jpg');
  return carpeta_('Fotos/' + t.dia.substring(0, 7)).createFile(blob).getUrl();
}

/** Carpeta "Marcaje - <nombre>" dentro de la carpeta principal del sistema. Acepta subrutas "A/B". */
function carpeta_(ruta) {
  const hojaCfg = SpreadsheetApp.getActive().getSheetByName(HOJAS.CONFIG);
  const c = config_();
  let raiz;
  try { raiz = c.CARPETA_ID ? DriveApp.getFolderById(c.CARPETA_ID) : null; } catch (e) { raiz = null; }
  if (!raiz) {
    raiz = DriveApp.createFolder('Marcaje de personal');
    const filas = hojaCfg.getDataRange().getValues();
    const i = filas.findIndex(function (r) { return r[0] === 'CARPETA_ID'; });
    if (i !== -1) hojaCfg.getRange(i + 1, 2).setValue(raiz.getId());
  }
  return ruta.split('/').reduce(function (padre, nombre) {
    const it = padre.getFoldersByName(nombre);
    return it.hasNext() ? it.next() : padre.createFolder(nombre);
  }, raiz);
}

function generarClave_() {
  return Utilities.getUuid().replace(/-/g, '').substring(0, 12).toUpperCase();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
