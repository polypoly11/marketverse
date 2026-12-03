// JMC whale raid phase 2: server-authoritative dolphin minions.
const DOLPHIN_HP = 500;
const DAMAGE = 5;
const RANGE = 8;
const ATTACK_INTERVAL = 5000;
const WARNING_MS = 800;
const SPEED = 2.2;
const FORMATION_RADIUS = 6.4;
const MIN_SEPARATION = 3.8;
const ORBIT_SPEED = 0.00017;
const SPAWN_POSITIONS = [
  { x: -7, z: -11 },
  { x: 0, z: -5 },
  { x: 7, z: -11 }
];

export function createDolphinSystem({
  clients,
  send,
  broadcast,
  raid,
  shieldSystem,
  presence
}) {
  let raidId = null;
  let spawned = false;
  let units = [];
  let previousTick = Date.now();
  let previousBroadcast = 0;

  function activeUnits() {
    return units.filter(unit => unit.hp > 0);
  }

  function snapshot() {
    return {
      type: 'dolphin_state',
      raidId,
      units: activeUnits().map(unit => ({
        id: unit.id,
        x: unit.x,
        y: 1.25,
        z: unit.z,
        hp: unit.hp,
        maxHp: DOLPHIN_HP
      }))
    };
  }

  const publish = () => broadcast(snapshot());
  const sendSnapshot = ws => send(ws, snapshot());

  function onRaidState(boss) {
    if (!boss || boss.state !== 'active' || !boss.id) {
      if (raidId !== null || units.length) {
        raidId = null;
        spawned = false;
        units = [];
        publish();
      }
      return;
    }

    if (raidId !== boss.id) {
      raidId = boss.id;
      spawned = false;
      units = [];
      publish();
    }

    if (!spawned && boss.hp <= Math.min(5000, boss.maxHp / 2)) {
      spawned = true;
      const now = Date.now();
      units = SPAWN_POSITIONS.map((position, index) => ({
        id: `dolphin-${index + 1}`,
        x: position.x,
        z: position.z,
        hp: DOLPHIN_HP,
        nextAttack: now + ATTACK_INTERVAL + index * 1200,
        formationIndex: index,
        pending: null
      }));
      publish();
      broadcast({ type: 'dolphin_spawn', count: 3 });
    }
  }

  function getTarget(id) {
    if (typeof id !== 'string') return null;
    const unit = activeUnits().find(item => item.id === id);
    return unit ? { id: unit.id, x: unit.x, z: unit.z } : null;
  }

  function hit(id, damage, shotId = null) {
    if (raid.snapshot().state !== 'active') return false;
    const unit = activeUnits().find(item => item.id === id);
    if (!unit) return false;

    const requested = Number(damage);
    if (!Number.isFinite(requested) || requested <= 0) return false;
    const actual = Math.min(120, Math.max(1, Math.floor(requested)));
    unit.hp = Math.max(0, unit.hp - actual);
    if (unit.hp === 0) unit.pending = null;

    broadcast({
      type: 'dolphin_hit',
      id: unit.id,
      hp: unit.hp,
      shotId,
      x: unit.x,
      z: unit.z
    });
    publish();
    return true;
  }

  function collision(shot, x1, z1, x2, z2) {
    if (raid.snapshot().state !== 'active') return null;
    if (Math.abs((Number(shot.y) || 0) - 1.25) > 1.25) return null;

    const dx = x2 - x1;
    const dz = z2 - z1;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-9) return null;

    let nearest = null;
    for (const unit of activeUnits()) {
      const t = Math.max(0, Math.min(1,
        ((unit.x - x1) * dx + (unit.z - z1) * dz) / lengthSq
      ));
      const x = x1 + dx * t;
      const z = z1 + dz * t;
      if (Math.hypot(unit.x - x, unit.z - z) > 0.78) continue;
      if (!nearest || t < nearest.t) nearest = { id: unit.id, t, x, z };
    }
    return nearest;
  }

  function tick() {
    const now = Date.now();
    const dt = Math.max(0, Math.min(0.25, (now - previousTick) / 1000));
    previousTick = now;

    const boss = raid.snapshot();
    onRaidState(boss);
    if (boss.state !== 'active' || !spawned) return;

    const candidates = [...clients.entries()].filter(([, player]) =>
      player.ready && player.hp > 0 && player.npcMode !== 'npc'
    );

    // Do not use CPU for attacks when nobody is active.
    if (!candidates.length) {
      for (const unit of units) unit.pending = null;
      return;
    }

    let moved = false;
    for (const unit of activeUnits()) {
      let nearest = null;
      for (const [ws, player] of candidates) {
        const distance = Math.hypot(player.x - unit.x, player.z - unit.z);
        if (!nearest || distance < nearest.distance) {
          nearest = { ws, player, distance };
        }
      }
      if (!nearest) continue;

      // 각 부하는 같은 이용자를 쫓더라도 서로 다른 120도 위치를 유지한다.
      // 천천히 선회하는 대형으로 겹침을 막고 공격 사거리는 유지한다.
      const orbit = now * ORBIT_SPEED;
      const phase = orbit + unit.formationIndex * Math.PI * 2 / 3;
      let goalX = nearest.player.x + Math.cos(phase) * FORMATION_RADIUS;
      let goalZ = nearest.player.z + Math.sin(phase) * FORMATION_RADIUS;
      // 맵 경계 안에서 대형 유지
      goalX = Math.max(-16, Math.min(16, goalX));
      goalZ = Math.max(-16, Math.min(16, goalZ));
      let moveX = goalX - unit.x;
      let moveZ = goalZ - unit.z;

      // 다른 돌고래와 근접하면 강제로 간격을 벌린다.
      // 순수 추적만 하면 세 마리가 정확히 같은 좌표로 몰릴 수 있다.
      for (const other of activeUnits()) {
        if (other === unit) continue;
        const dx = unit.x - other.x;
        const dz = unit.z - other.z;
        const distance = Math.hypot(dx, dz);
        if (distance < MIN_SEPARATION) {
          const safe = Math.max(distance, 0.05);
          const strength = (MIN_SEPARATION - distance) * 1.75;
          // 좌표가 완전히 겹쳐도 서로 다른 방향으로 분리
          const fallback = phase + (unit.formationIndex + 1) * 0.8;
          moveX += distance < 0.05 ? Math.cos(fallback) * strength : dx / safe * strength;
          moveZ += distance < 0.05 ? Math.sin(fallback) * strength : dz / safe * strength;
        }
      }
      const moveDistance = Math.hypot(moveX, moveZ);
      if (moveDistance > 0.12) {
        const step = Math.min(SPEED * dt, moveDistance);
        const nextX = Math.max(-17, Math.min(17, unit.x + moveX / moveDistance * step));
        const nextZ = Math.max(-17, Math.min(17, unit.z + moveZ / moveDistance * step));
        moved ||= Math.hypot(nextX - unit.x, nextZ - unit.z) > 0.001;
        unit.x = nextX;
        unit.z = nextZ;
      }

      if (unit.pending && now >= unit.pending.executeAt) {
        const pending = unit.pending;
        unit.pending = null;
        const current = [...clients.entries()].find(
          ([, player]) => player.id === pending.targetId
        );
        if (!current) continue;
        const [targetWs, victim] = current;
        if (!victim.ready || victim.hp <= 0 || victim.npcMode === 'npc') continue;
        if (Math.hypot(victim.x - unit.x, victim.z - unit.z) > RANGE) continue;

        // The 800ms warning is the actual hit window: move 1.3m to dodge.
        const dodged = Math.hypot(victim.x - pending.x, victim.z - pending.z) >= 1.3;
        const shielded = !dodged && shieldSystem.blockMissile(victim);

        broadcast({
          type: 'dolphin_attack',
          id: unit.id,
          x: unit.x,
          z: unit.z,
          targetId: victim.id,
          targetX: victim.x,
          targetZ: victim.z,
          dodged,
          shielded
        });

        if (dodged || shielded) continue;
        victim.hp = Math.max(0, victim.hp - DAMAGE);
        send(targetWs, { type: 'hp', hp: victim.hp, maxHp: 100 });
        broadcast({ type: 'player_hp', id: victim.id, hp: victim.hp, maxHp: 100 });
        send(targetWs, { type: 'dolphin_damage', damage: DAMAGE });

        if (victim.hp === 0) {
          victim.ready = false;
          send(targetWs, { type: 'death', message: '사망하셨습니다', hp: 0 });
          targetWs.close(4001, 'HP depleted');
          presence();
        }
        continue;
      }

      if (!unit.pending && now >= unit.nextAttack && nearest.distance <= RANGE) {
        unit.pending = {
          targetId: nearest.player.id,
          executeAt: now + WARNING_MS,
          x: nearest.player.x,
          z: nearest.player.z
        };
        unit.nextAttack = now + ATTACK_INTERVAL;
        broadcast({
          type: 'dolphin_warning',
          id: unit.id,
          x: unit.x,
          z: unit.z,
          targetId: nearest.player.id,
          targetX: nearest.player.x,
          targetZ: nearest.player.z,
          leadMs: WARNING_MS
        });
      }
    }

    if (moved && now - previousBroadcast >= 250) {
      previousBroadcast = now;
      publish();
    }
  }

  const timer = setInterval(tick, 100);
  timer.unref?.();
  onRaidState(raid.snapshot());

  return { onRaidState, sendSnapshot, getTarget, hit, collision };
}
