// Offline visual/interaction fixture. Run from the repo root with RB_PLAYWRIGHT
// pointing to a local playwright-core ESM module if not installed in this repo.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server/index.js';
import { library } from '../server/match_rb/library.js';
import { standardCard } from '../server/match_rb/standardBalance.js';
import { standardConfig } from '../shared/rb_threeLane.js';

const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
const output = '.cache/kingdom';
mkdirSync(output, { recursive: true });
process.env.RB_BALANCE = '0';
const { c: base, units, report } = library.get();
const c = standardConfig({ ...base, structureSkins: report.structureSkins }, 2, 77, units);
const defs = ['enemy_10088_hlsnip_2', 'enemy_1002_nsabr', 'enemy_1006_shield', 'enemy_1011_wizard']
  .map((id) => units.find((d) => d.id === id));
defs.push(standardCard(units.find(d=>d.family==='1603')),units.find(d=>d.name==='士兵'));
assert.ok(defs.length === 6 && defs.every(Boolean));
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] });
const server = await startServer({ port: 0 });
try {
  for (const slot of [0]) {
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
        action:null,movingId:null,movingTier:null,valid:false,hover:null };
      const {updateSettings}=await import('/js/ui/settingsStore.js');
      updateSettings({skillFx:true,glowFx:true,officialFx:'full',rbAutoFx:false,rbFxQuality:'high'});
      for(const u of world.all)u.atk=0;
      function add(unit,side,x,y){
        world.spawn({ side, ownerId:side==='BLUE'?1:4, buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0}, spawns:[{unitId:unit.id,x,y}]});
        const u=world.all.at(-1);
        return Object.assign(u,{speed:0,cd:1000,hp:100000,maxHp:100000,def:0,res:0});
      }
      const h=add(defs[4],'BLUE',-4,0);
      for (const y of [-1,0,1]) add(defs[5],'RED',0,y);
      while (world.tick<70) world.stepTick();
      scene.look(-1,0,10);
      window.rb={scene,g,h,updateSettings};
      const draw=()=>{scene.draw(g,performance.now());requestAnimationFrame(draw)};
      draw();
    },{c,defs,slot});
    await page.waitForFunction(()=>window.rb.scene.scene.getObjectByName('city-deck') && window.rb.scene.bridge.renderer);
    const status=()=>page.evaluate(()=>{
      const b=window.rb.scene.bridge.fx;
      return {loops:b.kingdomFx?.loops?.size ?? 0,fill:b.kingdomFx?.tiles?.size ?? 0,
        particles:b.official.system.particles,effects:b.official.system.effects.length,
        dropped:b.official.system.dropped};
    });
    const ready=()=>page.waitForFunction(()=>{
      const loops=window.rb.scene.bridge.fx?.kingdomFx?.loops;
      return loops?.size===16 && [...loops.values()].every(h=>h.effect && h.key==='enemy_hlystp_skill01_range');
    },{},{timeout:20000});
    await ready().catch(async e=>{console.error(await status()); throw e});
    const snap=async name=>{await page.waitForTimeout(1000);console.log(name,await status());await page.screenshot({path:output+'/'+name+'.png'})};
    await snap('original');
    assert.equal((await status()).loops,16);
    await page.evaluate(()=>{const {g,h}=window.rb;h.hp=h.maxHp/2-1;g.world.stepTick()});
    await page.waitForFunction(()=>window.rb.scene.bridge.fx.official.system.effects.some(f=>f.handle.key==='enemy_hlystp_skill02_hit'),{},{timeout:8000});
    await page.screenshot({path:output+'/burst.png'});
    await page.evaluate(()=>window.rb.updateSettings({officialFx:'off'}));
    await snap('lite');
    assert.equal((await status()).fill,16);
    assert.equal((await status()).loops,0);
    await page.evaluate(()=>window.rb.updateSettings({skillFx:false}));
    await page.waitForFunction(()=>!window.rb.scene.bridge.fx.kingdomFx);
    await page.evaluate(()=>window.rb.updateSettings({skillFx:true,officialFx:'full'}));
    await ready();
    await page.evaluate(()=>{const {g}=window.rb;while(g.world.tick<194)g.world.stepTick()});
    await ready();
    await page.evaluate(()=>window.rb.g.world.stepTick());
    await page.waitForFunction(()=>window.rb.scene.bridge.fx.official.system.effects.some(f=>f.handle.key==='enemy_hlystp_skill01_end'),{},{timeout:8000});
    await snap('end');
    assert.equal((await status()).fill,0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
