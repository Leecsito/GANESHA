// Historial de la conversación en memoria (se envía completo en cada petición)
    let history = [];
    // Datos acumulados del reporte en curso
    let datos = datosVacios();
    let busy = false;
    let avisoTimer = null;

    const messagesEl = document.getElementById("messages");
    const datosEl = document.getElementById("datos");
    const avisoEl = document.getElementById("aviso");
    const form = document.getElementById("form");
    const input = document.getElementById("input");
    const sendBtn = document.getElementById("send");
    const modelEl = document.getElementById("model");
    const clearBtn = document.getElementById("clear");

    const RIOBAMBA = [-1.663, -78.654];
    let mapa = null;
    let marcador = null;
    let mapaCard = null;
    let mapaEstado = null;
    let confirmarBtn = null;
    let geoBtn = null;
    let mapaInput = null;
    let mapaResultados = null;

    const SALUDO = "Hola. Soy GANESHA. Cuéntame con tus palabras qué está pasando y dónde ocurre. No necesitas conocer categorías ni niveles de urgencia; si falta algo, te haré una o dos preguntas.";

    function datosVacios() {
      return {
        cedula: null,
        nombre: null,
        telefono: null,
        correo: null,
        categoria: null,
        subcategoria: null,
        ubicacion: null,
        afectados: null,
        desde_cuando: null,
        grupos_vulnerables: null,
        bloqueo: null,
        solicitud: null,
        riesgo: null,
        urgencia: null,
        descripcion: null,
        latitud: null,
        longitud: null,
        hechos: [],
        pregunta_pendiente: null,
        campos_preguntados: [],
        intentos: {},
        intencion: null,
        emergencia: false,
        fuera_de_alcance: false,
        multiples_problemas: false,
        otros_confirmado: false,
        alerta_seguridad: false,
        confirmado: false,
        confianza_clasificacion: null,
        requiere_aclaracion: false,
        estado_flujo: null
      };
    }

    function mostrarMapa() {
      if (mapaCard) {
        mapaCard.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      mapaCard = document.createElement("section");
      mapaCard.className = "mapa-card";
      mapaCard.setAttribute("aria-label", "Seleccionar ubicación exacta");
      mapaCard.innerHTML = `
        <div class="mapa-card-top">
          <strong>Ubica el problema en el mapa</strong>
          <span class="mapa-estado">Busca una dirección o toca el mapa</span>
        </div>
        <form class="mapa-busqueda">
          <input type="text" placeholder="Buscar dirección, calle o lugar..." autocomplete="off">
          <button type="submit">Buscar</button>
        </form>
        <div class="mapa-resultados"></div>
        <div class="mapa-lienzo"></div>
        <div class="mapa-acciones">
          <button type="button" class="mapa-gps">📍 Usar mi ubicación</button>
          <button type="button" class="mapa-confirmar" disabled>✓ Confirmar ubicación</button>
        </div>
      `;
      messagesEl.appendChild(mapaCard);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      mapaEstado = mapaCard.querySelector(".mapa-estado");
      confirmarBtn = mapaCard.querySelector(".mapa-confirmar");
      geoBtn = mapaCard.querySelector(".mapa-gps");
      mapaInput = mapaCard.querySelector(".mapa-busqueda input");
      mapaResultados = mapaCard.querySelector(".mapa-resultados");

      mapaCard
        .querySelector(".mapa-busqueda")
        .addEventListener("submit", buscarDireccion);
      geoBtn.addEventListener("click", usarUbicacion);
      confirmarBtn.addEventListener("click", confirmarUbicacion);

      iniciarMapa(mapaCard.querySelector(".mapa-lienzo"));
    }

    function iniciarMapa(contenedor) {
      if (!window.L) {
        if (mapaEstado) {
          mapaEstado.textContent = "No se pudo cargar el mapa; usa el GPS";
        }
        return;
      }

      mapa = L.map(contenedor, {
        scrollWheelZoom: true,
        minZoom: 12,
        maxBounds: [[-1.80, -78.80], [-1.55, -78.53]]
      }).setView(RIOBAMBA, 14);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(mapa);

      mapa.on("click", (evento) => {
        setUbicacion(evento.latlng.lat, evento.latlng.lng);
      });

      setTimeout(() => mapa.invalidateSize(), 250);
    }

    function setUbicacion(lat, lon, origen = "mapa") {
      if (lat < -1.80 || lat > -1.55 || lon < -78.80 || lon > -78.53) {
        mostrarAviso("El punto está fuera de Riobamba", "error");
        return;
      }

      const latitud = Number(lat.toFixed(6));
      const longitud = Number(lon.toFixed(6));
      datos.latitud = latitud;
      datos.longitud = longitud;

      if (mapa) {
        if (marcador) {
          marcador.setLatLng([latitud, longitud]);
        } else {
          marcador = L.circleMarker([latitud, longitud], {
            radius: 9,
            color: "#ffffff",
            weight: 2,
            fillColor: "#C23E73",
            fillOpacity: 1
          }).addTo(mapa);
        }
        mapa.setView([latitud, longitud], 16);
      }

      if (mapaEstado) {
        mapaEstado.textContent = `Punto: ${latitud}, ${longitud}`;
      }
      if (confirmarBtn) {
        confirmarBtn.disabled = false;
      }
      actualizarDatos();
      mostrarAviso(origen === "gps" ? "Ubicación GPS lista" : "Punto marcado en el mapa");
    }

    function limpiarMapa() {
      if (mapa) {
        mapa.remove();
        mapa = null;
      }
      if (mapaCard) {
        mapaCard.remove();
        mapaCard = null;
      }
      marcador = null;
      mapaEstado = null;
      confirmarBtn = null;
      geoBtn = null;
      mapaInput = null;
      mapaResultados = null;
    }

    async function buscarDireccion(event) {
      event.preventDefault();
      if (!mapaInput || !mapaResultados || !mapaCard) return;

      const texto = mapaInput.value.trim();
      if (!texto) return;

      const boton = mapaCard.querySelector(".mapa-busqueda button");
      boton.disabled = true;
      mapaResultados.innerHTML = '<p class="mapa-msg">Buscando...</p>';

      try {
        const params = new URLSearchParams({
          q: `${texto}, Riobamba, Ecuador`,
          format: "jsonv2",
          limit: "5",
          countrycodes: "ec",
          viewbox: "-78.75,-1.60,-78.58,-1.75",
          bounded: "1",
          addressdetails: "1"
        });
        const respuesta = await fetch(
          `https://nominatim.openstreetmap.org/search?${params}`,
          { headers: { Accept: "application/json" } }
        );
        if (!respuesta.ok) throw new Error("Error de búsqueda");
        mostrarResultados(await respuesta.json());
      } catch {
        if (mapaResultados) {
          mapaResultados.innerHTML =
            '<p class="mapa-msg">No se pudo buscar. Toca el mapa o usa el GPS.</p>';
        }
      } finally {
        boton.disabled = false;
      }
    }

    function mostrarResultados(resultados) {
      if (!mapaResultados) return;
      mapaResultados.innerHTML = "";

      if (!Array.isArray(resultados) || !resultados.length) {
        mapaResultados.innerHTML =
          '<p class="mapa-msg">No se encontró la dirección. Toca el mapa o usa el GPS.</p>';
        return;
      }

      resultados.forEach((resultado) => {
        const boton = document.createElement("button");
        boton.type = "button";
        boton.className = "mapa-resultado";
        boton.textContent = resultado.display_name;
        boton.addEventListener("click", () => {
          const lat = Number(resultado.lat);
          const lon = Number(resultado.lon);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            setUbicacion(lat, lon, "busqueda");
            if (mapa) mapa.setView([lat, lon], 17);
            mapaResultados.innerHTML = "";
          }
        });
        mapaResultados.appendChild(boton);
      });
    }

    // Añade una burbuja al final del área de mensajes
    function addBubble(role, text, meta = null) {
      const row = document.createElement("div");
      row.className = "msg " + (role === "user" ? "user" : "ai");

      const bubble = document.createElement("div");
      bubble.className = "bubble";
      if (role === "error") bubble.classList.add("error");
      bubble.textContent = text;
      row.appendChild(bubble);

      // Modelo y tiempo debajo de cada respuesta de la IA
      if (meta) {
        const info = document.createElement("div");
        info.className = "meta";
        info.textContent = `${meta.model} · ${meta.seconds.toFixed(2)} s`;
        row.appendChild(info);
      }

      messagesEl.appendChild(row);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return row;
    }

    // Indicador de espera
    function showThinking() {
      const row = document.createElement("div");
      row.className = "msg ai";

      const bubble = document.createElement("div");
      bubble.className = "bubble thinking";
      bubble.textContent = "Pensando...";
      row.appendChild(bubble);

      messagesEl.appendChild(row);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return row;
    }

    function setBusy(value) {
      busy = value;
      sendBtn.disabled = value;
      clearBtn.disabled = value;
      modelEl.disabled = value;
      if (geoBtn) geoBtn.disabled = value;
      if (confirmarBtn) confirmarBtn.disabled = value || datos.latitud == null;
    }

    function resumirTexto(texto, maximo = 170) {
      const limpio = (texto || "").replace(/\s+/g, " ").trim();
      if (!limpio) return "—";
      return limpio.length > maximo ? limpio.slice(0, maximo - 3) + "..." : limpio;
    }

    function actualizarDatos() {
      const mostrar = (valor) => valor || "—";
      const contacto = datos.telefono || datos.correo || "—";
      const problema =
        Array.isArray(datos.hechos) && datos.hechos.length
          ? datos.hechos.join(" ")
          : datos.descripcion || "";
      const lineas = [
        `Nombre: ${mostrar(datos.nombre)} | Cédula: ${mostrar(datos.cedula)} | Contacto: ${contacto}`,
        `Problema: ${resumirTexto(problema)}`,
        `Ubicación: ${mostrar(datos.ubicacion)}`,
        `Desde: ${mostrar(datos.desde_cuando)} | Afecta a: ${mostrar(datos.afectados)}`
      ];
      if (datos.grupos_vulnerables && datos.grupos_vulnerables !== "no precisado") {
        lineas.push(`Personas vulnerables: ${datos.grupos_vulnerables}`);
      }
      if (datos.riesgo === "si") {
        lineas.push("Peligro inmediato: sí");
      } else if (datos.riesgo === "no_determinado") {
        lineas.push("Peligro inmediato: no confirmado");
      }
      if (datos.bloqueo === "si") lineas.push("Paso bloqueado: sí");
      if (datos.latitud != null && datos.longitud != null) {
        lineas.push(`Punto marcado: ${datos.latitud}, ${datos.longitud}`);
      }
      datosEl.textContent = lineas.join("\n");
    }

    function mostrarAviso(texto, tipo = "ok") {
      const icono = tipo === "ok" ? "✓ " : "! ";
      avisoEl.textContent = icono + texto;
      avisoEl.classList.add("visible");
      clearTimeout(avisoTimer);
      avisoTimer = setTimeout(() => avisoEl.classList.remove("visible"), 3000);
    }

    function ocultarAviso() {
      clearTimeout(avisoTimer);
      avisoEl.classList.remove("visible");
      avisoEl.textContent = "";
    }

    function mostrarCodigoSeguimiento(codigo) {
      if (!codigo) return;

      const card = document.createElement("section");
      card.className = "codigo-card";
      card.setAttribute("aria-label", "Código de seguimiento");

      const texto = document.createElement("div");
      texto.className = "codigo-texto";

      const etiqueta = document.createElement("span");
      etiqueta.className = "codigo-etiqueta";
      etiqueta.textContent = "Código de seguimiento";

      const valor = document.createElement("code");
      valor.className = "codigo-valor";
      valor.textContent = codigo;

      const ayuda = document.createElement("p");
      ayuda.className = "codigo-ayuda";
      ayuda.textContent = "Guárdalo para consultar el avance de tu reporte en el portal público de transparencia.";

      texto.append(etiqueta, valor, ayuda);

      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "codigo-copiar";
      boton.textContent = "Copiar";
      boton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(codigo);
          boton.textContent = "Copiado";
          setTimeout(() => { boton.textContent = "Copiar"; }, 2000);
        } catch {
          const rango = document.createRange();
          rango.selectNodeContents(valor);
          const seleccion = window.getSelection();
          seleccion.removeAllRanges();
          seleccion.addRange(rango);
          boton.textContent = "Selecciona y copia";
        }
      });

      card.append(texto, boton);
      messagesEl.appendChild(card);
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function usarUbicacion() {
      if (!navigator.geolocation) {
        mostrarAviso("Tu navegador no permite obtener la ubicación", "error");
        return;
      }

      if (geoBtn) geoBtn.disabled = true;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (geoBtn) geoBtn.disabled = false;
          setUbicacion(pos.coords.latitude, pos.coords.longitude, "gps");
        },
        () => {
          if (geoBtn) geoBtn.disabled = false;
          mostrarAviso("No se pudo obtener la ubicación", "error");
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }

    // Estado inicial y también el de "Limpiar chat"
    function iniciarChat() {
      history = [{ role: "assistant", content: SALUDO }];
      datos = datosVacios();
      messagesEl.innerHTML = "";
      input.value = "";
      ocultarAviso();
      actualizarDatos();
      limpiarMapa();
      addBubble("assistant", SALUDO);
    }

    async function enviarTexto(texto, evento = null) {
      const text = texto.trim();
      if (!text || busy) return;

      const model = modelEl.value;
      setBusy(true);
      ocultarAviso();
      input.value = "";

      history.push({ role: "user", content: text });
      const userRow = addBubble("user", text);
      const thinkingRow = showThinking();

      try {
        const res = await fetch("/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages: history.map(({ role, content }) => ({ role, content })),
            datos,
            evento
          })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(typeof data.detail === "string" ? data.detail : "Error del servidor");
        }

        datos = data.datos || datos;
        actualizarDatos();
        if (data.guardado) limpiarMapa();

        history.push({ role: "assistant", content: data.respuesta });
        thinkingRow.remove();
        addBubble("assistant", data.respuesta, { model, seconds: data.seconds });

        if (data.requiere_ubicacion) {
          mostrarMapa();
        }

        if (data.guardado) {
          mostrarAviso(data.reporte_id ? `Reporte #${data.reporte_id} registrado` : "Reporte registrado");
          mostrarCodigoSeguimiento(data.codigo_seguimiento);
        }
      } catch (error) {
        // Si falla, se descarta el mensaje del historial y se devuelve al campo
        thinkingRow.remove();
        userRow.remove();
        history.pop();
        input.value = text;

        const message = error instanceof TypeError
          ? "No se pudo conectar con el servidor"
          : error.message;
        addBubble("error", message);
      } finally {
        setBusy(false);
        input.focus();
      }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      enviarTexto(input.value);
    });

    function confirmarUbicacion() {
      if (datos.latitud == null || datos.longitud == null) {
        mostrarAviso("Primero marca el punto en el mapa", "error");
        return;
      }
      enviarTexto("Ya marqué el punto en el mapa.", "ubicacion_confirmada");
    }

    clearBtn.addEventListener("click", () => {
      iniciarChat();
      input.focus();
    });

    iniciarChat();
    input.focus();
