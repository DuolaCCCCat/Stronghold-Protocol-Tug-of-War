import * as T from '/vendor/three.module.js';
import { t } from '/shared/i18n.js';
import { postAt } from '/shared/rb_threeLane.js';
import { commanderSeats, plotX } from './plotLayout.js';
import { PI, steel, gunmetal, recess, alloy, bevel, ink, white } from './CityGeometry.js';

const postColors = [0x58dec4, 0xf4b551];
// In solo play both cells in row 2 are active. The spare socket for the
// south sign is on the last row, so it cannot be mistaken for north's third.
function southPlate(p) {
  const solo = p.postCount === 3;
  return { x: solo ? plotX(p,7) : plotX(p,6,2), z:p.originY+(solo ? 3.51 : 1.51), w:solo ? .96 : 1.91 };
}

function assembly(g, p, local) {
  const { part, box, tile, rod, lit, line } = g;
  const { cx, cz, originY: top, rows, width } = p;
  if (p.standard) {
    for (const dir of [-1,1]) {
      g.armor(cx,cz+dir*(rows/2+.16),width,0,.034);
      g.armor(cx+dir*(width/2+.16),cz,rows,PI/2,.063);
    }
  }
  const team = p.flip ? 0xff7462 : 0x60cfff;
  // The maintenance island is carried by two beams on posts. Its cable trunk
  // descends from the facility side, well below the playable surface.
  box(recess,cx,-.42,cz-.24,width+.36,.78,rows+1.13);
  box(steel,cx,-.73,cz-.24,width+.5,.18,rows+1.25);
  for (const dir of [-1,1]) {
    const x = cx + dir*(width*.5+.154);
    box(gunmetal,x,-.097,cz-.21,.302,.224,rows+1.18);
    for (let j = -1; j < rows; j++) {
      const z = top+j+.5;
      box(steel,x,.022,z,.23,.056,.91);
      line(j === -1 ? white : bevel,x,z,.087,.49,.055,0,j === -1 ? lit : g.markings);
      for (const k of [-1,1]) line(recess,x,z+k*.371,.08,.06,.056);
    }
    const px = cx+dir*width*.332;
    box(steel,px,-3.52,cz,1.08,5.55,3.54);
    box(gunmetal,px,-1.09,cz,1.36,.53,4.27);
    for (const k of [-1,1]) rod(bevel,[px,-2.49,cz+k*1.55],[px-dir*2,-.84,cz+k*1.55],.115);
    box(gunmetal,cx,-.91,cz+dir*1.83,width+.3,.24,.42);
  }
  box(gunmetal,cx,-.08,top+rows+.119,width,.177,.244);
  // A raised, sloping nameboard sits behind the first rank. Cables enter
  // through the end caps. The front lip never covers a deployable tile.
  box(steel,cx,-.04,top-.435,width,.098,.846);
  if (local) {
    box(gunmetal,cx,.205,top-.647,width,.405,.405);
    box(steel,cx,.505,top-.767,width,.206,.185);
    const rim = width/2-.02;
    for (const dx of (p.front ? [-rim,rim] : [-rim,-3,3,rim])) box(steel,cx+dx,.366,top-.69,.063,.79,.24);
    for (const dx of [-rim,rim]) line(team,cx+dx,top-.69,.061,.161,.77,0,lit);
  } else {
    // Other players keep their board, but no interactive-looking signboard.
    for (let i = 0; i < width; i++) {
      const x = p.left+i+.5;
      box(gunmetal,x,.013,top-.431,.968,.03,.66);
      for (let k = -1; k <= 1; k++) line(steel,x,top-.431+k*.158,.79,.06,.031);
    }
  }
  for (let i = 0; i < width; i++) {
    const x = p.left+i+.5, z = top+rows;
    part(54,x,-.405,z+.164,[.97,1,.39]);
    box(i%3 ? steel : alloy,x,-.041,z+.125,.954,.113,.174);
    if (i%3 === 0) line(team,x,z+.135,.56,.055,.024,0,lit);
  }
  const facility = p.front ? cx+Math.sign(cx)*2.6 : plotX(p,-2,2);
  for (let j = 0; j < 3; j++) {
    const v = cz-1.1+j*1.07;
    const sign = p.flip ? 1 : -1;
    rod(j === 1 ? 0x86603a : steel,[facility,-1.18,v],[sign*21,-1.18,v],.198);
    rod(gunmetal,[sign*17.82,-1.18,v],[sign*18.08,-1.18,v],.26);
  }

  for (let i = -p.facilityCols; i < (p.front ? p.cols : 8); i++) for (let j = 0; j < rows; j++) {
    const x = plotX(p,i), z = top+j+.5;
    const station = i >= 6, use = postAt(p,i,j);
    if ((station && !use) || (p.standard && i < 0 && (j === 0 || j === rows-1))) {
      // Empty post socket is an actual recessed grille, never a false cell.
      box(recess,x,-.037,z,.959,.022,.941);
      for (let n = -3; n <= 3; n++) box(steel,x+n*.114,-.014,z,.068,.038,.822);
      continue;
    }
    const shade = i < 0 ? [.82,.88,.94] : station ?
      (j<2 ? [.49,1.3,1.1] : [1.69,1.08,.48]) :
      (i+j)%2 ? [1.24,1.33,1.45] : [1.19,1.28,1.4];
    tile(x,z,0,shade,[p.left,p.left+width,top,top+rows],494);
    for (const a of [-1,1]) for (const b of [-1,1]) {
      const c = i < 0 ? ink : station ? postColors[j>>1] : ink;
      const length = i < 0 || station ? .208 : .078;
      line(c,x+a*(.423-length/2),z+b*.423,length,.028,.006);
      line(c,x+a*.423,z+b*(.423-length/2),.028,length,.006);
    }
    if (p.standard && i < 0) {
      // Six flush reserve sockets, separated from the formation by a steel seam.
      // A tall platform would obscure the neighbouring row in this perspective.
      const dir = p.flip ? -1 : 1;
      line(bevel,x+dir*.495,z,.032,1,.009);
      line(recess,x,z,.744,.70,.005);
      for (let k = -2; k <= 2; k++) line(alloy,x+.128*k,z,.082,.58,.007,.11);
      line(0xffc87a,x,z+.418,.249,.041,.009,0,lit);
    } else if (i < 0) {
      line(gunmetal,x,z,.255,.04,.004);
      line(gunmetal,x,z,.04,.255,.004);
      if (j === 0 || j === 3) {
        line(ink,x,z+(j ? .376 : -.376),.52,.032,.007);
      }
    }
    if (station) {
      const color = postColors[j>>1];
      line(color,x,z,.26,.047,.007);
      line(color,x,z+(j<2 ? -.072 : .072),.105,.041,.007);
    }
  }
  if (p.front) {
    if (p.standard) {
      line(team,plotX(p,0,p.cols),top-.03,p.cols-.04,.056,.016,0,lit);
      line(bevel,plotX(p,-1),top-.03,.96,.056,.016,0,lit);
      // Match the launch sill. No lane arrows on the floor of the street.
      const nose = p.flip ? p.left-.15 : p.left+width+.15;
      for (let j = 0; j < rows; j++) {
        line(team,nose,top+j+.5,.089,.31,.059,0,lit);
        if (j === 3 || j === 4) line(white,nose,top+j+.5,.107,.121,.06,0,lit);
      }
    } else line(team,cx,top-.03,width-.04,.056,.016,0,lit);
    return;
  }
  const intake = southPlate(p);
  if (local) box(gunmetal,intake.x,.1,intake.z-.247,intake.w,.181,.15);
  for (const i of [-1,1]) {
    const x = cx+i*3;
    line(recess,x,cz,.055,4,.004);
    for (let j = 0; j < 4; j++) line(i === (p.flip ? -1 : 1) ? postColors[j>>1] : bevel,
      x,top+j+.5,.031,.82,.008);
  }
  line(team,cx,top-.03,5.96,.056,.016,0,lit);
}

// One atlas for every board. A standing plate over the air intake separates
// the two post rows without sacrificing a deployable cell.
export function workshops(root, plots) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256*plots.length;
  const ctx = canvas.getContext('2d');
  const xyz = [], uv = [], indices = [];
  function sign(x,z,w,h,v,offset,pixels,caption,accent,badge,intake = false) {
    const start = xyz.length/3, u = offset/1024, row = v*256 + 8;
    const header = !intake;
    const top = header ? .775 : .308, bottom = header ? .224 : .017;
    const depth = h * (header ? .39 : .5);
    xyz.push(x-w/2,top,z-depth,x-w/2,bottom,z+depth,x+w/2,bottom,z+depth,x+w/2,top,z-depth);
    const t0 = 1-row/canvas.height, t1 = 1-(row+112)/canvas.height, u1 = (offset+pixels)/1024;
    uv.push(u,t0,u,t1,u1,t1,u1,t0);
    indices.push(start,start+1,start+2,start,start+2,start+3);
    ctx.save();
    ctx.translate(offset,row);
    ctx.fillStyle = '#20252a';
    ctx.fillRect(0,0,pixels,112);
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 71px "Microsoft YaHei",sans-serif';
    if (badge) {
      ctx.fillRect(7,7,90,98);
      ctx.fillStyle = '#151b20';
      ctx.font = '900 90px Arial';
      ctx.fillText(badge,51,60,86);
      ctx.fillStyle = '#eee9dc';
      ctx.font = 'bold 70px "Microsoft YaHei",sans-serif';
      ctx.fillText(caption,pixels/2+24,57,pixels-225);
      ctx.fillStyle = accent;
      for (let i = 0; i < 4; i++) {
        const x = pixels-98+19*i;
        ctx.beginPath();
        ctx.moveTo(x,82); ctx.lineTo(x+25,31); ctx.lineTo(x+36,31); ctx.lineTo(x+11,82);
        ctx.fill();
      }
    } else {
      ctx.fillRect(4,5,6,102);
      ctx.fillRect(pixels-10,5,6,102);
      ctx.fillText(caption,pixels/2,57,pixels-36);
    }
    ctx.restore();
  }
  for (const [i,p] of plots.entries()) {
    const z = p.originY;
    sign(p.standard ? plotX(p,0,p.cols) : p.cx,z-.497,5.94,.71,i,0,736,t('主区'),
      p.flip ? '#ff8979' : '#86dcff',p.slot%3 ? 'B' : 'A');
    if (p.standard) sign(plotX(p,-1),z-.497,.94,.71,i,747,144,t('候补'),'#ffd090');
    if (p.front) continue;
    sign(plotX(p,-2,2),z-.497,1.94,.71,i,747,256,t('设施'),'#ffd090');
    sign(plotX(p,6,2),z-.497,1.94,.71,i+.5,0,256,t('北矿'),'#79f2d7');
    const intake = southPlate(p);
    sign(intake.x,intake.z,intake.w,.64,i+.5,268,256,t('南矿'),'#ffcc7c',null,true);
  }
  const atlas = new T.CanvasTexture(canvas);
  atlas.colorSpace = T.SRGBColorSpace;
  atlas.anisotropy = 4;
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  const signs = new T.Mesh(geo,new T.MeshBasicMaterial({ map:atlas }));
  signs.name = 'workshop-plates';
  root.add(signs);
}

function commandDeck(g, plots) {
  const { box, part, line, lit, parts } = g;
  const mid = plots[0].cz;
  box(recess,0,-.72,mid,5.28,1.05,6.64);
  for (const dir of [-1,1]) {
    box(gunmetal,dir*2.48,-2.8,mid,.39,5.54,6.7);
    g.armor(dir*2.67,mid,6.7,PI/2,-.056);
    g.armor(0,mid+dir*3.23,5.22,0,-.056);
    for (let i = -2; i <= 2; i++) {
      part(1,i,-.284,mid+dir*.32,[1,.91,.98],PI/2);
      part(54,i,-.29,mid+dir*2.93,[.98,1,.48]);
    }
    for (let j = 1; j <= 3; j++) part(1,0,-.292,mid+dir*j,[.96,1,.96]);
  }
  for (const { x,z,level,flip } of commanderSeats(plots)) {
    const accent = flip ? 0xc56663 : 0x62a8bd;
    box(gunmetal,x,-.13,z,2.19,.49,2.19);
    for (const side of [-1,1]) {
      for (const i of [-.5,.5]) {
        part(54,x+i,.025,z+side*1,[.99,.82,.43],side < 0 ? PI : 0);
        part(54,x+side*1,.025,z+i,[.99,.82,.43],side*PI/2);
      }
      box(steel,x+side*.98,.12,z,.12,.33,1.89);
    }
    if (parts?.[974]) {
      part(974,x,level-parts[974].extent[1],z, [1.86,1,1.86],flip ? PI : 0,[1.14,1.22,1.32]);
    } else box(steel,x,.22,z,1.86,.24,1.86);
    box(recess,x,.224,z+1.02,1.36,.11,.18);
    line(accent,x,z+1.02,1.04,.074,.281,0,lit);
    for (const k of [-1,1]) line(bevel,x+k*.61,z+1.02,.07,.074,.281);
  }
}

export function cityBlocks(g,plots,slot,{ half, end }) {
  const { part, box, rod, lit } = g;
  const pi2 = PI/2;
  box(0x262932,0,-7.1,0,250,.37,150);
  // Pipe racks terminate in the foot of the mine. Vertical risers and saddles
  // attach to beams, leaving an open view down between the street and platforms.
  function rack(a,b,z,y,depth) {
    for (let i = 0; i < depth; i++) {
      const v = z+(i-(depth-1)/2)*.47;
      rod(i%3 === 1 ? 0x85634e : 0x565760,[a,y,v],[b,y,v],.201,10);
      for (let x = a+.63; x < b-.16; x += 3.4) rod(gunmetal,[x,y,v],[x+.146,y,v],.238);
    }
    for (let x = a+.63; x < b-.16; x += 3.4) {
      box(steel,x,y-.37,z,.39,.32,depth*.47+.24);
      box(gunmetal,x,(y-7.37)/2,z,.31,6.63+y,.39);
    }
  }
  function block(id,x,z,top,scale,rotation = 0) {
    const q = g.parts?.[id];
    if (!q) return;
    const base = top-q.extent[1]*scale;
    if (base > -7) box(gunmetal,x,(base-7)/2,z,q.extent[0]*scale*.91,base+7,q.extent[2]*scale*.92,rotation);
    part(id,x,base,z,scale,rotation,top > 1.8 ? [1.55,1.59,1.66] : 0xffffff);
  }
  function exchanger(cx,z,y,count,rotation = 0) {
    const cs = Math.cos(rotation), sn = Math.sin(rotation);
    box(gunmetal,cx,(y-7)/2,z,count+.19,y+7,1.24,rotation);
    box(steel,cx,y-.1,z,count+.28,.21,1.39,rotation);
    for (let i = 0; i < count; i++) {
      const d = i-(count-1)/2;
      part(9,cx+cs*d,y,z+sn*d,[.976,.96,1],rotation);
      box(i%4 === 2 ? 0xb8dce9 : alloy,cx+cs*d-sn*.662,y+.01,z+sn*d+cs*.662,.73,.025,.052,rotation,lit);
    }
  }
  // The rear roofs carry extractor banks on intact buildings only.
  // The two warning lamps share a rail with the roof access grilles.
  function roof(x,z,top,dir) {
    box(steel,x,top+.025,z,2.75,.072,1.37);
    for (let i = -1; i <= 1; i++) part(9,x+.87*i,top+.054,z,[.85,.84,1.21],dir);
    for (const dx of [-1.18,1.18]) {
      box(gunmetal,x+dx,top+.17,z+.592,.255,.36,.178);
      box(0xff8348,x+dx,top+.375,z+.592,.16,.064,.133,0,lit);
    }
  }
  const front = plots.some((p) => p.front);
  const standard = plots.some((p) => p.standard);
  for (const p of plots) assembly(g,p,p.slot === slot);
  if (standard) {
    commandDeck(g,plots);
    // Frontage follows the curb. Recesses between the tall blocks expose
    // the pipe racks, and keep the cast shadow broken around the reactor.
    const curb = -half;
    block(509,0,curb-3.36,2.28,1.55);
    roof(0,curb-3.36,2.28,0);
    for (const side of [-1,1]) {
      const turn = side > 0 ? PI : 0;
      const tower = side < 0 ? 5.39 : 4.16;
      block(490,side*4.64,curb-2.28,tower,1.56);
      roof(side*4.64,curb-2.28,tower,turn);
      block(535,side*8.29,curb-2.07,side < 0 ? 3.64 : 4.46,1.39,turn);
      block(509,side*12.73,curb-2.34,2.34,1.47);
      block(490,side*17.8,curb-2.65,side > 0 ? 5.4 : 4.82,1.62);
      roof(side*17.8,curb-2.65,side > 0 ? 5.4 : 4.82,0);
      block(568,side*23.14,curb-2.48,2.08,1.45,pi2);
      block(535,side*27.96,curb-2.21,4.16,1.44,turn);
      for (const dx of [2.02,15.68,20.63]) {
        part(143,side*dx,-1.97,curb-2.19,[.88,2.37,.72],turn);
      }
      for (const dx of [6.67,9.78,25.92]) {
        const x = side*dx, z = curb-1.28;
        box(steel,x,-1.97,z,.8,3.88,.84);
        part(590,x,-.03,z,1.21);
        part(504,x,1.07,z,1.49);
      }
      block(490,side*(end+3.29),-3.92,5.18,1.56,pi2);
      block(509,side*(end+2.52),.83,2.7,1.35,pi2);
      roof(side*(end+3.29),-3.92,5.18,0);
    }
  }
  if (front) {
    // Stationary heat exchangers replace the two mine shafts. The low
    // transfer pipes connect to the existing network below the road.
    for (const ns of [-1,1]) {
      rack(-25,25,ns*11.9,-2.15,3);
      if (!standard || ns < 0) {
        box(gunmetal,0,-2.6,ns*9.35,5.28,2.98,4.9);
        exchanger(0,ns*9.4,-1.12,5,ns < 0 ? 0 : PI);
      }
      for (const side of [-1,1]) {
        if (!standard || ns < 0) {
          block(509,side*(standard ? 10.37 : 3.91),ns*12.75,standard ? 3.71 : -1.05,1.28);
          block(568,side*(standard ? 14.05 : 8.36),ns*13.59,standard ? 2.18 : -1.29,1.24);
          block(490,side*(standard ? 17.6 : 13.56),ns*13.92,standard ? 4.65 : ns < 0 ? .94 : -.88,1.3);
          if (!standard) block(509,side*16.64,ns*7.03,-1.21,.83);
        } else {
          block(490,side*18.98,ns*13.92,-.88,1.3);
        }
        block(535,side*21.72,ns*13.34,-.63,1.22);
        if (!standard) block(568,side*26.66,ns*2.16,-1.04,1.39);
        if (!standard) block(509,side*27.21,ns*6.83,-.42,1.31);
      }
    }
  }
  for (const ns of [-1,1]) {
    for (const side of [-1,1]) {
      const back = ns < 0;
      const mirror = side > 0 ? PI : 0;
      rack(side<0 ? -26 : 3.83,side<0 ? -3.83 : 26,ns*8.2,-3.02,4);
      rack(side<0 ? -30 : 4,side<0 ? -4 : 30,ns*16.02,-2.9,3);
      for (let i = 0; i < 3; i++) {
        const x = side*(3.58+i*.46);
        rod(i === 1 ? alloy : steel,[x,-2.45,ns*3.9],[x,-2.45,ns*12.2],.18);
        for (const z of [6.07,9.45]) rod(recess,[x,-2.45,ns*z],[x,-2.45,ns*(z+.17)],.241);
      }
      box(steel,side*5.76,-2.56,ns*7.47,1.55,2.79,2.6);
      if (!standard || !back) part(143,side*5.77,-1.21,ns*7.45,[1.07,.51,.75],mirror);
      if (back) exchanger(side*6.22,-10.38,-1.31,2);
      else part(35,side*5.66,-2.38,10.04,.87,mirror);
      // A disused pad is occupied by a substation, never an empty playable grid.
      if (!standard && !plots.some((p) => p.cx*side>0 && p.cz*ns>0)) {
        block(568,side*14.65,ns*7.4,-.89,1.38,pi2);
        exchanger(side*11.6,ns*6.12,-1.72,6);
        block(535,side*8.74,ns*8.15,-.57,1.19);
      }
      // Keep the outer junction clear of raised inspection panels.
      if (standard) {
        if (!back) block(509,side*23,8.6,-.92,1.2);
      } else if (side === ns) {
        block(535,side*21.89,ns*8.52,-.94,.89,mirror);
      } else {
        block(490,side*20.09,ns*6.8,-.17,1.25,mirror);
        block(568,side*22.74,ns*6.57,-.65,.89);
      }
      block(509,side*20.1,ns*9.12,-1.32,1.17,mirror);
      // At the narrowest point leave room for the entire third step, not
      // just the walking surface. Keep the wreck below the sight line.
      if (side === ns) block(535,side*23.48,ns*6.21,-.54,.73,mirror);
      part(627,side*23.16,-1.96,ns*8.74,.81,mirror+.36);
      box(steel,side*18.97,-2.35,ns*8.34,1.13,3.22,1.05);
      part(590,side*18.97,standard ? -1.42 : -.74,ns*8.34,.73);
      part(504,side*18.97,standard ? -2.13 : -.11,ns*8.34,1.37);
      // Power substations and deep towers beyond the two long bridge spans.
      exchanger(side*12.6,ns*16.94,back ? -1.5 : -1.97,6,back ? 0 : PI);
      block(509,side*6.93,ns*17.41,back ? .22 : -.73,1.44);
      block(490,side*19.25,ns*17.3,back ? .91 : -.85,1.4,mirror);
      const damaged = side === ns;
      if (damaged) block(535,side*24.7,ns*16.77,back ? 2.8 : -.4,1.44,mirror);
      else {
        const top = back ? 1.64 : -.74;
        block(490,side*24.9,ns*17.12,top,1.36);
        roof(side*24.9,ns*17.12,top,mirror);
      }
      part(15,side*22.6,-2.35,ns*15.95,1.06,mirror);
      block(568,side*28.68,ns*13.13,back ? -.73 : -.4,1.3);
      block(490,side*30.98,ns*9.54,back ? 1.76 : -.62,1.35,pi2);
      if (!standard) part(12,side*32.19,back ? -5.93 : -7.37,ns*6.1,1.06,mirror);
      // A low utility run connects the power plant with both end stations
      // in the trench. The cooling header occupies the middle of the line.
      rack(side < 0 ? -35 : 2.51,side < 0 ? -2.51 : 35,ns*19.42,-2.66,3);
      for (let j = 0; j < 8; j++) {
        const x = side*(1.87+j*4.41), z = ns*(21.4+(j%3)*1.35);
        const top = (back ? 3.78 : -1.52) - 1.35*((j*3+2)%4);
        const shape = [490,535,509,568][(j+(damaged ? 0 : 2))%4];
        block(shape,x,z,top,1.65,j%2 ? pi2 : mirror);
        if (shape === 490) roof(x,z,top,mirror);
        block(509,x+side*1.11,z+ns*4,top+1.3,1.49);
        const rimX = side*(35.36+1.31*(j%2)), rimZ = ns*(1.97+j*3.74);
        const ruin = damaged && j%3 === 0;
        block(ruin ? 535 : j%2 ? 568 : 490,rimX,rimZ,back ? j%3-.31 : -1.05,1.32,j%2 ? pi2 : mirror);
        if (!ruin && j%4 === 0) roof(rimX,rimZ,back ? j%3-.31 : -1.05,mirror);
        // Deep façade continues past the widest camera at either loading bay.
        const depth = 3.68+.91*((j+(ns === side ? 1 : 0))%4);
        box(0x20232b,side*48.3,-5.56,rimZ,16,2.81,3.72);
        block(j%2 ? 509 : 490,side*42.52,rimZ,depth-6.8,1.48,mirror);
        block(j%3 ? 568 : 535,side*(46.7+.6*(j%2)),rimZ,depth-6.65,1.43,pi2);
      }
    }
    box(steel,0,-4.67,ns*19.26,5.24,4.96,1.62);
    for (const dx of [-1,1]) {
      box(gunmetal,dx*2.52,-1.51,ns*19.19,.47,1.75,1.75);
      box(0xffae57,dx*2.52,-.612,ns*19.19,.22,.054,.91,0,lit);
    }
  }
  // Distribution cabinets and columns behind each end of the loading yard.
  for (const side of [-1,1]) {
    rack(side < 0 ? -36 : 32,side < 0 ? -32 : 36,0,-2.13,8);
    for (let j = 0; j < 3; j++) part(143,side*33.3,-1.83,(j-1)*2.1,[1.72,.94,.54],side<0 ? 0 : PI);
    for (const dx of [-.43,.43]) {
      const x = side*(39.24+dx);
      rod(dx>0 ? 0x775944 : steel,[x,-2.35,-26],[x,-2.35,26],.39,12);
      for (let i = -5; i <= 5; i++) {
        rod(gunmetal,[x,-2.35,i*5],[x,-2.35,i*5+.25],.46);
        box(steel,x,-4.84,i*5,.816,4.21,.37);
      }
    }
    for (let i = 0; i < 13; i++) {
      const x = side*(3+i*3.67);
      box(0x373944,x,-2.91,-29,3.64,8+Math.cos(i*2.44)*3,4.38);
      box(0x23252a,x,-4.42,29,3.64,4.6,4.38);
    }
  }
}
