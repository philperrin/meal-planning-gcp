/**
 * MHDV Dev/Local-Only Color Palette Inspector (01-UI-DESIGN-SYSTEM.md §6).
 * Mutates canonical --mhdv-* CSS custom properties on :root in real time.
 * Strictly gated to localhost / APP_ENV === 'dev' (never rendered in production).
 */

(function initMhdvPaletteInspector() {
  const cfg = window.APP_CONFIG || {};
  const host = window.location.hostname;
  const isLocalHost = host === "localhost" || host === "127.0.0.1";
  const isAllowed = cfg.appEnv === "dev" || (cfg.appEnv === "local" && isLocalHost) || isLocalHost;
  if (!isAllowed || cfg.appEnv === "production") {
    return;
  }

  const STORAGE_KEY = "mhdv_palette_inspector_overrides_v1";

  const TOKEN_LIST = [
    { key: "--mhdv-brand", label: "Brand Primary", defaultVal: "#16445c" },
    { key: "--mhdv-brand-hover", label: "Brand Hover", defaultVal: "#0e2e3f" },
    { key: "--mhdv-accent", label: "AI Accent", defaultVal: "#c97b2b" },
    { key: "--mhdv-bg", label: "Canvas Bg", defaultVal: "#f6f8f9" },
    { key: "--mhdv-surface", label: "Card Surface", defaultVal: "#ffffff" },
    { key: "--mhdv-sidebar-bg", label: "Sidebar Bg", defaultVal: "#0d2533" },
    { key: "--mhdv-sidebar-active", label: "Sidebar Active", defaultVal: "#1e5b7a" },
  ];

  const PRESETS = {
    "MHDV Brand Teal": {
      "--mhdv-brand": "#16445c",
      "--mhdv-brand-hover": "#0e2e3f",
      "--mhdv-accent": "#c97b2b",
      "--mhdv-bg": "#f6f8f9",
      "--mhdv-surface": "#ffffff",
      "--mhdv-sidebar-bg": "#0d2533",
      "--mhdv-sidebar-active": "#1e5b7a",
    },
    "Mile High Slate": {
      "--mhdv-brand": "#1e3a5f",
      "--mhdv-brand-hover": "#152a45",
      "--mhdv-accent": "#d97706",
      "--mhdv-bg": "#f8fafc",
      "--mhdv-surface": "#ffffff",
      "--mhdv-sidebar-bg": "#0f172a",
      "--mhdv-sidebar-active": "#1e40af",
    },
    "Alpine Pine": {
      "--mhdv-brand": "#1b4d3e",
      "--mhdv-brand-hover": "#13382d",
      "--mhdv-accent": "#c97b2b",
      "--mhdv-bg": "#f5f8f7",
      "--mhdv-surface": "#ffffff",
      "--mhdv-sidebar-bg": "#0c261f",
      "--mhdv-sidebar-active": "#256b56",
    },
    "Warm Editorial": {
      "--mhdv-brand": "#4a3728",
      "--mhdv-brand-hover": "#36271c",
      "--mhdv-accent": "#b45309",
      "--mhdv-bg": "#faf8f5",
      "--mhdv-surface": "#ffffff",
      "--mhdv-sidebar-bg": "#231a13",
      "--mhdv-sidebar-active": "#6b4f3a",
    },
    "Midnight Slate": {
      "--mhdv-brand": "#334155",
      "--mhdv-brand-hover": "#1e293b",
      "--mhdv-accent": "#d97706",
      "--mhdv-bg": "#f1f5f9",
      "--mhdv-surface": "#ffffff",
      "--mhdv-sidebar-bg": "#0f172a",
      "--mhdv-sidebar-active": "#475569",
    },
  };

  function loadOverrides() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveOverrides(map) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  function applyTokens(map) {
    const root = document.documentElement;
    TOKEN_LIST.forEach((t) => {
      const val = map[t.key] || t.defaultVal;
      root.style.setProperty(t.key, val);
    });
  }

  function mount() {
    let current = Object.assign({}, PRESETS["MHDV Brand Teal"], loadOverrides());
    applyTokens(current);

    const fab = document.createElement("button");
    fab.type = "button";
    fab.className = "mhdv-palette-fab";
    fab.id = "mhdv-palette-fab";
    fab.textContent = "Palette Inspector";

    const drawer = document.createElement("div");
    drawer.className = "mhdv-palette-drawer";
    drawer.id = "mhdv-palette-drawer";

    function syncInputs() {
      TOKEN_LIST.forEach((t) => {
        const val = current[t.key] || t.defaultVal;
        const colorEl = drawer.querySelector(`[data-color-token="${t.key}"]`);
        const textEl = drawer.querySelector(`[data-text-token="${t.key}"]`);
        if (colorEl) colorEl.value = val;
        if (textEl) textEl.value = val;
      });
    }

    drawer.innerHTML = `
      <div class="mhdv-palette-header">
        <h3>MHDV Palette Inspector (Dev)</h3>
        <button type="button" class="btn btn-ghost btn-sm" id="mhdv-palette-close" aria-label="Close">&times;</button>
      </div>
      <div class="mhdv-palette-presets" id="mhdv-palette-presets"></div>
      <div id="mhdv-palette-controls"></div>
      <div class="mhdv-palette-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="mhdv-palette-reset" style="flex:1;">Reset to Default</button>
        <button type="button" class="btn btn-sm" id="mhdv-palette-copy" style="flex:1;">Copy :root CSS</button>
      </div>
    `;

    const presetsEl = drawer.querySelector("#mhdv-palette-presets");
    Object.keys(PRESETS).forEach((name) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mhdv-palette-preset-btn";
      b.textContent = name;
      b.addEventListener("click", () => {
        current = Object.assign({}, PRESETS[name]);
        applyTokens(current);
        saveOverrides(current);
        syncInputs();
      });
      presetsEl.appendChild(b);
    });

    const controlsEl = drawer.querySelector("#mhdv-palette-controls");
    TOKEN_LIST.forEach((t) => {
      const row = document.createElement("div");
      row.className = "mhdv-palette-row";
      row.innerHTML = `
        <label>${t.key}</label>
        <div class="mhdv-palette-inputs">
          <input type="color" data-color-token="${t.key}" value="${current[t.key]}">
          <input type="text" data-text-token="${t.key}" value="${current[t.key]}">
        </div>
      `;
      const colorInput = row.querySelector("input[type='color']");
      const textInput = row.querySelector("input[type='text']");

      colorInput.addEventListener("input", () => {
        current[t.key] = colorInput.value;
        textInput.value = colorInput.value;
        applyTokens(current);
        saveOverrides(current);
      });
      textInput.addEventListener("change", () => {
        const val = textInput.value.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(val)) {
          current[t.key] = val;
          colorInput.value = val;
          applyTokens(current);
          saveOverrides(current);
        }
      });
      controlsEl.appendChild(row);
    });

    fab.addEventListener("click", () => drawer.classList.toggle("open"));
    drawer.querySelector("#mhdv-palette-close").addEventListener("click", () => drawer.classList.remove("open"));
    drawer.querySelector("#mhdv-palette-reset").addEventListener("click", () => {
      current = Object.assign({}, PRESETS["MHDV Brand Teal"]);
      localStorage.removeItem(STORAGE_KEY);
      applyTokens(current);
      syncInputs();
      if (typeof showToast === "function") showToast("Palette reset to MHDV Brand Teal default.");
    });
    drawer.querySelector("#mhdv-palette-copy").addEventListener("click", () => {
      const lines = TOKEN_LIST.map((t) => `  ${t.key}: ${current[t.key] || t.defaultVal};`).join("\n");
      const css = `:root {\n${lines}\n}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(css).then(() => {
          if (typeof showToast === "function") showToast("Copied :root CSS tokens to clipboard.");
        });
      }
    });

    document.body.appendChild(fab);
    document.body.appendChild(drawer);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
