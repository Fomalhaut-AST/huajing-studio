"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  ProviderError,
  buildGenerationPayload,
  buildPromptPreparationPayload,
  buildReviewPayload,
  cleanBaseUrl,
  extractImageCandidates,
  extractResponseText,
  requestImages,
  requestResponses,
} = require("./lib/provider");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = process.env.IMAGE_STUDIO_DATA_DIR || path.join(ROOT, "data");
const GENERATED_DIR = path.join(DATA_DIR, "generated");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const CONFIG_FILE = process.env.IMAGE_STUDIO_CONFIG || path.join(ROOT, "config.local.json");
const HOST = process.env.IMAGE_STUDIO_HOST || "127.0.0.1";
const PORT = Number(process.env.IMAGE_STUDIO_PORT || 4173);
const MAX_BODY_BYTES = 55 * 1024 * 1024;

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
});

function defaultConfigFile() {
  return {
    model_provider: "OpenAI",
    model: "gpt-5.5",
    review_model: "gpt-5.5",
    image_api_mode: "images",
    image_model: "gpt-image-2",
    model_reasoning_effort: "xhigh",
    disable_response_storage: true,
    network_access: "enabled",
    windows_wsl_setup_acknowledged: true,
    model_providers: {
      OpenAI: {
        name: "OpenAI",
        base_url: "https://xuseny.online",
        wire_api: "responses",
        requires_openai_auth: true,
        responses_path: "/responses",
        images_generation_path: "/v1/images/generations",
        images_edits_path: "/v1/images/edits",
      },
    },
    features: { goals: true },
    OPENAI_API_KEY: "",
  };
}

function toRuntimeConfig(raw) {
  const defaults = defaultConfigFile();
  const providerName = String(raw?.model_provider || defaults.model_provider);
  const provider = raw?.model_providers?.[providerName]
    || raw?.model_providers?.OpenAI
    || defaults.model_providers.OpenAI;
  return {
    providerName,
    model: String(raw?.model || defaults.model),
    reviewModel: String(raw?.review_model || defaults.review_model),
    imageApiMode: ["images", "responses"].includes(raw?.image_api_mode)
      ? raw.image_api_mode
      : defaults.image_api_mode,
    imageModel: String(raw?.image_model || defaults.image_model),
    reasoningEffort: String(raw?.model_reasoning_effort || defaults.model_reasoning_effort),
    disableResponseStorage: raw?.disable_response_storage !== false,
    baseUrl: String(provider?.base_url || defaults.model_providers.OpenAI.base_url),
    responsesPath: String(provider?.responses_path || "/responses"),
    imagesGenerationPath: String(provider?.images_generation_path || "/v1/images/generations"),
    imagesEditsPath: String(provider?.images_edits_path || "/v1/images/edits"),
    wireApi: "responses",
    apiKey: String(process.env.IMAGE_STUDIO_OPENAI_API_KEY || raw?.OPENAI_API_KEY || "").trim(),
  };
}

async function readJsonFile(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonAtomic(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(temporary, file);
}

async function loadRuntimeConfig() {
  const raw = await readJsonFile(CONFIG_FILE, defaultConfigFile());
  return toRuntimeConfig(raw);
}

function publicConfig(config) {
  return {
    providerName: config.providerName,
    model: config.model,
    reviewModel: config.reviewModel,
    imageApiMode: config.imageApiMode,
    imageModel: config.imageModel,
    reasoningEffort: config.reasoningEffort,
    disableResponseStorage: config.disableResponseStorage,
    baseUrl: config.baseUrl,
    responsesPath: config.responsesPath,
    imagesGenerationPath: config.imagesGenerationPath,
    imagesEditsPath: config.imagesEditsPath,
    wireApi: config.wireApi,
    hasApiKey: Boolean(config.apiKey),
  };
}

async function saveSettings(input) {
  const existingRaw = await readJsonFile(CONFIG_FILE, defaultConfigFile());
  const existing = toRuntimeConfig(existingRaw);
  const allowedEfforts = ["none", "minimal", "low", "medium", "high", "xhigh"];
  const allowedImageModes = ["images", "responses"];
  const baseUrl = cleanBaseUrl(input.baseUrl || existing.baseUrl);
  const responsesPath = `/${String(input.responsesPath || existing.responsesPath).replace(/^\/+/, "")}`;
  const imagesGenerationPath = `/${String(input.imagesGenerationPath || existing.imagesGenerationPath).replace(/^\/+/, "")}`;
  const imagesEditsPath = `/${String(input.imagesEditsPath || existing.imagesEditsPath).replace(/^\/+/, "")}`;
  const model = String(input.model || existing.model).trim().slice(0, 120);
  const reviewModel = String(input.reviewModel || existing.reviewModel).trim().slice(0, 120);
  const imageModel = String(input.imageModel || existing.imageModel).trim().slice(0, 120);
  const imageApiMode = allowedImageModes.includes(input.imageApiMode)
    ? input.imageApiMode
    : existing.imageApiMode;
  const reasoningEffort = allowedEfforts.includes(input.reasoningEffort)
    ? input.reasoningEffort
    : existing.reasoningEffort;
  if (!model || !reviewModel || !imageModel) throw new Error("模型名称不能为空。");
  if (!/^\/[a-z0-9/_-]+$/i.test(responsesPath)) throw new Error("Responses 路径格式无效。");
  if (!/^\/[a-z0-9/_-]+$/i.test(imagesGenerationPath)) throw new Error("Images 生成路径格式无效。");
  if (!/^\/[a-z0-9/_-]+$/i.test(imagesEditsPath)) throw new Error("Images 编辑路径格式无效。");

  let apiKey = existing.apiKey;
  if (typeof input.apiKey === "string" && input.apiKey.trim()) apiKey = input.apiKey.trim();
  if (input.clearApiKey === true) apiKey = "";

  const providerName = "OpenAI";
  const next = {
    model_provider: providerName,
    model,
    review_model: reviewModel,
    image_api_mode: imageApiMode,
    image_model: imageModel,
    model_reasoning_effort: reasoningEffort,
    disable_response_storage: input.disableResponseStorage !== false,
    network_access: "enabled",
    windows_wsl_setup_acknowledged: true,
    model_providers: {
      [providerName]: {
        name: providerName,
        base_url: baseUrl,
        wire_api: "responses",
        requires_openai_auth: true,
        responses_path: responsesPath,
        images_generation_path: imagesGenerationPath,
        images_edits_path: imagesEditsPath,
      },
    },
    features: { goals: true },
    OPENAI_API_KEY: apiKey,
  };
  await writeJsonAtomic(CONFIG_FILE, next);
  return toRuntimeConfig(next);
}

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob: https: http:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
}

function sendJson(res, status, value) {
  setSecurityHeaders(res);
  res.writeHead(status, { "Content-Type": MIME_TYPES[".json"], "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function sendError(res, error) {
  if (res.writableEnded) return;
  if (error?.name === "AbortError") {
    sendJson(res, 499, { error: "请求已取消。" });
    return;
  }
  const status = error instanceof ProviderError
    ? (error.status >= 400 && error.status < 600 ? error.status : 502)
    : 400;
  sendJson(res, status, {
    error: error instanceof ProviderError ? "模型服务请求失败。" : (error.message || "请求失败。"),
    details: error instanceof ProviderError ? error.details : "",
    endpoint: error instanceof ProviderError ? error.endpoint : "",
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(req.headers["content-length"] || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      reject(new Error("上传内容超过 55 MB 限制。"));
      req.resume();
      return;
    }
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("上传内容超过 55 MB 限制。"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("请求内容不是有效的 JSON。"));
      }
    });
    req.on("error", reject);
  });
}

function ensureSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  if (origin !== `http://${host}` && origin !== `https://${host}`) {
    throw new Error("拒绝跨站请求。");
  }
}

async function loadHistory() {
  const history = await readJsonFile(HISTORY_FILE, []);
  return Array.isArray(history) ? history : [];
}

async function saveHistoryItem(item) {
  const history = await loadHistory();
  history.unshift(item);
  await writeJsonAtomic(HISTORY_FILE, history.slice(0, 100));
}

function extensionForMime(mimeType) {
  const mime = String(mimeType || "").toLowerCase();
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  return "png";
}

function mimeFromDataUrl(value) {
  return /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(value)?.[1] || "image/png";
}

async function saveImageCandidate(candidate, index, id, signal) {
  let buffer;
  let mimeType = candidate.mimeType || "image/png";
  if (/^data:image\//i.test(candidate.source)) {
    mimeType = mimeFromDataUrl(candidate.source);
    buffer = Buffer.from(candidate.source.split(",", 2)[1], "base64");
  } else if (/^https?:\/\//i.test(candidate.source)) {
    const response = await fetch(candidate.source, { signal });
    if (!response.ok) throw new Error(`无法下载模型返回的图片（${response.status}）。`);
    mimeType = response.headers.get("content-type")?.split(";", 1)[0] || mimeType;
    if (!mimeType.startsWith("image/")) throw new Error("模型返回的链接不是图片。 ");
    buffer = Buffer.from(await response.arrayBuffer());
  } else {
    buffer = Buffer.from(candidate.source, "base64");
  }
  if (!buffer.length || buffer.length > 25 * 1024 * 1024) {
    throw new Error("模型返回的图片为空或超过 25 MB。 ");
  }
  const extension = extensionForMime(mimeType);
  const filename = `${id}-${String(index + 1).padStart(2, "0")}.${extension}`;
  await fs.writeFile(path.join(GENERATED_DIR, filename), buffer);
  return { url: `/generated/${filename}`, filename, mimeType, bytes: buffer.length };
}

function textImageCandidates(text) {
  const candidates = [];
  const source = String(text || "");
  const dataMatches = source.match(/data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\r\n]+/gi) || [];
  for (const value of dataMatches) candidates.push({ source: value, mimeType: mimeFromDataUrl(value) });
  const urlMatches = source.match(/https?:\/\/[^\s)\]}>"']+\.(?:png|jpe?g|webp|gif)(?:\?[^\s)\]}>"']*)?/gi) || [];
  for (const value of urlMatches) candidates.push({ source: value, mimeType: "image/png" });
  return candidates;
}

function shouldRetryWithMinimalTool(error) {
  if (!(error instanceof ProviderError) || error.status !== 400) return false;
  return /(unknown|unsupported|unrecognized|invalid).*(size|quality|background|output_format)|(size|quality|background|output_format).*(unknown|unsupported|unrecognized|invalid)/i.test(error.details);
}

async function handleGenerate(req, res) {
  const input = await readJsonBody(req);
  const config = await loadRuntimeConfig();
  if (!config.apiKey) throw new Error("请先在设置中填写此程序专用的 API Key。");
  const controller = new AbortController();
  let completed = false;
  res.on("close", () => {
    if (!completed && !res.writableEnded) controller.abort();
  });

  let providerResult;
  let outputText = "";
  let generationModel = config.model;
  let compatibilityRetry = false;
  let preparationResponseId = "";
  if (config.imageApiMode === "images") {
    const attachments = Array.isArray(input.attachments) ? input.attachments : [];
    const needsPreparation = attachments.some((item) => !String(item?.type || "").startsWith("image/"));
    let preparedPrompt = String(input.prompt || "").trim();
    if (needsPreparation) {
      const preparationPayload = buildPromptPreparationPayload(config, input);
      const preparationResult = await requestResponses(config, preparationPayload, controller.signal);
      preparedPrompt = extractResponseText(preparationResult.body);
      preparationResponseId = preparationResult.body?.id || "";
      if (!preparedPrompt) {
        throw new ProviderError(
          "Prompt preparation returned no text.",
          502,
          "GPT-5.5 未能从参考文件中整理出提示词。",
          preparationResult.endpoint,
        );
      }
    }
    if (!preparedPrompt && attachments.some((item) => String(item?.type || "").startsWith("image/"))) {
      preparedPrompt = "请基于参考图片生成一张高质量图像。";
    }
    providerResult = await requestImages(config, input, preparedPrompt, controller.signal);
    outputText = preparedPrompt;
    generationModel = config.imageModel;
  } else {
    const payload = buildGenerationPayload(config, input);
    try {
      providerResult = await requestResponses(config, payload, controller.signal);
    } catch (error) {
      if (!shouldRetryWithMinimalTool(error)) throw error;
      compatibilityRetry = true;
      payload.tools = [{ type: "image_generation" }];
      providerResult = await requestResponses(config, payload, controller.signal);
    }
    outputText = extractResponseText(providerResult.body);
  }

  const candidates = extractImageCandidates(providerResult.body);
  if (!candidates.length) candidates.push(...textImageCandidates(outputText));
  if (!candidates.length) {
    throw new ProviderError(
      "Provider returned no image.",
      502,
      outputText || "响应成功，但未找到图片数据。请确认代理支持当前生图模型和接口。",
      providerResult.endpoint,
    );
  }

  const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const images = [];
  for (let index = 0; index < candidates.length; index += 1) {
    images.push(await saveImageCandidate(candidates[index], index, id, controller.signal));
  }
  const item = {
    id,
    createdAt: new Date().toISOString(),
    prompt: String(input.prompt || "").trim().slice(0, 1000),
    options: input.options || {},
    images,
    model: generationModel,
    generationMode: config.imageApiMode,
    responseId: providerResult.body?.id || "",
    preparationResponseId,
    endpoint: providerResult.endpoint,
    outputText: outputText.slice(0, 2000),
    compatibilityRetry,
  };
  await saveHistoryItem(item);
  completed = true;
  sendJson(res, 200, { item });
}

async function handleReview(req, res) {
  const input = await readJsonBody(req);
  const config = await loadRuntimeConfig();
  if (!config.apiKey) throw new Error("请先在设置中填写此程序专用的 API Key。");
  const payload = buildReviewPayload(config, input.prompt);
  const result = await requestResponses(config, payload);
  const prompt = extractResponseText(result.body);
  if (!prompt) throw new ProviderError("Provider returned no text.", 502, "润色模型未返回文本。", result.endpoint);
  sendJson(res, 200, { prompt, endpoint: result.endpoint });
}

async function clearHistory(res) {
  const files = await fs.readdir(GENERATED_DIR);
  await Promise.all(files.filter((name) => name !== ".gitkeep").map((name) => fs.unlink(path.join(GENERATED_DIR, name))));
  await writeJsonAtomic(HISTORY_FILE, []);
  sendJson(res, 200, { ok: true });
}

async function serveFile(res, file, cache = false) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw Object.assign(new Error("Not found"), { code: "ENOENT" });
    const extension = path.extname(file).toLowerCase();
    setSecurityHeaders(res);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": cache ? "public, max-age=31536000, immutable" : "no-cache",
    });
    res.end(await fs.readFile(file));
  } catch (error) {
    if (error.code === "ENOENT") sendJson(res, 404, { error: "未找到资源。" });
    else throw error;
  }
}

async function route(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = decodeURIComponent(requestUrl.pathname);

  if (pathname === "/api/health" && req.method === "GET") {
    const config = await loadRuntimeConfig();
    sendJson(res, 200, {
      ok: true,
      configured: Boolean(config.apiKey),
      model: config.imageApiMode === "images" ? config.imageModel : config.model,
      generationMode: config.imageApiMode,
      promptModel: config.model,
    });
    return;
  }
  if (pathname === "/api/config" && req.method === "GET") {
    sendJson(res, 200, publicConfig(await loadRuntimeConfig()));
    return;
  }
  if (pathname === "/api/config" && req.method === "PUT") {
    ensureSameOrigin(req);
    const config = await saveSettings(await readJsonBody(req));
    sendJson(res, 200, publicConfig(config));
    return;
  }
  if (pathname === "/api/history" && req.method === "GET") {
    sendJson(res, 200, { items: await loadHistory() });
    return;
  }
  if (pathname === "/api/history" && req.method === "DELETE") {
    ensureSameOrigin(req);
    await clearHistory(res);
    return;
  }
  if (pathname === "/api/generate" && req.method === "POST") {
    ensureSameOrigin(req);
    await handleGenerate(req, res);
    return;
  }
  if (pathname === "/api/review" && req.method === "POST") {
    ensureSameOrigin(req);
    await handleReview(req, res);
    return;
  }
  if (pathname.startsWith("/generated/") && req.method === "GET") {
    const filename = path.basename(pathname);
    await serveFile(res, path.join(GENERATED_DIR, filename), true);
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = path.resolve(PUBLIC_DIR, relative);
    if (!file.startsWith(`${path.resolve(PUBLIC_DIR)}${path.sep}`) && file !== path.join(PUBLIC_DIR, "index.html")) {
      sendJson(res, 403, { error: "拒绝访问。" });
      return;
    }
    await serveFile(res, file);
    return;
  }
  sendJson(res, 404, { error: "未找到接口。" });
}

function createServer() {
  return http.createServer((req, res) => {
    route(req, res).catch((error) => {
      console.error(`[${new Date().toISOString()}]`, error.name, error.message);
      sendError(res, error);
    });
  });
}

async function start() {
  await prepareRuntimeStorage();
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Image Studio: http://${HOST}:${PORT}`);
    console.log(`Config: ${CONFIG_FILE}`);
  });
}

async function prepareRuntimeStorage() {
  await fs.mkdir(GENERATED_DIR, { recursive: true });
}

if (require.main === module) {
  start().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  createServer,
  defaultConfigFile,
  prepareRuntimeStorage,
  publicConfig,
  toRuntimeConfig,
};
