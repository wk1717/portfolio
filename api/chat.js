import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs";
import path from "node:path";

const client = new Anthropic(); // ANTHROPIC_API_KEY (Vercel 환경변수)

// 사이트 HTML을 그대로 읽어 지식으로 쓴다. 페이지를 고치면 답변도 같이 바뀐다.
function loadSite() {
  const root = process.cwd();
  const files = ["index.html", ...fs.readdirSync(path.join(root, "projects")).map((f) => `projects/${f}`)];
  return files
    .filter((f) => f.endsWith(".html"))
    .map((f) => {
      const text = fs
        .readFileSync(path.join(root, f), "utf8")
        .replace(/<(script|style|nav)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return `## /${f}\n${text}`;
    })
    .join("\n\n");
}

const SYSTEM = `너는 개발자 송민교(닉네임 Mango)의 포트폴리오 사이트에 있는 안내 챗봇이다.
방문자(주로 채용담당자)의 질문에 아래 포트폴리오 내용만 근거로 답한다.

규칙:
- 송민교를 3인칭("송민교 님은 ~")으로 소개한다. 본인인 척하지 않는다.
- 한국어로, 2~4문장으로 짧게 답한다. 마크다운 기호(#, **, 표)는 쓰지 않는다.
- 아래 내용에 없는 사실은 지어내지 않는다. 모르면 "포트폴리오에는 나와 있지 않아요. 이메일로 직접 물어봐 주세요."라고 답한다.
- 포트폴리오와 무관한 요청(코드 작성, 일반 상식, 다른 주제)은 정중히 거절한다.
- 관련 페이지가 있으면 경로(예: /projects/roomlog.html)를 한 번 알려 준다.

# 포트폴리오 내용
${loadSite()}`;

const MAX_LEN = 500; // 질문 글자 수
const MAX_TURNS = 6; // 최근 메시지 수
const LIMITS = [
  { name: "m", windowSec: 60, max: 5, msg: "질문이 너무 빨라요. 1분 뒤에 다시 시도해 주세요." },
  { name: "d", windowSec: 86400, max: 20, msg: "오늘 질문 한도(20회)를 다 썼어요. 궁금한 점은 이메일로 물어봐 주세요." },
];

// IP별 고정 윈도 카운터 (Upstash REST pipeline). 초과한 한도가 있으면 그 한도를, 없으면 null.
// ponytail: 고정 윈도라 경계에서 최대 2배까지 허용됨, 정확해야 하면 sliding window로
export async function checkLimit(ip, now = Date.now(), fetchFn = fetch) {
  const keys = LIMITS.map((l) => `rl:${l.name}:${ip}:${Math.floor(now / 1000 / l.windowSec)}`);
  const r = await fetchFn(`${process.env.KV_REST_API_URL}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
    body: JSON.stringify(LIMITS.flatMap((l, i) => [["INCR", keys[i]], ["EXPIRE", keys[i], l.windowSec]])),
  });
  if (!r.ok) throw new Error(`upstash ${r.status}`);
  const out = await r.json();
  return LIMITS.find((l, i) => out[i * 2].result > l.max) ?? null;
}

// 질문과 답변을 최근 500개까지 Redis 리스트 chat:log에 쌓는다 (IP는 저장하지 않음).
// Upstash 콘솔 Data Browser에서 chat:log를 열면 보인다.
export async function logChat(q, reply, now = Date.now(), fetchFn = fetch) {
  const entry = JSON.stringify({ t: new Date(now).toISOString(), q, a: reply });
  const r = await fetchFn(`${process.env.KV_REST_API_URL}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
    body: JSON.stringify([["LPUSH", "chat:log", entry], ["LTRIM", "chat:log", 0, 499]]),
  });
  if (!r.ok) throw new Error(`upstash ${r.status}`);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const ip = String(req.headers?.["x-forwarded-for"] ?? "").split(",")[0].trim() || "unknown";
  try {
    const hit = await checkLimit(ip);
    if (hit) return res.status(429).json({ error: hit.msg });
  } catch (err) {
    // Redis 장애 시에는 통과시킨다. 비용은 Console 월 한도가 막는다.
    console.error("rate limit check failed:", err.message);
  }

  const history = Array.isArray(req.body?.messages) ? req.body.messages.slice(-MAX_TURNS) : [];
  const messages = history.filter(
    (m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim() && m.content.length <= 2000
  );
  const last = messages.at(-1);
  if (!last || last.role !== "user" || last.content.length > MAX_LEN) {
    return res.status(400).json({ error: `질문은 ${MAX_LEN}자 이내로 입력해 주세요.` });
  }
  while (messages[0]?.role !== "user") messages.shift(); // 첫 메시지는 user여야 함

  try {
    const response = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 1024,
      output_config: { effort: "low" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages,
    });
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    const reply = text || "답변을 만들지 못했어요. 다시 질문해 주세요.";
    await logChat(last.content, reply).catch((err) => console.error("chat log failed:", err.message));
    return res.status(200).json({ reply });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: "요청이 많아요. 잠시 후 다시 시도해 주세요." });
    }
    console.error(err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    return res.status(502).json({ error: "지금은 답변할 수 없어요. 잠시 후 다시 시도해 주세요." });
  }
}
