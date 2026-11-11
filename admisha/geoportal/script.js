// Geoportal administrativo: mapa, filtros y WebSocket de reportes.
const STORAGE_KEY = "ganesha_admin";
const estadoLabel = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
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

function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (caracter) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[caracter]));
}

function estadoClase(estado) {
  return "state-" + String(estado || "").replace(/\s+/g, "-");
}

function colorUrgencia(urgencia) {
  if (urgencia === "alta") return "#dc2626";
  if (urgencia === "media") return "#f59e0b";
  if (urgencia === "baja") return "#16a34a";
  return "#1466e8";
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
  const listaEl = document.getElementById("reportes-list");
  const totalEl = document.getElementById("total");
  const nuevosEl = document.getElementById("nuevos");
  const wsStatusEl = document.getElementById("ws-status");
  const wsDotEl = document.getElementById("ws-dot");
  const livePill = document.querySelector(".live-pill");

  // Mapa centrado en Riobamba.
  const map = L.map("map", { zoomControl: true }).setView([-1.6706, -78.6546], 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const markersLayer = L.layerGroup().addTo(map);
  const marcadores = new Map();

  let reportes = [];
  const nuevos = new Set();
  let socket = null;
  let reconnectTimer = null;

  function filtrados() {
    const categoria = catSelect.value;
    const subcategoria = subSelect.value;
    const urgencia = urgenciaSelect.value;
    const estado = estadoSelect.value;
    const desde = desdeInput.value;
    const hasta = hastaInput.value;

    return reportes.filter((reporte) => {
      if (categoria && reporte.categoria !== categoria) return false;
      if (subcategoria && reporte.subcategoria !== subcategoria) return false;
      if (urgencia && reporte.urgencia !== urgencia) return false;
      if (estado && reporte.estado !== estado) return false;
      const fecha = (reporte.creado_en || "").slice(0, 10);
      if (desde && fecha < desde) return false;
      if (hasta && fecha > hasta) return false;
      return true;
    });
  }

  function cargarSubcategorias() {
    const categoria = catSelect.value;
    const anterior = subSelect.value;
    const subcategorias = [...new Set(
      reportes
        .filter((reporte) => !categoria || reporte.categoria === categoria)
        .map((reporte) => reporte.subcategoria)
        .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));

    subSelect.innerHTML = "";
    subSelect.add(new Option("Todas", ""));
    subcategorias.forEach((nombre) => subSelect.add(new Option(nombre, nombre)));

    if ([...subSelect.options].some((opcion) => opcion.value === anterior)) {
      subSelect.value = anterior;
    } else {
      subSelect.value = "";
    }
  }

  function cargarFiltros() {
    const anterior = catSelect.value;
    const categorias = [...new Set(
      reportes.map((reporte) => reporte.categoria).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));

    catSelect.innerHTML = "";
    catSelect.add(new Option("Todas", ""));
    categorias.forEach((nombre) => catSelect.add(new Option(nombre, nombre)));

    if ([...catSelect.options].some((opcion) => opcion.value === anterior)) {
      catSelect.value = anterior;
    } else {
      catSelect.value = "";
    }

    cargarSubcategorias();
  }

  function abrirReporte(reporte) {
    const marcador = marcadores.get(reporte.id);
    if (!marcador) return;
    map.setView(marcador.getLatLng(), 15, { animate: true });
    marcador.openPopup();
  }

  function render() {
    const visibles = filtrados();

    markersLayer.clearLayers();
    marcadores.clear();

    visibles.forEach((reporte) => {
      const latitud = Number(reporte.latitud);
      const longitud = Number(reporte.longitud);
      if (!Number.isFinite(latitud) || !Number.isFinite(longitud)) return;

      const marcador = L.circleMarker([latitud, longitud], {
        radius: 8,
        color: "#ffffff",
        weight: 2,
        fillColor: colorUrgencia(reporte.urgencia),
        fillOpacity: 1,
      }).addTo(markersLayer);

      marcador.bindPopup(`
        <div class="popup-title">
          <strong>${esc(reporte.subcategoria)}</strong>
          <span class="badge ${esc(reporte.urgencia)}">${esc(reporte.urgencia)}</span>
        </div>
        <div class="popup-desc">${esc(reporte.descripcion)}</div>
        <div class="popup-meta">
          <span>${esc(reporte.ciudadano)} · ${esc(reporte.ubicacion)}</span>
          <span>${esc(reporte.categoria)} · ${esc(reporte.creado_en)}</span>
          <span>Estado: ${esc(estadoLabel[reporte.estado] || reporte.estado)}</span>
        </div>
      `);

      marcadores.set(reporte.id, marcador);
    });

    const ordenados = [...visibles].sort((a, b) => b.id - a.id);
    listaEl.innerHTML = "";

    if (!ordenados.length) {
      const vacio = document.createElement("p");
      vacio.className = "empty-state";
      vacio.textContent = reportes.length
        ? "No hay reportes que coincidan con los filtros."
        : "Esperando reportes nuevos...";
      listaEl.appendChild(vacio);
    } else {
      const fragmento = document.createDocumentFragment();
      ordenados.forEach((reporte) => {
        const tarjeta = document.createElement("article");
        tarjeta.className = "report-card" + (nuevos.has(reporte.id) ? " is-new" : "");
        tarjeta.tabIndex = 0;
        tarjeta.setAttribute("role", "button");
        tarjeta.innerHTML = `
          <div class="report-top">
            <span class="report-id">#${reporte.id}</span>
            <span class="badge ${esc(reporte.urgencia)}">${esc(reporte.urgencia)}</span>
          </div>
          <h3 class="report-title">${esc(reporte.subcategoria)} <span>${esc(reporte.categoria)}</span></h3>
          <p class="report-desc">${esc(reporte.descripcion)}</p>
          <div class="report-meta">
            <strong>${esc(reporte.ciudadano)}</strong>
            <span>${esc(reporte.ubicacion)}</span>
            <span>${esc(reporte.creado_en)}</span>
            <span class="state-pill ${estadoClase(reporte.estado)}">${esc(estadoLabel[reporte.estado] || reporte.estado)}</span>
          </div>
        `;

        tarjeta.addEventListener("click", () => abrirReporte(reporte));
        tarjeta.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            abrirReporte(reporte);
          }
        });
        fragmento.appendChild(tarjeta);
      });
      listaEl.appendChild(fragmento);
    }

    totalEl.textContent = visibles.length;
    nuevosEl.textContent = nuevos.size;
  }

  function actualizarEstado(conectado) {
    if (conectado === null) {
      wsStatusEl.textContent = "Conectando...";
      wsDotEl.className = "dot";
      livePill.style.opacity = ".55";
      return;
    }

    wsStatusEl.textContent = conectado ? "Conectado" : "Desconectado";
    wsDotEl.className = "dot " + (conectado ? "on" : "off");
    livePill.style.opacity = conectado ? "1" : ".55";
  }

  function conectarWebSocket() {
    clearTimeout(reconnectTimer);
    actualizarEstado(null);

    const protocolo = location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${protocolo}://${location.host}/ws/reportes`);

    socket.addEventListener("open", () => actualizarEstado(true));

    socket.addEventListener("message", (event) => {
      let mensaje;
      try {
        mensaje = JSON.parse(event.data);
      } catch {
        return;
      }

      if (mensaje.tipo === "inicial") {
        reportes = Array.isArray(mensaje.reportes) ? mensaje.reportes : [];
        nuevos.clear();
        cargarFiltros();
        render();
      } else if (mensaje.tipo === "nuevos") {
        const existentes = new Set(reportes.map((reporte) => reporte.id));
        const entrantes = (mensaje.reportes || []).filter((reporte) => !existentes.has(reporte.id));
        entrantes.forEach((reporte) => nuevos.add(reporte.id));
        if (entrantes.length) {
          reportes = reportes.concat(entrantes);
          cargarFiltros();
          render();
        }
      }
    });

    socket.addEventListener("close", () => {
      actualizarEstado(false);
      reconnectTimer = setTimeout(conectarWebSocket, 3000);
    });

    socket.addEventListener("error", () => {
      try {
        socket.close();
      } catch {
        // El cierre ya se gestiona en "close".
      }
    });
  }

  catSelect.addEventListener("change", () => {
    cargarSubcategorias();
    render();
  });
  [subSelect, urgenciaSelect, estadoSelect, desdeInput, hastaInput].forEach((elemento) => {
    elemento.addEventListener("change", render);
  });
  limpiarBtn.addEventListener("click", () => {
    catSelect.value = "";
    subSelect.value = "";
    urgenciaSelect.value = "";
    estadoSelect.value = "";
    desdeInput.value = "";
    hastaInput.value = "";
    cargarSubcategorias();
    render();
  });

  window.addEventListener("beforeunload", () => {
    clearTimeout(reconnectTimer);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  });

  conectarWebSocket();
}
