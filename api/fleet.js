import { list, put } from '@vercel/blob';

const BLOB_PATH = 'dsb-fleet-data.json';

const USERS = {
  jack: { password: process.env.DSB_ADMIN_PASSWORD || 'Dsb@123', role: 'admin' },
  user: { password: process.env.DSB_USER_PASSWORD || '1234', role: 'user' }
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

async function readFleetBlob() {
  const { blobs } = await list({ prefix: BLOB_PATH, limit: 1 });
  if (!blobs || blobs.length === 0) return null;

  const target = blobs.find((b) => b.pathname === BLOB_PATH) || blobs[0];
  const res = await fetch(target.url, {
    headers: {
      Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}`
    },
    cache: 'no-store'
  });

  if (!res.ok) {
    throw new Error(`Failed to read blob: ${res.status}`);
  }
  return res.json();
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
      const stored = await readFleetBlob();
      if (!stored) {
        return res.status(200).json({ role: auth.role, userId: auth.userId, empty: true });
      }
      return res.status(200).json({
        role: auth.role,
        userId: auth.userId,
        empty: false,
        updatedAt: stored.updatedAt || 0,
        data: stored.data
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

      await put(BLOB_PATH, JSON.stringify(payload), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json',
        cacheControlMaxAge: 0
      });

      return res.status(200).json({ ok: true, updatedAt: payload.updatedAt });
    } catch (err) {
      console.error('PUT /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to save fleet data' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
