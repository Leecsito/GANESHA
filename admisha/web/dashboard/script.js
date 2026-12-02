// Dashboard administrativo: KPIs, gráficos y mapa de calor.
const STORAGE_KEY = "ganesha_admin";
const ESTADO_COLORS = {
  pendiente: "#52366F",
  "en atencion": "#1D356D",
  cerrada: "#2F7D5A",
};
const ESTADO_LABEL = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};
const URGENCIA_COLORS = {
  alta: "#C23E73",
  media: "#B45309",
  baja: "#2F7D5A",
};

let admin = null;
try {
  admin = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
} catch {
  localStorage.removeItem(STORAGE_KEY);
}

if (!admin) {
  location.replace("/");
} else {
  iniciar(admin);
}

function adminHeaders(extra = {}) {
  return { ...extra, "X-Funcionario-Id": String(admin.id) };
}

function iniciar(admin) {
  const nombre = admin.nombre || "Funcionario";
  document.getElementById("user-name").textContent = nombre;
  document.getElementById("avatar").textContent = nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join("")
    .toUpperCase() || "A";

  document.getElementById("logout").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    location.href = "/";
  });

  const catSelect = document.getElementById("filtro-categoria");
  const subSelect = document.getElementById("filtro-subcategoria");
  const urgenciaSelect = document.getElementById("filtro-urgencia");
  const estadoSelect = document.getElementById("filtro-estado");
  const desdeInput = document.getElementById("fecha-desde");
  const hastaInput = document.getElementById("fecha-hasta");
  const limpiarBtn = document.getElementById("limpiar");
  const errorEl = document.getElementById("dash-error");

  let catalogo = { categorias: [] };
  let peticionActual = 0;

  const map = L.map("dash-map", { zoomControl: true }).setView([-1.6706, -78.6546], 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const puntosLayer = L.layerGroup().addTo(map);
  const calorLayer = typeof L.heatLayer === "function"
    ? L.heatLayer([], {
      radius: 24,
      blur: 20,
      maxZoom: 17,
      gradient: { 0.2: "#2F7D5A", 0.55: "#B45309", 1: "#C23E73" },
    }).addTo(map)
    : null;

  const charts = {};

  if (typeof Chart !== "undefined") {
    Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    Chart.defaults.color = "#6E5A78";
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
    charts.urgencia = new Chart(document.getElementById("chart-urgencia"), {
      type: "bar",
      data: { labels: [], datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f8" } },
        },
      },
    });
    charts.evolucion = new Chart(document.getElementById("chart-evolucion"), {
      type: "line",
      data: { labels: [], datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        interaction: { intersect: false, mode: "index" },
        scales: {
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f8" } },
        },
      },
    });
    charts.funcionario = new Chart(document.getElementById("chart-funcionario"), {
      type: "bar",
      data: { labels: [], datasets: [] },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
        scales: {
          x: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f8" } },
          y: { stacked: true, grid: { display: false } },
        },
      },
    });
  }

  function vacio(canvas, mostrar) {
    const caja = canvas.closest(".chart-box");
    const aviso = caja ? caja.querySelector(".chart-empty") : null;
    canvas.style.visibility = mostrar ? "hidden" : "visible";
    if (aviso) aviso.hidden = !mostrar;
  }

  function pintarCategoria(filas) {
    const chart = charts.categoria;
    if (!chart) return;
    vacio(chart.canvas, !filas.length);
    chart.data.labels = filas.map((fila) => fila.categoria);
    chart.data.datasets = [{
      label: "Reportes",
      data: filas.map((fila) => fila.total),
      backgroundColor: "#1D356D",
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

  function pintarUrgencia(filas) {
    const chart = charts.urgencia;
    if (!chart) return;
    vacio(chart.canvas, !filas.length);
    chart.data.labels = filas.map((fila) => fila.urgencia);
    chart.data.datasets = [{
      label: "Reportes",
      data: filas.map((fila) => fila.total),
      backgroundColor: filas.map((fila) => URGENCIA_COLORS[fila.urgencia] || "#98a2b3"),
      borderRadius: 5,
      maxBarThickness: 46,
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
    chart.data.datasets = [{
      label: "Reportes recibidos",
      data: filas.map((fila) => fila.total),
      borderColor: "#C23E73",
      backgroundColor: "rgba(194, 62, 115, 0.12)",
      fill: true,
      tension: 0.32,
      pointRadius: 3,
      pointBackgroundColor: "#C23E73",
    }];
    chart.update();
  }

  function pintarFuncionarios(filas) {
    const chart = charts.funcionario;
    if (!chart) return;
    vacio(chart.canvas, !filas.length);
    chart.data.labels = filas.map((fila) => fila.funcionario);
    chart.data.datasets = [
      {
        label: "Abiertos",
        data: filas.map((fila) => fila.abiertos),
        backgroundColor: "#52366F",
        borderRadius: 4,
        maxBarThickness: 22,
      },
      {
        label: "Cerrados",
        data: filas.map((fila) => fila.cerrados),
        backgroundColor: "#2F7D5A",
        borderRadius: 4,
        maxBarThickness: 22,
      },
    ];
    chart.update();
  }

  function pintarMapa(puntos) {
    puntosLayer.clearLayers();
    if (calorLayer) calorLayer.setLatLngs([]);

    const validos = puntos.filter(
      (punto) => Number.isFinite(Number(punto.lat)) && Number.isFinite(Number(punto.lon))
    );
    const aviso = document.getElementById("dash-map-empty");
    if (aviso) aviso.hidden = validos.length > 0;

    if (!validos.length) return;

    const intensidad = { alta: 1, media: 0.6, baja: 0.3 };
    if (calorLayer) {
      calorLayer.setLatLngs(
        validos.map((punto) => [
          Number(punto.lat),
          Number(punto.lon),
          intensidad[punto.urgencia] || 0.4,
        ])
      );
    }

    validos.forEach((punto) => {
      L.circleMarker([Number(punto.lat), Number(punto.lon)], {
        radius: 6,
        color: "#ffffff",
        weight: 1.5,
        fillColor: URGENCIA_COLORS[punto.urgencia] || "#1D356D",
        fillOpacity: 0.9,
      })
        .bindPopup(`Urgencia: ${punto.urgencia}`)
        .addTo(puntosLayer);
    });

    const limites = L.latLngBounds(validos.map((punto) => [Number(punto.lat), Number(punto.lon)]));
    map.fitBounds(limites.pad(0.18), { maxZoom: 15 });
  }

  function pintarKpis(kpis) {
    document.getElementById("kpi-total").textContent = kpis.total ?? 0;
    document.getElementById("kpi-pendientes").textContent = kpis.pendientes ?? 0;
    document.getElementById("kpi-atencion").textContent = kpis.en_atencion ?? 0;
    document.getElementById("kpi-cerradas").textContent = kpis.cerradas ?? 0;
    document.getElementById("kpi-urgentes").textContent = kpis.alta_urgencia_abiertas ?? 0;
    document.getElementById("kpi-tiempo").textContent =
      `${Number(kpis.tiempo_promedio_resolucion_horas ?? 0).toFixed(1)} h`;
    document.getElementById("kpi-resolucion").textContent =
      `${Number(kpis.porcentaje_resolucion ?? 0).toFixed(1)} %`;
  }

  function render(data) {
    pintarKpis(data.kpis || {});
    pintarCategoria(data.por_categoria || []);
    pintarEstado(data.por_estado || []);
    pintarUrgencia(data.por_urgencia || []);
    pintarEvolucion(data.evolucion || []);
    pintarFuncionarios(data.carga_funcionario || []);
    pintarMapa(data.mapa || []);
  }

  function parametros() {
    const params = new URLSearchParams();
    if (catSelect.value) params.set("categoria", catSelect.value);
    if (subSelect.value) params.set("subcategoria", subSelect.value);
    if (urgenciaSelect.value) params.set("urgencia", urgenciaSelect.value);
    if (estadoSelect.value) params.set("estado", estadoSelect.value);
    if (desdeInput.value) params.set("desde", desdeInput.value);
    if (hastaInput.value) params.set("hasta", hastaInput.value);
    return params;
  }

  async function cargar() {
    const numero = ++peticionActual;
    errorEl.textContent = "";
    const params = parametros();
    try {
      const respuesta = await fetch(`/api/admin/dashboard?${params}`, {
        headers: adminHeaders(),
      });
      const data = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) {
        if (respuesta.status === 401) {
          localStorage.removeItem(STORAGE_KEY);
          location.replace("/");
          return;
        }
        throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo cargar el dashboard.");
      }
      if (numero === peticionActual) render(data);
    } catch (error) {
      errorEl.textContent = error instanceof TypeError
        ? "No se pudo conectar con el servidor."
        : error.message;
    }
  }

  function cargarSubcategorias() {
    const anterior = subSelect.value;
    const categoria = catSelect.value;
    const disponibles = catalogo.categorias.length
      ? catalogo.categorias
        .filter((item) => !categoria || item.nombre === categoria)
        .flatMap((item) => item.subcategorias)
        .sort((a, b) => a.localeCompare(b, "es"))
      : [];

    subSelect.innerHTML = "";
    subSelect.add(new Option("Todas", ""));
    disponibles.forEach((nombre) => subSelect.add(new Option(nombre, nombre)));
    if ([...subSelect.options].some((opcion) => opcion.value === anterior)) {
      subSelect.value = anterior;
    } else {
      subSelect.value = "";
    }
  }

  async function cargarCatalogo() {
    try {
      const respuesta = await fetch("/api/admin/catalogo", {
        headers: adminHeaders(),
      });
      if (!respuesta.ok) return;
      const data = await respuesta.json();
      catalogo = {
        categorias: Array.isArray(data.categorias) ? data.categorias : [],
      };
      catSelect.innerHTML = "";
      catSelect.add(new Option("Todas", ""));
      catalogo.categorias.forEach((item) => catSelect.add(new Option(item.nombre, item.nombre)));
      cargarSubcategorias();
    } catch {
      // Los filtros de categoría quedan vacíos si el catálogo no responde.
    }
  }

  catSelect.addEventListener("change", () => {
    cargarSubcategorias();
    cargar();
  });
  [subSelect, urgenciaSelect, estadoSelect, desdeInput, hastaInput].forEach((elemento) => {
    elemento.addEventListener("change", cargar);
  });
  limpiarBtn.addEventListener("click", () => {
    catSelect.value = "";
    subSelect.value = "";
    urgenciaSelect.value = "";
    estadoSelect.value = "";
    desdeInput.value = "";
    hastaInput.value = "";
    cargarSubcategorias();
    cargar();
  });

  cargarCatalogo();
  cargar();
}
