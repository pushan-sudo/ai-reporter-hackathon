// 所有可配置项都集中在这里，其他文件只从这里读。归属：主力。
// 本地开发：从 .env 读（server/index.js 已经加载了 dotenv）。
// 部署到 AI Works：平台的「上传源码」不支持环境变量，部署包里的这个文件会被换成写死的值，
// 密钥由主力自己填进部署包（见 docs/部署说明.md）。仓库里的这份不变，也不要把密钥写进来。

const env = process.env;

export const config = {
  llmBaseUrl: (env.LLM_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, ""),
  llmApiKey: env.LLM_API_KEY || env.DEEPSEEK_API_KEY || "",
  llmModel: env.LLM_MODEL || "deepseek-flash",
  // 12/5：只切换采访说话的模型，其他功能仍用 LLM_MODEL。
  talkModel: env.TALK_MODEL || "deepseek-v4-pro",
  interviewVersion: Number(env.INTERVIEW_VERSION || 2),
  llmTimeoutMs: Number(env.LLM_TIMEOUT_MS || 60000),
  debugLlm: env.DEBUG_LLM === "1",
  zhihuBaseUrl: (env.ZHIHU_BASE_URL || "https://developer.zhihu.com").replace(/\/+$/, ""),
  zhihuAccessSecret: env.ZHIHU_ACCESS_SECRET || "",
  zhihuMinIntervalMs: Number(env.ZHIHU_MIN_INTERVAL_MS || 400),
  recommendDailyLimit: Number(env.RECOMMEND_DAILY_LIMIT || 60),
};
