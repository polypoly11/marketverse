import { createDolphinSystem } from './dolphin-system.js';
import {createMissileSystem} from './missile-server.js';
import {createShieldSystem} from './shield-system.js';
import express from 'express';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import crypto from 'node:crypto';
import { createVisitorStats } from './visitor-stats.js';
import {
  mountAdmin,
  isBlocked,
  getClientIP,
  adminState
} from './admin.js';
import {createBossRaid} from './boss-raid.js';
import {createGoogleAuth} from './google-auth.js';
import {mountSendbeeGiftImport} from './sendbee-gift-import.js';

const app = express();

app.disable('x-powered-by');

// ========================================
// JSON 요청 용량 제한
// 기프티콘 바코드 이미지 등록 지원
// ========================================

app.use(express.json({
  limit: '1mb'
}));

// ========================================
// 아이템 저장용 브라우저 식별값
// 기존 클라이언트가 inventoryToken을 보내지 않아도
// 같은 브라우저의 재접속 시 아이템 소유자를 식별한다.
// ========================================

const INVENTORY_COOKIE_NAME = 'jmc_inventory_v1';
const INVENTORY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const INVENTORY_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function inventoryTokenFromCookie(req) {
  const cookies = String(req.headers.cookie || '').split(';');

  for (const entry of cookies) {
    const equal = entry.indexOf('=');
    if (equal < 0) continue;

    const name = entry.slice(0, equal).trim();
    if (name !== INVENTORY_COOKIE_NAME) continue;

    const token = entry.slice(equal + 1).trim();
    return INVENTORY_TOKEN_PATTERN.test(token) ? token : null;
  }

  return null;
}

function hashInventoryToken(token) {
  return crypto.createHash('sha256')
    .update(token)
    .digest('hex');
}

// 첫 방문 때만 보안 토큰을 발급한다.
// HttpOnly 쿠키이므로 브라우저 JavaScript에서 노출되지 않는다.
app.use((req, res, next) => {
  if (!inventoryTokenFromCookie(req)) {
    const token = crypto.randomBytes(32).toString('hex');
    const secure = req.secure ||
      String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0].trim() === 'https';

    const cookie =
      `${INVENTORY_COOKIE_NAME}=${token}; ` +
      `Path=/; Max-Age=${INVENTORY_COOKIE_MAX_AGE}; ` +
      'HttpOnly; SameSite=Lax' +
      (secure ? '; Secure' : '');

    res.append('Set-Cookie', cookie);
  }

  next();
});

app.use(express.static('public'));

const server = createServer(app);

const wss = new WebSocketServer({
  server,
  path: '/ws'
});

const SYMBOLS = ['BTC', 'ETH', 'SOL', 'XRP'];

const ANIMALS = [
  'seal',
  'dog',
  'rabbit',
  'bear',
  'penguin',
  'hamster',
  'lion',
  'tiger',
  'koala',
  'raccoon',
  'ichigo',
  'majinbuu'
];

const clients = new Map();
const visitorStats = await createVisitorStats();

const votes = {
  long: 0,
  short: 0
};

const history = [];

// ========================================
// 실시간 마법 전투 규칙
// HP 100 / 마법 1회 명중 시 HP -1
// ========================================

const MAX_HP = 100;
const MAGIC_SPEED = 13;
const MAGIC_LIFETIME = 1100;
const MAGIC_FIRE_INTERVAL = 180;
const MAGIC_HIT_RADIUS = 0.72;
const magicShots = [];

// ========================================
// NPC 관전 모드: 서버가 전환 및 랜덤 외형을 관리
// 전투 → NPC 10초, NPC → 전투 5초
// 전환 대기 중에는 기존 모드의 피해 판정 유지
// ========================================
const NPC_TO_SPECTATE_MS = 10000;
const NPC_TO_COMBAT_MS = 5000;
const NPC_RETURN_COOLDOWN_MS = 60000;
const NPC_FORMS = ['ghost_seal', 'holo_drone', 'mongle'];
const npcSessions = new Map();

const npcOwnerKey = p => p.googleSub
  ? `google:${p.googleSub}`
  : (p.cookieInventoryHash
      ? `guest:${p.cookieInventoryHash}`
      : `session:${p.id}`);

function npcModePayload(p) {
  return {
    type: 'npc_mode_state',
    mode: p.npcMode || 'combat',
    pendingMode: p.npcPendingMode || null,
    transitionEndsAt: p.npcTransitionEndsAt || null,
    npcCooldownEndsAt: p.npcCooldownEndsAt || null,
    form: p.npcForm || null,
    serverNow: Date.now()
  };
}

function rememberNpcSession(p) {
  const key = npcOwnerKey(p);
  const value = {
    mode: p.npcMode,
    pendingMode: p.npcPendingMode,
    transitionEndsAt: p.npcTransitionEndsAt,
    npcCooldownEndsAt: p.npcCooldownEndsAt || 0,
    form: p.npcForm,
    savedAt: Date.now()
  };
  npcSessions.set(key, value);
}

function publishNpcMode(p) {
  const key = npcOwnerKey(p);
  rememberNpcSession(p);
  for (const [ws, player] of clients) {
    if (npcOwnerKey(player) !== key) continue;
    player.npcMode = p.npcMode;
    player.npcPendingMode = p.npcPendingMode;
    player.npcTransitionEndsAt = p.npcTransitionEndsAt;
    player.npcCooldownEndsAt = p.npcCooldownEndsAt || 0;
    player.npcForm = p.npcForm;
    send(ws, npcModePayload(player));
  }
  presence();
}

function restoreNpcSession(p) {
  const old = npcSessions.get(npcOwnerKey(p));
  if (!old) return;
  p.npcMode = old.mode || 'combat';
  p.npcPendingMode = old.pendingMode || null;
  p.npcTransitionEndsAt = old.transitionEndsAt || 0;
  p.npcCooldownEndsAt = old.npcCooldownEndsAt || 0;
  p.npcForm = old.form || null;
}

// 서버 전환 완료 판정. 다른 이용자가 공격해도 취소되지 않는다.
function updateNpcModes() {
  const now = Date.now();
  const handled = new Set();
  for (const p of clients.values()) {
    if (!p.ready || !p.npcPendingMode || now < p.npcTransitionEndsAt) {
      continue;
    }
    const key = npcOwnerKey(p);
    if (handled.has(key)) continue;
    handled.add(key);

    const nextMode = p.npcPendingMode;
    p.npcMode = nextMode;
    p.npcPendingMode = null;
    p.npcTransitionEndsAt = 0;
    if (nextMode === 'combat') {
      // 전투 복귀가 실제로 완료된 순간부터 NPC 재전환 60초 금지
      p.npcCooldownEndsAt = now + NPC_RETURN_COOLDOWN_MS;
    }
    p.npcForm = nextMode === 'npc'
      ? NPC_FORMS[crypto.randomInt(NPC_FORMS.length)]
      : null;

    // 다음 missile-server.js 단계에서 미사일 충전 정지/재개 연결
    missileSystem.modeChanged?.(p, nextMode);
    publishNpcMode(p);
  }
}
setInterval(updateNpcModes, 100).unref();


// ========================================
// 한국시간 자정 채팅 초기화
// ========================================

const seoulDate = () => new Intl.DateTimeFormat(
  'en-CA',
  {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }
).format(new Date());

let chatDate = seoulDate();

function resetChatAtKoreanMidnight() {

  const today = seoulDate();

  if (today === chatDate) {
    return false;
  }

  chatDate = today;

  history.length = 0;

  broadcast({
    type: 'chat_reset',
    date: today
  });

  console.log(
    `[JMC] 한국시간 날짜 변경: ${today} / 채팅 및 말풍선 초기화`
  );

  return true;
}

setInterval(
  resetChatAtKoreanMidnight,
  1000
).unref();

// ========================================
// 시세 캐시
// ========================================

const priceCache = new Map();
const candleCache = new Map();

// ========================================
// 공통 함수
// ========================================

const clean = (value, max = 180) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, max);

const send = (ws, data) => {

  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
};

const broadcast = data => {

  for (const ws of clients.keys()) {
    send(ws, data);
  }
};

// ========================================
// 접속자 정보
// ========================================

function presence() {

  const players = [...clients.values()]
    .filter(p => p.ready)
    .map(({
      id,
      name,
      animal,
      x,
      y,
      z,
      direction,
      seated,
      hp,
      npcMode,
      npcPendingMode,
      npcTransitionEndsAt,
      npcForm
    }) => ({
      id,
      name,
      animal,
      x,
      y,
      z,
      direction,
      seated,
      hp,
      npcMode: npcMode || 'combat',
      npcPendingMode: npcPendingMode || null,
      npcTransitionEndsAt: npcTransitionEndsAt || null,
      npcForm: npcForm || null
    }));

  broadcast({
    type: 'presence',
    count: players.length,
    players
  });
}

// ========================================
// 어드민 기능 등록
// ========================================

const raid = await createBossRaid({clients, send, broadcast});
// 고래 처치 이벤트에만 후킹: 기존 레이드·고래의 결정 보상 로직은 유지.
const shieldSystem = await createShieldSystem({clients,send,broadcast});
// 2페이즈 돌고래 부하: 보스 HP 변화와 동기화한다.
let dolphins = null;
const originalRaidHit = raid.hit.bind(raid);
raid.hit = (...args) => {
  const before = raid.snapshot();
  const result = originalRaidHit(...args);
  const after = raid.snapshot();
  if (before.state === 'active' && after.state === 'loot') {
    void shieldSystem.onBossDefeat(after.id, after.defeatedAt);
  }
  dolphins?.onRaidState(after);
  return result;
};

dolphins = createDolphinSystem({
  clients,
  send,
  broadcast,
  raid,
  shieldSystem,
  presence
});

const googleAuth = await createGoogleAuth(app);
// ========================================
// Google 계정 PVP 전적 저장
// ========================================

let pvpPool = null;

if (process.env.DATABASE_URL) {
  const {Pool} = await import('pg');

  pvpPool = new Pool({
    connectionString:process.env.DATABASE_URL,
    max:2
  });

  await pvpPool.query(`
    CREATE TABLE IF NOT EXISTS jmc_pvp_stats (
      google_sub TEXT PRIMARY KEY
        REFERENCES jmc_google_users(google_sub),
      kills INTEGER NOT NULL DEFAULT 0
        CHECK(kills >= 0),
      deaths INTEGER NOT NULL DEFAULT 0
        CHECK(deaths >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

// 운영자 공지 보관: Railway 재배포 후에도 PostgreSQL에 유지된다.
if (pvpPool) {
  await pvpPool.query(`
    CREATE TABLE IF NOT EXISTS jmc_site_notices (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

// 이용자 공개 조회 API: 관리자 인증 없이 최근 공지 10건을 읽는다.
app.get('/api/notices', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!pvpPool) {
    return res.status(503).json({ error: '공지 저장소가 연결되지 않았습니다.' });
  }
  try {
    const result = await pvpPool.query(`
      SELECT id, message, created_at
      FROM jmc_site_notices
      ORDER BY created_at DESC, id DESC
      LIMIT 10
    `);
    res.json({ ok: true, notices: result.rows });
  } catch (error) {
    console.error('[NOTICE] 공지 조회 실패:', error);
    res.status(500).json({ error: '공지사항을 불러오지 못했습니다.' });
  }
});

async function recordPvpKill(attackerSub,victimSub) {
  if (
    !pvpPool ||
    !attackerSub ||
    !victimSub ||
    attackerSub === victimSub
  ) return;

  const db = await pvpPool.connect();

  try {
    await db.query('BEGIN');

    await db.query(`
      INSERT INTO jmc_pvp_stats(
        google_sub,kills,deaths
      )
      VALUES($1,1,0)
      ON CONFLICT(google_sub)
      DO UPDATE SET
        kills=jmc_pvp_stats.kills+1,
        updated_at=NOW()
    `,[attackerSub]);

    await db.query(`
      INSERT INTO jmc_pvp_stats(
        google_sub,kills,deaths
      )
      VALUES($1,0,1)
      ON CONFLICT(google_sub)
      DO UPDATE SET
        deaths=jmc_pvp_stats.deaths+1,
        updated_at=NOW()
    `,[victimSub]);

    await db.query('COMMIT');

  } catch(error) {
    await db.query('ROLLBACK').catch(()=>{});
    throw error;

  } finally {
    db.release();
  }
}

async function sendPvpProfile(ws,requester,targetId) {
  const target = [...clients.values()].find(
    p => p.ready && p.id === targetId
  );

  if (!target) {
    send(ws,{
      type:'pvp_profile',
      error:'해당 이용자가 접속 중이지 않습니다.'
    });
    return;
  }

  if (!target.googleSub || !pvpPool) {
    send(ws,{
      type:'pvp_profile',
      targetId:target.id,
      displayName:target.name,
      animal:target.animal,
      registered:false,
      kills:0,
      deaths:0
    });
    return;
  }

  const result = await pvpPool.query(`
    SELECT kills,deaths
    FROM jmc_pvp_stats
    WHERE google_sub=$1
  `,[target.googleSub]);

  const stats = result.rows[0] || {
    kills:0,
    deaths:0
  };

  send(ws,{
    type:'pvp_profile',
    targetId:target.id,
    displayName:target.name,
    accountNickname:target.accountNickname,
    animal:target.animal,
    registered:true,
    kills:Number(stats.kills),
    deaths:Number(stats.deaths)
  });
}
const missileSystem = createMissileSystem({
  clients,
  send,
  broadcast,
  raid,
  recordPvpKill,
  presence,
  shieldSystem,
  dolphins
});
mountAdmin(app, {
  clients,
  votes,
  history,
  magicShots,
  send,
  broadcast,
  presence,
  raid,
  visitorStats,
  missileSystem,
  googleAuth,
  shieldSystem,
  noticePool: pvpPool
});

// 센드비 PIN 쿠폰 일괄 등록 및 재고 조회 API
mountSendbeeGiftImport(app, pvpPool);

// ========================================
// 관전 모드 아래 잔여 기프티콘 알림바
// - 노출 설정은 PostgreSQL에 영구 저장
// - 재고 숫자는 유효기간이 남은 미지급 쿠폰만 집계
// - 관리자 변경은 기존 Railway 쿠폰 관리자 키로 보호
// ========================================
if (pvpPool) {
  await pvpPool.query(`
    CREATE TABLE IF NOT EXISTS jmc_gift_banner_settings (
      singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
      visible BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pvpPool.query(`
    INSERT INTO jmc_gift_banner_settings(singleton, visible)
    VALUES (TRUE, FALSE)
    ON CONFLICT (singleton) DO NOTHING
  `);
}
function requireGiftBannerAdmin(req, res, next) {
  const secret = process.env.JMC_GIFT_IMPORT_KEY || '';
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!secret || secret.length < 24 || !token) {
    return res.status(401).json({error:'기프티콘 관리자 인증 실패'});
  }
  const expected = crypto.createHash('sha256').update(secret).digest();
  const actual = crypto.createHash('sha256').update(token).digest();
  if (!crypto.timingSafeEqual(expected, actual)) {
    return res.status(401).json({error:'기프티콘 관리자 인증 실패'});
  }
  next();
}
app.get('/api/gifts/public-stock', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (!pvpPool) return res.json({visible:false, remaining:0});
    const settings = await pvpPool.query(
      'SELECT visible FROM jmc_gift_banner_settings WHERE singleton=TRUE'
    );
    const visible = settings.rows[0]?.visible === true;
    if (!visible) return res.json({visible:false, remaining:0});
    const stock = await pvpPool.query(`
      SELECT COUNT(*)::INT AS remaining
      FROM jmc_gift_coupons
      WHERE status='unused'
        AND (expires_at IS NULL OR expires_at >= CURRENT_DATE)
    `);
    return res.json({visible:true, remaining:stock.rows[0]?.remaining ?? 0});
  } catch (error) {
    console.warn('[JMC] 기프티콘 잔여량 조회 실패:', error.message);
    return res.status(503).json({visible:false, remaining:0});
  }
});
app.get('/api/admin/gift-banner/visibility', requireGiftBannerAdmin, async (_req,res) => {
  res.set('Cache-Control','no-store');
  try {
    if (!pvpPool) return res.status(503).json({error:'PostgreSQL 연결 없음'});
    const result = await pvpPool.query(
      'SELECT visible FROM jmc_gift_banner_settings WHERE singleton=TRUE'
    );
    return res.json({ok:true, visible:result.rows[0]?.visible===true});
  } catch(error) { return res.status(500).json({error:'설정 조회 실패'}); }
});
app.post('/api/admin/gift-banner/visibility', requireGiftBannerAdmin, async (req,res) => {
  res.set('Cache-Control','no-store');
  if (typeof req.body?.visible !== 'boolean') {
    return res.status(400).json({error:'visible 값은 true 또는 false여야 합니다.'});
  }
  try {
    if (!pvpPool) return res.status(503).json({error:'PostgreSQL 연결 없음'});
    const result=await pvpPool.query(`
      INSERT INTO jmc_gift_banner_settings(singleton, visible, updated_at)
      VALUES (TRUE, $1, NOW())
      ON CONFLICT(singleton) DO UPDATE
        SET visible=EXCLUDED.visible, updated_at=NOW()
      RETURNING visible
    `,[req.body.visible]);
    return res.json({ok:true, visible:result.rows[0].visible});
  } catch(error) { return res.status(500).json({error:'설정 저장 실패'}); }
});

// ========================================
// 관리자 전용 미지급 기프티콘 재고 초기화
// - 테스트 쿠폰 재등록을 위한 기능
// - 이미 지급(assigned)된 쿠폰은 절대 삭제하지 않음
// - 센드비 업로드와 동일한 advisory lock으로 동시 업로드 보호
// ========================================
app.post('/api/admin/sendbee-gifts/reset-unused', requireGiftBannerAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!pvpPool) return res.status(503).json({error:'PostgreSQL 연결 없음'});
  if (req.body?.confirmation !== '미지급 쿠폰 초기화' ||
      !Number.isSafeInteger(req.body?.expectedUnused) || req.body.expectedUnused < 0) {
    return res.status(400).json({error:'초기화 확인 문구 또는 예상 재고 수량이 올바르지 않습니다.'});
  }
  let db;
  try {
    db = await pvpPool.connect();
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock($1)', [772123]);
    const before = await db.query(`
      SELECT COUNT(*)::int AS unused
      FROM jmc_gift_coupons
      WHERE status = 'unused'
    `);
    const count = before.rows[0].unused;
    if (count !== req.body.expectedUnused) {
      await db.query('ROLLBACK');
      return res.status(409).json({
        error:'재고 수량이 변경됐습니다. 재고를 새로고침한 뒤 다시 시도하세요.',
        currentUnused:count
      });
    }
    const deleted = await db.query(`
      DELETE FROM jmc_gift_coupons
      WHERE status = 'unused'
      RETURNING id
    `);
    await db.query('COMMIT');
    return res.json({ok:true,deleted:deleted.rowCount,assignedPreserved:true});
  } catch(error) {
    if (db) await db.query('ROLLBACK').catch(()=>{});
    console.error('[JMC] 미지급 쿠폰 초기화 실패:',error);
    return res.status(500).json({error:'미지급 쿠폰 초기화 실패. 서버 로그를 확인하세요.'});
  } finally {
    if (db) db.release();
  }
});

// ========================================
// 지급 완료된 *테스트* 쿠폰 선택 초기화
// - 전체 일괄 삭제 금지: 관리자가 ID를 직접 선택
// - 이미 지급된 실제 쿠폰을 삭제하면 수령자 조회가 깨질 수 있으므로
//   운영환경에서는 반드시 테스트 쿠폰만 선택
// ========================================
app.get('/api/admin/sendbee-gifts/assigned-list', requireGiftBannerAdmin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!pvpPool) return res.status(503).json({error:'PostgreSQL 연결 없음'});
  try {
    const [counts, items] = await Promise.all([
      pvpPool.query(`SELECT COUNT(*)::INT AS total FROM jmc_gift_coupons WHERE status='assigned'`),
      pvpPool.query(`
        SELECT id, brand, title, RIGHT(coupon_code, 4) AS last_four,
               assigned_at, created_at
        FROM jmc_gift_coupons
        WHERE status='assigned'
        ORDER BY assigned_at DESC NULLS LAST, created_at DESC, id DESC
        LIMIT 200
      `)
    ]);
    return res.json({ok:true,total:counts.rows[0]?.total ?? 0, coupons:items.rows});
  } catch(error) {
    console.error('[JMC] 지급 쿠폰 목록 조회 실패:',error);
    return res.status(500).json({error:'지급 쿠폰 목록 조회 실패'});
  }
});

app.post('/api/admin/sendbee-gifts/reset-assigned-selected', requireGiftBannerAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ids = req.body?.ids;
  if (req.body?.confirmation !== '테스트 지급 쿠폰 삭제' ||
      !Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
      ids.some(id => typeof id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) ||
      new Set(ids).size !== ids.length) {
    return res.status(400).json({error:'삭제 대상 쿠폰 ID와 확인 문구를 점검하세요.'});
  }
  if (!pvpPool) return res.status(503).json({error:'PostgreSQL 연결 없음'});
  let db;
  try {
    db = await pvpPool.connect();
    await db.query('BEGIN');
    // 센드비 등록 및 기존 미지급 초기화와 동일한 트랜잭션 잠금
    await db.query('SELECT pg_advisory_xact_lock($1)', [772123]);
    const existing = await db.query(`
      SELECT id FROM jmc_gift_coupons
      WHERE id = ANY($1::uuid[]) AND status='assigned'
      FOR UPDATE
    `, [ids]);
    if (existing.rowCount !== ids.length) {
      await db.query('ROLLBACK');
      return res.status(409).json({error:'선택한 쿠폰의 상태가 변경됐습니다. 목록을 새로고침하세요.'});
    }
    const deleted = await db.query(`
      DELETE FROM jmc_gift_coupons
      WHERE id = ANY($1::uuid[]) AND status='assigned'
      RETURNING id
    `, [ids]);
    await db.query('COMMIT');
    console.warn('[JMC] 관리자가 지급 완료 테스트 쿠폰을 선택 삭제:',deleted.rowCount);
    return res.json({ok:true,deleted:deleted.rowCount});
  } catch(error) {
    if (db) await db.query('ROLLBACK').catch(()=>{});
    console.error('[JMC] 지급 테스트 쿠폰 선택 삭제 실패:',error);
    return res.status(500).json({error:'삭제 실패. 연결된 보상 데이터나 서버 로그를 확인하세요.'});
  } finally {
    if (db) db.release();
  }
});

// ========================================
// 고래 보스 꼬리 광역공격
// 10초 주기 / 피해 40 / 점프 회피
// ========================================

const BOSS_TAIL_INTERVAL = 10000;
const BOSS_TAIL_WARNING = 1400;
const BOSS_TAIL_DAMAGE = 40;
const BOSS_TAIL_RADIUS = 8;
let tailRaidId = null;
let nextTailAttackAt = 0;
let warnedTailAttackAt = 0;

function updateBossTailAttack() {

  // ========================================
  // 접속자 0명일 때 고래 자동공격 중지
  // ========================================

  const hasActivePlayer = [...clients.values()].some(
    player => player.ready && player.hp > 0
  );

  // 이용자가 아무도 없으면 공격 대기 상태
  if (!hasActivePlayer) {
    tailRaidId = null;
    nextTailAttackAt = 0;
    warnedTailAttackAt = 0;
    return;
  }

  const state = raid.snapshot();

  // 고래가 없거나 사망했다면 공격 중지
  if (state.state !== 'active' || !state.id) {
    tailRaidId = null;
    nextTailAttackAt = 0;
    warnedTailAttackAt = 0;
    return;
  }

  const now = Date.now();

  // 새로운 고래가 소환되면 10초 후 첫 공격
  if (tailRaidId !== state.id) {
    tailRaidId = state.id;
    nextTailAttackAt = now + BOSS_TAIL_INTERVAL;
    warnedTailAttackAt = 0;
    return;
  }

  // 공격 1.4초 전 전체 이용자에게 경고
  if (
    warnedTailAttackAt !== nextTailAttackAt &&
    now >= nextTailAttackAt - BOSS_TAIL_WARNING
  ) {
    warnedTailAttackAt = nextTailAttackAt;

    // 공격 범위 바닥의 빨간 경고 표시를 위해 신호 유지.
    // 모바일 팝업만 숨기는 처리는 클라이언트 UI에서 별도로 수행.
    broadcast({
      type: 'boss_tail_warning',
      leadMs: Math.max(0, nextTailAttackAt - now),
      damage: BOSS_TAIL_DAMAGE
    });
  }

  if (now < nextTailAttackAt) return;

  // 전체 이용자에게 꼬리 공격 및 충격파 표시
  broadcast({
    type: 'boss_tail_strike',
    damage: BOSS_TAIL_DAMAGE
  });

  let someoneDied = false;

  for (const [ws, player] of clients) {
    if (!player.ready || player.hp <= 0) continue;
    // 관전 중에는 고래의 광역공격에도 면역
    if (player.npcMode === 'npc') continue;

    // 고래 중심(0, -13) 기준 공격 반경 8
    const distanceFromBoss = Math.hypot(
      player.x,
      player.z + 13
    );

    // 붉은 원 밖에 있으면 공격을 받지 않음
    if (distanceFromBoss > BOSS_TAIL_RADIUS) {
      send(ws, {
        type: 'boss_tail_result',
        outOfRange: true,
        dodged: true,
        damage: 0
      });
      continue;
    }

    // 서버가 기록한 실제 점프 시작 시각으로 판정
    const elapsed = (now - player.lastJumpAt) / 1000;

    // 기존 점프 물리값과 동일하게 높이 계산
    // 점프 속도 8 / 중력 19
    const jumpHeight =
      elapsed > 0 && elapsed < 0.85
        ? 8 * elapsed - 9.5 * elapsed * elapsed
        : 0;

    // 충격파가 발생한 순간 공중에 있으면 회피
    const dodged = jumpHeight >= 0.55;

    // 실드 활성 중에는 고래 꼬리치기 역시 10초 동안 모두 방어한다.
    // 점프 회피 성공 시에는 실드를 소모하거나 방어 판정을 변경하지 않는다.
    const shielded = !dodged && shieldSystem.blockMissile(player);

    send(ws, {
      type: 'boss_tail_result',
      dodged,
      shielded,
      damage: (dodged || shielded) ? 0 : BOSS_TAIL_DAMAGE
    });

    if (dodged || shielded) continue;

    // 회피/실드 방어 실패: HP 40 감소
    player.hp = Math.max(
      0,
      player.hp - BOSS_TAIL_DAMAGE
    );

    // 본인의 HP 바 갱신
    send(ws, {
      type: 'hp',
      hp: player.hp,
      maxHp: MAX_HP
    });

    // 다른 참가자의 캐릭터 HP 바 갱신
    broadcast({
      type: 'player_hp',
      id: player.id,
      hp: player.hp,
      maxHp: MAX_HP
    });

    // 체력이 0이면 기존 사망 및 퇴장 처리
    if (player.hp === 0) {
      player.ready = false;

      send(ws, {
        type: 'death',
        message: '사망하셨습니다',
        hp: 0
      });

      ws.close(4001, 'HP depleted');
      someoneDied = true;
    }
  }

  if (someoneDied) {
    presence();
  }

  // 다음 광역공격은 10초 후
  nextTailAttackAt = now + BOSS_TAIL_INTERVAL;
  warnedTailAttackAt = 0;
}

// 서버가 공격 시간을 관리
// 고래 공격 상태를 0.2초마다 확인
// 기존 0.05초 대비 검사 횟수 75% 감소
setInterval(updateBossTailAttack, 200).unref();

// ========================================
// WebSocket 멀티플레이 서버
// ========================================

wss.on('connection', async (ws, req) => {

  // 관리자가 차단한 IP는 재입장 제한
  if (isBlocked(req)) {
    ws.close(4003, 'Temporarily blocked');
    return;
  }

  // 서버 세션 쿠키에서 로그인 확인:
  // 브라우저가 보낸 계정 ID를 신뢰하지 않는다.
  let googleUser = null;

  try {
    googleUser = await googleAuth.getUser(req);
  } catch (error) {
    console.error('[JMC AUTH] WebSocket session:', error);
  }

  if (ws.readyState !== WebSocket.OPEN) return;

  const p = {
    googleSub: googleUser?.sub || null,
    googleName: googleUser?.name || null,
    accountNickname: googleUser?.accountNickname || null,
    accountAnimal: googleUser?.accountAnimal || null,
    clientIP: getClientIP(req),
    joinedAt: Date.now(),

    id: crypto.randomUUID(),

    name: '',
    animal: 'seal',
    inventoryHash: null,

    // 브라우저가 최초 접속할 때 쿠키에 저장한 익명 식별값
    cookieInventoryHash: (() => {
      const token = inventoryTokenFromCookie(req);
      return token ? hashInventoryToken(token) : null;
    })(),

x: 0,
y: 0,
z: 5,

    direction: Math.PI,
    seated: false,

    ready: false,

    vote: null,

    lastChat: 0,
    lastMove: 0,

    lastMagic: 0,
    lastJumpAt: 0,
    hp: MAX_HP,
    npcMode: 'combat',
    npcPendingMode: null,
    npcTransitionEndsAt: 0,
    npcCooldownEndsAt: 0,
    npcForm: null
  };

  // 재접속해도 진행 중인 변신 대기 및 NPC 상태 복원
  restoreNpcSession(p);

  // 구글 계정당 실시간 게임 접속은 하나만 허용한다.
  // 최신 접속을 유지하고 기존 PC/모바일 세션을 종료한다.
  // 게스트는 구글 계정 식별값이 없으므로 기존 동작 유지.
  if (p.googleSub) {
    for (const [otherWs, otherPlayer] of clients) {
      if (otherWs === ws || otherPlayer.googleSub !== p.googleSub) continue;
      otherPlayer.ready = false; // 기존 세션의 전투/아이템 처리 즉시 중지
      send(otherWs, {
        type: 'account_session_replaced',
        message: '같은 Google 계정이 다른 기기에서 접속해 게임 연결이 종료되었습니다.'
      });
      if (otherWs.readyState === WebSocket.OPEN) {
        otherWs.close(4009, 'Account connected elsewhere');
      } else if (otherWs.readyState === WebSocket.CONNECTING) {
        otherWs.terminate();
      }
    }
  }

  clients.set(ws, p);

  resetChatAtKoreanMidnight();

  send(ws, {
    type: 'welcome',
    id: p.id,
    votes: {...votes},
    history
  });

  raid.sendSnapshot(ws);
  dolphins.sendSnapshot(ws);
  presence();

  // ======================================
  // 클라이언트 메시지 수신
  // ======================================

  ws.on('message', raw => {
    // 다른 기기 접속으로 종료 중인 소켓의 메시지 처리 금지.
    if (ws.readyState !== WebSocket.OPEN) return;

    if (raw.length > 2048) {
      return;
    }

    let m;

    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!m || typeof m !== 'object') {
      return;
    }

    // ====================================
    // 캐릭터 입장 및 설정
    // ====================================

    if (m.type === 'join') {

      // Google 계정은 고정 프로필 등록 후 입장
      if (p.googleSub && !p.accountNickname) {
        send(ws, {
          type: 'account_profile_required',
          message:
            '먼저 Google 계정 닉네임과 대표 캐릭터를 등록해 주세요.'
        });
        return;
      }

      if (p.hp <= 0) {
        return;
      }

// 구글 사용자는 계정 프로필 하나만 사용
// 게스트는 기존 캐릭터 닉네임 사용
const name = p.googleSub
  ? clean(p.accountNickname, 16)
  : clean(m.name, 16);

if (!name) {
  return;
}

p.name = name;

const selectedAnimal = p.googleSub
  ? p.accountAnimal
  : m.animal;

p.animal = ANIMALS.includes(selectedAnimal)
  ? selectedAnimal
  : 'seal';

      const firstJoin = !p.ready;

      if (firstJoin) {
        const token =
          typeof m.inventoryToken === 'string'
            ? m.inventoryToken.toLowerCase()
            : '';

        p.inventoryHash = p.googleSub
          ? googleAuth.ownerHash(p.googleSub)
          : (INVENTORY_TOKEN_PATTERN.test(token)
              ? hashInventoryToken(token)
              : p.cookieInventoryHash);

        if (!p.inventoryHash) {
          send(ws, {
            type: 'raid_notice',
            message:
              '아이템 저장 식별값이 없습니다. 새로고침 후 다시 입장해 주세요.'
          });
        }
      }

      p.ready = true;
if (firstJoin) {
  missileSystem.join(ws, p);
} else {
  missileSystem.state(ws, p);
}
if (firstJoin) {
  void visitorStats.record(m.visitorId).catch(error => {
    console.error(
      '[JMC] 방문 통계 기록 실패:',
      error
    );
  });
}

      void raid.inventory.sendSnapshot(ws, p);
      void shieldSystem.join(ws, p);

      send(ws, {
        type: 'hp',
        hp: p.hp,
        maxHp: MAX_HP
      });

      send(ws, npcModePayload(p));
      presence();

      return;
    }

    if (!p.ready) {
      return;
    }

    // NPC 모드 전환 요청은 서버 시계로만 관리
    if (m.type === 'npc_mode_request') {
      const requestedMode = m.mode;
      if (!['combat', 'npc'].includes(requestedMode) || p.hp <= 0) {
        return;
      }
      if (p.npcPendingMode) {
        send(ws, npcModePayload(p));
        return;
      }
      if (requestedMode === p.npcMode) {
        send(ws, npcModePayload(p));
        return;
      }

      // 같은 이용자의 다른 탭에서도 전환 중이면 중복 전환 차단
      const key = npcOwnerKey(p);
      const shared = npcSessions.get(key);
      if (shared) {
        // 다른 탭의 최신 상태를 우선하며, 오래된 탭에서 우회하지 못하게 함
        restoreNpcSession(p);
      }
      if (p.npcPendingMode || requestedMode === p.npcMode) {
        send(ws, npcModePayload(p));
        return;
      }
      if (requestedMode === 'npc' && Date.now() < (p.npcCooldownEndsAt || 0)) {
        send(ws, npcModePayload(p));
        send(ws, {
          type: 'npc_mode_notice',
          message: '전투 복귀 후 60초가 지나야 NPC 모드로 다시 전환할 수 있습니다.'
        });
        return;
      }

      p.npcPendingMode = requestedMode;
      p.npcTransitionEndsAt = Date.now() +
        (requestedMode === 'npc' ? NPC_TO_SPECTATE_MS : NPC_TO_COMBAT_MS);
      // NPC 변신 신청 즉시 공격 불가, 10초간은 피격 가능
      // NPC → 전투 대기 5초간은 기존 NPC 면역 상태 유지
      publishNpcMode(p);
      return;
    }

    if (shieldSystem.handle(ws, p, m)) return;

    if (missileSystem.handle(ws, p, m)) {
  return;
}
// ========================================
// 캐릭터 클릭 시 PVP 전적 조회
// ========================================

if (m.type === 'pvp_profile_request') {
  if (
    typeof m.targetId !== 'string' ||
    m.targetId.length > 100
  ) return;

  void sendPvpProfile(ws,p,m.targetId)
    .catch(error => {
      console.error(
        '[JMC] PVP 전적 조회 오류:',
        error
      );

      send(ws,{
        type:'pvp_profile',
        error:'전적을 불러오지 못했습니다.'
      });
    });

  return;
}
    // ====================================
    // 고래 광역공격 회피용 점프 판정
    // ====================================

    if (m.type === 'jump') {
      const now = Date.now();

      // 앉은 상태에서는 점프 불가
      // 점프 연타로 회피 판정을 조작하지 않도록 제한
      if (
        p.hp > 0 &&
        !p.seated &&
        now - p.lastJumpAt >= 850
      ) {
        p.lastJumpAt = now;
      }

      return;
    }

    // ====================================
    // 고래의 결정 선착순 획득
    // ====================================

    if (m.type === 'loot_pickup') {
      // 서버에서 지급 판정 및 영구 저장을 완료한 뒤
      // 현재 인벤토리를 다시 보내 즉시 갱신한다.
      void (async () => {
        try {
          await raid.pickup(ws, p);

          if (p.ready && ws.readyState === WebSocket.OPEN) {
            await raid.inventory.sendSnapshot(ws, p);
          }

        } catch (error) {
          console.error(
            '[JMC] 보스 보상 수령 오류:',
            error
          );

          send(ws, {
            type: 'raid_notice',
            message:
              '아이템 처리에 실패했습니다. 다시 시도해 주세요.'
          });
        }
      })();

      return;
    }

    // ====================================
    // 고래의 결정 5개 조합
    // ====================================

    if (m.type === 'inventory_craft') {
      // Google 로그인과 게스트 모두 조합 가능.
      // 게스트는 기존에 발급된 인벤토리 식별값으로 소유권을 확인한다.
      if (!p.ready || !p.inventoryHash) {
        send(ws, {
          type: 'inventory_notice',
          message: '인벤토리 정보를 확인할 수 없습니다. 새로고침 후 다시 입장해 주세요.'
        });
        return;
      }

      void (async () => {
        try {
          // 조합은 DB에서 보유 비늘 5개를 잠그고 차감한다.
          await raid.inventory.craft(ws, p);
        } catch (error) {
          console.error('[JMC] 아이템 조합 오류:', error);
          send(ws, {
            type: 'inventory_notice',
            message: '고래 결정 조합에 실패했습니다. 다시 시도해 주세요.'
          });
        }
      })();

      return;
    }
    // ====================================
    // 행운의 선물상자 개봉
    // ====================================

    if (m.type === 'inventory_box_open') {
      // 로그인 여부가 아닌 서버측 인벤토리 소유권을 확인한다.
      if (!p.ready || !p.inventoryHash) {
        send(ws, {
          type: 'inventory_notice',
          message: '인벤토리 정보를 확인할 수 없습니다. 새로고침 후 다시 입장해 주세요.'
        });
        return;
      }

      void raid.inventory.openBox(
        ws,
        p,
        m.boxId
      ).catch(error => {
        console.error(
          '[JMC] 선물상자 개봉 오류:',
          error
        );

        send(ws, {
          type: 'inventory_notice',
          message:
            '선물상자 개봉에 실패했습니다.'
        });
      });

      return;
    }
    // ====================================
    // 캐릭터 이동 동기화
    // ====================================

    if (m.type === 'move') {

      const now = Date.now();

      if (now - p.lastMove < 80) {
        return;
      }

      const x = Number(m.x);
      const z = Number(m.z);
      const direction = Number(m.direction);

      if (
        !Number.isFinite(x) ||
        !Number.isFinite(z)
      ) {
        return;
      }

      // 순간이동을 방지하기 위한 서버 좌표 검증
      const seconds = Math.max(
        .08,
        Math.min(
          1,
          (now - (p.lastMove || p.joinedAt)) / 1000
        )
      );

      const maxStep = 6.5 * seconds + .4;

      if (
        Math.hypot(x - p.x, z - p.z) > maxStep
      ) {
        send(ws, {
          type: 'position_correct',
          x: p.x,
          y: p.y,
          z: p.z
        });

        p.lastMove = now;
        return;
      }

      p.x = Math.max(
        -18,
        Math.min(18, x)
      );

      p.z = Math.max(
        -18,
        Math.min(18, z)
      );

      if (Number.isFinite(Number(m.y))) {
        p.y = Math.max(
          0,
          Math.min(2.5, Number(m.y))
        );
      }

      p.seated = m.seated === true;

      if (Number.isFinite(direction)) {
        p.direction = Math.atan2(
          Math.sin(direction),
          Math.cos(direction)
        );
      }

      p.lastMove = now;

      presence();

      return;
    }

    // ====================================
    // 실시간 마법 공격
    // ====================================

    if (m.type === 'magic') {

      // 관전 중이거나 NPC 전환을 신청한 이용자는 공격 불가
      if (p.npcMode === 'npc' || p.npcPendingMode === 'npc') {
        return;
      }

      // 관리자가 마법 공격을 중단한 경우
      if (!adminState.magicEnabled) {
        return;
      }

      const now = Date.now();

      if (
        now - p.lastMagic <
        MAGIC_FIRE_INTERVAL
      ) {
        return;
      }

      p.lastMagic = now;

      const dirX = Math.sin(p.direction);
      const dirZ = Math.cos(p.direction);

      const shotId = crypto.randomUUID();

      magicShots.push({
        id: shotId,
        owner: p,
        x: p.x + dirX * 0.85,
        z: p.z + dirZ * 0.85,
        y: p.y + 1.15,
        dirX,
        dirZ,
        born: now,
        prevTime: now
      });

      const magicEvent = {
        type: 'magic',

        shotId,

        senderId: p.id,

        animal: p.animal,

        x: p.x,
        y: p.y,
        z: p.z,

        direction: p.direction,

        time: now
      };

      broadcast(magicEvent);

      return;
    }

    // ====================================
    // 실시간 채팅
    // ====================================

    if (m.type === 'chat') {

      // 관리자가 일반 채팅을 중단한 경우
      if (!adminState.chatEnabled) {
        return;
      }

      resetChatAtKoreanMidnight();

      const now = Date.now();

      if (now - p.lastChat < 700) {
        return;
      }

      const message = clean(m.message, 100);

      if (!message) {
        return;
      }

      p.lastChat = now;

      const item = {
        id: crypto.randomUUID(),

        senderId: p.id,

        name: p.name,
        animal: p.animal,

        message,

        time: now
      };

      history.push(item);

      if (history.length > 40) {
        history.shift();
      }

      broadcast({
        type: 'chat',
        item
      });

      return;
    }

    // ====================================
    // 롱 / 숏 투표
    // ====================================

    if (m.type === 'vote') {

      if (
        !['long', 'short'].includes(m.side) ||
        p.vote === m.side
      ) {
        return;
      }

      if (p.vote) {
        votes[p.vote] = Math.max(
          0,
          votes[p.vote] - 1
        );
      }

      p.vote = m.side;

      votes[p.vote]++;

      broadcast({
        type: 'votes',
        votes: {...votes}
      });

      return;
    }
  });

  // ======================================
  // 접속 종료
  // ======================================

  ws.on('close', () => {

    if (p.vote) {
      votes[p.vote] = Math.max(
        0,
        votes[p.vote] - 1
      );

      broadcast({
        type: 'votes',
        votes: {...votes}
      });
    }

    clients.delete(ws);

    presence();
  });

  // ======================================
  // WebSocket 오류 처리
  // ======================================

  ws.on('error', err => {
    console.error(
      'WebSocket:',
      err.message
    );
  });
});

// ========================================
// 마법 명중 판정 및 HP 실시간 동기화
// ========================================

function updateMagicCollisions() {

  const now = Date.now();

  const activePlayers = [...clients.entries()]
    .filter(([, p]) => p.ready && p.hp > 0);

  for (
    let i = magicShots.length - 1;
    i >= 0;
    i--
  ) {

    const shot = magicShots[i];

    if (
      !shot.owner.ready ||
      now - shot.born > MAGIC_LIFETIME
    ) {
      magicShots.splice(i, 1);
      continue;
    }

    const dt = Math.max(
      0,
      Math.min(
        (now - shot.prevTime) / 1000,
        0.12
      )
    );

    shot.prevTime = now;

    const startX = shot.x;
    const startZ = shot.z;

    const endX =
      startX +
      shot.dirX * MAGIC_SPEED * dt;

    const endZ =
      startZ +
      shot.dirZ * MAGIC_SPEED * dt;

    const dx = endX - startX;
    const dz = endZ - startZ;

    const lengthSq = dx * dx + dz * dz;

    let nearest = null;

    for (const [targetWs, target] of activePlayers) {

      if (
        !target.ready ||
        target.hp <= 0 ||
        target === shot.owner ||
        target.npcMode === 'npc'
      ) {
        continue;
      }

      if (
        Math.abs(
          shot.y - (target.y + 1.0)
        ) > 0.85
      ) {
        continue;
      }

      const t = lengthSq > 0
        ? Math.max(
            0,
            Math.min(
              1,
              (
                (target.x - startX) * dx +
                (target.z - startZ) * dz
              ) / lengthSq
            )
          )
        : 0;

      const impactX = startX + dx * t;
      const impactZ = startZ + dz * t;

      const distance = Math.hypot(
        target.x - impactX,
        target.z - impactZ
      );

      if (distance > MAGIC_HIT_RADIUS) {
        continue;
      }

      if (!nearest || t < nearest.t) {
        nearest = {
          targetWs,
          target,
          t,
          impactX,
          impactZ
        };
      }
    }

    const bossPoint = raid.collision(
      shot,
      startX,
      startZ,
      endX,
      endZ
    );

    // 이용자·고래·돌고래 중 실제 탄환에 가장 먼저 닿는 대상을 판정.
    const dolphinPoint = dolphins.collision(
      shot,
      startX,
      startZ,
      endX,
      endZ
    );

    if (
      dolphinPoint &&
      (!nearest || dolphinPoint.t < nearest.t) &&
      (!bossPoint || dolphinPoint.t < bossPoint.t)
    ) {
      magicShots.splice(i, 1);
      dolphins.hit(dolphinPoint.id, 1, shot.id);
      continue;
    }

    if (
      bossPoint &&
      (!nearest || bossPoint.t < nearest.t)
    ) {
      magicShots.splice(i, 1);
      raid.hit(shot, bossPoint);
      continue;
    }

    if (!nearest) {
      shot.x = endX;
      shot.z = endZ;
      continue;
    }

    // ====================================
    // 실제 명중 처리
    // ====================================

    const {
      targetWs,
      target,
      impactX,
      impactZ
    } = nearest;

    magicShots.splice(i, 1);

    // 실드 활성 상태: 기본 마법 공격(A)도 10초 동안 모두 방어한다.
    // 미사일과 동일한 서버측 판정을 사용하며 실드 지속시간은 차감하지 않는다.
    if (shieldSystem.blockMissile(target)) {
      broadcast({
        type: 'magic_hit',
        shotId: shot.id,
        targetId: target.id,
        x: impactX,
        y: shot.y,
        z: impactZ,
        dirX: shot.dirX,
        dirZ: shot.dirZ,
        hp: target.hp,
        shielded: true
      });
      continue;
    }

    target.hp = Math.max(
      0,
      target.hp - 1
    );

    send(targetWs, {
      type: 'hp',
      hp: target.hp,
      maxHp: MAX_HP
    });

    broadcast({
      type: 'player_hp',
      id: target.id,
      hp: target.hp,
      maxHp: MAX_HP
    });

    // 마법탄 소멸 + 피격 액션 동기화
    broadcast({
      type: 'magic_hit',

      shotId: shot.id,

      targetId: target.id,

      x: impactX,
      y: shot.y,
      z: impactZ,

      dirX: shot.dirX,
      dirZ: shot.dirZ,

      hp: target.hp
    });

if (target.hp === 0) {

  // Google 계정 이용자끼리의 PVP 사망만 기록
  if (
    shot.owner.googleSub &&
    target.googleSub &&
    shot.owner.googleSub !== target.googleSub
  ) {
    void recordPvpKill(
      shot.owner.googleSub,
      target.googleSub
    ).catch(error => {
      console.error(
        '[JMC] PVP 전적 저장 실패:',
        error
      );
    });
  }

  target.ready = false;

  send(targetWs, {
    type: 'death',
    message: '사망하셨습니다',
    hp: 0
  });

  targetWs.close(
    4001,
    'HP depleted'
  );

  presence();
}
  }
}

setInterval(
  updateMagicCollisions,
  40
).unref();

// ========================================
// API 캐시 함수
// ========================================

async function cached(
  cache,
  key,
  ttl,
  loader
) {

  const old = cache.get(key);

  if (
    old &&
    Date.now() - old.time < ttl
  ) {
    return old.data;
  }

  const data = await loader();

  cache.set(key, {
    time: Date.now(),
    data
  });

  return data;
}

// ========================================
// 암호화폐 실시간 시세 API
// ========================================

app.get('/api/price/:symbol', async (req, res) => {

  const symbol = req.params.symbol.toUpperCase();

  if (!SYMBOLS.includes(symbol)) {

    return res.status(404).json({
      error: 'Unknown symbol'
    });
  }

  try {

    const data = await cached(
      priceCache,
      symbol,
      10000,
      async () => {

        const response = await fetch(
          `https://api.coinbase.com/v2/prices/${symbol}-USD/spot`,
          {
            signal: AbortSignal.timeout(9000)
          }
        );

        if (!response.ok) {
          throw Error('Price unavailable');
        }

        const json = await response.json();

        const price = Number(
          json?.data?.amount
        );

        if (!Number.isFinite(price)) {
          throw Error('Invalid price');
        }

        return {price};
      }
    );

    res.set(
      'Cache-Control',
      'no-store'
    ).json(data);

  } catch (e) {

    console.error(
      symbol,
      e.message
    );

    res.status(502).json({
      error: 'Price unavailable'
    });
  }
});

// ========================================
// 암호화폐 캔들 차트 API
// ========================================

app.get('/api/candles/:symbol', async (req, res) => {

  const symbol = req.params.symbol.toUpperCase();

  const granularity = Number(
    req.query.granularity
  );

  const requested = Number(
    req.query.limit
  );

  const limit = Number.isFinite(requested)
    ? Math.max(
        2,
        Math.min(
          300,
          Math.floor(requested)
        )
      )
    : 96;

  if (
    !SYMBOLS.includes(symbol) ||
    ![60, 900, 3600].includes(granularity)
  ) {
    return res.status(400).json({
      error: 'Invalid request'
    });
  }

  const key =
    `${symbol}:${granularity}:${limit}`;

  try {

    const data = await cached(
      candleCache,
      key,
      45000,
      async () => {

        const end = Date.now();

        const start =
          end - granularity * limit * 1000;

        const url = new URL(
          `https://api.exchange.coinbase.com/products/${symbol}-USD/candles`
        );

        url.searchParams.set(
          'start',
          new Date(start).toISOString()
        );

        url.searchParams.set(
          'end',
          new Date(end).toISOString()
        );

        url.searchParams.set(
          'granularity',
          String(granularity)
        );

        const response = await fetch(
          url,
          {
            headers: {
              'User-Agent': 'JMC-Invest-Lounge/1.0'
            },
            signal: AbortSignal.timeout(10000)
          }
        );

        if (!response.ok) {
          throw Error('Candles unavailable');
        }

        const raw = await response.json();

        if (!Array.isArray(raw)) {
          throw Error('Invalid candle response');
        }

        const candles = raw
          .filter(a =>
            Array.isArray(a) &&
            a.length >= 5
          )
          .map(a => ({
            time: Number(a[0]),
            low: Number(a[1]),
            high: Number(a[2]),
            open: Number(a[3]),
            close: Number(a[4])
          }))
          .filter(c =>
            Object.values(c)
              .every(Number.isFinite)
          )
          .sort((a, b) =>
            a.time - b.time
          )
          .slice(-limit);

        if (!candles.length) {
          throw Error('Empty candle data');
        }

        return {candles};
      }
    );

    res.set(
      'Cache-Control',
      'public, max-age=30'
    ).json(data);

  } catch (e) {

    console.error(
      symbol,
      e.message
    );

    res.status(502).json({
      error: 'Candles unavailable'
    });
  }
});

// ========================================
// 서버 상태 확인 API
// ========================================

app.get('/api/health', (_req, res) => {

  res.json({
    ok: true,
    online: [...clients.values()]
      .filter(p => p.ready).length
  });
});

// ========================================
// 서버 실행
// ========================================

const port = Number(process.env.PORT) || 3000;

server.listen(
  port,
  '0.0.0.0',
  () => {
    console.log(
      `JMC Lounge listening on ${port}`
    );
  }
);
