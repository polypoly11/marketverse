// 보스 실드 드랍(2개), PC F/G 키, 모바일 버튼, 10초 시각 효과.
// 피해/습득/사용 가능 판정은 서버(shield-system.js)에서만 처리한다.
export function createShieldClient({THREE,scene,sceneEl,getAvatar,getOthers,getMyId,send}) {
  const drops=new Map();
  const shields=new Map();
  const ui=document.createElement('div');
  ui.id='jmc-shield-controls';
  // 미사일 충전칸 바로 오른쪽에 배치한다.
  // 화면 상단/기프티콘 알림 영역에 고정하지 않는다.
  ui.style.cssText=`position:fixed;left:0;top:0;z-index:9998;display:none;
    flex-direction:column;align-items:stretch;gap:5px;width:70px;pointer-events:auto`;
  ui.innerHTML=`<button type="button" id="jmc-shield-use" style="background:rgba(10,41,57,.96);color:#baf5ff;
    border:1px solid #68d2ef;border-radius:9px;padding:8px 11px;font-weight:800;cursor:pointer">🛡 실드 0/3 (F)</button>
    <button type="button" id="jmc-shield-pickup" hidden style="background:rgba(10,41,57,.96);color:#fff;
    border:1px solid #68d2ef;border-radius:9px;padding:8px 11px;font-weight:800;cursor:pointer">🛡 실드 줍기 (G)</button>
    <span id="jmc-shield-timer" style="color:#a9f0ff;font:700 11px Arial"></span>`;
  document.body.appendChild(ui);
  const useButton=ui.querySelector('#jmc-shield-use');
  // 미사일 충전 표시와 비슷한 크기의 카드로 표시한다.
  const shieldStyle=document.createElement('style');
  shieldStyle.textContent=`
    #jmc-shield-controls #jmc-shield-use {
      width:70px;min-height:64px;box-sizing:border-box;
      padding:6px 3px!important;white-space:pre-line;
      font:700 12px/1.35 Arial,sans-serif;
      box-shadow:0 5px 18px rgba(0,0,0,.28);
    }
    #jmc-shield-controls #jmc-shield-pickup {
      width:70px;box-sizing:border-box;padding:7px 3px!important;
      font:700 11px/1.35 Arial,sans-serif;
    }
    #jmc-shield-controls #jmc-shield-timer {
      text-align:center;white-space:nowrap;
      font:700 10px Arial,sans-serif;
    }
    #jmc-shield-controls [hidden] {display:none!important;}
  `;
  document.head.appendChild(shieldStyle);
  const pickupButton=ui.querySelector('#jmc-shield-pickup');
  const timeLabel=ui.querySelector('#jmc-shield-timer');
  let state={quantity:0,max:3,activeUntil:0};
  let nearestDrop=null;

  const dropGeometry=new THREE.IcosahedronGeometry(.3,1);
  const dropMaterial=new THREE.MeshBasicMaterial({color:0x76e7ff,transparent:true,opacity:.94});
  const haloGeometry=new THREE.TorusGeometry(.41,.025,6,28);
  const haloMaterial=new THREE.MeshBasicMaterial({color:0xcafaff,transparent:true,opacity:.65});
  function addDrop(d) {
    const group=new THREE.Group();
    const gem=new THREE.Mesh(dropGeometry,dropMaterial);
    const halo=new THREE.Mesh(haloGeometry,haloMaterial);
    halo.rotation.x=Math.PI/2;
    group.add(gem,halo);
    group.position.set(Number(d.x)||0,.5,Number(d.z)||0);
    scene.add(group);
    drops.set(d.id,{group,x:Number(d.x)||0,z:Number(d.z)||0,expiresAt:d.expiresAt});
  }
  function syncDrops(list) {
    const wanted=new Set((list||[]).map(d=>d.id));
    for(const [id,d] of drops) if(!wanted.has(id)) {scene.remove(d.group);drops.delete(id);}
    for(const d of list||[]) if(!drops.has(d.id))addDrop(d);
  }
  const shieldGeometry=new THREE.SphereGeometry(1.28,22,14);
  function showShield(playerId,until) {
    const previous=shields.get(playerId);
    if(previous){previous.until=until;return;}
    const mesh=new THREE.Mesh(shieldGeometry,new THREE.MeshBasicMaterial({
      color:0x54dfff,transparent:true,opacity:.16,depthWrite:false,side:THREE.DoubleSide
    }));
    mesh.renderOrder=6;
    scene.add(mesh);
    shields.set(playerId,{mesh,until});
  }
  function removeShield(playerId) {
    const entry=shields.get(playerId);
    if(!entry)return;
    scene.remove(entry.mesh);
    entry.mesh.material.dispose();
    shields.delete(playerId);
  }
  function onMessage(m) {
    if(m.type==='shield_state') {
      state={quantity:Number(m.quantity)||0,max:Number(m.max)||3,activeUntil:Number(m.activeUntil)||0};
      useButton.textContent=`🛡\nSHIELD\n${state.quantity}/${state.max}`;
      useButton.disabled=state.quantity<=0||state.activeUntil>Date.now();
      if(state.activeUntil>Date.now())showShield(String(getMyId()),state.activeUntil);
      else removeShield(String(getMyId()));
      return true;
    }
    if(m.type==='shield_drops'){syncDrops(m.drops);return true;}
    if(m.type==='shield_active'){showShield(String(m.playerId),Number(m.activeUntil)||0);return true;}
    if(m.type==='shield_block'){removeShield(String(m.playerId));return true;}
    if(m.type==='shield_notice'){
      const note=document.createElement('div');note.textContent=String(m.message||'');
      note.style.cssText='position:absolute;top:95px;left:50%;transform:translateX(-50%);z-index:90;background:#122b40;color:#d2f7ff;padding:10px;border-radius:10px;pointer-events:none;font:700 12px Arial';
      sceneEl.appendChild(note);setTimeout(()=>note.remove(),2300);return true;
    }
    return false;
  }
  function use(){send({type:'shield_use'});}
  function pickup(){if(nearestDrop)send({type:'shield_pickup',id:nearestDrop});}
  useButton.addEventListener('click',use);
  pickupButton.addEventListener('click',pickup);
  window.addEventListener('keydown',e=>{
    if(e.repeat||e.target?.closest?.('input,textarea,select,[contenteditable="true"]'))return;
    if(e.code==='KeyF'){e.preventDefault();use();}
    if(e.code==='KeyG' && nearestDrop){e.preventDefault();pickup();}
  });
  function update(now) {
    // 미사일 재고 표시의 실제 화면 좌표를 따라간다.
    // PC/모바일 모두 재고칸이 이동하더라도 실드는 항상 오른쪽에 붙는다.
    const missileIndicator=document.getElementById('jmc-missile-inventory');
    const chat=sceneEl.querySelector('.jmc-scene-chat');
    const chatExpanded=!!(chat && !chat.classList.contains('jmc-chat-collapsed'));
    if (!missileIndicator || !missileIndicator.getClientRects().length || chatExpanded) {
      ui.style.display='none';
    } else {
      const r=missileIndicator.getBoundingClientRect();
      const left=Math.round(Math.min(
        Math.max(4,r.right+8),window.innerWidth-74
      ));
      const top=Math.round(Math.max(4,Math.min(r.top,window.innerHeight-75)));
      if (ui.style.left!==`${left}px`) ui.style.left=`${left}px`;
      if (ui.style.top!==`${top}px`) ui.style.top=`${top}px`;
      if (ui.style.display!=='flex') ui.style.display='flex';
    }
    const me=getAvatar();
    nearestDrop=null;
    let nearest=2.5;
    for(const [id,d] of drops) {
      d.group.rotation.y+=.014;
      d.group.position.y=.50+Math.sin(now*.002+Number(d.x))*.12;
      if(me){const dist=Math.hypot(me.position.x-d.x,me.position.z-d.z);
        if(dist<nearest){nearest=dist;nearestDrop=id;}}
    }
    pickupButton.hidden=!nearestDrop;
    for(const [id,s] of shields) {
      if(s.until<=Date.now()){removeShield(id);continue;}
      const avatar=String(id)===String(getMyId())?getAvatar():getOthers().get(id);
      if(!avatar){removeShield(id);continue;}
      s.mesh.position.copy(avatar.position);
      s.mesh.position.y+=1.1;
      s.mesh.material.opacity=.12+Math.sin(now*.008)*.035;
    }
    const remaining=Math.max(0,state.activeUntil-Date.now());
    timeLabel.textContent=remaining>0?`🛡 방어 중 ${(remaining/1000).toFixed(1)}초`:'';
    useButton.disabled=state.quantity<1||remaining>0;
  }
  return {onMessage,update};
}
