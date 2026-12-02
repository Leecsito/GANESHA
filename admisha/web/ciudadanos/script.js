// Ciudadanos: listado de solo lectura de las personas registradas desde el chat.
const STORAGE_KEY = "ganesha_admin";

let admin = null;
try {
  admin = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
} catch {
  localStorage.removeItem(STORAGE_KEY);
}

if (!admin || !admin.id) {
  location.replace("/");
} else {
  iniciar(admin);
}

function iniciar(admin) {
  const nombre = admin.nombre || "Funcionario";
  document.getElementById("user-name").textContent = nombre;
  document.getElementById("avatar").textContent =
    nombre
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

  const buscarInput = document.getElementById("buscar-ciudadano");
  const recargarBtn = document.getElementById("recargar");
  const tabla = document.getElementById("tabla-ciudadanos");
  const tbody = document.getElementById("tabla-ciudadanos-body");
  const estadoEl = document.getElementById("estado-ciudadanos");
  const totalEl = document.getElementById("total-ciudadanos");

  let ciudadanos = [];
  let cargando = false;

  function adminHeaders() {
    return { "X-Funcionario-Id": String(admin.id) };
  }

  function normalizar(texto) {
    return String(texto ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function formatearFecha(valor) {
    const fecha = String(valor ?? "").slice(0, 10);
    const partes = fecha.split("-");
    if (partes.length !== 3 || partes.some((parte) => !parte)) {
      return "—";
    }
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
  }

  function crearElemento(etiqueta, clase = "", texto = null) {
    const elemento = document.createElement(etiqueta);
    if (clase) elemento.className = clase;
    if (texto !== null && texto !== undefined) {
      elemento.textContent = String(texto);
    }
    return elemento;
  }

  function crearCelda(contenido, clase = "") {
    const celda = document.createElement("td");
    if (clase) celda.className = clase;
    if (contenido instanceof Node) {
      celda.append(contenido);
    } else {
      celda.textContent = contenido;
    }
    return celda;
  }

  function mostrarEstado(texto, error = false) {
    tbody.replaceChildren();
    tabla.hidden = true;
    estadoEl.hidden = false;
    estadoEl.classList.toggle("is-error", error);
    estadoEl.textContent = texto;
  }

  function crearFila(ciudadano) {
    const fila = document.createElement("tr");

    fila.append(
      crearCelda(ciudadano.nombre || "—", "ciudadano-nombre")
    );
    fila.append(crearCelda(ciudadano.cedula || "—", "mono"));
    fila.append(crearCelda(ciudadano.telefono || "—", "mono"));
    fila.append(crearCelda(ciudadano.correo || "—"));

    const reportes = crearCelda(
      crearElemento(
        "span",
        "reportes-total",
        ciudadano.total_reportes ?? 0
      )
    );
    fila.append(reportes);

    const cuenta = crearElemento(
      "span",
      "cuenta-pill " + (ciudadano.tiene_cuenta ? "si" : "no"),
      ciudadano.tiene_cuenta ? "Sí" : "No"
    );
    fila.append(crearCelda(cuenta));

    fila.append(crearCelda(formatearFecha(ciudadano.creado_en), "mono"));

    return fila;
  }

  function render() {
    if (cargando && !ciudadanos.length) return;

    totalEl.textContent = String(ciudadanos.length);

    if (!ciudadanos.length) {
      mostrarEstado("No hay ciudadanos registrados");
      return;
    }

    const texto = normalizar(buscarInput.value.trim());
    const filtrados = ciudadanos.filter((ciudadano) => {
      if (!texto) return true;
      const campos = [
        ciudadano.nombre,
        ciudadano.cedula,
        ciudadano.telefono,
      ];
      return campos.some((campo) => normalizar(campo).includes(texto));
    });

    if (!filtrados.length) {
      mostrarEstado("Sin resultados para la búsqueda");
      return;
    }

    const fragmento = document.createDocumentFragment();
    filtrados.forEach((ciudadano) => {
      fragmento.append(crearFila(ciudadano));
    });

    tbody.replaceChildren(fragmento);
    estadoEl.classList.remove("is-error");
    estadoEl.textContent = "";
    estadoEl.hidden = true;
    tabla.hidden = false;
  }

  async function cargar() {
    if (cargando) return;

    cargando = true;
    recargarBtn.disabled = true;
    mostrarEstado("Cargando ciudadanos...");

    try {
      const respuesta = await fetch("/api/admin/ciudadanos", {
        headers: adminHeaders(),
      });
      const data = await respuesta.json().catch(() => ({}));

      if (!respuesta.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "No se pudieron cargar los ciudadanos."
        );
      }

      ciudadanos = Array.isArray(data)
        ? data
        : Array.isArray(data.ciudadanos)
          ? data.ciudadanos
          : [];
      cargando = false;
      render();
    } catch (error) {
      ciudadanos = [];
      totalEl.textContent = "0";
      mostrarEstado(
        error instanceof TypeError
          ? "No se pudo conectar con el servidor."
          : error.message || "No se pudieron cargar los ciudadanos.",
        true
      );
    } finally {
      cargando = false;
      recargarBtn.disabled = false;
    }
  }

  buscarInput.addEventListener("input", render);
  recargarBtn.addEventListener("click", cargar);
  cargar();
}
