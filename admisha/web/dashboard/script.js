// Dashboard administrativo GANESHA: KPIs, filtros, mapa de calor, gráficos y exportación.
"use strict";

const RIOBAMBA_CENTER = [-1.6706, -78.6546];
const RIOBAMBA_ZOOM = 13;
const RIOBAMBA_BOUNDS = [[-1.715, -78.710], [-1.625, -78.600]];
const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const DIA_MS = 24 * 60 * 60 * 1000;
const HOUR_LABELS = Array.from({ length: 24 }, (_, hora) => `${String(hora).padStart(2, "0")}:00`);
const PESO_URGENCIA = { alta: 1, media: 0.6, baja: 0.3 };
const CATEGORY_COLORS = [
  "#1D356D", "#86396E", "#C23E73", "#52366F", "#3B5BA9", "#2F7D5A",
  "#B45309", "#9F1239", "#6B7A90", "#A05A87", "#4C6FFF", "#C98A2E",
];
const HEAT_GRADIENT = {
  0.15: "#52366F",
  0.35: "#86396E",
  0.6: "#C23E73",
  0.82: "#B45309",
  1: "#B42318",
};
const ESTADO_META = {
  pendiente: { label: "Pendiente", className: "state-pendiente" },
  "en atencion": { label: "En atención", className: "state-en-atencion" },
  cerrada: { label: "Cerrada", className: "state-cerrada" },
};
const URGENCIA_META = {
  alta: { label: "Alta", color: "#B42318" },
  media: { label: "Media", color: "#B45309" },
  baja: { label: "Baja", color: "#2F7D5A" },
};

const state = {
  catalogo: [],
  reportes: [],
  filtrados: [],
  cargado: false,
  filtros: filtrosVacios(),
  charts: {},
  map: null,
  heat: null,
  exportando: false,
  exportCharts: [],
  exportMap: null,
};

const sesion = window.GaneshaSesion;

if (sesion && sesion.funcionario) {
  iniciar(sesion);
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function filtrosVacios() {
  return {
    buscar: "",
    desde: "",
    hasta: "",
    horaDesde: 0,
    horaHasta: 24,
    categoria: "",
    urgencia: "",
    estado: "",
    ciudadano: "",
  };
}

function el(id) {
  return document.getElementById(id);
}

function crear(tag, className, texto) {
  const nodo = document.createElement(tag);
  if (className) nodo.className = className;
  if (texto !== undefined && texto !== null) nodo.textContent = String(texto);
  return nodo;
}

function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function numero(valor) {
  return new Intl.NumberFormat("es-EC", { maximumFractionDigits: 1 }).format(valor);
}

function porcentaje(parte, total) {
  return total > 0 ? Math.round((parte / total) * 100) : 0;
}

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function debounce(fn, ms = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function fechaUTC(fecha) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fecha || ""));
  if (!partes) return NaN;
  return Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]));
}

function isoUTC(ms) {
  const fecha = new Date(ms);
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, "0");
  const dia = String(fecha.getUTCDate()).padStart(2, "0");
  return `${fecha.getUTCFullYear()}-${mes}-${dia}`;
}

function fechaCorta(fecha) {
  const partes = String(fecha || "").split("-");
  return partes.length === 3 ? `${partes[2]}/${partes[1]}` : "—";
}

function fechaNumerica(fecha) {
  const partes = String(fecha || "").split("-");
  return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : "—";
}

function diasEntre(desde, hasta) {
  const inicio = fechaUTC(desde);
  const fin = fechaUTC(hasta);
  if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) return 1;
  return Math.max(1, Math.round((fin - inicio) / DIA_MS) + 1);
}

function fechaEcuadorISO() {
  try {
    const partes = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Guayaquil",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const mapa = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]));
    return `${mapa.year}-${mapa.month}-${mapa.day}`;
  } catch {
    const hoy = new Date();
    return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`;
  }
}

function fechaHoraEcuador() {
  try {
    return new Intl.DateTimeFormat("es-EC", {
      timeZone: "America/Guayaquil",
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date());
  } catch {
    return new Date().toLocaleString("es-EC", { timeZone: "America/Guayaquil" });
  }
}

function horaTexto(hora) {
  return `${String(Math.min(23, Math.max(0, Number(hora) || 0))).padStart(2, "0")}:00`;
}

function horaFinTexto(hora) {
  const valor = Number(hora);
  return valor >= 24 ? "24:00" : horaTexto(valor);
}

function horaDe(reporte) {
  const directa = Number(reporte.hora);
  if (Number.isFinite(directa)) {
    return Math.min(23, Math.max(0, Math.trunc(directa)));
  }
  const texto = String(reporte.creado_en || "");
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(texto)) {
    const hora = Number(texto.slice(11, 13));
    if (Number.isFinite(hora)) return Math.min(23, Math.max(0, hora));
  }
  return null;
}

function coordenadas(reporte) {
  if (reporte.lat === null || reporte.lat === undefined) return null;
  if (reporte.lon === null || reporte.lon === undefined) return null;
  const lat = Number(reporte.lat);
  const lon = Number(reporte.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

function puntosGeorreferenciados(lista = state.filtrados) {
  return lista
    .map((reporte) => {
      const punto = coordenadas(reporte);
      return punto ? { ...punto, urgencia: reporte.urgencia } : null;
    })
    .filter(Boolean);
}

function estadoInfo(estado) {
  return ESTADO_META[estado] || { label: estado || "—", className: "" };
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function iniciar(sesion) {
  conectarEventos();
  iniciarMapa();
  iniciarGraficos();
  actualizarEtiquetasHora(0, 24);
  cargarCatalogo();
  cargarDashboard();

  window.addEventListener(
    "resize",
    debounce(() => {
      if (state.map) state.map.invalidateSize();
    }, 180)
  );
}

async function cargarCatalogo() {
  try {
    const respuesta = await fetch("/api/admin/catalogo", { headers: sesion.headers() });
    if (respuesta.status === 401) {
      sesion.logout();
      return;
    }
    if (!respuesta.ok) return;
    const data = await respuesta.json();
    state.catalogo = Array.isArray(data.categorias) ? data.categorias : [];
    pintarCategorias();
  } catch {
    // El filtro de categoría conserva únicamente "Todas" si el catálogo no responde.
  }
}

async function cargarDashboard() {
  const errorEl = el("dash-error");
  errorEl.textContent = "";
  try {
    const respuesta = await fetch("/api/admin/dashboard", { headers: sesion.headers() });
    if (respuesta.status === 401) {
      sesion.logout();
      return;
    }
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(
        typeof data.detail === "string" ? data.detail : "No se pudo cargar el dashboard."
      );
    }
    state.reportes = Array.isArray(data.reportes) ? data.reportes : [];
    state.cargado = true;
    pintarCiudadanos();
    aplicarFiltros();
  } catch (error) {
    errorEl.textContent =
      error instanceof TypeError
        ? "No se pudo conectar con el servidor."
        : error.message;
    el("filtros-total").textContent = "0 reportes";
    ["kpi-total", "kpi-pendientes", "kpi-urgencia", "kpi-atencion", "kpi-cerradas", "kpi-ciudadanos"].forEach(
      (id) => {
        el(id).textContent = "—";
      }
    );
  }
}

/* ------------------------------------------------------------------ */
/* Filtros                                                             */
/* ------------------------------------------------------------------ */

function conectarEventos() {
  const buscador = el("filtro-buscar");
  const aplicarBusqueda = debounce(() => {
    state.filtros.buscar = buscador.value;
    aplicarFiltros();
  }, 180);
  buscador.addEventListener("input", aplicarBusqueda);

  const fechaDesde = el("fecha-desde");
  const fechaHasta = el("fecha-hasta");
  const cambiarFechas = (evento) => {
    let desde = fechaDesde.value;
    let hasta = fechaHasta.value;
    if (desde && hasta && desde > hasta) {
      if (evento.target.id === "fecha-desde") hasta = desde;
      else desde = hasta;
      fechaDesde.value = desde;
      fechaHasta.value = hasta;
    }
    state.filtros.desde = desde;
    state.filtros.hasta = hasta;
    aplicarFiltros();
  };
  fechaDesde.addEventListener("change", cambiarFechas);
  fechaHasta.addEventListener("change", cambiarFechas);

  const rangoDesde = el("hora-desde");
  const rangoHasta = el("hora-hasta");
  const cambiarRango = (origen) => {
    let desde = Math.min(24, Math.max(0, Math.trunc(Number(rangoDesde.value) || 0)));
    let hasta = Math.min(24, Math.max(0, Math.trunc(Number(rangoHasta.value) || 0)));
    if (desde >= hasta) {
      if (origen === "desde") desde = Math.max(0, hasta - 1);
      else hasta = Math.min(24, desde + 1);
    }
    rangoDesde.value = String(desde);
    rangoHasta.value = String(hasta);
    state.filtros.horaDesde = desde;
    state.filtros.horaHasta = hasta;
    actualizarEtiquetasHora(desde, hasta);
    aplicarFiltros();
  };
  rangoDesde.addEventListener("input", () => cambiarRango("desde"));
  rangoHasta.addEventListener("input", () => cambiarRango("hasta"));

  el("filtro-categoria").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-value]");
    if (!boton) return;
    state.filtros.categoria = boton.dataset.value;
    marcarChips("filtro-categoria", state.filtros.categoria);
    aplicarFiltros();
  });

  el("filtro-urgencia").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-value]");
    if (!boton) return;
    state.filtros.urgencia = boton.dataset.value;
    marcarChips("filtro-urgencia", state.filtros.urgencia);
    aplicarFiltros();
  });

  el("filtro-estado").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-value]");
    if (!boton) return;
    state.filtros.estado = boton.dataset.value;
    marcarChips("filtro-estado", state.filtros.estado);
    aplicarFiltros();
  });

  el("filtro-ciudadano").addEventListener("change", (evento) => {
    state.filtros.ciudadano = evento.target.value;
    aplicarFiltros();
  });

  el("limpiar").addEventListener("click", limpiarTodo);
  el("centrar-mapa").addEventListener("click", centrarMapa);

  const exportBtn = el("export-btn");
  const exportMenu = el("export-menu");
  const alternarMenu = (mostrar) => {
    exportMenu.hidden = !mostrar;
    exportBtn.setAttribute("aria-expanded", String(mostrar));
  };
  exportBtn.addEventListener("click", (evento) => {
    evento.stopPropagation();
    alternarMenu(exportMenu.hidden);
  });
  exportMenu.addEventListener("click", (evento) => {
    const opcion = evento.target.closest("[data-formato]");
    if (!opcion) return;
    alternarMenu(false);
    exportar(opcion.dataset.formato);
  });
  document.addEventListener("click", (evento) => {
    if (!evento.target.closest(".export-wrap")) alternarMenu(false);
  });
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") alternarMenu(false);
  });
}

function actualizarEtiquetasHora(desde, hasta) {
  el("hora-desde-label").textContent = horaTexto(desde);
  el("hora-hasta-label").textContent = horaFinTexto(hasta);
  const inicio = (Math.min(24, Math.max(0, desde)) / 24) * 100;
  const fin = (Math.min(24, Math.max(0, hasta)) / 24) * 100;
  const relleno = el("range-fill");
  relleno.style.left = `${inicio}%`;
  relleno.style.width = `${Math.max(0, fin - inicio)}%`;
  el("hora-desde").setAttribute("aria-valuetext", horaTexto(desde));
  el("hora-hasta").setAttribute("aria-valuetext", horaFinTexto(hasta));
}

function marcarChips(contenedorId, valor) {
  const contenedor = el(contenedorId);
  if (!contenedor) return;
  contenedor.querySelectorAll("button[data-value]").forEach((boton) => {
    boton.setAttribute("aria-pressed", String(boton.dataset.value === valor));
  });
}

function pintarCategorias() {
  const contenedor = el("filtro-categoria");
  contenedor.replaceChildren();
  contenedor.append(botonChip("", "Todas", state.filtros.categoria === ""));
  state.catalogo.forEach((categoria) => {
    if (!categoria || !categoria.nombre) return;
    contenedor.append(
      botonChip(categoria.nombre, categoria.nombre, state.filtros.categoria === categoria.nombre)
    );
  });
}

function botonChip(valor, etiqueta, activo) {
  const boton = crear("button", "chip", etiqueta);
  boton.type = "button";
  boton.dataset.value = valor;
  boton.setAttribute("aria-pressed", String(Boolean(activo)));
  return boton;
}

function pintarCiudadanos() {
  const select = el("filtro-ciudadano");
  const actual = state.filtros.ciudadano;
  const ciudadanos = new Map();
  state.reportes.forEach((reporte) => {
    if (reporte.ciudadano_id === null || reporte.ciudadano_id === undefined) return;
    if (!ciudadanos.has(String(reporte.ciudadano_id))) {
      ciudadanos.set(String(reporte.ciudadano_id), reporte.ciudadano || "Sin nombre");
    }
  });
  const opciones = [...ciudadanos.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"));

  select.replaceChildren();
  const todas = crear("option", null, "Todos los ciudadanos");
  todas.value = "";
  select.append(todas);
  opciones.forEach(([id, nombre]) => {
    const opcion = crear("option", null, nombre);
    opcion.value = id;
    select.append(opcion);
  });
  select.value = ciudadanos.has(actual) ? actual : "";
}

function limpiarTodo() {
  state.filtros = filtrosVacios();
  el("filtro-buscar").value = "";
  el("fecha-desde").value = "";
  el("fecha-hasta").value = "";
  el("hora-desde").value = "0";
  el("hora-hasta").value = "24";
  actualizarEtiquetasHora(0, 24);
  marcarChips("filtro-categoria", "");
  marcarChips("filtro-urgencia", "");
  marcarChips("filtro-estado", "");
  el("filtro-ciudadano").value = "";
  aplicarFiltros();
  el("filtro-buscar").focus();
}

function hayFiltrosActivos() {
  const filtros = state.filtros;
  return Boolean(
    filtros.buscar ||
    filtros.desde ||
    filtros.hasta ||
    filtros.horaDesde !== 0 ||
    filtros.horaHasta !== 24 ||
    filtros.categoria ||
    filtros.urgencia ||
    filtros.estado ||
    filtros.ciudadano
  );
}

function aplicarFiltros() {
  const filtros = state.filtros;
  const consulta = normalizar(filtros.buscar);

  state.filtrados = state.reportes.filter((reporte) => {
    if (consulta) {
      const texto = normalizar(
        [
          reporte.codigo_seguimiento,
          reporte.ciudadano,
          reporte.ubicacion,
          reporte.subcategoria,
        ].join(" ")
      );
      if (!texto.includes(consulta)) return false;
    }
    if (filtros.desde && String(reporte.fecha || "") < filtros.desde) return false;
    if (filtros.hasta && String(reporte.fecha || "") > filtros.hasta) return false;

    if (filtros.horaDesde !== 0 || filtros.horaHasta !== 24) {
      const hora = horaDe(reporte);
      if (hora === null) return false;
      if (!(hora >= filtros.horaDesde && hora < filtros.horaHasta)) return false;
    }
    if (filtros.categoria && reporte.categoria !== filtros.categoria) return false;
    if (filtros.urgencia && reporte.urgencia !== filtros.urgencia) return false;
    if (filtros.estado && reporte.estado !== filtros.estado) return false;
    if (filtros.ciudadano && String(reporte.ciudadano_id) !== filtros.ciudadano) return false;
    return true;
  });

  actualizarVista();
}

/* ------------------------------------------------------------------ */
/* Render principal                                                    */
/* ------------------------------------------------------------------ */

function actualizarVista() {
  actualizarContador();
  actualizarKpis();
  actualizarMapa();
  actualizarGraficos();
  actualizarResumen();
  actualizarRankings();
  el("limpiar").disabled = !hayFiltrosActivos();
}

function calcularMetricas(lista = state.filtrados) {
  const total = lista.length;
  const pendientes = lista.filter((reporte) => reporte.estado === "pendiente").length;
  const enAtencion = lista.filter((reporte) => reporte.estado === "en atencion").length;
  const cerradas = lista.filter((reporte) => reporte.estado === "cerrada").length;
  const altaUrgencia = lista.filter(
    (reporte) => reporte.urgencia === "alta" && reporte.estado !== "cerrada"
  ).length;
  const georreferenciados = lista.filter((reporte) => coordenadas(reporte)).length;
  const atendidasAcumuladas = lista.filter(
    (reporte) => reporte.estado === "en atencion" || reporte.estado === "cerrada"
  ).length;
  const ciudadanos = new Set(
    lista.map((reporte) =>
      reporte.ciudadano_id !== null && reporte.ciudadano_id !== undefined
        ? String(reporte.ciudadano_id)
        : `nombre:${normalizar(reporte.ciudadano)}`
    )
  ).size;

  return {
    total,
    pendientes,
    enAtencion,
    cerradas,
    altaUrgencia,
    georreferenciados,
    atendidasAcumuladas,
    ciudadanos,
  };
}

function actualizarContador() {
  const total = state.filtrados.length;
  el("filtros-total").textContent = total === 1 ? "1 reporte" : `${numero(total)} reportes`;
}

function actualizarKpis() {
  const metricas = calcularMetricas();
  el("kpi-total").textContent = numero(metricas.total);
  el("kpi-pendientes").textContent = numero(metricas.pendientes);
  el("kpi-urgencia").textContent = numero(metricas.altaUrgencia);
  el("kpi-atencion").textContent = numero(metricas.enAtencion);
  el("kpi-cerradas").textContent = numero(metricas.cerradas);
  el("kpi-ciudadanos").textContent = numero(metricas.ciudadanos);
}

/* ------------------------------------------------------------------ */
/* Mapa                                                                */
/* ------------------------------------------------------------------ */

function crearCapaCalor(puntos, mapa, opciones) {
  if (!mapa || typeof L === "undefined" || typeof L.heatLayer !== "function") {
    return null;
  }

  // leaflet-heat usa getImageData con frecuencia; se crea su contexto 2D con
  // willReadFrequently para evitar el aviso de rendimiento de Canvas2D.
  const getContextOriginal = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (tipo, contexto) {
    if (
      tipo === "2d" &&
      this.classList &&
      this.classList.contains("leaflet-heatmap-layer")
    ) {
      return getContextOriginal.call(this, tipo, {
        ...(contexto || {}),
        willReadFrequently: true,
      });
    }
    return getContextOriginal.call(this, tipo, contexto);
  };

  try {
    return L.heatLayer(puntos, opciones).addTo(mapa);
  } finally {
    HTMLCanvasElement.prototype.getContext = getContextOriginal;
  }
}

function iniciarMapa() {
  if (typeof L === "undefined") {
    const aviso = el("dash-map-empty");
    aviso.hidden = false;
    aviso.textContent = "No se pudo cargar el mapa.";
    return;
  }

  const mapa = L.map("dash-map", { zoomControl: true, scrollWheelZoom: true }).setView(
    RIOBAMBA_CENTER,
    RIOBAMBA_ZOOM
  );

  L.tileLayer(TILE_URL, {
    maxZoom: 19,
    crossOrigin: true,
    attribution: TILE_ATTRIBUTION,
  }).addTo(mapa);

  state.heat = crearCapaCalor([], mapa, {
    radius: 26,
    blur: 22,
    maxZoom: 17,
    minOpacity: 0.35,
    gradient: HEAT_GRADIENT,
  });

  if (!state.heat) {
    const aviso = el("dash-map-empty");
    aviso.hidden = false;
    aviso.textContent = "No se pudo cargar el mapa de calor.";
  }

  state.map = mapa;
  setTimeout(() => mapa.invalidateSize(), 180);
}

function actualizarMapa() {
  const puntos = puntosGeorreferenciados();
  el("map-subtitle").textContent =
    puntos.length === 1
      ? "1 reporte georreferenciado"
      : `${numero(puntos.length)} reportes georreferenciados`;

  if (!state.heat) return;

  state.heat.setLatLngs(
    puntos.map((punto) => [punto.lat, punto.lon, PESO_URGENCIA[punto.urgencia] ?? 0.35])
  );
  const aviso = el("dash-map-empty");
  aviso.hidden = puntos.length > 0;
  if (!puntos.length) aviso.textContent = "Sin datos para este filtro";
}

function centrarMapa() {
  if (state.map) state.map.fitBounds(RIOBAMBA_BOUNDS, { padding: [24, 24] });
}

/* ------------------------------------------------------------------ */
/* Datos de los gráficos                                               */
/* ------------------------------------------------------------------ */

function datosTendencia() {
  const conteo = new Map();
  state.filtrados.forEach((reporte) => {
    if (!reporte.fecha) return;
    conteo.set(reporte.fecha, (conteo.get(reporte.fecha) || 0) + 1);
  });
  if (!conteo.size) return { labels: [], values: [], dates: [] };

  const fechas = [...conteo.keys()].sort();
  const inicio = fechaUTC(fechas[0]);
  const fin = fechaUTC(fechas[fechas.length - 1]);
  if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) {
    return { labels: [], values: [], dates: [] };
  }

  const labels = [];
  const values = [];
  const dates = [];
  for (let dia = inicio; dia <= fin; dia += DIA_MS) {
    const fecha = isoUTC(dia);
    dates.push(fecha);
    labels.push(fechaCorta(fecha));
    values.push(conteo.get(fecha) || 0);
  }
  return { labels, values, dates };
}

function datosHoras() {
  const values = Array(24).fill(0);
  state.filtrados.forEach((reporte) => {
    const hora = horaDe(reporte);
    if (hora !== null) values[hora] += 1;
  });
  const max = Math.max(...values);
  const peak = values.indexOf(max);
  return {
    labels: HOUR_LABELS.slice(),
    values,
    max: max > 0 ? max : 0,
    peak: max > 0 ? peak : 0,
    total: values.reduce((acumulado, valor) => acumulado + valor, 0),
  };
}

function categoriasAgrupadas() {
  const grupos = new Map();
  state.filtrados.forEach((reporte) => {
    const nombre = reporte.categoria || "Sin categoría";
    grupos.set(nombre, (grupos.get(nombre) || 0) + 1);
  });
  return [...grupos.entries()]
    .map(([nombre, total]) => ({ nombre, total }))
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"));
}

function datosFunnel() {
  const metricas = calcularMetricas();
  return {
    labels: ["Pendiente", "En atención", "Cerrada"],
    values: [metricas.total, metricas.atendidasAcumuladas, metricas.cerradas],
    colors: ["#1D356D", "#86396E", "#2F7D5A"],
  };
}

function datosUrgencia() {
  const orden = ["alta", "media", "baja"];
  const conteo = { alta: 0, media: 0, baja: 0 };
  state.filtrados.forEach((reporte) => {
    if (Object.prototype.hasOwnProperty.call(conteo, reporte.urgencia)) {
      conteo[reporte.urgencia] += 1;
    }
  });
  return orden.map((clave) => ({
    clave,
    label: URGENCIA_META[clave].label,
    color: URGENCIA_META[clave].color,
    total: conteo[clave],
  }));
}

function zonasAgrupadas() {
  const grupos = new Map();
  state.filtrados.forEach((reporte) => {
    const punto = coordenadas(reporte);
    if (!punto) return;
    const clave = `${punto.lat.toFixed(3)}|${punto.lon.toFixed(3)}`;
    let grupo = grupos.get(clave);
    if (!grupo) {
      grupo = { lat: punto.lat, lon: punto.lon, total: 0, ubicaciones: new Map() };
      grupos.set(clave, grupo);
    }
    grupo.total += 1;
    const texto = (reporte.ubicacion || "Sin ubicación").trim();
    const llaveUbicacion = normalizar(texto);
    const ubicacion = grupo.ubicaciones.get(llaveUbicacion) || { texto, total: 0 };
    ubicacion.total += 1;
    grupo.ubicaciones.set(llaveUbicacion, ubicacion);
  });

  return [...grupos.values()]
    .map((grupo) => {
      const ubicacion = [...grupo.ubicaciones.values()].sort(
        (a, b) => b.total - a.total || a.texto.localeCompare(b.texto, "es")
      )[0];
      return {
        lat: grupo.lat,
        lon: grupo.lon,
        total: grupo.total,
        ubicacion: ubicacion ? ubicacion.texto : "Sin ubicación",
      };
    })
    .sort((a, b) => b.total - a.total || a.ubicacion.localeCompare(b.ubicacion, "es"))
    .slice(0, 5);
}

function ciudadanosAgrupados() {
  const grupos = new Map();
  state.filtrados.forEach((reporte) => {
    const clave =
      reporte.ciudadano_id !== null && reporte.ciudadano_id !== undefined
        ? String(reporte.ciudadano_id)
        : `nombre:${normalizar(reporte.ciudadano)}`;
    const grupo = grupos.get(clave) || {
      nombre: reporte.ciudadano || "Sin ciudadano",
      total: 0,
    };
    grupo.total += 1;
    grupos.set(clave, grupo);
  });
  return [...grupos.values()]
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, 5);
}

/* ------------------------------------------------------------------ */
/* Gráficos en pantalla                                                */
/* ------------------------------------------------------------------ */

function iniciarGraficos() {
  if (typeof Chart === "undefined") return;

  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.font.size = 10;
  Chart.defaults.color = "#6B7A90";

  const tooltip = {
    backgroundColor: "#1D356D",
    titleFont: { size: 10, weight: "600" },
    bodyFont: { size: 10 },
    padding: 8,
    cornerRadius: 7,
    displayColors: false,
  };

  state.charts.tendencia = new Chart(el("chart-tendencia"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "Reportes",
          data: [],
          fill: true,
          borderColor: "#C23E73",
          backgroundColor: "rgba(194, 62, 115, 0.10)",
          borderWidth: 2,
          tension: 0.34,
          pointRadius: 2.5,
          pointHoverRadius: 4,
          pointBackgroundColor: "#C23E73",
          pointBorderColor: "#FFFFFF",
          pointBorderWidth: 1.5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { display: false }, tooltip },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8, font: { size: 9 } },
        },
        y: {
          beginAtZero: true,
          ticks: { precision: 0, maxTicksLimit: 5, font: { size: 9 } },
          grid: { color: "#EEF2F7" },
          border: { display: false },
        },
      },
    },
  });

  state.charts.horas = new Chart(el("chart-horas"), {
    type: "bar",
    data: {
      labels: HOUR_LABELS.slice(),
      datasets: [
        {
          label: "Reportes",
          data: Array(24).fill(0),
          backgroundColor: "rgba(134, 57, 110, 0.58)",
          borderRadius: 4,
          maxBarThickness: 14,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            maxRotation: 0,
            autoSkip: false,
            font: { size: 8 },
            callback(value, index) {
              return index % 2 === 0 ? HOUR_LABELS[index] : "";
            },
          },
        },
        y: {
          beginAtZero: true,
          ticks: { precision: 0, maxTicksLimit: 5, font: { size: 9 } },
          grid: { color: "#EEF2F7" },
          border: { display: false },
        },
      },
    },
  });

  state.charts.categoria = new Chart(el("chart-categoria"), {
    type: "doughnut",
    data: {
      labels: [],
      datasets: [
        {
          data: [],
          backgroundColor: [],
          borderWidth: 0,
          hoverOffset: 4,
          spacing: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltip,
          displayColors: true,
          callbacks: {
            label(context) {
              return `${context.label}: ${numero(context.parsed)} reportes`;
            },
          },
        },
      },
    },
  });

  state.charts.funnel = new Chart(el("chart-funnel"), {
    type: "bar",
    data: {
      labels: ["Pendiente", "En atención", "Cerrada"],
      datasets: [
        {
          data: [0, 0, 0],
          backgroundColor: ["#1D356D", "#86396E", "#2F7D5A"],
          borderRadius: 6,
          barThickness: 22,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltip,
          callbacks: { label: (context) => `${numero(context.parsed.x)} reportes` },
        },
      },
      scales: {
        x: { beginAtZero: true, ticks: { display: false }, grid: { display: false }, border: { display: false } },
        y: {
          grid: { display: false },
          border: { display: false },
          ticks: { color: "#4E3B59", font: { size: 10.5 } },
        },
      },
    },
  });

  state.charts.urgencia = new Chart(el("chart-urgencia"), {
    type: "bar",
    data: {
      labels: ["Alta", "Media", "Baja"],
      datasets: [
        {
          data: [0, 0, 0],
          backgroundColor: ["#B42318", "#B45309", "#2F7D5A"],
          borderRadius: 5,
          maxBarThickness: 48,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltip,
          callbacks: { label: (context) => `${numero(context.parsed.y)} reportes` },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { font: { size: 10 } },
        },
        y: {
          beginAtZero: true,
          ticks: { precision: 0, maxTicksLimit: 5, font: { size: 9 } },
          grid: { color: "#EEF2F7" },
          border: { display: false },
        },
      },
    },
  });
}

function marcarVacio(canvas, mostrar) {
  if (!canvas) return;
  const caja = canvas.closest(".chart-box, .donut-box, .exp-chart");
  const aviso = caja ? caja.querySelector(".chart-empty") : null;
  canvas.style.visibility = mostrar ? "hidden" : "visible";
  if (aviso) aviso.hidden = !mostrar;
}

function actualizarGraficos() {
  const tendencia = datosTendencia();
  const chartTendencia = state.charts.tendencia;
  if (chartTendencia) {
    marcarVacio(chartTendencia.canvas, tendencia.values.length === 0);
    chartTendencia.data.labels = tendencia.labels;
    chartTendencia.data.datasets[0].data = tendencia.values;
    chartTendencia.update();
  }

  const horas = datosHoras();
  const chartHoras = state.charts.horas;
  if (chartHoras) {
    marcarVacio(chartHoras.canvas, horas.total === 0);
    chartHoras.data.datasets[0].data = horas.values;
    chartHoras.data.datasets[0].backgroundColor = horas.values.map((valor, indice) =>
      horas.total > 0 && indice === horas.peak ? "#C23E73" : "rgba(134, 57, 110, 0.55)"
    );
    chartHoras.update();
  }
  const pico = el("pico-hora");
  if (horas.total > 0) {
    pico.hidden = false;
    pico.textContent = `Pico: ${String(horas.peak).padStart(2, "0")}:00 (${numero(horas.max)} ${
      horas.max === 1 ? "reporte" : "reportes"
    })`;
  } else {
    pico.hidden = true;
    pico.textContent = "";
  }

  const categorias = categoriasAgrupadas();
  const chartCategoria = state.charts.categoria;
  el("donut-total").textContent = numero(state.filtrados.length);
  if (chartCategoria) {
    if (categorias.length) {
      chartCategoria.data.labels = categorias.map((categoria) => categoria.nombre);
      chartCategoria.data.datasets[0].data = categorias.map((categoria) => categoria.total);
      chartCategoria.data.datasets[0].backgroundColor = categorias.map(
        (_, indice) => CATEGORY_COLORS[indice % CATEGORY_COLORS.length]
      );
      chartCategoria.options.plugins.tooltip.enabled = true;
    } else {
      chartCategoria.data.labels = ["Sin datos"];
      chartCategoria.data.datasets[0].data = [1];
      chartCategoria.data.datasets[0].backgroundColor = ["#EDF1F7"];
      chartCategoria.options.plugins.tooltip.enabled = false;
    }
    chartCategoria.update();
  }

  const leyendaCategorias = el("categoria-leyenda");
  leyendaCategorias.replaceChildren();
  if (categorias.length) {
    categorias.forEach((categoria, indice) => {
      const item = crear("li");
      const punto = crear("span", "legend-dot");
      punto.style.backgroundColor = CATEGORY_COLORS[indice % CATEGORY_COLORS.length];
      const nombre = crear("span", "legend-name", categoria.nombre);
      nombre.title = categoria.nombre;
      const total = crear("span", "legend-count", numero(categoria.total));
      item.append(punto, nombre, total);
      leyendaCategorias.append(item);
    });
  } else {
    leyendaCategorias.append(crear("li", "legend-empty", "Sin datos para este filtro"));
  }

  const funnel = datosFunnel();
  const chartFunnel = state.charts.funnel;
  if (chartFunnel) {
    marcarVacio(chartFunnel.canvas, funnel.values[0] === 0);
    chartFunnel.data.datasets[0].data = funnel.values;
    chartFunnel.update();
  }
  const leyendaFunnel = el("funnel-leyenda");
  leyendaFunnel.replaceChildren();
  leyendaFunnel.hidden = funnel.values[0] === 0;
  if (funnel.values[0] > 0) {
    funnel.labels.forEach((etiqueta, indice) => {
      const item = crear("li");
      const punto = crear("span", "legend-dot");
      punto.style.backgroundColor = funnel.colors[indice];
      const porcentajeEtapa = porcentaje(funnel.values[indice], funnel.values[0]);
      item.append(
        punto,
        crear("span", "legend-name", etiqueta),
        crear("span", "legend-count", numero(funnel.values[indice])),
        crear("span", "legend-pct", `${porcentajeEtapa}%`)
      );
      leyendaFunnel.append(item);
    });
  }

  const urgencias = datosUrgencia();
  const chartUrgencia = state.charts.urgencia;
  const totalUrgencias = urgencias.reduce((acumulado, item) => acumulado + item.total, 0);
  if (chartUrgencia) {
    marcarVacio(chartUrgencia.canvas, totalUrgencias === 0);
    chartUrgencia.data.labels = urgencias.map((item) => item.label);
    chartUrgencia.data.datasets[0].data = urgencias.map((item) => item.total);
    chartUrgencia.data.datasets[0].backgroundColor = urgencias.map((item) => item.color);
    chartUrgencia.update();
  }
}

/* ------------------------------------------------------------------ */
/* Resumen y rankings                                                  */
/* ------------------------------------------------------------------ */

function diasDelFiltro() {
  const filtros = state.filtros;
  if (filtros.desde && filtros.hasta) return diasEntre(filtros.desde, filtros.hasta);
  const fechas = state.filtrados
    .map((reporte) => reporte.fecha)
    .filter(Boolean)
    .sort();
  if (fechas.length) return diasEntre(fechas[0], fechas[fechas.length - 1]);
  return 1;
}

function actualizarResumen() {
  const metricas = calcularMetricas();
  el("res-georref").textContent = `${porcentaje(metricas.georreferenciados, metricas.total)}%`;
  el("res-cierre").textContent = `${porcentaje(metricas.cerradas, metricas.total)}%`;
  el("res-promedio").textContent = metricas.total
    ? numero(metricas.total / diasDelFiltro())
    : "0";
  pintarTabla(el("res-tabla"), state.filtrados);
}

function crearCelda(texto) {
  const celda = document.createElement("td");
  celda.textContent = texto === undefined || texto === null ? "—" : String(texto);
  return celda;
}

function pintarTabla(cuerpo, lista) {
  cuerpo.replaceChildren();
  const recientes = [...lista]
    .sort((a, b) => {
      const comparacion = String(b.creado_en || "").localeCompare(String(a.creado_en || ""));
      return comparacion !== 0 ? comparacion : Number(b.id || 0) - Number(a.id || 0);
    })
    .slice(0, 8);

  if (!recientes.length) {
    const fila = document.createElement("tr");
    const celda = crearCelda("Sin datos para este filtro");
    celda.colSpan = 4;
    celda.className = "table-empty";
    fila.append(celda);
    cuerpo.append(fila);
    return;
  }

  recientes.forEach((reporte) => {
    const fila = document.createElement("tr");
    const info = estadoInfo(reporte.estado);
    const estado = crear("span", info.className, info.label);
    const celdaEstado = document.createElement("td");
    celdaEstado.append(estado);
    fila.append(
      crearCelda(fechaNumerica(reporte.fecha)),
      crearCelda(reporte.categoria || "—"),
      crearCelda(reporte.ciudadano || "—"),
      celdaEstado
    );
    cuerpo.append(fila);
  });
}

function actualizarRankings() {
  const zonas = zonasAgrupadas();
  const contenedorZonas = el("lista-zonas");
  contenedorZonas.replaceChildren();
  el("zonas-empty").hidden = zonas.length > 0;
  zonas.forEach((zona, indice) => {
    const item = crear("li", "ranking-item");
    const posicion = crear("span", "ranking-pos", String(indice + 1));
    const principal = crear("div", "ranking-main");
    const nombre = crear("strong", "ranking-name", zona.ubicacion);
    nombre.title = zona.ubicacion;
    principal.append(nombre);
    principal.append(
      crear("small", "ranking-sub", `${zona.lat.toFixed(3)}, ${zona.lon.toFixed(3)}`)
    );
    item.append(posicion, principal, crear("span", "ranking-count", `${numero(zona.total)} rep.`));
    contenedorZonas.append(item);
  });

  const ciudadanos = ciudadanosAgrupados();
  const contenedorCiudadanos = el("lista-ciudadanos");
  contenedorCiudadanos.replaceChildren();
  el("ciudadanos-empty").hidden = ciudadanos.length > 0;
  ciudadanos.forEach((ciudadano, indice) => {
    const item = crear("li", "ranking-item");
    const posicion = crear("span", "ranking-pos", String(indice + 1));
    const principal = crear("div", "ranking-main");
    const nombre = crear("strong", "ranking-name", ciudadano.nombre);
    nombre.title = ciudadano.nombre;
    principal.append(nombre);
    principal.append(crear("small", "ranking-sub", "Ciudadano emisor"));
    item.append(
      posicion,
      principal,
      crear("span", "ranking-count", `${numero(ciudadano.total)} rep.`)
    );
    contenedorCiudadanos.append(item);
  });
}

/* ------------------------------------------------------------------ */
/* Exportación                                                         */
/* ------------------------------------------------------------------ */

async function exportar(formato) {
  if (state.exportando) return;
  if (typeof html2canvas !== "function") {
    el("dash-error").textContent =
      "No se pudo cargar html2canvas. Revisa la conexión e intenta de nuevo.";
    return;
  }
  if (formato === "pdf" && !(window.jspdf && window.jspdf.jsPDF)) {
    el("dash-error").textContent =
      "No se pudo cargar jsPDF. Revisa la conexión e intenta de nuevo.";
    return;
  }

  state.exportando = true;
  el("dash-error").textContent = "";
  el("export-btn").setAttribute("aria-busy", "true");
  document.body.classList.add("exporting");
  el("export-status").hidden = false;

  try {
    await prepararExportacion();
    await prepararMapaExport();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await esperar(300);

    const raiz = el("export-root");
    raiz.scrollTop = 0;
    await esperar(120);
    const pagina1 = await capturarPagina(el("export-page-1"));

    raiz.scrollTop = el("export-page-2").offsetTop - 18;
    await esperar(160);
    const pagina2 = await capturarPagina(el("export-page-2"));

    if (formato === "pdf") {
      descargarPDF(pagina1, pagina2);
    } else {
      await descargarCanvas(pagina1, "dashboard_p1.png");
      await esperar(350);
      await descargarCanvas(pagina2, "dashboard_p2.png");
    }
  } catch (error) {
    console.error(error);
    el("dash-error").textContent =
      "No se pudo generar el reporte. Revisa la conexión e intenta de nuevo.";
  } finally {
    if (state.exportMap) {
      state.exportMap.remove();
      state.exportMap = null;
    }
    state.exportCharts.forEach((chart) => {
      try {
        chart.destroy();
      } catch {
        // El gráfico temporal ya no existe.
      }
    });
    state.exportCharts = [];
    document.body.classList.remove("exporting");
    el("export-status").hidden = true;
    el("export-btn").removeAttribute("aria-busy");
    el("export-root").scrollTop = 0;
    state.exportando = false;
  }
}

async function prepararExportacion() {
  pintarContenidoExportacion();
  await esperar(80);
  crearGraficosExportacion();
  await esperar(120);
}

function pintarContenidoExportacion() {
  const fecha = fechaHoraEcuador();
  el("export-fecha").textContent = fecha;
  el("export-fecha-2").textContent = fecha;

  const metricas = calcularMetricas();
  el("export-kpi-total").textContent = numero(metricas.total);
  el("export-kpi-pendientes").textContent = numero(metricas.pendientes);
  el("export-kpi-urgencia").textContent = numero(metricas.altaUrgencia);
  el("export-kpi-atencion").textContent = numero(metricas.enAtencion);
  el("export-kpi-cerradas").textContent = numero(metricas.cerradas);
  el("export-kpi-ciudadanos").textContent = numero(metricas.ciudadanos);

  const puntos = puntosGeorreferenciados();
  el("export-map-sub").textContent =
    puntos.length === 1
      ? "1 reporte georreferenciado"
      : `${numero(puntos.length)} reportes georreferenciados`;

  el("export-res-georref").textContent = `${porcentaje(
    metricas.georreferenciados,
    metricas.total
  )}%`;
  el("export-res-cierre").textContent = `${porcentaje(metricas.cerradas, metricas.total)}%`;
  el("export-res-promedio").textContent = metricas.total
    ? numero(metricas.total / diasDelFiltro())
    : "0";

  pintarFiltrosExportacion();
  pintarTabla(el("export-tabla"), state.filtrados);
  pintarRankingsExportacion();
  pintarLeyendaCategoriasExportacion();

  const horas = datosHoras();
  const pico = el("export-pico");
  if (horas.total > 0) {
    pico.hidden = false;
    pico.textContent = `Pico: ${String(horas.peak).padStart(2, "0")}:00 (${numero(horas.max)} ${
      horas.max === 1 ? "reporte" : "reportes"
    })`;
  } else {
    pico.hidden = true;
    pico.textContent = "";
  }
}

function pintarFiltrosExportacion() {
  const filtros = state.filtros;
  const elementos = [];
  if (!hayFiltrosActivos()) {
    elementos.push("Todos los reportes");
  } else {
    elementos.push(`Categoría: ${filtros.categoria || "Todas"}`);
    elementos.push(`Urgencia: ${URGENCIA_META[filtros.urgencia]?.label || "Todas"}`);
    elementos.push(`Estado: ${ESTADO_META[filtros.estado]?.label || "Todos"}`);
    const select = el("filtro-ciudadano");
    const opcion = select.options[select.selectedIndex];
    elementos.push(
      `Ciudadano: ${filtros.ciudadano && opcion ? opcion.textContent : "Todos"}`
    );
    elementos.push(
      filtros.desde || filtros.hasta
        ? `Fechas: ${filtros.desde ? fechaNumerica(filtros.desde) : "Inicio"} – ${
            filtros.hasta ? fechaNumerica(filtros.hasta) : "Hoy"
          }`
        : "Fechas: Todas"
    );
    elementos.push(`Hora: ${horaTexto(filtros.horaDesde)} – ${horaFinTexto(filtros.horaHasta)}`);
    if (filtros.buscar) elementos.push(`Búsqueda: "${filtros.buscar}"`);
  }

  const contenedor = el("export-filtros");
  contenedor.replaceChildren();
  elementos.forEach((texto) => contenedor.append(crear("span", "exp-filter", texto)));
}

function pintarRankingsExportacion() {
  const zonas = zonasAgrupadas();
  const listaZonas = el("export-zonas");
  listaZonas.replaceChildren();
  el("export-zonas-empty").hidden = zonas.length > 0;
  zonas.forEach((zona, indice) => {
    const item = crear("li");
    const nombre = crear("span", "exp-rank-name", zona.ubicacion);
    nombre.title = zona.ubicacion;
    item.append(
      crear("span", "exp-rank-pos", String(indice + 1)),
      nombre,
      crear("span", "exp-rank-count", `${numero(zona.total)} rep.`)
    );
    listaZonas.append(item);
  });

  const ciudadanos = ciudadanosAgrupados();
  const listaCiudadanos = el("export-ciudadanos");
  listaCiudadanos.replaceChildren();
  el("export-ciudadanos-empty").hidden = ciudadanos.length > 0;
  ciudadanos.forEach((ciudadano, indice) => {
    const item = crear("li");
    const nombre = crear("span", "exp-rank-name", ciudadano.nombre);
    nombre.title = ciudadano.nombre;
    item.append(
      crear("span", "exp-rank-pos", String(indice + 1)),
      nombre,
      crear("span", "exp-rank-count", `${numero(ciudadano.total)} rep.`)
    );
    listaCiudadanos.append(item);
  });
}

function pintarLeyendaCategoriasExportacion() {
  const categorias = categoriasAgrupadas();
  const contenedor = el("export-categoria-leyenda");
  contenedor.replaceChildren();
  el("export-donut-total").textContent = numero(state.filtrados.length);
  if (!categorias.length) {
    contenedor.append(crear("li", "legend-empty", "Sin datos para este filtro"));
    return;
  }
  categorias.forEach((categoria, indice) => {
    const item = crear("li");
    const punto = crear("span", "legend-dot");
    punto.style.backgroundColor = CATEGORY_COLORS[indice % CATEGORY_COLORS.length];
    const nombre = crear("span", "legend-name", categoria.nombre);
    nombre.title = categoria.nombre;
    item.append(punto, nombre, crear("span", "legend-count", numero(categoria.total)));
    contenedor.append(item);
  });
}

function crearGraficosExportacion() {
  if (typeof Chart === "undefined") return;

  const base = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { display: false }, tooltip: { enabled: false } },
  };

  const tendencia = datosTendencia();
  state.exportCharts.push(
    new Chart(el("export-chart-tendencia"), {
      type: "line",
      data: {
        labels: tendencia.labels,
        datasets: [
          {
            data: tendencia.values,
            borderColor: "#C23E73",
            backgroundColor: "rgba(194, 62, 115, 0.10)",
            fill: true,
            borderWidth: 1.5,
            tension: 0.32,
            pointRadius: 1.2,
            pointHoverRadius: 1.2,
          },
        ],
      },
      options: {
        ...base,
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { font: { size: 6.5 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 },
          },
          y: {
            beginAtZero: true,
            grid: { color: "#EEF2F7" },
            border: { display: false },
            ticks: { font: { size: 6.5 }, precision: 0, maxTicksLimit: 4 },
          },
        },
      },
    })
  );
  marcarVacioExportacion(el("export-chart-tendencia"), tendencia.values.length === 0);

  const horas = datosHoras();
  state.exportCharts.push(
    new Chart(el("export-chart-horas"), {
      type: "bar",
      data: {
        labels: HOUR_LABELS.slice(),
        datasets: [
          {
            data: horas.values,
            backgroundColor: horas.values.map((valor, indice) =>
              horas.total > 0 && indice === horas.peak ? "#C23E73" : "rgba(134, 57, 110, 0.55)"
            ),
            borderRadius: 2,
            maxBarThickness: 8,
          },
        ],
      },
      options: {
        ...base,
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: {
              font: { size: 5.5 },
              maxRotation: 0,
              autoSkip: false,
              callback(value, index) {
                return index % 2 === 0 ? HOUR_LABELS[index].slice(0, 2) : "";
              },
            },
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, font: { size: 5.5 }, maxTicksLimit: 3 },
            grid: { color: "#EEF2F7" },
            border: { display: false },
          },
        },
      },
    })
  );
  marcarVacioExportacion(el("export-chart-horas"), horas.total === 0);

  const categorias = categoriasAgrupadas();
  const categoriaChart = new Chart(el("export-chart-categoria"), {
    type: "doughnut",
    data: {
      labels: categorias.length ? categorias.map((categoria) => categoria.nombre) : ["Sin datos"],
      datasets: [
        {
          data: categorias.length ? categorias.map((categoria) => categoria.total) : [1],
          backgroundColor: categorias.length
            ? categorias.map((_, indice) => CATEGORY_COLORS[indice % CATEGORY_COLORS.length])
            : ["#EDF1F7"],
          borderWidth: 0,
          spacing: 1,
        },
      ],
    },
    options: { ...base, cutout: "68%" },
  });
  state.exportCharts.push(categoriaChart);

  const funnel = datosFunnel();
  state.exportCharts.push(
    new Chart(el("export-chart-funnel"), {
      type: "bar",
      data: {
        labels: funnel.labels.map(
          (etiqueta, indice) => `${etiqueta} (${numero(funnel.values[indice])})`
        ),
        datasets: [
          {
            data: funnel.values,
            backgroundColor: funnel.colors,
            borderRadius: 4,
            barThickness: 15,
          },
        ],
      },
      options: {
        ...base,
        indexAxis: "y",
        scales: {
          x: { beginAtZero: true, ticks: { display: false }, grid: { display: false }, border: { display: false } },
          y: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: "#4E3B59", font: { size: 6.5 } },
          },
        },
      },
    })
  );
  marcarVacioExportacion(el("export-chart-funnel"), funnel.values[0] === 0);

  const urgencias = datosUrgencia();
  state.exportCharts.push(
    new Chart(el("export-chart-urgencia"), {
      type: "bar",
      data: {
        labels: urgencias.map((item) => `${item.label} (${numero(item.total)})`),
        datasets: [
          {
            data: urgencias.map((item) => item.total),
            backgroundColor: urgencias.map((item) => item.color),
            borderRadius: 3,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        ...base,
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { font: { size: 6.5 } },
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, font: { size: 6.5 }, maxTicksLimit: 3 },
            grid: { color: "#EEF2F7" },
            border: { display: false },
          },
        },
      },
    })
  );
  marcarVacioExportacion(
    el("export-chart-urgencia"),
    urgencias.reduce((acumulado, item) => acumulado + item.total, 0) === 0
  );
}

function marcarVacioExportacion(canvas, mostrar) {
  if (!canvas) return;
  const contenedor = canvas.closest(".exp-chart");
  const aviso = contenedor ? contenedor.querySelector(".chart-empty") : null;
  canvas.style.visibility = mostrar ? "hidden" : "visible";
  if (aviso) aviso.hidden = !mostrar;
}

function prepararMapaExport() {
  return new Promise((resolve) => {
    if (typeof L === "undefined") {
      resolve(null);
      return;
    }

    if (state.exportMap) {
      state.exportMap.remove();
      state.exportMap = null;
    }

    const mapa = L.map("export-map", {
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    });
    state.exportMap = mapa;

    const tiles = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(mapa);

    const puntos = puntosGeorreferenciados();
    if (puntos.length) {
      mapa.fitBounds(
        L.latLngBounds(puntos.map((punto) => [punto.lat, punto.lon])).pad(0.18),
        { maxZoom: 15, animate: false }
      );
    } else {
      mapa.fitBounds(RIOBAMBA_BOUNDS, { animate: false });
    }

    crearCapaCalor(
      puntos.map((punto) => [
        punto.lat,
        punto.lon,
        PESO_URGENCIA[punto.urgencia] ?? 0.35,
      ]),
      mapa,
      {
        radius: 26,
        blur: 22,
        maxZoom: 17,
        minOpacity: 0.35,
        gradient: HEAT_GRADIENT,
      }
    );

    let listo = false;
    const finalizar = () => {
      if (listo) return;
      listo = true;
      mapa.invalidateSize(false);
      setTimeout(() => resolve(mapa), 350);
    };

    tiles.once("load", finalizar);
    setTimeout(finalizar, 6500);
    setTimeout(() => mapa.invalidateSize(false), 80);
  });
}

function capturarPagina(pagina) {
  return html2canvas(pagina, {
    backgroundColor: "#F5F7FB",
    scale: 2,
    useCORS: true,
    allowTaint: false,
    logging: false,
    imageTimeout: 15000,
    width: pagina.offsetWidth,
    height: pagina.offsetHeight,
  });
}

function descargarPDF(pagina1, pagina2) {
  const JsPDF = window.jspdf.jsPDF;
  const pdf = new JsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
    compress: true,
  });
  pdf.addImage(pagina1.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 297, 210);
  pdf.addPage("a4", "landscape");
  pdf.addImage(pagina2.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 297, 210);
  pdf.save(`dashboard_ganesha_${fechaEcuadorISO()}.pdf`);
}

function descargarCanvas(canvas, nombre) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("No se pudo generar la imagen."));
        return;
      }
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = nombre;
      document.body.append(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve();
    }, "image/png");
  });
}
