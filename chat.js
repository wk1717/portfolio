// 우하단 AI 채팅 위젯 (모든 페이지 공통)
(() => {
  const history = [];
  const root = document.createElement("div");
  root.className = "chat";
  root.innerHTML = `
    <div class="chat-panel" hidden>
      <div class="chat-head"><b>포트폴리오 AI</b><button class="chat-x" aria-label="닫기">×</button></div>
      <div class="chat-log"><p class="chat-msg bot">송민교 님의 프로젝트나 경험에 대해 물어보세요.</p></div>
      <form class="chat-form">
        <input name="q" maxlength="500" placeholder="예: RoomLog는 어떤 프로젝트예요?" autocomplete="off" required>
        <button>전송</button>
      </form>
      <small class="chat-note">AI 답변이라 틀릴 수 있어요.</small>
    </div>
    <button class="chat-btn" aria-label="AI 채팅 열기">💬</button>`;
  document.body.append(root);

  const panel = root.querySelector(".chat-panel");
  const log = root.querySelector(".chat-log");
  const form = root.querySelector(".chat-form");
  const toggle = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) form.q.focus();
  };
  root.querySelector(".chat-btn").onclick = toggle;
  root.querySelector(".chat-x").onclick = toggle;

  const add = (cls, text) => {
    const p = document.createElement("p");
    p.className = `chat-msg ${cls}`;
    // /projects/○○.html 경로만 링크로, 나머지는 텍스트 노드로 (HTML 주입 방지)
    text.split(/(\/projects\/[\w-]+\.html)/).forEach((part, i) => {
      if (i % 2) {
        const a = document.createElement("a");
        a.href = part;
        a.textContent = part;
        p.append(a);
      } else p.append(part);
    });
    log.append(p);
    log.scrollTop = log.scrollHeight;
    return p;
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = form.q.value.trim();
    if (!q) return;
    form.q.value = "";
    form.q.disabled = true;
    add("me", q);
    history.push({ role: "user", content: q });
    const wait = add("bot wait", "답변을 쓰는 중…");
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.slice(-6) }),
      });
      const data = await r.json();
      wait.remove();
      if (data.reply) {
        add("bot", data.reply);
        history.push({ role: "assistant", content: data.reply });
      } else {
        add("bot err", data.error || "오류가 났어요.");
        history.pop();
      }
    } catch {
      wait.remove();
      add("bot err", "연결이 안 돼요. 잠시 후 다시 시도해 주세요.");
      history.pop();
    }
    form.q.disabled = false;
    form.q.focus();
  };
})();
