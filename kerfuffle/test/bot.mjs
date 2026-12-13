// Shared test bot: plays any game by tapping the real UI.
export async function startBot(page, idx) {
  await page.evaluate(async (idx) => {
    const { rng } = await import('/js/util.js');
    const { makeBoard } = await import('/js/games/spot.js');
    const { WORDS } = await import('/js/content.js');
    const down = (el) => el && el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true }));
    const st = () => window.__kf.state;
    const me = sessionStorage.getItem('kf_id');
    let busy = false;
    let lastKey = '';
    window.__bot = setInterval(async () => {
      if (busy) return;
      const s = st();
      if (!s || s.phase !== 'play') return;
      const g = s.game;
      busy = true;
      try {
        if (g.id === 'zap') {
          const pad = document.querySelector('.zpad.go');
          if (pad && Math.random() < 0.6) down(pad);
        } else if (g.id === 'trivia' && g.sub === 'q') {
          const opts = [...document.querySelectorAll('.opt:not(:disabled)')];
          if (opts.length === 4 && Math.random() < 0.4) opts[Math.floor(Math.random() * 4)].click();
        } else if (g.id === 'ballpark' && g.sub === 'q') {
          const lock = document.querySelector('.lockbtn:not(:disabled)');
          if (!lock && document.querySelector('.keypad:not(.dim)')) {
            const keys = [...document.querySelectorAll('.key')];
            for (let i = 0; i < 2 + idx; i++) keys[Math.floor(Math.random() * 9)].click();
          } else if (lock) lock.click();
        } else if (g.id === 'likely' && g.sub === 'vote') {
          const b = [...document.querySelectorAll('.vbtn:not(:disabled)')];
          if (b.length && Math.random() < 0.5) b[Math.floor(Math.random() * b.length)].click();
        } else if (g.id === 'spot' && g.sub === 'board') {
          const cells = document.querySelectorAll('.scell');
          if (cells.length && !document.querySelector('.sgrid.solved') && !document.querySelector('.sgrid.frozen')) {
            const b = makeBoard(g.seed, g.bi);
            down(Math.random() < 0.3 ? cells[(b.odd + 1) % cells.length] : cells[b.odd]);
          }
        } else if (g.id === 'echo' && g.sub === 'play') {
          const msg = document.querySelector('.e-msg.go');
          if (msg) {
            const r = rng(g.seed);
            const seq = Array.from({ length: 80 }, () => Math.floor(r() * 4));
            const level = Number((document.querySelector('.e-lvl').textContent.match(/\d+/) || [1])[0]);
            const pads = document.querySelectorAll('.epad');
            const failAt = 1 + idx; // bots go out at different levels
            for (let i = 0; i < level + 2; i++) {
              const v = level >= failAt && i === level ? (seq[i] + 1) % 4 : seq[i];
              down(pads[v]);
              await new Promise((r) => setTimeout(r, 120));
            }
          }
        } else if (g.id === 'sketchy') {
          if (g.sub === 'choose' && g.drawer === me) {
            const c = document.querySelector('.choice:not(.on)');
            if (c && !document.querySelector('.choice.on')) c.click();
          } else if (g.sub === 'draw' && g.drawer === me) {
            const cv = document.querySelector('.sk-canvas.editable');
            const key = `${g.tid}`;
            if (cv && lastKey !== key) {
              lastKey = key;
              const r = cv.getBoundingClientRect();
              const ev = (type, x, y) => cv.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, clientX: r.left + x * r.width, clientY: r.top + y * r.height }));
              ev('pointerdown', 0.2, 0.2);
              for (let i = 1; i <= 30; i++) { ev('pointermove', 0.2 + i * 0.02, 0.2 + Math.sin(i / 4) * 0.2 + i * 0.01); await new Promise((r) => setTimeout(r, 16)); }
              ev('pointerup', 0.8, 0.5);
              ev('pointerdown', 0.5, 0.8); ev('pointerup', 0.5, 0.8);
            }
          } else if (g.sub === 'draw' && g.drawer !== me && !g.guessed[me]) {
            const input = document.querySelector('.guessform .input');
            if (input && Math.random() < 0.25) {
              const w = WORDS[g.word];
              input.value = Math.random() < 0.5 ? 'banana split' : Math.random() < 0.5 ? w.slice(0, -1) + 'x' : w.toUpperCase();
              document.querySelector('.guessform').requestSubmit();
            }
          }
        }
      } catch (e) {
        console.error('bot', e);
      } finally {
        busy = false;
      }
    }, 250);
  }, idx);
}

