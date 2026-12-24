import {startServer} from '../server/index.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
process.env.RB_BALANCE = '0';
// Test process only. The real 14999 → 15000 transition is covered by
// standardCommands.test.js. Shorten the timer for the browser smoke test.
const finale=process.argv.includes('--finale');
if (finale) {
  const start=WaveSyncHost.prototype.start;
  WaveSyncHost.prototype.start=function(...args) {
    start.apply(this,args);
    if (!this.c.lanes?.standard) return;
    this.c.finale.warningSec=50;
    this.c.finale.startSec=65;
    this.warningTick=500;
    this.c.lanes.stop=this.finalTick=650;
    this.c.lanes.limit=1850;
  };
}
const calibration=process.argv.includes('--calibration');
if (calibration || process.argv.includes('--leader=kalts2')) {
  const start=WaveSyncHost.prototype.start;
  WaveSyncHost.prototype.start=function(...args) {
    this.seed=5; // A real, eligible tier I ranged opener in the test room.
    start.apply(this,args);
  };
}
const app=await startServer({port:0});
const b=await chromium.launch({headless:true,executablePath:process.env.RB_BROWSER,args:['--enable-unsafe-swiftshader']});
const leader=process.argv.find(a=>a.startsWith('--leader='))?.slice(9) ?? 'faust';
const second=process.argv.includes('--second');
const tapRelay=process.argv.includes('--tap-relay');
const p=await b.newPage({locale:'zh-CN',hasTouch:tapRelay,viewport:second?{width:1366,height:768}:{width:1440,height:900}});
const errors=[];
const red=process.argv.includes('--red');
let last, map, logCount=0;
const packets=[];
const commands=[];
p.on('websocket',ws=>ws.on('framereceived',({payload})=>{
  const m=JSON.parse(payload);
  if(m.c?.map) map=m.c.map;
  if(m.type===M.S2C_RECONNECT_REPLAY_LOG) logCount++;
  if(m.type===M.S2C_WAVE_SPAWN_PACKET) packets.push(m);
  if(m.type===M.S2C_COMMAND) commands.push(m);
  if(m.type===M.S2C_ERROR) errors.push(m.message);
  if(m.self?.plotUnits)last=m.self;
}));
p.setDefaultTimeout(10000);
p.on('pageerror',e=>{if(errors.length<3) console.log('ERROR',e.stack?.slice(0,560)); errors.push(e.message)});
p.on('response',r=>{if(r.status()>=400) console.log(r.status(),r.url().slice(0,92))});
p.on('console',e=>{if(e.type()==='error') console.log(e.text().slice(0,158),e.location().url.slice(0,150))});
const snap=async name=>{await p.waitForTimeout(800);await p.screenshot({path:'.cache/standard-'+(leader==='faust'?'':leader+'-')+(red?'red-':'')+(second?'b-':'')+name+'.png',timeout:10000})};
await p.addInitScript(()=>{localStorage.setItem('rbProfileInitialized','1');localStorage.setItem('rbName','Prototype')});
try {
  await p.goto('http://127.0.0.1:'+app.port+'/');
  await p.locator('.rb-modes [data-mode=standard]').click();
  await p.locator('[data-testid=alliance-create]').click();
  await p.locator('.rb-mode-summary[data-mode=standard]').waitFor();
  if(red||second){
    await p.locator('.rb-room-slot.'+(red?'RED':'BLUE')).nth(Number(second)).getByText('换至此席').click();
    await p.waitForTimeout(500);
  }
  await p.locator('.rb-fill').click();
  await snap('room');
  await p.locator('.rb-room-foot .rb-btn-primary').click();
  await p.locator('.rb-briefing').waitFor();
  await p.locator('[data-page="0"]').click();
  assert.equal(await p.locator('.bf-row button').count(),18);
  await snap('pool');
  await p.locator('[data-page="1"]').click();
  assert.equal(await p.locator('.bf-row button').count(),13);
  await snap('pool-upper');
  await p.locator('.bf-skip').click();
  await p.locator('[data-commander]').first().waitFor();
  assert.equal(await p.locator('[data-commander]').count(),8);
  assert.equal(await p.locator('.bf-detail,.bf-lock').count(),0);
  await snap('gallery');
  await p.locator('[data-commander="'+leader+'"]').click();
  await p.locator('.bf-head button').click();
  await p.locator('.bf-review').waitFor();
  assert.equal(await p.locator('.bf-review .bf-skip').count(), 0);
  await p.locator('.bf-head button').click();
  await snap('commanders');
  assert.ok(await p.locator('[data-commander="'+leader+'"] img').first().evaluate(img=>img.naturalWidth>0));
  await p.locator('.bf-lock').click();
  await p.locator('.bf-vs').waitFor();
  await snap('versus');
  await p.locator('.standardCards').waitFor();
  assert.equal(await p.locator('.commanderOrder').count(),2);
  await p.waitForTimeout(1800);
  assert.ok(await p.locator('.rb-command-pod').evaluate(pod=>{
    const edge=pod.getBoundingClientRect().right;
    return [...pod.querySelectorAll('header,.sp-track,button')].every(el=>el.getBoundingClientRect().right<=edge+1);
  }));
  await snap('match');
  console.log((await p.locator('body').innerText()).slice(0,400));
  await p.keyboard.press('Space');
  await snap('home');
  const card = last.plotUnits.find(u=>u.col===2);
  const id = card.id;
  const [start,bench,finish] = await p.evaluate(async ({map,card,slot})=>{
    const {cameraFrame,TILT_Y,TILT_Z,FIELD_FOV,layoutPlots,plotX}=await import('/rb/plotLayout.js');
    const plot=layoutPlots(map.plot)[slot], w=innerWidth, h=innerHeight;
    const rect=selector=>document.querySelector('.hud '+selector)?.getBoundingClientRect();
    const insets={
      top:Math.max(rect('.top').bottom,rect('.hints')?.bottom||0,rect('.laneLine')?.bottom||0),
      bottom:h-(rect('.dock-guide')||rect('.bottom')).top,
      side:Math.max(rect('.rb-team.blue')?.right||0,w-(rect('.rb-team.red')?.left??w))
    };
    const f=cameraFrame(map,w,h,plot.cx,plot.cz,16,false,FIELD_FOV,insets,true);
    return [[card.col,card.row],[-1,4],[card.col,6]].map(([col,row])=>{
      const z=plot.originY+row+.5-f.z;
      const scale=h/(f.height-2*Math.tan(Math.PI*FIELD_FOV/360)*TILT_Z*z);
      return [w/2+(plotX(plot,col)-f.x)*scale,h/2+TILT_Y*z*scale];
    });
  },{map,card,slot:last.slot});
  const drag=async(x,y,rx,ry,name)=>{
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(rx,ry,{steps:8});
   if(name)await snap(name);
   await p.mouse.up();await p.waitForTimeout(450);
   console.log(last.slot,last.plotUnits.map(u=>[u.id,u.col,u.row]));
  };
  assert.equal(last.slot,(red?3:0)+Number(second));
  await drag(...start,...finish,'drag');
  assert.equal(last.plotUnits.find(u=>u.id===id).row,6);
  const checkPriority=process.argv.includes('--priority');
  const prioritySwitch=async () => {
    await p.getByRole('button',{name:'菜单',exact:true}).click();
    await p.getByRole('button',{name:'设置',exact:true}).last().click();
    await p.locator('[data-settings-tab=graphics]').click();
    return p.getByRole('switch',{name:'备战区优先攻击范围'});
  };
  if (checkPriority) {
    await p.mouse.click(...finish);
    await snap('priority-on');
    const detail=await p.locator('.detailArea .readout').boundingBox();
    assert.ok(detail);
    const right=detail.x+detail.width;
    assert.ok(red ? detail.x>finish[0] || right<finish[0]-60 :
      right<finish[0] || detail.x>finish[0]+60, 'detail overlaps the priority area');
    await p.getByRole('button',{name:'收起详情'}).click();
    const toggle=await prioritySwitch();
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    await toggle.click();
    await p.keyboard.press('Escape');
    await p.locator('.settings-modal').waitFor({state:'hidden'});
    await p.mouse.click(...finish);
    await snap('priority-off');
  }
  await drag(...finish,...bench);
  assert.equal(last.plotUnits.find(u=>u.id===id).col,-1);
  await drag(...bench,...start);
  assert.equal(last.plotUnits.find(u=>u.id===id).col,2);
  await p.reload({waitUntil:'domcontentloaded'});
  await p.locator('.standardCards').waitFor();
  await snap('reconnect');
  assert.equal(logCount,2);
  assert.equal(last.plotUnits.find(u=>u.id===id).row,card.row);
  console.log('recovered',await p.locator('.standardRoster').innerText());
  if (checkPriority) {
    const toggle=await prioritySwitch();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.click();
    await p.keyboard.press('Escape');
    await p.locator('.settings-modal').waitFor({state:'hidden'});
  }
  if (leader==='kalts2' || leader==='glady') {
    await p.keyboard.press('Space');
    const relay=leader==='kalts2', action=relay?'relay':'hook';
    await p.locator('[data-order='+action+']:enabled').waitFor({timeout:56000});
    // Target a live group and verify the real command packet, including a clipped swipe.
    // Only the test page records a frame, it never changes simulation state.
    await p.evaluate(async () => {
      const {RbScene3D}=await import('/rb/RbScene3D.js');
      const draw=RbScene3D.prototype.draw;
      window.relayCandidates=(await import('/sim_rb/commanderEffects.js')).relayCandidates;
      RbScene3D.prototype.draw=function(game,...args){
        const result=draw.call(this,game,...args);
        window.frameForTest={game,scene:this};
        for (const cast of game.world.commands ?? []) {
          if (cast.slot === game.slot && cast.action === 'relay' && cast.actualHits)
            window.relayHits=cast.actualHits;
        }
        return result;
      };
    });
    await p.waitForFunction(relay=>{
      const g=window.frameForTest?.game;
      if (!g) return false;
      const { relayCandidates } = window;
      return g.world.all.some(u=>u.side===g.self.side && u.cardId!=null && u.hp>0 && Math.abs(u.x)<9 &&
        Math.abs(u.y)<4.6 && (!relay || relayCandidates(g.world,g.self,u,1.5).length));
    },relay,{timeout:58000});
    await p.locator('[data-order='+action+']').click();
    const [from,to]=await p.evaluate(async relay=>{
      const { Vector3 }=await import('/vendor/three.module.js');
      const {game:g,scene}=window.frameForTest;
      const { relayCandidates }=await import('/sim_rb/commanderEffects.js');
      const u=g.world.all.find(v=>v.side===g.self.side && v.cardId!=null && v.hp>0 && Math.abs(v.x)<10 &&
        Math.abs(v.y)<4.6 && (!relay || relayCandidates(g.world,g.self,v,1.5).length));
      const dir=g.self.side==='BLUE'?1:-1;
      // Predict a moving unit over the 19-tick cast. Record the preview
      // without deliberately holding the fixed source for another second.
      const x=relay?u.x+(u.x-u.prevX||0)*22:0, y=u.y+(u.y-u.prevY||0)*22;
      const project=(x,y)=>{
        const v=new Vector3(x,0,y).project(scene.camera);
        return [(v.x+1)*innerWidth/2,(1-v.y)*innerHeight/2];
      };
      return [project(x,y),project(x-dir*6,y)];
    },relay);
    if (relay && tapRelay) {
      await p.touchscreen.tap(...from);
      await p.locator('.order-hint').filter({hasText:/3\.5/}).waitFor();
      await p.touchscreen.tap(...to);
    } else if (relay) {
      await p.mouse.move(...from);
      await p.mouse.down();
      await p.locator('.order-hint').filter({hasText:/3\.5/}).waitFor();
      await p.mouse.move(...to);
      await p.mouse.up();
      await p.screenshot({path:'.cache/standard-kalts2-destination.png'});
    } else await p.mouse.click(...from);
    await p.locator('[data-order='+action+']:disabled').waitFor({timeout:3500});
    await snap('cast');
    if (relay) {
      await p.waitForFunction(() => window.relayHits != null, undefined, { timeout:6500 });
      assert.ok(await p.evaluate(() => window.relayHits.length > 0), 'relay missed predicted group');
      console.log('relay hits', await p.evaluate(() => window.relayHits));
    } else await p.waitForTimeout(2400);
    assert.ok(commands.some(c=>c.slot===last.slot && c.action===action &&
      (!relay || c.to && !c.ids && !('sourceTick' in c) && Math.abs(Math.hypot(c.to.x-c.x,c.to.y-c.y)-3.5)<1e-6)));
  }
  if (leader==='doctor') {
    await p.keyboard.press('Space');
    await p.locator('[data-order=focus]:enabled').waitFor({timeout:25000});
    await p.locator('[data-order=focus]').click();
    await p.mouse.move(690,310);
    await snap('focus');
    await p.mouse.click(690,310);
    await p.locator('[data-order=focus]:disabled').waitFor({timeout:3000});
    assert.ok(commands.some(c=>c.slot===last.slot && c.action==='focus'));
    await p.locator('[data-order=deploy]:enabled').waitFor({timeout:115000});
    await p.locator('[data-order=deploy]').click();
    await p.mouse.click(880,300);
    await p.waitForTimeout(2100);
    await snap('deploy');
    assert.ok(commands.some(c=>c.slot===last.slot && c.action==='deploy'));
  }
  if (calibration) {
    await p.keyboard.press('Space');
    await p.locator('[data-order=aim]:enabled').waitFor({timeout:44000});
    await p.locator('[data-order=aim]').click();
    await p.mouse.click(...start);
    await p.locator('[data-order=aim]').filter({hasText:'×2'}).waitFor({timeout:4500});
    assert.equal(last.calibration?.id,card.id);
    await snap('calibration');
    await p.mouse.click(...start);
    await p.locator('.detail').filter({hasText:'射程校准'}).waitFor();
    const body = await p.locator('.detail').innerText();
    assert.match(body,/射程 3\.56/);
    await snap('calibration-detail');
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>/00:5[6-9]|01:0[0-5]/.test(document.body.innerText),undefined,{timeout:38000});
    const spawn = packets.find(m=>m.spawnTick===550)?.seats.find(s=>s.slot===last.slot);
    assert.ok(spawn?.spawns.some(s=>s.cardId===id && s.calibrated));
    await snap('calibration-deployed');
  }
  if (process.argv.includes('--wave')) {
   await p.locator('[data-order=arrow]:enabled').waitFor({timeout:20000});
   const aim=p.locator('[data-order=arrow]');
   const box=await aim.boundingBox();
   const {width,height}=p.viewportSize();
   await p.keyboard.press('Space');
   await p.waitForTimeout(700);
   await p.mouse.move(box.x+box.width/2,box.y+box.height/2);
   await p.mouse.down();
   await p.mouse.move(width/2,height*.30,{steps:5});
   await snap('arrow-aim');
   await p.mouse.up();
   await p.locator('[data-order=arrow]:disabled').waitFor({timeout:3000});
   await snap('arrow');
   await p.waitForFunction(()=>/00:2[6-9]/.test(document.body.innerText),undefined,{timeout:36500});
   await snap('spawn');
   await p.waitForFunction(()=>/00:4[0-7]/.test(document.body.innerText),undefined,{timeout:24500});
   await snap('contact');
    await p.waitForFunction(()=>/00:5[6-9]|01:0[0-4]/.test(document.body.innerText),undefined,{timeout:24000});
    await snap('second');
    assert.deepEqual(packets.map(m=>m.spawnTick),[250,550]);
    for (const m of packets) assert.equal(m.seats.length,4);
  }
  if (finale) {
    await p.locator('.finalScore').waitFor({timeout:80000});
    assert.equal(await p.locator('.commanderOrder').count(),0);
    await snap('finale');
    console.log('finale',await p.locator('.finalScore').innerText());
  }
  assert.equal(errors.length,0);
} catch(e){console.log((await p.locator('body').innerText()).slice(0,500));await snap('error');throw e}finally{await b.close();await app.close()}
