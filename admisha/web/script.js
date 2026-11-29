// Login de demostración del panel administrativo.
const form = document.getElementById("login-form");
const correoInput = document.getElementById("correo");
const passwordInput = document.getElementById("password");
const errorEl = document.getElementById("error");
const submitBtn = document.getElementById("submit");

// Si ya hay una sesión guardada, ir directo al geoportal.
if (localStorage.getItem("ganesha_admin")) {
  location.href = "/geoportal/";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorEl.textContent = "";

  const correo = correoInput.value.trim();
  const password = passwordInput.value;
  if (!correo || !password) {
    errorEl.textContent = "Completa tu correo y contraseña.";
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Ingresando...";

  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correo, password }),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo iniciar sesión.");
    }

    localStorage.setItem("ganesha_admin", JSON.stringify(data.funcionario));
    location.href = "/geoportal/";
  } catch (error) {
    errorEl.textContent = error instanceof TypeError
      ? "No se pudo conectar con el servidor."
      : error.message;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Ingresar al geoportal";
  }
});
