// Chat ciudadano GANESHA: historial local, conversación y vista previa.
let history = [];
let datos = datosVacios();
let busy = false;
let avisoTimer = null;
let reporteGuardado = null;
let reporteSeleccionado = null;
let sesionCuenta = null;
let reportesCuenta = [];
let cargandoCuenta = false;
let modoCuenta = "crear";

const reportesCompletos = new Map();
const STORAGE_KEY = "ganesha_reportes_v1";
const CUENTA_KEY = "ganesha_cuenta_v1";
const AUDIO_CONSENT_KEY = "ganesha_audio_consent_v1";
const AUDIO_MAX_SEGUNDOS = 60;

let audioStream = null;
let audioRecorder = null;
let audioChunks = [];
let audioTimer = null;
let audioInicio = 0;
let audioCancelado = false;
let audioTranscribiendo = false;
let audioMime = "";

let fotoToken = null;
let fotoSubiendo = false;
let fotoVinculada = false;
let fotoStream = null;
let fotoObjectUrl = null;

const messagesEl = document.getElementById("messages");
const avisoEl = document.getElementById("aviso");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const newReportBtn = document.getElementById("new-report");
const progressBarEl = document.getElementById("progress-bar");
const progressTrackEl = document.getElementById("progress-track");
const progressStatusEl = document.getElementById("progress-status");
const previewEl = document.getElementById("report-preview");
const previewEstadoEl = document.getElementById("preview-estado");
const historyEl = document.getElementById("report-history");
const historyPanel = document.getElementById("history-panel");
const previewPanel = document.getElementById("preview-panel");
const panelOverlay = document.getElementById("panel-overlay");
const toggleLeftBtn = document.getElementById("toggle-left");
const toggleRightBtn = document.getElementById("toggle-right");
const appShell = document.querySelector(".app-shell");
const headerEl = document.querySelector("header");
const cuentaArea = document.getElementById("cuenta-area");
const cuentaDialog = document.getElementById("cuenta-dialog");
const cuentaForm = document.getElementById("cuenta-form");
const cuentaTitulo = document.getElementById("cuenta-title");
const cuentaEyebrow = document.getElementById("cuenta-eyebrow");
const cuentaDesc = document.getElementById("cuenta-desc");
const cuentaCedula = document.getElementById("cuenta-cedula");
const cuentaPassword = document.getElementById("cuenta-password");
const cuentaError = document.getElementById("cuenta-error");
const cuentaSubmit = document.getElementById("cuenta-submit");
const cuentaSwitch = document.getElementById("cuenta-switch");

const audioGrabarBtn = document.getElementById("audio-grabar");
const audioEstado = document.getElementById("audio-estado");
const audioTimerEl = document.getElementById("audio-timer");
const audioLabelEl = document.getElementById("audio-label");
const audioDetenerBtn = document.getElementById("audio-detener");
const audioCancelarBtn = document.getElementById("audio-cancelar");
const audioDialog = document.getElementById("audio-dialog");
const audioForm = document.getElementById("audio-form");
const audioAcepto = document.getElementById("audio-acepto");
const audioAceptarBtn = document.getElementById("audio-aceptar");
const audioCerrarBtn = document.getElementById("audio-cerrar");
const audioCancelarDialogBtn = document.getElementById("audio-cancelar-dialog");

const fotoAgregarBtn = document.getElementById("foto-agregar");
const fotoEstado = document.getElementById("foto-estado");
const fotoMiniatura = document.getElementById("foto-miniatura");
const fotoTitulo = document.getElementById("foto-titulo");
const fotoDetalle = document.getElementById("foto-detalle");
const fotoQuitarBtn = document.getElementById("foto-quitar");
const fotoInput = document.getElementById("foto-input");
const fotoDialog = document.getElementById("foto-dialog");
const fotoVideo = document.getElementById("foto-video");
const fotoCanvas = document.getElementById("foto-canvas");
const fotoCamaraEstado = document.getElementById("foto-camara-estado");
const fotoCapturarBtn = document.getElementById("foto-capturar");
const fotoElegirBtn = document.getElementById("foto-elegir");
const fotoCerrarBtn = document.getElementById("foto-cerrar");
const fotoCancelarDialogBtn = document.getElementById("foto-cancelar-dialog");
const fotoForm = document.getElementById("foto-form");

const RIOBAMBA = [-1.663, -78.654];
let mapa = null;
let marcador = null;
let mapaCard = null;
let mapaEstado = null;
let confirmarBtn = null;
let geoBtn = null;
let mapaInput = null;
let mapaResultados = null;

const SALUDO = "Hola. Soy GANESHA. Cuéntame con tus palabras qué está pasando y dónde ocurre. No necesitas conocer categorías ni niveles de urgencia; si falta algo, te haré una o dos preguntas.";
const MODELO = "qwen2.5:3b";

function datosVacios() {
  return {
    cedula: null,
    nombre: null,
    telefono: null,
    correo: null,
    categoria: null,
    subcategoria: null,
    ubicacion: null,
    afectados: null,
    desde_cuando: null,
    grupos_vulnerables: null,
    bloqueo: null,
    solicitud: null,
    riesgo: null,
    urgencia: null,
    descripcion: null,
    latitud: null,
    longitud: null,
    hechos: [],
    pregunta_pendiente: null,
    campos_preguntados: [],
    intentos: {},
    intencion: null,
    emergencia: false,
    fuera_de_alcance: false,
    multiples_problemas: false,
    otros_confirmado: false,
    alerta_seguridad: false,
    confirmado: false,
    confianza_clasificacion: null,
    requiere_aclaracion: false,
    estado_flujo: null
  };
}

function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (caracter) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[caracter]));
}

function formatearFecha(valor) {
  if (!valor) return "—";
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return String(valor);
  return fecha.toLocaleDateString("es-EC", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

/* =========================================================
   Historial local de reportes (sin datos personales)
   ========================================================= */
function cargarHistorial() {
  try {
    const lista = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(lista)
      ? lista.filter((item) => item && item.codigo)
      : [];
  } catch {
    return [];
  }
}

function guardarHistorial(lista) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lista.slice(0, 30)));
  } catch {
    // Si el navegador bloquea localStorage, el chat sigue funcionando.
  }
}

function resumenReporte(reporte) {
  return {
    codigo: reporte.codigo_seguimiento || reporte.codigo,
    categoria: reporte.categoria || "Sin categoría",
    subcategoria: reporte.subcategoria || "Reporte",
    urgencia: reporte.urgencia || "",
    fecha: reporte.fecha || new Date().toISOString()
  };
}

function registrarReporte(reporte) {
  const codigo = reporte.codigo_seguimiento || reporte.codigo;
  if (!codigo) return;

  reporte.codigo_seguimiento = codigo;
  reporte.fecha = reporte.fecha || new Date().toISOString();
  reportesCompletos.set(codigo, reporte);
  reporteSeleccionado = codigo;
  reporteGuardado = reporte;

  const resumen = resumenReporte(reporte);
  const historial = cargarHistorial().filter((item) => item.codigo !== codigo);
  historial.unshift(resumen);
  guardarHistorial(historial);

  if (sesionCuenta) {
    reportesCuenta = [resumen, ...reportesCuenta.filter((item) => (item.codigo || item.codigo_seguimiento) !== codigo)];
    cargarReportesCuenta();
  }
  renderHistorial();
}

function renderHistorial() {
  const lista = sesionCuenta ? reportesCuenta : cargarHistorial();
  historyEl.innerHTML = "";

  if (cargandoCuenta && sesionCuenta && !lista.length) {
    const cargando = document.createElement("p");
    cargando.className = "history-empty";
    cargando.textContent = "Cargando tus reportes...";
    historyEl.appendChild(cargando);
    return;
  }

  if (!lista.length) {
    const vacio = document.createElement("p");
    vacio.className = "history-empty";
    vacio.textContent = sesionCuenta
      ? "Tu cuenta aún no tiene reportes."
      : "Aún no has generado reportes.";
    historyEl.appendChild(vacio);
    return;
  }

  const fragmento = document.createDocumentFragment();
  lista.forEach((item) => {
    const codigoItem = item.codigo || item.codigo_seguimiento;
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "history-item" + (reporteSeleccionado === codigoItem ? " active" : "");

    const codigo = document.createElement("span");
    codigo.className = "history-code";
    codigo.textContent = codigoItem;

    const titulo = document.createElement("span");
    titulo.className = "history-title";
    titulo.textContent = item.subcategoria || item.categoria || "Reporte";

    const meta = document.createElement("span");
    meta.className = "history-meta";
    const fecha = document.createElement("span");
    fecha.textContent = formatearFecha(item.fecha || item.creado_en);
    const categoria = document.createElement("span");
    categoria.textContent = item.categoria || "—";
    meta.append(fecha, categoria);

    boton.append(codigo, titulo, meta);
    boton.addEventListener("click", () => mostrarHistorial(item));
    fragmento.appendChild(boton);
  });
  historyEl.appendChild(fragmento);
}

function mostrarHistorial(item) {
  const codigo = item.codigo || item.codigo_seguimiento;
  reporteSeleccionado = codigo;
  renderHistorial();

  const completo = reportesCompletos.get(codigo);
  const detalle = completo || (item.descripcion ? item : null);
  renderPreview(detalle || item, {
    guardado: true,
    resumen: !detalle
  });
  cerrarPaneles();
  mostrarAviso(`Vista previa del reporte ${codigo}`);
}

/* =========================================================
   Cuenta ciudadana
   ========================================================= */
function cargarSesionCuenta() {
  try {
    const data = JSON.parse(localStorage.getItem(CUENTA_KEY) || "null");
    if (data && data.token && data.ciudadano && data.ciudadano.cedula) {
      sesionCuenta = data;
    }
  } catch {
    sesionCuenta = null;
  }
}

function guardarSesionCuenta(data) {
  sesionCuenta = data;
  try {
    localStorage.setItem(CUENTA_KEY, JSON.stringify(data));
  } catch {
    // La sesión queda solo en memoria si localStorage no está disponible.
  }
}

function cerrarSesionCuenta() {
  const token = sesionCuenta && sesionCuenta.token;
  sesionCuenta = null;
  reportesCuenta = [];
  reporteSeleccionado = null;
  try {
    localStorage.removeItem(CUENTA_KEY);
  } catch {
    // Ignorar bloqueo de localStorage.
  }
  if (token) {
    fetch("/api/cuenta/logout", {
      method: "POST",
      headers: { "X-Cuenta-Token": token }
    }).catch(() => {});
  }
  renderCuentaArea();
  renderHistorial();
}

function renderCuentaArea() {
  cuentaArea.innerHTML = "";

  if (sesionCuenta) {
    const nombre = sesionCuenta.ciudadano.nombre || "Ciudadano";
    const avatar = document.createElement("span");
    avatar.className = "user-avatar";
    avatar.textContent = nombre
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0])
      .join("")
      .toUpperCase() || "?";
    avatar.setAttribute("aria-hidden", "true");

    const nombreEl = document.createElement("span");
    nombreEl.className = "user-name";
    nombreEl.textContent = nombre;

    const salir = document.createElement("button");
    salir.type = "button";
    salir.className = "user-logout";
    salir.textContent = "Salir";
    salir.addEventListener("click", cerrarSesionCuenta);

    cuentaArea.append(avatar, nombreEl, salir);
    ajustarAlturaHeader();
    return;
  }

  const abrir = document.createElement("button");
  abrir.type = "button";
  abrir.className = "user-login";
  abrir.textContent = "Ingresar";
  abrir.addEventListener("click", () => abrirCuenta("login"));
  cuentaArea.appendChild(abrir);
  ajustarAlturaHeader();
}

function abrirCuenta(modo, cedula = "", fijarCedula = false) {
  modoCuenta = modo;
  const esCrear = modo === "crear";
  cuentaTitulo.textContent = esCrear ? "Crear cuenta" : "Iniciar sesión";
  cuentaEyebrow.textContent = esCrear ? "Guarda tus reportes" : "Cuenta ciudadana";
  cuentaDesc.textContent = esCrear
    ? "Usa tu cédula y una contraseña. Si ya registraste un reporte, reutilizaremos el nombre y el correo que dejaste."
    : "Ingresa con tu cédula y contraseña.";
  cuentaSubmit.textContent = esCrear ? "Crear cuenta" : "Ingresar";
  cuentaSwitch.textContent = esCrear
    ? "Ya tengo cuenta. Iniciar sesión"
    : "¿No tienes cuenta? Crear cuenta";
  cuentaCedula.value = cedula || "";
  cuentaCedula.readOnly = Boolean(fijarCedula);
  cuentaPassword.value = "";
  cuentaPassword.autocomplete = esCrear ? "new-password" : "current-password";
  cuentaError.textContent = "";
  if (!cuentaDialog.open) cuentaDialog.showModal();
  (esCrear && cedula ? cuentaPassword : cuentaCedula).focus();
}

function cerrarCuenta() {
  if (cuentaDialog.open) cuentaDialog.close();
}

async function cargarReportesCuenta() {
  if (!sesionCuenta) {
    reportesCuenta = [];
    renderHistorial();
    return;
  }

  cargandoCuenta = true;
  renderHistorial();
  try {
    const respuesta = await fetch("/api/cuenta/reportes", {
      headers: { "X-Cuenta-Token": sesionCuenta.token }
    });
    if (respuesta.status === 401) {
      cerrarSesionCuenta();
      return;
    }
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudieron cargar tus reportes.");
    }
    reportesCuenta = Array.isArray(data.reportes) ? data.reportes : [];
    if (data.ciudadano) {
      sesionCuenta.ciudadano = data.ciudadano;
      guardarSesionCuenta(sesionCuenta);
    }
    renderCuentaArea();
  } catch (error) {
    mostrarAviso(error instanceof TypeError ? "No se pudo conectar con el servidor." : error.message, "error");
  } finally {
    cargandoCuenta = false;
    renderHistorial();
  }
}

function mostrarInvitacionCuenta(reporte) {
  if (sesionCuenta || !reporte || !reporte.cedula) return;
  if (messagesEl.querySelector(".cuenta-invite")) return;

  const card = document.createElement("section");
  card.className = "cuenta-invite";
  const texto = document.createElement("p");
  texto.innerHTML = "<strong>¿Deseas guardar tus reportes?</strong> Crea una cuenta con tu cédula y una contraseña.";
  const acciones = document.createElement("div");
  acciones.className = "cuenta-invite-actions";

  const crear = document.createElement("button");
  crear.type = "button";
  crear.textContent = "Crear cuenta";
  crear.addEventListener("click", () => {
    card.remove();
    abrirCuenta("crear", reporte.cedula, true);
  });

  const despues = document.createElement("button");
  despues.type = "button";
  despues.className = "cuenta-secondary";
  despues.textContent = "Ahora no";
  despues.addEventListener("click", () => card.remove());

  acciones.append(crear, despues);
  card.append(texto, acciones);
  messagesEl.appendChild(card);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

/* =========================================================
   Progreso del reporte
   ========================================================= */
const CAMPOS_PROGRESO = [
  (d) => Boolean((d.hechos || []).length || d.descripcion),
  (d) => Boolean(d.ubicacion),
  (d) => d.latitud != null && d.longitud != null,
  (d) => Boolean(d.nombre),
  (d) => Boolean(d.cedula),
  (d) => Boolean(d.telefono || d.correo || (d.campos_preguntados || []).includes("contacto")),
  (d) => Boolean(d.afectados),
  (d) => Boolean(d.desde_cuando),
  (d) => Boolean(d.grupos_vulnerables),
  (d) => Boolean(d.bloqueo),
  (d) => Boolean(d.solicitud),
  (d) => d.riesgo === "si" || d.riesgo === "no" || d.riesgo === "no_determinado"
];

function actualizarProgreso(porcentaje, completo = false) {
  progressBarEl.style.width = `${porcentaje}%`;
  progressBarEl.classList.toggle("completo", completo || porcentaje === 100);
  progressTrackEl.setAttribute("aria-valuenow", String(porcentaje));
  progressStatusEl.hidden = !completo;
  if (completo) {
    progressStatusEl.textContent = "Tu reporte ha sido registrado.";
  }
}

function calcularProgreso() {
  const listos = CAMPOS_PROGRESO.filter((listo) => listo(datos));
  return Math.round((listos.length / CAMPOS_PROGRESO.length) * 100);
}

/* =========================================================
   Vista previa del reporte
   ========================================================= */
function renderPreview(reporte, opciones = {}) {
  const guardado = Boolean(opciones.guardado);
  const resumen = Boolean(opciones.resumen);
  const tieneDatos = Boolean(
    reporte && (
      reporte.codigo_seguimiento ||
      reporte.codigo ||
      reporte.subcategoria ||
      reporte.descripcion ||
      (reporte.hechos || []).length ||
      reporte.ubicacion
    )
  );

  previewEstadoEl.className = "preview-estado";

  if (!tieneDatos) {
    previewEstadoEl.textContent = "Sin generar";
    previewEl.innerHTML = `
      <div class="preview-empty">
        <div class="preview-empty-icon" aria-hidden="true"><i class="fa-solid fa-file-circle-plus"></i></div>
        <h3>Aún no hay un reporte</h3>
        <p>Completa la conversación y aquí aparecerá la vista previa del reporte generado.</p>
      </div>
    `;
    return;
  }

  const codigo = reporte.codigo_seguimiento || reporte.codigo || "";
  const categoria = reporte.categoria || "Sin categoría";
  const subcategoria = reporte.subcategoria || "Reporte en preparación";
  const urgencia = reporte.urgencia || "";
  const descripcion = reporte.descripcion
    || (reporte.hechos || []).join(" ")
    || "La descripción se completará cuando termines de contarle el problema a GANESHA.";
  const fecha = reporte.fecha || reporte.creado_en;
  const ubicacion = resumen
    ? "Consulta el detalle completo en el portal público"
    : (reporte.ubicacion || "Aún no registrada");
  const latitud = reporte.latitud;
  const longitud = reporte.longitud;
  const coordenadas = latitud != null && longitud != null
    ? `${Number(latitud).toFixed(5)}, ${Number(longitud).toFixed(5)}`
    : "Sin marcar";

  previewEstadoEl.textContent = guardado ? "Generado" : "Borrador";
  previewEstadoEl.classList.add(guardado ? "generado" : "borrador");

  const metaLinea = [categoria, subcategoria, urgencia ? `Urgencia ${urgencia}` : ""]
    .filter(Boolean)
    .join(" · ");

  const titular = (sesionCuenta && sesionCuenta.ciudadano) || {};
  const nombre = reporte.nombre || titular.nombre || "—";
  const cedula = reporte.cedula || titular.cedula || "—";
  const telefono = reporte.telefono || titular.telefono || "";
  const correo = reporte.correo || titular.correo || "";
  const contacto = [telefono, correo].filter(Boolean).join(" · ") || "—";
  const fotoAdjunta = Boolean(fotoVinculada);
  const fotoPreview = fotoAdjunta
    ? `
      <section class="preview-section preview-photo">
        <h4>Foto adjunta</h4>
        ${fotoObjectUrl
          ? `<img src="${esc(fotoObjectUrl)}" alt="Foto adjunta al reporte">`
          : `<p class="preview-note">Foto adjunta al reporte.</p>`}
      </section>
    `
    : "";
  const ciudadano = !resumen
    ? `
      <section class="preview-section">
        <h4>Ciudadano</h4>
        <div class="preview-grid">
          <div class="preview-field"><span>Nombre</span><strong>${esc(nombre)}</strong></div>
          <div class="preview-field"><span>Cédula</span><strong>${esc(cedula)}</strong></div>
          <div class="preview-field"><span>Contacto</span><strong>${esc(contacto)}</strong></div>
          <div class="preview-field"><span>Fecha</span><strong>${esc(formatearFecha(fecha))}</strong></div>
        </div>
      </section>
    `
    : `
      <section class="preview-section">
        <p class="preview-note">Vista resumida guardada localmente. Abre el portal público con tu código para consultar el detalle completo.</p>
      </section>
    `;

  previewEl.innerHTML = `
    <article class="preview-doc">
      <header class="preview-doc-head">
        <p class="preview-kicker">${guardado ? "Reporte ciudadano generado" : "Reporte en preparación"}</p>
        <h3>${esc(subcategoria)}</h3>
        <p class="preview-meta-line">${esc(metaLinea)}</p>
      </header>

      ${codigo ? `
        <div class="preview-code-row">
          <span>Código</span>
          <code>${esc(codigo)}</code>
          <button class="preview-copy" type="button" data-copy-code>Copiar</button>
        </div>
      ` : ""}

      ${resumen ? "" : `
        <section class="preview-section">
          <h4>Problema</h4>
          <p>${esc(descripcion)}</p>
        </section>
      `}

      ${fotoPreview}

      <section class="preview-section">
        <h4>${resumen ? "Resumen del reporte" : "Ubicación"}</h4>
        <div class="preview-grid">
          ${resumen
            ? `
              <div class="preview-field"><span>Categoría</span><strong>${esc(categoria)}</strong></div>
              <div class="preview-field"><span>Subcategoría</span><strong>${esc(subcategoria)}</strong></div>
              <div class="preview-field"><span>Urgencia</span><strong>${esc(urgencia || "Sin calcular")}</strong></div>
              <div class="preview-field"><span>Fecha</span><strong>${esc(formatearFecha(fecha))}</strong></div>
            `
            : `
              <div class="preview-field preview-wide"><span>Referencia</span><strong>${esc(ubicacion)}</strong></div>
              <div class="preview-field"><span>Coordenadas</span><strong>${esc(coordenadas)}</strong></div>
              <div class="preview-field"><span>Urgencia</span><strong>${esc(urgencia || "Sin calcular")}</strong></div>
            `}
        </div>
      </section>

      ${ciudadano}

      ${guardado
        ? `<p class="preview-saved">Reporte registrado correctamente${codigo ? ` · ${esc(codigo)}` : ""}.</p>`
        : `<p class="preview-note">La vista previa se actualiza con cada respuesta. El reporte se registrará cuando estén completos los datos obligatorios.</p>`}
    </article>
  `;

  const copiar = previewEl.querySelector("[data-copy-code]");
  if (copiar && codigo) {
    copiar.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(codigo);
        copiar.textContent = "Copiado";
        setTimeout(() => { copiar.textContent = "Copiar"; }, 2000);
      } catch {
        copiar.textContent = "Selecciona el código";
      }
    });
  }
}

function actualizarDatos() {
  const sinDatos = !(datos.hechos || []).length
    && !datos.descripcion
    && !datos.ubicacion
    && !datos.nombre
    && !datos.cedula;

  actualizarProgreso(reporteGuardado ? 100 : calcularProgreso(), Boolean(reporteGuardado));

  if (reporteGuardado) {
    renderPreview(reporteGuardado, { guardado: true });
  } else if (!sinDatos) {
    renderPreview(datos);
  } else {
    renderPreview(null);
  }
}

/* =========================================================
   Mapa de ubicación
   ========================================================= */
function mostrarMapa() {
  if (mapaCard) {
    mapaCard.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  mapaCard = document.createElement("section");
  mapaCard.className = "mapa-card";
  mapaCard.setAttribute("aria-label", "Seleccionar ubicación exacta");
  mapaCard.innerHTML = `
    <div class="mapa-card-top">
      <strong>Ubica el problema en el mapa</strong>
      <span class="mapa-estado">Busca una dirección o toca el mapa</span>
    </div>
    <form class="mapa-busqueda">
      <input type="text" placeholder="Buscar dirección, calle o lugar..." autocomplete="off">
      <button type="submit">Buscar</button>
    </form>
    <div class="mapa-resultados"></div>
    <div class="mapa-lienzo"></div>
    <div class="mapa-acciones">
      <button type="button" class="mapa-gps"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> Usar mi ubicación</button>
      <button type="button" class="mapa-confirmar" disabled><i class="fa-solid fa-check" aria-hidden="true"></i> Confirmar ubicación</button>
    </div>
  `;
  messagesEl.appendChild(mapaCard);
  messagesEl.scrollTop = messagesEl.scrollHeight;

  mapaEstado = mapaCard.querySelector(".mapa-estado");
  confirmarBtn = mapaCard.querySelector(".mapa-confirmar");
  geoBtn = mapaCard.querySelector(".mapa-gps");
  mapaInput = mapaCard.querySelector(".mapa-busqueda input");
  mapaResultados = mapaCard.querySelector(".mapa-resultados");

  mapaCard.querySelector(".mapa-busqueda").addEventListener("submit", buscarDireccion);
  geoBtn.addEventListener("click", usarUbicacion);
  confirmarBtn.addEventListener("click", confirmarUbicacion);

  iniciarMapa(mapaCard.querySelector(".mapa-lienzo"));
}

function iniciarMapa(contenedor) {
  if (!window.L) {
    if (mapaEstado) {
      mapaEstado.textContent = "No se pudo cargar el mapa; usa el GPS";
    }
    return;
  }

  mapa = L.map(contenedor, {
    scrollWheelZoom: true,
    minZoom: 12,
    maxBounds: [[-1.80, -78.80], [-1.55, -78.53]]
  }).setView(RIOBAMBA, 14);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(mapa);

  mapa.on("click", (evento) => {
    setUbicacion(evento.latlng.lat, evento.latlng.lng);
  });

  setTimeout(() => mapa.invalidateSize(), 250);
}

function setUbicacion(lat, lon, origen = "mapa") {
  if (lat < -1.80 || lat > -1.55 || lon < -78.80 || lon > -78.53) {
    mostrarAviso("El punto está fuera de Riobamba", "error");
    return;
  }

  const latitud = Number(lat.toFixed(6));
  const longitud = Number(lon.toFixed(6));
  datos.latitud = latitud;
  datos.longitud = longitud;

  if (mapa) {
    if (marcador) {
      marcador.setLatLng([latitud, longitud]);
    } else {
      marcador = L.circleMarker([latitud, longitud], {
        radius: 9,
        color: "#ffffff",
        weight: 2,
        fillColor: "#C23E73",
        fillOpacity: 1
      }).addTo(mapa);
    }
    mapa.setView([latitud, longitud], 16);
  }

  if (mapaEstado) {
    mapaEstado.textContent = `Punto: ${latitud}, ${longitud}`;
  }
  if (confirmarBtn) {
    confirmarBtn.disabled = false;
  }
  actualizarDatos();
  mostrarAviso(origen === "gps" ? "Ubicación GPS lista" : "Punto marcado en el mapa");
}

function limpiarMapa() {
  if (mapa) {
    mapa.remove();
    mapa = null;
  }
  if (mapaCard) {
    mapaCard.remove();
    mapaCard = null;
  }
  marcador = null;
  mapaEstado = null;
  confirmarBtn = null;
  geoBtn = null;
  mapaInput = null;
  mapaResultados = null;
}

async function buscarDireccion(event) {
  event.preventDefault();
  if (!mapaInput || !mapaResultados || !mapaCard) return;

  const texto = mapaInput.value.trim();
  if (!texto) return;

  const boton = mapaCard.querySelector(".mapa-busqueda button");
  boton.disabled = true;
  mapaResultados.innerHTML = '<p class="mapa-msg">Buscando...</p>';

  try {
    const params = new URLSearchParams({
      q: `${texto}, Riobamba, Ecuador`,
      format: "jsonv2",
      limit: "5",
      countrycodes: "ec",
      viewbox: "-78.75,-1.60,-78.58,-1.75",
      bounded: "1",
      addressdetails: "1"
    });
    const respuesta = await fetch(
      `https://nominatim.openstreetmap.org/search?${params}`,
      { headers: { Accept: "application/json" } }
    );
    if (!respuesta.ok) throw new Error("Error de búsqueda");
    mostrarResultados(await respuesta.json());
  } catch {
    if (mapaResultados) {
      mapaResultados.innerHTML =
        '<p class="mapa-msg">No se pudo buscar. Toca el mapa o usa el GPS.</p>';
    }
  } finally {
    boton.disabled = false;
  }
}

function mostrarResultados(resultados) {
  if (!mapaResultados) return;
  mapaResultados.innerHTML = "";

  if (!Array.isArray(resultados) || !resultados.length) {
    mapaResultados.innerHTML =
      '<p class="mapa-msg">No se encontró la dirección. Toca el mapa o usa el GPS.</p>';
    return;
  }

  resultados.forEach((resultado) => {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "mapa-resultado";
    boton.textContent = resultado.display_name;
    boton.addEventListener("click", () => {
      const lat = Number(resultado.lat);
      const lon = Number(resultado.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        setUbicacion(lat, lon, "busqueda");
        if (mapa) mapa.setView([lat, lon], 17);
        mapaResultados.innerHTML = "";
      }
    });
    mapaResultados.appendChild(boton);
  });
}

function usarUbicacion() {
  if (!navigator.geolocation) {
    mostrarAviso("Tu navegador no permite obtener la ubicación", "error");
    return;
  }

  if (geoBtn) geoBtn.disabled = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (geoBtn) geoBtn.disabled = false;
      setUbicacion(pos.coords.latitude, pos.coords.longitude, "gps");
    },
    () => {
      if (geoBtn) geoBtn.disabled = false;
      mostrarAviso("No se pudo obtener la ubicación", "error");
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

/* =========================================================
   Conversación
   ========================================================= */
function addBubble(role, text, meta = null) {
  const row = document.createElement("div");
  row.className = "msg " + (role === "user" ? "user" : "ai");

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (role === "error") bubble.classList.add("error");
  bubble.textContent = text;
  row.appendChild(bubble);

  if (meta) {
    const info = document.createElement("div");
    info.className = "meta";
    info.textContent = `${meta.model} · ${meta.seconds.toFixed(2)} s`;
    row.appendChild(info);
  }

  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return row;
}

function showThinking() {
  const row = document.createElement("div");
  row.className = "msg ai";
  const bubble = document.createElement("div");
  bubble.className = "bubble thinking";
  bubble.textContent = "Pensando...";
  row.appendChild(bubble);
  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return row;
}

function setBusy(value) {
  busy = value;
  if (value) {
    cancelarGrabacion();
    cerrarDialogoFoto();
  }
  sendBtn.disabled = value || fotoSubiendo;
  newReportBtn.disabled = value;
  if (geoBtn) geoBtn.disabled = value;
  if (confirmarBtn) confirmarBtn.disabled = value || datos.latitud == null;
  actualizarBotonAudio();
  actualizarBotonFoto();
}

function resumirTexto(texto, maximo = 170) {
  const limpio = (texto || "").replace(/\s+/g, " ").trim();
  if (!limpio) return "—";
  return limpio.length > maximo ? limpio.slice(0, maximo - 3) + "..." : limpio;
}

function mostrarAviso(texto, tipo = "ok") {
  const icono = document.createElement("i");
  icono.className = tipo === "ok"
    ? "fa-solid fa-circle-check"
    : "fa-solid fa-triangle-exclamation";
  icono.setAttribute("aria-hidden", "true");
  const contenido = document.createElement("span");
  contenido.textContent = texto;
  avisoEl.replaceChildren(icono, contenido);
  avisoEl.classList.toggle("error", tipo !== "ok");
  avisoEl.classList.add("visible");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => avisoEl.classList.remove("visible"), 3000);
}

function ocultarAviso() {
  clearTimeout(avisoTimer);
  avisoEl.classList.remove("visible", "error");
  avisoEl.replaceChildren();
}

/* =========================================================
   Notas de voz
   ========================================================= */
function audioSoportado() {
  return Boolean(
    window.isSecureContext
    && navigator.mediaDevices
    && navigator.mediaDevices.getUserMedia
    && window.MediaRecorder
  );
}

function audioConsentido() {
  try {
    return sessionStorage.getItem(AUDIO_CONSENT_KEY) === "1";
  } catch {
    return false;
  }
}

function guardarConsentimientoAudio() {
  try {
    sessionStorage.setItem(AUDIO_CONSENT_KEY, "1");
  } catch {
    // Si sessionStorage no está disponible, se vuelve a preguntar.
  }
}

function abrirConsentimientoAudio() {
  if (!audioDialog) return;
  audioAcepto.checked = false;
  audioAceptarBtn.disabled = true;
  if (!audioDialog.open) audioDialog.showModal();
  audioAcepto.focus();
}

function cerrarConsentimientoAudio() {
  if (audioDialog && audioDialog.open) audioDialog.close();
}

function actualizarBotonAudio() {
  if (!audioGrabarBtn) return;
  if (!audioSoportado()) {
    audioGrabarBtn.disabled = true;
    audioGrabarBtn.title = "La grabación requiere HTTPS y un navegador compatible.";
    audioGrabarBtn.setAttribute("aria-label", "Grabar nota de voz (requiere HTTPS)");
    audioGrabarBtn.setAttribute("aria-pressed", "false");
    return;
  }
  const grabando = Boolean(
    audioRecorder && audioRecorder.state !== "inactive"
  );
  audioGrabarBtn.disabled = busy || audioTranscribiendo || grabando;
  audioGrabarBtn.title = "Grabar nota de voz";
  audioGrabarBtn.setAttribute("aria-label", "Grabar nota de voz");
  audioGrabarBtn.setAttribute("aria-pressed", String(grabando));
}

function formatearTiempoAudio(segundos) {
  const minutos = Math.floor(segundos / 60).toString().padStart(2, "0");
  const resto = Math.floor(segundos % 60).toString().padStart(2, "0");
  return `${minutos}:${resto}`;
}

function mostrarEstadoGrabacion() {
  audioEstado.hidden = false;
  audioEstado.classList.remove("transcribiendo");
  audioTimerEl.hidden = false;
  audioDetenerBtn.hidden = false;
  audioCancelarBtn.hidden = false;
  audioLabelEl.textContent = "Grabando…";
}

function mostrarEstadoTranscripcion() {
  audioEstado.hidden = false;
  audioEstado.classList.add("transcribiendo");
  audioTimerEl.hidden = true;
  audioDetenerBtn.hidden = true;
  audioCancelarBtn.hidden = true;
  audioLabelEl.textContent = "Transcribiendo…";
}

function ocultarEstadoAudio() {
  audioEstado.hidden = true;
  audioEstado.classList.remove("transcribiendo");
}

function detenerStreamAudio() {
  if (!audioStream) return;
  audioStream.getTracks().forEach((track) => track.stop());
  audioStream = null;
}

function actualizarTimerAudio() {
  const transcurridos = Math.min(
    AUDIO_MAX_SEGUNDOS,
    Math.floor((Date.now() - audioInicio) / 1000)
  );
  audioTimerEl.textContent = `${formatearTiempoAudio(transcurridos)} / 01:00`;
  if (transcurridos >= AUDIO_MAX_SEGUNDOS) {
    detenerGrabacion(false);
  }
}

function nombreArchivoAudio() {
  if (audioMime.includes("ogg")) return "audio.ogg";
  if (audioMime.includes("mp4")) return "audio.m4a";
  return "audio.webm";
}

function agregarTranscripcion(valor) {
  const texto = (valor || "").trim();
  if (!texto) return;
  const actual = input.value.trimEnd();
  input.value = actual ? `${actual} ${texto}` : texto;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

async function transcribirAudio(blob) {
  audioTranscribiendo = true;
  mostrarEstadoTranscripcion();
  actualizarBotonAudio();
  sendBtn.disabled = true;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const formData = new FormData();
    formData.append("file", blob, nombreArchivoAudio());
    const respuesta = await fetch("/api/adjuntos/audio", {
      method: "POST",
      body: formData,
      signal: controller.signal
    });
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(
        typeof data.detail === "string"
          ? data.detail
          : "No se pudo transcribir el audio."
      );
    }
    if (!data.transcripcion || !String(data.transcripcion).trim()) {
      throw new Error("No se detectó voz en el audio. Intenta de nuevo.");
    }
    agregarTranscripcion(data.transcripcion);
    mostrarAviso("Transcripción lista. Revísala antes de enviar.");
  } catch (error) {
    let mensaje = "No se pudo transcribir el audio. Intenta de nuevo.";
    if (error.name === "AbortError") {
      mensaje = "La transcripción tardó demasiado. Intenta con un audio más corto.";
    } else if (error instanceof TypeError) {
      mensaje = "No se pudo conectar con el servidor.";
    } else if (error.message) {
      mensaje = error.message;
    }
    mostrarAviso(mensaje, "error");
  } finally {
    clearTimeout(timeout);
    audioTranscribiendo = false;
    ocultarEstadoAudio();
    actualizarBotonAudio();
    sendBtn.disabled = busy;
    input.focus();
  }
}

function finalizarGrabacion() {
  if (audioTimer) {
    clearInterval(audioTimer);
    audioTimer = null;
  }
  const blob = new Blob(audioChunks, { type: audioMime || "audio/webm" });
  audioChunks = [];
  detenerStreamAudio();
  audioRecorder = null;
  audioGrabarBtn.setAttribute("aria-pressed", "false");

  if (audioCancelado || !blob.size) {
    ocultarEstadoAudio();
    actualizarBotonAudio();
    sendBtn.disabled = busy;
    return;
  }
  transcribirAudio(blob);
}

function detenerGrabacion(cancelado = false) {
  if (!audioRecorder) return;
  audioCancelado = Boolean(cancelado);
  if (audioTimer) {
    clearInterval(audioTimer);
    audioTimer = null;
  }
  if (audioRecorder.state !== "inactive") {
    try {
      audioRecorder.stop();
    } catch {
      cancelarGrabacion();
    }
  } else {
    finalizarGrabacion();
  }
}

function cancelarGrabacion() {
  if (audioTimer) {
    clearInterval(audioTimer);
    audioTimer = null;
  }
  if (audioRecorder) {
    audioCancelado = true;
    try {
      if (audioRecorder.state !== "inactive") audioRecorder.stop();
    } catch {
      // El recorder ya estaba detenido.
    }
  }
  detenerStreamAudio();
  ocultarEstadoAudio();
  audioGrabarBtn.setAttribute("aria-pressed", "false");
  actualizarBotonAudio();
  sendBtn.disabled = busy;
}

async function iniciarGrabacion() {
  if (busy || audioTranscribiendo) return;
  if (audioRecorder && audioRecorder.state !== "inactive") return;
  if (!audioSoportado()) {
    mostrarAviso(
      "La grabación requiere HTTPS y un navegador compatible.",
      "error"
    );
    return;
  }
  if (!audioConsentido()) {
    abrirConsentimientoAudio();
    return;
  }

  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    let mensaje = "No se pudo acceder al micrófono.";
    if (error && error.name === "NotAllowedError") {
      mensaje = "Permiso de micrófono denegado. Habilítalo en el navegador e inténtalo de nuevo.";
    } else if (error && error.name === "NotFoundError") {
      mensaje = "No se encontró un micrófono disponible.";
    }
    mostrarAviso(mensaje, "error");
    return;
  }

  const candidatos = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/mp4"
  ];
  audioMime = candidatos.find((tipo) => {
    try {
      return window.MediaRecorder.isTypeSupported(tipo);
    } catch {
      return false;
    }
  }) || "";

  if (!audioMime) {
    detenerStreamAudio();
    mostrarAviso(
      "Tu navegador no permite grabar en un formato compatible.",
      "error"
    );
    return;
  }

  try {
    audioRecorder = new MediaRecorder(audioStream, { mimeType: audioMime });
  } catch {
    detenerStreamAudio();
    mostrarAviso("No se pudo iniciar la grabación.", "error");
    return;
  }

  audioChunks = [];
  audioCancelado = false;
  audioInicio = Date.now();
  audioRecorder.addEventListener("dataavailable", (event) => {
    if (event.data && event.data.size) audioChunks.push(event.data);
  });
  audioRecorder.addEventListener("stop", finalizarGrabacion);
  audioRecorder.addEventListener("error", () => {
    mostrarAviso("La grabación falló. Intenta de nuevo.", "error");
    cancelarGrabacion();
  });

  audioRecorder.start(250);
  mostrarEstadoGrabacion();
  actualizarTimerAudio();
  audioTimer = setInterval(actualizarTimerAudio, 250);
  actualizarBotonAudio();
  sendBtn.disabled = true;
}

/* =========================================================
   Foto del reporte
   ========================================================= */
function actualizarBotonFoto() {
  if (!fotoAgregarBtn) return;
  fotoAgregarBtn.disabled = busy || fotoSubiendo || Boolean(reporteGuardado);
  fotoAgregarBtn.classList.toggle("con-foto", Boolean(fotoToken));
  const etiqueta = fotoToken
    ? "Cambiar foto del problema"
    : "Adjuntar foto del problema";
  fotoAgregarBtn.setAttribute("aria-label", etiqueta);
  fotoAgregarBtn.title = etiqueta;
}

function mostrarFotoPreview(titulo, detalle, permitirQuitar = true) {
  if (!fotoEstado) return;
  if (fotoObjectUrl) {
    fotoMiniatura.src = fotoObjectUrl;
    fotoMiniatura.hidden = false;
  } else {
    fotoMiniatura.removeAttribute("src");
    fotoMiniatura.hidden = true;
  }
  fotoTitulo.textContent = titulo;
  fotoDetalle.textContent = detalle;
  fotoQuitarBtn.hidden = !permitirQuitar;
  fotoEstado.hidden = false;
}

function borrarAdjuntoTemporal(token) {
  if (!token) return;
  fetch(`/api/adjuntos/imagen/${encodeURIComponent(token)}`, {
    method: "DELETE"
  }).catch(() => {
    // Si falla, el temporal se limpia por vencimiento en el servidor.
  });
}

function detenerCamaraFoto() {
  if (fotoStream) {
    fotoStream.getTracks().forEach((track) => track.stop());
    fotoStream = null;
  }
  if (fotoVideo) {
    fotoVideo.pause?.();
    fotoVideo.srcObject = null;
    fotoVideo.hidden = true;
  }
  if (fotoCapturarBtn) fotoCapturarBtn.disabled = true;
}

function limpiarFoto({ borrarServidor = true } = {}) {
  const token = fotoToken;
  const estabaVinculada = fotoVinculada;
  detenerCamaraFoto();
  if (fotoObjectUrl) {
    URL.revokeObjectURL(fotoObjectUrl);
    fotoObjectUrl = null;
  }
  fotoToken = null;
  fotoVinculada = false;
  if (fotoEstado) fotoEstado.hidden = true;
  if (fotoMiniatura) fotoMiniatura.removeAttribute("src");
  if (borrarServidor && token && !estabaVinculada) {
    borrarAdjuntoTemporal(token);
  }
  actualizarBotonFoto();
}

async function iniciarCamaraFoto() {
  detenerCamaraFoto();
  fotoCamaraEstado.classList.remove("error");
  fotoCamaraEstado.textContent = "Preparando la cámara…";

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    fotoCamaraEstado.textContent =
      "La cámara no está disponible en este navegador. Puedes elegir un archivo.";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
    if (!fotoDialog.open) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    fotoStream = stream;
    fotoVideo.srcObject = stream;
    fotoVideo.hidden = false;
    await fotoVideo.play().catch(() => {});
    fotoCapturarBtn.disabled = false;
    fotoCamaraEstado.textContent =
      "Encuadra el problema y pulsa Tomar foto.";
  } catch (error) {
    let mensaje = "No se pudo acceder a la cámara. Puedes elegir un archivo.";
    if (error && error.name === "NotAllowedError") {
      mensaje = "Permiso de cámara denegado. Puedes elegir un archivo.";
    } else if (error && error.name === "NotFoundError") {
      mensaje = "No se encontró una cámara disponible. Puedes elegir un archivo.";
    }
    fotoCamaraEstado.textContent = mensaje;
    fotoCamaraEstado.classList.add("error");
    fotoVideo.hidden = true;
  }
}

function abrirDialogoFoto() {
  if (busy || fotoSubiendo || reporteGuardado) return;
  if (!fotoDialog) {
    fotoInput?.click();
    return;
  }
  if (fotoDialog.open) return;
  fotoDialog.showModal();
  iniciarCamaraFoto();
}

function cerrarDialogoFoto() {
  detenerCamaraFoto();
  if (fotoDialog && fotoDialog.open) fotoDialog.close();
}

function capturarFoto() {
  if (!fotoVideo.videoWidth || !fotoVideo.videoHeight) {
    fotoCamaraEstado.textContent = "La cámara aún no está lista. Intenta de nuevo.";
    fotoCamaraEstado.classList.add("error");
    return;
  }
  const ladoMayor = Math.max(fotoVideo.videoWidth, fotoVideo.videoHeight);
  const escala = Math.min(1, 1600 / ladoMayor);
  fotoCanvas.width = Math.max(1, Math.round(fotoVideo.videoWidth * escala));
  fotoCanvas.height = Math.max(1, Math.round(fotoVideo.videoHeight * escala));
  const contexto = fotoCanvas.getContext("2d");
  contexto.drawImage(fotoVideo, 0, 0, fotoCanvas.width, fotoCanvas.height);
  fotoCanvas.toBlob((blob) => {
    if (!blob) {
      fotoCamaraEstado.textContent = "No se pudo tomar la foto. Intenta de nuevo.";
      fotoCamaraEstado.classList.add("error");
      return;
    }
    cerrarDialogoFoto();
    subirFoto(blob, "foto.jpg");
  }, "image/jpeg", 0.9);
}

function elegirArchivoFoto() {
  if (!fotoInput) return;
  fotoInput.value = "";
  fotoInput.click();
}

async function subirFoto(archivo, nombre) {
  if (fotoSubiendo || busy) return;

  fotoSubiendo = true;
  actualizarBotonFoto();
  sendBtn.disabled = true;
  if (fotoObjectUrl) URL.revokeObjectURL(fotoObjectUrl);
  fotoObjectUrl = URL.createObjectURL(archivo);
  mostrarFotoPreview(
    "Subiendo foto…",
    "Validando y reduciendo la imagen.",
    false
  );

  const anterior = fotoToken;
  fotoToken = null;
  fotoVinculada = false;
  if (anterior) borrarAdjuntoTemporal(anterior);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const formData = new FormData();
    formData.append("file", archivo, nombre || "foto.jpg");
    const respuesta = await fetch("/api/adjuntos/imagen", {
      method: "POST",
      body: formData,
      signal: controller.signal
    });
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(
        typeof data.detail === "string"
          ? data.detail
          : "No se pudo subir la foto."
      );
    }
    if (!data.token) {
      throw new Error("El servidor no devolvió la foto.");
    }
    fotoToken = data.token;
    mostrarFotoPreview(
      "Foto lista",
      "Se analizará cuando describas el problema.",
      true
    );
    mostrarAviso("Foto lista. Se analizará antes de registrar el reporte.");
  } catch (error) {
    if (fotoObjectUrl) {
      URL.revokeObjectURL(fotoObjectUrl);
      fotoObjectUrl = null;
    }
    fotoEstado.hidden = true;
    const mensaje = error.name === "AbortError"
      ? "La subida de la foto tardó demasiado. Intenta de nuevo."
      : error instanceof TypeError
        ? "No se pudo conectar con el servidor."
        : error.message || "No se pudo subir la foto.";
    mostrarAviso(mensaje, "error");
  } finally {
    clearTimeout(timeout);
    fotoSubiendo = false;
    actualizarBotonFoto();
    sendBtn.disabled = busy;
  }
}

function quitarFoto() {
  if (fotoVinculada) {
    mostrarAviso("La foto ya está vinculada al reporte.", "error");
    return;
  }
  const token = fotoToken;
  limpiarFoto({ borrarServidor: false });
  if (token) borrarAdjuntoTemporal(token);
  mostrarAviso("Foto quitada.");
}

function actualizarEstadoFoto(adjunto, aviso = "") {
  if (aviso) mostrarAviso(aviso, "error");
  if (!adjunto) return;

  const estado = adjunto.estado;
  if (estado === "vinculada") {
    fotoVinculada = true;
    fotoToken = null;
    mostrarFotoPreview(
      "Foto adjunta al reporte",
      "Evidencia vinculada correctamente.",
      false
    );
  } else if (estado === "aceptada") {
    mostrarFotoPreview(
      "Foto aceptada",
      "Se adjuntará al registrar el reporte.",
      true
    );
  } else if (estado === "rechazada" || estado === "eliminada") {
    fotoToken = null;
    fotoVinculada = false;
    mostrarFotoPreview(
      "Foto no utilizada",
      adjunto.motivo || "La foto no se pudo usar como evidencia.",
      true
    );
  } else if (estado === "temporal" && fotoToken) {
    mostrarFotoPreview(
      "Foto lista",
      "Se analizará cuando describas el problema.",
      true
    );
  }
  actualizarBotonFoto();
}

fotoAgregarBtn?.addEventListener("click", abrirDialogoFoto);
fotoQuitarBtn?.addEventListener("click", quitarFoto);
fotoCapturarBtn?.addEventListener("click", capturarFoto);
fotoElegirBtn?.addEventListener("click", elegirArchivoFoto);
fotoCerrarBtn?.addEventListener("click", cerrarDialogoFoto);
fotoCancelarDialogBtn?.addEventListener("click", cerrarDialogoFoto);
fotoDialog?.addEventListener("click", (event) => {
  if (event.target === fotoDialog) cerrarDialogoFoto();
});
fotoForm?.addEventListener("submit", (event) => event.preventDefault());
fotoInput?.addEventListener("change", () => {
  const archivo = fotoInput.files?.[0];
  if (!archivo) return;
  if (archivo.type && !["image/jpeg", "image/png", "image/webp"].includes(archivo.type)) {
    mostrarAviso("Usa una foto JPEG, PNG o WebP.", "error");
    return;
  }
  if (archivo.size > 10 * 1024 * 1024) {
    mostrarAviso("La foto supera el límite de 10 MB.", "error");
    return;
  }
  cerrarDialogoFoto();
  subirFoto(archivo, archivo.name);
});

function mostrarCodigoSeguimiento(codigo) {
  if (!codigo) return;

  const card = document.createElement("section");
  card.className = "codigo-card";
  card.setAttribute("aria-label", "Código de seguimiento");

  const texto = document.createElement("div");
  texto.className = "codigo-texto";

  const etiqueta = document.createElement("span");
  etiqueta.className = "codigo-etiqueta";
  etiqueta.textContent = "Código de seguimiento";

  const valor = document.createElement("code");
  valor.className = "codigo-valor";
  valor.textContent = codigo;

  const ayuda = document.createElement("p");
  ayuda.className = "codigo-ayuda";
  ayuda.textContent = "Guárdalo para consultar el avance de tu reporte en el portal público de transparencia.";

  texto.append(etiqueta, valor, ayuda);

  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "codigo-copiar";
  boton.textContent = "Copiar";
  boton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(codigo);
      boton.textContent = "Copiado";
      setTimeout(() => { boton.textContent = "Copiar"; }, 2000);
    } catch {
      const rango = document.createRange();
      rango.selectNodeContents(valor);
      const seleccion = window.getSelection();
      seleccion.removeAllRanges();
      seleccion.addRange(rango);
      boton.textContent = "Selecciona y copia";
    }
  });

  card.append(texto, boton);
  messagesEl.appendChild(card);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

/* =========================================================
   Paneles móviles
   ========================================================= */
function abrirPanel(nombre) {
  if (window.matchMedia("(min-width: 981px)").matches) return;
  historyPanel.classList.toggle("is-open", nombre === "history");
  previewPanel.classList.toggle("is-open", nombre === "preview");
  panelOverlay.hidden = false;
  actualizarBotonesPaneles();
}

function cerrarPaneles() {
  historyPanel.classList.remove("is-open");
  previewPanel.classList.remove("is-open");
  panelOverlay.hidden = true;
  actualizarBotonesPaneles();
}

function actualizarBotonesPaneles() {
  const escritorio = window.matchMedia("(min-width: 981px)").matches;
  if (escritorio) {
    toggleLeftBtn.setAttribute("aria-pressed", String(!appShell.classList.contains("left-closed")));
    toggleRightBtn.setAttribute("aria-pressed", String(!appShell.classList.contains("right-closed")));
  } else {
    toggleLeftBtn.setAttribute("aria-pressed", String(historyPanel.classList.contains("is-open")));
    toggleRightBtn.setAttribute("aria-pressed", String(previewPanel.classList.contains("is-open")));
  }
}

function ajustarAlturaHeader() {
  document.documentElement.style.setProperty(
    "--header-h",
    `${headerEl.offsetHeight}px`
  );
}

function alternarPanel(lado) {
  if (window.matchMedia("(min-width: 981px)").matches) {
    const clase = lado === "left" ? "left-closed" : "right-closed";
    appShell.classList.toggle(clase);
    actualizarBotonesPaneles();
    return;
  }

  const panel = lado === "left" ? historyPanel : previewPanel;
  const abrir = !panel.classList.contains("is-open");
  cerrarPaneles();
  if (abrir) abrirPanel(lado === "left" ? "history" : "preview");
}

function mostrarPanelesReporte() {
  if (window.matchMedia("(min-width: 981px)").matches) {
    appShell.classList.remove("left-closed", "right-closed");
    actualizarBotonesPaneles();
    return;
  }
  cerrarPaneles();
  abrirPanel("preview");
}

/* =========================================================
   Inicio y envío
   ========================================================= */
function iniciarChat() {
  cancelarGrabacion();
  cerrarConsentimientoAudio();
  history = [{ role: "assistant", content: SALUDO }];
  datos = datosVacios();
  reporteGuardado = null;
  reporteSeleccionado = null;
  limpiarFoto({ borrarServidor: true });
  messagesEl.innerHTML = "";
  input.value = "";
  ocultarAviso();
  limpiarMapa();
  addBubble("assistant", SALUDO);
  renderHistorial();
  actualizarDatos();
  cerrarPaneles();
}

async function enviarTexto(texto, evento = null) {
  const text = texto.trim();
  if (busy || fotoSubiendo) return;
  if (!text && !fotoToken) return;
  const esEventoFoto = !text && Boolean(fotoToken);
  const mensaje = text || (esEventoFoto ? "Foto adjunta" : "Adjunté una foto del problema.");
  const eventoEnvio = evento || (esEventoFoto ? "foto_adjunta" : null);

  if (reporteGuardado) {
    reporteGuardado = null;
    reporteSeleccionado = null;
    renderHistorial();
    actualizarDatos();
  }

  const model = MODELO;
  reporteSeleccionado = null;
  renderHistorial();
  setBusy(true);
  ocultarAviso();
  input.value = "";

  history.push({ role: "user", content: mensaje });
  const userRow = addBubble("user", mensaje);
  const thinkingRow = showThinking();

  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: history.map(({ role, content }) => ({ role, content })),
        datos,
        evento: eventoEnvio,
        adjunto: fotoToken || null
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "Error del servidor");
    }

    const datosPrevios = { ...datos };
    datos = data.datos || datos;
    history.push({ role: "assistant", content: data.respuesta });
    thinkingRow.remove();
    addBubble("assistant", data.respuesta, { model, seconds: data.seconds });

    actualizarEstadoFoto(data.adjunto, data.adjunto_aviso || "");

    if (data.guardado) {
      limpiarMapa();
      const reporte = {
        ...(data.reporte_guardado || datosPrevios),
        codigo_seguimiento: data.codigo_seguimiento,
        reporte_id: data.reporte_id,
        fecha: new Date().toISOString()
      };
      registrarReporte(reporte);
      actualizarDatos();
      mostrarCodigoSeguimiento(data.codigo_seguimiento);
      mostrarInvitacionCuenta(reporte);
      if (!data.adjunto_aviso) {
        mostrarAviso(data.reporte_id ? `Reporte #${data.reporte_id} registrado` : "Reporte registrado");
      }
      mostrarPanelesReporte();
    } else {
      actualizarDatos();
      if (data.requiere_ubicacion) mostrarMapa();
    }
  } catch (error) {
    thinkingRow.remove();
    userRow.remove();
    history.pop();
    input.value = text;

    const message = error instanceof TypeError
      ? "No se pudo conectar con el servidor"
      : error.message;
    addBubble("error", message);
  } finally {
    setBusy(false);
    input.focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  enviarTexto(input.value);
});

function confirmarUbicacion() {
  if (datos.latitud == null || datos.longitud == null) {
    mostrarAviso("Primero marca el punto en el mapa", "error");
    return;
  }
  enviarTexto("Ya marqué el punto en el mapa.", "ubicacion_confirmada");
}

newReportBtn.addEventListener("click", () => {
  iniciarChat();
  input.focus();
});

audioGrabarBtn.addEventListener("click", iniciarGrabacion);
audioDetenerBtn.addEventListener("click", () => detenerGrabacion(false));
audioCancelarBtn.addEventListener("click", cancelarGrabacion);
audioAcepto.addEventListener("change", () => {
  audioAceptarBtn.disabled = !audioAcepto.checked;
});
audioAceptarBtn.addEventListener("click", () => {
  if (!audioAcepto.checked) return;
  guardarConsentimientoAudio();
  cerrarConsentimientoAudio();
  iniciarGrabacion();
});
audioCerrarBtn.addEventListener("click", cerrarConsentimientoAudio);
audioCancelarDialogBtn.addEventListener("click", cerrarConsentimientoAudio);
audioDialog.addEventListener("click", (event) => {
  if (event.target === audioDialog) cerrarConsentimientoAudio();
});
audioForm.addEventListener("submit", (event) => {
  event.preventDefault();
});
window.addEventListener("beforeunload", () => {
  detenerStreamAudio();
  detenerCamaraFoto();
});

toggleLeftBtn.addEventListener("click", () => alternarPanel("left"));
toggleRightBtn.addEventListener("click", () => alternarPanel("right"));
panelOverlay.addEventListener("click", cerrarPaneles);

cuentaCedula.addEventListener("input", () => {
  cuentaCedula.value = cuentaCedula.value.replace(/\D/g, "").slice(0, 10);
});

document.getElementById("cuenta-cerrar").addEventListener("click", cerrarCuenta);
document.getElementById("cuenta-cancelar").addEventListener("click", cerrarCuenta);
cuentaSwitch.addEventListener("click", () => {
  abrirCuenta(
    modoCuenta === "crear" ? "login" : "crear",
    cuentaCedula.value.trim(),
    false
  );
});
cuentaDialog.addEventListener("click", (event) => {
  if (event.target === cuentaDialog) cerrarCuenta();
});

cuentaForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  cuentaError.textContent = "";

  const cedula = cuentaCedula.value.trim();
  const password = cuentaPassword.value;
  if (!/^\d{10}$/.test(cedula)) {
    cuentaError.textContent = "Ingresa una cédula de 10 dígitos.";
    cuentaCedula.focus();
    return;
  }
  if (password.length < 8) {
    cuentaError.textContent = "La contraseña debe tener al menos 8 caracteres.";
    cuentaPassword.focus();
    return;
  }

  cuentaSubmit.disabled = true;
  const textoBoton = cuentaSubmit.textContent;
  cuentaSubmit.textContent = "Procesando...";

  try {
    const url = modoCuenta === "crear" ? "/api/cuenta/crear" : "/api/cuenta/login";
    const respuesta = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cedula, password })
    });
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo completar la operación.");
    }

    guardarSesionCuenta({ token: data.token, ciudadano: data.ciudadano });
    renderCuentaArea();
    cerrarCuenta();
    document.querySelector(".cuenta-invite")?.remove();
    mostrarAviso(modoCuenta === "crear" ? "Cuenta creada. Tus reportes quedan guardados." : "Sesión iniciada.");
    await cargarReportesCuenta();
  } catch (error) {
    cuentaError.textContent = error instanceof TypeError
      ? "No se pudo conectar con el servidor."
      : error.message;
  } finally {
    cuentaSubmit.disabled = false;
    cuentaSubmit.textContent = textoBoton;
  }
});

window.addEventListener("resize", () => {
  if (window.matchMedia("(min-width: 981px)").matches) {
    historyPanel.classList.remove("is-open");
    previewPanel.classList.remove("is-open");
    panelOverlay.hidden = true;
  }
  ajustarAlturaHeader();
  actualizarBotonesPaneles();
});

actualizarBotonesPaneles();
cargarSesionCuenta();
renderCuentaArea();
iniciarChat();
actualizarBotonAudio();
actualizarBotonFoto();
if (sesionCuenta) cargarReportesCuenta();
input.focus();
