// node --import ./tools/audit-three-lane-loss.mjs tools/audit-three-lane.mjs 77 live live 2
// Read the existing credit resolved by recordLoss. No disk changes or writes to simulation objects.
import {registerHooks} from 'node:module';
globalThis.auditLoss=()=>{};
registerHooks({load(url,context,nextLoad){
  const mod=nextLoad(url,context);
  if(!url.endsWith('/server/sim_rb/combatStats.js'))return mod;
  const text=mod.source.toString(), marker='if (target.golem && target.siegeStats) {';
  if(text.split(marker).length!==2)throw Error('Review combatStats.recordLoss before tracing');
  return {...mod,source:text.replace(marker,'globalThis.auditLoss(target, credit, lost);\n  '+marker)};
}});
