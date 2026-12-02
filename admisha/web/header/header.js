// Header compartido de administración GANESHA y sesión del funcionario.
(function () {
  "use strict";

  const STORAGE_KEY = "ganesha_admin";
  const RUTAS = [
    {
      clave: "geoportal",
      etiqueta: "Geoportal",
      href: "/geoportal/",
      subtitulo: "Geoportal de reportes",
    },
    {
      clave: "gestion",
      etiqueta: "Gestión",
      href: "/gestion/",
      subtitulo: "Gestión de reportes",
    },
    {
      clave: "ciudadanos",
      etiqueta: "Ciudadanos",
      href: "/ciudadanos/",
      subtitulo: "Ciudadanos registrados",
    },
    {
      clave: "dashboard",
      etiqueta: "Dashboard",
      href: "/dashboard/",
      subtitulo: "Dashboard de gestión",
    },
  ];

  function leerFuncionario() {
    try {
      const valor = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!valor || valor.id === undefined || valor.id === null) {
        return null;
      }
      return valor;
    } catch {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
  }

  const funcionario = leerFuncionario();

  function headers(extra = {}) {
    return {
      ...extra,
      "X-Funcionario-Id": String(funcionario ? funcionario.id : ""),
    };
  }

  function logout() {
    localStorage.removeItem(STORAGE_KEY);
    location.href = "/";
  }

  // La sesión queda disponible incluso cuando no hay funcionario: cada página
  // comprueba funcionario antes de inicializar su propia lógica.
  window.GaneshaSesion = { funcionario, headers, logout };

  if (!funcionario) {
    location.replace("/");
    return;
  }

  const header = document.getElementById("app-header");
  if (!header || header.dataset.inicializado === "true") {
    return;
  }

  const activo = header.dataset.active || "";
  const rutaActiva = RUTAS.find((ruta) => ruta.clave === activo) || null;

  header.classList.add("topbar");
  header.dataset.inicializado = "true";

  const lava = document.createElement("div");
  lava.className = "lava";
  lava.setAttribute("aria-hidden", "true");
  for (let indice = 0; indice < 10; indice += 1) {
    lava.append(document.createElement("span"));
  }

  const brand = document.createElement("div");
  brand.className = "brand";

  const logo = document.createElement("img");
  logo.className = "brand-logo";
  logo.src = "/ganesha.svg";
  logo.alt = "";
  logo.setAttribute("aria-hidden", "true");

  const brandText = document.createElement("div");
  brandText.className = "brand-text";
  const brandName = document.createElement("strong");
  brandName.textContent = "GANESHA";
  const brandSubtitle = document.createElement("span");
  brandSubtitle.textContent = rutaActiva ? rutaActiva.subtitulo : "Administración";
  brandText.append(brandName, brandSubtitle);
  brand.append(logo, brandText);

  const nav = document.createElement("nav");
  nav.className = "topnav";
  nav.setAttribute("aria-label", "Navegación principal");
  RUTAS.forEach((ruta) => {
    const enlace = document.createElement("a");
    enlace.className = "nav-item" + (ruta.clave === activo ? " active" : "");
    enlace.href = ruta.href;
    enlace.textContent = ruta.etiqueta;
    if (ruta.clave === activo) {
      enlace.setAttribute("aria-current", "page");
    }
    nav.append(enlace);
  });

  const userbox = document.createElement("div");
  userbox.className = "userbox";

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.id = "avatar";

  const userInfo = document.createElement("div");
  userInfo.className = "user-info";
  const userName = document.createElement("strong");
  userName.id = "user-name";
  const userRole = document.createElement("span");
  userRole.textContent = "Administrador";
  userInfo.append(userName, userRole);

  const logoutBtn = document.createElement("button");
  logoutBtn.id = "logout";
  logoutBtn.className = "logout";
  logoutBtn.type = "button";
  logoutBtn.textContent = "Salir";
  logoutBtn.addEventListener("click", logout);

  userbox.append(avatar, userInfo, logoutBtn);

  const nombre = funcionario.nombre || "Funcionario";
  userName.textContent = nombre;
  avatar.textContent =
    nombre
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((parte) => parte[0])
      .join("")
      .toUpperCase() || "A";

  header.append(lava, brand, nav, userbox);
})();
