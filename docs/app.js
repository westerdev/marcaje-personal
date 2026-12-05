/* Marcaje de personal — pantalla para celular y kiosco */
(function () {
  'use strict';

  const API = window.MARCAJE_API;
  const LS = {
    modo: 'marcaje.modo',          // 'CELULAR' | 'KIOSCO'
    token: 'marcaje.token',
    nombre: 'marcaje.nombre',
    clave: 'marcaje.claveKiosco',
    info: 'marcaje.info',
  };
  const ICONO_TIPO = { ENTRADA: '🟢', SALIDA_ALMUERZO: '🍽️', REGRESO_ALMUERZO: '↩️', SALIDA: '🔴' };
  const TIPOS_POR_DEFECTO = [
    { id: 'ENTRADA', nombre: 'Entrada' },
    { id: 'SALIDA_ALMUERZO', nombre: 'Salida a almuerzo' },
    { id: 'REGRESO_ALMUERZO', nombre: 'Regreso de almuerzo' },
    { id: 'SALIDA', nombre: 'Salida' },
  ];

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let info = leerJSON(LS.info) || { empresa: 'Marcaje de personal', tipos: TIPOS_POR_DEFECTO, fotoKiosco: false };
  let ocupado = false;

  /* ---------------- Utilidades ---------------- */

  function leerJSON(clave) {
    try { return JSON.parse(localStorage.getItem(clave)); } catch (e) { return null; }
  }

  async function api(accion, datos) {
    if (!API || API.indexOf('PEGAR_AQUI') !== -1) throw new Error('Falta configurar la URL del servidor en config.js');
    let r;
    try {
      // text/plain evita la verificación CORS previa que Apps Script no admite
      r = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ accion: accion }, datos || {})),
      });
    } catch (e) {
      throw new Error('Sin conexión con el servidor. Revise el internet e intente de nuevo.');
    }
    const j = await r.json().catch(() => ({ ok: false, error: 'Respuesta inválida del servidor' }));
    if (!j.ok) throw new Error(j.error || 'Error desconocido');
    return j;
  }

  function mostrar(id) {
    $$('.vista').forEach((v) => { v.hidden = v.id !== id; });
    $('#btn-ajustes').hidden = !localStorage.getItem(LS.modo);
  }

  function aviso(tipo, titulo, texto, autoCerrarMs) {
    const iconos = { ok: '✅', alerta: '⚠️', error: '❌' };
    $('#aviso-icono').textContent = iconos[tipo] || '';
    $('#aviso-titulo').textContent = titulo;
    $('#aviso-texto').textContent = texto || '';
    $('#aviso').className = 'aviso ' + tipo;
    $('#aviso').hidden = false;
    clearTimeout(aviso.t);
    if (autoCerrarMs) aviso.t = setTimeout(cerrarAviso, autoCerrarMs);
  }
  function cerrarAviso() { $('#aviso').hidden = true; }

  function ponerEmpresa() {
    $('#empresa').textContent = info.empresa || 'Marcaje de personal';
    document.title = 'Marcaje · ' + (info.empresa || '');
  }

  function iniciarReloj() {
    const tick = () => {
      const d = new Date();
      const hora = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
      const f = d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
      const fecha = f.charAt(0).toUpperCase() + f.slice(1);
      $$('[data-reloj]').forEach((el) => { el.textContent = hora; });
      $$('[data-fecha]').forEach((el) => { el.textContent = fecha; });
    };
    tick();
    setInterval(tick, 1000);
  }

  function ubicacion() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Este navegador no permite obtener la ubicación.'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(p.coords),
        (e) => reject(new Error(e.code === 1
          ? 'Permiso de ubicación denegado. Actívelo en los ajustes del navegador para este sitio.'
          : 'No se pudo obtener la ubicación. Salga a un lugar abierto o intente de nuevo.')),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  }

  /** Dibuja los botones de marca; resalta el sugerido. */
  function dibujarBotones(contenedor, sugerido, hechos, alPulsar) {
    contenedor.innerHTML = '';
    (info.tipos || TIPOS_POR_DEFECTO).forEach((t) => {
      const b = document.createElement('button');
      b.className = 'marca' + (t.id === sugerido ? ' sugerido' : '');
      b.dataset.tipo = t.id;
      const yaHecho = hechos.indexOf(t.id) !== -1;
      b.disabled = yaHecho;
      b.innerHTML = '<span class="ico"></span><span class="txt"></span>';
      b.querySelector('.ico').textContent = yaHecho ? '✔' : ICONO_TIPO[t.id];
      b.querySelector('.txt').textContent = t.nombre;
      b.addEventListener('click', () => alPulsar(t.id));
      contenedor.appendChild(b);
    });
  }

  function mensajeResultado(r) {
    const partes = [r.tipoNombre + ' registrada a las ' + r.hora + '.'];
    if (r.atraso > 0) partes.push('Llegada tarde: ' + r.atraso + ' min.');
    if (r.fueraDeZona) partes.push('Marcada fuera de la zona de la oficina.');
    if (r.observacion && !r.fueraDeZona) partes.push(r.observacion + '.');
    return partes.join(' ');
  }

  /* ---------------- Modo celular ---------------- */

  async function cargarCelular() {
    mostrar('vista-celular');
    $('#cel-nombre').textContent = localStorage.getItem(LS.nombre) || '';
    $('#cel-botones').innerHTML = '<p class="tenue centro">Consultando…</p>';
    try {
      const e = await api('estado', { origen: 'CELULAR', token: localStorage.getItem(LS.token) });
      $('#cel-nombre').textContent = e.nombre;
      localStorage.setItem(LS.nombre, e.nombre);
      dibujarBotones($('#cel-botones'), e.sugerido, e.marcas.map((m) => m.tipo), marcarCelular);
      const ul = $('#cel-marcas');
      ul.innerHTML = '';
      if (!e.marcas.length) ul.innerHTML = '<li class="tenue">Todavía no hay marcas hoy.</li>';
      e.marcas.forEach((m) => {
        const li = document.createElement('li');
        li.textContent = m.hora + ' — ' + m.nombre;
        ul.appendChild(li);
      });
    } catch (err) {
      $('#cel-botones').innerHTML = '';
      aviso('error', 'No se pudo consultar', err.message);
    }
  }

  async function marcarCelular(tipo) {
    if (ocupado) return;
    ocupado = true;
    aviso('alerta', 'Obteniendo ubicación…', 'Espere unos segundos.');
    $('#aviso-cerrar').hidden = true;
    try {
      const c = await ubicacion();
      $('#aviso-titulo').textContent = 'Registrando…';
      const r = await api('marcar', {
        origen: 'CELULAR', token: localStorage.getItem(LS.token), tipo: tipo,
        lat: c.latitude, lng: c.longitude, precision: c.accuracy,
      });
      aviso(r.atraso > 0 || r.fueraDeZona ? 'alerta' : 'ok', '¡Listo, ' + r.nombre.split(' ')[0] + '!', mensajeResultado(r));
      cargarCelular();
    } catch (err) {
      aviso('error', 'No se registró la marca', err.message);
    } finally {
      $('#aviso-cerrar').hidden = false;
      ocupado = false;
    }
  }

  /* ---------------- Modo kiosco ---------------- */

  let pin = '';
  let pinActual = '';
  let temporizador = null;

  function dibujarPin() {
    $('#kio-pin').textContent = pin ? '•'.repeat(pin.length) : ' ';
  }

  function reiniciarKiosco() {
    clearTimeout(temporizador);
    pin = '';
    pinActual = '';
    dibujarPin();
    $('#kio-teclado').hidden = false;
    $('#kio-empleado').hidden = true;
  }

  async function iniciarCamara() {
    const video = $('#camara');
    if (!info.fotoKiosco || !navigator.mediaDevices) return;
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } }, audio: false,
      });
      video.hidden = false;
    } catch (e) {
      video.hidden = true; // sin cámara: se marca igual, sin foto
    }
  }

  function tomarFoto() {
    const video = $('#camara');
    if (video.hidden || !video.videoWidth) return null;
    const lienzo = $('#lienzo');
    lienzo.getContext('2d').drawImage(video, 0, 0, lienzo.width, lienzo.height);
    return lienzo.toDataURL('image/jpeg', 0.6);
  }

  async function teclaKiosco(tecla) {
    if (ocupado) return;
    if (tecla === 'borrar') pin = pin.slice(0, -1);
    else if (tecla === 'ok') return consultarPin();
    else if (pin.length < 6) pin += tecla;
    dibujarPin();
  }

  async function consultarPin() {
    if (pin.length < 4) return;
    ocupado = true;
    try {
      const e = await api('estado', { origen: 'KIOSCO', claveKiosco: localStorage.getItem(LS.clave), pin: pin });
      pinActual = pin;
      $('#kio-nombre').textContent = e.nombre;
      dibujarBotones($('#kio-botones'), e.sugerido, e.marcas.map((m) => m.tipo), marcarKiosco);
      $('#kio-teclado').hidden = true;
      $('#kio-empleado').hidden = false;
      temporizador = setTimeout(reiniciarKiosco, 20000);
    } catch (err) {
      aviso('error', 'No se pudo continuar', err.message, 4000);
      pin = '';
      dibujarPin();
    } finally {
      ocupado = false;
    }
  }

  async function marcarKiosco(tipo) {
    if (ocupado) return;
    ocupado = true;
    clearTimeout(temporizador);
    try {
      const r = await api('marcar', {
        origen: 'KIOSCO', claveKiosco: localStorage.getItem(LS.clave), pin: pinActual, tipo: tipo,
        foto: info.fotoKiosco ? tomarFoto() : null,
      });
      aviso(r.atraso > 0 ? 'alerta' : 'ok', '¡Listo, ' + r.nombre.split(' ')[0] + '!', mensajeResultado(r), 3500);
    } catch (err) {
      aviso('error', 'No se registró la marca', err.message, 5000);
    } finally {
      ocupado = false;
      reiniciarKiosco();
    }
  }

  function cargarKiosco() {
    mostrar('vista-kiosco');
    reiniciarKiosco();
    iniciarCamara();
  }

  /* ---------------- Configuración del dispositivo ---------------- */

  async function vincular(ev) {
    ev.preventDefault();
    const f = ev.target;
    const boton = f.querySelector('[type=submit]');
    boton.disabled = true;
    try {
      const r = await api('vincular', { id: f.elements.empleado.value.trim(), pin: f.elements.pin.value.trim() });
      localStorage.setItem(LS.modo, 'CELULAR');
      localStorage.setItem(LS.token, r.token);
      localStorage.setItem(LS.nombre, r.nombre);
      f.reset();
      aviso('ok', 'Celular vinculado', 'Bienvenido/a, ' + r.nombre + '. Ya puede marcar desde aquí.');
      cargarCelular();
    } catch (err) {
      aviso('error', 'No se pudo vincular', err.message);
    } finally {
      boton.disabled = false;
    }
  }

  async function activarKiosco(ev) {
    ev.preventDefault();
    const f = ev.target;
    const clave = f.elements.clave.value.trim();
    try {
      const r = await api('verificarKiosco', { claveKiosco: clave });
      info = r;
      localStorage.setItem(LS.info, JSON.stringify(r));
      localStorage.setItem(LS.modo, 'KIOSCO');
      localStorage.setItem(LS.clave, clave);
      f.reset();
      ponerEmpresa();
      cargarKiosco();
    } catch (err) {
      aviso('error', 'No se pudo activar', err.message);
    }
  }

  function ajustes() {
    const modo = localStorage.getItem(LS.modo);
    if (modo === 'KIOSCO') {
      const clave = prompt('Para salir del modo kiosco ingrese la clave de kiosco:');
      if (clave === null) return;
      if (clave !== localStorage.getItem(LS.clave)) return aviso('error', 'Clave incorrecta', '', 3000);
    } else if (!confirm('¿Desvincular este celular? Para volver a vincularlo, el administrador deberá liberar su cuenta.')) {
      return;
    }
    Object.values(LS).forEach((k) => localStorage.removeItem(k));
    location.reload();
  }

  /* ---------------- Arranque ---------------- */

  async function iniciar() {
    ponerEmpresa();
    iniciarReloj();

    $$('[data-ir]').forEach((b) => b.addEventListener('click', () => mostrar(b.dataset.ir)));
    $('#form-vincular').addEventListener('submit', vincular);
    $('#form-kiosco').addEventListener('submit', activarKiosco);
    $('#btn-ajustes').addEventListener('click', ajustes);
    $('#aviso-cerrar').addEventListener('click', cerrarAviso);
    $('#cel-actualizar').addEventListener('click', cargarCelular);
    $('#kio-cancelar').addEventListener('click', reiniciarKiosco);
    $$('[data-tecla]').forEach((b) => b.addEventListener('click', () => teclaKiosco(b.dataset.tecla)));
    document.addEventListener('keydown', (e) => {
      if (localStorage.getItem(LS.modo) !== 'KIOSCO' || $('#kio-teclado').hidden) return;
      if (/^\d$/.test(e.key)) teclaKiosco(e.key);
      else if (e.key === 'Backspace') teclaKiosco('borrar');
      else if (e.key === 'Enter') teclaKiosco('ok');
    });

    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

    // Actualiza nombre de la empresa y opciones en segundo plano
    api('info').then((r) => { info = Object.assign(info, r); localStorage.setItem(LS.info, JSON.stringify(info)); ponerEmpresa(); })
      .catch(() => {});

    const modo = localStorage.getItem(LS.modo);
    if (modo === 'CELULAR') cargarCelular();
    else if (modo === 'KIOSCO') cargarKiosco();
    else mostrar('vista-inicio');
  }

  iniciar();
})();
