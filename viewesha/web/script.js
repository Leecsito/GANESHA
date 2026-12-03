// Portal público de transparencia: KPIs, mapa de calor, filtros y exportación.
"use strict";

const CENTRO_RIOBAMBA = [-1.6706, -78.6546];
const ZOOM_RIOBAMBA = 13;
const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const ESTADO_LABEL = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};
const URGENCIA_LABEL = { alta: "Alta", media: "Media", baja: "Baja" };
const URGENCIA_COLORS = {
  alta: "#C23E73",
  media: "#B45309",
  baja: "#2F7D5A",
};
const CATEGORY_COLORS = [
  "#1D356D", "#86396E", "#C23E73", "#52366F", "#3B5BA9", "#2F7D5A",
  "#B45309", "#9F1239", "#6B7A90", "#A05A87", "#4C6FFF", "#C98A2E",
];
const HEAT_GRADIENT = {
  0.15: "#52366F",
  0.35: "#86396E",
  0.55: "#C23E73",
  0.75: "#B45309",
  1.0: "#9F1239",
};
const PESO_URGENCIA = { alta: 1, media: 0.6, baja: 0.3 };

const state = {
  kpis: {},
  reportes: [],
  horas: Array(24).fill(0),
  zonas: [],
  filtros: { desde: "", hasta: "", categoria: "", urgencia: "", estado: "" },
  rango: "todo",
  peticion: 0,
  exportando: false,
};

const charts = {};
let controlador = null;
let heatMap = null;
let heatLayer = null;
let exportMap = null;
const exportCharts = [];

const $ = (id) => document.getElementById(id);
const errorEl = $("public-error");
const estadoEl = $("panel-status");
const exportBtn = $("export-btn");
const exportMenu = $("export-menu");

function crearElemento(etiqueta, clase = "", texto = null) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== null && texto !== undefined) {
    elemento.textContent = String(texto);
  }
  return elemento;
}

/* =========================================================
   Fechas (zona horaria de Ecuador)
   ========================================================= */
function fechaEcuador(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guayaquil",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(fecha);
  const valores = Object.fromEntries(
    partes.map((parte) => [parte.type, parte.value])
  );
  return `${valores.year}-${valores.month}-${valores.day}`;
}

function fechaUTC(fechaISO) {
  const [anio, mes, dia] = String(fechaISO).split("-").map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia, 12));
}

function isoUTC(fecha) {
  return fecha.toISOString().slice(0, 10);
}

function sumarDias(fechaISO, dias) {
  const fecha = fechaUTC(fechaISO);
  fecha.setUTCDate(fecha.getUTCDate() + dias);
  return isoUTC(fecha);
}

function diasEntre(inicio, fin) {
  return Math.round(
    (fechaUTC(fin).getTime() - fechaUTC(inicio).getTime()) / 86400000
  );
}

function lunesDe(fechaISO) {
  const fecha = fechaUTC(fechaISO);
  const desplazamiento = (fecha.getUTCDay() + 6) % 7;
  fecha.setUTCDate(fecha.getUTCDate() - desplazamiento);
  return isoUTC(fecha);
}

function fechaCorta(fechaISO) {
  if (!fechaISO) return "—";
  const [, mes, dia] = String(fechaISO).split("-");
  return `${dia}/${mes}`;
}

function fechaLarga(fechaISO) {
  if (!fechaISO) return "—";
  const [anio, mes, dia] = String(fechaISO).split("-");
  return `${dia}/${mes}/${anio}`;
}

function rangoFechas(clave) {
  const hoy = fechaEcuador();
  if (clave === "7") {
    return { desde: sumarDias(hoy, -6), hasta: hoy };
  }
  if (clave === "30") {
    return { desde: sumarDias(hoy, -29), hasta: hoy };
  }
  if (clave === "mes") {
    return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
  }
  if (clave === "trimestre") {
    const [anio, mes] = hoy.split("-").map(Number);
    const inicioMes = Math.floor((mes - 1) / 3) * 3 + 1;
    return {
      desde: `${anio}-${String(inicioMes).padStart(2, "0")}-01`,
      hasta: hoy,
    };
  }
  return { desde: "", hasta: "" };
}

/* =========================================================
   Chips y filtros
   ========================================================= */
function sincronizarGrupo(contenedor, valor) {
  contenedor?.querySelectorAll(".chip").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.valor === valor));
  });
}

function sincronizarRango() {
  $("rangos-fecha")?.querySelectorAll(".chip").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.rango === state.rango));
  });
}

function crearChip(etiqueta, valor, activo, alHacerClic, clase = "") {
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = `chip ${clase}`.trim();
  boton.dataset.valor = valor;
  boton.setAttribute("aria-pressed", String(activo));
  boton.textContent = etiqueta;
  boton.addEventListener("click", alHacerClic);
  return boton;
}

function enlazarGrupo(contenedor, clave) {
  contenedor?.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.filtros[clave] = chip.dataset.valor || "";
      sincronizarGrupo(contenedor, state.filtros[clave]);
      cargar();
    });
  });
}

function aplicarRango(clave) {
  state.rango = clave;
  const rango = rangoFechas(clave);
  state.filtros.desde = rango.desde;
  state.filtros.hasta = rango.hasta;
  $("fecha-desde").value = rango.desde;
  $("fecha-hasta").value = rango.hasta;
  sincronizarRango();
}

function limpiarFiltros() {
  state.filtros = { desde: "", hasta: "", categoria: "", urgencia: "", estado: "" };
  state.rango = "todo";
  $("fecha-desde").value = "";
  $("fecha-hasta").value = "";
  sincronizarRango();
  sincronizarGrupo($("filtro-categoria"), "");
  sincronizarGrupo($("filtro-urgencia"), "");
  sincronizarGrupo($("filtro-estado"), "");
  cargar();
}

function parametros() {
  const params = new URLSearchParams();
  if (state.filtros.categoria) params.set("categoria", state.filtros.categoria);
  if (state.filtros.urgencia) params.set("urgencia", state.filtros.urgencia);
  if (state.filtros.estado) params.set("estado", state.filtros.estado);
  if (state.filtros.desde) params.set("desde", state.filtros.desde);
  if (state.filtros.hasta) params.set("hasta", state.filtros.hasta);
  return params;
}

/* =========================================================
   Agrupaciones
   ========================================================= */
function agrupar(reportes, campo) {
  const mapa = new Map();
  reportes.forEach((reporte) => {
    const nombre = reporte[campo] || "Sin dato";
    mapa.set(nombre, (mapa.get(nombre) || 0) + 1);
  });
  return [...mapa.entries()]
    .map(([nombre, total]) => ({ nombre, total }))
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"));
}

function datosEmbudo() {
  const total = Number(state.kpis.total || 0);
  const cerradas = Number(state.kpis.cerradas || 0);
  const atendidos = Number(state.kpis.en_atencion || 0) + cerradas;
  return [
    { etiqueta: "Recibidos", valor: total },
    { etiqueta: "Atendidos", valor: atendidos },
    { etiqueta: "Cerrados", valor: cerradas },
  ];
}

function datosUrgencia() {
  const conteo = { alta: 0, media: 0, baja: 0 };
  state.reportes.forEach((reporte) => {
    if (conteo[reporte.urgencia] !== undefined) {
      conteo[reporte.urgencia] += 1;
    }
  });
  return conteo;
}

function puntosValidos() {
  return state.reportes.filter(
    (reporte) =>
      reporte.lat !== null &&
      reporte.lon !== null &&
      Number.isFinite(Number(reporte.lat)) &&
      Number.isFinite(Number(reporte.lon))
  );
}

function construirTendencia(reportes) {
  const fechas = [];
  reportes.forEach((reporte) => {
    if (reporte.fecha) fechas.push(reporte.fecha);
    if (reporte.cerrado_en) fechas.push(reporte.cerrado_en);
  });
  if (!fechas.length) {
    return { etiquetas: [], recibidos: [], cerrados: [], agrupacion: "día" };
  }

  fechas.sort();
  const inicio = fechas[0];
  const fin = fechas[fechas.length - 1];
  const agrupacion = diasEntre(inicio, fin) <= 14 ? "día" : "semana";
  const claves = [];
  if (agrupacion === "día") {
    let actual = inicio;
    while (actual <= fin) {
      claves.push(actual);
      actual = sumarDias(actual, 1);
    }
  } else {
    let actual = lunesDe(inicio);
    while (actual <= fin) {
      claves.push(actual);
      actual = sumarDias(actual, 7);
    }
  }

  const recibidos = new Map(claves.map((clave) => [clave, 0]));
  const cerrados = new Map(claves.map((clave) => [clave, 0]));
  const claveDe = (fecha) =>
    agrupacion === "día" ? fecha : lunesDe(fecha);

  reportes.forEach((reporte) => {
    if (reporte.fecha) {
      const clave = claveDe(reporte.fecha);
      if (recibidos.has(clave)) {
        recibidos.set(clave, recibidos.get(clave) + 1);
      }
    }
    if (reporte.cerrado_en) {
      const clave = claveDe(reporte.cerrado_en);
      if (cerrados.has(clave)) {
        cerrados.set(clave, cerrados.get(clave) + 1);
      }
    }
  });

  return {
    etiquetas: claves.map(fechaCorta),
    recibidos: claves.map((clave) => recibidos.get(clave)),
    cerrados: claves.map((clave) => cerrados.get(clave)),
    agrupacion,
  };
}

/* =========================================================
   Gráficos
   ========================================================= */
function vacio(canvas, mostrar) {
  if (!canvas) return;
  const caja = canvas.closest(".chart-box");
  const aviso = caja ? caja.querySelector(".chart-empty") : null;
  canvas.style.visibility = mostrar ? "hidden" : "visible";
  if (aviso) aviso.hidden = !mostrar;
}

function iniciarGraficos() {
  if (typeof Chart === "undefined") return;

  Chart.defaults.font.family =
    'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.color = "#6E5A78";
  Chart.defaults.plugins.legend.labels.boxWidth = 10;
  Chart.defaults.plugins.legend.labels.usePointStyle = true;

  charts.tendencia = new Chart($("chart-tendencia"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "Recibidos",
          data: [],
          borderColor: "#C23E73",
          backgroundColor: "rgba(194, 62, 115, 0.12)",
          fill: true,
          tension: 0.3,
          pointRadius: 3,
        },
        {
          label: "Cerrados",
          data: [],
          borderColor: "#2F7D5A",
          backgroundColor: "rgba(47, 125, 90, 0.10)",
          fill: true,
          tension: 0.3,
          pointRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { position: "bottom" } },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#EEF2F7" } },
      },
    },
  });

  charts.horas = new Chart($("chart-horas"), {
    type: "bar",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#EEF2F7" } },
      },
    },
  });

  charts.categoria = new Chart($("chart-categoria"), {
    type: "doughnut",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "60%",
      plugins: {
        legend: { display: false },
        tooltip: { position: "nearest", yAlign: "bottom", caretPadding: 18 },
      },
    },
  });

  charts.urgencia = new Chart($("chart-urgencia"), {
    type: "bar",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#EEF2F7" } },
      },
    },
  });
}

/* =========================================================
   Mapa de calor
   ========================================================= */
function crearCapaCalor(puntos, mapa, opciones) {
  if (!mapa || typeof L === "undefined" || typeof L.heatLayer !== "function") {
    return null;
  }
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

function radioCalor(zoom) {
  return Math.max(18, Math.min(70, 12 + (Number(zoom) - 10) * 7));
}

function iniciarMapa() {
  if (typeof L === "undefined" || typeof L.heatLayer !== "function") return;
  heatMap = L.map("heat-map", {
    scrollWheelZoom: true,
    minZoom: 11,
    maxBounds: [[-1.80, -78.80], [-1.55, -78.53]],
  }).setView(CENTRO_RIOBAMBA, ZOOM_RIOBAMBA);

  L.tileLayer(TILE_URL, {
    maxZoom: 19,
    crossOrigin: true,
    attribution: TILE_ATTRIBUTION,
  }).addTo(heatMap);

  heatLayer = crearCapaCalor([], heatMap, {
    radius: radioCalor(heatMap.getZoom()),
    blur: 22,
    maxZoom: 17,
    max: 1,
    minOpacity: 0.45,
    gradient: HEAT_GRADIENT,
  });

  heatMap.on("zoomend", () => {
    if (heatLayer) heatLayer.setOptions({ radius: radioCalor(heatMap.getZoom()) });
  });

  $("centrar-mapa").addEventListener("click", () => {
    heatMap.setView(CENTRO_RIOBAMBA, ZOOM_RIOBAMBA);
  });

  const reajustarMapa = () => {
    if (!heatMap || !mapaConTamano(heatMap)) return;
    heatMap.invalidateSize({ pan: false });
    if (heatLayer) heatLayer.redraw();
  };
  window.addEventListener("resize", reajustarMapa);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(reajustarMapa).observe(heatMap.getContainer());
  }
  setTimeout(reajustarMapa, 0);
  setTimeout(reajustarMapa, 300);
}

function pintarMapa() {
  const puntos = puntosValidos();
  const aviso = $("map-empty");
  $("heat-count").textContent =
    puntos.length === 1
      ? "1 reporte georreferenciado"
      : `${puntos.length} reportes georreferenciados`;
  if (aviso) aviso.hidden = puntos.length > 0;
  if (!heatMap || !heatLayer) return;

  heatLayer.setLatLngs(
    puntos.map((punto) => [
      Number(punto.lat),
      Number(punto.lon),
      PESO_URGENCIA[punto.urgencia] || 0.4,
    ])
  );

  if (!puntos.length) {
    heatMap.setView(CENTRO_RIOBAMBA, ZOOM_RIOBAMBA);
    return;
  }

  const limites = L.latLngBounds(
    puntos.map((punto) => [Number(punto.lat), Number(punto.lon)])
  );
  if (limites.isValid()) {
    heatMap.fitBounds(limites.pad(0.18), { maxZoom: 14 });
  }
  setTimeout(() => {
    if (!mapaConTamano(heatMap)) return;
    heatMap.invalidateSize({ pan: false });
    heatLayer.redraw();
  }, 0);
}

/* =========================================================
   Render del panel
   ========================================================= */
function pintarKpis() {
  const kpis = state.kpis;
  $("kpi-total").textContent = String(kpis.total ?? 0);
  $("kpi-pendientes").textContent = String(kpis.pendientes ?? 0);
  $("kpi-atencion").textContent = String(kpis.en_atencion ?? 0);
  $("kpi-cerradas").textContent = String(kpis.cerradas ?? 0);
  $("kpi-tasa").textContent = `${Number(kpis.tasa_cierre ?? 0).toFixed(1)} %`;
  const tiempo = kpis.tiempo_promedio_resolucion;
  $("kpi-tiempo").textContent =
    tiempo === null || tiempo === undefined
      ? "Sin datos"
      : `${Number(tiempo).toFixed(1)} días`;
}

function pintarTendencia() {
  const chart = charts.tendencia;
  if (!chart) return;
  const tendencia = construirTendencia(state.reportes);
  const sinDatos = !tendencia.etiquetas.length;
  vacio(chart.canvas, sinDatos);
  chart.data.labels = tendencia.etiquetas;
  chart.data.datasets[0].data = tendencia.recibidos;
  chart.data.datasets[1].data = tendencia.cerrados;
  chart.update();
  const subtitulo = chart.canvas
    .closest(".chart-card")
    ?.querySelector(".card-head p");
  if (subtitulo) {
    subtitulo.textContent =
      tendencia.agrupacion === "semana"
        ? "Recibidos frente a cerrados, agrupación semanal"
        : "Recibidos frente a cerrados, agrupación diaria";
  }
}

function pintarCategoria() {
  const chart = charts.categoria;
  if (!chart) return;
  const filas = agrupar(state.reportes, "categoria");
  vacio(chart.canvas, !filas.length);
  chart.data.labels = filas.map((fila) => fila.nombre);
  chart.data.datasets = [
    {
      data: filas.map((fila) => fila.total),
      backgroundColor: filas.map(
        (_fila, indice) => CATEGORY_COLORS[indice % CATEGORY_COLORS.length]
      ),
      borderWidth: 0,
      hoverOffset: 4,
    },
  ];
  chart.update();

  const total = filas.reduce((acumulado, fila) => acumulado + fila.total, 0);
  const centro = $("donut-total");
  if (centro) centro.textContent = String(total);
  const leyenda = $("categoria-leyenda");
  if (leyenda) {
    leyenda.replaceChildren();
    filas.forEach((fila, indice) => {
      const item = document.createElement("li");
      const punto = document.createElement("i");
      punto.style.background = CATEGORY_COLORS[indice % CATEGORY_COLORS.length];
      item.append(
        punto,
        crearElemento("span", "", fila.nombre),
        crearElemento("strong", "", String(fila.total))
      );
      leyenda.append(item);
    });
  }
}

function pintarHoras() {
  const chart = charts.horas;
  if (!chart) return;
  const valores = Array.isArray(state.horas) && state.horas.length === 24
    ? state.horas.map((valor) => Number(valor) || 0)
    : Array(24).fill(0);
  const total = valores.reduce((acumulado, valor) => acumulado + valor, 0);
  const maximo = Math.max(...valores);
  const pico = maximo > 0 ? valores.indexOf(maximo) : -1;
  vacio(chart.canvas, total === 0);
  chart.data.labels = Array.from({ length: 24 }, (_, hora) =>
    `${String(hora).padStart(2, "0")}:00`
  );
  chart.data.datasets = [
    {
      data: valores,
      backgroundColor: valores.map((_valor, indice) =>
        indice === pico ? "#C23E73" : "rgba(134, 57, 110, 0.55)"
      ),
      borderRadius: 3,
      maxBarThickness: 18,
    },
  ];
  chart.update();
  const badge = $("pico-hora");
  if (badge) {
    badge.hidden = pico < 0;
    badge.textContent = pico < 0 ? "" : `Pico ${String(pico).padStart(2, "0")}:00 · ${maximo}`;
  }
}

function pintarTopSubcategorias() {
  const contenedor = $("top-subcategorias");
  if (!contenedor) return;
  contenedor.replaceChildren();
  const mapa = new Map();
  state.reportes.forEach((reporte) => {
    const nombre = reporte.subcategoria || "Sin dato";
    const fila = mapa.get(nombre) || { nombre, total: 0, abiertos: 0 };
    fila.total += 1;
    if (reporte.estado !== "cerrada") fila.abiertos += 1;
    mapa.set(nombre, fila);
  });
  const filas = [...mapa.values()]
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, 5);
  if (!filas.length) {
    contenedor.append(crearElemento("li", "empty-state", "Sin datos para este filtro."));
    return;
  }
  const total = Math.max(1, Number(state.kpis.total || 0));
  const maximo = Math.max(...filas.map((fila) => fila.total), 1);
  filas.forEach((fila) => {
    const item = crearElemento("li", "rank-item");
    item.append(
      crearElemento("span", "rank-title", fila.nombre),
      crearElemento("span", "rank-count", String(fila.total))
    );
    item.append(
      crearElemento(
        "span",
        "rank-meta",
        `${((fila.total / total) * 100).toFixed(1)} % del total · ${fila.abiertos} abiertos`
      )
    );
    const barra = crearElemento("span", "rank-bar");
    const relleno = crearElemento("span");
    relleno.style.width = `${(fila.total / maximo) * 100}%`;
    barra.append(relleno);
    item.append(barra);
    contenedor.append(item);
  });
}

function pintarZonas() {
  const contenedor = $("zonas-lista");
  if (!contenedor) return;
  contenedor.replaceChildren();
  if (!state.zonas.length) {
    contenedor.append(
      crearElemento(
        "li",
        "empty-state",
        "Sin zonas con concentración suficiente (mínimo 3 reportes)."
      )
    );
    return;
  }
  const maximo = Math.max(...state.zonas.map((zona) => zona.total), 1);
  state.zonas.forEach((zona) => {
    const item = crearElemento("li", "rank-item");
    item.append(
      crearElemento("span", "rank-title", zona.zona),
      crearElemento("span", "rank-count", String(zona.total))
    );
    item.append(
      crearElemento(
        "span",
        "rank-meta",
        `${zona.abiertos} abiertos · ${zona.total - zona.abiertos} cerrados`
      )
    );
    const barra = crearElemento("span", "rank-bar");
    const relleno = crearElemento("span");
    relleno.style.width = `${(zona.total / maximo) * 100}%`;
    barra.append(relleno);
    item.append(barra);
    contenedor.append(item);
  });
}

function pintarEmbudo() {
  const contenedor = $("embudo");
  if (!contenedor) return;
  contenedor.replaceChildren();
  const filas = datosEmbudo();
  const total = Math.max(1, filas[0].valor);
  filas.forEach((fila) => {
    const item = crearElemento("div", "funnel-row");
    item.append(crearElemento("span", "funnel-label", fila.etiqueta));
    const pista = crearElemento("span", "funnel-track");
    const barra = crearElemento("span", "funnel-bar");
    barra.style.width = `${(fila.valor / total) * 100}%`;
    pista.append(barra);
    item.append(
      pista,
      crearElemento("span", "funnel-value", String(fila.valor))
    );
    contenedor.append(item);
  });
  contenedor.append(
    crearElemento(
      "p",
      "funnel-note",
      "Atendidos = reportes en atención + reportes cerrados."
    )
  );
}

function pintarUrgencia() {
  const chart = charts.urgencia;
  if (!chart) return;
  const datos = datosUrgencia();
  const total = datos.alta + datos.media + datos.baja;
  vacio(chart.canvas, total === 0);
  chart.data.labels = ["Alta", "Media", "Baja"];
  chart.data.datasets = [
    {
      data: [datos.alta, datos.media, datos.baja],
      backgroundColor: [
        URGENCIA_COLORS.alta,
        URGENCIA_COLORS.media,
        URGENCIA_COLORS.baja,
      ],
      borderRadius: 5,
      maxBarThickness: 48,
    },
  ];
  chart.update();
}

function render() {
  pintarKpis();
  pintarMapa();
  pintarTendencia();
  pintarHoras();
  pintarCategoria();
  pintarTopSubcategorias();
  pintarZonas();
  pintarEmbudo();
  pintarUrgencia();
}

/* =========================================================
   Carga de datos
   ========================================================= */
async function cargar() {
  if (controlador) controlador.abort();
  controlador = new AbortController();
  const numero = ++state.peticion;
  errorEl.textContent = "";
  estadoEl.textContent = "Actualizando información…";

  try {
    const respuesta = await fetch(`/api/publico/panel?${parametros()}`, {
      signal: controlador.signal,
    });
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(
        typeof data.detail === "string"
          ? data.detail
          : "No se pudo cargar el panel público."
      );
    }
    if (numero !== state.peticion) return;
    state.kpis = data.kpis || {};
    state.reportes = Array.isArray(data.reportes) ? data.reportes : [];
    state.horas = Array.isArray(data.horas) && data.horas.length === 24
      ? data.horas
      : Array(24).fill(0);
    state.zonas = Array.isArray(data.zonas) ? data.zonas : [];
    render();
    const total = Number(state.kpis.total || 0);
    estadoEl.textContent =
      total === 1 ? "1 reporte en el filtro" : `${total} reportes en el filtro`;
  } catch (error) {
    if (error.name === "AbortError") return;
    estadoEl.textContent = "";
    errorEl.textContent =
      error instanceof TypeError
        ? "No se pudo conectar con el servidor."
        : error.message;
  }
}

async function cargarCatalogo() {
  try {
    const respuesta = await fetch("/api/publico/catalogo");
    if (!respuesta.ok) return;
    const data = await respuesta.json();
    const categorias = Array.isArray(data.categorias) ? data.categorias : [];
    const contenedor = $("filtro-categoria");
    contenedor.replaceChildren();
    contenedor.append(
      crearChip("Todas", "", state.filtros.categoria === "", () => {
        state.filtros.categoria = "";
        sincronizarGrupo(contenedor, "");
        cargar();
      })
    );
    categorias.forEach((nombre) => {
      contenedor.append(
        crearChip(nombre, nombre, state.filtros.categoria === nombre, () => {
          state.filtros.categoria = nombre;
          sincronizarGrupo(contenedor, nombre);
          cargar();
        })
      );
    });
  } catch {
    // Si falla el catálogo, queda el chip "Todas".
  }
}

/* =========================================================
   Exportación
   ========================================================= */
function nombreBase() {
  return `informe_publico_riobamba_${fechaEcuador()}`;
}

function textoFiltros() {
  const partes = [];
  partes.push(
    state.filtros.desde || state.filtros.hasta
      ? `Del ${fechaLarga(state.filtros.desde)} al ${fechaLarga(state.filtros.hasta)}`
      : "Todo el período"
  );
  partes.push(
    state.filtros.categoria
      ? `Categoría: ${state.filtros.categoria}`
      : "Todas las categorías"
  );
  partes.push(
    state.filtros.urgencia
      ? `Urgencia: ${URGENCIA_LABEL[state.filtros.urgencia] || state.filtros.urgencia}`
      : "Todas las urgencias"
  );
  partes.push(
    state.filtros.estado
      ? `Estado: ${ESTADO_LABEL[state.filtros.estado] || state.filtros.estado}`
      : "Todos los estados"
  );
  return partes.join(" · ");
}

function abrirMenuExportacion() {
  exportMenu.hidden = false;
  exportBtn.setAttribute("aria-expanded", "true");
  exportMenu.querySelector("button")?.focus();
}

function cerrarMenuExportacion(devolverFoco = false) {
  exportMenu.hidden = true;
  exportBtn.setAttribute("aria-expanded", "false");
  if (devolverFoco) exportBtn.focus();
}

function esperar(milisegundos) {
  return new Promise((resolve) => setTimeout(resolve, milisegundos));
}

function descargarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function canvasABlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("No se pudo generar la imagen."));
    }, "image/png");
  });
}

function limpiarExportacion() {
  exportCharts.splice(0).forEach((chart) => chart.destroy());
  if (exportMap) {
    exportMap.remove();
    exportMap = null;
  }
}

function crearGraficoExport(id, configuracion) {
  const canvas = $(id);
  if (!canvas || typeof Chart === "undefined") return null;
  const chart = new Chart(canvas, configuracion);
  exportCharts.push(chart);
  return chart;
}

async function prepararExportacion() {
  limpiarExportacion();

  const fecha = fechaLarga(fechaEcuador());
  $("export-fecha").textContent = `Generado el ${fecha}`;
  $("export-fecha-2").textContent = `Generado el ${fecha}`;
  $("export-filtros").textContent = textoFiltros();

  const kpis = state.kpis;
  $("export-kpi-total").textContent = String(kpis.total ?? 0);
  $("export-kpi-pendientes").textContent = String(kpis.pendientes ?? 0);
  $("export-kpi-atencion").textContent = String(kpis.en_atencion ?? 0);
  $("export-kpi-cerradas").textContent = String(kpis.cerradas ?? 0);
  $("export-kpi-tasa").textContent = `${Number(kpis.tasa_cierre ?? 0).toFixed(1)} %`;
  $("export-kpi-tiempo").textContent =
    kpis.tiempo_promedio_resolucion === null ||
    kpis.tiempo_promedio_resolucion === undefined
      ? "Sin datos"
      : `${Number(kpis.tiempo_promedio_resolucion).toFixed(1)} días`;

  const puntos = puntosValidos();
  $("export-map-copy").textContent =
    puntos.length === 1
      ? "1 reporte georreferenciado"
      : `${puntos.length} reportes georreferenciados`;

  if (typeof L !== "undefined" && typeof L.heatLayer === "function") {
    exportMap = L.map("export-map", {
      zoomControl: false,
      attributionControl: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      tap: false,
    }).setView(CENTRO_RIOBAMBA, ZOOM_RIOBAMBA);
    const tiles = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(exportMap);
    const capaExport = crearCapaCalor(
      puntos.map((punto) => [
        Number(punto.lat),
        Number(punto.lon),
        PESO_URGENCIA[punto.urgencia] || 0.4,
      ]),
      exportMap,
      {
        radius: 30,
        blur: 20,
        maxZoom: 17,
        max: 1,
        minOpacity: 0.45,
        gradient: HEAT_GRADIENT,
      }
    );
    if (puntos.length) {
      const limites = L.latLngBounds(
        puntos.map((punto) => [Number(punto.lat), Number(punto.lon)])
      );
      if (limites.isValid()) {
        exportMap.fitBounds(limites.pad(0.18), { maxZoom: 14 });
      }
    }
    await new Promise((resolve) => {
      let listo = false;
      const terminar = () => {
        if (listo) return;
        listo = true;
        resolve();
      };
      tiles.once("load", terminar);
      setTimeout(terminar, 1600);
    });
    if (mapaConTamano(exportMap)) {
      exportMap.invalidateSize({ pan: false });
      capaExport.redraw();
      setTimeout(() => {
        if (!mapaConTamano(exportMap)) return;
        exportMap.invalidateSize({ pan: false });
        capaExport.redraw();
      }, 120);
    }
  }

  const abiertosPorSub = new Map();
  state.reportes.forEach((reporte) => {
    if (reporte.estado !== "cerrada") {
      const nombre = reporte.subcategoria || "Sin dato";
      abiertosPorSub.set(nombre, (abiertosPorSub.get(nombre) || 0) + 1);
    }
  });
  const top = agrupar(state.reportes, "subcategoria").slice(0, 5);
  const zonas = state.zonas;
  const categorias = agrupar(state.reportes, "categoria");
  const tendencia = construirTendencia(state.reportes);
  const horas = Array.isArray(state.horas) ? state.horas : Array(24).fill(0);
  const urgencia = datosUrgencia();
  const embudo = datosEmbudo();
  const totalEmbudo = Math.max(1, embudo[0].valor);

  const listaTop = $("export-top");
  listaTop.replaceChildren();
  if (!top.length) {
    listaTop.append(crearElemento("li", "empty-state", "Sin datos."));
  }
  const totalTop = Math.max(1, Number(state.kpis.total || 0));
  top.forEach((fila) => {
    const item = document.createElement("li");
    item.append(
      crearElemento("span", "rank-title", fila.nombre),
      crearElemento(
        "strong",
        "",
        `${((fila.total / totalTop) * 100).toFixed(1)} % · ${abiertosPorSub.get(fila.nombre) || 0} abiertos`
      )
    );
    listaTop.append(item);
  });

  const listaZonas = $("export-zonas");
  listaZonas.replaceChildren();
  if (!zonas.length) {
    listaZonas.append(
      crearElemento(
        "li",
        "empty-state",
        "Sin zonas con concentración suficiente."
      )
    );
  }
  zonas.forEach((zona) => {
    const item = document.createElement("li");
    item.append(
      crearElemento("span", "rank-title", zona.zona),
      crearElemento("strong", "", `${zona.total} (${zona.abiertos} abiertos)`)
    );
    listaZonas.append(item);
  });

  const embudoExport = $("export-embudo");
  embudoExport.replaceChildren();
  embudo.forEach((fila) => {
    const item = crearElemento("div", "export-funnel-row");
    item.append(crearElemento("span", "export-funnel-label", fila.etiqueta));
    const pista = crearElemento("span", "export-funnel-track");
    const barra = crearElemento("span", "export-funnel-bar");
    barra.style.width = `${(fila.valor / totalEmbudo) * 100}%`;
    pista.append(barra);
    item.append(
      pista,
      crearElemento("span", "export-funnel-value", String(fila.valor))
    );
    embudoExport.append(item);
  });

  await new Promise((resolve) => requestAnimationFrame(resolve));

  crearGraficoExport("export-chart-tendencia", {
    type: "line",
    data: {
      labels: tendencia.etiquetas,
      datasets: [
        {
          label: "Recibidos",
          data: tendencia.recibidos,
          borderColor: "#C23E73",
          backgroundColor: "rgba(194, 62, 115, 0.12)",
          fill: true,
          tension: 0.3,
          pointRadius: 1.5,
          borderWidth: 1.5,
        },
        {
          label: "Cerrados",
          data: tendencia.cerrados,
          borderColor: "#2F7D5A",
          backgroundColor: "rgba(47, 125, 90, 0.10)",
          fill: true,
          tension: 0.3,
          pointRadius: 1.5,
          borderWidth: 1.5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: {
          position: "bottom",
          labels: { font: { size: 11 }, boxWidth: 9 },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: true },
        },
        y: {
          beginAtZero: true,
          ticks: { font: { size: 11 }, precision: 0, maxTicksLimit: 4 },
          grid: { color: "#EEF2F7" },
        },
      },
    },
  });

  crearGraficoExport("export-chart-horas", {
    type: "bar",
    data: {
      labels: Array.from({ length: 24 }, (_, hora) =>
        `${String(hora).padStart(2, "0")}:00`
      ),
      datasets: [
        {
          data: horas,
          backgroundColor: horas.map((valor) =>
            valor === Math.max(...horas) && valor > 0
              ? "#C23E73"
              : "rgba(134, 57, 110, 0.55)"
          ),
          borderRadius: 2,
          maxBarThickness: 14,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: true },
        },
        y: {
          beginAtZero: true,
          ticks: { font: { size: 11 }, precision: 0, maxTicksLimit: 4 },
          grid: { color: "#EEF2F7" },
        },
      },
    },
  });

  crearGraficoExport("export-chart-categoria", {
    type: "doughnut",
    data: {
      labels: categorias.map((fila) => fila.nombre),
      datasets: [
        {
          data: categorias.map((fila) => fila.total),
          backgroundColor: categorias.map(
            (_fila, indice) => CATEGORY_COLORS[indice % CATEGORY_COLORS.length]
          ),
          borderWidth: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      cutout: "58%",
      plugins: {
        legend: {
          position: "bottom",
          labels: { font: { size: 11 }, boxWidth: 9 },
        },
      },
    },
  });

  crearGraficoExport("export-chart-urgencia", {
    type: "bar",
    data: {
      labels: ["Alta", "Media", "Baja"],
      datasets: [
        {
          data: [urgencia.alta, urgencia.media, urgencia.baja],
          backgroundColor: [
            URGENCIA_COLORS.alta,
            URGENCIA_COLORS.media,
            URGENCIA_COLORS.baja,
          ],
          borderRadius: 2,
          maxBarThickness: 24,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 } } },
        y: {
          beginAtZero: true,
          ticks: { font: { size: 11 }, precision: 0, maxTicksLimit: 4 },
          grid: { color: "#EEF2F7" },
        },
      },
    },
  });

  await esperar(350);
}

async function exportar(formato) {
  if (state.exportando) return;
  if (typeof html2canvas !== "function") {
    errorEl.textContent =
      "No se pudo cargar html2canvas. Revisa la conexión e intenta de nuevo.";
    return;
  }
  if (formato === "pdf" && !(window.jspdf && window.jspdf.jsPDF)) {
    errorEl.textContent =
      "No se pudo cargar jsPDF. Revisa la conexión e intenta de nuevo.";
    return;
  }

  state.exportando = true;
  exportBtn.disabled = true;
  exportBtn.setAttribute("aria-busy", "true");
  estadoEl.textContent = "Preparando el informe…";
  errorEl.textContent = "";
  cerrarMenuExportacion();

  try {
    await prepararExportacion();
    const pagina1 = $("export-page-1");
    const pagina2 = $("export-page-2");
    const opciones = {
      scale: 2,
      useCORS: true,
      backgroundColor: "#ffffff",
      logging: false,
    };
    const canvas1 = await html2canvas(pagina1, opciones);
    const canvas2 = await html2canvas(pagina2, opciones);
    const base = nombreBase();

    if (formato === "png") {
      descargarBlob(await canvasABlob(canvas1), `${base}_p1.png`);
      descargarBlob(await canvasABlob(canvas2), `${base}_p2.png`);
    } else {
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
        compress: true,
      });
      pdf.addImage(
        canvas1.toDataURL("image/jpeg", 0.92),
        "JPEG",
        0,
        0,
        297,
        210
      );
      pdf.addPage("a4", "landscape");
      pdf.addImage(
        canvas2.toDataURL("image/jpeg", 0.92),
        "JPEG",
        0,
        0,
        297,
        210
      );
      pdf.save(`${base}.pdf`);
    }
    estadoEl.textContent = "Informe generado.";
  } catch (error) {
    errorEl.textContent =
      error instanceof TypeError
        ? "No se pudo conectar con el servidor."
        : error.message || "No se pudo generar el informe.";
    estadoEl.textContent = "";
  } finally {
    limpiarExportacion();
    state.exportando = false;
    exportBtn.disabled = false;
    exportBtn.removeAttribute("aria-busy");
  }
}

/* =========================================================
   Eventos e inicio
   ========================================================= */
exportBtn.addEventListener("click", () => {
  if (exportMenu.hidden) abrirMenuExportacion();
  else cerrarMenuExportacion();
});

exportMenu.querySelectorAll("[data-formato]").forEach((opcion) => {
  opcion.addEventListener("click", () => {
    exportar(opcion.dataset.formato);
  });
});

document.addEventListener("click", (evento) => {
  if (!exportMenu.hidden && !evento.target.closest(".export-wrap")) {
    cerrarMenuExportacion();
  }
});

document.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape" && !exportMenu.hidden) {
    cerrarMenuExportacion(true);
  }
});

$("rangos-fecha").querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    aplicarRango(chip.dataset.rango);
    cargar();
  });
});

["fecha-desde", "fecha-hasta"].forEach((id) => {
  $(id).addEventListener("change", () => {
    state.filtros.desde = $("fecha-desde").value;
    state.filtros.hasta = $("fecha-hasta").value;
    state.rango = "";
    sincronizarRango();
    cargar();
  });
});

enlazarGrupo($("filtro-urgencia"), "urgencia");
enlazarGrupo($("filtro-estado"), "estado");
$("limpiar-filtros").addEventListener("click", limpiarFiltros);

iniciarGraficos();
iniciarMapa();
aplicarRango("todo");
cargarCatalogo();
cargar();



/* Botón de IA por gráfico */
const INSIGHT_URL = "/api/publico/insight";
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
      headers: { "Content-Type": "application/json" },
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
