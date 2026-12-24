// Offline visual/interaction fixture. Run from the repo root with RB_PLAYWRIGHT
// pointing to a local playwright-core ESM module if not installed in this repo.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server/index.js';
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';

const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
const output = '.cache/standard-arena';
mkdirSync(output, { recursive: true });
process.env.RB_BALANCE = '0';
const { c: base, units, report } = library.get();
const c = standardConfig({ ...base, structureSkins: report.structureSkins }, 2, 77, units);
const defs = ['enemy_10088_hlsnip_2', 'enemy_1002_nsabr', 'enemy_1006_shield', 'enemy_1011_wizard']
  .map((id) => units.find((d) => d.id === id));
defs.push(...units.filter((u) => u.tier === 5 && u.skel).slice(0,2));
assert.ok(defs.length === 6 && defs.every(Boolean));
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] });
const server = await startServer({ port: 0 });
try {
  for (const slot of [0,1,3,4]) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
    page.on('console', m => {
      if (m.type() === 'error' || m.text().includes('City ')) { errors.push(m.text()); console.error(m.text()); }
    });
    await page.route('**/arena.html', r => r.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><style>body{margin:0}#field,canvas{position:absolute;inset:0;width:100%;height:100%;}</style><div id="field"></div>'}));
    await page.goto('http://127.0.0.1:'+server.port+'/arena.html');
    await page.evaluate(async ({c,defs,slot})=>{
      const { RbScene3D } = await import('/rb/RbScene3D.js');
      const { RbWorld } = await import('/sim_rb/RbWorld.js');
      const { plotX } = await import('/rb/plotLayout.js');
      const world = new RbWorld(c,{defs},slot+1);
      const scene = new RbScene3D(document.querySelector('#field'),c,slot);
      const plot = scene.plots[slot];
      const players = scene.plots.map(p=>({
        side:p.flip?'RED':'BLUE', slot:p.slot, standard:true, pylons:[],
        randomSpawnTargetPlotUnitId: p.slot*100+1, secondTarget:p.slot*100+2,
        reservation:{materialIds:[p.slot*100+4,p.slot*100+5]},
        benches:Array.from({length:6},(_,j)=>({col:-1,row:j+1})),
        plotUnits:[[1,4],[5,3],[4,6],[-1,4],[2,2],[3,5]].map(([col,row],i)=>
          ({id:p.slot*100+i,unitId:defs[i].id,col,row})),
      }));
      const self = players[slot];
      const g = { c, players, self, slot, world, skins:c.structureSkins, lastStep:0, speed:1,
        action:'move',movingId:self.plotUnits[0].id,movingTier:2,valid:true,hover:{col:3,row:6,inside:true} };
      world.tick = c.lanes.first+150;
      world.lanes.storm.points = -150;
      window.rb = {scene, g, plot, plotX};
      const draw = () => {scene.draw(g,performance.now());requestAnimationFrame(draw);};
      draw();
    },{c,defs,slot});
    await page.waitForFunction(()=>window.rb.scene.scene.getObjectByName('city-deck') && window.rb.scene.bridge.renderer);
    await page.waitForFunction(()=>window.rb.scene.bridge.actors.size >= 10, {}, { timeout:15000 });
    const check = await page.evaluate(()=>{
      const { scene, g, plot, plotX } = window.rb;
      const mesh = scene.scene.getObjectByName('city-deck');
      const tiles = [...g.self.benches];
      for (let col=0;col<6;col++) for (let row=0;row<8;row++) tiles.push({col,row});
      const hits = tiles.filter(({col,row})=>{
        const a = scene.camera.position.clone().set(plotX(plot,col),0,plot.originY+row+.5).project(scene.camera);
        const hit = scene.pick((a.x+1)*innerWidth/2,(1-a.y)*innerHeight/2);
        return Math.abs(a.x) < 1 && Math.abs(a.y)<1 && hit.col===col && hit.row===row && (col<0?hit.workshop:hit.inside);
      });
      const valid = mesh.parent.children.every((item)=>item.geometry.attributes.position.array.every(Number.isFinite));
      return [mesh.parent.userData.localCity,valid,hits.length,scene.formation.visible,
        scene.formation.material.uniforms.field.value.toArray(),scene.captureArcs.mid.geometry.drawRange.count,
        scene.towerRims.BLUE.material.opacity];
    });
    assert.deepEqual(check,[true,true,54,true,[7,2.25],576,.7]);
    const snap = (name)=>page.screenshot({path:output+'/'+slot+'-'+name+'.png'});
    await snap('projection');
    await page.evaluate(()=>{
      const {g} = window.rb;
      g.movingId = g.self.reservation.materialIds[0];
      g.movingTier = 5;
    });
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    await snap('reservation');
    await page.evaluate(()=>{
      const {scene,g} = window.rb;
      g.action = null;
      g.movingId = null;
      scene.home();
    });
    await page.waitForFunction(()=>!window.rb.scene.formation.visible && window.rb.scene.towerRims.BLUE.material.opacity<.2);
    await snap('home');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Standard board',slot,'passed, 54 hit tests, map, tower radius and projection.');
  }
} finally {
  await browser.close();
  await server.close();
}
