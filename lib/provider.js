"use strict";

const http = require("node:http");
const https = require("node:https");

const SIZE_MAP = Object.freeze({
  square: "1024x1024",
  portrait: "1024x1536",
  landscape: "1536x1024",
});

class ProviderError extends Error {
  constructor(message, status = 502, details = "", endpoint = "") {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.details = details;
    this.endpoint = endpoint;
  }
}

function cleanBaseUrl(value) {
  const url = new URL(String(value || "").trim());
  if (!/^https?:$/.test(url.protocol)) {
    throw new Error("Base URL must use HTTP or HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("Base URL cannot contain credentials.");
  }
  return url.toString().replace(/\/$/, "");
}

function normalizePath(value) {
  const path = String(value || "/responses").trim();
  return `/${path.replace(/^\/+/, "")}`;
}

function buildEndpoints(baseUrl, responsesPath = "/responses") {
  const base = cleanBaseUrl(baseUrl);
  const preferred = `${base}${normalizePath(responsesPath)}`;
  const endpoints = [preferred];

  if (!/\/v1$/i.test(base)) {
    const alternatePath = normalizePath(responsesPath) === "/responses"
      ? "/v1/responses"
      : "/responses";
    const alternate = `${base}${alternatePath}`;
    if (!endpoints.includes(alternate)) endpoints.push(alternate);
  }

  return endpoints;
}

function buildApiEndpoint(baseUrl, configuredPath) {
  const base = cleanBaseUrl(baseUrl);
  let route = normalizePath(configuredPath);
  if (/\/v1$/i.test(base) && /^\/v1\//i.test(route)) {
    route = route.slice(3);
  }
  return `${base}${route}`;
}

function validateAttachment(attachment) {
  if (!attachment || typeof attachment !== "object") {
    throw new Error("Attachment data is invalid.");
  }
  const name = String(attachment.name || "attachment").slice(0, 240);
  const type = String(attachment.type || "application/octet-stream").toLowerCase();
  const data = String(attachment.data || "");
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,([a-z0-9+/=\r\n]+)$/i.exec(data);
  if (!match) throw new Error(`${name} is not a valid base64 file.`);
  return { name, type, data, bytes: Math.floor(match[2].replace(/[\r\n]/g, "").length * 0.75) };
}

function buildGenerationPayload(config, request) {
  const prompt = String(request.prompt || "").trim();
  const attachments = Array.isArray(request.attachments)
    ? request.attachments.map(validateAttachment)
    : [];
  if (!prompt && attachments.length === 0) {
    throw new Error("Enter a prompt or add at least one reference file.");
  }

  const options = request.options || {};
  const count = Math.min(4, Math.max(1, Number(options.count) || 1));
  const inputText = prompt || "请根据所提供的参考内容生成图像。";
  const countInstruction = count > 1 ? `\n\n请生成 ${count} 张彼此有明显差异的图像。` : "";
  const content = [{ type: "input_text", text: `${inputText}${countInstruction}` }];

  for (const item of attachments) {
    if (item.type.startsWith("image/")) {
      content.push({ type: "input_image", image_url: item.data, detail: "high" });
    } else {
      content.push({ type: "input_file", filename: item.name, file_data: item.data });
    }
  }

  const aspectRatio = SIZE_MAP[options.aspectRatio] ? options.aspectRatio : "square";
  const quality = ["low", "medium", "high"].includes(options.quality) ? options.quality : "high";
  const outputFormat = ["png", "jpeg", "webp"].includes(options.format) ? options.format : "png";
  const background = ["auto", "opaque", "transparent"].includes(options.background)
    ? options.background
    : "auto";

  return {
    model: config.model,
    reasoning: { effort: config.reasoningEffort },
    store: !config.disableResponseStorage,
    input: [{ role: "user", content }],
    tools: [{
      type: "image_generation",
      size: SIZE_MAP[aspectRatio],
      quality,
      output_format: outputFormat,
      background,
    }],
  };
}

function buildPromptPreparationPayload(config, request) {
  const prompt = String(request.prompt || "").trim();
  const attachments = Array.isArray(request.attachments)
    ? request.attachments.map(validateAttachment)
    : [];
  if (!prompt && attachments.length === 0) {
    throw new Error("Enter a prompt or add at least one reference file.");
  }

  const content = [{
    type: "input_text",
    text: prompt || "请根据所提供的参考内容整理一段完整的图像生成提示词。",
  }];
  for (const item of attachments) {
    if (item.type.startsWith("image/")) {
      content.push({ type: "input_image", image_url: item.data, detail: "high" });
    } else {
      content.push({ type: "input_file", filename: item.name, file_data: item.data });
    }
  }

  return {
    model: config.model,
    reasoning: { effort: config.reasoningEffort },
    store: !config.disableResponseStorage,
    instructions: "你负责把用户的文字、图片和文件资料整理成一段可直接交给图像模型的中文提示词。必须保留用户意图以及资料中的关键事实、文字、布局、配色和风格要求；补足主体、构图、光线、材质、镜头和细节。只输出最终提示词，不要标题、解释、引号或 Markdown。",
    input: [{ role: "user", content }],
  };
}

function normalizedImageOptions(request) {
  const options = request.options || {};
  const aspectRatio = SIZE_MAP[options.aspectRatio] ? options.aspectRatio : "square";
  const quality = ["low", "medium", "high"].includes(options.quality) ? options.quality : "high";
  const outputFormat = ["png", "jpeg", "webp"].includes(options.format) ? options.format : "png";
  let background = ["auto", "opaque", "transparent"].includes(options.background)
    ? options.background
    : "auto";
  if (outputFormat === "jpeg" && background === "transparent") background = "auto";
  return {
    count: Math.min(4, Math.max(1, Number(options.count) || 1)),
    size: SIZE_MAP[aspectRatio],
    quality,
    outputFormat,
    background,
  };
}

function buildImagesGenerationPayload(config, request, preparedPrompt) {
  const prompt = String(preparedPrompt || request.prompt || "").trim();
  if (!prompt) throw new Error("The image prompt is empty.");
  const options = normalizedImageOptions(request);
  return {
    model: config.imageModel,
    prompt,
    n: options.count,
    size: options.size,
    quality: options.quality,
    output_format: options.outputFormat,
    background: options.background,
  };
}

function dataUrlToBlob(data, fallbackType) {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,([a-z0-9+/=\r\n]+)$/i.exec(data);
  if (!match) throw new Error("Image attachment data is invalid.");
  const mimeType = match[1] || fallbackType || "application/octet-stream";
  return new Blob([Buffer.from(match[2].replace(/[\r\n]/g, ""), "base64")], { type: mimeType });
}

function buildImagesEditForm(config, request, preparedPrompt) {
  const prompt = String(preparedPrompt || request.prompt || "").trim()
    || "请基于参考图片生成一张高质量图像。";
  const attachments = Array.isArray(request.attachments)
    ? request.attachments.map(validateAttachment)
    : [];
  const images = attachments.filter((item) => item.type.startsWith("image/"));
  if (!images.length) throw new Error("Image edits require at least one image attachment.");
  const options = normalizedImageOptions(request);
  const form = new FormData();
  form.append("model", config.imageModel);
  form.append("prompt", prompt);
  form.append("n", String(options.count));
  form.append("size", options.size);
  form.append("quality", options.quality);
  form.append("output_format", options.outputFormat);
  form.append("background", options.background);
  for (const image of images) {
    form.append("image[]", dataUrlToBlob(image.data, image.type), image.name);
  }
  return form;
}

function buildReviewPayload(config, prompt) {
  const source = String(prompt || "").trim();
  if (!source) throw new Error("Enter a prompt before optimizing it.");
  return {
    model: config.reviewModel,
    reasoning: { effort: config.reasoningEffort },
    store: !config.disableResponseStorage,
    instructions: "你是一名专业的图像生成提示词编辑器。保留用户意图，补全主体、构图、光线、材质、色彩和风格细节。不要添加解释、标题、引号或 Markdown，只输出一段可直接用于生图的中文提示词。",
    input: source,
  };
}

function compactErrorBody(value) {
  if (value == null) return "";
  if (typeof value === "string") return value.replace(/\s+/g, " ").slice(0, 800);
  try {
    return JSON.stringify(value).slice(0, 800);
  } catch {
    return "Provider returned an unreadable error.";
  }
}

function transportErrorDetails(error) {
  const cause = error?.cause;
  const parts = [error?.message, cause?.code || error?.code, cause?.message];
  return [...new Set(parts.filter(Boolean))].join(" | ").slice(0, 800);
}

function createAbortError() {
  const error = new Error("The request was cancelled.");
  error.name = "AbortError";
  return error;
}

function requestLongRunning(endpoint, headers, body, signal) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint);
    const transport = url.protocol === "https:" ? https : http;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      callback(value);
    };
    const request = transport.request(url, {
      method: "POST",
      headers: {
        ...headers,
        "Accept-Encoding": "identity",
        "Content-Length": body.length,
      },
    }, (response) => {
      const chunks = [];
      let total = 0;
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > 160 * 1024 * 1024) {
          const error = new Error("Image provider response exceeded 160 MB.");
          error.code = "RESPONSE_TOO_LARGE";
          response.destroy(error);
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => finish(resolve, {
        status: response.statusCode || 0,
        raw: Buffer.concat(chunks).toString("utf8"),
      }));
      response.on("aborted", () => {
        const error = new Error("The image provider closed the connection before completing the response.");
        error.code = "ECONNRESET";
        finish(reject, error);
      });
      response.on("error", (error) => finish(reject, error));
    });
    const onAbort = () => request.destroy(createAbortError());
    request.on("error", (error) => finish(reject, error));
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    request.end(body);
  });
}

async function serializeImagesRequest(body, isMultipart) {
  if (!isMultipart) {
    return { contentType: "application/json", buffer: Buffer.from(JSON.stringify(body), "utf8") };
  }
  const serialized = new Response(body);
  return {
    contentType: serialized.headers.get("content-type"),
    buffer: Buffer.from(await serialized.arrayBuffer()),
  };
}

async function requestResponses(config, payload, signal) {
  const endpoints = buildEndpoints(config.baseUrl, config.responsesPath);
  let lastError;

  for (let index = 0; index < endpoints.length; index += 1) {
    const endpoint = endpoints[index];
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      lastError = new ProviderError("Could not connect to the model provider.", 502, transportErrorDetails(error), endpoint);
      break;
    }

    const raw = await response.text();
    let body = raw;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      // Preserve non-JSON provider errors for diagnostics.
    }

    if (response.ok) return { body, endpoint };

    const details = compactErrorBody(body?.error?.message || body?.error || body);
    lastError = new ProviderError(
      `Provider request failed (${response.status}).`,
      response.status,
      details,
      endpoint,
    );

    const mayTryAlternate = (response.status === 404 || response.status === 405) && index < endpoints.length - 1;
    if (!mayTryAlternate) break;
  }

  throw lastError || new ProviderError("Provider request failed.");
}

async function requestImages(config, request, preparedPrompt, signal) {
  const attachments = Array.isArray(request.attachments)
    ? request.attachments.map(validateAttachment)
    : [];
  const hasImages = attachments.some((item) => item.type.startsWith("image/"));
  const endpoint = buildApiEndpoint(
    config.baseUrl,
    hasImages ? config.imagesEditsPath : config.imagesGenerationPath,
  );
  const body = hasImages
    ? buildImagesEditForm(config, request, preparedPrompt)
    : buildImagesGenerationPayload(config, request, preparedPrompt);
  const headers = {
    Authorization: `Bearer ${config.apiKey}`,
    Accept: "application/json",
  };

  let response;
  try {
    const serialized = await serializeImagesRequest(body, hasImages);
    headers["Content-Type"] = serialized.contentType;
    response = await requestLongRunning(endpoint, headers, serialized.buffer, signal);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ProviderError(
      "Could not connect to the image provider.",
      502,
      transportErrorDetails(error),
      endpoint,
    );
  }

  const raw = response.raw;
  let parsed = raw;
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    // Preserve non-JSON provider errors for diagnostics.
  }
  if (response.status >= 200 && response.status < 300) return { body: parsed, endpoint };
  throw new ProviderError(
    `Image provider request failed (${response.status}).`,
    response.status,
    compactErrorBody(parsed?.error?.message || parsed?.error || parsed),
    endpoint,
  );
}

function extractResponseText(response) {
  if (typeof response?.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }
  const parts = [];
  for (const output of response?.output || []) {
    if (typeof output?.text === "string") parts.push(output.text);
    for (const content of output?.content || []) {
      if (content?.type === "output_text" && typeof content.text === "string") parts.push(content.text);
      if (content?.type === "text" && typeof content.text === "string") parts.push(content.text);
    }
  }
  return parts.join("\n").trim();
}

function extractImageCandidates(response) {
  const images = [];
  const seen = new Set();
  const add = (value, mimeType = "image/png") => {
    if (typeof value !== "string" || !value.trim()) return;
    const normalized = value.trim();
    const key = normalized.slice(0, 160);
    if (seen.has(key)) return;
    seen.add(key);
    if (/^https?:\/\//i.test(normalized) || /^data:image\//i.test(normalized)) {
      images.push({ source: normalized, mimeType });
    } else if (/^[a-z0-9+/=\r\n]+$/i.test(normalized) && normalized.length > 256) {
      images.push({ source: normalized.replace(/[\r\n]/g, ""), mimeType });
    }
  };

  for (const output of response?.output || []) {
    if (output?.type === "image_generation_call") {
      add(output.result, output.mime_type || "image/png");
      add(output.image_base64, output.mime_type || "image/png");
      add(output.image_url, output.mime_type || "image/png");
    }
    if (output?.type === "output_image") {
      add(output.image_url || output.url, output.mime_type || "image/png");
      add(output.image_base64 || output.b64_json, output.mime_type || "image/png");
    }
    for (const content of output?.content || []) {
      if (content?.type === "output_image") {
        add(content.image_url || content.url, content.mime_type || "image/png");
        add(content.image_base64 || content.b64_json, content.mime_type || "image/png");
      }
    }
  }

  for (const item of response?.data || []) {
    add(item?.url, item?.mime_type || "image/png");
    add(item?.b64_json, item?.mime_type || "image/png");
  }

  return images;
}

module.exports = {
  ProviderError,
  SIZE_MAP,
  buildApiEndpoint,
  buildEndpoints,
  buildGenerationPayload,
  buildImagesEditForm,
  buildImagesGenerationPayload,
  buildPromptPreparationPayload,
  buildReviewPayload,
  cleanBaseUrl,
  extractImageCandidates,
  extractResponseText,
  requestImages,
  requestLongRunning,
  requestResponses,
  serializeImagesRequest,
};
