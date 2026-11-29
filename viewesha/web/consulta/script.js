// Consulta pública "Mi reporte": código + últimos 4 dígitos de la cédula.
const form = document.getElementById("consulta-form");
const codigoInput = document.getElementById("codigo");
const cedulaInput = document.getElementById("cedula");
const errorEl = document.getElementById("consulta-error");
const boton = document.getElementById("consultar");
const resultadoEl = document.getElementById("resultado");
const noEncontradoEl = document.getElementById("no-encontrado");

const ESTADO_LABEL = {
  pendiente: "Pendiente",
  "en atencion": "En atención",
  cerrada: "Cerrada",
};

codigoInput.addEventListener("input", () => {
  codigoInput.value = codigoInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, "");
});

cedulaInput.addEventListener("input", () => {
  cedulaInput.value = cedulaInput.value.replace(/\D/g, "").slice(0, 4);
});

function estadoClase(estado) {
  return String(estado || "").replace(/\s+/g, "-");
}

function ocultarResultados() {
  resultadoEl.hidden = true;
  noEncontradoEl.hidden = true;
  errorEl.textContent = "";
}

function pintarHistorial(cambios) {
  const lista = document.getElementById("resultado-historial");
  lista.innerHTML = "";

  if (!Array.isArray(cambios) || !cambios.length) {
    const vacio = document.createElement("li");
    vacio.className = "empty-state";
    vacio.textContent = "Todavía no hay cambios de estado registrados.";
    lista.appendChild(vacio);
    return;
  }

  cambios.forEach((cambio) => {
    const item = document.createElement("li");
    const punto = document.createElement("span");
    punto.className = `timeline-dot ${estadoClase(cambio.estado_nuevo)}`;

    const texto = document.createElement("div");
    const titulo = document.createElement("strong");
    titulo.textContent = ESTADO_LABEL[cambio.estado_nuevo] || cambio.estado_nuevo;
    const fecha = document.createElement("span");
    fecha.textContent = cambio.cambiado_en || "";

    texto.append(titulo, fecha);
    item.append(punto, texto);
    lista.appendChild(item);
  });
}

function pintarResultado(data) {
  document.getElementById("resultado-titulo").textContent =
    data.subcategoria || data.categoria || "Reporte";
  document.getElementById("resultado-codigo").textContent = data.codigo_seguimiento || "—";
  document.getElementById("resultado-categoria").textContent = data.categoria || "—";
  document.getElementById("resultado-urgencia").textContent = data.urgencia || "—";
  document.getElementById("resultado-fecha").textContent = data.creado_en || "—";
  document.getElementById("resultado-ubicacion").textContent = data.ubicacion || "—";
  document.getElementById("resultado-descripcion").textContent = data.descripcion || "";

  const estado = document.getElementById("resultado-estado");
  estado.textContent = ESTADO_LABEL[data.estado] || data.estado || "—";
  estado.className = `estado-pill ${estadoClase(data.estado)}`;

  document.getElementById("resultado-categoria").textContent =
    `${data.categoria || "—"} · ${data.subcategoria || "—"}`;

  pintarHistorial(data.historial);
  resultadoEl.hidden = false;
  noEncontradoEl.hidden = true;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  ocultarResultados();

  const codigo = codigoInput.value.trim().toUpperCase();
  const cedula = cedulaInput.value.trim();

  if (!/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/.test(codigo)) {
    errorEl.textContent = "Ingresa un código válido con el formato XXXXX-XXXXX.";
    codigoInput.focus();
    return;
  }
  if (!/^\d{4}$/.test(cedula)) {
    errorEl.textContent = "Ingresa los últimos 4 dígitos de tu cédula.";
    cedulaInput.focus();
    return;
  }

  boton.disabled = true;
  boton.textContent = "Consultando...";

  try {
    const respuesta = await fetch("/api/publico/consulta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        codigo,
        cedula_ultimos4: cedula,
      }),
    });
    const data = await respuesta.json().catch(() => ({}));

    if (respuesta.status === 404) {
      noEncontradoEl.hidden = false;
      return;
    }
    if (!respuesta.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo consultar el reporte.");
    }

    pintarResultado(data);
  } catch (error) {
    errorEl.textContent = error instanceof TypeError
      ? "No se pudo conectar con el servidor."
      : error.message;
  } finally {
    boton.disabled = false;
    boton.textContent = "Consultar reporte";
  }
});
