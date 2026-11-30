\(() => {
  function init() {
    if (document.getElementById('jmc-inventory-toggle')) return;

    const ITEM_NAME = '고래의 결정';
    const REQUIRED_COUNT = 5;
    const $ = id => document.getElementById(id);

    // 버튼은 HP바와 위치를 맞추기 위해 body에 추가합니다.
    const toggle = document.createElement('button');
    toggle.id = 'jmc-inventory-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-label', '인벤토리 열기');
    toggle.style.cssText = `
      position:fixed;
      left:12px;
      top:220px;
      width:62px;
      height:72px;
      box-sizing:border-box;
      padding:3px 2px;
      border:1px solid #d8ba80;
      border-radius:11px;
      background:rgba(15,29,47,.96);
      color:#fff;
      font:700 11px Arial,sans-serif;
      cursor:pointer;
      z-index:9998;
      overflow:hidden;
      box-shadow:0 5px 24px #0005;
    `;

    const panel = document.createElement('section');
    panel.id = 'jmc-inventory-panel';
    panel.hidden = true;
    panel.style.cssText = `
      position:fixed;
      left:12px;
      top:300px;
      z-index:9999;
      width:min(350px,calc(100vw - 20px));
      max-height:70dvh;
      overflow-y:auto;
      box-sizing:border-box;
      padding:20px;
      background:rgba(13,27,45,.98);
      color:#f6f6f6;
      border:1px solid #c3a475;
      border-radius:17px;
      box-shadow:0 15px 60px #0009;
      font:14px Arial,sans-serif;
    `;

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <strong style="font-size:19px">🎒 내 인벤토리</strong>
        <button type="button" id="jmc-inventory-close" aria-label="인벤토리 닫기"
          style="border:0;background:transparent;color:#fff;font-size:22px;cursor:pointer">×</button>
      </div>
      <p style="color:#d9b779;margin:20px 0 8px">🐋 고래의 결정</p>
      <div id="jmc-inventory-slots"
        style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px"></div>
      <p id="jmc-inventory-count"
        style="text-align:center;color:#d4dceb;font-size:13px"></p>
      <button type="button" id="jmc-inventory-craft"
        style="width:100%;padding:13px;background:#dfc18d;color:#192838;border:0;border-radius:10px;font-weight:800;cursor:pointer">
        5개 조합하기
      </button>
      <p id="jmc-inventory-notice"
        style="line-height:1.6;color:#b5c8df;font-size:12px"></p>
      <hr style="border:0;border-top:1px solid #344358;margin:18px 0">

      <strong style="font-size:16px">
        🎁 내 행운의 선물상자
      </strong>

      <p style="font-size:12px;color:#b5c8df">
        선물상자를 한 번 누르면 개봉 확인창이 나타납니다.
        승인하면 즉시 개봉하고 기프티콘을 확인할 수 있습니다.
      </p>

      <div id="jmc-gift-boxes"
        style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:14px 0">
      </div>

      <hr style="border:0;border-top:1px solid #344358;margin:18px 0">

      <strong style="font-size:16px">
        🎟️ 내 기프티콘
      </strong>

      <div id="jmc-my-coupons"
        style="font-size:12px;line-height:1.65;margin-top:12px">
      </div>

<div id="jmc-inventory-history" hidden
  style="display:none">
</div>
    `;

    document.body.append(toggle, panel);

    // 모바일: 가방 이모지 없이 ITEM / 숫자 2줄.
    // PC: 가방 아이콘 포함. 모바일 버튼은 정확히 42px 높이.
    const style = document.createElement('style');
    style.textContent = `
      #jmc-inventory-toggle .jmc-item-content {
        display:flex;
        flex-direction:column;
        align-items:center;
        justify-content:center;
        gap:2px;
        width:100%;
        height:100%;
        margin:0;
        padding:0;
        box-sizing:border-box;
        line-height:1;
      }
      #jmc-inventory-toggle .jmc-item-icon {
        display:block;
        height:19px;
        line-height:19px;
        font-size:17px;
      }
      #jmc-inventory-toggle .jmc-item-label {
        display:block;
        height:12px;
        line-height:12px;
        font-size:10px;
        font-weight:800;
        letter-spacing:.4px;
        color:#f5cf87;
      }
      #jmc-inventory-toggle .jmc-item-count {
        display:block;
        height:18px;
        line-height:18px;
        font-size:16px;
        font-weight:800;
        color:#fff;
        font-variant-numeric:tabular-nums;
      }
      @media (max-width:980px), (pointer:coarse) {
        #jmc-inventory-toggle .jmc-item-icon { display:none !important; }
        #jmc-inventory-toggle .jmc-item-content { gap:2px; }
        #jmc-inventory-toggle .jmc-item-label { font-size:10px; }
        #jmc-inventory-toggle .jmc-item-count { font-size:15px; }
      }
    `;
    document.head.appendChild(style);

    const craftButton = $('jmc-inventory-craft');
    const note = $('jmc-inventory-notice');
       let state = {
      enabled: false,
      count: 0,
      crafts: [],
      boxes: [],
      coupons: []
    };

    let openingBoxId = null;
    let craftPending = false;
    let craftTimeoutId = null;

    function finishCraftRequest() {
      if (craftTimeoutId !== null) {
        clearTimeout(craftTimeoutId);
        craftTimeoutId = null;
      }
      craftPending = false;
      craftButton.textContent = '5개 조합하기';
      renderCraftButton();
    }

    function renderCraftButton() {
      const count = Math.max(0, Math.floor(Number(state.count) || 0));
      const available = state.enabled === true && count >= REQUIRED_COUNT;
      craftButton.disabled = craftPending || !available;
      craftButton.style.opacity = craftButton.disabled ? '.45' : '1';
      craftButton.style.cursor = craftButton.disabled ? 'not-allowed' : 'pointer';
      craftButton.textContent = craftPending ? '조합 처리 중...' : '5개 조합하기';
    }

    function isMobile() {
      return window.matchMedia('(max-width:980px)').matches;
    }

    // 모바일에서는 숨긴 HP의 DOM 좌표를 절대 참조하지 않는다.
    // ITEM을 게임 화면의 상단에 고정하면 미사일/실드가 ITEM을 따라간다.
    // CSS important 위치를 사용해 외부 index.html 위치 스크립트와 경쟁하지 않는다.
    let mobileAnchor = null;
    let mobileAnchorViewport = '';
    function alignInventoryToHp() {
      const mobile = isMobile();
      const gap = mobile ? 4 : 8;
      const buttonHeight = mobile ? 42 : 72;
      const hp = $('jmc-hp-hud');
      const scene = $('scene');
      const rect = mobile
        ? scene?.getBoundingClientRect()
        : hp?.getBoundingClientRect();

      let left, top, width;
      if (mobile) {
        // 조이스틱을 움직일 때 주소창 높이·scroll에 따라 좌표가 튀는 것을 방지.
        const viewportKey = `${window.innerWidth}`;
        if (!mobileAnchor || mobileAnchorViewport !== viewportKey) {
          const sceneLeft = rect && Number.isFinite(rect.left) ? rect.left : 0;
          const sceneTop = rect && Number.isFinite(rect.top) ? rect.top : 0;
          mobileAnchor = {
            left: Math.max(8, Math.round(sceneLeft + 8)),
            top: Math.max(8, Math.round(sceneTop + 8))
          };
          mobileAnchorViewport = viewportKey;
        }
        left = mobileAnchor.left;
        top = mobileAnchor.top;
        width = 52;
      } else {
        mobileAnchor = null;
        mobileAnchorViewport = '';
        // PC는 HP 아래에 표시하되 숨겨진 HUD/화면 밖 좌표는 무시한다.
        const validHp = rect && rect.width > 0 && rect.height > 0 &&
          Number.isFinite(rect.left) && Number.isFinite(rect.bottom);
        const rawLeft = validHp ? rect.left : 12;
        const rawTop = validHp ? rect.bottom + gap : 220;
        width = validHp ? rect.width : 62;
        left = Math.max(8,Math.min(rawLeft,Math.max(8,window.innerWidth-width-8)));
        top = Math.max(8,Math.min(rawTop,Math.max(8,window.innerHeight-buttonHeight-8)));
      }

      // 이미 동일한 위치면 스타일을 다시 쓰지 않는다 (깜빡임 및 layout 최소화).
      const set = (prop,value,priority='') => {
        if (toggle.style.getPropertyValue(prop) !== value ||
            toggle.style.getPropertyPriority(prop) !== priority) {
          toggle.style.setProperty(prop,value,priority);
        }
      };
      // PC에서는 이전 모바일 important 값을 포함해 위치를 확실하게 복원.
      const priority = mobile ? 'important' : '';
      set('left',`${Math.max(0,Math.round(left))}px`,priority);
      set('top',`${Math.max(0,Math.round(top))}px`,priority);
      set('width',`${width}px`,priority);
      set('height',`${buttonHeight}px`,priority);
      set('min-height',`${buttonHeight}px`,priority);
      set('padding',mobile?'3px 2px':'5px 2px',priority);

      if (mobile) {
        const viewport = window.visualViewport;
        const vw = viewport?.width || window.innerWidth;
        const vh = viewport?.height || window.innerHeight;
        const panelWidth = Math.max(240, Math.min(350,vw-16));
        panel.style.width = `${panelWidth}px`;
        panel.style.left = `${Math.max(8,(vw-panelWidth)/2)}px`;
        panel.style.top = `${Math.max(8,(vh-Math.min(vh-32,580))/2)}px`;
        panel.style.maxHeight = `${Math.max(180,vh-32)}px`;
        panel.style.overflowY = 'auto';
        return;
      }

      // PC 위치/패널 동작은 기존 규칙 유지.
      const panelWidth = Math.min(350,window.innerWidth-20);
      const belowTop = top + buttonHeight + gap;
      const panelLeft = Math.min(Math.max(8,left),Math.max(8,window.innerWidth-panelWidth-8));
      panel.style.width = `${panelWidth}px`;
      panel.style.left = `${panelLeft}px`;
      panel.style.top = `${Math.max(8,belowTop)}px`;
      const panelTop = Number.parseFloat(panel.style.top)||8;
      panel.style.maxHeight = `${Math.max(100,window.innerHeight-panelTop-8)}px`;
    }

    let alignmentPending = false;
    function refreshInventoryPosition() {
      // 조이스틱 드래그 중에는 브라우저 뷰포트 변동을 레이아웃에 반영하지 않는다.
      if (isMobile() && document.documentElement.classList.contains('jmc-joystick-active')) return;
      if (alignmentPending) return;
      alignmentPending = true;
      requestAnimationFrame(() => {
        alignmentPending = false;
        alignInventoryToHp();
      });
    }

    window.addEventListener('resize', refreshInventoryPosition);
    window.addEventListener('scroll', refreshInventoryPosition, {passive:true});
    window.visualViewport?.addEventListener('resize', refreshInventoryPosition);
    window.addEventListener('load', refreshInventoryPosition);

    // HP HUD가 뒤늦게 생성되거나 높이가 바뀌는 경우 위치 동기화.
    const hpObserver = new ResizeObserver(refreshInventoryPosition);
    const hp = $('jmc-hp-hud');
    if (hp) {
      hpObserver.observe(hp);
    } else {
      const observer = new MutationObserver(() => {
        const node = $('jmc-hp-hud');
        if (!node) return;
        hpObserver.observe(node);
        observer.disconnect();
        refreshInventoryPosition();
      });
      observer.observe(document.body, {childList:true,subtree:true});
    }
    refreshInventoryPosition();

    function createScaleIcon() {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      canvas.style.cssText = 'width:34px;height:34px;display:block;margin:auto';

      const ctx = canvas.getContext('2d');
      const scale = new Path2D();
      scale.moveTo(105, 13);
      scale.bezierCurveTo(111, 33, 114, 67, 95, 88);
      scale.bezierCurveTo(74, 109, 42, 113, 13, 116);
      scale.bezierCurveTo(22, 87, 25, 57, 48, 39);
      scale.bezierCurveTo(66, 25, 91, 24, 105, 13);
      scale.closePath();

      // 심해빛 외곽 발광
      ctx.save();
      ctx.shadowColor = '#00eaff';
      ctx.shadowBlur = 17;
      ctx.fillStyle = '#073c65';
      ctx.fill(scale);
      ctx.restore();

      // 심해 남색과 청록색 그라디언트
      const gradient = ctx.createLinearGradient(30, 20, 100, 112);
      gradient.addColorStop(0, '#8fffff');
      gradient.addColorStop(0.18, '#18b9e5');
      gradient.addColorStop(0.38, '#126ca5');
      gradient.addColorStop(0.65, '#123e79');
      gradient.addColorStop(0.85, '#0a285a');
      gradient.addColorStop(1, '#041329');
      ctx.fillStyle = gradient;
      ctx.fill(scale);

      // 결정 표면의 심해 결
      ctx.save();
      ctx.clip(scale);
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(30 + i * 9, 29 + i * 11);
        ctx.bezierCurveTo(
          55 + i * 6, 38 + i * 9,
          84 + i * 3, 49 + i * 9,
          108 - i * 4, 63 + i * 8
        );
        ctx.strokeStyle = i % 2 === 0
          ? 'rgba(77,240,255,0.55)'
          : 'rgba(174,181,255,0.35)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // 수중 광택
      const shine = ctx.createRadialGradient(47, 43, 2, 65, 65, 76);
      shine.addColorStop(0, 'rgba(155,255,255,0.65)');
      shine.addColorStop(0.35, 'rgba(0,217,255,0.18)');
      shine.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shine;
      ctx.fillRect(0, 0, 128, 128);

      const particles = [
        [83,32,2.1], [93,47,1.5], [72,57,1.8],
        [100,68,1.5], [54,78,1.7], [70,91,1.3], [37,97,1.4]
      ];
      for (const [x, y, r] of particles) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#8dfaff';
        ctx.shadowColor = '#00eaff';
        ctx.shadowBlur = 9;
        ctx.fill();
      }
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#48eaff';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#00cfff';
      ctx.shadowBlur = 8;
      ctx.stroke(scale);
      ctx.restore();
      return canvas;
    }

    toggle.onclick = () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) refreshInventoryPosition();
    };
    $('jmc-inventory-close').onclick = () => { panel.hidden = true; };

    function render() {
      const count = Math.max(0,Math.floor(Number(state.count)||0));
      const enabled = state.enabled === true;

      // 깨진 중복 템플릿을 제거한 단일 ITEM 버튼 구조.
      toggle.innerHTML = `
        <span class="jmc-item-content">
          <span class="jmc-item-icon" aria-hidden="true">🎒</span>
          <span class="jmc-item-label">ITEM</span>
          <strong class="jmc-item-count">${count}</strong>
        </span>
      `;
      toggle.setAttribute('aria-label', `인벤토리 열기, 고래의 결정 ${count}개`);
      $('jmc-inventory-count').textContent =
        `보유 ${count}개 · 조합까지 ${Math.max(0, REQUIRED_COUNT-count)}개 필요`;

      const slots = $('jmc-inventory-slots');
      slots.replaceChildren();
      for (let i=0;i<REQUIRED_COUNT;i++) {
        const filled = i < Math.min(REQUIRED_COUNT,count);
        const el = document.createElement('span');
        el.style.cssText = `
          display:flex;align-items:center;justify-content:center;
          height:66px;border-radius:9px;
          border:1px solid ${filled?'#58bce8':'#5b6e82'};
          background:${filled?'#203f61':'#152336'};
          box-shadow:${filled?'inset 0 0 12px rgba(44,170,240,.25)':'none'};
          font-size:20px;
        `;
        if (filled) {
          const icon = createScaleIcon();
          icon.title = ITEM_NAME;
          el.title = ITEM_NAME;
          el.append(icon);
        } else {
          el.textContent = '·';
        }
        slots.append(el);
      }

      renderCraftButton();
note.textContent = enabled
  ? `${ITEM_NAME} ${REQUIRED_COUNT}개를 조합하면 행운의 선물상자 1개가 생성됩니다.`
  : '정식 아이템 보관을 사용하려면 서버에 PostgreSQL 연결이 필요합니다.';

      renderGiftBoxes();
      renderMyCoupons();

      // 과거 교환 신청 기록만 별도 보관
      const history = $('jmc-inventory-history');

      history.replaceChildren();

      if (!state.crafts?.length) {
        history.textContent =
          '이전 교환 신청 기록이 없습니다.';
      } else {
        for (const entry of state.crafts) {
          const div = document.createElement('div');

          div.style.cssText = `
            padding:9px 0;
            border-bottom:1px solid #354358;
            overflow-wrap:anywhere;
            white-space:pre-wrap;
          `;

          const parsedDate = entry.created_at
            ? new Date(entry.created_at)
            : null;

          const date = parsedDate &&
            Number.isFinite(parsedDate.getTime())
              ? parsedDate.toLocaleString('ko-KR')
              : '날짜 정보 없음';

          const statusText =
            entry.status === 'paid'
              ? '✅ 지급 완료'
              : '🕒 지급 대기';

          div.textContent =
            `${statusText} · ${date}\n교환번호: ${entry.id}`;

          history.append(div);
        }
      }
    }
    // ========================================
    // 행운의 선물상자 / 기프티콘 보관함
    // ========================================

    // 선물상자는 게임 화면 안의 전용 레이어에서 확인하고 개봉한다.
    // 서버의 추첨·재고·소유권 검증은 기존 WebSocket 요청을 그대로 사용한다.
    let boxRequestTimeout = null;
    const gameScene = document.getElementById('scene');
    const giftLayer = document.createElement('div');
    giftLayer.id = 'jmc-gift-open-layer';
    giftLayer.hidden = true;
    giftLayer.setAttribute('role', 'dialog');
    giftLayer.setAttribute('aria-modal', 'true');
    giftLayer.setAttribute('aria-label', '아이템 조합 및 선물상자 개봉');
    giftLayer.innerHTML = `
      <div class="jmc-gift-dialog">
        <div class="jmc-gift-emoji" aria-hidden="true">🎁</div>
        <h2 id="jmc-gift-title">행운의 선물상자</h2>
        <p id="jmc-gift-message">선물상자를 오픈하시겠습니까?</p>
        <div id="jmc-gift-prize"></div>
        <div class="jmc-gift-actions">
          <button type="button" id="jmc-gift-cancel">취소</button>
          <button type="button" id="jmc-gift-confirm">오픈하기</button>
          <button type="button" id="jmc-gift-done" hidden>확인</button>
        </div>
      </div>`;
    (gameScene || document.body).appendChild(giftLayer);

    const giftStyle = document.createElement('style');
    giftStyle.id = 'jmc-gift-open-style';
    giftStyle.textContent = `
      #jmc-gift-open-layer[hidden], #jmc-gift-open-layer [hidden] { display:none !important; }
      #jmc-gift-open-layer {
        position:${gameScene ? 'absolute' : 'fixed'};
        inset:0; z-index:10050;
        display:flex; align-items:center; justify-content:center;
        box-sizing:border-box; padding:14px;
        background:rgba(2,9,20,.84); backdrop-filter:blur(7px);
        -webkit-backdrop-filter:blur(7px);
        overflow-y:auto; overscroll-behavior:contain;
        touch-action:pan-y;
      }
      #jmc-gift-open-layer .jmc-gift-dialog {
        width:min(370px,100%); max-height:100%; overflow-y:auto;
        box-sizing:border-box; padding:22px 16px;
        border:1px solid #d9b977; border-radius:18px;
        background:linear-gradient(165deg,#172c45,#0a1625);
        color:#f7f1e6; text-align:center;
        box-shadow:0 12px 48px #000b, 0 0 32px #d9b97722;
        -webkit-overflow-scrolling:touch;
      }
      #jmc-gift-open-layer .jmc-gift-emoji {font-size:57px;line-height:1.3;margin-bottom:6px;}
      #jmc-gift-open-layer h2 {margin:8px 0 12px;font-size:20px;color:#f5d79b;}
      #jmc-gift-open-layer p {margin:10px 0 16px;font-size:14px;line-height:1.7;white-space:pre-line;overflow-wrap:anywhere;}
      #jmc-gift-prize {font-size:15px;color:#fff;overflow-wrap:anywhere;}
      #jmc-gift-prize img {display:block;max-width:100%;max-height:180px;object-fit:contain;margin:12px auto 6px;border-radius:8px;background:#fff;}
      #jmc-gift-open-layer .jmc-gift-actions {display:flex;gap:9px;justify-content:center;margin-top:12px;}
      #jmc-gift-open-layer button {flex:1;max-width:165px;min-height:45px;border:1px solid #c9ad7d;border-radius:10px;background:#20344b;color:#f5e5cb;font-size:14px;font-weight:800;cursor:pointer;touch-action:manipulation;}
      #jmc-gift-confirm, #jmc-gift-done {background:#e4c588 !important;color:#162638 !important;}
      #jmc-gift-open-layer button:disabled {opacity:.55;cursor:wait;}
      @media (max-width:600px) {#jmc-gift-open-layer .jmc-gift-dialog {padding:17px 12px;} #jmc-gift-open-layer .jmc-gift-emoji {font-size:46px;} #jmc-gift-open-layer h2 {font-size:17px;}}
    `;
    document.head.appendChild(giftStyle);

    const giftTitle = $('jmc-gift-title');
    const giftMessage = $('jmc-gift-message');
    const giftPrize = $('jmc-gift-prize');
    const giftCancel = $('jmc-gift-cancel');
    const giftConfirm = $('jmc-gift-confirm');
    const giftDone = $('jmc-gift-done');
    let selectedGiftBoxId = null;

    function clearBoxRequestTimeout() {
      if (boxRequestTimeout !== null) {
        clearTimeout(boxRequestTimeout);
        boxRequestTimeout = null;
      }
    }

    function showGiftDialog(mode, message, coupon = null) {
      giftLayer.hidden = false;
      giftLayer.dataset.mode = mode;
      giftTitle.textContent = mode === 'result'
        ? '🎉 선물상자 개봉 완료!'
        : mode === 'craft-result' ? '🎉 조합 성공!'
        : mode.startsWith('craft-') ? '고래의 결정 조합'
        : '행운의 선물상자';
      giftLayer.querySelector('.jmc-gift-emoji').textContent = mode.startsWith('craft-') ? '💎' : '🎁';
      giftMessage.textContent = message;
      giftPrize.replaceChildren();
      const isConfirm = mode === 'confirm' || mode === 'craft-confirm';
      const isLoading = mode === 'loading' || mode === 'craft-loading';
      giftCancel.hidden = !isConfirm;
      giftConfirm.hidden = !isConfirm && !isLoading;
      giftConfirm.disabled = isLoading;
      giftConfirm.textContent = mode === 'craft-confirm' ? '조합하기'
        : mode === 'craft-loading' ? '조합 처리 중...'
        : mode === 'loading' ? '개봉 처리 중...' : '오픈하기';
      giftDone.hidden = isConfirm || isLoading;
      if (coupon && mode === 'result') {
        const label = document.createElement('strong');
        label.textContent = `${coupon.brand || ''} ${coupon.title || ''}`.trim() || '기프티콘 당첨';
        giftPrize.appendChild(label);
        if (typeof coupon.image_data === 'string' &&
            /^data:image\/(?:png|jpeg|webp);base64,/.test(coupon.image_data)) {
          const image = document.createElement('img');
          image.src = coupon.image_data;
          image.alt = '당첨 기프티콘 바코드';
          giftPrize.appendChild(image);
        }
      }
      if (gameScene) {
        // 인벤토리는 화면을 가릴 수 있으므로 닫고 게임 화면에서 확인한다.
        panel.hidden = true;
        gameScene.scrollIntoView({block:'center',behavior:'auto'});
      }
    }

    function closeGiftDialog() {
      if (openingBoxId || craftPending) return; // 서버 처리 중 중복 요청 방지
      giftLayer.hidden = true;
      selectedGiftBoxId = null;
      panel.hidden = false;
      refreshInventoryPosition();
    }

    giftCancel.onclick = closeGiftDialog;
    giftDone.onclick = closeGiftDialog;

    function openGiftBox(boxId) {
      if (!boxId || openingBoxId) return;
      selectedGiftBoxId = boxId;
      showGiftDialog('confirm', '행운의 선물상자를 오픈하시겠습니까?');
    }

    giftConfirm.onclick = () => {
      if (giftLayer.dataset.mode === 'craft-confirm') {
        if (craftPending || openingBoxId || !state.enabled || state.count < REQUIRED_COUNT) {
          showGiftDialog('error', '조합 가능한 고래의 결정 수량을 확인해 주세요.');
          return;
        }
        craftPending = true;
        renderCraftButton();
        showGiftDialog('craft-loading', '고래의 결정 5개를 조합하고 있습니다.');
        craftTimeoutId = setTimeout(() => {
          if (!craftPending) return;
          finishCraftRequest();
          showGiftDialog('error', '조합 결과를 확인하지 못했습니다.\n인벤토리를 확인한 후 다시 시도해 주세요.');
        }, 15000);
        window.dispatchEvent(new Event('jmc-inventory-craft'));
        return;
      }
      if (!selectedGiftBoxId || openingBoxId) return;
      const boxId = selectedGiftBoxId;
      openingBoxId = boxId;
      showGiftDialog('loading', '기프티콘 지급 결과를 확인하고 있습니다.');
      // 서버 응답이 없으면 오류 안내. 중복 개봉을 자동 재요청하지 않는다.
      clearBoxRequestTimeout();
      boxRequestTimeout = setTimeout(() => {
        if (!openingBoxId) return;
        openingBoxId = null;
        showGiftDialog('error', '서버 응답을 확인하지 못했습니다.\n인벤토리를 다시 확인한 후 재시도해 주세요.');
      }, 20000);
      window.dispatchEvent(new CustomEvent('jmc-inventory-box-open', {detail:{boxId}}));
    };

    function renderGiftBoxes() {
      const container = $('jmc-gift-boxes');

      container.replaceChildren();

      const boxes = Array.isArray(state.boxes)
        ? state.boxes
        : [];

      if (!boxes.length) {
        const empty = document.createElement('p');
        empty.textContent =
          '보관 중인 선물상자가 없습니다.';
        empty.style.cssText =
          'grid-column:1/-1;color:#a7b9ce;font-size:12px';

        container.append(empty);
        return;
      }

      for (const box of boxes) {
        const button = document.createElement('button');

        button.type = 'button';
        button.title = '한 번 눌러 선물상자 열기';
        button.style.cssText = `
          display:flex;
          flex-direction:column;
          align-items:center;
          justify-content:center;
          gap:7px;
          padding:15px 5px;
          min-height:110px;
          border:1px solid #c5a66e;
          border-radius:12px;
          background:linear-gradient(145deg,#263b57,#15253a);
          color:#fff;
          cursor:pointer;
          touch-action:manipulation;
        `;

        const icon = document.createElement('span');
        icon.textContent = '🎁';
        icon.style.fontSize = '37px';

        const label = document.createElement('span');
        label.textContent = '미개봉';
        label.style.cssText =
          'font-size:12px;font-weight:700;color:#f4d49f';

        button.append(icon, label);

        // PC 클릭과 iPhone 탭 모두 한 번으로 개봉 확인창 표시
        button.setAttribute('aria-label', '행운의 선물상자 개봉 확인');
        button.title = '한 번 눌러 선물상자 개봉';
        button.addEventListener('click', () => openGiftBox(box.id));

        container.append(button);
      }
    }

    // 기프티콘 표시 상태만 브라우저에 저장. 지급받은 쿠폰 원본은 서버에 보존한다.
    const COUPON_VIEW_KEY = 'jmc-coupon-view-v1';
    const COUPON_PAGE_SIZE = 5;
    let couponTab = 'active';
    let couponPage = 1;
    let expandedCouponId = null;
    let couponView = {};
    try {
      const stored = JSON.parse(localStorage.getItem(COUPON_VIEW_KEY) || '{}');
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) couponView = stored;
    } catch {}

    function setCouponView(id, value) {
      couponView[String(id)] = value;
      try { localStorage.setItem(COUPON_VIEW_KEY, JSON.stringify(couponView)); }
      catch (error) { console.warn('[JMC] 기프티콘 보기 상태 저장 실패:', error); }
      couponPage = 1;
      expandedCouponId = null;
      renderMyCoupons();
    }

    function couponButton(label, onClick, primary = false) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = `
        padding:9px 10px;border-radius:8px;cursor:pointer;font-size:12px;
        font-weight:700;border:1px solid ${primary ? '#d8ba80' : '#526780'};
        background:${primary ? '#d8ba80' : '#15283e'};
        color:${primary ? '#172638' : '#eff5fb'};
        touch-action:manipulation;
      `;
      button.addEventListener('click', onClick);
      return button;
    }

    function renderMyCoupons() {
      const container = $('jmc-my-coupons');
      if (!container) return;
      container.replaceChildren();

      const coupons = Array.isArray(state.coupons) ? state.coupons : [];
      const statusOf = coupon => couponView[String(coupon.id)] || 'active';
      const groups = {
        active: coupons.filter(c => statusOf(c) === 'active'),
        archive: coupons.filter(c => statusOf(c) === 'archive'),
        trash: coupons.filter(c => statusOf(c) === 'trash')
      };

      // 페이지별 5개만 표시하며 쿠폰의 원본 배열·바코드는 변경하지 않는다.
      const tabs = document.createElement('div');
      tabs.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;';
      for (const [key, label] of [
        ['active', '보유'], ['archive', '보관함'], ['trash', '삭제함']
      ]) {
        const tab = couponButton(`${label} ${groups[key].length}`, () => {
          couponTab = key;
          couponPage = 1;
          expandedCouponId = null;
          renderMyCoupons();
        }, couponTab === key);
        tab.setAttribute('aria-pressed', String(couponTab === key));
        tabs.append(tab);
      }
      container.append(tabs);

      const info = document.createElement('p');
      info.style.cssText = 'margin:5px 0 12px;color:#aabed4;font-size:11px;line-height:1.5;';
      info.textContent = '쿠폰은 서버에 보관됩니다. 보관·삭제함 이동은 이 브라우저의 목록 표시만 변경합니다.';
      container.append(info);

      const selected = [...groups[couponTab]];
      // 유효기간이 가까운 쿠폰을 먼저 보여준다. 날짜가 없으면 뒤쪽에 표시.
      selected.sort((a,b) => {
        const aTime = Date.parse(a.expires_at || '') || Infinity;
        const bTime = Date.parse(b.expires_at || '') || Infinity;
        return aTime - bTime;
      });

      if (!selected.length) {
        const empty = document.createElement('p');
        empty.style.cssText = 'color:#a7b9ce;padding:18px 0;text-align:center;';
        empty.textContent = couponTab === 'active'
          ? '보유 중인 기프티콘이 없습니다.'
          : couponTab === 'archive'
            ? '보관함이 비어 있습니다.'
            : '삭제함이 비어 있습니다.';
        container.append(empty);
        return;
      }

      const pages = Math.ceil(selected.length / COUPON_PAGE_SIZE);
      couponPage = Math.min(Math.max(1, couponPage), pages);
      const visible = selected.slice((couponPage - 1) * COUPON_PAGE_SIZE, couponPage * COUPON_PAGE_SIZE);

      for (const coupon of visible) {
        const id = String(coupon.id);
        const card = document.createElement('div');
        card.style.cssText = `
          padding:12px;margin:10px 0;border:1px solid #52637a;
          border-radius:12px;background:#17283e;overflow-wrap:anywhere;
        `;
        const summary = document.createElement('div');
        summary.style.cssText = 'display:flex;gap:10px;align-items:center;';
        const mini = document.createElement('div');
        mini.style.cssText = `
          width:54px;height:54px;min-width:54px;border-radius:9px;
          border:1px solid #425975;background:#233951;
          display:flex;align-items:center;justify-content:center;
          overflow:hidden;font-size:27px;
        `;
        const hasImage = typeof coupon.image_data === 'string' &&
          /^data:image\/(?:png|jpeg|webp);base64,/.test(coupon.image_data);
        if (hasImage) {
          const thumbnail = document.createElement('img');
          thumbnail.src = coupon.image_data;
          thumbnail.alt = '쿠폰 미리보기';
          thumbnail.loading = 'lazy';
          thumbnail.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#fff;';
          mini.append(thumbnail);
        } else mini.textContent = '🎟️';

        const body = document.createElement('div');
        body.style.cssText = 'min-width:0;flex:1;';
        const name = document.createElement('strong');
        name.textContent = `${coupon.brand || ''} · ${coupon.title || ''}`.replace(/^ · | · $/g, '') || '기프티콘';
        name.style.cssText = 'display:block;color:#f5d69e;font-size:13px;line-height:1.5;';
        body.append(name);
        if (coupon.expires_at) {
          const date = new Date(coupon.expires_at);
          if (!Number.isNaN(date.getTime())) {
            const expiration = document.createElement('small');
            expiration.textContent = `유효기간 ${date.toLocaleDateString('ko-KR')}` +
              (date.getTime() < Date.now() ? ' · 만료' :
                date.getTime() - Date.now() <= 7 * 86400000 ? ' · 만료 임박' : '');
            expiration.style.cssText = 'display:block;color:#aebfd2;margin-top:3px;';
            body.append(expiration);
          }
        }
        summary.append(mini, body);
        card.append(summary);

        const buttons = document.createElement('div');
        buttons.style.cssText = 'display:flex;flex-wrap:wrap;gap:7px;margin-top:12px;';
        const expanded = expandedCouponId === id;
        buttons.append(couponButton(expanded ? '상세 닫기' : '상세 / 바코드', () => {
          expandedCouponId = expanded ? null : id;
          renderMyCoupons();
        }, true));

        if (couponTab === 'active') {
          buttons.append(couponButton('보관', () => setCouponView(id, 'archive')));
          buttons.append(couponButton('삭제', () => {
            if (confirm('이 기프티콘을 목록에서 숨기고 삭제함으로 이동할까요?\n서버의 기프티콘과 바코드는 삭제되지 않습니다.')) {
              setCouponView(id, 'trash');
            }
          }));
        } else {
          buttons.append(couponButton('보유로 복구', () => setCouponView(id, 'active')));
          if (couponTab === 'archive') {
            buttons.append(couponButton('삭제함으로', () => {
              if (confirm('이 기프티콘을 삭제함으로 이동할까요?')) setCouponView(id, 'trash');
            }));
          } else {
            buttons.append(couponButton('보관함으로', () => setCouponView(id, 'archive')));
          }
        }
        card.append(buttons);

        if (expanded) {
          const details = document.createElement('div');
          details.style.cssText = 'margin-top:12px;padding-top:12px;border-top:1px solid #3b5068;';
          if (hasImage) {
            const image = document.createElement('img');
            image.src = coupon.image_data;
            image.alt = '기프티콘 바코드';
            image.style.cssText = `
              display:block;width:100%;max-height:330px;object-fit:contain;
              background:#fff;border-radius:8px;margin-bottom:10px;
            `;
            details.append(image);
            const save = couponButton('📥 기프티콘 이미지 저장', async () => {
              try {
                const response = await fetch(coupon.image_data);
                const blob = await response.blob();
                const objectUrl = URL.createObjectURL(blob);
                const ext = blob.type.includes('jpeg') ? 'jpg' :
                  blob.type.includes('webp') ? 'webp' : 'png';
                const brand = String(coupon.brand || 'gift').replace(/[\\/:*?"<>|]/g, '_');
                const link = document.createElement('a');
                link.href = objectUrl;
                link.download = `${brand}_기프티콘_${id}.${ext}`;
                document.body.append(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
              } catch (error) {
                console.error('[JMC] 기프티콘 이미지 저장 실패:', error);
                showGiftDialog('error', '이미지를 저장하지 못했습니다.\n바코드 이미지를 길게 눌러 저장해 주세요.');
              }
            }, true);
            save.style.width = '100%';
            details.append(save);
          } else {
            const code = document.createElement('p');
            code.textContent = `쿠폰번호: ${coupon.coupon_code || ''}`;
            code.style.cssText = 'color:#fff;font-size:13px;font-weight:700;user-select:text;';
            details.append(code);
          }
          card.append(details);
        }
        container.append(card);
      }

      if (pages > 1) {
        const pager = document.createElement('div');
        pager.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:12px;margin:15px 0 0;';
        const prev = couponButton('이전', () => { couponPage--; expandedCouponId = null; renderMyCoupons(); });
        prev.disabled = couponPage <= 1;
        prev.style.opacity = prev.disabled ? '.45' : '1';
        const next = couponButton('다음', () => { couponPage++; expandedCouponId = null; renderMyCoupons(); });
        next.disabled = couponPage >= pages;
        next.style.opacity = next.disabled ? '.45' : '1';
        const position = document.createElement('span');
        position.textContent = `${couponPage} / ${pages}`;
        position.style.color = '#dae6f4';
        pager.append(prev, position, next);
        container.append(pager);
      }
    }
    craftButton.onclick = () => {
      if (craftPending || openingBoxId) return;
      const count = Math.max(0, Math.floor(Number(state.count) || 0));
      if (!state.enabled) {
        showGiftDialog('error', '인벤토리에 연결되지 않았습니다. 서버 연결 상태를 확인해 주세요.');
        return;
      }
      if (count < REQUIRED_COUNT) {
        showGiftDialog('error', `고래의 결정이 ${REQUIRED_COUNT - count}개 부족합니다.`);
        return;
      }
      showGiftDialog('craft-confirm', '고래의 결정 5개를 사용해\n행운의 선물상자 1개를 만들까요?');
    };

    window.addEventListener('jmc-inventory', e => {
      const m = e.detail || {};

      if (m.type === 'inventory_state') {
        state = {
          enabled: m.enabled === true,
          count: Math.max(
            0,
            Math.floor(Number(m.count) || 0)
          ),
          crafts: Array.isArray(m.crafts)
            ? m.crafts
            : [],
          boxes: Array.isArray(m.boxes)
            ? m.boxes
            : [],
          coupons: Array.isArray(m.coupons)
            ? m.coupons
            : []
        };

        // 서버 수량이 감소했거나 인벤토리가 비활성화되면 진행 상태 복구.
        if (craftPending && (!state.enabled || state.count < REQUIRED_COUNT)) {
          finishCraftRequest();
        }
        render();

      } else if (m.type === 'inventory_crafted') {
        finishCraftRequest();
        showGiftDialog('craft-result', '행운의 선물상자 1개를 획득했습니다.\n인벤토리에서 상자를 한 번 눌러 열어보세요.');

      } else if (m.type === 'inventory_box_empty') {
        clearBoxRequestTimeout();
        openingBoxId = null;
        showGiftDialog('error', '현재 준비된 기프티콘이 없습니다.\n선물상자는 소모되지 않고 보관됩니다.');

      } else if (m.type === 'inventory_box_opened') {
        clearBoxRequestTimeout();
        openingBoxId = null;
        const coupon = m.coupon || {};
        showGiftDialog('result', '축하합니다! 당첨된 기프티콘은 내 기프티콘에 보관됩니다.', coupon);

      } else if (m.type === 'inventory_notice') {
        const wasOpeningBox = !!openingBoxId;
        clearBoxRequestTimeout();
        openingBoxId = null;
        if (craftPending) finishCraftRequest();

        if (wasOpeningBox) {
          showGiftDialog('error', m.message || '선물상자를 개봉하지 못했습니다.');
        } else {
          showGiftDialog('error', m.message || '인벤토리 오류');
        }

        render();
      }
    });

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded',init);
  } else {
    init();
  }
})();
