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
    const geoBtn = document.getElementById("geo");
    const mapaEl = document.getElementById("mapa");
    const mapaEstado = document.getElementById("mapa-estado");
    const confirmarBtn = document.getElementById("confirmar-ubicacion");

    const RIOBAMBA = [-1.663, -78.654];
    let mapa = null;
    let marcador = null;

    const SALUDO = "Hola. Soy GANESHA. Cuéntame qué problema quieres reportar: qué está pasando, dónde ocurre y qué tan urgente es. También dime tu nombre y, si quieres, un teléfono o correo de contacto.";

    function datosVacios() {
      return {
        nombre: null,
        telefono: null,
        correo: null,
        categoria: null,
        subcategoria: null,
        ubicacion: null,
        riesgo: null,
        urgencia: null,
        descripcion: null,
        latitud: null,
        longitud: null
      };
    }

    function iniciarMapa() {
      if (!window.L) {
        mapaEstado.textContent = "No se pudo cargar el mapa; usa el GPS";
        return;
      }

      mapa = L.map("mapa", {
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
        mostrarAviso("El punto está fuera de Riobamba");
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
            fillColor: "#2563eb",
            fillOpacity: 1
          }).addTo(mapa);
        }
        mapa.setView([latitud, longitud], 16);
      }

      mapaEstado.textContent = `Punto: ${latitud}, ${longitud}`;
      confirmarBtn.disabled = false;
      actualizarDatos();
      mostrarAviso(origen === "gps" ? "Ubicación GPS lista" : "Punto marcado en el mapa");
    }

    function limpiarMapa() {
      if (marcador && mapa) {
        mapa.removeLayer(marcador);
        marcador = null;
      }
      if (mapa) {
        mapa.setView(RIOBAMBA, 14);
        mapaEstado.textContent = "Toca el mapa o usa tu ubicación GPS";
      } else {
        mapaEstado.textContent = "Mapa no disponible; usa el GPS";
      }
      confirmarBtn.disabled = true;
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
      geoBtn.disabled = value;
      confirmarBtn.disabled = value || datos.latitud == null;
    }

    function actualizarDatos() {
      const mostrar = (valor) => valor || "—";
      const contacto = datos.telefono || datos.correo || "—";
      const lineas = [
        `Nombre: ${mostrar(datos.nombre)} | Contacto: ${contacto}`,
        `Categoría: ${mostrar(datos.categoria)} | Subcategoría: ${mostrar(datos.subcategoria)}`,
        `Urgencia: ${mostrar(datos.urgencia)} | Ubicación: ${mostrar(datos.ubicacion)}`
      ];
      if (datos.descripcion) lineas.push(`Descripción: ${datos.descripcion}`);
      if (datos.latitud != null && datos.longitud != null) {
        lineas.push(`Ubicación GPS: ${datos.latitud}, ${datos.longitud}`);
      }
      datosEl.textContent = lineas.join("\n");
    }

    function mostrarAviso(texto) {
      avisoEl.textContent = "✓ " + texto;
      avisoEl.classList.add("visible");
      clearTimeout(avisoTimer);
      avisoTimer = setTimeout(() => avisoEl.classList.remove("visible"), 3000);
    }

    function ocultarAviso() {
      clearTimeout(avisoTimer);
      avisoEl.classList.remove("visible");
      avisoEl.textContent = "";
    }

    function usarUbicacion() {
      if (!navigator.geolocation) {
        mostrarAviso("Tu navegador no permite obtener la ubicación");
        return;
      }

      geoBtn.disabled = true;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          geoBtn.disabled = false;
          setUbicacion(pos.coords.latitude, pos.coords.longitude, "gps");
        },
        () => {
          geoBtn.disabled = false;
          mostrarAviso("No se pudo obtener la ubicación");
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

    async function enviarTexto(texto) {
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
            datos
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

        if (data.guardado) {
          mostrarAviso(data.reporte_id ? `Reporte #${data.reporte_id} registrado` : "Reporte registrado");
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
        mostrarAviso("Primero marca el punto en el mapa");
        return;
      }
      enviarTexto("Ubicación confirmada en el mapa.");
    }

    geoBtn.addEventListener("click", usarUbicacion);
    confirmarBtn.addEventListener("click", confirmarUbicacion);

    clearBtn.addEventListener("click", () => {
      iniciarChat();
      input.focus();
    });

    iniciarMapa();
    iniciarChat();
    input.focus();
