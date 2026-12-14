import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {fileURLToPath} from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const DATA_DIR = path.resolve(__dirname, 'data');
const SESSIONS_FILE = path.join(DATA_DIR, 'student-sessions.json');
const TEACHER_AUTH_FILE = path.join(DATA_DIR, 'teacher-auth.json');

const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL ?? '').trim().replace(/\/+$/, '');
const UPSTASH_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN ?? '').trim();
const HAS_UPSTASH = UPSTASH_URL.startsWith('https://') && UPSTASH_TOKEN.length > 0;
const UPSTASH_SESSIONS_KEY = 'seojae:student_sessions';
const UPSTASH_TEACHER_AUTH_KEY = 'seojae:teacher_auth';

const TEACHER_TOKEN_SECRET =
  process.env.TEACHER_TOKEN_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface StoredStudentRecord {
  studentId: string;
  studentName: string;
  classGroup?: string;
  updatedAt: string;
  state: Record<string, unknown>;
}

interface StoredTeacherAuth {
  salt: string;
  hash: string;
  createdAt: string;
}

let writeQueue: Promise<void> = Promise.resolve();

async function upstashCommand<T = unknown>(command: string[]): Promise<T | null> {
  if (!HAS_UPSTASH) return null;
  const res = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) {
    throw new Error(`Upstash storage error (${res.status})`);
  }
  const data = (await res.json()) as {result?: T};
  return data.result ?? null;
}

function makeStudentKey(studentId: string, studentName: string): string {
  const cleanId = studentId.trim().replace(/\s+/g, '');
  const cleanName = studentName.trim().replace(/\s+/g, '');
  return `${cleanId}::${cleanName}`.toLowerCase();
}

function parseClassGroupFromStudentId(studentId: string): string {
  const trimmed = studentId.trim();
  const koreanMatch = trimmed.match(/^([1-3])\s*학년\s*(\d{1,2})\s*반/);
  if (koreanMatch) {
    return `${koreanMatch[1]}학년 ${Number(koreanMatch[2])}반`;
  }

  const cleanId = trimmed.replace(/\s+/g, '');
  const fiveDigit = cleanId.match(/^([1-3])(\d{2})(\d{2})$/);
  if (fiveDigit) {
    return `${fiveDigit[1]}학년 ${Number(fiveDigit[2])}반`;
  }
  const fourDigit = cleanId.match(/^([1-3])([1-9])(\d{2})$/);
  if (fourDigit) {
    return `${fourDigit[1]}학년 ${Number(fourDigit[2])}반`;
  }
  const hyphenId = cleanId.match(/^([1-3])[-.](\d{1,2})[-.]\d{1,2}$/);
  if (hyphenId) {
    return `${hyphenId[1]}학년 ${Number(hyphenId[2])}반`;
  }
  return '반 미지정';
}

async function readSessionsMap(): Promise<Record<string, StoredStudentRecord>> {
  if (HAS_UPSTASH) {
    try {
      const raw = await upstashCommand<string>(['GET', UPSTASH_SESSIONS_KEY]);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  try {
    const raw = await fs.readFile(SESSIONS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeSessionsMap(map: Record<string, StoredStudentRecord>): Promise<void> {
  const serialized = JSON.stringify(map, null, 2);
  if (HAS_UPSTASH) {
    await upstashCommand(['SET', UPSTASH_SESSIONS_KEY, serialized]);
    return;
  }
  await fs.mkdir(DATA_DIR, {recursive: true});
  await fs.writeFile(SESSIONS_FILE, serialized, 'utf-8');
}

async function readTeacherAuth(): Promise<StoredTeacherAuth | null> {
  if (HAS_UPSTASH) {
    try {
      const raw = await upstashCommand<string>(['GET', UPSTASH_TEACHER_AUTH_KEY]);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredTeacherAuth>;
      if (parsed?.salt && parsed?.hash) {
        return {
          salt: parsed.salt,
          hash: parsed.hash,
          createdAt: parsed.createdAt || '',
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  try {
    const raw = await fs.readFile(TEACHER_AUTH_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredTeacherAuth>;
    if (parsed?.salt && parsed?.hash) {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt: parsed.createdAt || '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function verifySecretString(input: string, expected: string): boolean {
  const inputBuf = Buffer.from(input, 'utf-8');
  const expectedBuf = Buffer.from(expected, 'utf-8');
  if (inputBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, expectedBuf);
}

function signTeacherToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'teacher',
      exp: Date.now() + 1000 * 60 * 60 * 12,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TEACHER_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyTeacherToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TEACHER_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  if (!verifySecretString(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'teacher' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireTeacherAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: '교사 인증이 필요합니다.'});
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!verifyTeacherToken(token)) {
    res.status(401).json({error: '교사 인증이 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.'});
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '1mb'}));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({status: 'ok'});
  });

  // Student Session Load & Save Routes (studentId + studentName)
  app.post('/api/sessions/load', async (req: Request, res: Response) => {
    const {studentId, studentName} = req.body as {
      studentId?: string;
      studentName?: string;
    };

    const cleanId = (studentId ?? '').trim();
    const cleanName = (studentName ?? '').trim();

    if (!cleanId || !cleanName) {
      res.status(400).json({error: '학번과 이름을 모두 입력해 주세요.'});
      return;
    }

    if (cleanId.length > 40 || cleanName.length > 40) {
      res.status(400).json({error: '학번과 이름은 40자 이하로 입력해 주세요.'});
      return;
    }

    const key = makeStudentKey(cleanId, cleanName);
    const map = await readSessionsMap();
    const record = map[key];

    if (!record) {
      res.json({found: false});
      return;
    }

    res.json({
      found: true,
      updatedAt: record.updatedAt,
      state: record.state,
    });
  });

  app.post('/api/sessions/save', async (req: Request, res: Response) => {
    const {studentId, studentName, state} = req.body as {
      studentId?: string;
      studentName?: string;
      state?: Record<string, unknown>;
    };

    const cleanId = (studentId ?? '').trim();
    const cleanName = (studentName ?? '').trim();

    if (!cleanId || !cleanName || !state || typeof state !== 'object') {
      res.status(400).json({error: '학생 정보와 저장할 활동 데이터가 필요합니다.'});
      return;
    }

    if (cleanId.length > 40 || cleanName.length > 40) {
      res.status(400).json({error: '학번과 이름은 40자 이하로 입력해 주세요.'});
      return;
    }

    const key = makeStudentKey(cleanId, cleanName);
    const updatedAt = new Date().toISOString();
    const resolvedClassGroup = parseClassGroupFromStudentId(cleanId);

    const saveTask = writeQueue.then(async () => {
      const map = await readSessionsMap();
      map[key] = {
        studentId: cleanId,
        studentName: cleanName,
        classGroup: resolvedClassGroup,
        updatedAt,
        state,
      };
      await writeSessionsMap(map);
    });

    writeQueue = saveTask.catch(() => {});

    try {
      await saveTask;
      res.json({ok: true, updatedAt});
    } catch {
      res.status(500).json({error: '활동 저장 중 오류가 발생했습니다.'});
    }
  });

  // Teacher Auth Routes
  app.get('/api/teacher/status', async (_req: Request, res: Response) => {
    const envPasscode = (process.env.TEACHER_PASSCODE ?? '').trim();
    if (envPasscode) {
      res.json({configured: true, source: 'env'});
      return;
    }
    const stored = await readTeacherAuth();
    if (stored) {
      res.json({configured: true, source: 'claimed'});
      return;
    }
    res.json({configured: false, source: 'none'});
  });

  app.post('/api/teacher/setup', async (req: Request, res: Response) => {
    const envPasscode = (process.env.TEACHER_PASSCODE ?? '').trim();
    if (envPasscode) {
      res.status(409).json({error: '이미 환경 변수로 교사 비밀번호가 설정되어 있습니다.'});
      return;
    }

    const {passcode} = req.body as {passcode?: string};
    const trimmed = (passcode ?? '').trim();
    if (trimmed.length < 4 || trimmed.length > 64) {
      res.status(400).json({error: '교사용 비밀번호는 4자 이상 64자 이하로 설정해 주세요.'});
      return;
    }

    const existing = await readTeacherAuth();
    if (existing) {
      res.status(409).json({error: '이미 교사용 비밀번호가 설정되어 있습니다. 로그인해 주세요.'});
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(trimmed, salt);
    const payload: StoredTeacherAuth = {
      salt,
      hash,
      createdAt: new Date().toISOString(),
    };

    try {
      if (HAS_UPSTASH) {
        const result = await upstashCommand<string | null>([
          'SET',
          UPSTASH_TEACHER_AUTH_KEY,
          JSON.stringify(payload),
          'NX',
        ]);
        if (result !== 'OK') {
          res.status(409).json({error: '이미 교사용 비밀번호가 설정되어 있습니다.'});
          return;
        }
        res.json({token: signTeacherToken()});
        return;
      }

      await fs.mkdir(DATA_DIR, {recursive: true});
      await fs.writeFile(TEACHER_AUTH_FILE, JSON.stringify(payload, null, 2), {
        encoding: 'utf-8',
        flag: 'wx',
      });
      res.json({token: signTeacherToken()});
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        res.status(409).json({error: '이미 교사용 비밀번호가 설정되어 있습니다.'});
        return;
      }
      res.status(500).json({error: '교사용 비밀번호 저장 중 오류가 발생했습니다.'});
    }
  });

  app.post('/api/teacher/login', async (req: Request, res: Response) => {
    const {passcode} = req.body as {passcode?: string};
    const trimmed = (passcode ?? '').trim();
    if (!trimmed) {
      res.status(400).json({error: '교사용 비밀번호를 입력해 주세요.'});
      return;
    }

    const envPasscode = (process.env.TEACHER_PASSCODE ?? '').trim();
    if (envPasscode) {
      if (!verifySecretString(trimmed, envPasscode)) {
        res.status(401).json({error: '교사용 비밀번호가 일치하지 않습니다.'});
        return;
      }
      res.json({token: signTeacherToken()});
      return;
    }

    const stored = await readTeacherAuth();
    if (!stored) {
      res.status(400).json({error: '아직 교사용 비밀번호가 설정되지 않았습니다.'});
      return;
    }

    const candidateHash = hashPasscode(trimmed, stored.salt);
    if (!verifySecretString(candidateHash, stored.hash)) {
      res.status(401).json({error: '교사용 비밀번호가 일치하지 않습니다.'});
      return;
    }

    res.json({token: signTeacherToken()});
  });

  // Teacher: Aggregated Student Sessions
  app.get('/api/teacher/sessions', requireTeacherAuth, async (_req: Request, res: Response) => {
    const map = await readSessionsMap();
    const records = Object.entries(map)
      .map(([key, rec]) => ({
        key,
        studentId: rec.studentId,
        studentName: rec.studentName,
        classGroup: parseClassGroupFromStudentId(rec.studentId),
        updatedAt: rec.updatedAt,
        state: rec.state,
      }))
      .sort((a, b) => {
        const clsCmp = a.classGroup.localeCompare(b.classGroup, 'ko', {numeric: true});
        if (clsCmp !== 0) return clsCmp;
        return a.studentId.localeCompare(b.studentId, 'ko', {numeric: true});
      });

    res.json({records});
  });

  app.delete('/api/teacher/sessions/:key', requireTeacherAuth, async (req: Request, res: Response) => {
    const rawKey = req.params.key;
    const targetKey = typeof rawKey === 'string' ? decodeURIComponent(rawKey) : '';
    if (!targetKey) {
      res.status(400).json({error: '삭제할 학생 식별 키가 필요합니다.'});
      return;
    }

    const deleteTask = writeQueue.then(async () => {
      const map = await readSessionsMap();
      if (!(targetKey in map)) return false;
      delete map[targetKey];
      await writeSessionsMap(map);
      return true;
    });

    writeQueue = deleteTask.then(() => {}).catch(() => {});

    try {
      const deleted = await deleteTask;
      if (!deleted) {
        res.status(404).json({error: '해당 학생 기록을 찾을 수 없습니다.'});
        return;
      }
      res.json({ok: true});
    } catch {
      res.status(500).json({error: '학생 기록 삭제 중 오류가 발생했습니다.'});
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
