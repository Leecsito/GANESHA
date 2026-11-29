// Geoportal administrativo: mapa, filtros, detalle y WebSocket de reportes.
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
  const listaEl = document.getElementById("reportes-list");
  const totalEl = document.getElementById("total");
  const nuevosEl = document.getElementById("nuevos");
  const wsStatusEl = document.getElementById("ws-status");
  const wsDotEl = document.getElementById("ws-dot");
  const livePill = document.querySelector(".live-pill");
  const detalleEl = document.getElementById("detalle");
  const detalleBody = document.getElementById("detalle-body");
  const detalleTitulo = document.getElementById("detalle-titulo");
  const detalleBackdrop = document.getElementById("detalle-backdrop");

  // Mapa centrado en Riobamba.
  const map = L.map("map", { zoomControl: true }).setView([-1.6706, -78.6546], 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const markersLayer = L.layerGroup().addTo(map);
  const marcadores = new Map();

  let catalogo = { categorias: [], funcionarios: [] };
  let reportes = [];
  const nuevos = new Set();
  let socket = null;
  let reconnectTimer = null;
  let detalleActual = null;
  let detalleCargando = false;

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

  function subcategoriasDisponibles() {
    const categoria = catSelect.value;
    if (catalogo.categorias.length) {
      const seleccionadas = catalogo.categorias.filter(
        (item) => !categoria || item.nombre === categoria
      );
      return seleccionadas
        .flatMap((item) => item.subcategorias)
        .sort((a, b) => a.localeCompare(b, "es"));
    }
    return [...new Set(
      reportes
        .filter((reporte) => !categoria || reporte.categoria === categoria)
        .map((reporte) => reporte.subcategoria)
        .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));
  }

  function cargarSubcategorias() {
    const anterior = subSelect.value;
    subSelect.innerHTML = "";
    subSelect.add(new Option("Todas", ""));
    subcategoriasDisponibles().forEach((nombre) => {
      subSelect.add(new Option(nombre, nombre));
    });

    if ([...subSelect.options].some((opcion) => opcion.value === anterior)) {
      subSelect.value = anterior;
    } else {
      subSelect.value = "";
    }
  }

  function cargarFiltros() {
    const anterior = catSelect.value;
    const nombres = catalogo.categorias.length
      ? catalogo.categorias.map((item) => item.nombre)
      : [...new Set(
        reportes.map((reporte) => reporte.categoria).filter(Boolean)
      )].sort((a, b) => a.localeCompare(b, "es"));

    catSelect.innerHTML = "";
    catSelect.add(new Option("Todas", ""));
    nombres.forEach((nombre) => catSelect.add(new Option(nombre, nombre)));

    if ([...catSelect.options].some((opcion) => opcion.value === anterior)) {
      catSelect.value = anterior;
    } else {
      catSelect.value = "";
    }

    cargarSubcategorias();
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
        funcionarios: Array.isArray(data.funcionarios) ? data.funcionarios : [],
      };
      cargarFiltros();
      render();
    } catch {
      // Si el catálogo falla, los filtros se llenan con los reportes del WS.
    }
  }

  function abrirReporte(reporte) {
    const marcador = marcadores.get(reporte.id);
    if (marcador) {
      map.setView(marcador.getLatLng(), 15, { animate: true });
      marcador.openPopup();
    }
    abrirDetalle(reporte.id);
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
          <span>Código público: ${esc(reporte.codigo_seguimiento)}</span>
        </div>
      `);
      marcador.on("click", () => abrirDetalle(reporte.id));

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
            <span class="report-id">#${reporte.id} · ${esc(reporte.codigo_seguimiento)}</span>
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

  function cerrarDetalle() {
    detalleEl.hidden = true;
    detalleBackdrop.hidden = true;
    detalleActual = null;
  }

  function opcionesFuncionarios(seleccionado) {
    const opciones = ['<option value="">Sin asignar</option>'];
    catalogo.funcionarios.forEach((funcionario) => {
      const activo = Number(seleccionado) === Number(funcionario.id) ? " selected" : "";
      opciones.push(
        `<option value="${funcionario.id}"${activo}>${esc(funcionario.nombre)}</option>`
      );
    });
    return opciones.join("");
  }

  function renderDetalle(reporte) {
    const siguiente =
      reporte.estado === "pendiente"
        ? "en atencion"
        : reporte.estado === "en atencion"
          ? "cerrada"
          : null;
    const accion = reporte.estado === "pendiente"
      ? "Pasar a en atención"
      : "Marcar como cerrada";
    const historial = Array.isArray(reporte.historial) && reporte.historial.length
      ? reporte.historial.map((cambio) => `
          <li>
            <span class="timeline-dot ${estadoClase(cambio.estado_nuevo)}"></span>
            <div>
              <strong>${esc(estadoLabel[cambio.estado_nuevo] || cambio.estado_nuevo)}</strong>
              <span>${esc(cambio.cambiado_en)} · ${esc(cambio.funcionario)}</span>
            </div>
          </li>
        `).join("")
      : '<li class="timeline-empty">Sin cambios de estado registrados.</li>';

    detalleTitulo.textContent = `${reporte.subcategoria} · #${reporte.id}`;
    detalleBody.innerHTML = `
      <div class="detail-badges">
        <span class="badge ${esc(reporte.urgencia)}">${esc(reporte.urgencia)}</span>
        <span class="state-pill ${estadoClase(reporte.estado)}">${esc(estadoLabel[reporte.estado] || reporte.estado)}</span>
        <code class="detail-code">${esc(reporte.codigo_seguimiento)}</code>
      </div>

      <section class="detail-section">
        <h3>Problema</h3>
        <p class="detail-desc">${esc(reporte.descripcion)}</p>
        <p class="detail-sub">${esc(reporte.categoria)} · ${esc(reporte.subcategoria)}</p>
      </section>

      <section class="detail-section">
        <h3>Ciudadano y ubicación</h3>
        <dl class="detail-grid">
          <div><dt>Nombre</dt><dd>${esc(reporte.ciudadano)}</dd></div>
          <div><dt>Cédula</dt><dd>${esc(reporte.cedula)}</dd></div>
          <div><dt>Teléfono</dt><dd>${esc(reporte.telefono || "—")}</dd></div>
          <div><dt>Correo</dt><dd>${esc(reporte.correo || "—")}</dd></div>
          <div class="wide"><dt>Ubicación</dt><dd>${esc(reporte.ubicacion)}</dd></div>
          <div class="wide"><dt>Coordenadas</dt><dd>${esc(reporte.latitud)}, ${esc(reporte.longitud)}</dd></div>
          <div><dt>Creado</dt><dd>${esc(reporte.creado_en)}</dd></div>
          <div><dt>Funcionario</dt><dd>${esc(reporte.funcionario || "Sin asignar")}</dd></div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>Asignación</h3>
        <div class="detail-actions">
          <select id="detalle-funcionario" aria-label="Funcionario asignado">
            ${opcionesFuncionarios(reporte.funcionario_id)}
          </select>
          <button id="detalle-asignar" class="primary-btn" type="button">Asignar</button>
        </div>
      </section>

      <section class="detail-section">
        <h3>Estado</h3>
        ${siguiente
          ? `<button id="detalle-estado" class="primary-btn" type="button" data-estado="${siguiente}">${accion}</button>
             <p class="detail-hint">Flujo válido: pendiente → en atención → cerrada.</p>`
          : `<p class="detail-hint">Reporte cerrado. No admite más cambios de estado.</p>`}
      </section>

      <section class="detail-section">
        <h3>Historial de estados</h3>
        <ol class="timeline">${historial}</ol>
      </section>
    `;

    const asignarBtn = document.getElementById("detalle-asignar");
    if (asignarBtn) {
      asignarBtn.addEventListener("click", () => {
        const select = document.getElementById("detalle-funcionario");
        if (!select.value) {
          window.alert("Selecciona un funcionario para asignar.");
          return;
        }
        ejecutarAccion(
          `/api/admin/reportes/${reporte.id}/asignar`,
          { funcionario_id: Number(select.value) }
        );
      });
    }

    const estadoBtn = document.getElementById("detalle-estado");
    if (estadoBtn) {
      estadoBtn.addEventListener("click", () => {
        const destino = estadoBtn.dataset.estado;
        const etiqueta = estadoLabel[destino] || destino;
        if (!window.confirm(`¿Cambiar el reporte a "${etiqueta}"?`)) return;
        ejecutarAccion(
          `/api/admin/reportes/${reporte.id}/estado`,
          { estado: destino }
        );
      });
    }
  }

  async function ejecutarAccion(url, body) {
    try {
      const respuesta = await fetch(url, {
        method: "POST",
        headers: adminHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      });
      const data = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) {
        throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo completar la acción.");
      }
      renderDetalle(data);
    } catch (error) {
      window.alert(error instanceof TypeError ? "No se pudo conectar con el servidor." : error.message);
    }
  }

  async function abrirDetalle(reporteId, silencioso = false) {
    if (detalleCargando) return;
    detalleCargando = true;
    detalleActual = reporteId;
    detalleEl.hidden = false;
    detalleBackdrop.hidden = false;
    if (!silencioso) {
      detalleBody.innerHTML = '<p class="empty-state">Cargando detalle...</p>';
    }

    try {
      const respuesta = await fetch(`/api/admin/reportes/${reporteId}`, {
        headers: adminHeaders(),
      });
      const data = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) {
        throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo cargar el reporte.");
      }
      renderDetalle(data);
    } catch (error) {
      detalleBody.innerHTML = `<p class="empty-state error-text">${esc(error.message)}</p>`;
    } finally {
      detalleCargando = false;
    }
  }

  document.getElementById("detalle-cerrar").addEventListener("click", cerrarDetalle);
  detalleBackdrop.addEventListener("click", cerrarDetalle);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cerrarDetalle();
  });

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
      } else if (mensaje.tipo === "actualizacion" || mensaje.tipo === "nuevos") {
        const previos = new Set(reportes.map((reporte) => reporte.id));
        const entrantes = (mensaje.reportes || []);
        if (mensaje.tipo === "actualizacion") {
          reportes = entrantes;
        } else {
          const existentes = new Set(reportes.map((reporte) => reporte.id));
          reportes = reportes.concat(entrantes.filter((reporte) => !existentes.has(reporte.id)));
        }
        reportes.forEach((reporte) => {
          if (!previos.has(reporte.id)) nuevos.add(reporte.id);
        });
        cargarFiltros();
        render();
        if (detalleActual) abrirDetalle(detalleActual, true);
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

  cargarCatalogo();
  conectarWebSocket();
}
