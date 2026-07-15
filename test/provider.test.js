"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const {
  buildApiEndpoint,
  buildEndpoints,
  buildGenerationPayload,
  buildImagesEditForm,
  buildImagesGenerationPayload,
  buildPromptPreparationPayload,
  buildReviewPayload,
  extractImageCandidates,
  extractResponseText,
  requestLongRunning,
  serializeImagesRequest,
} = require("../lib/provider");
const { defaultConfigFile, publicConfig, toRuntimeConfig } = require("../server");

const runtimeConfig = {
  model: "gpt-5.5",
  reviewModel: "gpt-5.5",
  imageModel: "gpt-image-2",
  reasoningEffort: "xhigh",
  disableResponseStorage: true,
};

test("buildEndpoints preserves the configured Responses path and adds a compatible fallback", () => {
  assert.deepEqual(buildEndpoints("https://xuseny.online", "/responses"), [
    "https://xuseny.online/responses",
    "https://xuseny.online/v1/responses",
  ]);
  assert.deepEqual(buildEndpoints("https://api.example.com/v1", "/responses"), [
    "https://api.example.com/v1/responses",
  ]);
});

test("buildApiEndpoint avoids a duplicated v1 segment", () => {
  assert.equal(
    buildApiEndpoint("https://xuseny.online", "/v1/images/generations"),
    "https://xuseny.online/v1/images/generations",
  );
  assert.equal(
    buildApiEndpoint("https://api.example.com/v1", "/v1/images/generations"),
    "https://api.example.com/v1/images/generations",
  );
});

test("generation payload supports text, image and file input together", () => {
  const payload = buildGenerationPayload(runtimeConfig, {
    prompt: "玻璃质感的建筑",
    attachments: [
      { name: "reference.png", type: "image/png", data: "data:image/png;base64,AAAA" },
      { name: "brief.txt", type: "text/plain", data: "data:text/plain;base64,SGVsbG8=" },
    ],
    options: { aspectRatio: "portrait", quality: "medium", format: "webp", background: "transparent", count: 2 },
  });
  assert.equal(payload.model, "gpt-5.5");
  assert.equal(payload.store, false);
  assert.equal(payload.reasoning.effort, "xhigh");
  assert.equal(payload.input[0].content[1].type, "input_image");
  assert.equal(payload.input[0].content[2].type, "input_file");
  assert.equal(payload.tools[0].size, "1024x1536");
  assert.equal(payload.tools[0].output_format, "webp");
  assert.match(payload.input[0].content[0].text, /2 张/);
});

test("attachments alone are valid generation input", () => {
  const payload = buildGenerationPayload(runtimeConfig, {
    attachments: [{ name: "mood.jpg", type: "image/jpeg", data: "data:image/jpeg;base64,AAAA" }],
  });
  assert.match(payload.input[0].content[0].text, /参考内容/);
});

test("review requests use the dedicated review model", () => {
  const payload = buildReviewPayload({ ...runtimeConfig, reviewModel: "review-only" }, "一座塔");
  assert.equal(payload.model, "review-only");
  assert.equal(payload.store, false);
  assert.equal(payload.input, "一座塔");
});

test("Images API generation uses the explicit gpt-image-2 model", () => {
  const payload = buildImagesGenerationPayload(runtimeConfig, {
    prompt: "一座玻璃塔",
    options: { aspectRatio: "landscape", quality: "high", format: "webp", background: "opaque", count: 3 },
  });
  assert.equal(payload.model, "gpt-image-2");
  assert.equal(payload.size, "1536x1024");
  assert.equal(payload.n, 3);
  assert.equal(payload.output_format, "webp");
});

test("Images edits send reference images as multipart image arrays", () => {
  const form = buildImagesEditForm(runtimeConfig, {
    prompt: "保留主体，改为雨夜",
    attachments: [
      { name: "reference.png", type: "image/png", data: "data:image/png;base64,AAAA" },
      { name: "notes.txt", type: "text/plain", data: "data:text/plain;base64,SGVsbG8=" },
    ],
    options: { count: 1 },
  });
  assert.equal(form.get("model"), "gpt-image-2");
  assert.equal(form.getAll("image[]").length, 1);
  assert.equal(form.get("prompt"), "保留主体，改为雨夜");
});

test("multipart image requests use standards-based FormData serialization", async () => {
  const form = buildImagesEditForm(runtimeConfig, {
    prompt: "改为雨夜",
    attachments: [{ name: "reference.png", type: "image/png", data: "data:image/png;base64,AAAA" }],
  });
  const serialized = await serializeImagesRequest(form, true);
  assert.match(serialized.contentType, /^multipart\/form-data; boundary=/);
  assert.match(serialized.buffer.toString("utf8"), /name="image\[\]"/);
});

test("long-running image transport waits for a delayed HTTP response", async () => {
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      setTimeout(() => {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end('{"ok":true}');
      }, 40);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const result = await requestLongRunning(
      `http://127.0.0.1:${address.port}/images`,
      { "Content-Type": "application/json" },
      Buffer.from("{}"),
    );
    assert.equal(result.status, 200);
    assert.equal(result.raw, '{"ok":true}');
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("file preparation keeps mixed inputs in a Responses request", () => {
  const payload = buildPromptPreparationPayload(runtimeConfig, {
    prompt: "按文档制作海报",
    attachments: [
      { name: "reference.png", type: "image/png", data: "data:image/png;base64,AAAA" },
      { name: "brief.txt", type: "text/plain", data: "data:text/plain;base64,SGVsbG8=" },
    ],
  });
  assert.equal(payload.model, "gpt-5.5");
  assert.equal(payload.input[0].content[1].type, "input_image");
  assert.equal(payload.input[0].content[2].type, "input_file");
  assert.equal(payload.store, false);
});

test("extractors handle standard Responses image generation output", () => {
  const response = {
    id: "resp_123",
    output: [
      { type: "image_generation_call", result: "A".repeat(300) },
      { type: "message", content: [{ type: "output_text", text: "完成" }] },
    ],
  };
  assert.equal(extractImageCandidates(response).length, 1);
  assert.equal(extractResponseText(response), "完成");
});

test("public configuration never exposes the API key", () => {
  const raw = defaultConfigFile();
  raw.OPENAI_API_KEY = "sk-secret";
  const runtime = toRuntimeConfig(raw);
  const visible = publicConfig(runtime);
  assert.equal(visible.hasApiKey, true);
  assert.equal(Object.hasOwn(visible, "apiKey"), false);
  assert.equal(visible.model, "gpt-5.5");
  assert.equal(visible.imageModel, "gpt-image-2");
  assert.equal(visible.imageApiMode, "images");
});
