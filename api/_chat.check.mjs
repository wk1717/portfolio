// node api/_chat.check.mjs (밑줄 파일은 Vercel 함수로 배포되지 않음) — 횟수 제한 로직 자체 검사 (가짜 Redis)
import assert from "node:assert";
import { checkLimit } from "./chat.js";

const store = new Map();
const fakeFetch = async (_url, { body }) => ({
  ok: true,
  json: async () => JSON.parse(body).map(([cmd, k]) => {
    if (cmd === "INCR") store.set(k, (store.get(k) ?? 0) + 1);
    return { result: cmd === "INCR" ? store.get(k) : 1 };
  }),
});

const t0 = Date.UTC(2026, 11, 3, 3, 0, 0);
for (let i = 0; i < 5; i++) assert.equal(await checkLimit("1.1.1.1", t0, fakeFetch), null);
assert.equal((await checkLimit("1.1.1.1", t0, fakeFetch)).name, "m"); // 6번째: 분당 초과
assert.equal(await checkLimit("2.2.2.2", t0, fakeFetch), null); // 다른 IP는 별개
store.clear();
for (let i = 0; i < 20; i++) assert.equal(await checkLimit("3.3.3.3", t0 + i * 61_000, fakeFetch), null);
assert.equal((await checkLimit("3.3.3.3", t0 + 20 * 61_000, fakeFetch)).name, "d"); // 21번째: 일일 초과
console.log("ok");
