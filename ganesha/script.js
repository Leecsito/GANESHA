// Historial de la conversación en memoria (se envía completo en cada petición)
    let history = [];
    // Datos acumulados de la persona en curso
    let datos = { nombre: null, apellido: null, cedula: null };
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

    const SALUDO = "Hola. Para registrarte, dime tu nombre, apellido y cédula.";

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
    }

    function actualizarDatos() {
      const mostrar = (valor) => valor || "—";
      datosEl.textContent =
        `Nombre: ${mostrar(datos.nombre)} | Apellido: ${mostrar(datos.apellido)} | Cédula: ${mostrar(datos.cedula)}`;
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

    // Estado inicial y también el de "Limpiar chat"
    function iniciarChat() {
      history = [{ role: "assistant", content: SALUDO }];
      datos = { nombre: null, apellido: null, cedula: null };
      messagesEl.innerHTML = "";
      input.value = "";
      ocultarAviso();
      actualizarDatos();
      addBubble("assistant", SALUDO);
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = input.value.trim();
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

        history.push({ role: "assistant", content: data.respuesta });
        thinkingRow.remove();
        addBubble("assistant", data.respuesta, { model, seconds: data.seconds });

        if (data.guardado) mostrarAviso("Datos guardados");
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
    });

    clearBtn.addEventListener("click", () => {
      iniciarChat();
      input.focus();
    });

    iniciarChat();
    input.focus();
