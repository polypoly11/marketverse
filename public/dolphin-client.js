// Dolphin raid V2: wide formation, charging/telegraph, projectile trails and impacts.
// Visual only: HP, targeting and damage remain server authoritative.
export function createDolphinClient({THREE, scene, sceneEl, removeShot}) {
  const units = new Map();
  const projectiles = [];
  const bursts = [];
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
    hp.style.cssText='position:absolute;z-index:35;transform:translate(-50%,-100%);pointer-events:none;color:#f3fbff;background:rgba(7,24,40,.86);border:1px solid #59cce9;border-radius:6px;padding:3px 6px;font:700 11px Arial,sans-serif;white-space:nowrap;display:none;box-shadow:0 0 8px rgba(20,180,220,.18)';
    sceneEl.appendChild(hp);
    scene.add(root);
    const obj={id,index,accent,root,body,tail,aura,mouth,charge,chargeRing,hp,
      x:0,z:0,value:500,initialized:false,warning:null,hitUntil:0};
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
      u.hp.textContent=`🐬 ${u.index+1}  HP ${u.value} / 500`;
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
  const notice=document.createElement('div');
  notice.style.cssText='position:absolute;z-index:65;left:50%;top:125px;transform:translateX(-50%);background:rgba(8,33,54,.93);border:1px solid #61d8ef;border-radius:8px;padding:8px 12px;color:#d8faff;font:bold 12px Arial,sans-serif;pointer-events:none;display:none';
  sceneEl.appendChild(notice);
  let noticeUntil=0;
  function alert(t){notice.textContent=t;notice.style.display='block';noticeUntil=performance.now()+1800;}
  function onMessage(m){
    switch(m.type){
      case 'dolphin_state':applyState(m);return true;
      case 'dolphin_spawn':alert('🐬 돌고래 부하 3마리 등장! 포위 공격을 피하세요!');return true;
      case 'dolphin_warning':beginWarning(m);return true;
      case 'dolphin_attack':makeProjectile(m);return true;
      case 'dolphin_hit':{
        if(m.shotId)removeShot(m.shotId);
        const u=units.get(m.id);
        if(u){
          u.value=m.hp;
          u.hp.textContent=`🐬 ${u.index+1}  HP ${m.hp} / 500`;
          u.hitUntil=performance.now()+220;
          if(m.hp<=0)explode(new THREE.Vector3(u.x,1.25,u.z),u.accent);
        }
        return true;
      }
      case 'dolphin_damage':alert(`💥 돌고래 에너지탄 적중! HP -${m.damage}`);return true;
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
      u.body.rotation.z=Math.sin(now*.0023+u.index*2)*.055;
      u.body.scale.setScalar(now<u.hitUntil?1.09:1);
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
      if(camera&&renderer){
        projected.copy(u.root.position);projected.y+=.85;projected.project(camera);
        const rect=renderer.domElement.getBoundingClientRect();
        const sceneRect=sceneEl.getBoundingClientRect();
        const visible=projected.z>=-1&&projected.z<=1;
        u.hp.style.display=visible?'block':'none';
        if(visible){
          u.hp.style.left=`${(projected.x+1)*.5*rect.width+rect.left-sceneRect.left}px`;
          u.hp.style.top=`${(1-projected.y)*.5*rect.height+rect.top-sceneRect.top}px`;
        }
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
    if(now>=noticeUntil)notice.style.display='none';
  }
  return {onMessage,update};
}
