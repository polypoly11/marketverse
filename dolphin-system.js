
const MAX_HP = 500;
const DAMAGE = 5;
const RANGE = 8;
const ATTACK_MS = 5000;
const WARN_MS = 800;
const SPEED = 2.2;

const START = [
  { x: -4, z: -10 },
  { x: 0, z: -8 },
  { x: 4, z: -10 }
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
  let lastTick = Date.now();
  let lastSync = 0;

  const living = () => units.filter(u => u.hp > 0);

  const serialize = u => ({
    id: u.id,
    x: u.x,
    y: 1.25,
    z: u.z,
    hp: u.hp,
    maxHp: MAX_HP
  });

  const state = () => ({
    type: 'dolphin_state',
    raidId,
    units: living().map(serialize)
  });

  const sync = () => broadcast(state());
  const sendSnapshot = ws => send(ws, state());

  function onRaidState(boss) {
    if (boss.state !== 'active' || !boss.id) {
      if (units.length || raidId) {
        units = [];
        raidId = null;
        spawned = false;
        sync();
      }
      return;
    }

    if (raidId !== boss.id) {
      raidId = boss.id;
      units = [];
      spawned = false;
      sync();
    }

    if (
      !spawned &&
      boss.hp <= Math.min(5000, boss.maxHp / 2)
    ) {
      spawned = true;

      units = START.map((pos, i) => ({
        id: `dolphin-${i + 1}`,
        x: pos.x,
        z: pos.z,
        hp: MAX_HP,
        nextAttack: Date.now() + ATTACK_MS + i * 500,
        pending: null
      }));

      sync();

      broadcast({
        type: 'dolphin_spawn',
        count: 3
      });
    }
  }

  function getTarget(id) {
    const u = units.find(
      v => v.id === id && v.hp > 0
    );

    return u
      ? { id: u.id, x: u.x, z: u.z }
      : null;
  }

  function hit(id, damage, shotId = null) {
    const u = units.find(
      v => v.id === id && v.hp > 0
    );

    if (
      !u ||
      raid.snapshot().state !== 'active'
    ) return false;

    const amount = Math.max(
      1,
      Math.min(120, Number(damage) || 1)
    );

    u.hp = Math.max(0, u.hp - amount);

    broadcast({
      type: 'dolphin_hit',
      id: u.id,
      hp: u.hp,
      shotId,
      x: u.x,
      z: u.z
    });

    sync();
    return true;
  }

  function collision(shot, x1, z1, x2, z2) {
    if (raid.snapshot().state !== 'active') {
      return null;
    }

    if (
      Math.abs((Number(shot.y) || 0) - 1.25) > 1.25
    ) return null;

    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = dx * dx + dz * dz;

    if (len < 1e-9) return null;

    let best = null;

    for (const u of living()) {
      const t = Math.max(
        0,
        Math.min(
          1,
          ((u.x - x1) * dx + (u.z - z1) * dz) / len
        )
      );

      const x = x1 + dx * t;
      const z = z1 + dz * t;

      if (
        Math.hypot(u.x - x, u.z - z) > 0.78
      ) continue;

      if (!best || t < best.t) {
        best = { id: u.id, t, x, z };
      }
    }

    return best;
  }

  function tick() {
    const now = Date.now();
    const dt = Math.min(
      0.25,
      Math.max(0, (now - lastTick) / 1000)
    );

    lastTick = now;

    const boss = raid.snapshot();

    if (
      boss.id !== raidId ||
      boss.state !== 'active'
    ) {
      onRaidState(boss);
      return;
    }

    if (!spawned) onRaidState(boss);
    if (!units.length) return;

    const candidates = [...clients.entries()]
      .filter(([, p]) =>
        p.ready &&
        p.hp > 0 &&
        p.npcMode !== 'npc'
      );

    if (!candidates.length) {
      for (const u of units) {
        u.pending = null;
      }
      return;
    }

    let moved = false;

    for (const u of living()) {
      let nearest = null;

      for (const [ws, p] of candidates) {
        const distance = Math.hypot(
          p.x - u.x,
          p.z - u.z
        );

        if (
          !nearest ||
          distance < nearest.distance
        ) {
          nearest = { ws, p, distance };
        }
      }

      if (!nearest) continue;

      const { p, distance } = nearest;

      // 가까운 이용자를 추적
      if (distance > 5 && distance < 18) {
        const step = Math.min(
          SPEED * dt,
          distance - 4.5
        );

        u.x += (p.x - u.x) / distance * step;
        u.z += (p.z - u.z) / distance * step;
        moved = true;
      }

      // 공격 예고 0.8초가 끝난 경우
      if (u.pending && now >= u.pending.at) {
        const pending = u.pending;
        u.pending = null;

        const target = [...clients.entries()]
          .find(([, player]) =>
            player.id === pending.targetId
          );

        if (!target) continue;

        const [targetWs, victim] = target;

        if (
          !victim.ready ||
          victim.hp <= 0 ||
          victim.npcMode === 'npc'
        ) continue;

        if (
          Math.hypot(
            victim.x - u.x,
            victim.z - u.z
          ) > RANGE
        ) continue;

        // 공격 예고 중 1.3m 이동하면 회피
        const dodged = Math.hypot(
          victim.x - pending.x,
          victim.z - pending.z
        ) >= 1.3;

        const shielded =
          !dodged &&
          shieldSystem.blockMissile(victim);

        broadcast({
          type: 'dolphin_attack',
          id: u.id,
          x: u.x,
          z: u.z,
          targetId: victim.id,
          targetX: victim.x,
          targetZ: victim.z,
          dodged,
          shielded
        });

        if (dodged || shielded) continue;

        victim.hp = Math.max(
          0,
          victim.hp - DAMAGE
        );

        send(targetWs, {
          type: 'hp',
          hp: victim.hp,
          maxHp: 100
        });

        broadcast({
          type: 'player_hp',
          id: victim.id,
          hp: victim.hp,
          maxHp: 100
        });

        send(targetWs, {
          type: 'dolphin_damage',
          damage: DAMAGE
        });

        if (victim.hp === 0) {
          victim.ready = false;

          send(targetWs, {
            type: 'death',
            message: '사망하셨습니다',
            hp: 0
          });

          targetWs.close(4001, 'HP depleted');
          presence();
        }

        continue;
      }

      // 5초 간격으로 원거리 공격 준비
      if (
        !u.pending &&
        now >= u.nextAttack &&
        distance <= RANGE
      ) {
        u.pending = {
          targetId: p.id,
          at: now + WARN_MS,
          x: p.x,
          z: p.z
        };

        u.nextAttack = now + ATTACK_MS;

        broadcast({
          type: 'dolphin_warning',
          id: u.id,
          x: u.x,
          z: u.z,
          targetId: p.id,
          leadMs: WARN_MS
        });
      }
    }

    if (moved && now - lastSync >= 250) {
      lastSync = now;
      sync();
    }
  }

  const timer = setInterval(tick, 100);
  timer.unref?.();

  onRaidState(raid.snapshot());

  return {
    onRaidState,
    sendSnapshot,
    getTarget,
    hit,
    collision
  };
}
