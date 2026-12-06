// 服务器入口：提供网页（public/）和所有 /api 接口。归属：主力。

import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import aiRoutes from "./ai/routes.js";
import zhihuRoutes from "./zhihu/routes.js";
import featureRoutes from "./features/routes.js";
import asrRoutes from "./ai/asr.js"; // 12/5 语音输入：录音转文字（DeepSeek 语音识别）
import llmLogRoutes from "./lib/llmlog.js"; // 本地调试页 /debug，只在 DEBUG_LLM=1 时挂上
import { config } from "./config.js";
import { sendError } from "./lib/errors.js";
import { llmReady, llmModel } from "./lib/llm.js";
import { zhihuReady } from "./zhihu/client.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

// 健康检查：试部署时打开 /api/health，看 Node 版本和密钥是否配置好（不会显示密钥本身）
app.get("/api/health", (req, res) => {
  res.json({ ok: true, node: process.version, model: llmModel(), llmKey: llmReady(), zhihuKey: zhihuReady(), time: new Date().toISOString() });
});

// 本地调试页：DEBUG_LLM=1 时打开 http://localhost:3000/debug 看每次调用大模型的输入和输出（线上不挂）
if (config.debugLlm) app.use(llmLogRoutes);

app.use("/api", aiRoutes);
app.use("/api", zhihuRoutes);
app.use("/api", featureRoutes);
app.use("/api", asrRoutes);
app.use("/api", (req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "没有这个接口" } }));

app.use(express.static(fileURLToPath(new URL("../public", import.meta.url))));

app.use((err, req, res, next) => sendError(res, err));

// 端口和监听地址：本地默认 3000；部署到 AI Works 时由平台的启动文件给 PORT=9000、HOST=0.0.0.0
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`已启动：http://localhost:${port}`);
  if (config.debugLlm) console.log(`调试页（大模型调用记录）：http://localhost:${port}/debug`);
  if (!llmReady()) console.warn("提醒：没有配置大模型密钥（.env 里的 DEEPSEEK_API_KEY），AI 功能不可用");
  if (!zhihuReady()) console.warn("提醒：没有配置知乎密钥（.env 里的 ZHIHU_ACCESS_SECRET），选题等功能不可用");
});
