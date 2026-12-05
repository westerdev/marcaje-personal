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
  Empleados: ['ID', 'Nombre', 'PIN', 'Activo', 'HoraEntrada', 'HoraSalida', 'PermiteRemoto', 'TokenDispositivo', 'VinculadoEl'],
  Marcas: ['FechaHora', 'Fecha', 'Hora', 'EmpleadoID', 'Nombre', 'Tipo', 'Origen', 'Latitud', 'Longitud',
    'PrecisionM', 'DistanciaM', 'DentroZona', 'AtrasoMin', 'Foto', 'Observacion'],
};

// Columnas (base 0) de la hoja Empleados
const E = { ID: 0, NOMBRE: 1, PIN: 2, ACTIVO: 3, H_ENT: 4, H_SAL: 5, REMOTO: 6, TOKEN: 7, VINC: 8 };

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
  datos.hoja.getRange(i + 2, E.TOKEN + 1, 1, 2).clearContent();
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
    const acciones = { info: info_, verificarKiosco: verificarKiosco_, vincular: vincular_, estado: estado_, marcar: marcar_ };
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
  return {
    nombre: emp.nombre,
    marcas: hoy.map(function (m) { return { tipo: m.tipo, nombre: NOMBRE_TIPO[m.tipo], hora: m.hora }; }),
    sugerido: siguienteTipo_(hoy),
  };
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
      t.fecha, "'" + t.dia, "'" + t.hora, "'" + emp.id, emp.nombre, tipo, req.origen,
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
