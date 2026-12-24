import { createDuel } from '/sim_rb/workbench.js';
import { RbScene3D } from './RbScene3D.js';
import { initLang } from '/js/ui/lang.js';
import { t } from '/shared/i18n.js';

const output = document.querySelector('output');
async function start() {
  await initLang();
  document.title = t('战场预览') + ' · ' + t('卫戍协议：拉锯战');
  const request = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  const [c, units] = await Promise.all(['rb_config', 'rb_units_all'].map(async (name) =>
    (await fetch('/data/' + name + '.json', { cache: 'no-store' })).json()));
  const field = document.getElementById('field');
  const scene = new RbScene3D(field, c, 0);
  // Spectator view only. Targeting and stealth still use the normal sim.
  scene.fog.point = () => true;
  scene.drawFog = () => {};
  scene.look(0, 0, 13);
  field.onwheel = (e) => scene.look(0, 0, Math.max(6, Math.min(32, scene.span * (e.deltaY > 0 ? 1.1 : 0.9))));
  const players = Array.from({ length: c.rules.teamSize * 2 }, (_, slot) => ({
    slot, id: slot + 1, name: 'RB', side: slot < c.rules.teamSize ? 'BLUE' : 'RED', plotUnits: [], pylons: [],
  }));
  const pause = document.getElementById('pause');
  let duel, game;
  function restart() {
    duel = createDuel(c, units, request);
    game = { world: duel.world, players, self: players[0], speed: 1, lastStep: performance.now() + 1200 };
    pause.textContent = 'Ⅱ';
  }
  restart();
  document.getElementById('restart').onclick = restart;
  pause.onclick = () => {
    game.speed = 1 - game.speed;
    game.lastStep = performance.now();
    pause.textContent = game.speed ? 'Ⅱ' : '▶';
  };
  function frame(now) {
    if (game.speed && !duel.done && now >= game.lastStep + 100) {
      game.lastStep = Math.max(now - 90, game.lastStep + 100);
      duel.advance();
    }
    scene.draw(game, now);
    output.textContent = (game.world.tick / 10).toFixed(1) + ' s' +
      (duel.done ? ' · ' + duel.result().winner : '');
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
start().catch((err) => { output.textContent = err.message; });
