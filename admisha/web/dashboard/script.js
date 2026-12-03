// Dashboard administrativo GANESHA: KPIs, filtros, mapa de calor, gráficos y exportación.
"use strict";

const RIOBAMBA_CENTER = [-1.6706, -78.6546];
const RIOBAMBA_ZOOM = 13;
const RIOBAMBA_BOUNDS = [[-1.715, -78.710], [-1.625, -78.600]];
const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const DIA_MS = 24 * 60 * 60 * 1000;
const DIAS_ATRASO = 7;
const DIAS_ANTIGUEDAD_EXTENDIDA = 30;
const GRID_ZONA = 0.0045;
const DIAS_TENDENCIA_DIARIA = 14;
const HOUR_LABELS = Array.from({ length: 24 }, (_, hora) => `${String(hora).padStart(2, "0")}:00`);
const PESO_URGENCIA = { alta: 1, media: 0.6, baja: 0.3 };
const RANGO_FECHA_LABELS = {
  "7": "Últimos 7 días",
  "30": "Últimos 30 días",
  mes: "Este mes",
  trimestre: "Este trimestre",
  todo: "Todo el período",
};
const ANTIGUEDAD_LABELS = {
  "": "Todos",
  "7": "Abiertos más de 7 días",
  "30": "Abiertos más de 30 días",
};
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
  funcionarios: [],
  reportes: [],
  filtrados: [],
  cargado: false,
  filtros: filtrosVacios(),
  charts: {},
  map: null,
  heat: null,
  exportando: false,
  exportModo: "interno",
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
    desde: "",
    hasta: "",
    rangoFecha: "todo",
    horaDesde: 0,
    horaHasta: 24,
    categoria: "",
    subcategoria: "",
    urgencia: "",
    estado: "",
    funcionario: "",
    antiguedad: "",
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

function fechaHoraUTC(valor) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(valor || ""));
  if (!partes) return NaN;
  return Date.UTC(
    Number(partes[1]),
    Number(partes[2]) - 1,
    Number(partes[3]),
    Number(partes[4]),
    Number(partes[5])
  );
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

function sumarDiasISO(fecha, dias) {
  const base = fechaUTC(fecha);
  return Number.isFinite(base) ? isoUTC(base + dias * DIA_MS) : "";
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

function diasEspera(reporte) {
  const fecha = String(reporte.creado_en || reporte.fecha || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return 0;
  const hoy = fechaUTC(fechaEcuadorISO());
  const creado = fechaUTC(fecha);
  if (!Number.isFinite(hoy) || !Number.isFinite(creado)) return 0;
  return Math.max(0, Math.round((hoy - creado) / DIA_MS));
}

function diasResolucion(reporte) {
  const inicio = fechaHoraUTC(reporte.creado_en);
  const fin = fechaHoraUTC(reporte.cerrado_en);
  if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) return null;
  return (fin - inicio) / DIA_MS;
}

function textoDias(valor) {
  if (!Number.isFinite(valor)) return "Sin datos";
  const redondeado = Math.round(valor * 10) / 10;
  return `${numero(redondeado)} ${redondeado === 1 ? "día" : "días"}`;
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function iniciar(sesion) {
  conectarEventos();
  iniciarMapa();
  iniciarGraficos();
  actualizarEtiquetasHora(0, 24);
  pintarChipsFecha("todo");
  cargarCatalogo();
  cargarDashboard();

  window.addEventListener(
    "resize",
    debounce(() => {
      if (state.map && mapaConTamano(state.map)) {
        state.map.invalidateSize({ pan: false });
        if (state.heat) state.heat.redraw();
      }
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
    state.funcionarios = Array.isArray(data.funcionarios) ? data.funcionarios : [];
    pintarCategorias();
    pintarSubcategorias();
    pintarFuncionarios();
  } catch {
    // Los filtros conservan sus opciones básicas si el catálogo no responde.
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
    el("res-tiempo").textContent = "Sin datos";
    el("res-atrasados").textContent = "0";
    el("res-cierre").textContent = "0%";
  }
}

/* ------------------------------------------------------------------ */
/* Filtros                                                             */
/* ------------------------------------------------------------------ */

function conectarEventos() {
  el("filtro-fecha").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-rango]");
    if (!boton) return;
    aplicarAtajoFecha(boton.dataset.rango);
  });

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
    state.filtros.rangoFecha = !desde && !hasta ? "todo" : "";
    pintarChipsFecha(state.filtros.rangoFecha);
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
    state.filtros.subcategoria = "";
    marcarChips("filtro-categoria", state.filtros.categoria);
    pintarSubcategorias();
    aplicarFiltros();
  });

  el("filtro-subcategoria").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-value]");
    if (!boton) return;
    state.filtros.subcategoria = boton.dataset.value;
    marcarChips("filtro-subcategoria", state.filtros.subcategoria);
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

  el("filtro-antiguedad").addEventListener("click", (evento) => {
    const boton = evento.target.closest("button[data-value]");
    if (!boton) return;
    state.filtros.antiguedad = boton.dataset.value;
    marcarChips("filtro-antiguedad", state.filtros.antiguedad);
    aplicarFiltros();
  });

  el("filtro-funcionario").addEventListener("change", (evento) => {
    state.filtros.funcionario = evento.target.value;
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
    exportar(opcion.dataset.modo, opcion.dataset.formato);
  });
  document.addEventListener("click", (evento) => {
    if (!evento.target.closest(".export-wrap")) alternarMenu(false);
  });
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") alternarMenu(false);
  });
}

function aplicarAtajoFecha(rango) {
  const [desde, hasta] = rangoFechaAtajo(rango);
  state.filtros.desde = desde;
  state.filtros.hasta = hasta;
  state.filtros.rangoFecha = rango;
  el("fecha-desde").value = desde;
  el("fecha-hasta").value = hasta;
  pintarChipsFecha(rango);
  aplicarFiltros();
}

function rangoFechaAtajo(rango) {
  const hoy = fechaEcuadorISO();
  if (rango === "7") return [sumarDiasISO(hoy, -6), hoy];
  if (rango === "30") return [sumarDiasISO(hoy, -29), hoy];
  if (rango === "mes") return [`${hoy.slice(0, 7)}-01`, hoy];
  if (rango === "trimestre") {
    const anio = Number(hoy.slice(0, 4));
    const mes = Number(hoy.slice(5, 7));
    const inicioMes = Math.floor((mes - 1) / 3) * 3 + 1;
    return [`${anio}-${String(inicioMes).padStart(2, "0")}-01`, hoy];
  }
  return ["", ""];
}

function pintarChipsFecha(rango) {
  el("filtro-fecha").querySelectorAll("button[data-rango]").forEach((boton) => {
    boton.setAttribute("aria-pressed", String(boton.dataset.rango === rango));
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

function pintarSubcategorias() {
  const grupo = el("grupo-subcategoria");
  const contenedor = el("filtro-subcategoria");
  const categoria = state.catalogo.find(
    (item) => item && item.nombre === state.filtros.categoria
  );
  const subcategorias = categoria && Array.isArray(categoria.subcategorias)
    ? categoria.subcategorias.filter(Boolean)
    : [];

  if (!state.filtros.categoria || !subcategorias.length) {
    grupo.hidden = true;
    contenedor.replaceChildren();
    state.filtros.subcategoria = "";
    return;
  }

  grupo.hidden = false;
  contenedor.replaceChildren();
  contenedor.append(botonChip("", "Todas", state.filtros.subcategoria === ""));
  subcategorias.forEach((nombre) => {
    contenedor.append(
      botonChip(nombre, nombre, state.filtros.subcategoria === nombre)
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

function pintarFuncionarios() {
  const select = el("filtro-funcionario");
  const actual = state.filtros.funcionario;
  select.replaceChildren();

  const todos = crear("option", null, "Todos");
  todos.value = "";
  const sinAsignar = crear("option", null, "Sin asignar");
  sinAsignar.value = "sin";
  select.append(todos, sinAsignar);

  const ordenados = [...state.funcionarios]
    .filter((funcionario) => funcionario && funcionario.id !== null && funcionario.id !== undefined)
    .sort((a, b) => String(a.nombre || "").localeCompare(String(b.nombre || ""), "es"));

  ordenados.forEach((funcionario) => {
    const opcion = crear("option", null, funcionario.nombre || "Funcionario");
    opcion.value = String(funcionario.id);
    select.append(opcion);
  });

  const existe = [...select.options].some((opcion) => opcion.value === actual);
  select.value = existe ? actual : "";
  if (!existe) state.filtros.funcionario = "";
}

function limpiarTodo() {
  state.filtros = filtrosVacios();
  el("fecha-desde").value = "";
  el("fecha-hasta").value = "";
  el("hora-desde").value = "0";
  el("hora-hasta").value = "24";
  actualizarEtiquetasHora(0, 24);
  pintarChipsFecha("todo");
  marcarChips("filtro-categoria", "");
  marcarChips("filtro-urgencia", "");
  marcarChips("filtro-estado", "");
  marcarChips("filtro-antiguedad", "");
  el("filtro-funcionario").value = "";
  pintarSubcategorias();
  aplicarFiltros();
}

function hayFiltrosActivos() {
  const filtros = state.filtros;
  return Boolean(
    filtros.desde ||
    filtros.hasta ||
    filtros.horaDesde !== 0 ||
    filtros.horaHasta !== 24 ||
    filtros.categoria ||
    filtros.subcategoria ||
    filtros.urgencia ||
    filtros.estado ||
    filtros.funcionario ||
    filtros.antiguedad
  );
}

function aplicarFiltros() {
  const filtros = state.filtros;

  state.filtrados = state.reportes.filter((reporte) => {
    if (filtros.desde && String(reporte.fecha || "") < filtros.desde) return false;
    if (filtros.hasta && String(reporte.fecha || "") > filtros.hasta) return false;

    if (filtros.horaDesde !== 0 || filtros.horaHasta !== 24) {
      const hora = horaDe(reporte);
      if (hora === null) return false;
      if (!(hora >= filtros.horaDesde && hora < filtros.horaHasta)) return false;
    }
    if (filtros.categoria && reporte.categoria !== filtros.categoria) return false;
    if (filtros.subcategoria && reporte.subcategoria !== filtros.subcategoria) return false;
    if (filtros.urgencia && reporte.urgencia !== filtros.urgencia) return false;
    if (filtros.estado && reporte.estado !== filtros.estado) return false;

    if (filtros.funcionario) {
      const asignado = reporte.funcionario_id;
      if (filtros.funcionario === "sin") {
        if (asignado !== null && asignado !== undefined) return false;
      } else if (String(asignado) !== filtros.funcionario) {
        return false;
      }
    }

    if (filtros.antiguedad) {
      const umbral = filtros.antiguedad === "30" ? DIAS_ANTIGUEDAD_EXTENDIDA : DIAS_ATRASO;
      if (reporte.estado === "cerrada" || diasEspera(reporte) <= umbral) return false;
    }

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
  const resoluciones = lista
    .filter((reporte) => reporte.estado === "cerrada" && reporte.cerrado_en)
    .map((reporte) => diasResolucion(reporte))
    .filter((valor) => valor !== null);
  const tiempoPromedio = resoluciones.length
    ? resoluciones.reduce((acumulado, valor) => acumulado + valor, 0) / resoluciones.length
    : null;
  const atrasados = lista.filter(
    (reporte) => reporte.estado !== "cerrada" && diasEspera(reporte) > DIAS_ATRASO
  ).length;

  return {
    total,
    pendientes,
    enAtencion,
    cerradas,
    altaUrgencia,
    atendidasAcumuladas,
    ciudadanos,
    tiempoPromedio,
    atrasados,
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

function mapaConTamano(mapa) {
  const contenedor = mapa && mapa.getContainer ? mapa.getContainer() : null;
  return !!contenedor && contenedor.clientWidth > 0 && contenedor.clientHeight > 0;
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

  const radioCalor = (zoom) =>
    Math.max(18, Math.min(70, 12 + (Number(zoom) - 10) * 7));

  state.heat = crearCapaCalor([], mapa, {
    radius: radioCalor(mapa.getZoom()),
    blur: 22,
    maxZoom: 17,
    max: 1,
    minOpacity: 0.45,
    gradient: HEAT_GRADIENT,
  });

  mapa.on("zoomend", () => {
    if (state.heat) {
      state.heat.setOptions({ radius: radioCalor(mapa.getZoom()) });
    }
  });

  if (!state.heat) {
    const aviso = el("dash-map-empty");
    aviso.hidden = false;
    aviso.textContent = "No se pudo cargar el mapa de calor.";
  }

  state.map = mapa;
  const reajustarMapa = () => {
    if (!state.map || !mapaConTamano(state.map)) return;
    state.map.invalidateSize({ pan: false });
    if (state.heat) state.heat.redraw();
  };
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(reajustarMapa).observe(mapa.getContainer());
  }
  setTimeout(reajustarMapa, 180);
  setTimeout(reajustarMapa, 500);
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
  setTimeout(() => {
    if (state.map) state.map.invalidateSize({ pan: false });
    if (state.heat) state.heat.redraw();
  }, 0);
}

function centrarMapa() {
  if (state.map) state.map.fitBounds(RIOBAMBA_BOUNDS, { padding: [24, 24] });
}

/* ------------------------------------------------------------------ */
/* Datos de los gráficos                                               */
/* ------------------------------------------------------------------ */

function rangoTendencia() {
  const filtros = state.filtros;
  const fechasCreadas = state.filtrados
    .map((reporte) => String(reporte.fecha || ""))
    .filter((fecha) => /^\d{4}-\d{2}-\d{2}$/.test(fecha))
    .sort();
  const fechasCierre = state.filtrados
    .map((reporte) => String(reporte.cerrado_en || "").slice(0, 10))
    .filter((fecha) => /^\d{4}-\d{2}-\d{2}$/.test(fecha))
    .sort();

  let inicio = filtros.desde || fechasCreadas[0] || "";
  let fin = filtros.hasta || "";
  if (!fin) {
    fin = [...fechasCreadas, ...fechasCierre].sort().pop() || "";
  }
  if (!inicio || !fin) return null;
  if (fin < inicio) fin = inicio;

  return {
    inicio,
    fin,
    dias: diasEntre(inicio, fin),
  };
}

function lunesDe(fecha) {
  const ms = fechaUTC(fecha);
  if (!Number.isFinite(ms)) return "";
  const dia = new Date(ms).getUTCDay();
  const desplazamiento = (dia + 6) % 7;
  return isoUTC(ms - desplazamiento * DIA_MS);
}

function datosTendencia() {
  const rango = rangoTendencia();
  if (!rango) {
    return { labels: [], recibidos: [], cerrados: [], granularidad: "dia", dates: [] };
  }

  const granularidad = rango.dias <= DIAS_TENDENCIA_DIARIA ? "dia" : "semana";
  const recibidos = new Map();
  const cerrados = new Map();
  const enRango = (fecha) => fecha >= rango.inicio && fecha <= rango.fin;

  state.filtrados.forEach((reporte) => {
    const fecha = String(reporte.fecha || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !enRango(fecha)) return;
    const clave = granularidad === "dia" ? fecha : lunesDe(fecha);
    if (!clave) return;
    recibidos.set(clave, (recibidos.get(clave) || 0) + 1);
  });

  state.filtrados.forEach((reporte) => {
    const fecha = String(reporte.cerrado_en || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !enRango(fecha)) return;
    const clave = granularidad === "dia" ? fecha : lunesDe(fecha);
    if (!clave) return;
    cerrados.set(clave, (cerrados.get(clave) || 0) + 1);
  });

  const labels = [];
  const serieRecibidos = [];
  const serieCerrados = [];
  const dates = [];
  const inicioMs = fechaUTC(granularidad === "dia" ? rango.inicio : lunesDe(rango.inicio));
  const finMs = fechaUTC(rango.fin);
  const paso = granularidad === "dia" ? DIA_MS : 7 * DIA_MS;

  for (let cursor = inicioMs; cursor <= finMs; cursor += paso) {
    const fecha = isoUTC(cursor);
    dates.push(fecha);
    labels.push(fechaCorta(fecha));
    serieRecibidos.push(recibidos.get(fecha) || 0);
    serieCerrados.push(cerrados.get(fecha) || 0);
  }

  return {
    labels,
    recibidos: serieRecibidos,
    cerrados: serieCerrados,
    granularidad,
    dates,
    inicio: rango.inicio,
    fin: rango.fin,
  };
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
    labels: ["Recibidos", "Atendidos", "Cerrados"],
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

function subcategoriasAgrupadas() {
  const grupos = new Map();
  state.filtrados.forEach((reporte) => {
    const nombre = reporte.subcategoria || "Sin subcategoría";
    const grupo = grupos.get(nombre) || { nombre, total: 0, abiertos: 0 };
    grupo.total += 1;
    if (reporte.estado !== "cerrada") grupo.abiertos += 1;
    grupos.set(nombre, grupo);
  });

  return {
    total: state.filtrados.length,
    items: [...grupos.values()]
      .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"))
      .slice(0, 5),
  };
}

function celdaZona(valor) {
  return Math.round(Number(valor) / GRID_ZONA) * GRID_ZONA;
}

function zonasAgrupadas(opciones = {}) {
  const minimo = Number.isFinite(opciones.minimo) ? opciones.minimo : 1;
  const grupos = new Map();

  state.filtrados.forEach((reporte) => {
    const punto = coordenadas(reporte);
    if (!punto) return;
    const latCelda = celdaZona(punto.lat);
    const lonCelda = celdaZona(punto.lon);
    const clave = `${latCelda.toFixed(4)}|${lonCelda.toFixed(4)}`;
    let grupo = grupos.get(clave);
    if (!grupo) {
      grupo = {
        lat: latCelda,
        lon: lonCelda,
        total: 0,
        abiertos: 0,
        ubicaciones: new Map(),
      };
      grupos.set(clave, grupo);
    }
    grupo.total += 1;
    if (reporte.estado !== "cerrada") grupo.abiertos += 1;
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
        abiertos: grupo.abiertos,
        ubicacion: ubicacion ? ubicacion.texto : "Sin ubicación",
      };
    })
    .filter((zona) => zona.total >= minimo)
    .sort((a, b) => b.total - a.total || a.ubicacion.localeCompare(b.ubicacion, "es"))
    .slice(0, 5);
}

function cargaFuncionarios() {
  const grupos = new Map();

  state.filtrados.forEach((reporte) => {
    const asignado = reporte.funcionario_id !== null && reporte.funcionario_id !== undefined;
    const clave = asignado ? `funcionario:${reporte.funcionario_id}` : "sin";
    const grupo = grupos.get(clave) || {
      clave,
      nombre: asignado ? reporte.funcionario || "Funcionario" : "Sin asignar",
      total: 0,
      abiertos: 0,
      cerrados: 0,
    };
    grupo.total += 1;
    if (reporte.estado === "cerrada") grupo.cerrados += 1;
    else grupo.abiertos += 1;
    grupos.set(clave, grupo);
  });

  const sinAsignar = grupos.get("sin") || {
    clave: "sin",
    nombre: "Sin asignar",
    total: 0,
    abiertos: 0,
    cerrados: 0,
  };
  const asignados = [...grupos.values()]
    .filter((grupo) => grupo.clave !== "sin")
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"));

  return [...asignados, sinAsignar];
}

function casosCriticos() {
  return state.filtrados
    .filter((reporte) => reporte.urgencia === "alta" && reporte.estado !== "cerrada")
    .map((reporte) => ({ reporte, dias: diasEspera(reporte) }))
    .sort(
      (a, b) =>
        b.dias - a.dias ||
        String(a.reporte.creado_en || "").localeCompare(String(b.reporte.creado_en || ""))
    )
    .slice(0, 8);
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
          label: "Recibidos",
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
        {
          label: "Cerrados",
          data: [],
          fill: false,
          borderColor: "#2F7D5A",
          backgroundColor: "rgba(47, 125, 90, 0.08)",
          borderWidth: 2,
          borderDash: [5, 4],
          tension: 0.34,
          pointRadius: 2,
          pointHoverRadius: 4,
          pointBackgroundColor: "#2F7D5A",
          pointBorderColor: "#FFFFFF",
          pointBorderWidth: 1.5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: {
            boxWidth: 8,
            boxHeight: 8,
            usePointStyle: true,
            font: { size: 9 },
          },
        },
        tooltip,
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 10, font: { size: 9 } },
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
          position: "nearest",
          yAlign: "bottom",
          caretPadding: 18,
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
      labels: ["Recibidos", "Atendidos", "Cerrados"],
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

  state.charts.funcionario = new Chart(el("chart-funcionario"), {
    type: "bar",
    data: {
      labels: [],
      datasets: [
        {
          label: "Abiertos",
          data: [],
          backgroundColor: "rgba(134, 57, 110, 0.82)",
          borderRadius: 4,
          maxBarThickness: 18,
        },
        {
          label: "Cerrados",
          data: [],
          backgroundColor: "rgba(47, 125, 90, 0.82)",
          borderRadius: 4,
          maxBarThickness: 18,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: "top",
          labels: { boxWidth: 8, boxHeight: 8, usePointStyle: true, font: { size: 9 } },
        },
        tooltip: {
          ...tooltip,
          displayColors: true,
          callbacks: {
            label: (context) => `${context.dataset.label}: ${numero(context.parsed.x)}`,
            footer: (items) => {
              if (!items.length) return "";
              const total = items.reduce((acumulado, item) => acumulado + item.parsed.x, 0);
              return `Total: ${numero(total)} reportes`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          beginAtZero: true,
          ticks: { precision: 0, maxTicksLimit: 5, font: { size: 9 } },
          grid: { color: "#EEF2F7" },
          border: { display: false },
        },
        y: {
          stacked: true,
          grid: { display: false },
          border: { display: false },
          ticks: { color: "#4E3B59", font: { size: 9.5 } },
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
  const totalTendencia = [...tendencia.recibidos, ...tendencia.cerrados].reduce(
    (acumulado, valor) => acumulado + valor,
    0
  );
  if (chartTendencia) {
    marcarVacio(chartTendencia.canvas, totalTendencia === 0);
    chartTendencia.data.labels = tendencia.labels;
    chartTendencia.data.datasets[0].data = tendencia.recibidos;
    chartTendencia.data.datasets[1].data = tendencia.cerrados;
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
    chartFunnel.data.labels = funnel.labels;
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

  const carga = cargaFuncionarios();
  const chartFuncionario = state.charts.funcionario;
  if (chartFuncionario) {
    marcarVacio(chartFuncionario.canvas, state.filtrados.length === 0);
    chartFuncionario.data.labels = carga.map((grupo) => grupo.nombre);
    chartFuncionario.data.datasets[0].data = carga.map((grupo) => grupo.abiertos);
    chartFuncionario.data.datasets[1].data = carga.map((grupo) => grupo.cerrados);
    chartFuncionario.update();
  }
}

/* ------------------------------------------------------------------ */
/* Resumen y rankings                                                  */
/* ------------------------------------------------------------------ */

function actualizarResumen() {
  const metricas = calcularMetricas();
  el("res-tiempo").textContent = textosMetricas(metricas).tiempo;
  el("res-atrasados").textContent = numero(metricas.atrasados);
  el("res-cierre").textContent = `${porcentaje(metricas.cerradas, metricas.total)}%`;
  pintarTablaCriticos(el("res-tabla"));
}

function textosMetricas(metricas) {
  return {
    tiempo: metricas.tiempoPromedio === null ? "Sin datos" : textoDias(metricas.tiempoPromedio),
    atrasados: numero(metricas.atrasados),
    cierre: `${porcentaje(metricas.cerradas, metricas.total)}%`,
  };
}

function crearCelda(texto) {
  const celda = document.createElement("td");
  celda.textContent = texto === undefined || texto === null ? "—" : String(texto);
  return celda;
}

function crearCeldaClamp(texto) {
  const celda = document.createElement("td");
  celda.append(
    crear("span", "cell-clamp", texto === undefined || texto === null ? "—" : String(texto))
  );
  return celda;
}

function pintarTablaCriticos(cuerpo) {
  cuerpo.replaceChildren();
  const casos = casosCriticos();

  if (!casos.length) {
    const fila = document.createElement("tr");
    const celda = crearCelda("Sin casos críticos pendientes");
    celda.colSpan = 5;
    celda.className = "table-empty";
    fila.append(celda);
    cuerpo.append(fila);
    return;
  }

  casos.forEach(({ reporte, dias }) => {
    const fila = document.createElement("tr");
    const info = estadoInfo(reporte.estado);
    const estado = crear("span", info.className, info.label);
    const celdaEstado = document.createElement("td");
    celdaEstado.append(estado);
    const codigo = crearCelda(reporte.codigo_seguimiento || "—");
    const subcategoria = crearCeldaClamp(reporte.subcategoria || "—");
    const ubicacion = crearCeldaClamp(reporte.ubicacion || "—");
    codigo.title = codigo.textContent;
    subcategoria.title = subcategoria.textContent;
    ubicacion.title = ubicacion.textContent;
    fila.append(
      codigo,
      subcategoria,
      ubicacion,
      crearCelda(dias),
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
      crear(
        "small",
        "ranking-sub",
        `${numero(zona.abiertos)} abiertos · ${zona.lat.toFixed(4)}, ${zona.lon.toFixed(4)}`
      )
    );
    item.append(posicion, principal, crear("span", "ranking-count", `${numero(zona.total)} rep.`));
    contenedorZonas.append(item);
  });

  const problemas = subcategoriasAgrupadas();
  const contenedorProblemas = el("lista-problemas");
  contenedorProblemas.replaceChildren();
  el("problemas-empty").hidden = problemas.items.length > 0;
  problemas.items.forEach((problema, indice) => {
    const item = crear("li", "ranking-item");
    const posicion = crear("span", "ranking-pos", String(indice + 1));
    const principal = crear("div", "ranking-main");
    const nombre = crear("strong", "ranking-name", problema.nombre);
    nombre.title = problema.nombre;
    principal.append(nombre);
    principal.append(
      crear(
        "small",
        "ranking-sub",
        `${porcentaje(problema.total, problemas.total)}% del total · ${numero(
          problema.abiertos
        )} abiertos`
      )
    );
    item.append(
      posicion,
      principal,
      crear("span", "ranking-count", numero(problema.total))
    );
    contenedorProblemas.append(item);
  });
}

/* ------------------------------------------------------------------ */
/* Exportación                                                         */
/* ------------------------------------------------------------------ */

function nombreArchivo(modo, extension) {
  return `dashboard_ganesha_${modo}_${fechaEcuadorISO()}.${extension}`;
}

function nombrePagina(modo, pagina) {
  return `dashboard_ganesha_${modo}_${fechaEcuadorISO()}_p${pagina}.png`;
}

async function exportar(modo, formato) {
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
  state.exportModo = modo === "publico" ? "publico" : "interno";
  el("dash-error").textContent = "";
  el("export-btn").setAttribute("aria-busy", "true");
  el("export-status-copy").textContent =
    state.exportModo === "publico"
      ? "Preparando la versión pública sin datos personales."
      : "Preparando las páginas, los gráficos y el mapa.";
  document.body.classList.add("exporting");
  el("export-status").hidden = false;

  try {
    await prepararExportacion(state.exportModo);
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
      descargarPDF(pagina1, pagina2, state.exportModo);
    } else {
      await descargarCanvas(pagina1, nombrePagina(state.exportModo, 1));
      await esperar(350);
      await descargarCanvas(pagina2, nombrePagina(state.exportModo, 2));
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
    el("export-root").classList.remove("modo-publico");
    el("export-status").hidden = true;
    el("export-btn").removeAttribute("aria-busy");
    el("export-root").scrollTop = 0;
    state.exportando = false;
  }
}

async function prepararExportacion(modo) {
  pintarContenidoExportacion(modo);
  await esperar(80);
  crearGraficosExportacion(modo);
  await esperar(120);
}

function pintarContenidoExportacion(modo) {
  const publico = modo === "publico";
  const metricas = calcularMetricas();
  const textos = textosMetricas(metricas);
  const fecha = fechaHoraEcuador();

  el("export-root").classList.toggle("modo-publico", publico);
  el("export-modo-titulo").textContent = publico ? "Reporte público" : "Reporte interno";
  el("export-modo-titulo-2").textContent = publico ? "Análisis público" : "Análisis interno";
  el("export-fecha").textContent = fecha;
  el("export-fecha-2").textContent = fecha;
  el("export-nota-1").hidden = !publico;
  el("export-nota-2").hidden = !publico;

  el("export-card-resumen").hidden = publico;
  el("export-card-horas").hidden = publico;
  el("export-card-funcionario").hidden = publico;

  pintarKpisExportacion(publico, metricas, textos);
  el("export-res-tiempo").textContent = textos.tiempo;
  el("export-res-atrasados").textContent = textos.atrasados;
  el("export-res-cierre").textContent = textos.cierre;

  const puntos = puntosGeorreferenciados();
  el("export-map-sub").textContent =
    puntos.length === 1
      ? "1 reporte georreferenciado"
      : `${numero(puntos.length)} reportes georreferenciados`;

  pintarFiltrosExportacion(modo);

  const cuerpoTabla = el("export-tabla");
  if (publico) {
    cuerpoTabla.replaceChildren();
    const canvasFuncionario = el("export-chart-funcionario");
    const contexto = canvasFuncionario.getContext("2d");
    contexto.clearRect(0, 0, canvasFuncionario.width, canvasFuncionario.height);
  } else {
    pintarTablaCriticos(cuerpoTabla);
  }

  pintarRankingsExportacion(modo);
  pintarLeyendaCategoriasExportacion();

  const horas = datosHoras();
  const pico = el("export-pico");
  if (!publico && horas.total > 0) {
    pico.hidden = false;
    pico.textContent = `Pico: ${String(horas.peak).padStart(2, "0")}:00 (${numero(horas.max)} ${
      horas.max === 1 ? "reporte" : "reportes"
    })`;
  } else {
    pico.hidden = true;
    pico.textContent = "";
  }
}

function pintarKpisExportacion(publico, metricas, textos) {
  const items = publico
    ? [
        ["Total recibido", numero(metricas.total)],
        ["Atendidos", numero(metricas.atendidasAcumuladas)],
        ["Cerrados", numero(metricas.cerradas)],
        ["Tasa de cierre", textos.cierre],
        ["Tiempo promedio", textos.tiempo],
        ["Atrasados", numero(metricas.atrasados)],
      ]
    : [
        ["Total analizado", numero(metricas.total)],
        ["Pendientes", numero(metricas.pendientes)],
        ["Alta urgencia", numero(metricas.altaUrgencia)],
        ["En atención", numero(metricas.enAtencion)],
        ["Cerradas", numero(metricas.cerradas)],
        ["Ciudadanos activos", numero(metricas.ciudadanos)],
      ];

  items.forEach(([etiqueta, valor], indice) => {
    el(`export-kpi-label-${indice + 1}`).textContent = etiqueta;
    el(`export-kpi-value-${indice + 1}`).textContent = valor;
  });
}

function pintarFiltrosExportacion(modo) {
  const filtros = state.filtros;
  const partes = [];
  const publico = modo === "publico";

  if (filtros.rangoFecha && filtros.rangoFecha !== "todo") {
    partes.push(RANGO_FECHA_LABELS[filtros.rangoFecha] || "Rango personalizado");
  } else if (filtros.desde || filtros.hasta) {
    partes.push(
      `Del ${filtros.desde ? fechaNumerica(filtros.desde) : "inicio"} al ${
        filtros.hasta ? fechaNumerica(filtros.hasta) : "hoy"
      }`
    );
  } else {
    partes.push("Todo el período");
  }

  partes.push(filtros.categoria || "Todas las categorías");
  if (filtros.categoria && filtros.subcategoria) partes.push(filtros.subcategoria);
  partes.push(
    filtros.urgencia
      ? `Urgencia ${URGENCIA_META[filtros.urgencia]?.label.toLowerCase() || filtros.urgencia}`
      : "Todas las urgencias"
  );
  partes.push(
    filtros.estado
      ? `Estado ${ESTADO_META[filtros.estado]?.label || filtros.estado}`
      : "Todos los estados"
  );
  if (filtros.antiguedad) {
    partes.push(ANTIGUEDAD_LABELS[filtros.antiguedad]);
  }
  if (!publico && filtros.funcionario) {
    const select = el("filtro-funcionario");
    const opcion = [...select.options].find((item) => item.value === filtros.funcionario);
    partes.push(`Funcionario: ${opcion ? opcion.textContent : "Todos"}`);
  }
  if (filtros.horaDesde !== 0 || filtros.horaHasta !== 24) {
    partes.push(`Hora: ${horaTexto(filtros.horaDesde)} – ${horaFinTexto(filtros.horaHasta)}`);
  }

  el("export-filtros").textContent = partes.filter(Boolean).join(" · ");
}

function pintarRankingsExportacion(modo) {
  const publico = modo === "publico";
  const zonas = zonasAgrupadas({ minimo: publico ? 3 : 1 });
  const listaZonas = el("export-zonas");
  listaZonas.replaceChildren();
  const vacioZonas = el("export-zonas-empty");
  vacioZonas.hidden = zonas.length > 0;
  vacioZonas.textContent = publico
    ? "Sin zonas con concentración suficiente"
    : "Sin datos para este filtro";

  zonas.forEach((zona, indice) => {
    const item = crear("li");
    const principal = crear("div", "exp-rank-main");
    const nombre = crear("span", "exp-rank-name", zona.ubicacion);
    nombre.title = zona.ubicacion;
    principal.append(nombre);
    principal.append(
      crear(
        "small",
        "exp-rank-sub",
        publico
          ? `${numero(zona.abiertos)} abiertos`
          : `${numero(zona.abiertos)} abiertos · ${zona.lat.toFixed(4)}, ${zona.lon.toFixed(4)}`
      )
    );
    item.append(
      crear("span", "exp-rank-pos", String(indice + 1)),
      principal,
      crear("span", "exp-rank-count", `${numero(zona.total)} rep.`)
    );
    listaZonas.append(item);
  });

  const problemas = subcategoriasAgrupadas();
  const listaProblemas = el("export-problemas");
  listaProblemas.replaceChildren();
  el("export-problemas-empty").hidden = problemas.items.length > 0;
  problemas.items.forEach((problema, indice) => {
    const item = crear("li");
    const principal = crear("div", "exp-rank-main");
    const nombre = crear("span", "exp-rank-name", problema.nombre);
    nombre.title = problema.nombre;
    principal.append(nombre);
    principal.append(
      crear(
        "small",
        "exp-rank-sub",
        `${porcentaje(problema.total, problemas.total)}% del total · ${numero(
          problema.abiertos
        )} abiertos`
      )
    );
    item.append(
      crear("span", "exp-rank-pos", String(indice + 1)),
      principal,
      crear("span", "exp-rank-count", numero(problema.total))
    );
    listaProblemas.append(item);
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

function crearGraficosExportacion(modo) {
  if (typeof Chart === "undefined") return;

  const publico = modo === "publico";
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
            label: "Recibidos",
            data: tendencia.recibidos,
            borderColor: "#C23E73",
            backgroundColor: "rgba(194, 62, 115, 0.10)",
            fill: true,
            borderWidth: 1.5,
            tension: 0.32,
            pointRadius: 1.2,
            pointHoverRadius: 1.2,
          },
          {
            label: "Cerrados",
            data: tendencia.cerrados,
            borderColor: "#2F7D5A",
            backgroundColor: "rgba(47, 125, 90, 0.08)",
            fill: false,
            borderWidth: 1.5,
            borderDash: [4, 3],
            tension: 0.32,
            pointRadius: 1.2,
            pointHoverRadius: 1.2,
          },
        ],
      },
      options: {
        ...base,
        plugins: {
          legend: {
            display: true,
            position: "bottom",
            labels: {
              boxWidth: 6,
              boxHeight: 6,
              usePointStyle: true,
              font: { size: 6.5 },
              padding: 6,
            },
          },
          tooltip: { enabled: false },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { font: { size: 6.5 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 },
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
  marcarVacioExportacion(
    el("export-chart-tendencia"),
    [...tendencia.recibidos, ...tendencia.cerrados].reduce(
      (acumulado, valor) => acumulado + valor,
      0
    ) === 0
  );

  if (!publico) {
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
  }

  const categorias = categoriasAgrupadas();
  state.exportCharts.push(
    new Chart(el("export-chart-categoria"), {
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
    })
  );

  const funnel = datosFunnel();
  state.exportCharts.push(
    new Chart(el("export-chart-funnel"), {
      type: "bar",
      data: {
        labels: funnel.labels.map(
          (etiqueta, indice) =>
            `${etiqueta} (${numero(funnel.values[indice])} · ${porcentaje(
              funnel.values[indice],
              funnel.values[0]
            )}%)`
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
            ticks: { color: "#4E3B59", font: { size: 6.2 } },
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

  if (!publico) {
    const carga = cargaFuncionarios();
    state.exportCharts.push(
      new Chart(el("export-chart-funcionario"), {
        type: "bar",
        data: {
          labels: carga.map((grupo) => grupo.nombre),
          datasets: [
            {
              label: "Abiertos",
              data: carga.map((grupo) => grupo.abiertos),
              backgroundColor: "rgba(134, 57, 110, 0.82)",
              borderRadius: 3,
              maxBarThickness: 12,
            },
            {
              label: "Cerrados",
              data: carga.map((grupo) => grupo.cerrados),
              backgroundColor: "rgba(47, 125, 90, 0.82)",
              borderRadius: 3,
              maxBarThickness: 12,
            },
          ],
        },
        options: {
          ...base,
          indexAxis: "y",
          plugins: {
            legend: {
              display: true,
              position: "top",
              labels: {
                boxWidth: 6,
                boxHeight: 6,
                usePointStyle: true,
                font: { size: 6.5 },
                padding: 5,
              },
            },
            tooltip: { enabled: false },
          },
          scales: {
            x: {
              stacked: true,
              beginAtZero: true,
              ticks: { precision: 0, font: { size: 6 }, maxTicksLimit: 3 },
              grid: { color: "#EEF2F7" },
              border: { display: false },
            },
            y: {
              stacked: true,
              grid: { display: false },
              border: { display: false },
              ticks: { font: { size: 6.2 } },
            },
          },
        },
      })
    );
    marcarVacioExportacion(el("export-chart-funcionario"), state.filtrados.length === 0);
  }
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

    const capaCalor = crearCapaCalor(
      puntos.map((punto) => [
        punto.lat,
        punto.lon,
        PESO_URGENCIA[punto.urgencia] ?? 0.35,
      ]),
      mapa,
      {
        radius: 30,
        blur: 22,
        maxZoom: 17,
        max: 1,
        minOpacity: 0.45,
        gradient: HEAT_GRADIENT,
      }
    );

    let listo = false;
    let intentos = 0;
    const terminar = () => {
      if (listo) return;
      listo = true;
      mapa.invalidateSize({ pan: false });
      if (capaCalor) capaCalor.redraw();
      setTimeout(() => resolve(mapa), 350);
    };
    const finalizar = () => {
      if (listo) return;
      const imagenes = [...document.querySelectorAll("#export-map img.leaflet-tile")];
      const pendientes = imagenes.filter(
        (imagen) => !imagen.complete || imagen.naturalWidth === 0
      );
      if ((imagenes.length === 0 || pendientes.length > 0) && intentos < 35) {
        intentos += 1;
        setTimeout(finalizar, 200);
        return;
      }
      terminar();
    };

    tiles.once("load", () => setTimeout(finalizar, 150));
    setTimeout(finalizar, 600);
    setTimeout(terminar, 8000);
    setTimeout(() => {
      mapa.invalidateSize({ pan: false });
      if (capaCalor) capaCalor.redraw();
    }, 80);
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

function descargarPDF(pagina1, pagina2, modo) {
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
  pdf.save(nombreArchivo(modo, "pdf"));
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



/* Botón de IA por gráfico */
const INSIGHT_URL = "/api/admin/dashboard/insight";
const INSIGHT_MAPA_GRAFICOS = [
  [/tendencia/i, "tendencia"],
  [/hora/i, "horas"],
  [/composición por categoría/i, "categorias"],
  [/estado de atención/i, "estado"],
  [/urgencia/i, "urgencia"],
  [/problemas más frecuentes/i, "problemas"],
  [/zonas con mayor concentración/i, "zonas"],
  [/mapa de calor/i, "mapa"],
  [/carga por funcionario/i, "funcionario"],
];

function insightClave(titulo) {
  const encontrado = INSIGHT_MAPA_GRAFICOS.find(([patron]) => patron.test(titulo || ""));
  return encontrado ? encontrado[1] : null;
}

function insightCerrar() {
  document.querySelectorAll(".insight-popover").forEach((popover) => {
    popover.hidden = true;
  });
}

function insightCrearPopover() {
  const popover = document.createElement("section");
  popover.className = "insight-popover";
  popover.hidden = true;
  const cabecera = document.createElement("header");
  const titulo = document.createElement("strong");
  titulo.textContent = "Análisis IA";
  const cerrar = document.createElement("button");
  cerrar.type = "button";
  cerrar.className = "insight-close";
  cerrar.setAttribute("aria-label", "Cerrar análisis");
  cerrar.textContent = "×";
  cabecera.append(titulo, cerrar);
  const carga = document.createElement("p");
  carga.className = "insight-loading";
  carga.textContent = "Analizando datos agregados…";
  const secciones = document.createElement("div");
  secciones.className = "insight-sections";
  secciones.hidden = true;
  const hMuestra = document.createElement("h4");
  hMuestra.textContent = "Qué muestra";
  const pMuestra = document.createElement("p");
  pMuestra.className = "insight-muestra";
  const hSignifica = document.createElement("h4");
  hSignifica.textContent = "Qué significa";
  const pSignifica = document.createElement("p");
  pSignifica.className = "insight-significa";
  const aviso = document.createElement("p");
  aviso.className = "insight-disclaimer";
  aviso.textContent = "Generado por IA local a partir de datos agregados; verifica antes de decidir.";
  secciones.append(hMuestra, pMuestra, hSignifica, pSignifica, aviso);
  popover.append(cabecera, carga, secciones);
  cerrar.addEventListener("click", insightCerrar);
  return popover;
}

async function insightAnalizar(boton, popover, clave) {
  const carga = popover.querySelector(".insight-loading");
  const secciones = popover.querySelector(".insight-sections");
  const muestra = popover.querySelector(".insight-muestra");
  const significa = popover.querySelector(".insight-significa");
  insightCerrar();
  popover.hidden = false;
  boton.disabled = true;
  carga.hidden = false;
  carga.textContent = "Analizando datos agregados…";
  secciones.hidden = true;
  try {
    const respuesta = await fetch(INSIGHT_URL, {
      method: "POST",
      headers: sesion.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ...state.filtros, grafico: clave }),
    });
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo generar el análisis.");
    }
    const hallazgos = Array.isArray(data.hallazgos) ? data.hallazgos : [];
    carga.hidden = true;
    secciones.hidden = false;
    if (data.fuente === "insuficiente" || !hallazgos.length) {
      muestra.textContent = hallazgos[0] || "Datos insuficientes para un análisis confiable.";
      significa.textContent = "Amplía el período o los filtros para obtener más reportes.";
    } else {
      muestra.textContent = hallazgos[0];
      significa.textContent = hallazgos.slice(1).join(" ") || hallazgos[0];
    }
  } catch (error) {
    carga.hidden = false;
    carga.textContent = error.message || "No se pudo generar el análisis.";
  } finally {
    boton.disabled = false;
  }
}

function insightIniciar() {
  document.querySelectorAll("article").forEach((tarjeta) => {
    const encabezado = tarjeta.querySelector(".chart-head, .card-head, header");
    const titulo = tarjeta.querySelector("h2");
    if (!encabezado || !titulo) return;
    const clave = insightClave(titulo.textContent);
    if (!clave || encabezado.querySelector(".insight-icon-btn")) return;
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "insight-icon-btn";
    boton.title = "Analizar con IA";
    boton.setAttribute("aria-label", "Analizar con IA");
    const icono = document.createElement("i");
    icono.className = "fa-solid fa-wand-magic-sparkles";
    icono.setAttribute("aria-hidden", "true");
    boton.append(icono);
    const popover = insightCrearPopover();
    tarjeta.classList.add("insight-card");
    tarjeta.append(popover);
    boton.addEventListener("click", (evento) => {
      evento.stopPropagation();
      insightAnalizar(boton, popover, clave);
    });
    encabezado.append(boton);
  });
}

document.addEventListener("click", (evento) => {
  if (!evento.target.closest(".insight-popover") && !evento.target.closest(".insight-icon-btn")) {
    insightCerrar();
  }
});
document.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape") insightCerrar();
});
setTimeout(insightIniciar, 0);
