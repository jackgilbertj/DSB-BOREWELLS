import crypto from 'node:crypto';
import { get, put } from '@vercel/blob';

const BLOB_PATH = 'dsb-fleet-data.json';
const LOGIN_LOGS_PATH = 'dsb-login-logs.json';
const AUTH_CONFIG_PATH = 'dsb-auth-config.json';
const PENDING_REQUESTS_PATH = 'dsb-pending-requests.json';
const ARCHIVE_LOGS_PATH = 'dsb-archive-logs.json';

const DEFAULT_COMPANY_ID = 'comp_dsb';
const DEFAULT_COMPANY = { id: DEFAULT_COMPANY_ID, name: 'DSB Borewells', code: 'DSB', disabled: false };

const DEFAULT_USERS = {
  jack: { password: process.env.DSB_ADMIN_PASSWORD || 'Dsb@123', role: 'admin', companyId: null, allocatedVehicleIds: [] },
  user: { password: process.env.DSB_USER_PASSWORD || 'dsb123@', role: 'user', companyId: DEFAULT_COMPANY_ID, allocatedVehicleIds: [] },
  dsb: { password: process.env.DSB_VIEWER_PASSWORD || 'dsb123@', role: 'user', companyId: DEFAULT_COMPANY_ID, allocatedVehicleIds: [] }
};

const DEFAULT_USER_PERMISSIONS = {
  addVehicles: false,
  viewDocuments: true,
  viewAllCompanyVehicles: false,
  addDocuments: true,
  addDrivers: false,
  viewQuotation: true,
  editTemplate: false,
  changeCompanyLogo: false,
  changePassword: false
};

const DEFAULT_SUBADMIN_PERMISSIONS = {
  addVehicles: true,
  viewDocuments: true,
  viewAllCompanyVehicles: true,
  addDocuments: true,
  addDrivers: true,
  viewQuotation: true,
  editTemplate: false,
  changeCompanyLogo: false,
  changePassword: false
};

function normalizePermissions(raw, role) {
  if (role === 'admin') {
    return {
      addVehicles: true,
      viewDocuments: true,
      viewAllCompanyVehicles: true,
      addDocuments: true,
      addDrivers: true,
      viewQuotation: true,
      editTemplate: true,
      changeCompanyLogo: true,
      changePassword: true
    };
  }
  const base = role === 'subadmin' ? DEFAULT_SUBADMIN_PERMISSIONS : DEFAULT_USER_PERMISSIONS;
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    addVehicles: typeof src.addVehicles === 'boolean' ? src.addVehicles : base.addVehicles,
    viewDocuments: typeof src.viewDocuments === 'boolean' ? src.viewDocuments : base.viewDocuments,
    viewAllCompanyVehicles: typeof src.viewAllCompanyVehicles === 'boolean' ? src.viewAllCompanyVehicles : base.viewAllCompanyVehicles,
    addDocuments: typeof src.addDocuments === 'boolean' ? src.addDocuments : base.addDocuments,
    addDrivers: typeof src.addDrivers === 'boolean' ? src.addDrivers : base.addDrivers,
    viewQuotation: typeof src.viewQuotation === 'boolean' ? src.viewQuotation : base.viewQuotation,
    editTemplate: typeof src.editTemplate === 'boolean' ? src.editTemplate : base.editTemplate,
    changeCompanyLogo: typeof src.changeCompanyLogo === 'boolean' ? src.changeCompanyLogo : base.changeCompanyLogo,
    changePassword: typeof src.changePassword === 'boolean' ? src.changePassword : base.changePassword
  };
}

function normalizeUserRecord(v) {
  const role = v.role === 'admin' ? 'admin' : v.role === 'subadmin' ? 'subadmin' : 'user';
  const isSuper = role === 'admin';
  const companyId = isSuper ? null : (v.companyId || DEFAULT_COMPANY_ID);
  const allocatedVehicleIds = isSuper
    ? []
    : Array.isArray(v.allocatedVehicleIds)
      ? [...new Set(v.allocatedVehicleIds.filter((id) => typeof id === 'string' && id.trim()))]
      : [];
  const permissions = normalizePermissions(v.permissions, role);
  return {
    password: v.password,
    role,
    companyId,
    allocatedVehicleIds,
    permissions,
    disabled: isSuper ? false : Boolean(v.disabled)
  };
}

async function getAuthConfig() {
  const stored = await readJsonBlob(AUTH_CONFIG_PATH);
  const deleted = new Set((stored && Array.isArray(stored.deletedUsers) && stored.deletedUsers) || []);
  const users = {};
  Object.entries(DEFAULT_USERS).forEach(([k, v]) => {
    if (!deleted.has(k)) users[k] = normalizeUserRecord(v);
  });
  if (stored && stored.users) {
    Object.entries(stored.users).forEach(([k, v]) => {
      if (!deleted.has(k) && v && v.password) {
        users[k] = normalizeUserRecord(v);
      }
    });
  }
  const revokedBefore = (stored && stored.revokedBefore) || {};
  return { users, revokedBefore, deletedUsers: [...deleted] };
}

function migrateFleetData(rawData) {
  const data = rawData && typeof rawData === 'object' ? { ...rawData } : {};
  let changed = false;

  const rawCompanies = Array.isArray(data.companies) ? data.companies : [];
  const companyMap = new Map();
  companyMap.set(DEFAULT_COMPANY_ID, { ...DEFAULT_COMPANY });
  if (!Array.isArray(data.companies)) changed = true;

  rawCompanies.forEach((c) => {
    if (c && c.id && c.name) {
      const id = String(c.id).trim();
      if (id === DEFAULT_COMPANY_ID) {
        companyMap.set(DEFAULT_COMPANY_ID, {
          ...DEFAULT_COMPANY,
          disabled: Boolean(c.disabled),
          logoDataUrl: typeof c.logoDataUrl === 'string' ? c.logoDataUrl : ''
        });
        return;
      }
      if (!companyMap.has(id)) {
        companyMap.set(id, {
          id,
          name: String(c.name).trim(),
          code: String(c.code || c.name.slice(0, 4)).trim().toUpperCase(),
          disabled: Boolean(c.disabled),
          logoDataUrl: typeof c.logoDataUrl === 'string' ? c.logoDataUrl : '',
          createdAt: c.createdAt || Date.now()
        });
      }
    }
  });

  const rawTrucks = Array.isArray(data.trucks) ? data.trucks : [];
  const seenTruckIds = new Set();
  const trucks = [];
  rawTrucks.forEach((t) => {
    if (!t || !t.id) return;
    if (seenTruckIds.has(t.id)) {
      changed = true;
      return;
    }
    seenTruckIds.add(t.id);
    const cid = t.companyId && companyMap.has(t.companyId) ? t.companyId : DEFAULT_COMPANY_ID;
    if (t.companyId !== cid) changed = true;
    trucks.push({ ...t, companyId: cid });
  });

  const rawDrivers = Array.isArray(data.drivers) ? data.drivers : [];
  const seenDriverIds = new Set();
  const drivers = [];
  rawDrivers.forEach((d) => {
    if (!d || !d.id) return;
    if (seenDriverIds.has(d.id)) {
      changed = true;
      return;
    }
    seenDriverIds.add(d.id);
    const cid = d.companyId && companyMap.has(d.companyId) ? d.companyId : DEFAULT_COMPANY_ID;
    if (d.companyId !== cid) changed = true;
    drivers.push({ ...d, companyId: cid });
  });

  return {
    changed,
    data: {
      companyName: data.companyName || 'DSB BOREWELLS',
      billTemplate: data.billTemplate || null,
      billTemplates: data.billTemplates && typeof data.billTemplates === 'object' ? data.billTemplates : {},
      companies: [...companyMap.values()],
      trucks,
      drivers
    }
  };
}

const AUTH_FAIL_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILS = 15;
const authFailures = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const rec = authFailures.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.firstAt > AUTH_FAIL_WINDOW_MS) {
    authFailures.delete(ip);
    return false;
  }
  return rec.count >= AUTH_MAX_FAILS;
}

function recordAuthFailure(ip) {
  const now = Date.now();
  const rec = authFailures.get(ip);
  if (!rec || now - rec.firstAt > AUTH_FAIL_WINDOW_MS) {
    authFailures.set(ip, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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
    if (!Object.prototype.hasOwnProperty.call(usersMap, userId)) return null;
    const account = usersMap[userId];
    if (!account || !timingSafeEqualStr(account.password, password)) return null;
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
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Cloud storage not configured' });
  }

  const clientIp = getClientIp(req);
  if (isRateLimited(clientIp)) {
    return res.status(429).json({ error: 'Too many failed login attempts. Please wait 10 minutes.' });
  }

  const authConfig = await getAuthConfig();
  const auth = parseBasicAuth(req, authConfig.users);
  if (!auth) {
    recordAuthFailure(clientIp);
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  authFailures.delete(clientIp);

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

  function formatAccountsFor(role, scopeCompanyId = null) {
    return Object.entries(authConfig.users)
      .filter(([, info]) => role === 'admin' || info.companyId === scopeCompanyId)
      .map(([id, info]) => ({
        userId: id,
        role: info.role,
        companyId: info.companyId || null,
        allocatedVehicleIds: info.allocatedVehicleIds || [],
        permissions: info.permissions || normalizePermissions(null, info.role),
        disabled: Boolean(info.disabled),
        password: role === 'admin' ? info.password : '••••••••'
      }));
  }

  const currentAccount = authConfig.users[auth.userId];
  if (!isMainAdmin && currentAccount && currentAccount.disabled) {
    return res.status(403).json({ error: 'Your user account is disabled. Please contact Super Admin (Jack).' });
  }
  const userCompanyId = currentAccount ? currentAccount.companyId : DEFAULT_COMPANY_ID;
  const userAllocatedIds = new Set((currentAccount && currentAccount.allocatedVehicleIds) || []);
  const userPermissions = (currentAccount && currentAccount.permissions) || normalizePermissions(null, auth.role);

  async function appendArchiveLog(entry) {
    const existing = (await readJsonBlob(ARCHIVE_LOGS_PATH)) || [];
    const list = Array.isArray(existing) ? existing : [];
    const item = {
      id: `arc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      deletedAt: Date.now(),
      deletedBy: auth.userId,
      role: auth.role,
      ...entry
    };
    const updated = [item, ...list].slice(0, 200);
    await writeJsonBlob(ARCHIVE_LOGS_PATH, updated);
    return updated;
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
        ? allRequests
            .filter((r) => r.submittedBy === auth.userId)
            .map((r) => ({ ...r, attachment: r.attachment ? { name: r.attachment.name, size: r.attachment.size } : null }))
        : [];

      const stored = await readJsonBlob(BLOB_PATH);
      if (!stored) {
        const emptyExtras = isMainAdmin
          ? {
              loginLogs: loginLogs || [],
              pendingRequests: Array.isArray(allRequests) ? allRequests : [],
              accounts: formatAccountsFor(auth.role)
            }
          : isAdminOrSub
            ? {
                loginLogs: (loginLogs || []).filter((l) => authConfig.users[l.userId]?.companyId === userCompanyId),
                pendingRequests: (Array.isArray(allRequests) ? allRequests : []).filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === userCompanyId),
                accounts: formatAccountsFor(auth.role, userCompanyId)
              }
            : { myRequests: userRequests };

        return res.status(200).json({
          role: auth.role,
          userId: auth.userId,
          companyId: userCompanyId,
          allocatedVehicleIds: [...userAllocatedIds],
          permissions: userPermissions,
          loginAt: Date.now(),
          empty: true,
          ...emptyExtras
        });
      }

      const { changed, data: migrated } = migrateFleetData(stored.data);
      if (changed) {
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: stored.updatedAt || Date.now(),
          updatedBy: stored.updatedBy || 'system-migration',
          data: migrated
        });
      }

      let scopedData = migrated;
      let scopedExtras = {};

      if (isMainAdmin) {
        const archiveLogs = (await readJsonBlob(ARCHIVE_LOGS_PATH)) || [];
        scopedExtras = {
          loginLogs: loginLogs || [],
          pendingRequests: Array.isArray(allRequests) ? allRequests : [],
          accounts: formatAccountsFor(auth.role),
          archiveLogs: Array.isArray(archiveLogs) ? archiveLogs : []
        };
      } else {
        const myCompany = migrated.companies.find((c) => c.id === userCompanyId) || DEFAULT_COMPANY;
        if (myCompany.disabled) {
          return res.status(403).json({
            error: `"${myCompany.name}" is temporarily disabled. Please contact Admin (Jack).`,
            companyDisabled: true
          });
        }
        const companyTrucks = migrated.trucks.filter((t) => t.companyId === userCompanyId);
        const canViewAll = Boolean(userPermissions.viewAllCompanyVehicles);
        const canViewDocs = Boolean(userPermissions.viewDocuments);

        let visibleTrucks = canViewAll
          ? companyTrucks
          : companyTrucks.filter((t) => userAllocatedIds.has(t.id));

        if (!canViewDocs) {
          visibleTrucks = visibleTrucks.map((t) => ({
            ...t,
            insurance: t.insurance ? { ...t.insurance, attachment: null } : {},
            documents: []
          }));
        }

        let visibleDrivers = canViewAll
          ? migrated.drivers.filter((d) => d.companyId === userCompanyId)
          : migrated.drivers.filter(
              (d) =>
                d.companyId === userCompanyId &&
                (!d.assignedTruckId || userAllocatedIds.has(d.assignedTruckId)) &&
                userAllocatedIds.size > 0
            );

        if (!canViewDocs) {
          visibleDrivers = visibleDrivers.map((d) => ({ ...d, attachment: null }));
        }

        const myTemplate =
          (migrated.billTemplates && migrated.billTemplates[userCompanyId]) ||
          (userCompanyId === DEFAULT_COMPANY_ID ? migrated.billTemplate : null) ||
          null;

        scopedData = {
          companyName: myCompany.name,
          billTemplate: myTemplate,
          billTemplates: myTemplate ? { [userCompanyId]: myTemplate } : {},
          companies: [myCompany],
          trucks: visibleTrucks,
          drivers: visibleDrivers
        };

        if (isAdminOrSub) {
          scopedExtras = {
            loginLogs: (loginLogs || []).filter((l) => authConfig.users[l.userId]?.companyId === userCompanyId),
            pendingRequests: (Array.isArray(allRequests) ? allRequests : []).filter((r) => (r.companyId || DEFAULT_COMPANY_ID) === userCompanyId),
            accounts: formatAccountsFor(auth.role, userCompanyId)
          };
        } else {
          scopedExtras = { myRequests: userRequests };
        }
      }

      return res.status(200).json({
        role: auth.role,
        userId: auth.userId,
        companyId: userCompanyId,
        allocatedVehicleIds: [...userAllocatedIds],
        permissions: userPermissions,
        loginAt: Date.now(),
        empty: false,
        updatedAt: stored.updatedAt || 0,
        data: scopedData,
        ...scopedExtras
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
          return res.status(400).json({ error: 'Invalid submission' });
        }
        const isDeleteReq = reqData.docType === 'delete_request';
        if (!isDeleteReq && !isMainAdmin && !userPermissions.addDocuments) {
          return res.status(403).json({ error: 'Add Documents access is disabled for your account.' });
        }
        if (auth.role === 'user' && !userPermissions.viewAllCompanyVehicles && reqData.targetVehicleId && !userAllocatedIds.has(reqData.targetVehicleId)) {
          return res.status(403).json({ error: 'You can only submit requests for your allocated vehicles' });
        }
        const existing = (await readJsonBlob(PENDING_REQUESTS_PATH)) || [];
        const list = Array.isArray(existing) ? existing : [];
        const item = {
          id: `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          status: 'pending',
          companyId: userCompanyId || DEFAULT_COMPANY_ID,
          submittedBy: auth.userId,
          submittedAt: Date.now(),
          docType: reqData.docType,
          targetEntityType: reqData.targetEntityType || '',
          targetEntityId: reqData.targetEntityId || '',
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
        await appendArchiveLog({
          entityType: isDeleteReq ? 'delete_request' : 'document',
          companyId: userCompanyId || DEFAULT_COMPANY_ID,
          companyName: reqData.companyName || '',
          label: isDeleteReq ? (reqData.newPlate || reqData.driverName || 'Delete Request') : `${reqData.docType} (${reqData.newPlate || reqData.driverName || 'Vehicle'})`,
          details: isDeleteReq
            ? `Requested delete of ${reqData.targetEntityType || 'item'}: ${reqData.notes || ''}`
            : `Submitted document request for Admin approval`
        });
        return res.status(200).json({
          ok: true,
          request: { ...item, attachment: item.attachment ? { name: item.attachment.name, size: item.attachment.size } : null }
        });
      }

      if (action === 'saveCompanyFleetItem') {
        const itemType = body.itemType === 'driver' ? 'driver' : 'vehicle';
        const item = body.item && typeof body.item === 'object' ? body.item : null;
        if (!item || !item.id) {
          return res.status(400).json({ error: 'Invalid fleet item payload' });
        }
        if (itemType === 'vehicle' && !isMainAdmin && !userPermissions.addVehicles) {
          return res.status(403).json({ error: 'Add / Edit Vehicles access is disabled for your account.' });
        }
        if (itemType === 'driver' && !isMainAdmin && !userPermissions.addDrivers) {
          return res.status(403).json({ error: 'Add / Edit Drivers access is disabled for your account.' });
        }

        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const targetCompanyId = isMainAdmin ? (item.companyId || DEFAULT_COMPANY_ID) : userCompanyId;
        const targetComp = migrated.companies.find((c) => c.id === targetCompanyId) || DEFAULT_COMPANY;
        const cleanItem = { ...item, companyId: targetCompanyId };

        let nextTrucks = migrated.trucks;
        let nextDrivers = migrated.drivers;
        let isEdit = false;

        if (itemType === 'vehicle') {
          const idx = migrated.trucks.findIndex((t) => t.id === cleanItem.id);
          if (idx !== -1) {
            if (!isMainAdmin && migrated.trucks[idx].companyId !== userCompanyId) {
              return res.status(403).json({ error: 'Cannot edit vehicles in another company' });
            }
            isEdit = true;
            nextTrucks = migrated.trucks.map((t) => (t.id === cleanItem.id ? cleanItem : t));
          } else {
            nextTrucks = [cleanItem, ...migrated.trucks];
            if (!isMainAdmin && currentAccount && !userAllocatedIds.has(cleanItem.id)) {
              const nextUsers = {
                ...authConfig.users,
                [auth.userId]: {
                  ...currentAccount,
                  allocatedVehicleIds: [...currentAccount.allocatedVehicleIds, cleanItem.id]
                }
              };
              await writeJsonBlob(AUTH_CONFIG_PATH, {
                users: nextUsers,
                deletedUsers: authConfig.deletedUsers,
                revokedBefore: authConfig.revokedBefore
              });
            }
          }
        } else {
          const idx = migrated.drivers.findIndex((d) => d.id === cleanItem.id);
          if (idx !== -1) {
            if (!isMainAdmin && migrated.drivers[idx].companyId !== userCompanyId) {
              return res.status(403).json({ error: 'Cannot edit drivers in another company' });
            }
            isEdit = true;
            nextDrivers = migrated.drivers.map((d) => (d.id === cleanItem.id ? cleanItem : d));
          } else {
            nextDrivers = [cleanItem, ...migrated.drivers];
          }
        }

        const nowTs = Date.now();
        const nextData = { ...migrated, trucks: nextTrucks, drivers: nextDrivers };
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });

        await appendArchiveLog({
          entityType: isEdit ? `edited_${itemType}` : `added_${itemType}`,
          companyId: targetCompanyId,
          companyName: targetComp.name,
          label: itemType === 'vehicle' ? `${cleanItem.plate} (${cleanItem.name})` : cleanItem.name,
          details: `${isEdit ? 'Edited' : 'Added'} ${itemType}`
        });

        return res.status(200).json({
          ok: true,
          updatedAt: nowTs,
          item: cleanItem
        });
      }

      if (action === 'changeOwnPassword') {
        if (!isMainAdmin && !userPermissions.changePassword) {
          return res.status(403).json({ error: 'Change Password access is disabled for your account.' });
        }
        const newPassword = (body.newPassword || '').trim();
        if (newPassword.length < 3) {
          return res.status(400).json({ error: 'Password must be at least 3 characters' });
        }
        const nextUsers = {
          ...authConfig.users,
          [auth.userId]: { ...authConfig.users[auth.userId], password: newPassword }
        };
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: authConfig.revokedBefore
        });
        await appendArchiveLog({
          entityType: 'password',
          companyId: userCompanyId || DEFAULT_COMPANY_ID,
          companyName: '',
          label: auth.userId,
          details: 'User changed their own password'
        });
        return res.status(200).json({ ok: true });
      }

      if (action === 'logArchive') {
        const entry = body.entry && typeof body.entry === 'object' ? body.entry : null;
        if (!entry || !entry.label) {
          return res.status(400).json({ error: 'Invalid archive entry' });
        }
        const archiveLogs = await appendArchiveLog({
          entityType: entry.entityType || 'document',
          companyId: isMainAdmin ? (entry.companyId || DEFAULT_COMPANY_ID) : userCompanyId,
          companyName: entry.companyName || '',
          label: String(entry.label).slice(0, 160),
          details: String(entry.details || '').slice(0, 300)
        });
        return res.status(200).json({ ok: true, archiveLogs: isMainAdmin ? archiveLogs : undefined });
      }

      if (action === 'clearArchiveLogs') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can clear archive logs' });
        }
        await writeJsonBlob(ARCHIVE_LOGS_PATH, []);
        return res.status(200).json({ ok: true, archiveLogs: [] });
      }

      if (action === 'toggleUserStatus') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can enable or disable users' });
        }
        const targetUserId = body.targetUserId;
        const targetUser = authConfig.users[targetUserId];
        if (!targetUser || targetUser.role === 'admin') {
          return res.status(400).json({ error: 'Valid non-admin user required' });
        }
        const disabled = Boolean(body.disabled);
        const nextUsers = {
          ...authConfig.users,
          [targetUserId]: { ...targetUser, disabled }
        };
        const nextRevoked = disabled
          ? { ...authConfig.revokedBefore, [targetUserId]: Date.now() }
          : authConfig.revokedBefore;
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: nextRevoked
        });
        return res.status(200).json({
          ok: true,
          accounts: Object.entries(nextUsers).map(([id, info]) => ({
            userId: id,
            role: info.role,
            companyId: info.companyId || null,
            allocatedVehicleIds: info.allocatedVehicleIds || [],
            permissions: info.permissions || normalizePermissions(null, info.role),
            disabled: Boolean(info.disabled),
            password: info.password
          }))
        });
      }

      if (action === 'saveCompanyBillTemplate') {
        if (!isMainAdmin && !userPermissions.editTemplate) {
          return res.status(403).json({ error: 'Edit Template access is disabled for your account.' });
        }
        const targetCompanyId = isMainAdmin ? (body.companyId || DEFAULT_COMPANY_ID) : userCompanyId;
        const tpl = body.template && typeof body.template === 'object' ? body.template : null;
        if (!tpl) {
          return res.status(400).json({ error: 'Invalid bill template payload' });
        }
        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const nextTemplates = {
          ...(migrated.billTemplates || {}),
          [targetCompanyId]: tpl
        };
        const nextData = {
          ...migrated,
          billTemplates: nextTemplates,
          ...(targetCompanyId === DEFAULT_COMPANY_ID ? { billTemplate: tpl } : {})
        };
        const nowTs = Date.now();
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });
        const compObj = migrated.companies.find((c) => c.id === targetCompanyId);
        await appendArchiveLog({
          entityType: 'template',
          companyId: targetCompanyId,
          companyName: compObj ? compObj.name : targetCompanyId,
          label: `${compObj ? compObj.name : targetCompanyId} Bill Template`,
          details: `Updated bill template (${(tpl.rows || []).length} rows)`
        });
        return res.status(200).json({
          ok: true,
          updatedAt: nowTs,
          billTemplates: isMainAdmin ? nextTemplates : { [targetCompanyId]: tpl },
          billTemplate: tpl
        });
      }

      if (action === 'updateCompanyLogo') {
        if (!isMainAdmin && !userPermissions.changeCompanyLogo) {
          return res.status(403).json({ error: 'Change Company Profile Picture access is disabled for your account.' });
        }
        const targetCompanyId = isMainAdmin ? (body.companyId || DEFAULT_COMPANY_ID) : userCompanyId;
        const logoDataUrl = typeof body.logoDataUrl === 'string' ? body.logoDataUrl.trim() : '';
        if (logoDataUrl && (!logoDataUrl.startsWith('data:image/') || logoDataUrl.length > 350000)) {
          return res.status(400).json({ error: 'Invalid or oversized image (max ~250KB).' });
        }
        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const nextCompanies = migrated.companies.map((c) =>
          c.id === targetCompanyId ? { ...c, logoDataUrl } : c
        );
        const nowTs = Date.now();
        const nextData = { ...migrated, companies: nextCompanies };
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });
        const scopedCompanies = isMainAdmin
          ? nextCompanies
          : nextCompanies.filter((c) => c.id === userCompanyId);
        return res.status(200).json({
          ok: true,
          updatedAt: nowTs,
          companies: scopedCompanies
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
        const targetReq = list.find((r) => r.id === requestId);
        if (targetReq && targetReq.docType === 'delete_request' && !isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can approve or reject delete requests' });
        }
        if (targetReq && !isMainAdmin && (targetReq.companyId || DEFAULT_COMPANY_ID) !== userCompanyId) {
          return res.status(403).json({ error: 'Cannot review requests from another company' });
        }
        const updated = list.map((r) =>
          r.id === requestId
            ? { ...r, status: decision, reviewedBy: auth.userId, reviewedAt: Date.now(), attachment: null }
            : r
        );
        await writeJsonBlob(PENDING_REQUESTS_PATH, updated);
        return res.status(200).json({ ok: true, pendingRequests: updated });
      }

      if (action === 'forceLogout') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can force-logout users' });
        }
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
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can create new users' });
        }
        const newUserId = (body.newUserId || '').trim();
        const newPassword = (body.newPassword || '').trim();
        const role = body.role === 'subadmin' ? 'subadmin' : 'user';
        const targetCompanyId = body.companyId || DEFAULT_COMPANY_ID;
        const allocatedVehicleIds = Array.isArray(body.allocatedVehicleIds)
          ? [...new Set(body.allocatedVehicleIds.filter((id) => typeof id === 'string' && id.trim()))]
          : [];
        const permissions = normalizePermissions(body.permissions, role);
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
          [newUserId]: {
            password: newPassword,
            role,
            companyId: targetCompanyId,
            allocatedVehicleIds,
            permissions
          }
        };
        const nextDeleted = authConfig.deletedUsers.filter((id) => id !== newUserId);
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: nextDeleted,
          revokedBefore: authConfig.revokedBefore
        });
        return res.status(200).json({
          ok: true,
          accounts: formatAccountsFor('admin')
        });
      }

      if (action === 'updateUserPermissions') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can update user permissions' });
        }
        const targetUserId = body.targetUserId;
        const targetUser = authConfig.users[targetUserId];
        if (!targetUser || targetUser.role === 'admin') {
          return res.status(400).json({ error: 'Valid non-admin user required' });
        }
        const nextPermissions = normalizePermissions(body.permissions, targetUser.role);
        const nextUsers = {
          ...authConfig.users,
          [targetUserId]: {
            ...targetUser,
            permissions: nextPermissions
          }
        };
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: authConfig.revokedBefore
        });
        return res.status(200).json({
          ok: true,
          accounts: formatAccountsFor('admin')
        });
      }

      if (action === 'updateUserAllocation') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can allocate vehicles or assign companies' });
        }
        const targetUserId = body.targetUserId;
        const targetUser = authConfig.users[targetUserId];
        if (!targetUser || targetUser.role === 'admin') {
          return res.status(400).json({ error: 'Valid non-admin user required' });
        }
        const nextCompanyId = body.companyId || targetUser.companyId || DEFAULT_COMPANY_ID;
        const nextAllocated = Array.isArray(body.allocatedVehicleIds)
          ? [...new Set(body.allocatedVehicleIds.filter((id) => typeof id === 'string' && id.trim()))]
          : [];
        const nextUsers = {
          ...authConfig.users,
          [targetUserId]: {
            ...targetUser,
            companyId: nextCompanyId,
            allocatedVehicleIds: nextAllocated
          }
        };
        await writeJsonBlob(AUTH_CONFIG_PATH, {
          users: nextUsers,
          deletedUsers: authConfig.deletedUsers,
          revokedBefore: authConfig.revokedBefore
        });
        return res.status(200).json({
          ok: true,
          accounts: formatAccountsFor('admin')
        });
      }

      if (action === 'addCompany') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can add companies' });
        }
        const name = (body.name || '').trim();
        const code = (body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
        if (name.length < 2) {
          return res.status(400).json({ error: 'Company name must be at least 2 characters' });
        }
        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const duplicate = migrated.companies.some((c) => c.name.toLowerCase() === name.toLowerCase());
        if (duplicate) {
          return res.status(409).json({ error: 'Company already exists' });
        }
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'company';
        const id = `comp_${slug}_${Date.now().toString(36).slice(-4)}`;
        const newCompany = {
          id,
          name,
          code: code || name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'CMP',
          createdAt: Date.now()
        };
        const nextData = {
          ...migrated,
          companies: [...migrated.companies, newCompany]
        };
        const nowTs = Date.now();
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });
        return res.status(200).json({ ok: true, updatedAt: nowTs, company: newCompany, companies: nextData.companies });
      }

      if (action === 'toggleCompanyStatus') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can enable or disable companies' });
        }
        const companyId = body.companyId;
        const disabled = Boolean(body.disabled);
        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const exists = migrated.companies.some((c) => c.id === companyId);
        if (!exists) {
          return res.status(404).json({ error: 'Company not found' });
        }
        const nextCompanies = migrated.companies.map((c) =>
          c.id === companyId ? { ...c, disabled } : c
        );
        const nextData = { ...migrated, companies: nextCompanies };
        const nowTs = Date.now();
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });
        return res.status(200).json({ ok: true, updatedAt: nowTs, companies: nextCompanies });
      }

      if (action === 'deleteCompany') {
        if (!isMainAdmin) {
          return res.status(403).json({ error: 'Only Super Admin (Jack) can delete companies' });
        }
        const companyId = body.companyId;
        if (!companyId || companyId === DEFAULT_COMPANY_ID) {
          return res.status(400).json({ error: 'Cannot delete the primary DSB Borewells company' });
        }
        const stored = await readJsonBlob(BLOB_PATH);
        const { data: migrated } = migrateFleetData(stored ? stored.data : {});
        const delCompanyObj = migrated.companies.find((c) => c.id === companyId);
        const nextCompanies = migrated.companies.filter((c) => c.id !== companyId);
        const nextTrucks = migrated.trucks.filter((t) => t.companyId !== companyId);
        const nextDrivers = migrated.drivers.filter((d) => d.companyId !== companyId);
        const nextBillTemplates = { ...(migrated.billTemplates || {}) };
        delete nextBillTemplates[companyId];

        const nextUsers = {};
        const removedUserIds = [];
        Object.entries(authConfig.users).forEach(([uid, info]) => {
          if (info.role !== 'admin' && info.companyId === companyId) {
            removedUserIds.push(uid);
          } else {
            nextUsers[uid] = info;
          }
        });
        if (removedUserIds.length > 0) {
          const nextDeleted = [...new Set([...authConfig.deletedUsers, ...removedUserIds])];
          const nextRevoked = { ...authConfig.revokedBefore };
          const nowRevoke = Date.now();
          removedUserIds.forEach((uid) => { nextRevoked[uid] = nowRevoke; });
          await writeJsonBlob(AUTH_CONFIG_PATH, {
            users: nextUsers,
            deletedUsers: nextDeleted,
            revokedBefore: nextRevoked
          });
        }

        const nowTs = Date.now();
        const nextData = {
          ...migrated,
          companies: nextCompanies,
          trucks: nextTrucks,
          drivers: nextDrivers,
          billTemplates: nextBillTemplates
        };
        await writeJsonBlob(BLOB_PATH, {
          updatedAt: nowTs,
          updatedBy: auth.userId,
          data: nextData
        });
        const archiveLogs = await appendArchiveLog({
          entityType: 'company',
          companyId,
          companyName: delCompanyObj ? delCompanyObj.name : companyId,
          label: delCompanyObj ? delCompanyObj.name : companyId,
          details: `Deleted company (${migrated.trucks.length - nextTrucks.length} vehicles, ${removedUserIds.length} users)`
        });
        return res.status(200).json({
          ok: true,
          updatedAt: nowTs,
          companies: nextCompanies,
          trucks: nextTrucks,
          drivers: nextDrivers,
          archiveLogs,
          accounts: Object.entries(nextUsers).map(([id, info]) => ({
            userId: id,
            role: info.role,
            companyId: info.companyId || null,
            allocatedVehicleIds: info.allocatedVehicleIds || [],
            permissions: info.permissions || normalizePermissions(null, info.role),
            disabled: Boolean(info.disabled),
            password: info.password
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
          accounts: formatAccountsFor(auth.role, isMainAdmin ? null : userCompanyId)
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
          accounts: formatAccountsFor('admin')
        });
      }

      return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
      console.error('POST /api/fleet error:', err);
      return res.status(500).json({ error: 'Failed to update access settings' });
    }
  }

  if (req.method === 'PUT') {
    if (!isMainAdmin) {
      return res.status(403).json({ error: 'Only Super Admin (Jack) can modify fleet data' });
    }

    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!body || !body.data || !Array.isArray(body.data.trucks) || !Array.isArray(body.data.drivers)) {
        return res.status(400).json({ error: 'Invalid fleet data payload' });
      }

      const { data: normalized } = migrateFleetData(body.data);
      const payload = {
        updatedAt: Date.now(),
        updatedBy: auth.userId,
        data: normalized
      };

      await writeJsonBlob(BLOB_PATH, payload);

      return res.status(200).json({ ok: true, updatedAt: payload.updatedAt, data: normalized });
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
