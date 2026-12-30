import { get, put } from '@vercel/blob';

const BLOB_PATH = 'dsb-fleet-data.json';
const LOGIN_LOGS_PATH = 'dsb-login-logs.json';
const AUTH_CONFIG_PATH = 'dsb-auth-config.json';
const PENDING_REQUESTS_PATH = 'dsb-pending-requests.json';

const DEFAULT_USERS = {
  jack: { password: process.env.DSB_ADMIN_PASSWORD || 'Dsb@123', role: 'admin' },
  user: { password: process.env.DSB_USER_PASSWORD || 'dsb123@', role: 'user' },
  dsb: { password: process.env.DSB_VIEWER_PASSWORD || 'dsb123@', role: 'user' }
};

async function getAuthConfig() {
  const stored = await readJsonBlob(AUTH_CONFIG_PATH);
  const deleted = new Set((stored && Array.isArray(stored.deletedUsers) && stored.deletedUsers) || []);
  const users = {};
  Object.entries(DEFAULT_USERS).forEach(([k, v]) => {
    if (!deleted.has(k)) users[k] = { ...v };
  });
  if (stored && stored.users) {
    Object.entries(stored.users).forEach(([k, v]) => {
      if (!deleted.has(k) && v && v.password) {
        users[k] = {
          password: v.password,
          role: v.role === 'admin' ? 'admin' : v.role === 'subadmin' ? 'subadmin' : 'user'
        };
      }
    });
  }
  const revokedBefore = (stored && stored.revokedBefore) || {};
  return { users, revokedBefore, deletedUsers: [...deleted] };
}

function parseBasicAuth(req, usersMap) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep === -1) return null;
    const userId = decoded.slice(0, sep);
    const password = decoded.slice(sep + 1);
    const account = usersMap[userId];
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

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Cloud storage not configured' });
  }

  const authConfig = await getAuthConfig();
  const auth = parseBasicAuth(req, authConfig.users);
  if (!auth) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const isLoginEvent = req.method === 'GET' && req.query && req.query.login === '1';
  const isAdminOrSub = auth.role === 'admin' || auth.role === 'subadmin';
  const isMainAdmin = auth.role === 'admin';

  if (!isLoginEvent && !isAdminOrSub) {
    const clientLoginAt = Number(req.headers['x-dsb-login-at'] || 0);
    const userRevoked = Number(authConfig.revokedBefore[auth.userId] || 0);
    const allRevoked = Number(authConfig.revokedBefore.all || 0);
    const cutoff = Math.max(userRevoked, allRevoked);
    if (cutoff > 0 && (!clientLoginAt || clientLoginAt < cutoff)) {
      return res.status(401).json({ error: 'Session ended by Admin' });
    }
  }

  function formatAccountsFor(role) {
    return Object.entries(authConfig.users).map(([id, info]) => ({
      userId: id,
      role: info.role,
      password: role === 'admin' ? info.password : '••••••••'
    }));
  }

  if (req.method === 'GET') {
    try {
      let loginLogs = null;
      if (isLoginEvent) {
        loginLogs = await recordLoginEvent(auth, req);
      } else if (isAdminOrSub) {
        loginLogs = (await readJsonBlob(LOGIN_LOGS_PATH)) || [];
      }

      const allRequests = (await readJsonBlob(PENDING_REQUESTS_PATH)) || [];
      const userRequests = Array.isArray(allRequests)
        ? allRequests.filter((r) => r.submittedBy === auth.userId).map((r) => ({ ...r, attachment: r.attachment ? { name: r.attachment.name, size: r.attachment.size } : null }))
        : [];

      const adminExtras = isAdminOrSub
        ? {
            loginLogs: loginLogs || [],
            pendingRequests: Array.isArray(allRequests) ? allRequests : [],
            accounts: formatAccountsFor(auth.role)
          }
        : {
            myRequests: userRequests
          };

      const stored = await readJsonBlob(BLOB_PATH);
      if (!stored) {
        return res.status(200).json({
          role: auth.role,
          userId: auth.userId,
          loginAt: Date.now(),
          empty: true,
          ...adminExtras
        });
      }
      return res.status(200).json({
        role: auth.role,
        userId: auth.userId,
        loginAt: Date.now(),
        empty: false,
        updatedAt: stored.updatedAt || 0,
        data: stored.data,
        ...adminExtras
      });
    } catch (err) {
      console.error('GET /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to load fleet data' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const action = body && body.action;

      if (action === 'submitRequest') {
        const reqData = body.request;
        if (!reqData || !reqData.docType) {
          return res.status(400).json({ error: 'Invalid document submission' });
        }
        const existing = (await readJsonBlob(PENDING_REQUESTS_PATH)) || [];
        const list = Array.isArray(existing) ? existing : [];
        const item = {
          id: `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          status: 'pending',
          submittedBy: auth.userId,
          submittedAt: Date.now(),
          docType: reqData.docType,
          targetVehicleId: reqData.targetVehicleId || '',
          newPlate: reqData.newPlate || '',
          newVehicleType: reqData.newVehicleType || 'Borewell Rig Truck',
          driverName: reqData.driverName || '',
          driverPhone: reqData.driverPhone || '',
          docNumber: reqData.docNumber || '',
          insurer: reqData.insurer || '',
          issueDate: reqData.issueDate || '',
          expiryDate: reqData.expiryDate || '',
          notes: reqData.notes || '',
          attachment: reqData.attachment || null
        };
        const updated = [item, ...list].slice(0, 100);
        await writeJsonBlob(PENDING_REQUESTS_PATH, updated);
        return res.status(200).json({
          ok: true,
          request: { ...item, attachment: item.attachment ? { name: item.attachment.name, size: item.attachment.size } : null }
        });
      }

      if (!isAdminOrSub) {
        return res.status(403).json({ error: 'Only Admin or Sub-Admin can manage access or approve requests' });
      }

      if (action === 'reviewRequest') {
        const requestId = body.requestId;
        const decision = body.decision === 'approved' ? 'approved' : 'rejected';
        const existing = (await readJsonBlob(PENDING_REQUESTS_PATH)) || [];
        const list = Array.isArray(existing) ? existing : [];
        const updated = list.map((r) =>
          r.id === requestId
            ? { ...r, status: decision, reviewedBy: auth.userId, reviewedAt: Date.now(), attachment: null }
            : r
        );
        await writeJsonBlob(PENDING_REQUESTS_PATH, updated);
        return res.status(200).json({ ok: true, pendingRequests: updated });
      }

      if (action === 'forceLogout') {
        const targetUserId = body.targetUserId || 'all';
        const nextConfig = {
          users: authConfig.users,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: {
            ...authConfig.revokedBefore,
            [targetUserId]: Date.now()
          }
        };
        await writeJsonBlob(AUTH_CONFIG_PATH, nextConfig);
        return res.status(200).json({ ok: true, targetUserId });
      }

      if (action === 'addUser') {
        const newUserId = (body.newUserId || '').trim();
        const newPassword = (body.newPassword || '').trim();
        const role = isMainAdmin && body.role === 'subadmin' ? 'subadmin' : 'user';
        if (!/^[a-zA-Z0-9._-]{2,32}$/.test(newUserId)) {
          return res.status(400).json({ error: 'User ID must be 2–32 letters/numbers' });
        }
        if (authConfig.users[newUserId]) {
          return res.status(409).json({ error: 'User ID already exists' });
        }
        if (newPassword.length < 3) {
          return res.status(400).json({ error: 'Password must be at least 3 characters' });
        }
        const nextUsers = {
          ...authConfig.users,
          [newUserId]: { password: newPassword, role }
        };
        const nextDeleted = authConfig.deletedUsers.filter((id) => id !== newUserId);
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: nextDeleted,
          revokedBefore: authConfig.revokedBefore
        });
        return res.status(200).json({
          ok: true,
          accounts: Object.entries(nextUsers).map(([id, info]) => ({
            userId: id,
            role: info.role,
            password: isMainAdmin ? info.password : '••••••••'
          }))
        });
      }

      if (action === 'deleteUser') {
        const targetUserId = body.targetUserId;
        if (!targetUserId || !authConfig.users[targetUserId] || targetUserId === auth.userId || targetUserId === 'jack') {
          return res.status(400).json({ error: 'Cannot delete this account' });
        }
        if (!isMainAdmin && authConfig.users[targetUserId].role !== 'user') {
          return res.status(403).json({ error: 'Sub-Admin can only remove User accounts' });
        }
        const nextUsers = { ...authConfig.users };
        delete nextUsers[targetUserId];
        const nextDeleted = [...new Set([...authConfig.deletedUsers, targetUserId])];
        const nextRevoked = { ...authConfig.revokedBefore, [targetUserId]: Date.now() };
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: nextDeleted,
          revokedBefore: nextRevoked
        });
        return res.status(200).json({
          ok: true,
          accounts: Object.entries(nextUsers).map(([id, info]) => ({
            userId: id,
            role: info.role,
            password: isMainAdmin ? info.password : '••••••••'
          }))
        });
      }

      if (action === 'updatePassword') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Main Admin can change passwords' });
        }
        const targetUserId = body.targetUserId;
        const newPassword = (body.newPassword || '').trim();
        if (!targetUserId || !authConfig.users[targetUserId] || newPassword.length < 3) {
          return res.status(400).json({ error: 'Valid userId and password (min 3 chars) required' });
        }
        const nextUsers = {
          ...authConfig.users,
          [targetUserId]: { ...authConfig.users[targetUserId], password: newPassword }
        };
        const nextConfig = {
          users: nextUsers,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: authConfig.revokedBefore
        };
        await writeJsonBlob(AUTH_CONFIG_PATH, nextConfig);
        return res.status(200).json({
          ok: true,
          accounts: Object.entries(nextUsers).map(([id, info]) => ({
            userId: id,
            role: info.role,
            password: info.password
          }))
        });
      }

      return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
      console.error('POST /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to update access settings' });
    }
  }

  if (req.method === 'PUT') {
    if (!isAdminOrSub) {
      return res.status(403).json({ error: 'Only Admin or Sub-Admin can modify fleet data' });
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
          billTemplate: body.data.billTemplate || null,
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
    if (!isAdminOrSub) {
      return res.status(403).json({ error: 'Only Admin or Sub-Admin can clear login logs' });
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
