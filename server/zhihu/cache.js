// 内存缓存和每日计数。AI Works 不能写本地文件，所以只放内存，重启后清空。归属：写代码的同学。

const store = new Map();

export function cacheGet(key) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expires) { store.delete(key); return undefined; }
  return hit.value;
}

export function cacheSet(key, value, ttlMs = 12 * 3600 * 1000) {
  if (store.size > 2000) store.delete(store.keys().next().value); // 简单防止无限增长
  store.set(key, { value, expires: Date.now() + ttlMs });
}

// 按北京时间计算「今天」，每天自动清零
const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const counters = new Map();

export function countToday(name) {
  const c = counters.get(name);
  return c && c.day === today() ? c.n : 0;
}

// 额度没用完就加 1 并返回 true；用完返回 false
export function takeQuota(name, limit) {
  const n = countToday(name);
  if (n >= limit) return false;
  counters.set(name, { day: today(), n: n + 1 });
  return true;
}
