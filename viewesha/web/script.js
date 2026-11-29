// Portal público de transparencia: indicadores, mapa y gráficos agregados.
const ESTADO_COLORS = {
  pendiente: "#8b5cf6",
  "en atencion": "#0ea5e9",
  cerrada: "#0f766e",
};
const ESTADO_LABEL = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};
const URGENCIA_COLORS = {
  alta: "#dc2626",
  media: "#f59e0b",
  baja: "#16a34a",
};

function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (caracter) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[caracter]));
}

const catSelect = document.getElementById("filtro-categoria");
const estadoSelect = document.getElementById("filtro-estado");
const desdeInput = document.getElementById("fecha-desde");
const hastaInput = document.getElementById("fecha-hasta");
const limpiarBtn = document.getElementById("limpiar");
const errorEl = document.getElementById("public-error");
const recientesEl = document.getElementById("recientes");

let peticionActual = 0;
let catalogo = [];

const map = L.map("public-map", { scrollWheelZoom: true }).setView([-1.6706, -78.6546], 13);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const cluster = typeof L.markerClusterGroup === "function"
  ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 48 })
  : L.layerGroup();
map.addLayer(cluster);

const charts = {};

if (typeof Chart !== "undefined") {
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.color = "#667085";
  Chart.defaults.plugins.legend.labels.boxWidth = 10;
  Chart.defaults.plugins.legend.labels.usePointStyle = true;

  charts.categoria = new Chart(document.getElementById("chart-categoria"), {
    type: "bar",
    data: { labels: [], datasets: [] },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f8" } },
        y: { grid: { display: false } },
      },
    },
  });

  charts.estado = new Chart(document.getElementById("chart-estado"), {
    type: "doughnut",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "62%",
      plugins: { legend: { position: "bottom" } },
    },
  });

  charts.evolucion = new Chart(document.getElementById("chart-evolucion"), {
    type: "line",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { position: "bottom" } },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f8" } },
      },
    },
  });

  charts.resolucion = new Chart(document.getElementById("chart-resolucion"), {
    type: "bar",
    data: { labels: [], datasets: [] },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: {
          beginAtZero: true,
          title: { display: true, text: "Horas promedio" },
          grid: { color: "#eef2f8" },
        },
        y: { grid: { display: false } },
      },
    },
  });
}

function vacio(canvas, mostrar) {
  if (!canvas) return;
  const caja = canvas.closest(".chart-box");
  const aviso = caja ? caja.querySelector(".chart-empty") : null;
  canvas.style.visibility = mostrar ? "hidden" : "visible";
  if (aviso) aviso.hidden = !mostrar;
}

function pintarKpis(kpis) {
  document.getElementById("kpi-total").textContent = kpis.total ?? 0;
  document.getElementById("kpi-cerradas").textContent = kpis.cerradas ?? 0;
  document.getElementById("kpi-atencion").textContent = kpis.en_atencion ?? 0;
  document.getElementById("kpi-pendientes").textContent = kpis.pendientes ?? 0;
  document.getElementById("kpi-resolucion").textContent =
    `${Number(kpis.porcentaje_resolucion ?? 0).toFixed(1)} %`;
}

function pintarMapa(puntos) {
  cluster.clearLayers();
  const aviso = document.getElementById("map-empty");
  const validos = (puntos || []).filter(
    (punto) => Number.isFinite(Number(punto.lat)) && Number.isFinite(Number(punto.lon))
  );
  if (aviso) aviso.hidden = validos.length > 0;
  if (!validos.length) return;

  validos.forEach((punto) => {
    const marcador = L.circleMarker([Number(punto.lat), Number(punto.lon)], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: ESTADO_COLORS[punto.estado] || "#1466e8",
      fillOpacity: 1,
    });
    marcador.bindPopup(`
      <div class="popup-title">
        <strong>${esc(punto.categoria)}</strong>
        <span class="badge ${esc(punto.urgencia)}">${esc(punto.urgencia)}</span>
      </div>
      <div class="popup-meta">
        <span>${esc(punto.subcategoria)}</span>
        <span>Estado: ${esc(ESTADO_LABEL[punto.estado] || punto.estado)}</span>
        <span>Fecha: ${esc(punto.fecha)}</span>
      </div>
    `);
    cluster.addLayer(marcador);
  });

  map.fitBounds(
    L.latLngBounds(validos.map((punto) => [Number(punto.lat), Number(punto.lon)])).pad(0.18),
    { maxZoom: 15 }
  );
}

function pintarCategoria(filas) {
  const chart = charts.categoria;
  if (!chart) return;
  vacio(chart.canvas, !filas.length);
  chart.data.labels = filas.map((fila) => fila.categoria);
  chart.data.datasets = [{
    label: "Reportes",
    data: filas.map((fila) => fila.total),
    backgroundColor: "#1466e8",
    borderRadius: 5,
    maxBarThickness: 18,
  }];
  chart.update();
}

function pintarEstado(filas) {
  const chart = charts.estado;
  if (!chart) return;
  vacio(chart.canvas, !filas.length);
  chart.data.labels = filas.map((fila) => ESTADO_LABEL[fila.estado] || fila.estado);
  chart.data.datasets = [{
    data: filas.map((fila) => fila.total),
    backgroundColor: filas.map((fila) => ESTADO_COLORS[fila.estado] || "#98a2b3"),
    borderWidth: 0,
    hoverOffset: 4,
  }];
  chart.update();
}

function pintarEvolucion(filas) {
  const chart = charts.evolucion;
  if (!chart) return;
  vacio(chart.canvas, !filas.length);
  chart.data.labels = filas.map((fila) => {
    const [anio, mes, dia] = fila.fecha.split("-");
    return `${dia}/${mes}`;
  });
  chart.data.datasets = [
    {
      label: "Recibidos",
      data: filas.map((fila) => fila.recibidos),
      borderColor: "#1466e8",
      backgroundColor: "rgba(20, 102, 232, 0.12)",
      fill: true,
      tension: 0.3,
      pointRadius: 3,
    },
    {
      label: "Solventados",
      data: filas.map((fila) => fila.solventados),
      borderColor: "#0f766e",
      backgroundColor: "rgba(15, 118, 110, 0.10)",
      fill: true,
      tension: 0.3,
      pointRadius: 3,
    },
  ];
  chart.update();
}

function pintarResolucion(filas) {
  const chart = charts.resolucion;
  if (!chart) return;
  vacio(chart.canvas, !filas.length);
  chart.data.labels = filas.map((fila) => fila.categoria);
  chart.data.datasets = [{
    label: "Horas promedio",
    data: filas.map((fila) => fila.horas),
    backgroundColor: "#0f766e",
    borderRadius: 5,
    maxBarThickness: 18,
  }];
  chart.update();
}

function pintarRecientes(filas) {
  recientesEl.innerHTML = "";
  if (!filas.length) {
    recientesEl.innerHTML = '<li class="empty-state">Sin reportes solventados para este filtro.</li>';
    return;
  }

  const fragmento = document.createDocumentFragment();
  filas.forEach((fila) => {
    const item = document.createElement("li");
    item.className = "recent-item";

    const superior = document.createElement("div");
    superior.className = "recent-top";

    const titulo = document.createElement("strong");
    titulo.textContent = fila.subcategoria || fila.categoria;

    const badge = document.createElement("span");
    badge.className = `badge ${fila.urgencia || "baja"}`;
    badge.textContent = fila.urgencia || "—";

    const detalle = document.createElement("span");
    detalle.textContent = `${fila.categoria} · ${fila.fecha || "fecha no registrada"}`;

    superior.append(titulo, badge);
    item.append(superior, detalle);
    fragmento.appendChild(item);
  });
  recientesEl.appendChild(fragmento);
}

function render(data) {
  pintarKpis(data.kpis || {});
  pintarMapa(data.mapa || []);
  pintarCategoria(data.por_categoria || []);
  pintarEstado(data.por_estado || []);
  pintarEvolucion(data.evolucion || []);
  pintarResolucion(data.resolucion_categoria || []);
  pintarRecientes(data.recientes || []);
}

function parametros() {
  const params = new URLSearchParams();
  if (catSelect.value) params.set("categoria", catSelect.value);
  if (estadoSelect.value) params.set("estado", estadoSelect.value);
  if (desdeInput.value) params.set("desde", desdeInput.value);
  if (hastaInput.value) params.set("hasta", hastaInput.value);
  return params;
}

async function cargar() {
  const numero = ++peticionActual;
  errorEl.textContent = "";
  try {
    const respuesta = await fetch(`/api/publico/panel?${parametros()}`);
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo cargar el portal.");
    }
    if (numero === peticionActual) render(data);
  } catch (error) {
    errorEl.textContent = error instanceof TypeError
      ? "No se pudo conectar con el servidor."
      : error.message;
  }
}

async function cargarCatalogo() {
  try {
    const respuesta = await fetch("/api/publico/catalogo");
    if (!respuesta.ok) return;
    const data = await respuesta.json();
    catalogo = Array.isArray(data.categorias) ? data.categorias : [];
    catSelect.innerHTML = "";
    catSelect.add(new Option("Todas", ""));
    catalogo.forEach((nombre) => catSelect.add(new Option(nombre, nombre)));
  } catch {
    // Si falla el catálogo, el filtro de categoría queda solo con "Todas".
  }
}

[catSelect, estadoSelect, desdeInput, hastaInput].forEach((elemento) => {
  elemento.addEventListener("change", cargar);
});

limpiarBtn.addEventListener("click", () => {
  catSelect.value = "";
  estadoSelect.value = "";
  desdeInput.value = "";
  hastaInput.value = "";
  cargar();
});

cargarCatalogo();
cargar();
