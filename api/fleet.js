import { get, put } from '@vercel/blob';

const BLOB_PATH = 'dsb-fleet-data.json';
const LOGIN_LOGS_PATH = 'dsb-login-logs.json';

const USERS = {
  jack: { password: process.env.DSB_ADMIN_PASSWORD || 'Dsb@123', role: 'admin' },
  user: { password: process.env.DSB_USER_PASSWORD || 'dsb123@', role: 'user' },
  dsb: { password: process.env.DSB_VIEWER_PASSWORD || 'dsb123@', role: 'user' }
};

function parseBasicAuth(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep === -1) return null;
    const userId = decoded.slice(0, sep);
    const password = decoded.slice(sep + 1);
    const account = USERS[userId];
    if (!account || account.password !== password) return null;
    return { userId, role: account.role };
  } catch {
    return null;
  }
}

async function readJsonBlob(path) {
  try {
    const result = await get(path, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const text = await new Response(result.stream).text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function writeJsonBlob(path, payload) {
  await put(path, JSON.stringify(payload), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 0
  });
}

function summarizeUserAgent(ua = '') {
  const isMobile = /android|iphone|ipad|ipod|mobile/i.test(ua);
  const device = isMobile ? 'Mobile' : 'Laptop / Desktop';
  let os = 'Unknown OS';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';
  return `${device} (${os})`;
}

async function recordLoginEvent(auth, req) {
  const existing = (await readJsonBlob(LOGIN_LOGS_PATH)) || [];
  const logs = Array.isArray(existing) ? existing : [];
  const entry = {
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    userId: auth.userId,
    role: auth.role,
    timestamp: Date.now(),
    device: summarizeUserAgent(req.headers['user-agent'] || '')
  };
  const updated = [entry, ...logs].slice(0, 100);
  await writeJsonBlob(LOGIN_LOGS_PATH, updated);
  return updated;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  const auth = parseBasicAuth(req);
  if (!auth) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Cloud storage not configured' });
  }

  if (req.method === 'GET') {
    try {
      const isLoginEvent = req.query && req.query.login === '1';
      let loginLogs = null;
      if (isLoginEvent) {
        loginLogs = await recordLoginEvent(auth, req);
      } else if (auth.role === 'admin') {
        loginLogs = (await readJsonBlob(LOGIN_LOGS_PATH)) || [];
      }

      const stored = await readJsonBlob(BLOB_PATH);
      if (!stored) {
        return res.status(200).json({
          role: auth.role,
          userId: auth.userId,
          empty: true,
          ...(auth.role === 'admin' ? { loginLogs: loginLogs || [] } : {})
        });
      }
      return res.status(200).json({
        role: auth.role,
        userId: auth.userId,
        empty: false,
        updatedAt: stored.updatedAt || 0,
        data: stored.data,
        ...(auth.role === 'admin' ? { loginLogs: loginLogs || [] } : {})
      });
    } catch (err) {
      console.error('GET /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to load fleet data' });
    }
  }

  if (req.method === 'PUT') {
    if (auth.role !== 'admin') {
      return res.status(403).json({ error: 'Only Admin can modify fleet data' });
    }

    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!body || !body.data || !Array.isArray(body.data.trucks) || !Array.isArray(body.data.drivers)) {
        return res.status(400).json({ error: 'Invalid fleet data payload' });
      }

      const payload = {
        updatedAt: Date.now(),
        updatedBy: auth.userId,
        data: {
          companyName: body.data.companyName || 'DSB BOREWELLS',
          trucks: body.data.trucks,
          drivers: body.data.drivers
        }
      };

      await writeJsonBlob(BLOB_PATH, payload);

      return res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
    } catch (err) {
      console.error('PUT /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to save fleet data' });
    }
  }

  if (req.method === 'DELETE') {
    if (auth.role !== 'admin') {
      return res.status(403).json({ error: 'Only Admin can clear login logs' });
    }
    try {
      await writeJsonBlob(LOGIN_LOGS_PATH, []);
      return res.status(200).json({ ok: true, loginLogs: [] });
    } catch (err) {
      console.error('DELETE /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to clear login logs' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
