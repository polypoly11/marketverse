
import crypto from 'node:crypto';

// 고래 처치 1회당 실드 2개.
// 실드 활성화 후 10초 동안 모든 미사일·기본 공격 방어.
const SHIELD_DURATION_MS = 10000;
const DROP_DURATION_MS = 180000;
const MAX_HELD = 3;
const BOSS_X = 0;
const BOSS_Z = -13;

export async function createShieldSystem({clients,send,broadcast}) {
  let pool = null;
  if (process.env.DATABASE_URL) {
    try {
      const {Pool} = await import('pg');
      pool = new Pool({connectionString:process.env.DATABASE_URL,max:2});
      await pool.query(`CREATE TABLE IF NOT EXISTS jmc_whale_shields (
        owner_hash TEXT PRIMARY KEY,
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity BETWEEN 0 AND 3),
        active_until BIGINT NOT NULL DEFAULT 0
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS jmc_whale_shield_drops (
        id UUID PRIMARY KEY,
        run_id TEXT NOT NULL,
        slot SMALLINT NOT NULL CHECK (slot IN (1,2)),
        x DOUBLE PRECISION NOT NULL,
        z DOUBLE PRECISION NOT NULL,
        expires_at BIGINT NOT NULL,
        claimed_by TEXT,
        UNIQUE(run_id,slot)
      )`);
    } catch (error) {
      console.error('[SHIELD] 데이터베이스 준비 실패:', error);
      try { await pool?.end(); } catch {}
      pool = null;
    }
  }

  const owners = new Map();
  const drops = new Map();
  const opening = new Set();
  const current = owner => owners.get(owner) || {quantity:0,activeUntil:0};
  const findWs = player => [...clients].find(([,p])=>p===player)?.[0];

  const sendState = (ws,player) => {
    if (!ws || !player) return;
    const st = current(player.inventoryHash);
    send(ws,{
      type:'shield_state',
      quantity:st.quantity,
      max:MAX_HELD,
      activeUntil:st.activeUntil
    });
  };

  const publishDrops = () => {
    const now=Date.now();
    broadcast({
      type:'shield_drops',
      drops:[...drops.values()]
        .filter(d=>d.expiresAt>now)
        .map(d=>({
          id:d.id,
          x:d.x,
          z:d.z,
          expiresAt:d.expiresAt
        }))
    });
  };

  if (pool) {
    try {
      const result=await pool.query(`
        SELECT id,run_id,x,z,expires_at
        FROM jmc_whale_shield_drops
        WHERE claimed_by IS NULL AND expires_at>$1
      `,[Date.now()]);

      for (const d of result.rows) {
        drops.set(d.id,{
          id:d.id,
          runId:d.run_id,
          x:Number(d.x),
          z:Number(d.z),
          expiresAt:Number(d.expires_at)
        });
      }
    } catch(e) {
      console.error('[SHIELD] 드랍 불러오기 실패:',e);
    }
  }

  async function onBossDefeat(runId, defeatedAt=Date.now()) {
    if (!runId) return;

    const expireAt=Number(defeatedAt)+DROP_DURATION_MS;
    if (expireAt<=Date.now()) return;

    for(let slot=1;slot<=2;slot++) {
      const x=BOSS_X+(slot===1?-1.45:1.45);
      const z=BOSS_Z+2;

      let d={
        id:crypto.randomUUID(),
        runId:String(runId),
        x,z,
        expiresAt:expireAt
      };

      if (pool) {
        try {
          const r=await pool.query(`
            INSERT INTO jmc_whale_shield_drops
            (id,run_id,slot,x,z,expires_at)
            VALUES ($1,$2,$3,$4,$5,$6)
            ON CONFLICT (run_id,slot)
            DO UPDATE SET run_id=EXCLUDED.run_id
            RETURNING id,claimed_by,x,z,expires_at
          `,[d.id,String(runId),slot,x,z,expireAt]);

          if (r.rows[0]?.claimed_by) continue;

          const row=r.rows[0];
          d={
            ...d,
            id:row.id,
            x:Number(row.x),
            z:Number(row.z),
            expiresAt:Number(row.expires_at)
          };
        } catch(e) {
          console.error('[SHIELD] 드랍 저장 실패:',e);
          continue;
        }
      }

      drops.set(d.id,d);
    }

    publishDrops();
  }

  async function join(ws,player) {
    const owner=player?.inventoryHash;
    if (!owner) return;

    if (pool) {
      try {
        await pool.query(`
          INSERT INTO jmc_whale_shields (owner_hash)
          VALUES ($1)
          ON CONFLICT (owner_hash) DO NOTHING
        `,[owner]);

        const r=await pool.query(`
          SELECT quantity,active_until
          FROM jmc_whale_shields
          WHERE owner_hash=$1
        `,[owner]);

        const row=r.rows[0];

        if(row) {
          owners.set(owner,{
            quantity:Number(row.quantity),
            activeUntil:Number(row.active_until)
          });
        }
      } catch(e) {
        console.error('[SHIELD] 실드 복원 실패:',e);
      }
    }

    sendState(ws,player);
    send(ws,{
      type:'shield_drops',
      drops:[...drops.values()]
        .filter(d=>d.expiresAt>Date.now())
        .map(d=>({
          id:d.id,
          x:d.x,
          z:d.z,
          expiresAt:d.expiresAt
        }))
    });
  }

  async function pickup(ws,player,id) {
    const owner=player?.inventoryHash;
    const d=drops.get(id);

    if (
      !owner ||
      !player.ready ||
      player.hp<=0 ||
      !d ||
      d.expiresAt<=Date.now() ||
      opening.has(id)
    ) return;

    if(Math.hypot(player.x-d.x,player.z-d.z)>2.5) {
      send(ws,{
        type:'shield_notice',
        message:'실드 가까이 이동해야 획득할 수 있습니다.'
      });
      return;
    }

    if(current(owner).quantity>=MAX_HELD) {
      send(ws,{
        type:'shield_notice',
        message:'실드는 최대 3개까지 보유할 수 있습니다.'
      });
      return;
    }

    opening.add(id);
    let success=false;

    if (pool) {
      const c=await pool.connect().catch(()=>null);

      if(c) {
        try {
          await c.query('BEGIN');

          const claim=await c.query(`
            UPDATE jmc_whale_shield_drops
            SET claimed_by=$2
            WHERE id=$1
              AND claimed_by IS NULL
              AND expires_at>$3
            RETURNING id
          `,[id,owner,Date.now()]);

          if(claim.rowCount!==1) {
            throw Error('이미 획득한 실드');
          }

          const inc=await c.query(`
            UPDATE jmc_whale_shields
            SET quantity=quantity+1
            WHERE owner_hash=$1 AND quantity<$2
            RETURNING quantity,active_until
          `,[owner,MAX_HELD]);

          if(inc.rowCount!==1) {
            throw Error('실드 보유 한도 초과');
          }

          await c.query('COMMIT');

          owners.set(owner,{
            quantity:Number(inc.rows[0].quantity),
            activeUntil:Number(inc.rows[0].active_until)
          });

          success=true;
        } catch(e) {
          try { await c.query('ROLLBACK'); } catch {}
          console.warn('[SHIELD] 습득 취소:',e.message);
        } finally {
          c.release();
        }
      }
    } else {
      const st=current(owner);
      owners.set(owner,{
        ...st,
        quantity:st.quantity+1
      });
      success=true;
    }

    if(success) {
      drops.delete(id);
      sendState(ws,player);
      publishDrops();
      send(ws,{
        type:'shield_notice',
        message:'🛡 고래의 실드 1개 획득!'
      });
    }

    opening.delete(id);
  }

  async function use(ws,player) {
    const owner=player?.inventoryHash;

    if (
      !owner ||
      !player.ready ||
      player.hp<=0 ||
      player.npcMode==='npc' ||
      player.npcPendingMode
    ) return;

    const st=current(owner);

    if (st.activeUntil>Date.now()) return;

    if (st.quantity<1) {
      send(ws,{
        type:'shield_notice',
        message:'보유 중인 실드가 없습니다.'
      });
      return;
    }

    // 실드 1개 차감 후 정확히 10초 동안 활성화
    const next={
      quantity:st.quantity-1,
      activeUntil:Date.now()+SHIELD_DURATION_MS
    };

    owners.set(owner,next);

    if(pool) {
      try {
        await pool.query(`
          UPDATE jmc_whale_shields
          SET quantity=$2,active_until=$3
          WHERE owner_hash=$1
        `,[owner,next.quantity,next.activeUntil]);
      } catch(e) {
        console.error('[SHIELD] 사용 저장 실패:',e);
      }
    }

    sendState(ws,player);

    broadcast({
      type:'shield_active',
      playerId:player.id,
      activeUntil:next.activeUntil
    });
  }

  // 관리자 전용 실드 테스트 충전
  async function adminRefill(ownerHash) {
    if (!ownerHash || !pool) {
      throw new Error(
        '관리자 실드 충전에는 PostgreSQL 연결이 필요합니다.'
      );
    }

    const result = await pool.query(`
      INSERT INTO jmc_whale_shields
        (owner_hash,quantity,active_until)
      VALUES ($1,$2,0)
      ON CONFLICT (owner_hash)
      DO UPDATE SET quantity=EXCLUDED.quantity
      RETURNING quantity,active_until
    `,[ownerHash,MAX_HELD]);

    const row=result.rows[0];

    if (!row) {
      throw new Error('실드 충전 결과를 확인할 수 없습니다.');
    }

    owners.set(ownerHash,{
      quantity:Number(row.quantity),
      activeUntil:Number(row.active_until)
    });

    for (const [ws,player] of clients) {
      if (
        player.ready &&
        player.inventoryHash===ownerHash
      ) {
        sendState(ws,player);
      }
    }

    return {
      count:Number(row.quantity),
      max:MAX_HELD
    };
  }

  // ==========================================
  // 10초 무제한 방어 판정
  // ==========================================
  // 기존 server.js와 missile-server.js 호환을 위해
  // blockMissile이라는 함수 이름은 그대로 사용한다.
  //
  // 중요:
  // 방어 성공 시 activeUntil을 0으로 초기화하지 않는다.
  // 10초 안에는 기본 공격과 미사일을 모두 막는다.
  // ==========================================

  function blockMissile(player) {
    const owner=player?.inventoryHash;

    if(!owner) return false;

    const st=current(owner);

    return st.activeUntil>Date.now();
  }

  function handle(ws,player,message) {
    if(message.type==='shield_use') {
      void use(ws,player);
      return true;
    }

    if(message.type==='shield_pickup') {
      if (
        typeof message.id==='string' &&
        /^[\da-f-]{36}$/i.test(message.id)
      ) {
        void pickup(ws,player,message.id);
      }
      return true;
    }

    return false;
  }

  const timer=setInterval(()=>{
    let changed=false;

    for(const [id,d] of drops) {
      if(d.expiresAt<=Date.now()) {
        drops.delete(id);
        changed=true;
      }
    }

    if(changed) publishDrops();

    // 10초 경과 후 실드 자동 종료
    for(const [owner,st] of owners) {
      if (
        st.activeUntil &&
        st.activeUntil<=Date.now()
      ) {
        owners.set(owner,{
          ...st,
          activeUntil:0
        });

        for(const [ws,player] of clients) {
          if(player.inventoryHash===owner) {
            sendState(ws,player);
          }
        }
      }
    }
  },1000);

  timer.unref?.();

  return {
    onBossDefeat,
    join,
    handle,
    blockMissile,
    adminRefill
  };
}
