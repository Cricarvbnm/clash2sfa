import { renderSVG } from "./uqr.mjs";

const THEME_KEY = "clash2sfa-theme";
const LANG_KEY = "clash2sfa-lang";

const I18N = {
  en: {
    pageTitle: "Clash → SFA Converter",
    brand: "Clash → SFA Converter",
    title: "Clash → SFA Subscription Converter",
    badge: "Self-hosted · Local QR",
    desc: "Converts Clash/Mihomo YAML subscriptions into sing-box 1.14+ JSON with optional Tailscale and MagicDNS injection. URL encoding and QR code rendering happen entirely in your browser.",
    urlPlaceholder: "Paste Clash subscription URL (http:// or https://)...",
    optTs: "Inject Tailscale (ts=1)",
    optRefresh: "Force refresh cache (refresh=1)",
    optScheme: "SFA import scheme (sing-box://)",
    namePlaceholder: "Profile name (optional)",
    outputEmpty: "Paste an http:// or https:// URL to generate the converted endpoint",
    copyBtn: "Copy SFA URL",
    qrShow: "Show QR Code",
    qrHide: "Hide QR Code",
    previewBtn: "Preview JSON",
    qrHint: "In SFA, open Profiles → + → Scan QR Code.",
    qrTitleScheme: "SFA One-Click Import (sing-box://)",
    qrTitlePlain: "Plain HTTP(S) Subscription URL",
    qrInfoProfile: (name, len) => `Profile: ${name} · ${len} chars · zero CDN`,
    qrInfoPlain: (len) => `${len} chars · zero CDN`,
    toastCopied: "Copied SFA subscription URL",
    toastCopyFail: "Copy failed; please select the URL manually",
    toastQrFail: "QR code generation failed (check URL length)",
    langToggle: "中文",
  },
  zh: {
    pageTitle: "Clash → SFA 订阅转换",
    brand: "Clash → SFA 订阅转换",
    title: "Clash → SFA 订阅转换",
    badge: "自托管 · 本地二维码",
    desc: "将 Clash/Mihomo YAML 订阅转换为 sing-box 1.14+ JSON，并可选注入 Tailscale 与 MagicDNS；链接编码与二维码生成均在浏览器本地完成，不会向第三方外发订阅链接。",
    urlPlaceholder: "粘贴原始 Clash 订阅链接（支持含 ? 和 &）...",
    optTs: "注入 Tailscale（ts=1）",
    optRefresh: "强制刷新缓存（refresh=1）",
    optScheme: "SFA 一键导入码（sing-box://）",
    namePlaceholder: "配置名称（可选）",
    outputEmpty: "粘贴 http:// 或 https:// 链接后自动生成转换地址",
    copyBtn: "复制 SFA 订阅链接",
    qrShow: "生成二维码",
    qrHide: "隐藏二维码",
    previewBtn: "预览 JSON",
    qrHint: "在 SFA 中点击「配置 → + → 扫描二维码」导入。",
    qrTitleScheme: "SFA 一键导入码（sing-box://）",
    qrTitlePlain: "纯 HTTP(S) 订阅链接",
    qrInfoProfile: (name, len) => `配置名：${name} · 长度：${len} 字符 · 本地零 CDN`,
    qrInfoPlain: (len) => `长度：${len} 字符 · 本地零 CDN`,
    toastCopied: "已复制 SFA 订阅链接",
    toastCopyFail: "复制失败，请手动选中上方链接",
    toastQrFail: "二维码生成失败（请检查链接长度）",
    langToggle: "EN",
  },
};

function detectInitialLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "en" || saved === "zh") return saved;
  } catch {
    // ignore storage errors
  }
  return (navigator.language || "").toLowerCase().startsWith("zh") ? "zh" : "en";
}

function isLightTheme() {
  const forced = document.documentElement.dataset.theme;
  if (forced === "light") return true;
  if (forced === "dark") return false;
  return Boolean(
    window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches,
  );
}

function suggestProfileName(parsed) {
  const seg = parsed.pathname.split("/").filter(Boolean).pop() || "";
  const clean = seg.replace(/\.(yaml|yml|json|txt)$/i, "");
  return clean || parsed.hostname;
}

let lang = detectInitialLang();
let currentSfaUrl = "";
let currentRawParsed = null;
let qrVisible = false;
let toastTimer;

const toast = document.getElementById("toast");
const c2sInput = document.getElementById("c2s-url");
const c2sTs = document.getElementById("c2s-ts");
const c2sRefresh = document.getElementById("c2s-refresh");
const c2sScheme = document.getElementById("c2s-scheme");
const c2sName = document.getElementById("c2s-name");
const c2sOut = document.getElementById("c2s-out");
const c2sCopy = document.getElementById("c2s-copy");
const c2sQrBtn = document.getElementById("c2s-qr-btn");
const c2sQrBox = document.getElementById("c2s-qr-box");
const c2sQrSvg = document.getElementById("c2s-qr-svg");
const c2sQrTitle = document.getElementById("c2s-qr-title");
const c2sQrInfo = document.getElementById("c2s-qr-info");
const c2sOpen = document.getElementById("c2s-open");
const langToggle = document.getElementById("lang-toggle");
const themeToggle = document.getElementById("theme-toggle");

// Resolve ./profile relative to the current page so subpath deployments work automatically.
const profileBaseUrl = new URL("./profile", window.location.href).toString();

function showToast(text) {
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1600);
}

function applyLang() {
  const dict = I18N[lang];
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = dict.pageTitle;
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    if (key in dict) el.textContent = dict[key];
  }
  for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key in dict) el.setAttribute("placeholder", dict[key]);
  }
  langToggle.textContent = dict.langToggle;
  c2sQrBtn.textContent = qrVisible ? dict.qrHide : dict.qrShow;
  if (!currentSfaUrl) {
    c2sOut.textContent = dict.outputEmpty;
  }
  renderQr();
}

function toggleTheme() {
  const next = isLightTheme() ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore storage errors
  }
}

function toggleLang() {
  lang = lang === "zh" ? "en" : "zh";
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // ignore storage errors
  }
  applyLang();
}

function renderQr() {
  const dict = I18N[lang];
  if (!qrVisible || !currentSfaUrl || !currentRawParsed) {
    c2sQrBox.classList.remove("show");
    c2sQrSvg.innerHTML = "";
    return;
  }
  const useScheme = c2sScheme.checked;
  const profileName = c2sName.value.trim() || suggestProfileName(currentRawParsed);
  const payload = useScheme
    ? `sing-box://import-remote-profile?url=${encodeURIComponent(currentSfaUrl)}#${encodeURIComponent(profileName)}`
    : currentSfaUrl;

  try {
    c2sQrSvg.innerHTML = renderSVG(payload, { ecc: "M", border: 0 });
    c2sQrTitle.textContent = useScheme ? dict.qrTitleScheme : dict.qrTitlePlain;
    c2sQrInfo.textContent = useScheme
      ? dict.qrInfoProfile(profileName, payload.length)
      : dict.qrInfoPlain(payload.length);
    c2sQrBox.classList.add("show");
  } catch {
    c2sQrBox.classList.remove("show");
    showToast(dict.toastQrFail);
  }
}

function updateOutput() {
  const dict = I18N[lang];
  const raw = c2sInput.value.trim();
  let parsed = null;
  let valid = false;
  try {
    parsed = new URL(raw);
    valid = parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    valid = false;
  }

  if (!valid) {
    currentSfaUrl = "";
    currentRawParsed = null;
    c2sOut.textContent = dict.outputEmpty;
    c2sOut.classList.add("empty");
    c2sCopy.disabled = true;
    c2sQrBtn.disabled = true;
    c2sOpen.classList.add("disabled");
    c2sOpen.setAttribute("href", "#");
    renderQr();
    return;
  }

  let out = `${profileBaseUrl}?url=${encodeURIComponent(raw)}`;
  if (!c2sTs.checked) out += "&ts=0";
  if (c2sRefresh.checked) out += "&refresh=1";
  currentSfaUrl = out;
  currentRawParsed = parsed;
  c2sOut.textContent = out;
  c2sOut.classList.remove("empty");
  c2sCopy.disabled = false;
  c2sQrBtn.disabled = false;
  c2sOpen.classList.remove("disabled");
  c2sOpen.setAttribute("href", out);
  renderQr();
}

themeToggle.addEventListener("click", toggleTheme);
langToggle.addEventListener("click", toggleLang);
c2sInput.addEventListener("input", updateOutput);
c2sTs.addEventListener("change", updateOutput);
c2sRefresh.addEventListener("change", updateOutput);
c2sScheme.addEventListener("change", renderQr);
c2sName.addEventListener("input", renderQr);

c2sQrBtn.addEventListener("click", () => {
  if (!currentSfaUrl) return;
  qrVisible = !qrVisible;
  c2sQrBtn.textContent = qrVisible ? I18N[lang].qrHide : I18N[lang].qrShow;
  renderQr();
});

c2sCopy.addEventListener("click", async () => {
  if (!currentSfaUrl) return;
  try {
    await navigator.clipboard.writeText(currentSfaUrl);
    showToast(I18N[lang].toastCopied);
  } catch {
    showToast(I18N[lang].toastCopyFail);
  }
});

applyLang();
