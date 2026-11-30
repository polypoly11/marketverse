// JMC Sendbee Gift Coupon Bulk Import v4 (code_hash NOT NULL fix)
// Required packages: exceljs, multer, jszip
// Keeps the existing gift-box reward logic unchanged.
// A single coupon + single image can be matched automatically.
// For multiple coupons, require explicit image_file mapping or a filename matching the coupon code.
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import multer from 'multer';
import JSZip from 'jszip';

const MAX_ROWS = 1000;
const MAX_IMAGE_BYTES = 1_500_000;
const MAX_EXTRACTED_BYTES = 100_000_000;
const normalize = v => String(v ?? '').trim();
const normalizeKey = v => normalize(v).toLowerCase().replace(/[\s_()-]/g, '');
const allowedImage = /\.(png|jpe?g|webp)$/i;

const ALIASES = {
  brand: ['brand', '브랜드', '제조사', '브랜드명'],
  title: ['title', '상품명', '제품명', '상품', '상품이름'],
  code: ['coupon_code', '쿠폰번호', '쿠폰 번호', '핀번호', '핀 번호', 'pin', '바코드번호', '쿠폰 pin'],
  expires: ['expires_at', '유효기간', '사용기한', '만료일', '유효기간종료일'],
  image: ['image_file', '이미지파일', '이미지파일명', '이미지명', '파일명']
};
const aliasIndex = new Map(
  Object.entries(ALIASES).flatMap(([name, variants]) =>
    variants.map(v => [normalizeKey(v), name])
  )
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 2, fileSize: 35 * 1024 * 1024, fieldSize: 4096 },
  fileFilter(req, file, cb) {
    if (file.fieldname === 'spreadsheet' && /\.xlsx$/i.test(file.originalname)) return cb(null, true);
    if (file.fieldname === 'images' && /\.zip$/i.test(file.originalname)) return cb(null, true);
    cb(new Error('엑셀(.xlsx)과 이미지 ZIP(.zip) 파일만 등록할 수 있습니다.'));
  }
});

function authorize(req) {
  const secret = process.env.JMC_GIFT_IMPORT_KEY;
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!secret || secret.length < 24 || !token) return false;
  return crypto.timingSafeEqual(
    crypto.createHash('sha256').update(secret).digest(),
    crypto.createHash('sha256').update(token).digest()
  );
}

function plainCell(cell) {
  const v = cell?.value;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.text != null) return String(v.text);
    if (v.result != null) return String(v.result);
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || '').join('');
  }
  return String(v);
}

function parseExpiry(text) {
  const s = normalize(text).replace(/[./]/g, '-');
  const date = /^\d{4}-\d{1,2}-\d{1,2}$/.test(s)
    ? new Date(s + 'T00:00:00Z')
    : new Date(s);
  if (!s || !Number.isFinite(date.getTime())) throw new Error('유효기간 누락 또는 잘못된 날짜');
  const result = date.toISOString().slice(0, 10);
  if (result < new Date().toISOString().slice(0, 10)) throw new Error('이미 만료된 쿠폰');
  return result;
}

function stem(name) {
  return normalize(name)
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9가-힣]/g, '')
    .toLowerCase();
}

function detectMime(filename, buffer) {
  if (/\.png$/i.test(filename) &&
      buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (/\.jpe?g$/i.test(filename) && buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (/\.webp$/i.test(filename) &&
      buffer.subarray(0, 4).toString() === 'RIFF' &&
      buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  throw new Error('이미지 형식 또는 확장자가 올바르지 않습니다: ' + filename);
}

async function extractImages(zipBytes) {
  const zip = await JSZip.loadAsync(zipBytes, { checkCRC32: false });
  const entries = Object.values(zip.files).filter(f =>
    !f.dir && !f.name.startsWith('__MACOSX/') && !/\/\./.test(f.name)
  );
  const images = entries.filter(f => allowedImage.test(f.name));
  if (images.length > MAX_ROWS) throw new Error('이미지 파일은 최대 1000개까지 지원합니다.');
  if (images.length !== entries.length) throw new Error('이미지 ZIP에는 PNG/JPG/WEBP 파일만 넣어주세요.');

  const map = new Map();
  let total = 0;
  for (const entry of images) {
    const filename = entry.name.replace(/\\/g, '/').split('/').pop();
    const key = stem(filename);
    if (map.has(key)) throw new Error('이미지 파일명 중복: ' + filename);
    const bytes = await entry.async('nodebuffer');
    total += bytes.length;
    if (bytes.length > MAX_IMAGE_BYTES || total > MAX_EXTRACTED_BYTES) {
      throw new Error('이미지 크기 또는 전체 압축해제 용량 초과');
    }
    const mime = detectMime(filename, bytes);
    map.set(key, { filename, data: 'data:' + mime + ';base64,' + bytes.toString('base64') });
  }
  if (!map.size) throw new Error('ZIP에서 쿠폰 이미지를 찾지 못했습니다.');
  return map;
}

async function parseRows(xlsx) {
  if (xlsx.length > 4 * 1024 * 1024) throw new Error('엑셀은 4MB 이하로 등록해주세요.');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(xlsx);
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('엑셀 시트가 없습니다.');

  let headers, headerRow = 0;
  for (let n = 1; n <= Math.min(10, sheet.rowCount); n++) {
    const candidate = {};
    sheet.getRow(n).eachCell((cell, idx) => {
      const name = aliasIndex.get(normalizeKey(plainCell(cell)));
      if (name) candidate[name] = idx;
    });
    if (candidate.code && candidate.expires) {
      headers = candidate;
      headerRow = n;
      break;
    }
  }
  if (!headers) {
    throw new Error('엑셀에서 쿠폰번호·유효기간 열을 찾지 못했습니다. 센드비 실제 파일을 확인해야 합니다.');
  }

  const result = [], issues = [], seen = new Set();
  for (let n = headerRow + 1; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n);
    const get = field => headers[field] ? normalize(plainCell(row.getCell(headers[field]))) : '';
    const code = get('code');
    if (!code && !get('title') && !get('expires')) continue;
    try {
      if (typeof row.getCell(headers.code).value === 'number') {
        throw new Error('숫자로 저장된 쿠폰번호는 앞자리 0이 소실될 수 있습니다. 텍스트로 저장된 파일이 필요합니다.');
      }
      if (!code || code.length > 150) throw new Error('쿠폰번호 누락 또는 너무 김');
      if (seen.has(code)) throw new Error('엑셀 내 중복 쿠폰번호');
      seen.add(code);
      result.push({
        row: n,
        code,
        brand: get('brand') || '모바일 쿠폰',
        title: get('title') || '모바일 쿠폰',
        expires: parseExpiry(get('expires')),
        imageFile: get('image')
      });
    } catch (e) {
      issues.push({ row: n, error: e.message });
    }
  }
  if (result.length > MAX_ROWS) throw new Error('최대 1000개까지 등록할 수 있습니다.');
  if (!result.length) throw new Error('엑셀에 등록 가능한 쿠폰이 없습니다.');
  if (issues.length) throw Object.assign(new Error('엑셀 데이터 오류'), { details: issues.slice(0, 20) });
  return result;
}

async function validateSchema(pool) {
  const r = await pool.query(
    `SELECT column_name, data_type, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'jmc_gift_coupons'`
  );
  const m = new Map(r.rows.map(x => [x.column_name, x]));
  for (const name of ['id', 'brand', 'title', 'coupon_code', 'code_hash', 'image_data', 'expires_at', 'status']) {
    if (!m.has(name)) throw new Error('JMC 기존 쿠폰 테이블에 ' + name + ' 열이 없습니다.');
  }
  const hashColumn = m.get('code_hash');
  if (!['text', 'character varying', 'character'].includes(hashColumn.data_type)) {
    throw new Error('code_hash 열 자료형이 문자열이 아닙니다. 기존 기프티콘 저장 코드를 확인해야 합니다.');
  }
  const id = m.get('id');
  if (id.data_type !== 'uuid' && !id.column_default) {
    throw new Error('기존 쿠폰 테이블 id 생성 방식을 확인해야 합니다.');
  }
  return !id.column_default && id.data_type === 'uuid';
}

export function mountSendbeeGiftImport(app, pool) {
  const requireAuth = (req, res, next) =>
    authorize(req) ? next() : res.status(401).json({ error: '관리자 인증 실패' });

  app.get('/api/admin/sendbee-gifts/stock', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!pool) throw new Error('PostgreSQL 연결 없음');
      const r = await pool.query(
        `SELECT status, COUNT(*)::int AS count FROM jmc_gift_coupons GROUP BY status`
      );
      res.json({ ok: true, stock: Object.fromEntries(r.rows.map(x => [x.status, x.count])) });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post(
    '/api/admin/sendbee-gifts/import',
    requireAuth,
    upload.fields([{ name: 'spreadsheet', maxCount: 1 }, { name: 'images', maxCount: 1 }]),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        if (!pool) throw new Error('PostgreSQL 연결 없음');
        const spreadsheet = req.files?.spreadsheet?.[0]?.buffer;
        const zip = req.files?.images?.[0]?.buffer;
        if (!spreadsheet || !zip) throw new Error('xlsx와 이미지 ZIP을 모두 선택해주세요.');

        let rows;
        let images;
        try {
          rows = await parseRows(spreadsheet);
        } catch (error) {
          throw new Error('엑셀 파일 분석 실패: ' + error.message);
        }
        try {
          images = await extractImages(zip);
        } catch (error) {
          throw new Error('이미지 ZIP 분석 실패: ' + error.message);
        }

        const missing = [];
        const mapped = [];
        const used = new Set();
        const singlePair = rows.length === 1 && images.size === 1;
        const onlyImage = singlePair ? [...images.values()][0] : null;

        for (const r of rows) {
          const key = stem(r.imageFile || r.code);
          // Safe fallback only for an unambiguous one-row/one-image upload.
          // Do NOT guess coupon_0, coupon_1, ... order for bulk imports.
          const image = images.get(key) || (singlePair && !r.imageFile ? onlyImage : null);
          if (!image) {
            missing.push({
              row: r.row,
              code_end: r.code.slice(-4),
              expected: r.imageFile || '(쿠폰번호와 동일한 이미지 파일명 필요)'
            });
            continue;
          }
          used.add(stem(image.filename));
          mapped.push({ ...r, image: image.data });
        }

        if (missing.length) {
          return res.status(422).json({
            error: '엑셀과 이미지 ZIP이 정확히 매칭되지 않았습니다. 데이터는 등록되지 않았습니다.',
            unmatched: missing.slice(0, 20),
            message: '여러 쿠폰을 등록하려면 엑셀 image_file 열에 각 쿠폰에 대응하는 이미지 파일명을 입력해야 합니다.'
          });
        }

        const explicitUUID = await validateSchema(pool);
        // Existing coupons must use the same SHA-256 code hashing scheme.
        // Stop rather than silently mixing incompatible hash formats.
        const existingHash = await pool.query(
          `SELECT coupon_code, code_hash FROM jmc_gift_coupons
            WHERE coupon_code IS NOT NULL AND code_hash IS NOT NULL LIMIT 1`
        );
        if (existingHash.rowCount) {
          const sample = existingHash.rows[0];
          const expectedHash = crypto.createHash('sha256')
            .update(String(sample.coupon_code)).digest('hex');
          if (String(sample.code_hash).toLowerCase() !== expectedHash) {
            throw new Error('기존 code_hash 생성 방식이 SHA-256과 다릅니다. 기존 쿠폰 등록 모듈의 해시 규칙을 먼저 확인해야 합니다.');
          }
        }
        const db = await pool.connect();
        let inserted = 0, duplicate = 0;
        try {
          await db.query('BEGIN');
          await db.query('SELECT pg_advisory_xact_lock($1)', [772123]);
          for (const r of mapped) {
            const exists = await db.query(
              'SELECT id FROM jmc_gift_coupons WHERE coupon_code=$1 LIMIT 1', [r.code]
            );
            if (exists.rowCount) {
              duplicate++;
              continue;
            }
            // code_hash is mandatory in the existing database schema.
            const codeHash = crypto.createHash('sha256').update(r.code).digest('hex');
            const names = ['brand', 'title', 'coupon_code', 'code_hash', 'image_data', 'expires_at', 'status'];
            const values = [
              r.brand.slice(0, 100), r.title.slice(0, 180), r.code,
              codeHash, r.image, r.expires, 'unused'
            ];
            if (explicitUUID) {
              names.unshift('id');
              values.unshift(crypto.randomUUID());
            }
            await db.query(
              `INSERT INTO jmc_gift_coupons (${names.join(',')}) VALUES (${values.map((_, i) => '$' + (i + 1)).join(',')})`,
              values
            );
            inserted++;
          }
          await db.query('COMMIT');
        } catch (e) {
          await db.query('ROLLBACK');
          throw e;
        } finally {
          db.release();
        }
        res.json({
          ok: true,
          imported: inserted,
          duplicates: duplicate,
          matched: mapped.length,
          extra_images: images.size - used.size
        });
      } catch (e) {
        console.error('[JMC Sendbee bulk import]', e);
        res.status(400).json({ error: e.message, details: e.details });
      }
    }
  );
}
