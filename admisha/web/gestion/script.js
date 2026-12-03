// Gestión de reportes: KPIs, filtros, cola operativa, detalle y acciones.
const ESTADO_LABEL = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};
const URGENCIA_PESO = { alta: 0, media: 1, baja: 2 };
const CENTRO_RIOBAMBA = [-1.6706, -78.6546];

const sesion = window.GaneshaSesion;

if (sesion && sesion.funcionario) {
  iniciar(sesion);
}

function iniciar(sesion) {
  const admin = sesion.funcionario;

  const kpiCriticas = document.getElementById("kpi-criticas");
  const kpiUltimaHora = document.getElementById("kpi-ultima-hora");
  const kpiGeolocalizadas = document.getElementById("kpi-geolocalizadas");
  const kpiTotal = document.getElementById("kpi-total");

  const reiniciarBtn = document.getElementById("reiniciar");
  const busquedaInput = document.getElementById("busqueda");
  const categoriaGroup = document.getElementById("filtro-categoria");
  const prioridadGroup = document.getElementById("filtro-prioridad");
  const estadoGroup = document.getElementById("filtro-estado");
  const asignacionBtn = document.getElementById("filtro-asignacion");
  const rangosGroup = document.getElementById("rangos-fecha");
  const desdeInput = document.getElementById("fecha-desde");
  const hastaInput = document.getElementById("fecha-hasta");

  const colaEl = document.getElementById("cola");
  const colaContador = document.getElementById("cola-contador");
  const ordenSelect = document.getElementById("orden");

  const detalleEl = document.getElementById("detalle");
  const detalleBadge = document.getElementById("detalle-badge");

  const panelFiltros = document.getElementById("panel-filtros-gestion");
  const panelDetalle = document.getElementById("panel-detalle-gestion");
  const toggleFiltrosBtn = document.getElementById("toggle-filtros-movil");
  const toggleDetalleBtn = document.getElementById("toggle-detalle-movil");
  const cerrarFiltrosBtn = document.getElementById("cerrar-filtros-movil");
  const cerrarDetalleBtn = document.getElementById("cerrar-detalle-movil");
  const mobileBackdrop = document.getElementById("gestion-panel-backdrop");
  const mobileMedia = window.matchMedia("(max-width: 720px)");

  let reportes = [];
  let detalleActual = null;
  let seleccionadoId = null;
  let huellaSeleccionada = "";
  let detalleToken = 0;
  let evidenciaToken = 0;
  let urlsEvidencia = [];
  let accionEnCurso = false;
  let socket = null;
  let reconnectTimer = null;
  let cerrando = false;
  let categorias = [];
  let firmaCategorias = "";
  let panelMovil = null;

  const filtros = {
    texto: "",
    urgencia: "",
    estado: "",
    asignacion: "",
    categoria: "",
    desde: "",
    hasta: "",
  };
  let orden = "recientes";

  // Mini mapa siempre visible, centrado en Riobamba.
  let miniMapa = null;
  let capaMarcador = null;
  let marcadorMini = null;

  if (typeof L !== "undefined") {
    miniMapa = L.map("mini-mapa", {
      zoomControl: false,
    }).setView(CENTRO_RIOBAMBA, 13);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(miniMapa);

    capaMarcador = L.layerGroup().addTo(miniMapa);
    window.addEventListener("resize", () => miniMapa.invalidateSize());
    setTimeout(() => miniMapa.invalidateSize(), 0);
  }

  function adminHeaders(extra = {}) {
    return sesion.headers(extra);
  }

  function normalizar(texto) {
    return String(texto ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function estadoClase(estado) {
    return "state-" + String(estado || "").replace(/\s+/g, "-");
  }

  function crearElemento(etiqueta, clase = "", texto = null) {
    const elemento = document.createElement(etiqueta);
    if (clase) elemento.className = clase;
    if (texto !== null && texto !== undefined) {
      elemento.textContent = String(texto);
    }
    return elemento;
  }

  function crearBoton(texto) {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "primary-btn";
    boton.textContent = texto;
    return boton;
  }

  function crearChip(etiqueta, valor, activo, alHacerClic) {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "chip";
    boton.dataset.value = valor;
    boton.setAttribute("aria-pressed", String(activo));
    boton.textContent = etiqueta;
    boton.addEventListener("click", alHacerClic);
    return boton;
  }

  function mensajeError(error) {
    return error instanceof TypeError
      ? "No se pudo conectar con el servidor."
      : error?.message || "No se pudo completar la solicitud.";
  }

  async function pedirJSON(url, opciones = {}) {
    const respuesta = await fetch(url, opciones);
    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      const detalle =
        typeof data.detail === "string"
          ? data.detail
          : "No se pudo completar la solicitud.";
      const error = new Error(detalle);
      error.status = respuesta.status;
      throw error;
    }
    return data;
  }

  function crearEnlaceTelefono(telefono) {
    const enlace = document.createElement("a");
    enlace.href = "tel:" + String(telefono).replace(/[^+\d]/g, "");
    enlace.textContent = String(telefono);
    return enlace;
  }

  function crearEnlaceCorreo(correo) {
    const enlace = document.createElement("a");
    enlace.href = "mailto:" + String(correo).trim();
    enlace.textContent = String(correo);
    return enlace;
  }

  function crearSeccionDetalle(titulo) {
    const seccion = crearElemento("section", "op-section");
    seccion.append(crearElemento("h3", "", titulo));
    return seccion;
  }

  function crearAlerta(texto) {
    const alerta = crearElemento("p", "op-error", texto);
    alerta.setAttribute("role", "alert");
    return alerta;
  }

  function crearDato(dl, etiqueta, valor) {
    const bloque = document.createElement("div");
    bloque.append(crearElemento("dt", "", etiqueta));

    const dd = document.createElement("dd");
    if (valor instanceof Node) {
      dd.append(valor);
    } else {
      dd.textContent =
        valor === null || valor === undefined || valor === ""
          ? "—"
          : String(valor);
    }

    bloque.append(dd);
    dl.append(bloque);
  }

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
      estado.textContent = mensajeError(error);
      estado.classList.add("error-text");
    }
  }

  function fechaReporte(reporte) {
    const texto = String(reporte?.creado_en || "").replace(" ", "T");
    if (!texto) return null;
    const fecha = new Date(texto);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }

  function huellaReporte(reporte) {
    if (!reporte) return "";
    return [
      reporte.id,
      reporte.estado,
      reporte.funcionario_id ?? "",
      reporte.historial_max ?? "",
    ].join("|");
  }

  function renderKPIs() {
    const ahora = Date.now();
    const criticas = reportes.filter(
      (reporte) =>
        reporte.urgencia === "alta" && reporte.estado !== "cerrada"
    ).length;
    const ultimaHora = reportes.filter((reporte) => {
      const fecha = fechaReporte(reporte);
      if (!fecha) return false;
      const diferencia = ahora - fecha.getTime();
      return diferencia >= 0 && diferencia <= 60 * 60 * 1000;
    }).length;
    const geolocalizadas = reportes.filter(
      (reporte) =>
        Number.isFinite(Number(reporte.latitud)) &&
        Number.isFinite(Number(reporte.longitud)) &&
        reporte.latitud !== null &&
        reporte.longitud !== null
    ).length;

    kpiCriticas.textContent = String(criticas);
    kpiUltimaHora.textContent = String(ultimaHora);
    kpiGeolocalizadas.textContent = String(geolocalizadas);
    kpiTotal.textContent = String(reportes.length);
  }

  function reportesFiltrados() {
    const texto = normalizar(filtros.texto);

    return reportes.filter((reporte) => {
      if (filtros.urgencia && reporte.urgencia !== filtros.urgencia) {
        return false;
      }
      if (filtros.estado && reporte.estado !== filtros.estado) {
        return false;
      }
      if (
        filtros.asignacion === "mios" &&
        Number(reporte.funcionario_id) !== Number(admin.id)
      ) {
        return false;
      }
      if (filtros.categoria && reporte.categoria !== filtros.categoria) {
        return false;
      }
      if (filtros.desde || filtros.hasta) {
        const fecha = String(reporte.creado_en || "").slice(0, 10);
        if (filtros.desde && fecha < filtros.desde) return false;
        if (filtros.hasta && fecha > filtros.hasta) return false;
      }
      if (texto) {
        const campos = [
          reporte.nombre || reporte.ciudadano,
          reporte.cedula,
          reporte.codigo_seguimiento,
          reporte.subcategoria,
        ];
        if (!campos.some((campo) => normalizar(campo).includes(texto))) {
          return false;
        }
      }
      return true;
    });
  }

  function tiempoReporte(reporte) {
    const fecha = fechaReporte(reporte);
    return fecha ? fecha.getTime() : null;
  }

  function reportesOrdenados(lista) {
    const copia = [...lista];

    if (orden === "antiguos") {
      return copia.sort((a, b) => {
        const tiempoA = tiempoReporte(a);
        const tiempoB = tiempoReporte(b);
        if (tiempoA === null && tiempoB === null) return a.id - b.id;
        if (tiempoA === null) return 1;
        if (tiempoB === null) return -1;
        return tiempoA - tiempoB || a.id - b.id;
      });
    }

    if (orden === "urgencia") {
      return copia.sort((a, b) => {
        const pesoA = URGENCIA_PESO[a.urgencia] ?? 3;
        const pesoB = URGENCIA_PESO[b.urgencia] ?? 3;
        if (pesoA !== pesoB) return pesoA - pesoB;

        const tiempoA = tiempoReporte(a);
        const tiempoB = tiempoReporte(b);
        if (
          tiempoA !== null &&
          tiempoB !== null &&
          tiempoA !== tiempoB
        ) {
          return tiempoB - tiempoA;
        }
        return b.id - a.id;
      });
    }

    return copia.sort((a, b) => {
      const tiempoA = tiempoReporte(a);
      const tiempoB = tiempoReporte(b);
      if (tiempoA === null && tiempoB === null) return b.id - a.id;
      if (tiempoA === null) return 1;
      if (tiempoB === null) return -1;
      return tiempoB - tiempoA || b.id - a.id;
    });
  }

  function nombresCategorias() {
    return categorias.length
      ? categorias.map((categoria) => categoria.nombre).filter(Boolean)
      : [
          ...new Set(
            reportes.map((reporte) => reporte.categoria).filter(Boolean)
          ),
        ].sort((a, b) => a.localeCompare(b, "es"));
  }

  function seleccionarCategoria(nombre) {
    if (filtros.categoria === nombre) return;
    filtros.categoria = nombre;
    sincronizarGrupo(categoriaGroup, nombre);
    render();
  }

  function actualizarCategorias() {
    const nombres = nombresCategorias();
    const firma = nombres.join("\u0001");

    if (firma !== firmaCategorias) {
      firmaCategorias = firma;
      categoriaGroup.replaceChildren();
      categoriaGroup.append(
        crearChip("Todas", "", filtros.categoria === "", () =>
          seleccionarCategoria("")
        )
      );
      nombres.forEach((nombre) => {
        categoriaGroup.append(
          crearChip(nombre, nombre, filtros.categoria === nombre, () =>
            seleccionarCategoria(nombre)
          )
        );
      });
    }

    if (filtros.categoria && !nombres.includes(filtros.categoria)) {
      filtros.categoria = "";
    }
    sincronizarGrupo(categoriaGroup, filtros.categoria);
  }

  async function cargarCatalogo() {
    try {
      const data = await pedirJSON("/api/admin/catalogo", {
        headers: adminHeaders(),
      });
      categorias = Array.isArray(data.categorias) ? data.categorias : [];
      actualizarCategorias();
    } catch {
      // Si el catálogo falla, los chips se llenan con las categorías del snapshot.
    }
  }

  function fechaISO(fecha) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, "0");
    const dia = String(fecha.getDate()).padStart(2, "0");
    return `${anio}-${mes}-${dia}`;
  }

  function sumarDias(fecha, dias) {
    return fechaISO(
      new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + dias)
    );
  }

  function rangoFechaSeleccionado() {
    if (!filtros.desde && !filtros.hasta) return "siempre";

    const hoy = new Date();
    const opciones = {
      hoy: [fechaISO(hoy), fechaISO(hoy)],
      7: [sumarDias(hoy, -6), fechaISO(hoy)],
      30: [sumarDias(hoy, -29), fechaISO(hoy)],
    };

    return (
      Object.entries(opciones).find(
        ([, [desde, hasta]]) =>
          filtros.desde === desde && filtros.hasta === hasta
      )?.[0] || ""
    );
  }

  function actualizarRangos() {
    const activo = rangoFechaSeleccionado();
    rangosGroup.querySelectorAll(".chip").forEach((chip) => {
      chip.setAttribute(
        "aria-pressed",
        String(chip.dataset.rango === activo)
      );
    });
  }

  function sincronizarGrupo(grupo, valor) {
    grupo.querySelectorAll(".chip").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.value === valor));
    });
  }

  function enlazarGrupoUnico(grupo, clave) {
    grupo.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        filtros[clave] = chip.dataset.value;
        sincronizarGrupo(grupo, filtros[clave]);
        render();
      });
    });
  }

  function renderTarjeta(reporte) {
    const tarjeta = document.createElement("article");
    tarjeta.className =
      "report-card queue-card" +
      (reporte.id === seleccionadoId ? " is-selected" : "");
    tarjeta.tabIndex = 0;
    tarjeta.setAttribute("role", "button");
    tarjeta.dataset.id = String(reporte.id);

    const cabecera = crearElemento("div", "report-top");
    cabecera.append(
      crearElemento(
        "span",
        "report-id",
        `#${reporte.id} · ${reporte.codigo_seguimiento || "Sin código"}`
      )
    );
    cabecera.append(
      crearElemento("span", `badge ${reporte.urgencia}`, reporte.urgencia)
    );

    const titulo = crearElemento("h3", "report-title", reporte.subcategoria);
    titulo.append(crearElemento("span", "", ` ${reporte.categoria}`));

    const meta = crearElemento("div", "report-meta");
    meta.append(crearElemento("strong", "", reporte.ciudadano));
    meta.append(crearElemento("span", "", reporte.creado_en));
    meta.append(
      crearElemento(
        "span",
        `state-pill ${estadoClase(reporte.estado)}`,
        ESTADO_LABEL[reporte.estado] || reporte.estado
      )
    );

    const ubicacion = crearElemento(
      "p",
      "queue-location",
      reporte.ubicacion || "Sin ubicación"
    );
    const asignado = crearElemento(
      "p",
      "queue-assigned",
      reporte.funcionario
        ? `Asignado a ${reporte.funcionario}`
        : "Sin asignar"
    );

    tarjeta.append(cabecera, titulo, meta, ubicacion, asignado);

    tarjeta.addEventListener("click", () => abrirDetalle(reporte.id));
    tarjeta.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        abrirDetalle(reporte.id);
      }
    });

    return tarjeta;
  }

  function renderCola() {
    const visibles = reportesOrdenados(reportesFiltrados());
    colaEl.replaceChildren();

    if (!visibles.length) {
      if (!reportes.length) {
        const vacio = crearElemento("div", "queue-empty");
        vacio.append(crearElemento("strong", "", "Esperando reportes"));
        vacio.append(
          crearElemento(
            "span",
            "",
            "Cuando llegue información por WebSocket aparecerá aquí."
          )
        );
        colaEl.append(vacio);
      } else {
        colaEl.append(
          crearElemento(
            "p",
            "empty-state",
            "No hay reportes que coincidan con los filtros."
          )
        );
      }
    } else {
      const fragmento = document.createDocumentFragment();
      visibles.forEach((reporte) => {
        fragmento.append(renderTarjeta(reporte));
      });
      colaEl.append(fragmento);
    }

    colaContador.textContent =
      visibles.length === 1
        ? "1 reporte visible"
        : `${visibles.length} reportes visibles`;
  }

  function render() {
    renderKPIs();
    renderCola();
  }

  function actualizarMiniMapa(reporte) {
    if (!miniMapa || !capaMarcador) return;

    const latitud = Number(reporte?.latitud);
    const longitud = Number(reporte?.longitud);

    if (
      !reporte ||
      reporte.latitud === null ||
      reporte.longitud === null ||
      !Number.isFinite(latitud) ||
      !Number.isFinite(longitud)
    ) {
      capaMarcador.clearLayers();
      marcadorMini = null;
      miniMapa.setView(CENTRO_RIOBAMBA, 13);
      return;
    }

    if (!marcadorMini) {
      marcadorMini = L.circleMarker([latitud, longitud], {
        radius: 8,
        color: "#ffffff",
        weight: 2,
        fillColor: colorUrgencia(reporte.urgencia),
        fillOpacity: 1,
      }).addTo(capaMarcador);
    } else {
      marcadorMini.setLatLng([latitud, longitud]);
      marcadorMini.setStyle({ fillColor: colorUrgencia(reporte.urgencia) });
    }

    miniMapa.setView([latitud, longitud], 15);
  }

  function colorUrgencia(urgencia) {
    if (urgencia === "alta") return "#C23E73";
    if (urgencia === "media") return "#B45309";
    if (urgencia === "baja") return "#2F7D5A";
    return "#1D356D";
  }

  function renderDetalle(reporte, error = "") {
    detalleActual = reporte;
    huellaSeleccionada = huellaReporte(reporte);
    evidenciaToken += 1;
    revocarEvidencia();
    detalleBadge.className =
      "op-head-badge state-pill " + estadoClase(reporte.estado);
    detalleBadge.textContent =
      ESTADO_LABEL[reporte.estado] || reporte.estado || "Sin selección";

    const fragmento = document.createDocumentFragment();

    if (error) {
      fragmento.append(crearAlerta(error));
    }

    const badges = crearElemento("div", "detail-badges");
    badges.append(
      crearElemento("span", `badge ${reporte.urgencia}`, reporte.urgencia)
    );
    badges.append(
      crearElemento(
        "span",
        `state-pill ${estadoClase(reporte.estado)}`,
        ESTADO_LABEL[reporte.estado] || reporte.estado
      )
    );
    badges.append(
      crearElemento(
        "code",
        "detail-code",
        reporte.codigo_seguimiento || "Sin código"
      )
    );
    fragmento.append(badges);

    const problema = crearSeccionDetalle("Problema");
    problema.append(
      crearElemento("p", "op-desc", reporte.descripcion || "—")
    );
    problema.append(
      crearElemento(
        "p",
        "detail-sub",
        `${reporte.categoria || "Sin categoría"} · ${
          reporte.subcategoria || "Sin subcategoría"
        }`
      )
    );
    fragmento.append(problema);

    const evidencia = crearSeccionDetalle("Evidencia fotográfica");
    const adjunto = reporte.adjunto;
    if (adjunto) {
      const figura = crearElemento("div", "op-evidence");
      const enlace = document.createElement("a");
      enlace.target = "_blank";
      enlace.rel = "noopener";
      enlace.className = "op-evidence-link";
      enlace.hidden = true;
      enlace.setAttribute("aria-label", "Abrir la foto del reporte");
      const imagen = document.createElement("img");
      imagen.alt = "Evidencia fotográfica del reporte";
      imagen.loading = "eager";
      const estadoEvidencia = crearElemento(
        "p",
        "op-hint",
        "Cargando foto..."
      );
      estadoEvidencia.setAttribute("aria-live", "polite");
      enlace.append(imagen);
      figura.append(enlace, estadoEvidencia);

      const metadatos = crearElemento("dl", "op-grid");
      crearDato(
        metadatos,
        "Descripción de la IA",
        adjunto.descripcion_ia || "-"
      );
      crearDato(
        metadatos,
        "Probabilidad de relación",
        adjunto.probabilidad_relacion === null ||
        adjunto.probabilidad_relacion === undefined
          ? "-"
          : `${Math.round(Number(adjunto.probabilidad_relacion) * 100)} %`
      );
      crearDato(
        metadatos,
        "Categoría sugerida",
        adjunto.categoria_sugerida || "-"
      );
      crearDato(
        metadatos,
        "Subcategoría sugerida",
        adjunto.subcategoria_sugerida || "-"
      );
      crearDato(
        metadatos,
        "Dimensiones",
        adjunto.ancho && adjunto.alto
          ? `${adjunto.ancho} × ${adjunto.alto} px`
          : "-"
      );
      crearDato(
        metadatos,
        "Tamaño",
        Number.isFinite(Number(adjunto.tamano_bytes))
          ? `${(Number(adjunto.tamano_bytes) / (1024 * 1024)).toFixed(2)} MB`
          : "-"
      );
      crearDato(metadatos, "Capturada", adjunto.creado_en || "-");
      figura.append(metadatos);

      const marcas = [];
      if (adjunto.contiene_rostros) marcas.push("rostros");
      if (adjunto.contiene_placas) marcas.push("placas");
      if (adjunto.contiene_documento) marcas.push("documento");
      if (marcas.length) {
        figura.append(
          crearElemento(
            "p",
            "op-evidence-warning",
            `La imagen contiene ${marcas.join(", ")}. Revisa su uso antes de compartirla.`
          )
        );
      }
      cargarEvidencia(
        reporte.id,
        enlace,
        imagen,
        estadoEvidencia,
        evidenciaToken
      );
      evidencia.append(figura);
    } else {
      evidencia.append(
        crearElemento("p", "op-hint", "Sin foto adjunta.")
      );
    }
    fragmento.append(evidencia);

    const ciudadano = crearSeccionDetalle("Ciudadano y ubicación");
    const datos = crearElemento("dl", "op-grid");
    crearDato(datos, "Nombre", reporte.ciudadano);
    crearDato(datos, "Cédula", reporte.cedula);
    crearDato(
      datos,
      "Teléfono",
      reporte.telefono ? crearEnlaceTelefono(reporte.telefono) : null
    );
    crearDato(
      datos,
      "Correo",
      reporte.correo ? crearEnlaceCorreo(reporte.correo) : null
    );
    crearDato(datos, "Ubicación", reporte.ubicacion);
    crearDato(
      datos,
      "Coordenadas",
      reporte.latitud !== null && reporte.longitud !== null
        ? `${reporte.latitud}, ${reporte.longitud}`
        : null
    );
    crearDato(datos, "Creado", reporte.creado_en);
    crearDato(datos, "Funcionario", reporte.funcionario || "Sin asignar");
    ciudadano.append(datos);
    fragmento.append(ciudadano);

    const asignado =
      reporte.funcionario_id !== null && reporte.funcionario_id !== undefined;
    const esMio = asignado && Number(reporte.funcionario_id) === Number(admin.id);
    const cerrada = reporte.estado === "cerrada";

    const responsable = crearSeccionDetalle("Responsable");
    responsable.classList.add("op-actions");

    if (esMio) {
      responsable.append(crearElemento("p", "detail-owner", "A tu cargo"));
    } else if (asignado) {
      responsable.append(
        crearElemento(
          "p",
          "detail-owner",
          `Asignado a ${reporte.funcionario || "otro funcionario"}`
        )
      );
    } else {
      responsable.append(
        crearElemento("p", "detail-owner", "Sin responsable")
      );
    }

    if (!asignado && !cerrada) {
      const tomarBoton = crearBoton("Tomar reporte");
      tomarBoton.addEventListener("click", () => {
        tomarReporte(reporte);
      });
      responsable.append(tomarBoton);
      responsable.append(
        crearElemento(
          "p",
          "op-hint",
          "Se asignará a tu usuario y pasará a en atención."
        )
      );
    } else if (esMio && !cerrada) {
      responsable.append(
        crearElemento(
          "p",
          "op-hint",
          "Solo tú puedes cambiar el estado de este reporte."
        )
      );
    } else if (asignado) {
      responsable.append(
        crearElemento(
          "p",
          "op-hint",
          cerrada
            ? "Reporte cerrado."
            : "Solo el funcionario responsable puede cambiar el estado."
        )
      );
    } else {
      responsable.append(
        crearElemento(
          "p",
          "op-hint",
          cerrada ? "Reporte cerrado." : "Toma el reporte para atenderlo."
        )
      );
    }
    fragmento.append(responsable);

    const estadoSeccion = crearSeccionDetalle("Estado");
    estadoSeccion.classList.add("op-actions");

    if (cerrada) {
      estadoSeccion.append(
        crearElemento(
          "p",
          "op-hint",
          "Reporte cerrado. No admite más cambios de estado."
        )
      );
    } else if (reporte.estado === "pendiente" && esMio) {
      const iniciarBoton = crearBoton("Iniciar atención");
      iniciarBoton.addEventListener("click", () => {
        cambiarEstado(reporte, "en atencion");
      });
      estadoSeccion.append(iniciarBoton);
      estadoSeccion.append(
        crearElemento(
          "p",
          "op-hint",
          "Flujo válido: pendiente → en atención → cerrada."
        )
      );
    } else if (reporte.estado === "en atencion" && esMio) {
      const cerrarBoton = crearBoton("Marcar como cerrado");
      cerrarBoton.addEventListener("click", () => {
        if (
          !window.confirm(
            `¿Marcar el reporte #${reporte.id} como cerrado?`
          )
        ) {
          return;
        }
        cambiarEstado(reporte, "cerrada");
      });
      estadoSeccion.append(cerrarBoton);
      estadoSeccion.append(
        crearElemento(
          "p",
          "op-hint",
          "El cierre quedará registrado en el historial."
        )
      );
    } else if (asignado) {
      estadoSeccion.append(
        crearElemento(
          "p",
          "op-hint",
          "Solo el funcionario responsable puede cambiar el estado."
        )
      );
    } else {
      estadoSeccion.append(
        crearElemento(
          "p",
          "op-hint",
          "Toma el reporte para cambiar su estado."
        )
      );
    }
    fragmento.append(estadoSeccion);

    const historial = crearSeccionDetalle("Historial de estados");
    const lista = crearElemento("ol", "timeline");

    if (Array.isArray(reporte.historial) && reporte.historial.length) {
      reporte.historial.forEach((cambio) => {
        const item = document.createElement("li");
        item.append(
          crearElemento(
            "span",
            `timeline-dot ${estadoClase(cambio.estado_nuevo)}`
          )
        );
        const contenido = document.createElement("div");
        contenido.append(
          crearElemento(
            "strong",
            "",
            ESTADO_LABEL[cambio.estado_nuevo] || cambio.estado_nuevo
          )
        );
        contenido.append(
          crearElemento(
            "span",
            "",
            `${cambio.cambiado_en} · ${cambio.funcionario}`
          )
        );
        item.append(contenido);
        lista.append(item);
      });
    } else {
      lista.append(
        crearElemento(
          "li",
          "timeline-empty",
          "Sin cambios de estado registrados."
        )
      );
    }
    historial.append(lista);
    fragmento.append(historial);

    detalleEl.replaceChildren(fragmento);
    detalleEl.insertBefore(responsable, badges.nextSibling);
    detalleEl.insertBefore(estadoSeccion, responsable.nextSibling);
    detalleEl.insertBefore(ciudadano, problema);
    actualizarMiniMapa(reporte);
  }

  function renderDetalleVacio() {
    detalleToken += 1;
    detalleActual = null;
    huellaSeleccionada = "";
    detalleBadge.className = "op-head-badge";
    detalleBadge.textContent = "Sin selección";
    const vacio = crearElemento("div", "op-empty");
    vacio.append(
      crearElemento(
        "p",
        "",
        "Selecciona un reporte para ver datos del ciudadano, contacto, ubicación y acciones de atención"
      )
    );
    detalleEl.replaceChildren(vacio);
    actualizarMiniMapa(null);
  }

  function pintarSeleccion() {
    colaEl.querySelectorAll(".queue-card").forEach((tarjeta) => {
      tarjeta.classList.toggle(
        "is-selected",
        Number(tarjeta.dataset.id) === seleccionadoId
      );
    });
  }

  async function abrirDetalle(reporteId, silencioso = false) {
    const token = (detalleToken += 1);
    seleccionadoId = reporteId;
    pintarSeleccion();

    if (!silencioso) {
      detalleBadge.className = "op-head-badge";
      detalleBadge.textContent = `#${reporteId}`;
      detalleEl.replaceChildren(
        crearElemento("p", "op-loading", "Cargando detalle...")
      );
      if (mobileMedia.matches) {
        abrirPanelMovil(panelDetalle, toggleDetalleBtn);
      }
    }

    try {
      const data = await pedirJSON(`/api/admin/reportes/${reporteId}`, {
        headers: adminHeaders(),
      });
      if (token !== detalleToken) return;
      renderDetalle(data);
    } catch (error) {
      if (token !== detalleToken) return;
      if (!silencioso) {
        detalleEl.replaceChildren(crearAlerta(mensajeError(error)));
      }
    }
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
    if (panelMovil && panelMovil.panel === panel) {
      cerrarPanelMovil();
      return;
    }
    abrirPanelMovil(panel, boton);
  }

  function ajustarPanelesMoviles() {
    if (mobileMedia.matches) {
      if (!panelMovil) {
        panelFiltros.setAttribute("aria-hidden", "true");
        panelDetalle.setAttribute("aria-hidden", "true");
      }
      return;
    }

    cerrarPanelMovil(false);
    panelFiltros.removeAttribute("aria-hidden");
    panelDetalle.removeAttribute("aria-hidden");
    mobileBackdrop.hidden = true;
    document.body.classList.remove("mobile-panel-open");
    toggleFiltrosBtn.setAttribute("aria-expanded", "false");
    toggleDetalleBtn.setAttribute("aria-expanded", "false");
  }

  function reemplazarReporte(actualizado) {
    const indice = reportes.findIndex(
      (reporte) => reporte.id === actualizado.id
    );
    if (indice === -1) {
      reportes.push(actualizado);
    } else {
      reportes[indice] = { ...reportes[indice], ...actualizado };
    }

    if (seleccionadoId === actualizado.id) {
      huellaSeleccionada = huellaReporte(actualizado);
    }
  }

  async function refrescarReporte(id, mensaje = "") {
    try {
      const data = await pedirJSON(`/api/admin/reportes/${id}`, {
        headers: adminHeaders(),
      });
      reemplazarReporte(data);
      render();
      if (seleccionadoId === id) {
        renderDetalle(data, mensaje);
      }
    } catch {
      // Se conserva el detalle y el error actuales.
    }
  }

  async function tomarReporte(reporte) {
    if (accionEnCurso) return;
    accionEnCurso = true;

    try {
      const asignado = await pedirJSON(
        `/api/admin/reportes/${reporte.id}/asignar`,
        {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ funcionario_id: Number(admin.id) }),
        }
      );
      reemplazarReporte(asignado);
      render();

      try {
        const actualizado = await pedirJSON(
          `/api/admin/reportes/${reporte.id}/estado`,
          {
            method: "POST",
            headers: adminHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ estado: "en atencion" }),
          }
        );
        reemplazarReporte(actualizado);
        render();
        renderDetalle(actualizado);
      } catch (error) {
        const detalle = mensajeError(error).replace(/\.$/, "");
        renderDetalle(
          asignado,
          `${detalle}. Usa "Iniciar atención" para reintentar.`
        );
      }
    } catch (error) {
      const mensaje = mensajeError(error);
      renderDetalle(reporte, mensaje);
      await refrescarReporte(reporte.id, mensaje);
    } finally {
      accionEnCurso = false;
    }
  }

  async function cambiarEstado(reporte, destino) {
    if (accionEnCurso) return;
    accionEnCurso = true;

    try {
      const actualizado = await pedirJSON(
        `/api/admin/reportes/${reporte.id}/estado`,
        {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ estado: destino }),
        }
      );
      reemplazarReporte(actualizado);
      render();
      renderDetalle(actualizado);
    } catch (error) {
      const mensaje = mensajeError(error);
      renderDetalle(reporte, mensaje);
      await refrescarReporte(reporte.id, mensaje);
    } finally {
      accionEnCurso = false;
    }
  }

  function aplicarSnapshot(lista) {
    reportes = Array.isArray(lista) ? lista : [];
    actualizarCategorias();
    render();

    if (seleccionadoId === null) return;

    const actual = reportes.find(
      (reporte) => reporte.id === seleccionadoId
    );
    if (!actual) {
      seleccionadoId = null;
      renderDetalleVacio();
      return;
    }

    if (huellaReporte(actual) !== huellaSeleccionada) {
      abrirDetalle(seleccionadoId, true);
    }
  }

  function conectarWebSocket() {
    clearTimeout(reconnectTimer);

    const protocolo = location.protocol === "https:" ? "wss" : "ws";
    try {
      socket = new WebSocket(`${protocolo}://${location.host}/ws/reportes`);
    } catch {
      reconnectTimer = setTimeout(conectarWebSocket, 3000);
      return;
    }

    socket.addEventListener("message", (event) => {
      let mensaje;
      try {
        mensaje = JSON.parse(event.data);
      } catch {
        return;
      }

      if (mensaje.tipo === "inicial") {
        aplicarSnapshot(mensaje.reportes);
        return;
      }

      if (mensaje.tipo === "actualizacion" || mensaje.tipo === "nuevos") {
        const entrantes = Array.isArray(mensaje.reportes)
          ? mensaje.reportes
          : [];
        if (mensaje.tipo === "actualizacion") {
          aplicarSnapshot(entrantes);
        } else {
          const existentes = new Map(
            reportes.map((reporte) => [reporte.id, reporte])
          );
          entrantes.forEach((reporte) => {
            existentes.set(reporte.id, reporte);
          });
          aplicarSnapshot([...existentes.values()]);
        }
      }
    });

    socket.addEventListener("close", () => {
      if (cerrando) return;
      reconnectTimer = setTimeout(conectarWebSocket, 3000);
    });

    socket.addEventListener("error", () => {
      try {
        socket.close();
      } catch {
        // El cierre se gestiona en el evento "close".
      }
    });
  }

  busquedaInput.addEventListener("input", () => {
    filtros.texto = busquedaInput.value;
    render();
  });

  asignacionBtn.addEventListener("click", () => {
    filtros.asignacion = filtros.asignacion === "mios" ? "" : "mios";
    asignacionBtn.setAttribute(
      "aria-pressed",
      String(filtros.asignacion === "mios")
    );
    render();
  });

  enlazarGrupoUnico(prioridadGroup, "urgencia");
  enlazarGrupoUnico(estadoGroup, "estado");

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
      actualizarRangos();
      render();
    });
  });

  [desdeInput, hastaInput].forEach((entrada) => {
    entrada.addEventListener("change", () => {
      filtros.desde = desdeInput.value;
      filtros.hasta = hastaInput.value;
      actualizarRangos();
      render();
    });
  });

  ordenSelect.addEventListener("change", () => {
    orden = ordenSelect.value;
    render();
  });

  reiniciarBtn.addEventListener("click", () => {
    filtros.texto = "";
    filtros.urgencia = "";
    filtros.estado = "";
    filtros.asignacion = "";
    filtros.categoria = "";
    filtros.desde = "";
    filtros.hasta = "";

    busquedaInput.value = "";
    desdeInput.value = "";
    hastaInput.value = "";
    sincronizarGrupo(categoriaGroup, "");
    sincronizarGrupo(prioridadGroup, "");
    sincronizarGrupo(estadoGroup, "");
    asignacionBtn.setAttribute("aria-pressed", "false");
    actualizarRangos();
    render();
  });

  toggleFiltrosBtn.addEventListener("click", () =>
    alternarPanelMovil(panelFiltros, toggleFiltrosBtn)
  );
  toggleDetalleBtn.addEventListener("click", () =>
    alternarPanelMovil(panelDetalle, toggleDetalleBtn)
  );
  cerrarFiltrosBtn.addEventListener("click", () => cerrarPanelMovil());
  cerrarDetalleBtn.addEventListener("click", () => cerrarPanelMovil());
  mobileBackdrop.addEventListener("click", () => cerrarPanelMovil());

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cerrarPanelMovil();
    if (event.key === "Tab") atraparFocoPanel(event);
  });

  if (typeof mobileMedia.addEventListener === "function") {
    mobileMedia.addEventListener("change", ajustarPanelesMoviles);
  } else {
    mobileMedia.addListener(ajustarPanelesMoviles);
  }
  ajustarPanelesMoviles();

  window.addEventListener("beforeunload", () => {
    cerrando = true;
    clearTimeout(reconnectTimer);
    revocarEvidencia();
    if (socket) {
      socket.close();
    }
  });

  actualizarCategorias();
  actualizarRangos();
  render();
  cargarCatalogo();
  conectarWebSocket();
}
