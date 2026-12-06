import express from "express";
import { config } from "../config.js";
import { AppError, Errors, wrap } from "../lib/errors.js";

const ASR_TIMEOUT_MS = 12_000;
const TIMEOUT_MESSAGE = "语音识别超时，请缩短录音后重试";
const UNAVAILABLE_MESSAGE = "语音识别暂时不可用，请稍后重试";
const router = express.Router();
const parseAudio = express.raw({ type: "audio/*", limit: "4mb" });

function asrError(status) {
  switch (status) {
    case 400:
      return Errors.badInput("音频格式不正确，请重新录音或使用 16 位 PCM WAV");
    case 401:
    case 403:
      return Errors.upstream("语音识别鉴权失败，请检查 DeepSeek 密钥和接口权限");
    case 413:
      return new AppError("AUDIO_TOO_LARGE", "录音文件太大，请缩短录音后重试", 413);
    case 429:
      return Errors.quota("语音识别请求太多，请稍后再试");
    case 503:
      return new AppError("UPSTREAM_ERROR", "语音识别服务繁忙，请稍后再试", 503);
    case 504:
      return Errors.timeout(TIMEOUT_MESSAGE);
    default:
      return Errors.upstream(UNAVAILABLE_MESSAGE);
  }
}

export async function transcribeWav(wav) {
  if (!Buffer.isBuffer(wav) || !wav.length) throw Errors.badInput("请上传一段 WAV 录音");
  if (!config.llmApiKey) throw Errors.noKey(" DeepSeek ");

  const signal = AbortSignal.timeout(ASR_TIMEOUT_MS);
  try {
    const body = new FormData();
    body.append("file", new Blob([wav], { type: "audio/wav" }), "recording.wav");
    const response = await fetch(`${config.llmBaseUrl}/v1/tools/asr`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.llmApiKey}` },
      body,
      signal,
    });
    if (!response.ok) throw asrError(response.status);
    const result = await response.json().catch(() => null);
    if (signal.aborted) throw Errors.timeout(TIMEOUT_MESSAGE);
    if (typeof result?.text !== "string") {
      throw new AppError("LLM_FORMAT", "语音识别返回的格式不正确，请重试", 502);
    }
    return {
      text: result.text,
      durationMs: Number.isFinite(result.duration_ms) ? result.duration_ms : null,
    };
  } catch (error) {
    if (signal.aborted) throw Errors.timeout(TIMEOUT_MESSAGE);
    if (error instanceof AppError) throw error;
    throw Errors.upstream(UNAVAILABLE_MESSAGE);
  }
}

function readWav(req, res, next) {
  const contentType = (req.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "audio/wav") {
    return next(Errors.badInput("请以 audio/wav 格式上传 WAV 录音"));
  }
  parseAudio(req, res, error => {
    if (!error) return next();
    if (error.status === 413) {
      return next(new AppError("AUDIO_TOO_LARGE", "录音文件超过 4 MiB，请缩短后重试", 413));
    }
    next(Errors.badInput("读取录音失败，请重新录音后再试"));
  });
}

router.post("/asr", readWav, wrap(async (req, res) => {
  const started = performance.now();
  const { text, durationMs } = await transcribeWav(req.body);
  console.info("[语音识别]", { duration_ms: durationMs, elapsed_ms: Math.round(performance.now() - started) });
  res.json({ text });
}));

export default router;
