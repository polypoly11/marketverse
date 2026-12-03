
export function createDolphinClient({
  THREE,
  scene,
  sceneEl,
  removeShot
}) {
  const units = new Map();
  const pulses = [];

  const sphere = new THREE.SphereGeometry(
    1, 12, 9
  );

  const blue = new THREE.MeshStandardMaterial({
    color: 0x49c8ee,
    roughness: 0.5
  });

  const belly = new THREE.MeshStandardMaterial({
    color: 0xc6f5ff,
    roughness: 0.6
  });

  const dark = new THREE.MeshStandardMaterial({
    color: 0x102c46
  });

  const fin = new THREE.MeshStandardMaterial({
    color: 0x1689bc,
    side: THREE.DoubleSide
  });

  function oval(
    parent, material,
    x, y, z,
    sx, sy, sz
  ) {
    const mesh = new THREE.Mesh(sphere, material);

    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);

    return mesh;
  }

  function makeFin(parent, points) {
    const shape = new THREE.Shape();

    shape.moveTo(points[0][0], points[0][1]);

    for (const p of points.slice(1)) {
      shape.lineTo(p[0], p[1]);
    }

    shape.closePath();

    const mesh = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      fin
    );

    parent.add(mesh);
    return mesh;
  }

  function make(id) {
    const root = new THREE.Group();
    const body = new THREE.Group();

    root.add(body);

    oval(body, blue, 0, 0, 0, .75, .31, .33);
    oval(body, blue, .64, -.07, 0, .4, .18, .2);
    oval(body, belly, .14, -.19, 0, .52, .13, .27);

    oval(body, dark, .42, .14, .28, .05, .06, .028);
    oval(body, dark, .42, .14, -.28, .05, .06, .028);

    makeFin(body, [
      [-.22, .22],
      [-.03, .65],
      [.22, .25]
    ]);

    const tail = makeFin(body, [
      [-.65, -.09],
      [-1.12, .22],
      [-.96, -.09],
      [-1.12, -.42]
    ]);

    const left = makeFin(body, [
      [-.12, -.1],
      [-.5, -.5],
      [.19, -.19]
    ]);

    left.position.z = .29;

    const right = left.clone();
    right.position.z = -.29;
    body.add(right);

    const hp = document.createElement('div');

    hp.style.cssText = `
      position:absolute;
      z-index:35;
      pointer-events:none;
      color:white;
      background:rgba(7,24,40,.85);
      border:1px solid #59cce9;
      border-radius:5px;
      padding:2px 5px;
      font:bold 10px Arial;
      white-space:nowrap;
      display:none;
    `;

    sceneEl.appendChild(hp);
    scene.add(root);

    const obj = {
      id,
      root,
      body,
      tail,
      hp,
      x: 0,
      z: 0,
      value: 500,
      initialized: false
    };

    units.set(id, obj);
    return obj;
  }

  function dispose(id) {
    const obj = units.get(id);

    if (!obj) return;

    scene.remove(obj.root);
    obj.hp.remove();
    units.delete(id);
  }

  function applyState(message) {
    const live = new Set();

    for (const data of message.units || []) {
      live.add(data.id);

      const obj = units.get(data.id) || make(data.id);

      obj.x = Number(data.x) || 0;
      obj.z = Number(data.z) || 0;
      obj.value = Math.max(0, Number(data.hp) || 0);

      if (!obj.initialized) {
        obj.root.position.set(obj.x, 1.25, obj.z);
        obj.initialized = true;
      }

      obj.hp.textContent =
        `🐬 ${obj.value} / 500`;
    }

    for (const id of [...units.keys()]) {
      if (!live.has(id)) dispose(id);
    }
  }

  function pulse(x, z, targetX, targetZ) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(.2, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0x72e6ff,
        transparent: true,
        opacity: .9
      })
    );

    mesh.position.set(x, 1.35, z);
    scene.add(mesh);

    pulses.push({
      mesh,
      born: performance.now(),
      from: new THREE.Vector3(x, 1.35, z),
      to: new THREE.Vector3(targetX, 1, targetZ)
    });
  }

  const notice = document.createElement('div');

  notice.style.cssText = `
    position:absolute;
    z-index:65;
    left:50%;
    top:125px;
    transform:translateX(-50%);
    background:rgba(8,33,54,.93);
    border:1px solid #61d8ef;
    border-radius:8px;
    padding:8px 12px;
    color:#d8faff;
    font:bold 12px Arial;
    pointer-events:none;
    display:none;
  `;

  sceneEl.appendChild(notice);

  let noticeUntil = 0;

  function alert(text) {
    notice.textContent = text;
    notice.style.display = 'block';
    noticeUntil = performance.now() + 1900;
  }

  function onMessage(m) {
    if (m.type === 'dolphin_state') {
      applyState(m);
      return true;
    }

    if (m.type === 'dolphin_spawn') {
      alert('🐬 고래의 부하 3마리가 등장했습니다!');
      return true;
    }

    if (m.type === 'dolphin_warning') {
      const obj = units.get(m.id);

      if (obj) obj.body.scale.setScalar(1.15);

      return true;
    }

    if (m.type === 'dolphin_attack') {
      pulse(
        Number(m.x) || 0,
        Number(m.z) || 0,
        Number(m.targetX) || 0,
        Number(m.targetZ) || 0
      );

      return true;
    }

    if (m.type === 'dolphin_hit') {
      if (m.shotId) removeShot(m.shotId);

      const obj = units.get(m.id);

      if (obj) {
        obj.value = m.hp;
        obj.hp.textContent = `🐬 ${m.hp} / 500`;
        obj.body.scale.setScalar(1.17);
      }

      return true;
    }

    if (m.type === 'dolphin_damage') {
      alert(`🐬 돌고래 공격 적중! HP -${m.damage}`);
      return true;
    }

    return false;
  }

  const projected = new THREE.Vector3();

  function update(now, dt, camera, renderer) {
    for (const obj of units.values()) {
      const alpha = Math.min(1, dt * 7);

      obj.root.position.x +=
        (obj.x - obj.root.position.x) * alpha;

      obj.root.position.z +=
        (obj.z - obj.root.position.z) * alpha;

      obj.root.position.y =
        1.25 + Math.sin(now * .003 + obj.x) * .12;

      obj.tail.rotation.y = Math.sin(now * .008) * .33;

      obj.body.scale.lerp(
        new THREE.Vector3(1, 1, 1),
        Math.min(1, dt * 4)
      );

      if (camera && renderer) {
        projected.copy(obj.root.position);
        projected.y += .85;
        projected.project(camera);

        const rect =
          renderer.domElement.getBoundingClientRect();

        const sceneRect =
          sceneEl.getBoundingClientRect();

        const visible =
          projected.z >= -1 && projected.z <= 1;

        obj.hp.style.display =
          visible ? 'block' : 'none';

        if (visible) {
          obj.hp.style.left =
            `${(projected.x + 1) * .5 * rect.width +
            rect.left - sceneRect.left}px`;

          obj.hp.style.top =
            `${(-projected.y + 1) * .5 * rect.height +
            rect.top - sceneRect.top}px`;
        }
      }
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      const t = (now - p.born) / 550;

      if (t >= 1) {
        scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        pulses.splice(i, 1);
        continue;
      }

      p.mesh.position.lerpVectors(
        p.from,
        p.to,
        Math.max(0, t)
      );

      p.mesh.material.opacity = 1 - t;
    }

    if (now >= noticeUntil) {
      notice.style.display = 'none';
    }
  }

  return { onMessage, update };
}
