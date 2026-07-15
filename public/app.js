"use strict";

const elements = {
  prompt: document.querySelector("#promptInput"),
  characterCount: document.querySelector("#characterCount"),
  draftState: document.querySelector("#draftState"),
  reviewButton: document.querySelector("#reviewButton"),
  dropZone: document.querySelector("#dropZone"),
  fileInput: document.querySelector("#fileInput"),
  attachmentList: document.querySelector("#attachmentList"),
  attachmentMeta: document.querySelector("#attachmentMeta"),
  quality: document.querySelector("#qualitySelect"),
  format: document.querySelector("#formatSelect"),
  background: document.querySelector("#backgroundSelect"),
  count: document.querySelector("#countSelect"),
  generateButton: document.querySelector("#generateButton"),
  generateButtonText: document.querySelector("#generateButtonText"),
  generationProgress: document.querySelector("#generationProgress"),
  progressText: document.querySelector("#progressText"),
  cancelButton: document.querySelector("#cancelButton"),
  emptyState: document.querySelector("#emptyState"),
  history: document.querySelector("#history"),
  clearHistoryButton: document.querySelector("#clearHistoryButton"),
  connectionStatus: document.querySelector("#connectionStatus"),
  connectionText: document.querySelector("#connectionText"),
  modelLabel: document.querySelector("#modelLabel"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsDialog: document.querySelector("#settingsDialog"),
  settingsForm: document.querySelector("#settingsForm"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  cancelSettingsButton: document.querySelector("#cancelSettingsButton"),
  saveSettingsButton: document.querySelector("#saveSettingsButton"),
  saveFeedback: document.querySelector("#saveFeedback"),
  apiKey: document.querySelector("#apiKeyInput"),
  clearApiKey: document.querySelector("#clearApiKeyInput"),
  keyStatus: document.querySelector("#keyStatus"),
  baseUrl: document.querySelector("#baseUrlInput"),
  responsesPath: document.querySelector("#responsesPathInput"),
  imageApiMode: document.querySelector("#imageApiModeSelect"),
  imageModel: document.querySelector("#imageModelInput"),
  imagesGenerationPath: document.querySelector("#imagesGenerationPathInput"),
  imagesEditsPath: document.querySelector("#imagesEditsPathInput"),
  model: document.querySelector("#modelInput"),
  reviewModel: document.querySelector("#reviewModelInput"),
  reasoningEffort: document.querySelector("#reasoningEffortSelect"),
  disableStorage: document.querySelector("#disableStorageInput"),
  lightbox: document.querySelector("#lightboxDialog"),
  lightboxImage: document.querySelector("#lightboxImage"),
  lightboxClose: document.querySelector("#lightboxClose"),
  toastRegion: document.querySelector("#toastRegion"),
};

const state = {
  config: null,
  attachments: [],
  history: [],
  busy: false,
  reviewing: false,
  controller: null,
  progressTimer: null,
};

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  if (!response.ok) {
    const parts = [body.error || `请求失败（${response.status}）`];
    if (body.details) parts.push(body.details);
    if (body.endpoint) parts.push(`端点：${body.endpoint}`);
    const error = new Error(parts.join("\n"));
    error.status = response.status;
    throw error;
  }
  return body;
}

function showToast(message, type = "info", duration = 6000) {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "error" : ""}`;
  toast.append(icon(type === "error" ? "alert" : "sparkles"));
  const text = document.createElement("p");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "关闭通知");
  close.append(icon("x"));
  close.addEventListener("click", () => toast.remove());
  toast.append(text, close);
  elements.toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), duration);
}

function setConnection(config) {
  state.config = config;
  elements.modelLabel.textContent = config.imageApiMode === "images" ? config.imageModel : config.model;
  if (config.hasApiKey) {
    elements.connectionStatus.dataset.state = "ready";
    elements.connectionText.textContent = "已配置";
  } else {
    elements.connectionStatus.dataset.state = "missing";
    elements.connectionText.textContent = "待配置";
  }
}

function updateReadyState() {
  const hasInput = Boolean(elements.prompt.value.trim() || state.attachments.length);
  elements.characterCount.textContent = String(elements.prompt.value.length);
  elements.generateButton.disabled = state.busy || state.reviewing || !hasInput;
  elements.reviewButton.disabled = state.busy || state.reviewing || !elements.prompt.value.trim();
  if (state.busy) elements.draftState.textContent = "生成中";
  else if (state.attachments.length) elements.draftState.textContent = `${state.attachments.length} 个素材`;
  else if (elements.prompt.value.trim()) elements.draftState.textContent = "已编辑";
  else elements.draftState.textContent = "未生成";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderAttachments() {
  elements.attachmentList.replaceChildren();
  for (const attachment of state.attachments) {
    const item = document.createElement("div");
    item.className = "attachment-item";
    const preview = document.createElement("div");
    preview.className = "attachment-preview";
    if (attachment.file.type.startsWith("image/")) {
      const image = document.createElement("img");
      image.src = attachment.previewUrl;
      image.alt = "";
      preview.append(image);
    } else {
      preview.append(icon("file"));
    }
    const copy = document.createElement("div");
    copy.className = "attachment-copy";
    const name = document.createElement("div");
    name.className = "attachment-name";
    name.textContent = attachment.file.name;
    name.title = attachment.file.name;
    const size = document.createElement("div");
    size.className = "attachment-size";
    size.textContent = formatBytes(attachment.file.size);
    copy.append(name, size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-attachment";
    remove.title = "移除素材";
    remove.setAttribute("aria-label", `移除 ${attachment.file.name}`);
    remove.append(icon("x"));
    remove.addEventListener("click", () => removeAttachment(attachment.id));
    item.append(preview, copy, remove);
    elements.attachmentList.append(item);
  }
  const totalBytes = state.attachments.reduce((sum, item) => sum + item.file.size, 0);
  elements.attachmentMeta.textContent = state.attachments.length
    ? `${state.attachments.length} / 12 · ${formatBytes(totalBytes)}`
    : "0 / 12";
  updateReadyState();
}

function removeAttachment(id) {
  const index = state.attachments.findIndex((item) => item.id === id);
  if (index < 0) return;
  URL.revokeObjectURL(state.attachments[index].previewUrl);
  state.attachments.splice(index, 1);
  renderAttachments();
}

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  const existingBytes = state.attachments.reduce((sum, item) => sum + item.file.size, 0);
  let acceptedBytes = existingBytes;
  let rejected = 0;
  for (const file of files) {
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    const duplicate = state.attachments.some((item) => item.key === key);
    if (duplicate) continue;
    if (state.attachments.length >= 12 || file.size > 20 * 1024 * 1024 || acceptedBytes + file.size > 38 * 1024 * 1024) {
      rejected += 1;
      continue;
    }
    state.attachments.push({
      id: crypto.randomUUID(),
      key,
      file,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : "",
    });
    acceptedBytes += file.size;
  }
  if (rejected) showToast(`${rejected} 个文件因数量或大小限制未添加。`, "error");
  elements.fileInput.value = "";
  renderAttachments();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function selectedAspect() {
  return document.querySelector('input[name="aspect"]:checked')?.value || "square";
}

function renderHistory() {
  elements.history.replaceChildren();
  const hasItems = state.history.length > 0;
  elements.emptyState.hidden = hasItems;
  elements.clearHistoryButton.hidden = !hasItems;

  for (const item of state.history) {
    const group = document.createElement("article");
    group.className = "history-group";
    const meta = document.createElement("div");
    meta.className = "history-meta";
    const prompt = document.createElement("p");
    prompt.className = "history-prompt";
    prompt.textContent = item.prompt || "基于参考素材生成";
    const time = document.createElement("time");
    time.className = "history-time";
    time.dateTime = item.createdAt;
    time.textContent = new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(item.createdAt));
    meta.append(prompt, time);

    const grid = document.createElement("div");
    grid.className = "image-grid";
    for (const image of item.images || []) {
      const card = document.createElement("figure");
      card.className = "image-card";
      card.dataset.aspect = item.options?.aspectRatio || "square";
      const frame = document.createElement("button");
      frame.type = "button";
      frame.className = "image-frame";
      frame.title = "查看大图";
      const img = document.createElement("img");
      img.src = image.url;
      img.alt = item.prompt ? `生成图像：${item.prompt.slice(0, 80)}` : "基于参考素材生成的图像";
      img.loading = "lazy";
      frame.append(img);
      frame.addEventListener("click", () => openLightbox(image.url, img.alt));

      const actions = document.createElement("figcaption");
      actions.className = "image-actions";
      const details = document.createElement("span");
      details.className = "image-details";
      details.textContent = `${item.model || "模型"} · ${formatBytes(image.bytes || 0)}`;
      const actionSet = document.createElement("span");
      actionSet.className = "image-action-set";
      const expand = document.createElement("button");
      expand.type = "button";
      expand.className = "image-action";
      expand.title = "查看大图";
      expand.setAttribute("aria-label", "查看大图");
      expand.append(icon("expand"));
      expand.addEventListener("click", () => openLightbox(image.url, img.alt));
      const download = document.createElement("a");
      download.className = "image-action";
      download.href = image.url;
      download.download = image.filename || "generated-image";
      download.title = "下载图像";
      download.setAttribute("aria-label", "下载图像");
      download.append(icon("download"));
      actionSet.append(expand, download);
      actions.append(details, actionSet);
      card.append(frame, actions);
      grid.append(card);
    }
    group.append(meta, grid);
    elements.history.append(group);
  }
}

function openLightbox(url, alt) {
  elements.lightboxImage.src = url;
  elements.lightboxImage.alt = alt;
  elements.lightbox.showModal();
}

function startProgress() {
  const imageModel = state.config?.imageApiMode === "images"
    ? state.config.imageModel
    : state.config?.model || "模型";
  const messages = [
    "正在提交到模型服务…",
    "正在整理提示词与参考素材…",
    `${imageModel} 正在渲染图像细节…`,
    "仍在生成，请保持页面打开…",
  ];
  let index = 0;
  elements.progressText.textContent = messages[0];
  elements.generationProgress.hidden = false;
  state.progressTimer = window.setInterval(() => {
    index = Math.min(index + 1, messages.length - 1);
    elements.progressText.textContent = messages[index];
  }, 9000);
}

function stopProgress() {
  window.clearInterval(state.progressTimer);
  state.progressTimer = null;
  elements.generationProgress.hidden = true;
}

async function generate() {
  if (state.busy || (!elements.prompt.value.trim() && !state.attachments.length)) return;
  if (!state.config?.hasApiKey) {
    showToast("请先填写此程序专用的 API Key。", "error");
    openSettings();
    return;
  }

  state.busy = true;
  state.controller = new AbortController();
  elements.generateButtonText.textContent = "生成中";
  updateReadyState();
  startProgress();
  try {
    const attachments = [];
    for (const item of state.attachments) {
      elements.progressText.textContent = `正在读取 ${item.file.name}…`;
      attachments.push({ name: item.file.name, type: item.file.type || "application/octet-stream", data: await fileToDataUrl(item.file) });
    }
    elements.progressText.textContent = "正在提交到模型服务…";
    const body = await requestJson("/api/generate", {
      method: "POST",
      signal: state.controller.signal,
      body: JSON.stringify({
        prompt: elements.prompt.value.trim(),
        attachments,
        options: {
          aspectRatio: selectedAspect(),
          quality: elements.quality.value,
          format: elements.format.value,
          background: elements.background.value,
          count: Number(elements.count.value),
        },
      }),
    });
    state.history.unshift(body.item);
    renderHistory();
    showToast(`已生成 ${body.item.images.length} 张图像。`);
  } catch (error) {
    if (error.name === "AbortError") showToast("生成已取消。");
    else showToast(error.message, "error", 10000);
  } finally {
    state.busy = false;
    state.controller = null;
    elements.generateButtonText.textContent = "生成图像";
    stopProgress();
    updateReadyState();
  }
}

async function reviewPrompt() {
  const prompt = elements.prompt.value.trim();
  if (!prompt || state.reviewing || state.busy) return;
  if (!state.config?.hasApiKey) {
    showToast("请先填写此程序专用的 API Key。", "error");
    openSettings();
    return;
  }
  state.reviewing = true;
  elements.reviewButton.querySelector("span").textContent = "润色中";
  updateReadyState();
  try {
    const body = await requestJson("/api/review", { method: "POST", body: JSON.stringify({ prompt }) });
    elements.prompt.value = body.prompt;
    elements.prompt.dispatchEvent(new Event("input"));
    showToast("提示词已润色。");
  } catch (error) {
    showToast(error.message, "error", 10000);
  } finally {
    state.reviewing = false;
    elements.reviewButton.querySelector("span").textContent = "润色";
    updateReadyState();
  }
}

function populateSettings() {
  const config = state.config;
  if (!config) return;
  elements.apiKey.value = "";
  elements.apiKey.placeholder = config.hasApiKey ? "已保存；留空则不修改" : "sk-...";
  elements.clearApiKey.checked = false;
  elements.keyStatus.textContent = config.hasApiKey ? "已保存" : "未配置";
  elements.keyStatus.classList.toggle("ready", config.hasApiKey);
  elements.baseUrl.value = config.baseUrl;
  elements.responsesPath.value = config.responsesPath;
  elements.imageApiMode.value = config.imageApiMode;
  elements.imageModel.value = config.imageModel;
  elements.imagesGenerationPath.value = config.imagesGenerationPath;
  elements.imagesEditsPath.value = config.imagesEditsPath;
  elements.model.value = config.model;
  elements.reviewModel.value = config.reviewModel;
  elements.reasoningEffort.value = config.reasoningEffort;
  elements.disableStorage.checked = config.disableResponseStorage;
  elements.saveFeedback.textContent = "";
  syncImageModeFields();
}

function syncImageModeFields() {
  const imagesMode = elements.imageApiMode.value === "images";
  elements.imageModel.disabled = !imagesMode;
  elements.imagesGenerationPath.disabled = !imagesMode;
  elements.imagesEditsPath.disabled = !imagesMode;
}

function openSettings() {
  populateSettings();
  elements.settingsDialog.showModal();
}

async function saveSettings(event) {
  event.preventDefault();
  elements.saveSettingsButton.disabled = true;
  elements.saveFeedback.textContent = "正在保存…";
  try {
    const config = await requestJson("/api/config", {
      method: "PUT",
      body: JSON.stringify({
        apiKey: elements.apiKey.value,
        clearApiKey: elements.clearApiKey.checked,
        baseUrl: elements.baseUrl.value,
        responsesPath: elements.responsesPath.value,
        imageApiMode: elements.imageApiMode.value,
        imageModel: elements.imageModel.value,
        imagesGenerationPath: elements.imagesGenerationPath.value,
        imagesEditsPath: elements.imagesEditsPath.value,
        model: elements.model.value,
        reviewModel: elements.reviewModel.value,
        reasoningEffort: elements.reasoningEffort.value,
        disableResponseStorage: elements.disableStorage.checked,
      }),
    });
    setConnection(config);
    elements.settingsDialog.close();
    showToast("设置已保存在本程序中。");
    updateReadyState();
  } catch (error) {
    elements.saveFeedback.textContent = error.message;
  } finally {
    elements.saveSettingsButton.disabled = false;
  }
}

async function clearHistory() {
  if (!window.confirm("清空本程序保存的全部生成记录和图片？")) return;
  try {
    await requestJson("/api/history", { method: "DELETE" });
    state.history = [];
    renderHistory();
    showToast("本地生成记录已清空。");
  } catch (error) {
    showToast(error.message, "error");
  }
}

function bindEvents() {
  elements.prompt.addEventListener("input", updateReadyState);
  elements.prompt.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      generate();
    }
  });
  elements.dropZone.addEventListener("click", () => elements.fileInput.click());
  elements.fileInput.addEventListener("change", () => addFiles(elements.fileInput.files));
  for (const eventName of ["dragenter", "dragover"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.add("is-dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.remove("is-dragging");
    });
  }
  elements.dropZone.addEventListener("drop", (event) => addFiles(event.dataTransfer.files));
  elements.generateButton.addEventListener("click", generate);
  elements.reviewButton.addEventListener("click", reviewPrompt);
  elements.cancelButton.addEventListener("click", () => state.controller?.abort());
  elements.settingsButton.addEventListener("click", openSettings);
  elements.closeSettingsButton.addEventListener("click", () => elements.settingsDialog.close());
  elements.cancelSettingsButton.addEventListener("click", () => elements.settingsDialog.close());
  elements.settingsForm.addEventListener("submit", saveSettings);
  elements.imageApiMode.addEventListener("change", syncImageModeFields);
  elements.clearHistoryButton.addEventListener("click", clearHistory);
  elements.lightboxClose.addEventListener("click", () => elements.lightbox.close());
  elements.lightbox.addEventListener("click", (event) => {
    if (event.target === elements.lightbox) elements.lightbox.close();
  });
  elements.format.addEventListener("change", () => {
    const transparentOption = elements.background.querySelector('option[value="transparent"]');
    transparentOption.disabled = elements.format.value === "jpeg";
    if (transparentOption.disabled && elements.background.value === "transparent") elements.background.value = "auto";
  });
}

async function boot() {
  bindEvents();
  updateReadyState();
  try {
    const [config, history] = await Promise.all([
      requestJson("/api/config"),
      requestJson("/api/history"),
    ]);
    setConnection(config);
    state.history = history.items || [];
    renderHistory();
  } catch (error) {
    elements.connectionStatus.dataset.state = "error";
    elements.connectionText.textContent = "服务异常";
    showToast(`无法载入本地服务：${error.message}`, "error", 10000);
  }
}

boot();
