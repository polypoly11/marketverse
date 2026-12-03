// Dolphin raid V2: wide formation, charging/telegraph, projectile trails and impacts.
// Visual only: HP, targeting and damage remain server authoritative.
export function createDolphinClient({THREE, scene, sceneEl, removeShot}) {
  const units = new Map();
  const projectiles = [];
  const bursts = [];
  const hitImpacts = [];
  const damageNumbers = [];
  let audioContext = null;
  const sphere = new THREE.SphereGeometry(1, 16, 10);
  const ringGeometry = new THREE.TorusGeometry(1, .065, 6, 32);
  const colors = [0x40ddf7, 0x8ea7ff, 0x5cf5d0];
  const bodyMat = new THREE.MeshStandardMaterial({color:0x398fb8,roughness:.46,metalness:.08});
  const bellyMat = new THREE.MeshStandardMaterial({color:0xc9eff8,roughness:.6});
  const eyeMat = new THREE.MeshBasicMaterial({color:0x0b2941});
  const finMat = new THREE.MeshStandardMaterial({color:0x267fa7,roughness:.5,side:THREE.DoubleSide});
  const whiteMat = new THREE.MeshBasicMaterial({color:0xffffff});
  const unitVector = new THREE.Vector3(0,1,0);
  const scratch = new THREE.Vector3();
  const projected = new THREE.Vector3();
  // 모바일에서도 현재 HP / 최대 HP를 항상 표시하되 작은 크기를 유지한다.
  const mobileHpMedia = window.matchMedia('(max-width: 980px), (pointer: coarse)');
  const isMobileHp = () => mobileHpMedia.matches;
  const hpMax = 500;

  function refreshHp(u) {
    const mobile = isMobileHp();
    const ratio = Math.max(0, Math.min(1, u.value / hpMax));
    const fill = u.hp.querySelector('.dolphin-hp-fill');
    const count = u.hp.querySelector('.dolphin-hp-count');
    u.hp.style.width = mobile ? '94px' : '116px';
    u.hp.style.padding = mobile ? '3px 5px' : '5px 7px';
    u.hp.style.borderRadius = mobile ? '7px' : '8px';
    u.hp.style.background = mobile ? 'rgba(8,22,34,.80)' : 'rgba(7,24,40,.86)';
    u.hp.style.borderColor = mobile ? 'rgba(157,206,220,.45)' : 'rgba(89,204,233,.65)';
    u.hp.style.boxShadow = mobile ? 'none' : '0 1px 6px rgba(0,0,0,.24)';
    count.textContent = `${Math.round(u.value)} / ${hpMax}`;
    count.style.display = 'inline';
    count.style.fontSize = mobile ? '10px' : '10px';
    fill.style.width = `${ratio * 100}%`;
    fill.style.background = ratio > .5 ? '#68d8c9' : ratio > .25 ? '#e6bc67' : '#e47d82';
    u.hp.querySelector('.dolphin-hp-track').style.height = mobile ? '4px' : '5px';
  }

  function orb(parent, material, x, y, z, sx, sy, sz) {
    const mesh = new THREE.Mesh(sphere, material);
    mesh.position.set(x,y,z);
    mesh.scale.set(sx,sy,sz);
    parent.add(mesh);
    return mesh;
  }
  function makeFin(parent, points) {
    const shape = new THREE.Shape();
    shape.moveTo(...points[0]);
    for(const p of points.slice(1)) shape.lineTo(...p);
    shape.closePath();
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape),finMat);
    parent.add(mesh);
    return mesh;
  }
  function glowMaterial(color, opacity=1) {
    return new THREE.MeshBasicMaterial({
      color, transparent:true, opacity,
      blending:THREE.AdditiveBlending,
      depthWrite:false, side:THREE.DoubleSide
    });
  }
  function ring(color, radius, opacity, horizontal=false) {
    const mesh = new THREE.Mesh(ringGeometry,glowMaterial(color,opacity));
    mesh.scale.setScalar(radius);
    if(horizontal) mesh.rotation.x=-Math.PI/2;
    return mesh;
  }
  function make(id) {
    const index = Math.max(0, Math.min(2, Number(id.split('-').pop())-1 || 0));
    const accent = colors[index];
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    // 피격 순간에만 표시하는 밝은 몸통 플래시. 고래/다른 돌고래 재질은 변경하지 않는다.
    const hitFlash = orb(body, glowMaterial(0xe8ffff, .22), 0, 0, 0, .82, .37, .37);
    hitFlash.visible = false;
    orb(body,bodyMat,0,0,0,.78,.34,.34);
    orb(body,bodyMat,.67,-.06,0,.42,.17,.21);
    orb(body,bellyMat,.2,-.20,0,.56,.12,.26);
    for(const side of [-1,1]) {
      orb(body,whiteMat,.46,.13,side*.28,.081,.081,.037);
      orb(body,eyeMat,.49,.13,side*.314,.044,.05,.025);
    }
    makeFin(body,[[-.28,.25],[-.06,.67],[.22,.26]]);
    const tail = makeFin(body,[[-.66,-.04],[-1.24,.23],[-1.08,-.08],[-1.24,-.39]]);
    const nearFin=makeFin(body,[[-.15,-.09],[-.47,-.46],[.26,-.2]]);
    nearFin.position.z=.3;
    const farFin=nearFin.clone();farFin.position.z=-.3;body.add(farFin);
    // Three distinct accent bands make the three dolphins visually distinguishable.
    const aura=ring(accent,.56,.32,true);
    aura.position.y=-.43;
    root.add(aura);
    const mouth = new THREE.Group();
    mouth.position.set(.93,-.02,0);
    body.add(mouth);
    const charge=orb(mouth,glowMaterial(accent,.85),0,0,0,.12,.12,.12);
    charge.visible=false;
    const chargeRing=ring(accent,.22,.85);
    chargeRing.visible=false;
    mouth.add(chargeRing);
    const hp=document.createElement('div');
    hp.style.cssText='position:absolute;z-index:35;transform:translate(-50%,-100%);pointer-events:none;color:#e8f6fa;border:1px solid rgba(89,204,233,.65);box-sizing:border-box;display:none;font:600 10px Arial,sans-serif;white-space:nowrap;text-align:center;';
    hp.innerHTML = '<div style="display:flex;justify-content:center;align-items:center;gap:4px;margin-bottom:3px;line-height:1"><span class="dolphin-hp-count"></span></div><div class="dolphin-hp-track" style="width:100%;background:rgba(170,205,214,.22);height:5px;border-radius:5px;overflow:hidden"><div class="dolphin-hp-fill" style="height:100%;width:100%;border-radius:5px;transition:width .12s linear"></div></div>';
    sceneEl.appendChild(hp);
    scene.add(root);
    const obj={id,index,accent,root,body,tail,aura,mouth,charge,chargeRing,hp,hitFlash,
      x:0,z:0,value:500,initialized:false,warning:null,hitUntil:0,hitStarted:0,hitSide:1};
    units.set(id,obj);
    return obj;
  }
  function dispose(id) {
    const u=units.get(id);if(!u)return;
    clearWarning(u);
    scene.remove(u.root);
    u.root.traverse(o=>{
      // Shared primitive geometries/materials intentionally remain allocated.
      if(o.material && o.material!==bodyMat && o.material!==bellyMat &&
         o.material!==eyeMat && o.material!==whiteMat && o.material!==finMat){
        o.material.dispose();
      }
    });
    u.hp.remove();
    units.delete(id);
  }
  function applyState(m) {
    const present=new Set();
    for(const data of m.units||[]){
      if(!data || typeof data.id!=='string')continue;
      present.add(data.id);
      const u=units.get(data.id)||make(data.id);
      u.x=Number(data.x)||0;
      u.z=Number(data.z)||0;
      u.value=Math.max(0,Number(data.hp)||0);
      if(!u.initialized){u.root.position.set(u.x,1.25,u.z);u.initialized=true;}
      refreshHp(u);
    }
    for(const id of [...units.keys()])if(!present.has(id))dispose(id);
  }
  function clearWarning(u){
    if(!u.warning)return;
    scene.remove(u.warning.ground);
    scene.remove(u.warning.beam);
    // Ring geometry is shared across all effects; only release unique materials.
    u.warning.ground.material.dispose();
    u.warning.beam.geometry.dispose();
    u.warning.beam.material.dispose();
    u.warning=null;
    u.charge.visible=false;
    u.chargeRing.visible=false;
  }
  function setBeam(mesh, from, to){
    const delta=to.clone().sub(from);
    mesh.position.copy(from).add(to).multiplyScalar(.5);
    mesh.quaternion.setFromUnitVectors(unitVector,delta.clone().normalize());
    mesh.scale.y=delta.length();
  }
  function beginWarning(m){
    const u=units.get(m.id);if(!u)return;
    clearWarning(u);
    const targetX=Number(m.targetX)||0;
    const targetZ=Number(m.targetZ)||0;
    const ground=ring(u.accent,.85,.55,true);
    ground.position.set(targetX,.07,targetZ);
    scene.add(ground);
    const beam=new THREE.Mesh(
      new THREE.CylinderGeometry(.026,.026,1,6,1),glowMaterial(u.accent,.18)
    );
    scene.add(beam);
    u.warning={ground,beam,started:performance.now(),duration:Number(m.leadMs)||800,
      targetX,targetZ};
    u.charge.visible=true;
    u.chargeRing.visible=true;
  }
  function makeProjectile(m){
    const u=units.get(m.id);
    if(u) clearWarning(u);
    const from=new THREE.Vector3(Number(m.x)||0,1.35,Number(m.z)||0);
    if(u){u.root.updateMatrixWorld(true);u.mouth.getWorldPosition(from);}
    const to=new THREE.Vector3(Number(m.targetX)||0,1.05,Number(m.targetZ)||0);
    const color=u?.accent||0x68dfff;
    const root=new THREE.Group();
    const core=orb(root,glowMaterial(0xe9ffff,.95),0,0,0,.17,.17,.17);
    const halo=orb(root,glowMaterial(color,.22),0,0,0,.36,.36,.36);
    const discs=[ring(color,.29,.75),ring(0xb5ffff,.19,.63)];
    for(const d of discs)root.add(d);
    const trails=[];
    for(let i=0;i<6;i++){
      const mesh=orb(root,glowMaterial(color,.7-i*.09),0,0,0,
        .075-i*.008,.075-i*.008,.075-i*.008);
      trails.push(mesh);
    }
    root.position.copy(from);
    scene.add(root);
    projectiles.push({root,core,halo,discs,trails,from,to,color,
      born:performance.now(),duration:Math.max(280,Math.min(650,from.distanceTo(to)*43))});
  }
  function explode(position,color,shielded=false){
    const root=new THREE.Group();root.position.copy(position);
    const parts=[];
    for(let i=0;i<2;i++){
      const mesh=ring(shielded?0x8fe8ff:color,.3+i*.11,.86-i*.15,true);
      mesh.position.y=.02+i*.06;
      root.add(mesh);parts.push(mesh);
    }
    const light=orb(root,glowMaterial(0xeaffff,.68),0,.12,0,.22,.22,.22);
    scene.add(root);
    bursts.push({root,parts,light,born:performance.now(),duration:500});
  }
  // 돌고래 피격 전용: 피격점에서 파편과 충격파가 퍼진다.
  function spawnHitImpact(u, damage, killed) {
    const position = u.root.position.clone();
    position.y += .08;
    const root = new THREE.Group();
    root.position.copy(position);
    const ring1 = ring(killed ? 0xd9f6ff : u.accent, .19, .38);
    const ring2 = ring(0xe9ffff, .11, .25);
    ring1.rotation.y = Math.PI / 6;
    ring2.rotation.x = Math.PI / 2.5;
    root.add(ring1, ring2);
    const flash = orb(root, glowMaterial(0xe9ffff, .42), 0, 0, 0, .12, .12, .12);
    const sparks = [];
    const count = killed ? 6 : damage >= 100 ? 4 : 2;
    for (let i=0; i<count; i++) {
      const angle = i * Math.PI * 2 / count + Math.random() * .3;
      const vx = Math.cos(angle), vz = Math.sin(angle);
      const particle = orb(root, glowMaterial(i%3 ? u.accent : 0xffffff, .45),
        0, 0, 0, .025, .025, .025);
      sparks.push({mesh:particle, vx:vx*(killed?2.2:1.3),
        vy:.25+Math.random()*.7, vz:vz*(killed?2.2:1.3)});
    }
    scene.add(root);
    hitImpacts.push({root,ring1,ring2,flash,sparks,born:performance.now(),
      duration:killed?390:240});
    while(hitImpacts.length>28)clearHitImpact(hitImpacts.shift());
  }
  function clearHitImpact(impact) {
    scene.remove(impact.root);
    impact.root.traverse(o=>{if(o.material)o.material.dispose();});
  }
  function showDamageNumber(u, damage, killed) {
    const label=document.createElement('div');
    label.textContent=`-${damage}`;
    label.style.cssText=`position:absolute;z-index:50;pointer-events:none;white-space:nowrap;`+
      `font:600 12px Arial,sans-serif;color:#c4dce5;`+
      `text-shadow:0 1px 2px #05263b;`+
      `transform:translate(-50%,-100%);will-change:transform,opacity`;
    sceneEl.appendChild(label);
    damageNumbers.push({label,position:u.root.position.clone(),born:performance.now(),
      duration:580,offset:(Math.random()-.5)*.2});
    while(damageNumbers.length>24)damageNumbers.shift().label.remove();
  }
  function playHitSound(damage) {
    // 기존 효과음 OFF 설정을 존중하고, 아직 오디오 재생 권한이 없으면 생략한다.
    try {
      if(localStorage.getItem('jmc-sfx-enabled')==='0')return;
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return;
      if(!audioContext)audioContext=new Audio();
      if(audioContext.state!=='running')return;
      const start=audioContext.currentTime;
      const osc=audioContext.createOscillator();
      const gain=audioContext.createGain();
      osc.type='triangle';
      osc.frequency.setValueAtTime(damage>=100?230:310,start);
      osc.frequency.exponentialRampToValueAtTime(190,start+.065);
      gain.gain.setValueAtTime(.0001,start);
      gain.gain.exponentialRampToValueAtTime(damage>=100?.021:.012,start+.008);
      gain.gain.exponentialRampToValueAtTime(.0001,start+.08);
      osc.connect(gain);gain.connect(audioContext.destination);
      osc.start(start);osc.stop(start+.085);
      osc.onended=()=>{osc.disconnect();gain.disconnect();};
    }catch{}
  }
  // 사용자 조작 이후에만 AudioContext 재개를 시도한다.
  function resumeHitAudio(){
    try {
      if(localStorage.getItem('jmc-sfx-enabled')==='0')return;
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return;
      if(!audioContext)audioContext=new Audio();
      if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});
    } catch {}
  }
  window.addEventListener('pointerdown',resumeHitAudio,{passive:true});
  window.addEventListener('keydown',resumeHitAudio);
  function onMessage(m){
    switch(m.type){
      case 'dolphin_state':applyState(m);return true;
      case 'dolphin_spawn':return true;
      case 'dolphin_warning':beginWarning(m);return true;
      case 'dolphin_attack':makeProjectile(m);return true;
      case 'dolphin_hit':{
        if(m.shotId)removeShot(m.shotId);
        const u=units.get(m.id);
        if(u){
          const newHp=Math.max(0,Number(m.hp)||0);
          const damage=Math.max(0,u.value-newHp);
          u.value=newHp;
          refreshHp(u);
          if(damage>0){
            u.hitStarted=performance.now();
            u.hitUntil=u.hitStarted+(damage>=100?210:160);
            u.hitSide*=-1;
            u.hitFlash.visible=true;
            spawnHitImpact(u,damage,newHp===0);
            showDamageNumber(u,damage,newHp===0);
            playHitSound(damage);
          }
          if(newHp===0)explode(new THREE.Vector3(u.x,1.25,u.z),u.accent);
        }
        return true;
      }
      case 'dolphin_damage':return true;
      default:return false;
    }
  }
  function update(now,dt,camera,renderer){
    const step=Math.min(1,Math.max(0,dt)*7);
    for(const u of units.values()){
      u.root.position.x+=(u.x-u.root.position.x)*step;
      u.root.position.z+=(u.z-u.root.position.z)*step;
      u.root.position.y=1.25+Math.sin(now*.0029+u.index*1.9)*.15;
      u.tail.rotation.y=Math.sin(now*.009+u.index*2)*.28;
      const hitActive=now<u.hitUntil;
      const hitProgress=hitActive ? (now-u.hitStarted)/(u.hitUntil-u.hitStarted) : 1;
      const shake=hitActive ? Math.sin(hitProgress*Math.PI)*(1-hitProgress) : 0;
      u.body.rotation.z=Math.sin(now*.0023+u.index*2)*.055+shake*.09*u.hitSide;
      u.body.rotation.y=shake*.10;
      u.body.position.x=shake*.05;
      u.body.scale.setScalar(hitActive ? 1+.045*(1-hitProgress) : 1);
      u.hitFlash.visible=hitActive;
      if(hitActive)u.hitFlash.material.opacity=.22*(1-hitProgress);
      u.aura.material.opacity=.20+Math.sin(now*.003+u.index*2)*.09;
      if(u.warning){
        const w=u.warning;
        const t=Math.min(1,Math.max(0,(now-w.started)/w.duration));
        const pulse=1+Math.sin(now*.024)*.13;
        w.ground.scale.setScalar((.7+.55*t)*pulse);
        w.ground.material.opacity=(.34+.53*t)*(.7+.3*Math.sin(now*.015)**2);
        u.charge.scale.setScalar(.12*(.8+t*1.3));
        u.charge.material.opacity=.5+.45*t;
        u.chargeRing.rotation.z=now*.007;
        u.chargeRing.scale.setScalar(.7+t*.65);
        u.root.updateMatrixWorld(true);
        const start=u.mouth.getWorldPosition(scratch);
        setBeam(w.beam,start,new THREE.Vector3(w.targetX,.8,w.targetZ));
        w.beam.material.opacity=.1+.2*t;
        // Server resolves hit at 800ms; small grace prevents visual flicker.
        if(now-w.started>w.duration+350)clearWarning(u);
      }
      // 체력바 위치 계산은 아래에서 일괄 처리한다.
    }
    if(camera&&renderer){
      const mobile=isMobileHp();
      const rect=renderer.domElement.getBoundingClientRect();
      const sceneRect=sceneEl.getBoundingClientRect();
      const labels=[];
      for(const u of units.values()){
        refreshHp(u);
        projected.copy(u.root.position);
        projected.y+=mobile ? .65 : .87;
        projected.project(camera);
        const sx=(projected.x+1)*.5*rect.width+rect.left-sceneRect.left;
        const sy=(1-projected.y)*.5*rect.height+rect.top-sceneRect.top;
        const visible=projected.z>=-1 && projected.z<=1 &&
          sx>8 && sx<sceneRect.width-8 && sy>10 && sy<sceneRect.height-10;
        u.hp.style.display='none';
        if(visible)labels.push({u,x:sx,y:sy,
          distance:camera.position.distanceToSquared(u.root.position)});
      }
      // 가까이 있는 돌고래를 우선 표시. 모바일에서 체력바 겹침 방지.
      labels.sort((a,b)=>a.distance-b.distance);
      const occupied=[];
      for(const item of labels){
        const width=mobile?94:116;
        const height=mobile?26:31;
        const left=item.x-width/2;
        const top=item.y-height;
        if(mobile && occupied.some(b=>
          left<b.left+b.width+5 && left+width+5>b.left &&
          top<b.top+b.height+5 && top+height+5>b.top
        ))continue;
        item.u.hp.style.display='block';
        item.u.hp.style.left=`${item.x}px`;
        item.u.hp.style.top=`${item.y}px`;
        occupied.push({left,top,width,height});
      }
    }
    for(let i=projectiles.length-1;i>=0;i--){
      const p=projectiles[i];
      const t=Math.min(1,(now-p.born)/p.duration);
      if(t>=1){
        explode(p.to,p.color);
        scene.remove(p.root);
        p.root.traverse(o=>{if(o.material)o.material.dispose();});
        projectiles.splice(i,1);
        continue;
      }
      const eased=t*t*(3-2*t);
      p.root.position.lerpVectors(p.from,p.to,eased);
      p.root.position.y+=Math.sin(t*Math.PI)*.35;
      p.discs[0].rotation.y+=dt*7;
      p.discs[1].rotation.x+=dt*9;
      p.halo.scale.setScalar(1+Math.sin(now*.025)*.16);
      for(let j=0;j<p.trails.length;j++){
        const past=Math.max(0,eased-(j+1)*.047);
        p.trails[j].position.copy(p.from).lerp(p.to,past).sub(p.root.position);
        p.trails[j].material.opacity=(.7-j*.09)*(1-t*.5);
      }
    }
    for(let i=bursts.length-1;i>=0;i--){
      const b=bursts[i],t=(now-b.born)/b.duration;
      if(t>=1){
        scene.remove(b.root);
        b.root.traverse(o=>{if(o.material)o.material.dispose();});
        bursts.splice(i,1);continue;
      }
      b.parts.forEach((mesh,k)=>{
        mesh.scale.setScalar(.36+t*(1.8+k*.65));
        mesh.material.opacity=(.85-k*.16)*(1-t);
      });
      b.light.scale.setScalar(1+t*3);
      b.light.material.opacity=.65*(1-t);
    }
    for(let i=hitImpacts.length-1;i>=0;i--){
      const hit=hitImpacts[i];
      const t=(now-hit.born)/hit.duration;
      if(t>=1){clearHitImpact(hit);hitImpacts.splice(i,1);continue;}
      hit.ring1.scale.setScalar(.18+t*.64);
      hit.ring2.scale.setScalar(.12+t*.42);
      hit.ring1.material.opacity=.38*(1-t);
      hit.ring2.material.opacity=.22*(1-t);
      hit.flash.scale.setScalar(1+t*.85);
      hit.flash.material.opacity=.28*Math.pow(1-t,2);
      for(const spark of hit.sparks){
        spark.mesh.position.set(spark.vx*t*.22,
          spark.vy*t*.22-.5*t*t*.1,spark.vz*t*.22);
        spark.mesh.material.opacity=.4*Math.pow(1-t,1.4);
      }
    }
    if(camera&&renderer&&damageNumbers.length){
      const rect=renderer.domElement.getBoundingClientRect();
      const sceneRect=sceneEl.getBoundingClientRect();
      for(let i=damageNumbers.length-1;i>=0;i--){
        const item=damageNumbers[i];
        const t=(now-item.born)/item.duration;
        if(t>=1){item.label.remove();damageNumbers.splice(i,1);continue;}
        projected.copy(item.position);
        projected.x+=item.offset*t;
        projected.y+=.85+t*.45;
        projected.project(camera);
        const visible=projected.z>=-1&&projected.z<=1;
        item.label.style.display=visible?'block':'none';
        if(!visible)continue;
        item.label.style.left=`${(projected.x+1)*.5*rect.width+rect.left-sceneRect.left}px`;
        item.label.style.top=`${(1-projected.y)*.5*rect.height+rect.top-sceneRect.top}px`;
        item.label.style.opacity=String(Math.min(.72,(1-t)*1.6));
        item.label.style.transform=`translate(-50%,-100%) scale(1)`;
      }
    }
  }
  return {onMessage,update};
}
