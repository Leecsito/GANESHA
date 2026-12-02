// Chat ciudadano GANESHA: historial local, conversación y vista previa.
let history = [];
let datos = datosVacios();
let busy = false;
let avisoTimer = null;
let reporteGuardado = null;
let reporteSeleccionado = null;

const reportesCompletos = new Map();
const STORAGE_KEY = "ganesha_reportes_v1";

const messagesEl = document.getElementById("messages");
const avisoEl = document.getElementById("aviso");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const modelEl = document.getElementById("model");
const clearBtn = document.getElementById("clear");
const newReportBtn = document.getElementById("new-report");
const chatTitleEl = document.getElementById("chat-title");
const chatStatusEl = document.getElementById("chat-status");
const progressValueEl = document.getElementById("progress-value");
const progressBarEl = document.getElementById("progress-bar");
const progressTrackEl = document.getElementById("progress-track");
const progressMissingEl = document.getElementById("progress-missing");
const previewEl = document.getElementById("report-preview");
const previewEstadoEl = document.getElementById("preview-estado");
const historyEl = document.getElementById("report-history");
const historyPanel = document.getElementById("history-panel");
const previewPanel = document.getElementById("preview-panel");
const panelOverlay = document.getElementById("panel-overlay");
const toggleHistoryBtn = document.getElementById("toggle-history");
const togglePreviewBtn = document.getElementById("toggle-preview");
const closeHistoryBtn = document.getElementById("close-history");
const closePreviewBtn = document.getElementById("close-preview");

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

  const historial = cargarHistorial().filter((item) => item.codigo !== codigo);
  historial.unshift(resumenReporte(reporte));
  guardarHistorial(historial);
  renderHistorial();
}

function renderHistorial() {
  const lista = cargarHistorial();
  historyEl.innerHTML = "";

  if (!lista.length) {
    const vacio = document.createElement("p");
    vacio.className = "history-empty";
    vacio.textContent = "Aún no has generado reportes.";
    historyEl.appendChild(vacio);
    return;
  }

  const fragmento = document.createDocumentFragment();
  lista.forEach((item) => {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "history-item" + (reporteSeleccionado === item.codigo ? " active" : "");

    const codigo = document.createElement("span");
    codigo.className = "history-code";
    codigo.textContent = item.codigo;

    const titulo = document.createElement("span");
    titulo.className = "history-title";
    titulo.textContent = item.subcategoria || item.categoria || "Reporte";

    const meta = document.createElement("span");
    meta.className = "history-meta";
    const fecha = document.createElement("span");
    fecha.textContent = formatearFecha(item.fecha);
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
  reporteSeleccionado = item.codigo;
  renderHistorial();
  const completo = reportesCompletos.get(item.codigo);
  renderPreview(completo || item, {
    guardado: true,
    resumen: !completo
  });
  cerrarPaneles();
  mostrarAviso(`Vista previa del reporte ${item.codigo}`);
}

/* =========================================================
   Progreso del reporte
   ========================================================= */
const CAMPOS_PROGRESO = [
  { etiqueta: "describir el problema", listo: (d) => Boolean((d.hechos || []).length || d.descripcion) },
  { etiqueta: "la ubicación", listo: (d) => Boolean(d.ubicacion) },
  { etiqueta: "marcar el punto en el mapa", listo: (d) => d.latitud != null && d.longitud != null },
  { etiqueta: "tu nombre", listo: (d) => Boolean(d.nombre) },
  { etiqueta: "tu cédula", listo: (d) => Boolean(d.cedula) },
  { etiqueta: "a quién afecta", listo: (d) => Boolean(d.afectados) },
  { etiqueta: "desde cuándo", listo: (d) => Boolean(d.desde_cuando) },
  { etiqueta: "personas vulnerables", listo: (d) => Boolean(d.grupos_vulnerables) },
  { etiqueta: "si bloquea el paso", listo: (d) => Boolean(d.bloqueo) },
  { etiqueta: "qué necesitas del municipio", listo: (d) => Boolean(d.solicitud) },
  { etiqueta: "si hay peligro inmediato", listo: (d) => d.riesgo === "si" || d.riesgo === "no" || d.riesgo === "no_determinado" }
];

function actualizarProgreso(porcentaje, faltantes, completo = false) {
  progressValueEl.textContent = `${porcentaje}%`;
  progressBarEl.style.width = `${porcentaje}%`;
  progressBarEl.classList.toggle("completo", completo || porcentaje === 100);
  progressTrackEl.setAttribute("aria-valuenow", String(porcentaje));

  if (completo) {
    progressMissingEl.textContent = "Reporte generado. Guarda tu código de seguimiento.";
  } else if (!faltantes.length) {
    progressMissingEl.textContent = "Todo listo para generar tu reporte.";
  } else {
    progressMissingEl.textContent = `Falta: ${faltantes.join(" · ")}`;
  }
}

function calcularProgreso() {
  const listos = CAMPOS_PROGRESO.filter((campo) => campo.listo(datos));
  const faltantes = CAMPOS_PROGRESO
    .filter((campo) => !campo.listo(datos))
    .map((campo) => campo.etiqueta);
  return {
    porcentaje: Math.round((listos.length / CAMPOS_PROGRESO.length) * 100),
    faltantes
  };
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
        <div class="preview-empty-icon" aria-hidden="true">◌</div>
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

  const chips = [];
  if (categoria) chips.push(`<span class="preview-chip">${esc(categoria)}</span>`);
  if (subcategoria) chips.push(`<span class="preview-chip">${esc(subcategoria)}</span>`);
  if (urgencia) chips.push(`<span class="preview-chip ${esc(urgencia)}">Urgencia ${esc(urgencia)}</span>`);

  const contacto = reporte.telefono || reporte.correo || "—";
  const ciudadano = !resumen
    ? `
      <section class="preview-section">
        <h4>Ciudadano</h4>
        <div class="preview-grid">
          <div class="preview-field"><span>Nombre</span><strong>${esc(reporte.nombre || "—")}</strong></div>
          <div class="preview-field"><span>Cédula</span><strong>${esc(reporte.cedula || "—")}</strong></div>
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
        <div class="preview-chips">${chips.join("")}</div>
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

function actualizarTitulo() {
  if (reporteGuardado) {
    chatTitleEl.textContent = "Reporte generado";
  } else if (datos.subcategoria) {
    chatTitleEl.textContent = datos.subcategoria;
  } else if ((datos.hechos || []).length) {
    chatTitleEl.textContent = "Reporte en preparación";
  } else {
    chatTitleEl.textContent = "Nuevo reporte";
  }
}

function actualizarEstadoChat() {
  if (busy) {
    chatStatusEl.textContent = "Pensando...";
  } else if (datos.emergencia) {
    chatStatusEl.textContent = "Derivado al 911";
  } else if (datos.fuera_de_alcance) {
    chatStatusEl.textContent = "Fuera de alcance";
  } else if (reporteGuardado) {
    chatStatusEl.textContent = "Reporte generado";
  } else {
    chatStatusEl.textContent = "En línea";
  }
}

function actualizarDatos() {
  const sinDatos = !(datos.hechos || []).length
    && !datos.descripcion
    && !datos.ubicacion
    && !datos.nombre
    && !datos.cedula;

  if (reporteGuardado) {
    actualizarProgreso(100, [], true);
  } else {
    const progreso = calcularProgreso();
    actualizarProgreso(progreso.porcentaje, sinDatos ? [] : progreso.faltantes);
    if (sinDatos) {
      progressMissingEl.textContent = "Cuéntame qué está pasando para comenzar.";
    }
  }

  if (reporteGuardado) {
    renderPreview(reporteGuardado, { guardado: true });
  } else if (!sinDatos) {
    renderPreview(datos);
  } else {
    renderPreview(null);
  }

  actualizarTitulo();
  actualizarEstadoChat();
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
      <button type="button" class="mapa-gps">📍 Usar mi ubicación</button>
      <button type="button" class="mapa-confirmar" disabled>✓ Confirmar ubicación</button>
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
  sendBtn.disabled = value;
  clearBtn.disabled = value;
  newReportBtn.disabled = value;
  modelEl.disabled = value;
  if (geoBtn) geoBtn.disabled = value;
  if (confirmarBtn) confirmarBtn.disabled = value || datos.latitud == null;
  actualizarEstadoChat();
}

function resumirTexto(texto, maximo = 170) {
  const limpio = (texto || "").replace(/\s+/g, " ").trim();
  if (!limpio) return "—";
  return limpio.length > maximo ? limpio.slice(0, maximo - 3) + "..." : limpio;
}

function mostrarAviso(texto, tipo = "ok") {
  avisoEl.textContent = (tipo === "ok" ? "✓ " : "! ") + texto;
  avisoEl.classList.add("visible");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => avisoEl.classList.remove("visible"), 3000);
}

function ocultarAviso() {
  clearTimeout(avisoTimer);
  avisoEl.classList.remove("visible");
  avisoEl.textContent = "";
}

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
}

function cerrarPaneles() {
  historyPanel.classList.remove("is-open");
  previewPanel.classList.remove("is-open");
  panelOverlay.hidden = true;
}

/* =========================================================
   Inicio y envío
   ========================================================= */
function iniciarChat() {
  history = [{ role: "assistant", content: SALUDO }];
  datos = datosVacios();
  reporteGuardado = null;
  reporteSeleccionado = null;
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
  if (!text || busy) return;

  if (reporteGuardado) {
    reporteGuardado = null;
    reporteSeleccionado = null;
    renderHistorial();
    actualizarDatos();
  }

  const model = modelEl.value;
  reporteSeleccionado = null;
  renderHistorial();
  setBusy(true);
  ocultarAviso();
  input.value = "";

  history.push({ role: "user", content: text });
  const userRow = addBubble("user", text);
  const thinkingRow = showThinking();

  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: history.map(({ role, content }) => ({ role, content })),
        datos,
        evento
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
      mostrarAviso(data.reporte_id ? `Reporte #${data.reporte_id} registrado` : "Reporte registrado");
      abrirPanel("preview");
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

clearBtn.addEventListener("click", () => {
  iniciarChat();
  input.focus();
});
newReportBtn.addEventListener("click", () => {
  iniciarChat();
  input.focus();
});

toggleHistoryBtn.addEventListener("click", () => {
  if (historyPanel.classList.contains("is-open")) cerrarPaneles();
  else abrirPanel("history");
});
togglePreviewBtn.addEventListener("click", () => {
  if (previewPanel.classList.contains("is-open")) cerrarPaneles();
  else abrirPanel("preview");
});
closeHistoryBtn.addEventListener("click", cerrarPaneles);
closePreviewBtn.addEventListener("click", cerrarPaneles);
panelOverlay.addEventListener("click", cerrarPaneles);

window.addEventListener("resize", () => {
  if (window.matchMedia("(min-width: 981px)").matches) cerrarPaneles();
});

iniciarChat();
input.focus();
