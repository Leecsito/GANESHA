// Geoportal administrativo: mapa, filtros, detalle y WebSocket de reportes.
const estadoLabel = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};

const sesion = window.GaneshaSesion;

if (sesion && sesion.funcionario) {
  iniciar(sesion);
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
  if (urgencia === "alta") return "#C23E73";
  if (urgencia === "media") return "#B45309";
  if (urgencia === "baja") return "#2F7D5A";
  return "#1D356D";
}

function iniciar(sesion) {
  const admin = sesion.funcionario;
  const adminHeaders = (extra = {}) => sesion.headers(extra);

  const catGroup = document.getElementById("filtro-categoria");
  const subGroup = document.getElementById("filtro-subcategoria");
  const subWrap = document.getElementById("grupo-subcategoria");
  const urgenciaGroup = document.getElementById("filtro-urgencia");
  const estadoGroup = document.getElementById("filtro-estado");
  const rangosGroup = document.getElementById("rangos-fecha");
  const desdeInput = document.getElementById("fecha-desde");
  const hastaInput = document.getElementById("fecha-hasta");
  const limpiarBtn = document.getElementById("limpiar");
  const filtrosCountEl = document.getElementById("filtros-activos");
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
  const filtrosPanel = document.getElementById("panel-filtros");
  const reportesPanel = document.getElementById("panel-reportes");
  const toggleFiltrosBtn = document.getElementById("toggle-filtros");
  const toggleReportesBtn = document.getElementById("toggle-reportes");
  const cerrarFiltrosBtn = document.getElementById("cerrar-filtros");
  const cerrarReportesBtn = document.getElementById("cerrar-reportes");
  const mobileBackdrop = document.getElementById("mobile-panel-backdrop");
  const mobileMedia = window.matchMedia("(max-width: 720px)");
  const mapaMovilMedia = window.matchMedia("(max-width: 979.98px)");

  // Mapa centrado en Riobamba.
  const map = L.map("map", { zoomControl: true }).setView([-1.6706, -78.6546], 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const markersLayer = L.layerGroup().addTo(map);
  const marcadores = new Map();

  let catalogo = { categorias: [] };
  let reportes = [];
  const nuevos = new Set();
  let socket = null;
  let reconnectTimer = null;
  let detalleActual = null;
  let detalleCargando = false;
  let panelMovil = null;
  let evidenciaToken = 0;
  let urlsEvidencia = [];

  const filtros = {
    categoria: "",
    subcategoria: "",
    urgencias: new Set(),
    estados: new Set(),
    desde: "",
    hasta: "",
  };
  let opcionesCategorias = null;
  let opcionesSubcategorias = null;

  function revocarEvidencia() {
    urlsEvidencia.forEach((url) => URL.revokeObjectURL(url));
    urlsEvidencia = [];
  }

  async function cargarEvidencia(reporteId, enlace, imagen, estado, token) {
    try {
      const respuesta = await fetch(
        `/api/admin/reportes/${reporteId}/adjunto`,
        { headers: adminHeaders({ Accept: "image/*" }) }
      );
      if (token !== evidenciaToken) return;
      if (!respuesta.ok) {
        if (respuesta.status === 404) {
          throw new Error("La foto no está disponible.");
        }
        if (respuesta.status === 401) {
          throw new Error("No se pudo autenticar la sesión.");
        }
        throw new Error(`No se pudo cargar la foto (${respuesta.status}).`);
      }

      const tipo = respuesta.headers.get("Content-Type") || "";
      if (!tipo.startsWith("image/")) {
        throw new Error("El servidor no devolvió una imagen válida.");
      }

      const blob = await respuesta.blob();
      if (token !== evidenciaToken) return;
      if (!blob.size) {
        throw new Error("La foto está vacía.");
      }

      const url = URL.createObjectURL(blob);
      urlsEvidencia.push(url);
      if (token !== evidenciaToken) {
        URL.revokeObjectURL(url);
        return;
      }

      imagen.addEventListener(
        "load",
        () => {
          if (token !== evidenciaToken) return;
          enlace.hidden = false;
          estado.remove();
        },
        { once: true }
      );
      imagen.addEventListener(
        "error",
        () => {
          URL.revokeObjectURL(url);
          estado.textContent = "No se pudo mostrar la foto.";
          estado.classList.add("error-text");
        },
        { once: true }
      );
      imagen.src = url;
      enlace.href = url;
    } catch (error) {
      if (token !== evidenciaToken) return;
      estado.textContent = error.message || "No se pudo cargar la foto.";
      estado.classList.add("error-text");
    }
  }

  function crearPopupReporte(reporte) {
    const contenedor = document.createElement("div");
    contenedor.className = "popup-card";

    const titulo = document.createElement("div");
    titulo.className = "popup-title";
    const nombre = document.createElement("strong");
    nombre.textContent = reporte.subcategoria || "Reporte";
    const badge = document.createElement("span");
    badge.className = `badge ${String(reporte.urgencia || "")}`;
    badge.textContent = reporte.urgencia || "sin urgencia";
    titulo.append(nombre, badge);

    const meta = document.createElement("dl");
    meta.className = "popup-meta";
    [
      ["Estado", estadoLabel[reporte.estado] || reporte.estado],
      ["Código", reporte.codigo_seguimiento],
      ["Ubicación", reporte.ubicacion],
      ["Fecha", reporte.creado_en],
    ].forEach(([etiqueta, valor]) => {
      const dt = document.createElement("dt");
      dt.textContent = etiqueta;
      const dd = document.createElement("dd");
      dd.textContent = valor || "—";
      meta.append(dt, dd);
    });

    const acciones = document.createElement("div");
    acciones.className = "popup-actions";
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "primary-btn popup-manage";
    boton.textContent = "Gestionar";
    boton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      map.closePopup();
      abrirDetalle(reporte.id);
    });
    acciones.append(boton);

    contenedor.append(titulo, meta, acciones);
    return contenedor;
  }

  function filtrados() {
    const { categoria, subcategoria, urgencias, estados, desde, hasta } = filtros;

    return reportes.filter((reporte) => {
      if (categoria && reporte.categoria !== categoria) return false;
      if (subcategoria && reporte.subcategoria !== subcategoria) return false;
      if (urgencias.size && !urgencias.has(reporte.urgencia)) return false;
      if (estados.size && !estados.has(reporte.estado)) return false;
      const fecha = (reporte.creado_en || "").slice(0, 10);
      if (desde && fecha < desde) return false;
      if (hasta && fecha > hasta) return false;
      return true;
    });
  }

  function subcategoriasDisponibles() {
    if (catalogo.categorias.length) {
      return catalogo.categorias
        .filter((item) => item.nombre === filtros.categoria)
        .flatMap((item) => item.subcategorias)
        .sort((a, b) => a.localeCompare(b, "es"));
    }
    return [...new Set(
      reportes
        .filter((reporte) => reporte.categoria === filtros.categoria)
        .map((reporte) => reporte.subcategoria)
        .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));
  }

  function crearChip(etiqueta, valor, activo, alHacerClic, clasePunto = "") {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "chip";
    boton.dataset.value = valor;
    boton.setAttribute("aria-pressed", String(activo));

    if (clasePunto) {
      const punto = document.createElement("i");
      punto.className = "chip-dot " + clasePunto;
      punto.setAttribute("aria-hidden", "true");
      boton.appendChild(punto);
    }

    boton.appendChild(document.createTextNode(etiqueta));
    boton.addEventListener("click", alHacerClic);
    return boton;
  }

  function sincronizarGrupo(grupo, valor) {
    grupo.querySelectorAll(".chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.value === valor));
    });
  }

  function sincronizarGrupoMultiple(grupo, valores) {
    grupo.querySelectorAll(".chip").forEach((chip) => {
      const activo = chip.dataset.value
        ? valores.has(chip.dataset.value)
        : valores.size === 0;
      chip.setAttribute("aria-pressed", String(activo));
    });
  }

  function nombresCategorias() {
    if (catalogo.categorias.length) {
      return catalogo.categorias.map((item) => item.nombre);
    }
    return [...new Set(
      reportes.map((reporte) => reporte.categoria).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));
  }

  function renderCategorias() {
    const nombres = nombresCategorias();
    const firma = nombres.join("\u0001");

    if (opcionesCategorias === null || firma !== opcionesCategorias.join("\u0001")) {
      opcionesCategorias = nombres;
      catGroup.innerHTML = "";
      catGroup.appendChild(
        crearChip("Todas", "", filtros.categoria === "", () => seleccionarCategoria(""))
      );
      nombres.forEach((nombre) => {
        catGroup.appendChild(
          crearChip(nombre, nombre, filtros.categoria === nombre, () => seleccionarCategoria(nombre))
        );
      });
    }

    if (filtros.categoria && !nombres.includes(filtros.categoria)) {
      filtros.categoria = "";
      filtros.subcategoria = "";
      opcionesSubcategorias = null;
    }

    sincronizarGrupo(catGroup, filtros.categoria);
    renderSubcategorias();
  }

  function renderSubcategorias() {
    subWrap.hidden = !filtros.categoria;

    if (!filtros.categoria) {
      filtros.subcategoria = "";
      opcionesSubcategorias = null;
      sincronizarGrupo(subGroup, "");
      return;
    }

    const nombres = subcategoriasDisponibles();
    const firma = nombres.join("\u0001");

    if (opcionesSubcategorias === null || firma !== opcionesSubcategorias.join("\u0001")) {
      opcionesSubcategorias = nombres;
      subGroup.innerHTML = "";
      subGroup.appendChild(
        crearChip("Todas", "", filtros.subcategoria === "", () => seleccionarSubcategoria(""))
      );
      nombres.forEach((nombre) => {
        subGroup.appendChild(
          crearChip(nombre, nombre, filtros.subcategoria === nombre, () => seleccionarSubcategoria(nombre))
        );
      });
    }

    if (filtros.subcategoria && !nombres.includes(filtros.subcategoria)) {
      filtros.subcategoria = "";
    }

    sincronizarGrupo(subGroup, filtros.subcategoria);
  }

  function seleccionarCategoria(nombre) {
    if (filtros.categoria === nombre) return;
    filtros.categoria = nombre;
    filtros.subcategoria = "";
    opcionesSubcategorias = null;
    sincronizarGrupo(catGroup, filtros.categoria);
    renderSubcategorias();
    actualizarEstadoFiltros();
    render();
  }

  function seleccionarSubcategoria(nombre) {
    if (filtros.subcategoria === nombre) return;
    filtros.subcategoria = nombre;
    sincronizarGrupo(subGroup, filtros.subcategoria);
    actualizarEstadoFiltros();
    render();
  }

  function alternarMultiple(conjunto, valor) {
    if (!valor) {
      conjunto.clear();
    } else if (conjunto.has(valor)) {
      conjunto.delete(valor);
    } else {
      conjunto.add(valor);
    }
  }

  function fechaISO(fecha) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, "0");
    const dia = String(fecha.getDate()).padStart(2, "0");
    return `${anio}-${mes}-${dia}`;
  }

  function sumarDias(fecha, dias) {
    return fechaISO(new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + dias));
  }

  function rangoFechaSeleccionado() {
    if (!filtros.desde && !filtros.hasta) return "siempre";

    const hoy = new Date();
    const opciones = {
      hoy: [fechaISO(hoy), fechaISO(hoy)],
      7: [sumarDias(hoy, -6), fechaISO(hoy)],
      30: [sumarDias(hoy, -29), fechaISO(hoy)],
    };

    return Object.entries(opciones).find(
      ([, [desde, hasta]]) => filtros.desde === desde && filtros.hasta === hasta
    )?.[0] || "";
  }

  function actualizarRangosFecha() {
    const activo = rangoFechaSeleccionado();
    rangosGroup.querySelectorAll(".chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.rango === activo));
    });
  }

  function contarFiltrosActivos() {
    let total = 0;
    if (filtros.categoria) total += 1;
    if (filtros.subcategoria) total += 1;
    if (filtros.urgencias.size) total += 1;
    if (filtros.estados.size) total += 1;
    if (filtros.desde || filtros.hasta) total += 1;
    return total;
  }

  function actualizarEstadoFiltros() {
    const activos = contarFiltrosActivos();
    const etiqueta = activos === 1 ? "1 filtro activo" : `${activos} filtros activos`;

    filtrosCountEl.textContent = String(activos);
    filtrosCountEl.setAttribute("aria-label", etiqueta);
    filtrosCountEl.title = etiqueta;
    filtrosCountEl.classList.toggle("is-empty", activos === 0);
    limpiarBtn.disabled = activos === 0;
    actualizarRangosFecha();
  }

  function actualizarOpcionesFiltros() {
    renderCategorias();
    actualizarEstadoFiltros();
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
      actualizarOpcionesFiltros();
      render();
    } catch {
      // Si el catálogo falla, los filtros se llenan con los reportes del WS.
    }
  }

  function abrirReporte(reporte) {
    cerrarPanelMovil(false);
    const marcador = marcadores.get(reporte.id);
    if (marcador) {
      map.setView(marcador.getLatLng(), 15, { animate: true });
      marcador.closePopup();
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

      if (mapaMovilMedia.matches) {
        marcador.on("click", () => {
          map.closePopup();
          abrirDetalle(reporte.id);
        });
      } else {
        marcador.bindPopup(crearPopupReporte(reporte), {
          maxWidth: 300,
          minWidth: 240,
        });
      }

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

  function atraparFocoPanel(event) {
    if (!panelMovil || event.key !== "Tab") return;

    const enfocables = [...panelMovil.panel.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter((elemento) => elemento.offsetParent !== null && !elemento.closest("[hidden]"));

    if (!enfocables.length) return;

    const primero = enfocables[0];
    const ultimo = enfocables[enfocables.length - 1];

    if (event.shiftKey && document.activeElement === primero) {
      event.preventDefault();
      ultimo.focus();
    } else if (!event.shiftKey && document.activeElement === ultimo) {
      event.preventDefault();
      primero.focus();
    }
  }

  function cerrarPanelMovil(devolverFoco = true) {
    if (!panelMovil) {
      mobileBackdrop.hidden = true;
      document.body.classList.remove("mobile-panel-open");
      return;
    }

    const { panel, boton } = panelMovil;
    panel.classList.remove("is-open");
    panel.setAttribute("aria-hidden", "true");
    boton.setAttribute("aria-expanded", "false");
    mobileBackdrop.hidden = true;
    document.body.classList.remove("mobile-panel-open");
    panelMovil = null;

    if (devolverFoco) boton.focus();
  }

  function abrirPanelMovil(panel, boton) {
    if (!mobileMedia.matches) return;

    if (panelMovil) cerrarPanelMovil(false);

    panel.classList.add("is-open");
    panel.removeAttribute("aria-hidden");
    boton.setAttribute("aria-expanded", "true");
    mobileBackdrop.hidden = false;
    document.body.classList.add("mobile-panel-open");
    panelMovil = { panel, boton };

    const cerrar = panel.querySelector(".mobile-panel-close");
    if (cerrar) cerrar.focus();
  }

  function alternarPanelMovil(panel, boton) {
    if (!mobileMedia.matches) return;

    if (panelMovil?.panel === panel) {
      cerrarPanelMovil();
      return;
    }

    abrirPanelMovil(panel, boton);
  }

  function ajustarPanelesMoviles() {
    if (mobileMedia.matches) {
      if (!panelMovil) {
        filtrosPanel.setAttribute("aria-hidden", "true");
        reportesPanel.setAttribute("aria-hidden", "true");
      }
      return;
    }

    cerrarPanelMovil(false);
    filtrosPanel.removeAttribute("aria-hidden");
    reportesPanel.removeAttribute("aria-hidden");
    mobileBackdrop.hidden = true;
    document.body.classList.remove("mobile-panel-open");
    toggleFiltrosBtn.setAttribute("aria-expanded", "false");
    toggleReportesBtn.setAttribute("aria-expanded", "false");
  }

  function renderDetalle(reporte) {
    evidenciaToken += 1;
    revocarEvidencia();
    const asignado = reporte.funcionario_id !== null && reporte.funcionario_id !== undefined;
    const esMio = asignado && Number(reporte.funcionario_id) === Number(admin.id);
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

    const responsable = esMio
      ? `<p class="detail-owner">A tu cargo</p>
         <p class="detail-hint">Solo tú puedes cambiar el estado de este reporte.</p>`
      : asignado
        ? `<p class="detail-owner">Asignado a ${esc(reporte.funcionario || "otro funcionario")}</p>
           <p class="detail-hint">Solo el funcionario responsable puede cambiar el estado.</p>`
        : `<p class="detail-owner">Sin responsable</p>
           <p class="detail-hint">${reporte.estado === "cerrada" ? "Reporte cerrado." : "Toma el reporte para atenderlo."}</p>`;
    const tomarBoton = !asignado && reporte.estado !== "cerrada"
      ? '<div class="detail-actions"><button id="detalle-tomar" class="primary-btn" type="button">Tomar reporte</button></div>'
      : "";
    const estadoAcciones = reporte.estado === "cerrada"
      ? '<p class="detail-hint">Reporte cerrado. No admite más cambios de estado.</p>'
      : esMio && siguiente
        ? `<button id="detalle-estado" class="primary-btn" type="button" data-estado="${siguiente}">${accion}</button>
           <p class="detail-hint">Flujo válido: pendiente → en atención → cerrada.</p>`
        : asignado
          ? '<p class="detail-hint">Solo el funcionario responsable puede cambiar el estado.</p>'
          : '<p class="detail-hint">Toma el reporte para cambiar su estado.</p>';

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
        <h3>Evidencia fotográfica</h3>
        <div id="detalle-evidencia" class="detail-evidence"></div>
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
        <h3>Responsable</h3>
        ${responsable}
        ${tomarBoton}
      </section>

      <section class="detail-section">
        <h3>Estado</h3>
        ${estadoAcciones}
      </section>

      <section class="detail-section">
        <h3>Historial de estados</h3>
        <ol class="timeline">${historial}</ol>
      </section>
    `;

    const evidenciaContenedor = document.getElementById("detalle-evidencia");
    if (reporte.adjunto) {
      const enlace = document.createElement("a");
      enlace.className = "detail-evidence-link";
      enlace.target = "_blank";
      enlace.rel = "noopener";
      enlace.hidden = true;
      enlace.setAttribute("aria-label", "Abrir la foto del reporte");
      const imagen = document.createElement("img");
      imagen.alt = "Evidencia fotográfica del reporte";
      imagen.loading = "eager";
      const estadoEvidencia = document.createElement("p");
      estadoEvidencia.className = "detail-hint";
      estadoEvidencia.setAttribute("aria-live", "polite");
      estadoEvidencia.textContent = "Cargando foto...";
      enlace.append(imagen);
      evidenciaContenedor.append(enlace, estadoEvidencia);
      cargarEvidencia(
        reporte.id,
        enlace,
        imagen,
        estadoEvidencia,
        evidenciaToken
      );
    } else {
      const vacio = document.createElement("p");
      vacio.className = "detail-hint";
      vacio.textContent = "Sin foto adjunta.";
      evidenciaContenedor.append(vacio);
    }

    const tomarBtn = document.getElementById("detalle-tomar");
    if (tomarBtn) {
      tomarBtn.addEventListener("click", () => {
        ejecutarAccion(
          `/api/admin/reportes/${reporte.id}/asignar`,
          { funcionario_id: Number(admin.id) }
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
      document.getElementById("detalle-cerrar").focus();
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
    if (event.key === "Escape") {
      cerrarDetalle();
      cerrarPanelMovil();
    }
    if (event.key === "Tab") atraparFocoPanel(event);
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
        actualizarOpcionesFiltros();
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
        actualizarOpcionesFiltros();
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

  urgenciaGroup.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      alternarMultiple(filtros.urgencias, chip.dataset.value);
      sincronizarGrupoMultiple(urgenciaGroup, filtros.urgencias);
      actualizarEstadoFiltros();
      render();
    });
  });

  estadoGroup.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      alternarMultiple(filtros.estados, chip.dataset.value);
      sincronizarGrupoMultiple(estadoGroup, filtros.estados);
      actualizarEstadoFiltros();
      render();
    });
  });

  rangosGroup.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const yaActivo = chip.getAttribute("aria-pressed") === "true";
      const rango = chip.dataset.rango;
      if (rango === "siempre" || yaActivo) {
        filtros.desde = "";
        filtros.hasta = "";
      } else {
        const hoy = new Date();
        const dias = rango === "hoy" ? 0 : Number(rango) - 1;
        filtros.desde = sumarDias(hoy, -dias);
        filtros.hasta = fechaISO(hoy);
      }
      desdeInput.value = filtros.desde;
      hastaInput.value = filtros.hasta;
      actualizarEstadoFiltros();
      render();
    });
  });

  [desdeInput, hastaInput].forEach((entrada) => {
    entrada.addEventListener("change", () => {
      filtros.desde = desdeInput.value;
      filtros.hasta = hastaInput.value;
      actualizarEstadoFiltros();
      render();
    });
  });

  limpiarBtn.addEventListener("click", () => {
    filtros.categoria = "";
    filtros.subcategoria = "";
    filtros.urgencias.clear();
    filtros.estados.clear();
    filtros.desde = "";
    filtros.hasta = "";
    desdeInput.value = "";
    hastaInput.value = "";
    opcionesSubcategorias = null;
    sincronizarGrupo(catGroup, "");
    sincronizarGrupoMultiple(urgenciaGroup, filtros.urgencias);
    sincronizarGrupoMultiple(estadoGroup, filtros.estados);
    renderSubcategorias();
    actualizarEstadoFiltros();
    render();
  });

  actualizarEstadoFiltros();
  renderSubcategorias();

  toggleFiltrosBtn.addEventListener("click", () => {
    alternarPanelMovil(filtrosPanel, toggleFiltrosBtn);
  });
  toggleReportesBtn.addEventListener("click", () => {
    alternarPanelMovil(reportesPanel, toggleReportesBtn);
  });
  cerrarFiltrosBtn.addEventListener("click", () => cerrarPanelMovil());
  cerrarReportesBtn.addEventListener("click", () => cerrarPanelMovil());
  mobileBackdrop.addEventListener("click", () => cerrarPanelMovil());

  if (typeof mobileMedia.addEventListener === "function") {
    mobileMedia.addEventListener("change", ajustarPanelesMoviles);
  } else {
    mobileMedia.addListener(ajustarPanelesMoviles);
  }
  ajustarPanelesMoviles();

  const ajustarInteraccionMapa = () => {
    map.closePopup();
    render();
  };
  if (typeof mapaMovilMedia.addEventListener === "function") {
    mapaMovilMedia.addEventListener("change", ajustarInteraccionMapa);
  } else {
    mapaMovilMedia.addListener(ajustarInteraccionMapa);
  }

  window.addEventListener("beforeunload", () => {
    clearTimeout(reconnectTimer);
    revocarEvidencia();
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  });

  cargarCatalogo();
  conectarWebSocket();
}
