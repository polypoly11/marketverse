// 보스 실드 드랍(2개), PC D/G 키, 모바일 버튼, 10초 시각 효과.
// 피해/습득/사용 가능 판정은 서버(shield-system.js)에서만 처리한다.
export function createShieldClient({THREE,scene,sceneEl,getAvatar,getOthers,getMyId,send}) {
  const drops=new Map();
  const shields=new Map();
  const ui=document.createElement('div');
  ui.id='jmc-shield-controls';
  // 미사일 충전칸 바로 아래 배치한다. PC·모바일 동일한 수직 스택.
  ui.style.cssText=`position:fixed;left:0;top:0;z-index:9998;display:none;
    flex-direction:column;align-items:stretch;gap:0;pointer-events:auto`;
  ui.innerHTML=`<button type="button" id="jmc-shield-use" style="background:rgba(10,41,57,.96);color:#baf5ff;
    border:1px solid #68d2ef;border-radius:9px;padding:8px 11px;font-weight:800;cursor:pointer" title="실드 사용 (D)">
      <span class="jmc-shield-symbol" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">
          <defs>
            <linearGradient id="jmc-shield-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#9ffaff"></stop>
              <stop offset="52%" stop-color="#57dff9"></stop>
              <stop offset="100%" stop-color="#1fb3e8"></stop>
            </linearGradient>
          </defs>
          <path fill="url(#jmc-shield-grad)" stroke="#d8fbff" stroke-width="1.15" d="M12 2.3 19 4.7v6.08c0 4.52-2.74 8.66-7 10.57-4.26-1.91-7-6.05-7-10.57V4.7L12 2.3Z"></path>
          <path fill="none" stroke="#eaffff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M8.65 11.9 10.95 14.2 15.55 9.6"></path>
          <path fill="none" stroke="rgba(255,255,255,.7)" stroke-width="1" d="M12 4.2v13.35"></path>
        </svg>
      </span>
      <span class="jmc-shield-count">0/3</span>
    </button>
    <button type="button" id="jmc-shield-pickup" hidden style="background:rgba(10,41,57,.96);color:#fff;
    border:1px solid #68d2ef;border-radius:9px;padding:8px 11px;font-weight:800;cursor:pointer">🛡 줍기 (Z)</button>
    <span id="jmc-shield-timer" style="color:#a9f0ff;font:700 11px Arial"></span>`;
  document.body.appendChild(ui);
  const useButton=ui.querySelector('#jmc-shield-use');
  // 미사일 표시와 외곽 크기를 동일하게 맞춘다.
  const shieldStyle=document.createElement('style');
  shieldStyle.textContent=`
    #jmc-shield-controls #jmc-shield-use {
      width:100%;height:100%;min-height:0;box-sizing:border-box;
      padding:4px 2px!important;
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      gap:3px;font:700 12px/1.35 Arial,sans-serif;
      box-shadow:0 5px 18px rgba(0,0,0,.28);
      position:relative;overflow:hidden;
      background:
        radial-gradient(circle at 50% 28%, rgba(126,239,255,.26), transparent 45%),
        linear-gradient(180deg, rgba(11,41,58,.98), rgba(8,29,45,.98));
    }
    #jmc-shield-controls #jmc-shield-use::after {
      content:'';position:absolute;inset:1px;border-radius:8px;pointer-events:none;
      box-shadow: inset 0 0 0 1px rgba(175,248,255,.16), inset 0 14px 22px rgba(0,0,0,.18);
    }
    #jmc-shield-controls .jmc-shield-symbol {
      width:28px;height:28px;display:flex;align-items:center;justify-content:center;
      filter:drop-shadow(0 0 7px rgba(111,239,255,.35));
    }
    #jmc-shield-controls .jmc-shield-symbol svg {
      width:100%;height:100%;display:block;
    }
    #jmc-shield-controls .jmc-shield-count {
      font:800 12px/1 Arial,sans-serif;letter-spacing:.2px;color:#ffffff;
      text-shadow:0 1px 4px rgba(0,0,0,.45);
    }
    #jmc-shield-controls #jmc-shield-pickup {
      position:absolute;left:calc(100% + 6px);top:0;
      width:88px;box-sizing:border-box;padding:7px 3px!important;
      font:700 11px/1.35 Arial,sans-serif;
    }
    #jmc-shield-controls #jmc-shield-timer {
      position:absolute;top:calc(100% + 2px);left:0;width:100%;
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
  const shieldCoreGeometry=new THREE.SphereGeometry(1.16,28,22);
  const shieldOuterGeometry=new THREE.SphereGeometry(1.34,20,16);
  const shieldRingGeometry=new THREE.TorusGeometry(1.08,.035,10,72);
  const shieldLineGeometry=new THREE.IcosahedronGeometry(1.26,1);
  const shieldPulseGeometry=new THREE.RingGeometry(.92,1.16,48);

  function disposeNode(node){
    if(!node)return;
    if(node.geometry && node.geometry.dispose) node.geometry.dispose();
    const mats=Array.isArray(node.material)?node.material:[node.material];
    mats.filter(Boolean).forEach(m=>m.dispose && m.dispose());
  }

  function spawnShieldBreak(position){
    const burst=new THREE.Group();
    const ring=new THREE.Mesh(
      shieldPulseGeometry,
      new THREE.MeshBasicMaterial({
        color:0x9af6ff,transparent:true,opacity:.85,
        side:THREE.DoubleSide,depthWrite:false,
        blending:THREE.AdditiveBlending
      })
    );
    ring.rotation.x=Math.PI/2;
    const flash=new THREE.Mesh(
      new THREE.SphereGeometry(.5,20,16),
      new THREE.MeshBasicMaterial({
        color:0xd8ffff,transparent:true,opacity:.45,
        depthWrite:false,blending:THREE.AdditiveBlending
      })
    );
    burst.add(ring,flash);
    burst.position.copy(position);
    burst.position.y+=1.1;
    burst.userData={born:performance.now()};
    burst.renderOrder=8;
    scene.add(burst);
    const tick=()=>{
      const age=performance.now()-burst.userData.born;
      if(age>280){
        scene.remove(burst);
        burst.traverse(disposeNode);
        return;
      }
      const t=age/280;
      const s=1+.9*t;
      ring.scale.set(s,s,s);
      flash.scale.setScalar(1+.55*t);
      ring.material.opacity=.85*(1-t);
      flash.material.opacity=.45*(1-t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function showShield(playerId,until) {
    const previous=shields.get(playerId);
    if(previous){previous.until=until;return;}

    const group=new THREE.Group();

    const core=new THREE.Mesh(
      shieldCoreGeometry,
      new THREE.MeshBasicMaterial({
        color:0x54dfff,transparent:true,opacity:.12,
        depthWrite:false,side:THREE.DoubleSide,
        blending:THREE.AdditiveBlending
      })
    );

    const outer=new THREE.Mesh(
      shieldOuterGeometry,
      new THREE.MeshBasicMaterial({
        color:0xb8fbff,transparent:true,opacity:.08,
        wireframe:true,depthWrite:false,
        blending:THREE.AdditiveBlending
      })
    );

    const ringA=new THREE.Mesh(
      shieldRingGeometry,
      new THREE.MeshBasicMaterial({
        color:0x86f7ff,transparent:true,opacity:.62,
        depthWrite:false,blending:THREE.AdditiveBlending
      })
    );
    ringA.rotation.x=Math.PI/2;

    const ringB=new THREE.Mesh(
      shieldRingGeometry,
      new THREE.MeshBasicMaterial({
        color:0x6addff,transparent:true,opacity:.42,
        depthWrite:false,blending:THREE.AdditiveBlending
      })
    );
    ringB.rotation.set(Math.PI/3.2,0,Math.PI/5);

    const lineMesh=new THREE.Mesh(
      shieldLineGeometry,
      new THREE.MeshBasicMaterial({
        color:0xb3ffff,transparent:true,opacity:.12,
        wireframe:true,depthWrite:false,
        blending:THREE.AdditiveBlending
      })
    );

    group.add(core,outer,ringA,ringB,lineMesh);
    group.renderOrder=6;
    scene.add(group);
    shields.set(playerId,{
      group,core,outer,ringA,ringB,lineMesh,
      until,startedAt:performance.now()
    });
  }
  function removeShield(playerId,{burst=false}={}) {
    const entry=shields.get(playerId);
    if(!entry)return;
    if(burst) spawnShieldBreak(entry.group.position);
    scene.remove(entry.group);
    entry.group.traverse(disposeNode);
    shields.delete(playerId);
  }
  function onMessage(m) {
    if(m.type==='shield_state') {
      state={quantity:Number(m.quantity)||0,max:Number(m.max)||3,activeUntil:Number(m.activeUntil)||0};
      const countEl=useButton.querySelector('.jmc-shield-count');
      if(countEl) countEl.textContent=`${state.quantity}/${state.max}`;
      useButton.disabled=state.quantity<=0||state.activeUntil>Date.now();
      if(state.activeUntil>Date.now())showShield(String(getMyId()),state.activeUntil);
      else removeShield(String(getMyId()));
      return true;
    }
    if(m.type==='shield_drops'){syncDrops(m.drops);return true;}
    if(m.type==='shield_active'){showShield(String(m.playerId),Number(m.activeUntil)||0);return true;}
    if(m.type==='shield_block'){removeShield(String(m.playerId),{burst:true});return true;}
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
    if(e.code==='KeyD'){e.preventDefault();use();}
    if(e.code==='KeyZ' && nearestDrop){
      // 두 드랍이 겹치면 실드를 우선 습득하며 기존 보스 Z키 처리와 중복되지 않게 한다.
      e.preventDefault();
      e.stopImmediatePropagation();
      pickup();
    }
  }, true);
  const shieldWorldScale=new THREE.Vector3();
  // 회전 중인 3D 모델의 중심을 매 프레임 실제 월드 좌표로 변환한다.
  // 임시 벡터를 재사용해 모바일에서 불필요한 메모리 할당을 피한다.
  const shieldLocalCenter=new THREE.Vector3();
  const shieldTorsoCenter=new THREE.Vector3();
  function update(now) {
    // HP -> ITEM -> 미사일 -> 실드 순서로 정렬.
    // HP만 줄이면 기존 ITEM/미사일 위치 계산은 자동으로 따라간다.
    const mobile=window.matchMedia('(max-width:980px), (pointer:coarse)').matches;
    const hp=document.getElementById('jmc-hp-hud');
    if (hp) {
      const desired=mobile?'84px':'155px';
      if (hp.style.getPropertyValue('height')!==desired ||
          hp.style.getPropertyPriority('height')!=='important') {
        hp.style.setProperty('height',desired,'important');
        hp.style.setProperty('min-height','0px','important');
        hp.style.setProperty('max-height',desired,'important');
        hp.style.setProperty('gap',mobile?'2px':'5px','important');
        hp.style.setProperty('padding',mobile?'5px 3px':'7px 4px','important');
      }
      // HP 컨테이너만 축소하면 기존 게이지의 min-height:65px 때문에
      // 초록색 게이지가 외곽을 뚫고 나온다. 내부 레이아웃도 함께 제한한다.
      const hpLabel=hp.firstElementChild;
      const hpText=document.getElementById('jmc-hp-text');
      const hpTrack=document.getElementById('jmc-hp-fill')?.parentElement;
      if (hpLabel) {
        hpLabel.style.setProperty('flex','0 0 auto','important');
      }
      if (hpText) {
        hpText.style.setProperty('flex','0 0 auto','important');
      }
      if (hpTrack) {
        hpTrack.style.setProperty('min-height','0px','important');
        hpTrack.style.setProperty('flex','1 1 0px','important');
        hpTrack.style.setProperty('max-height','100%','important');
        hpTrack.style.setProperty('box-sizing','border-box','important');
        hpTrack.style.setProperty('overflow','hidden','important');
      }
    }
    const missileIndicator=document.getElementById('jmc-missile-inventory');
    const gameRect=sceneEl.getBoundingClientRect();
    if (!missileIndicator || !missileIndicator.getClientRects().length ||
        getComputedStyle(missileIndicator).visibility==='hidden') {
      ui.style.display='none';
    } else {
      const r=missileIndicator.getBoundingClientRect();
      const gap=6;
      const width=Math.round(r.width);
      const height=Math.round(r.height);
      const left=Math.round(r.left);
      const top=Math.round(r.bottom+gap);
      // 게임 화면 또는 브라우저 바깥에서는 컨트롤을 감춘다.
      const visible=width>0 && height>0 &&
        gameRect.bottom>0 && gameRect.top<window.innerHeight &&
        top+height<=Math.min(window.innerHeight,gameRect.bottom)+1;
      if (!visible) {
        ui.style.display='none';
      } else {
        if(ui.style.left!==`${left}px`)ui.style.left=`${left}px`;
        if(ui.style.top!==`${top}px`)ui.style.top=`${top}px`;
        if(ui.style.width!==`${width}px`)ui.style.width=`${width}px`;
        if(ui.style.height!==`${height}px`)ui.style.height=`${height}px`;
        if(ui.style.display!=='flex')ui.style.display='flex';
      }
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
      const life=Math.max(0,(s.until-Date.now())/1000);
      const pulse=.5+.5*Math.sin(now*.007);
      const slowPulse=.5+.5*Math.sin(now*.0035+(s.startedAt||0)*.001);
      // 캐릭터 몸통의 로컬 중심을 월드 좌표로 변환해 보호막을 정렬한다.
      // 기존처럼 worldPosition + y만 더하면 모델 회전·몸통 스케일 변경 시
      // 실제 표시 중심과 불일치할 수 있다.
      const body=avatar.userData?.bodyGroup;
      if(body){
        body.updateWorldMatrix(true,true);
        body.getWorldScale(shieldWorldScale);
        shieldLocalCenter.set(0,1.45,0);
        body.localToWorld(shieldLocalCenter);
        s.group.position.copy(shieldLocalCenter);

        // 이치고 GLB는 검과 리깅 때문에 모델 원점이 실제 몸통 중심과
        // 다를 수 있다. 화면상의 몸통(spine)을 좌우·앞뒤 정렬 기준으로 쓴다.
        const torso=avatar.userData?.ichigoModel?.getObjectByName('spine.003');
        if(torso){
          torso.getWorldPosition(shieldTorsoCenter);
          const dx=shieldTorsoCenter.x-s.group.position.x;
          const dz=shieldTorsoCenter.z-s.group.position.z;
          // 리깅 이상값 또는 공격 중 과도한 흔들림은 무시한다.
          if(Number.isFinite(dx)&&Number.isFinite(dz)&&Math.hypot(dx,dz)<.9){
            s.group.position.x=shieldTorsoCenter.x;
            s.group.position.z=shieldTorsoCenter.z;
          }
        }
      }else{
        avatar.updateWorldMatrix(true,false);
        avatar.getWorldScale(shieldWorldScale);
        shieldLocalCenter.set(0,1.45,0);
        avatar.localToWorld(shieldLocalCenter);
        s.group.position.copy(shieldLocalCenter);
      }
      // 모델의 월드 크기에 맞춰 실드도 확대/축소한다.
      const worldRadius=Math.max(.5,Math.abs(shieldWorldScale.x));
      s.group.rotation.y+=.018;
      s.core.material.opacity=.10+pulse*.06;
      s.outer.material.opacity=.06+slowPulse*.06;
      s.lineMesh.material.opacity=.08+pulse*.08;
      s.ringA.material.opacity=.38+pulse*.22;
      s.ringB.material.opacity=.22+slowPulse*.18;
      s.ringA.rotation.z+=.022;
      s.ringB.rotation.y-=.017;
      const scale=1+(pulse*.018)+(life<2?(2-life)*.025:0);
      s.group.scale.setScalar(scale*worldRadius*1.18);
    }
    const remaining=Math.max(0,state.activeUntil-Date.now());
    timeLabel.textContent=remaining>0?`🛡 방어 중 ${(remaining/1000).toFixed(1)}초`:'';
    useButton.disabled=state.quantity<1||remaining>0;
  }
  return {onMessage,update};
}
