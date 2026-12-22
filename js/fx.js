/* 畫面特效：彩紙、數字跑動、重播 CSS 動畫。
   手機開了「減少動態效果」時一律不做，直接顯示結果。 */
(function () {
  "use strict";
  const QQ = (window.QQ = window.QQ || {});
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* 彩紙：從畫面上方撒下，約 3 秒後自己消失。不擋點擊，螢幕閱讀器也看不到。 */
  const COLORS = ["#1b3da8", "#4f7bff", "#f5b400", "#ff7a2f", "#16a35a", "#e8457a", "#8a5cf6"];
  let running = null;

  function confetti({ count = 140, duration = 3200 } = {}) {
    if (reduced()) return;
    if (running) running.stop();
    const canvas = document.createElement("canvas");
    canvas.className = "fx-confetti";
    canvas.setAttribute("aria-hidden", "true");
    document.body.append(canvas);
    const ctx = canvas.getContext("2d");
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const pieces = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: -20 - Math.random() * height * 0.6, // 分批落下
      vx: (Math.random() - 0.5) * 2.4,
      vy: 2 + Math.random() * 3,
      size: 6 + Math.random() * 6,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.3,
      sway: Math.random() * Math.PI * 2,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      round: Math.random() < 0.3
    }));

    const start = performance.now();
    let frame = 0;
    function draw(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);
      // 最後 0.6 秒淡出
      ctx.globalAlpha = Math.min(1, Math.max(0, (duration - elapsed) / 600));
      for (const p of pieces) {
        p.sway += 0.05;
        p.x += p.vx + Math.sin(p.sway) * 0.8;
        p.y += p.vy;
        p.vy = Math.min(p.vy + 0.05, 6);
        p.angle += p.spin;
        if (p.y > height + 20) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // 用 cos 壓扁，看起來像紙片在翻
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, (p.size / 2) * Math.abs(Math.cos(p.angle * 2)) + 1);
        }
        ctx.restore();
      }
      if (elapsed < duration) frame = requestAnimationFrame(draw);
      else stop();
    }
    function stop() {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      canvas.remove();
      if (running === handle) running = null;
    }
    const handle = { stop };
    running = handle;
    frame = requestAnimationFrame(draw);
  }

  /* 數字從 0 跑到 to。node 是元素或文字節點；跑的期間被別的程式改掉內容也沒關係，最後一定停在 to。 */
  function countUp(node, to, duration = 900) {
    const target = Number(to);
    if (reduced() || !Number.isFinite(target) || target <= 0) {
      node.textContent = String(to);
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3); // 先快後慢
      node.textContent = String(Math.round(target * eased));
      if (progress < 1) requestAnimationFrame(step);
    };
    node.textContent = "0";
    requestAnimationFrame(step);
  }

  /* 重播一次 CSS 動畫：拿掉 class、強制重排、再加回去 */
  function replay(node, className) {
    if (!node) return;
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
    node.addEventListener("animationend", () => node.classList.remove(className), { once: true });
  }

  QQ.fx = { confetti, countUp, replay, reduced };
})();
