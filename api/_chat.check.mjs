// node api/_chat.check.mjs (밑줄 파일은 Vercel 함수로 배포되지 않음) — 횟수 제한 로직 자체 검사 (가짜 Redis)
import assert from "node:assert";
import { checkLimit, logChat } from "./chat.js";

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
// 질문 로그: LPUSH + LTRIM 0 499, IP 없이 저장
let sent;
await logChat("RoomLog가 뭐예요?", "송민교 님은 ~", t0, async (_u, { body }) => ((sent = JSON.parse(body)), { ok: true }));
assert.deepEqual(sent[1], ["LTRIM", "chat:log", 0, 499]);
assert.deepEqual(JSON.parse(sent[0][2]), { t: "2026-12-03T03:00:00.000Z", q: "RoomLog가 뭐예요?", a: "송민교 님은 ~" });
console.log("ok");
