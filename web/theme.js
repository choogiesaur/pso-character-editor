// Toggles between the default theme and the ragol.co.uk/forums.ragol.co.uk
// -inspired alternate (style-ragol.css), remembered across reloads via
// localStorage. See style-ragol.css's file comment for what it's modeled on
// and why it's layered as an override on top of style.css rather than a
// full duplicate stylesheet - style.css itself is never modified by this.
const STORAGE_KEY = "pso-editor-theme";
const ragolLink = document.getElementById("ragol-theme-stylesheet");
const toggleButton = document.getElementById("theme-toggle-button");

function applyTheme(theme) {
  const isRagol = theme === "ragol";
  ragolLink.disabled = !isRagol;
  toggleButton.textContent = isRagol ? "Switch to default theme" : "Switch to Ragol theme";
  toggleButton.setAttribute("aria-pressed", String(isRagol));
}

applyTheme(localStorage.getItem(STORAGE_KEY) === "ragol" ? "ragol" : "default");

toggleButton.addEventListener("click", () => {
  const next = ragolLink.disabled ? "ragol" : "default";
  localStorage.setItem(STORAGE_KEY, next);
  applyTheme(next);
});
