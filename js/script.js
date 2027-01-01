/* =====================================================================
   DSB BOREWELLS — Vehicle & Driver Management System
   Pure Vanilla JS · LocalStorage Persistence · Dynamic Expiry Engine
   ===================================================================== */

(() => {
  'use strict';

  /* -------------------------------------------------------------------
     CONSTANTS & CONFIG
     ------------------------------------------------------------------- */
  const STORAGE_KEYS = {
    DATA: 'dsb_borewells_data_v3',
    AUTH: 'dsb_borewells_auth_v2',
    THEME: 'dsb_borewells_theme_v1'
  };

  const AUTH_ACCOUNTS = {
    jack: { password: 'Dsb@123', role: 'admin', displayName: 'Jack (Admin)', roleLabel: 'Admin · Full Access' },
    user: { password: 'dsb123@', role: 'user', displayName: 'DSB User', roleLabel: 'View Only' },
    dsb: { password: 'dsb123@', role: 'user', displayName: 'DSB User', roleLabel: 'View Only' }
  };

  const MAX_ATTACHMENT_BYTES = 300 * 1024; // 300 KB per file for LocalStorage safety

  const STANDARD_DOC_TYPES = [
    { key: 'insurance', label: 'Insurance', category: 'Insurance' },
    { key: 'puc', label: 'PUC Certificate', category: 'PUC Certificate' },
    { key: 'fitness', label: 'Fitness Certificate', category: 'Fitness Certificate' },
    { key: 'road_tax', label: 'Road Tax', category: 'Road Tax' },
    { key: 'national_permit', label: 'National Permit', category: 'National Permit' },
    { key: 'state_permit', label: 'State Permit', category: 'State Permit' }
  ];

  const STATUS_META = {
    expired: { label: 'Expired', className: 'status-expired', rank: 0 },
    urgent: { label: 'Urgent', className: 'status-urgent', rank: 1 },
    warning: { label: 'Expiring Soon', className: 'status-warning', rank: 2 },
    valid: { label: 'Valid', className: 'status-valid', rank: 3 },
    missing: { label: 'Not Provided', className: 'status-missing', rank: 4 }
  };

  /* -------------------------------------------------------------------
     APPLICATION STATE
     ------------------------------------------------------------------- */
  let state = {
    data: {
      companyName: 'DSB BOREWELLS',
      companies: [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB' }],
      trucks: [],
      drivers: []
    },
    selectedCompanyId: 'all',
    portalCompanyId: null,
    auth: null,
    loginLogs: [],
    accounts: [],
    pendingRequests: [],
    myRequests: [],
    archiveLogs: [],
    cloudUpdatedAt: 0,
    currentView: 'dashboard',
    viewHistory: [],
    selectedTruckId: null,
    selectedDriverId: null,
    truckViewMode: 'table', // 'table' | 'cards'
    activeTruckModalTab: 'info',
    tempTruckDocs: [],
    tempQuickDocs: [],
    filters: {
      vehicleSectorCategory: 'all',
      trucksSearch: '',
      trucksStatus: 'all',
      trucksSort: 'ins-asc',
      driversSearch: '',
      driversStatus: 'all',
      driversAssigned: 'all',
      driversSort: 'lic-asc',
      docsSearch: '',
      docsTruck: 'all',
      docsDriver: 'all',
      docsType: 'all',
      docsStatus: 'all',
      docsSort: 'expiry-asc'
    },
    confirmCallback: null
  };

  /* -------------------------------------------------------------------
     DOM HELPERS & UTILITIES
     ------------------------------------------------------------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function getTodayLocal() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function parseISODateLocal(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return null;
    const match = isoStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const d = new Date(year, month, day);
    if (Number.isNaN(d.getTime()) || d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
      return null;
    }
    return d;
  }

  function toISODateLocal(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function offsetDateISO(daysFromToday) {
    const d = getTodayLocal();
    d.setDate(d.getDate() + daysFromToday);
    return toISODateLocal(d);
  }

  function formatDisplayDate(isoStr) {
    const d = parseISODateLocal(isoStr);
    if (!d) return '—';
    return d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  function formatTodayHeader() {
    return getTodayLocal().toLocaleDateString('en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  /**
   * Core Dynamic Expiry Calculation Engine
   * Green: >30 days | Yellow: 8-30 days | Orange: 1-7 days | Red: <=0 days | Grey: not provided
   */
  function getExpiryInfo(expiryDateStr) {
    const exp = parseISODateLocal(expiryDateStr);
    if (!exp) {
      return {
        status: 'missing',
        daysLeft: null,
        daysText: 'No date',
        badgeText: 'Not Provided',
        className: STATUS_META.missing.className,
        rank: STATUS_META.missing.rank
      };
    }

    const today = getTodayLocal();
    const diffMs = exp.getTime() - today.getTime();
    const daysLeft = Math.round(diffMs / 86400000);

    if (daysLeft <= 0) {
      const absDays = Math.abs(daysLeft);
      const daysText = absDays === 0 ? 'Expires today' : `${absDays} ${absDays === 1 ? 'day' : 'days'} overdue`;
      return {
        status: 'expired',
        daysLeft,
        daysText,
        badgeText: absDays === 0 ? 'Expired Today' : `Expired (${absDays}d ago)`,
        className: STATUS_META.expired.className,
        rank: STATUS_META.expired.rank
      };
    }

    const dayWord = daysLeft === 1 ? 'Day' : 'Days';
    const daysText = `${daysLeft} ${dayWord} Left`;

    if (daysLeft <= 7) {
      return {
        status: 'urgent',
        daysLeft,
        daysText,
        badgeText: `${daysLeft} ${dayWord} Left`,
        className: STATUS_META.urgent.className,
        rank: STATUS_META.urgent.rank
      };
    }

    if (daysLeft <= 30) {
      return {
        status: 'warning',
        daysLeft,
        daysText,
        badgeText: `${daysLeft} ${dayWord} Left`,
        className: STATUS_META.warning.className,
        rank: STATUS_META.warning.rank
      };
    }

    return {
      status: 'valid',
      daysLeft,
      daysText,
      badgeText: `${daysLeft} ${dayWord} Left`,
      className: STATUS_META.valid.className,
      rank: STATUS_META.valid.rank
    };
  }

  function renderStatusBadge(expiryInfo, customLabel = null) {
    const label = customLabel || expiryInfo.badgeText;
    return `<span class="status-badge ${expiryInfo.className}"><span class="status-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
  }

  function getInitials(name) {
    if (!name) return 'DR';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatFileSize(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024) return `${bytes} B`;
    return `${Math.round(bytes / 1024)} KB`;
  }

  function safeTelHref(phone) {
    return (phone || '').replace(/[^\d+]/g, '');
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /* -------------------------------------------------------------------
     SAMPLE DEMO DATA (Relative to Today's Date)
     ------------------------------------------------------------------- */
  function createStandardDocs(overrides = {}) {
    return STANDARD_DOC_TYPES.map((def) => {
      const ov = overrides[def.key] || {};
      return {
        id: uid('doc'),
        typeKey: def.key,
        category: def.category,
        name: ov.name || def.label,
        number: ov.number || '',
        issueDate: ov.issueDate || '',
        expiryDate: ov.expiryDate || '',
        attachment: ov.attachment || null,
        isCustom: false
      };
    });
  }

  function createProvidedDocs(overrides = {}) {
    return STANDARD_DOC_TYPES
      .filter((def) => Boolean(overrides[def.key]))
      .map((def) => {
        const ov = overrides[def.key];
        return {
          id: uid('doc'),
          typeKey: def.key,
          category: def.category,
          name: ov.name || def.label,
          number: ov.number || '',
          issueDate: ov.issueDate || '',
          expiryDate: ov.expiryDate || '',
          attachment: ov.attachment || null,
          isCustom: false
        };
      });
  }

  function buildSampleData() {
    const trucks = [
      {
        id: 'trk_ka01ne1688',
        plate: 'KA-01-NE-1688',
        name: 'Ashok Leyland U 2523',
        model: 'Ashok Leyland U 2523 (T 3900MM 6X4 16 CUM)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: PROP DSB BOREWELLS | Chassis: MB1HTLHDXKPJG0226 | Engine: JXPZ149749 | IDV: Rs. 59,00,000 | Financier: Shriram Transport & Finance Co Ltd.',
        createdAt: '2026-03-31',
        insurance: {
          company: 'The New India Assurance Co. Ltd.',
          agentName: 'Mrs. Suganya M',
          agentContact: '+91 94434 28438',
          policyNumber: '72020031260100000056',
          startDate: '2026-04-01',
          expiryDate: '2027-03-31'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '72020031260100000056',
            issueDate: '2026-04-01',
            expiryDate: '2027-03-31',
            attachment: {
              name: 'KA-01-NE-1688_PolicySchedule.pdf',
              size: 74441,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-01-NE-1688_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_ka01mp7764',
        plate: 'KA-01-MP-7764',
        name: 'Ashok Leyland AL Taurus 2518IL',
        model: 'Ashok Leyland AL Taurus 2518IL 193 (2017)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: M/S DBS BOREWELLS (Prop I. Jesudass) | Chassis: MB1CTCFD9HEFX4526 | Engine: HFEZ405906 | IDV: Rs. 60,00,000 | Financier: Shriram Transport Finance Co Ltd.',
        createdAt: '2026-03-20',
        insurance: {
          company: 'United India Insurance Co. Ltd.',
          agentName: 'Selvam G',
          agentContact: '+91 99525 21330',
          policyNumber: '0915013125P119834129',
          startDate: '2026-03-21',
          expiryDate: '2027-03-20'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '0915013125P119834129',
            issueDate: '2026-03-21',
            expiryDate: '2027-03-20',
            attachment: {
              name: 'KA-01-MP-7764_PolicySchedule.pdf',
              size: 192041,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-01-MP-7764_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_ka01nb4935',
        plate: 'KA-01-NB-4935',
        name: 'Ashok Leyland Multi Axle 2523',
        model: 'Ashok Leyland Multi Axle A/L 2523 (2019)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: Smt. Daisy Vinoliya Mary | Chassis: MB1HTLQR2KQLP0128 | Engine: KLQZ006513 | IDV: Rs. 37,00,000.',
        createdAt: '2026-03-20',
        insurance: {
          company: 'National Insurance Co. Ltd.',
          agentName: 'Mr Suresh Aditiya M',
          agentContact: '+91 94876 16288',
          policyNumber: '501302312510003038',
          startDate: '2026-03-20',
          expiryDate: '2027-03-19'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '501302312510003038',
            issueDate: '2026-03-20',
            expiryDate: '2027-03-19',
            attachment: {
              name: 'KA-01-NB-4935_PolicySchedule.pdf',
              size: 817970,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-01-NB-4935_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_ka01al5699',
        plate: 'KA-01-AL-5699',
        name: 'Ashok Leyland AL 2518 Compressor',
        model: 'Ashok Leyland AL 2518 Compressor (2017)',
        type: 'Compressor Truck',
        notes: 'Insured: Mr. Subramania Uvaraj | Chassis: MB1CTCHDXHEBY3513 | Engine: HBEZ417877 | IDV: Rs. 64,00,000 | Financier: Sundaram Finance Limited.',
        createdAt: '2026-03-10',
        insurance: {
          company: 'Royal Sundaram General Insurance Co. Ltd.',
          agentName: 'Sankar P',
          agentContact: '+91 99650 15029',
          policyNumber: 'VOC0573633000106',
          startDate: '2026-03-13',
          expiryDate: '2027-03-12'
        },
        documents: createProvidedDocs({
          insurance: {
            number: 'VOC0573633000106',
            issueDate: '2026-03-13',
            expiryDate: '2027-03-12',
            attachment: {
              name: 'KA-01-AL-5699_PolicySchedule.pdf',
              size: 184862,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-01-AL-5699_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_ka51mn6499',
        plate: 'KA-51-MN-6499',
        name: 'Ashok Leyland 2523 BSIV Rig',
        model: 'Ashok Leyland 2523 BSIV (2019)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: Mr. John Xavier I | Chassis: MB1DTCHD8KRBD2754 | Engine: KCHZ409064 | IDV: Rs. 69,00,000.',
        createdAt: '2026-08-27',
        insurance: {
          company: 'United India Insurance Co. Ltd.',
          agentName: 'Selvam G',
          agentContact: '+91 99525 21330',
          policyNumber: '0915013126P107998585',
          startDate: '2026-08-29',
          expiryDate: '2027-08-28'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '0915013126P107998585',
            issueDate: '2026-08-29',
            expiryDate: '2027-08-28',
            attachment: {
              name: 'KA-51-MN-6499_PolicySchedule.pdf',
              size: 169747,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-51-MN-6499_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_ka01at2194',
        plate: 'KA-01-AT-2194',
        name: 'Ashok Leyland 2523 IL Rig',
        model: 'Ashok Leyland 2523 IL / U 2523 (2019)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: Priya S | Chassis: MBIHTLHD8JPBE4530 | Engine: JBPZ133899 | IDV: Rs. 65,60,000.',
        createdAt: '2026-05-26',
        insurance: {
          company: 'The New India Assurance Co. Ltd.',
          agentName: 'Mrs. Suganya M',
          agentContact: '+91 94434 28438',
          policyNumber: '72020031260100001110',
          startDate: '2026-05-25',
          expiryDate: '2027-05-24'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '72020031260100001110',
            issueDate: '2026-05-25',
            expiryDate: '2027-05-24',
            attachment: {
              name: 'KA-01-AT-2194_PolicySchedule.pdf',
              size: 74646,
              type: 'application/pdf',
              dataUrl: 'assets/documents/KA-01-AT-2194_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_tn11a1199',
        plate: 'TN-11-A-1199',
        name: 'Ashok Leyland 2518T IL Compressor',
        model: 'Ashok Leyland 2518T IL FBV/BOX (2017)',
        type: 'Compressor Truck',
        notes: 'Insured: Satheeskumar S | Chassis: MB1CTCFD9HEFX3375 | Engine: HAEZ421778 | IDV: Rs. 27,97,500.',
        createdAt: '2026-05-26',
        insurance: {
          company: 'The New India Assurance Co. Ltd.',
          agentName: 'Mrs. Suganya M',
          agentContact: '+91 94434 28438',
          policyNumber: '72020031260100001109',
          startDate: '2026-05-25',
          expiryDate: '2027-05-24'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '72020031260100001109',
            issueDate: '2026-05-25',
            expiryDate: '2027-05-24',
            attachment: {
              name: 'TN-11-A-1199_PolicySchedule.pdf',
              size: 74672,
              type: 'application/pdf',
              dataUrl: 'assets/documents/TN-11-A-1199_PolicySchedule.pdf'
            }
          }
        })
      },
      {
        id: 'trk_new_ge2825',
        plate: 'NEW (GE2825)',
        name: 'Ashok Leyland GE2825 6x4 Rig',
        model: 'Ashok Leyland GE2825 6x4 5750MM WB BS6 (2026)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: M/S D S B BOREWELLS | Chassis: MB1D3CHD0TRJY7993 | Engine: TMPZ124747 | IDV: Rs. 42,00,000 | Financier: Shriram Finance Limited (Krishnagiri).',
        createdAt: '2026-09-04',
        insurance: {
          company: 'United India Insurance Co. Ltd.',
          agentName: 'Selvam G',
          agentContact: '+91 99525 21330',
          policyNumber: '0915013126P108448281',
          startDate: '2026-09-05',
          expiryDate: '2027-09-04'
        },
        documents: [
          ...createProvidedDocs({
            insurance: {
              number: '0915013126P108448281',
              issueDate: '2026-09-05',
              expiryDate: '2027-09-04',
              attachment: {
                name: 'NEW-GE2825_PolicySchedule.pdf',
                size: 186084,
                type: 'application/pdf',
                dataUrl: 'assets/documents/NEW-GE2825_PolicySchedule.pdf'
              }
            }
          }),
          {
            id: uid('doc'),
            typeKey: 'other',
            category: 'Other Document',
            name: 'Insurance Premium Receipt',
            number: '10109150126140781093',
            issueDate: '2026-09-04',
            expiryDate: '2027-09-04',
            attachment: {
              name: 'NEW-GE2825_PremiumReceipt.pdf',
              size: 128017,
              type: 'application/pdf',
              dataUrl: 'assets/documents/NEW-GE2825_PremiumReceipt.pdf'
            },
            isCustom: true
          }
        ]
      },
      {
        id: 'trk_ka01am3182',
        plate: 'KA-01-AM-3182',
        name: 'Ashok Leyland 2516 IL Rig',
        model: 'Ashok Leyland 2516 IL with Compressor (2018)',
        type: 'Borewell Rig Truck',
        notes: 'Insured: John Xavier | Chassis: MB1CTQLW5JNPS0078 | Engine: JPXZ001987 | IDV: Rs. 31,50,000 | Financier: Shriram Finance Limited.',
        createdAt: '2026-02-14',
        insurance: {
          company: 'Shriram General Insurance Co. Ltd.',
          agentName: 'Balaji G (Shriram Finance)',
          agentContact: '',
          policyNumber: '10003/31/26/636707',
          startDate: '2026-02-14',
          expiryDate: '2027-02-13'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '10003/31/26/636707',
            issueDate: '2026-02-14',
            expiryDate: '2027-02-13',
            attachment: {
              name: 'KA-01-AM-3182_PolicySchedule.jpeg',
              size: 231235,
              type: 'image/jpeg',
              dataUrl: 'assets/documents/KA-01-AM-3182_PolicySchedule.jpeg'
            }
          }
        })
      },
      {
        id: 'trk_tn20da4240',
        plate: 'TN-20-DA-4240',
        name: 'Maruti Suzuki Vitara Brezza ZDI',
        model: 'Maruti Suzuki Vitara Brezza ZDI (2020)',
        type: 'Car',
        notes: 'Insured: Jack Gilbert J | Chassis: MA3NYFB1SKM619584 | Engine: D13A5889206 | IDV: Rs. 4,80,000 | Financier: Shriram Finance Limited.',
        createdAt: '2026-02-16',
        insurance: {
          company: 'Shriram General Insurance Co. Ltd.',
          agentName: 'Balaji G (Shriram Finance)',
          agentContact: '',
          policyNumber: '10003/31/26/629914',
          startDate: '2026-02-16',
          expiryDate: '2027-02-15'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '10003/31/26/629914',
            issueDate: '2026-02-16',
            expiryDate: '2027-02-15',
            attachment: {
              name: 'TN-20-DA-4240_PolicySchedule.jpeg',
              size: 234389,
              type: 'image/jpeg',
              dataUrl: 'assets/documents/TN-20-DA-4240_PolicySchedule.jpeg'
            }
          }
        })
      },
      {
        id: 'trk_tnnew5504',
        plate: 'TN-NEW-5504',
        name: 'Honda Shine 100',
        model: 'Honda Shine 100 (2026)',
        type: 'Two-Wheeler',
        notes: 'Insured: Jesudoss Irudhaya Nathan | Chassis: ME4HC154CSG016092 | Engine: HC15EG2015504 | IDV: Rs. 67,300 | TP valid until 06/08/2031.',
        createdAt: '2026-08-07',
        insurance: {
          company: 'IFFCO-TOKIO General Insurance Co. Ltd.',
          agentName: 'Srijan Motors Pvt Ltd',
          agentContact: '',
          policyNumber: '1-8PL361BM',
          startDate: '2026-08-07',
          expiryDate: '2027-08-06'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '1-8PL361BM',
            issueDate: '2026-08-07',
            expiryDate: '2027-08-06',
            attachment: {
              name: 'TN-NEW-5504_PolicySchedule.jpeg',
              size: 246762,
              type: 'image/jpeg',
              dataUrl: 'assets/documents/TN-NEW-5504_PolicySchedule.jpeg'
            }
          }
        })
      },
      {
        id: 'trk_tn24k7778',
        plate: 'TN-24-K-7778',
        name: 'Toyota Innova 2.5 G2',
        model: 'Toyota Innova 2.5 G2 (2012)',
        type: 'Car',
        notes: 'Insured: Jesudass I (DBS Bore Wells) | Chassis: 57121 | Engine: 39903 | IDV: Rs. 2,10,000.',
        createdAt: '2025-05-16',
        insurance: {
          company: 'The New India Assurance Co. Ltd.',
          agentName: 'Mrs. Suganya M',
          agentContact: '+91 94434 28438',
          policyNumber: '72020031250100000877',
          startDate: '2025-05-17',
          expiryDate: '2026-05-16'
        },
        documents: createProvidedDocs({
          insurance: {
            number: '72020031250100000877',
            issueDate: '2025-05-17',
            expiryDate: '2026-05-16',
            attachment: {
              name: 'TN-24-K-7778_PolicySchedule.pdf',
              size: 88518,
              type: 'application/pdf',
              dataUrl: 'assets/documents/TN-24-K-7778_PolicySchedule.pdf'
            }
          }
        })
      }
    ];

    const drivers = [];

    return {
      companyName: 'DSB BOREWELLS',
      trucks,
      drivers
    };
  }

  /* -------------------------------------------------------------------
     STORAGE: LOAD & SAVE
     ------------------------------------------------------------------- */
  function loadTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const theme = saved === 'dark' ? 'dark' : 'light';
    applyTheme(theme, false);
  }

  function applyTheme(theme, persist = true) {
    document.documentElement.setAttribute('data-theme', theme);
    if (persist) {
      localStorage.setItem(STORAGE_KEYS.THEME, theme);
    }
    const icon = $('#theme-toggle-icon');
    if (icon) {
      icon.setAttribute('data-lucide', theme === 'dark' ? 'sun' : 'moon');
    }
    $$('[data-theme-set]').forEach((btn) => {
      const isMatch = btn.getAttribute('data-theme-set') === theme;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
    refreshIcons();
  }

  function loadData() {
    // Online-only mode: remove any legacy localStorage fleet data so all devices stay 100% server-synced
    try {
      localStorage.removeItem('dsb_borewells_data_v1');
      localStorage.removeItem('dsb_borewells_data_v2');
      localStorage.removeItem('dsb_borewells_data_v3');
    } catch {
      // ignore storage access issues
    }
    state.data = buildSampleData();
  }

  function isMainAdmin() {
    return Boolean(state.auth && state.auth.role === 'admin');
  }

  function isAdmin() {
    return Boolean(state.auth && (state.auth.role === 'admin' || state.auth.role === 'subadmin'));
  }

  const PERMISSION_DEFS = [
    { key: 'addVehicles', label: 'Add / Edit Vehicles', desc: 'Allow adding or editing vehicles in their company' },
    { key: 'viewDocuments', label: 'View Documents', desc: 'Allow viewing & downloading vehicle and driver documents' },
    { key: 'viewAllCompanyVehicles', label: 'View All Company Vehicles', desc: 'See all vehicles in their company instead of only allocated ones' },
    { key: 'addDocuments', label: 'Add / Submit Documents', desc: 'Allow submitting document updates or uploads' },
    { key: 'addDrivers', label: 'Add / Manage Drivers', desc: 'Allow adding or editing driver profiles' },
    { key: 'viewQuotation', label: 'Quotation & Bill', desc: 'Allow accessing the Quotation & Bill generator' },
    { key: 'editTemplate', label: 'Edit Template Access', desc: 'Allow editing Quotation & Bill template rows and labels' },
    { key: 'changeCompanyLogo', label: 'Change Company Profile Picture', desc: 'Allow uploading & cropping their company logo for Portal, Sidebar & Bills' },
    { key: 'changePassword', label: 'Change Password', desc: 'Allow user to change their own login password in Settings' }
  ];

  function getUserPerm(key) {
    if (isMainAdmin()) return true;
    const perms = state.auth && state.auth.permissions;
    if (!perms || typeof perms[key] !== 'boolean') {
      return key === 'viewDocuments' || key === 'addDocuments' || key === 'viewQuotation';
    }
    return perms[key];
  }

  function applyRoleUI() {
    const admin = isAdmin();
    const mainAdmin = isMainAdmin();
    document.body.classList.toggle('role-user', !admin);
    const badge = $('#readonly-badge');
    if (badge) badge.hidden = admin;

    const userId = (state.auth && state.auth.userId) || 'user';
    const meta = AUTH_ACCOUNTS[userId] || {
      displayName: mainAdmin ? `${userId} (Super Admin)` : admin ? `${userId} (Sub-Admin · Owner)` : `${userId} (Worker)`,
      roleLabel: mainAdmin ? 'Super Admin · Full Access' : admin ? 'Sub-Admin · Company Owner' : 'User · Company Worker'
    };
    const avatarEl = $('#user-avatar-initials');
    const nameEl = $('#user-display-name');
    const roleEl = $('#user-role-label');
    if (avatarEl) avatarEl.textContent = userId.slice(0, 2).toUpperCase();
    if (nameEl) nameEl.textContent = meta.displayName;
    if (roleEl) roleEl.textContent = meta.roleLabel;

    $$('[data-main-admin-only]').forEach((el) => {
      el.hidden = !mainAdmin;
    });
    const compFilter = $('#admin-company-filter');
    if (compFilter) {
      compFilter.hidden = !mainAdmin;
    }

    const ownPassCard = $('#settings-change-password-card');
    if (ownPassCard) {
      ownPassCard.hidden = mainAdmin || !getUserPerm('changePassword');
    }
    const logoCard = $('#settings-company-logo-card');
    if (logoCard) {
      logoCard.hidden = !(mainAdmin || getUserPerm('changeCompanyLogo'));
    }
    const navAddDoc = $('[data-nav="add-document"]');
    if (navAddDoc) {
      navAddDoc.hidden = !mainAdmin && !getUserPerm('addDocuments');
    }
    const navDocs = $('[data-nav="documents"]');
    if (navDocs) {
      navDocs.hidden = !mainAdmin && !getUserPerm('viewDocuments');
    }
    const portalQuot = $('#portal-go-quotation');
    if (portalQuot) {
      portalQuot.hidden = !mainAdmin && !getUserPerm('viewQuotation');
    }
    $$('[data-action="open-add-truck"]').forEach((btn) => {
      btn.hidden = !(mainAdmin || getUserPerm('addVehicles'));
    });
    $$('[data-action="open-add-driver"]').forEach((btn) => {
      btn.hidden = !(mainAdmin || getUserPerm('addDrivers'));
    });
    const quotEditBtn = $('#quotation-edit-template-btn');
    if (quotEditBtn) {
      quotEditBtn.hidden = !(mainAdmin || getUserPerm('editTemplate'));
    }
    const billCompSel = $('#bill-company-select');
    if (billCompSel) {
      billCompSel.hidden = !mainAdmin;
    }
  }

  let cloudSyncTimer = null;
  let isSyncingCloud = false;

  async function pushToCloud(notifyOnError = true) {
    if (!isAdmin() || !state.auth || !state.auth.token) return false;
    try {
      const res = await fetch('/api/fleet', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${state.auth.token}`
        },
        body: JSON.stringify({ data: state.data })
      });
      if (res.ok) {
        const result = await res.json();
        if (result && result.updatedAt) {
          state.cloudUpdatedAt = result.updatedAt;
        }
        return true;
      }
      if (notifyOnError) {
        showToast('Could not save to cloud server. Please check connection.', 'error');
      }
      return false;
    } catch (err) {
      console.warn('Cloud push failed:', err);
      if (notifyOnError) {
        showToast('Offline: changes could not be saved to server.', 'error');
      }
      return false;
    }
  }

  async function syncFromCloud(notifyOnChange = false) {
    if (!state.auth || !state.auth.token || isSyncingCloud) return;
    isSyncingCloud = true;
    try {
      const res = await fetch('/api/fleet', {
        method: 'GET',
        headers: {
          Authorization: `Basic ${state.auth.token}`,
          ...(state.auth.loginAt ? { 'X-DSB-Login-At': String(state.auth.loginAt) } : {})
        },
        cache: 'no-store'
      });
      if (res.status === 401) {
        clearAuth();
        showLoginView();
        showToast('Session ended or credentials changed. Please sign in again.', 'warning');
        return;
      }
      if (res.status === 403) {
        let msg = 'Company access temporarily disabled. Please contact Admin (Jack).';
        try {
          const errData = await res.json();
          if (errData && errData.error) msg = errData.error;
        } catch {}
        clearAuth();
        showLoginView();
        showToast(msg, 'error');
        return;
      }
      if (!res.ok) return;

      const payload = await res.json();
      if (payload && payload.role) {
        state.auth.role = payload.role;
        if (payload.companyId !== undefined) state.auth.companyId = payload.companyId;
        if (Array.isArray(payload.allocatedVehicleIds)) state.auth.allocatedVehicleIds = payload.allocatedVehicleIds;
        if (payload.permissions && typeof payload.permissions === 'object') state.auth.permissions = payload.permissions;
        applyRoleUI();
      }
      if (payload && Array.isArray(payload.loginLogs)) {
        state.loginLogs = payload.loginLogs;
        if (state.currentView === 'admin-access') {
          renderAdminLoginLogs();
        }
      }
      if (payload && Array.isArray(payload.accounts)) {
        state.accounts = payload.accounts;
        if (state.currentView === 'admin-access') {
          renderAdminCreds();
        }
        renderPortalCompanies();
      }
      if (payload && Array.isArray(payload.archiveLogs)) {
        state.archiveLogs = payload.archiveLogs;
        if (state.currentView === 'admin-access') {
          renderAdminArchived();
        }
      }
      if (payload && Array.isArray(payload.pendingRequests)) {
        state.pendingRequests = payload.pendingRequests;
        updateSidebarCounters();
        if (state.currentView === 'admin-access') {
          renderAdminPendingRequests();
        }
      }
      if (payload && Array.isArray(payload.myRequests)) {
        state.myRequests = payload.myRequests;
        if (state.currentView === 'add-document') {
          renderUserMyRequests();
        }
      }
      if (payload && payload.empty && isAdmin()) {
        state.data = buildSampleData();
        await pushToCloud(false);
        syncBranding();
        renderCurrentView();
        refreshIcons();
        return;
      }
      if (payload && !payload.empty && payload.data && Array.isArray(payload.data.trucks)) {
        const incomingTs = Number(payload.updatedAt || 0);
        if (incomingTs && incomingTs !== state.cloudUpdatedAt) {
          state.cloudUpdatedAt = incomingTs;
          state.data = {
            companyName: payload.data.companyName || 'DSB BOREWELLS',
            billTemplate: payload.data.billTemplate || null,
            billTemplates: payload.data.billTemplates && typeof payload.data.billTemplates === 'object' ? payload.data.billTemplates : {},
            companies: Array.isArray(payload.data.companies) && payload.data.companies.length > 0
              ? payload.data.companies
              : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB' }],
            trucks: payload.data.trucks,
            drivers: Array.isArray(payload.data.drivers) ? payload.data.drivers : []
          };
          populateCompanySelects();
          applyBillTemplate();
          const anyModalOpen = $$('.modal-overlay').some((m) => !m.hidden);
          if (!anyModalOpen) {
            syncBranding();
            renderCurrentView();
            renderPortalCompanies();
            refreshIcons();
          } else {
            renderPortalCompanies();
          }
          if (notifyOnChange) {
            showToast('Live fleet data updated from server.', 'info');
          }
        }
      }
    } catch (err) {
      console.warn('Cloud sync failed:', err);
    } finally {
      isSyncingCloud = false;
    }
  }

  function startLiveSync() {
    stopLiveSync();
    syncFromCloud(false);
    cloudSyncTimer = setInterval(() => {
      if (!document.hidden && isAuthenticated()) {
        syncFromCloud(true);
      }
    }, 5000);
  }

  function stopLiveSync() {
    if (cloudSyncTimer) {
      clearInterval(cloudSyncTimer);
      cloudSyncTimer = null;
    }
  }

  function saveData(notifyOnError = true, syncCloud = true) {
    if (syncCloud && isAdmin()) {
      pushToCloud(notifyOnError);
    }
    return true;
  }

  function readStoredAuth() {
    const raw = localStorage.getItem(STORAGE_KEYS.AUTH) || sessionStorage.getItem(STORAGE_KEYS.AUTH);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.userId && parsed.role && parsed.token) {
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }

  function isAuthenticated() {
    if (!state.auth) {
      state.auth = readStoredAuth();
    }
    return Boolean(state.auth && state.auth.token);
  }

  function setAuthenticated(authObj, remember) {
    state.auth = authObj;
    localStorage.removeItem(STORAGE_KEYS.AUTH);
    sessionStorage.removeItem(STORAGE_KEYS.AUTH);
    const serialized = JSON.stringify(authObj);
    if (remember) {
      localStorage.setItem(STORAGE_KEYS.AUTH, serialized);
    } else {
      sessionStorage.setItem(STORAGE_KEYS.AUTH, serialized);
    }
  }

  function clearAuth() {
    state.auth = null;
    state.cloudUpdatedAt = 0;
    stopLiveSync();
    localStorage.removeItem(STORAGE_KEYS.AUTH);
    sessionStorage.removeItem(STORAGE_KEYS.AUTH);
  }

  /* -------------------------------------------------------------------
     BRANDING SYNC
     ------------------------------------------------------------------- */
  function getCompanyById(companyId) {
    const list = state.data.companies || [];
    return list.find((c) => c.id === companyId) || { id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB' };
  }

  function getVisibleTrucks() {
    const all = state.data.trucks || [];
    if (!isMainAdmin() || !state.selectedCompanyId || state.selectedCompanyId === 'all') {
      return all;
    }
    return all.filter((t) => (t.companyId || 'comp_dsb') === state.selectedCompanyId);
  }

  function getVisibleDrivers() {
    const all = state.data.drivers || [];
    if (!isMainAdmin() || !state.selectedCompanyId || state.selectedCompanyId === 'all') {
      return all;
    }
    return all.filter((d) => (d.companyId || 'comp_dsb') === state.selectedCompanyId);
  }

  function populateCompanySelects() {
    const companies = (state.data.companies && state.data.companies.length > 0)
      ? state.data.companies
      : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB' }];

    const filterSel = $('#admin-company-filter');
    if (filterSel) {
      const prev = state.selectedCompanyId || 'all';
      filterSel.innerHTML = [
        '<option value="all">All Companies</option>',
        ...companies.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`),
        '<option value="__add_company__">+ Add New Company…</option>'
      ].join('');
      filterSel.value = companies.some((c) => c.id === prev) ? prev : 'all';
      state.selectedCompanyId = filterSel.value;
    }

    ['#admin-new-usercompany', '#truck-company', '#allocate-user-company', '#bill-company-select', '#tpl-company-select', '#settings-logo-company-select'].forEach((selId) => {
      const el = $(selId);
      if (!el) return;
      const prev = el.value;
      const placeholder = selId === '#truck-company' ? '<option value="">-- Select Company --</option>' : '';
      el.innerHTML = placeholder + companies
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join('');
      if (prev && companies.some((c) => c.id === prev)) {
        el.value = prev;
      } else if (selId !== '#truck-company' && companies.length > 0) {
        el.value = companies[0].id;
      } else if (selId === '#truck-company') {
        el.value = '';
      }
    });
  }

  const DEFAULT_LOGO_SRC = 'assets/images/dsb-brand-logo.png';

  function getActiveBrandLogoSrc(companyIdOverride = null) {
    if (!isMainAdmin()) {
      const cid = (state.auth && state.auth.companyId) || 'comp_dsb';
      const comp = getCompanyById(cid);
      return comp && comp.logoDataUrl ? comp.logoDataUrl : DEFAULT_LOGO_SRC;
    }
    const cid = companyIdOverride || (state.selectedCompanyId && state.selectedCompanyId !== 'all' ? state.selectedCompanyId : null);
    if (cid) {
      const comp = getCompanyById(cid);
      if (comp && comp.logoDataUrl) return comp.logoDataUrl;
    }
    return DEFAULT_LOGO_SRC;
  }

  function syncBranding() {
    let name = 'DSB';
    if (isMainAdmin() && state.selectedCompanyId && state.selectedCompanyId !== 'all') {
      name = getCompanyById(state.selectedCompanyId).name;
    } else if (!isMainAdmin() && state.data.companyName) {
      name = state.data.companyName.trim();
    }
    $$('[data-brand-name]').forEach((el) => {
      el.textContent = name;
    });
    const welcomeEl = $('#sidebar-welcome-line');
    if (welcomeEl) {
      const compLabel = isMainAdmin()
        ? (state.selectedCompanyId && state.selectedCompanyId !== 'all' ? getCompanyById(state.selectedCompanyId).name : 'Super Admin')
        : (state.data.companyName || getCompanyById((state.auth && state.auth.companyId) || 'comp_dsb').name);
      welcomeEl.textContent = `Welcome ${compLabel}`;
    }
    const logoSrc = getActiveBrandLogoSrc();
    $$('#portal-view .brand-logo-img, #sidebar .brand-logo-img').forEach((img) => {
      img.src = logoSrc;
    });
    const previewImg = $('#settings-logo-preview');
    if (previewImg) {
      const previewCid = isMainAdmin()
        ? ($('#settings-logo-company-select')?.value || 'comp_dsb')
        : ((state.auth && state.auth.companyId) || 'comp_dsb');
      const comp = getCompanyById(previewCid);
      previewImg.src = comp && comp.logoDataUrl ? comp.logoDataUrl : DEFAULT_LOGO_SRC;
    }
    const input = $('#settings-company-name');
    if (input) input.value = (state.data.companyName || 'DSB BOREWELLS').trim();
    document.title = `DSB — Vehicle & Driver Management System`;
  }

  /* -------------------------------------------------------------------
     TOAST NOTIFICATIONS
     ------------------------------------------------------------------- */
  function showToast(message, type = 'success') {
    const container = $('#toast-container');
    if (!container) return;

    const iconMap = {
      success: 'check-circle-2',
      error: 'alert-circle',
      warning: 'alert-triangle',
      info: 'info'
    };

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', 'status');
    toast.innerHTML = `<i data-lucide="${iconMap[type] || 'info'}"></i><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    refreshIcons();

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => toast.remove(), 200);
    }, 3200);
  }

  /* -------------------------------------------------------------------
     MODAL MANAGEMENT
     ------------------------------------------------------------------- */
  let lastFocusedElement = null;

  function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    lastFocusedElement = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    refreshIcons();
    const firstInput = modal.querySelector('input:not([type="hidden"]), select, textarea, button:not([data-close-modal])');
    if (firstInput) setTimeout(() => firstInput.focus(), 30);
  }

  function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.hidden = true;
    const anyOpen = $$('.modal-overlay').some((m) => !m.hidden);
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
      lastFocusedElement.focus();
      lastFocusedElement = null;
    }
  }

  function openConfirm({ title, message, confirmText = 'Delete', isDanger = true, onConfirm }) {
    $('#confirm-title').textContent = title;
    $('#confirm-message').textContent = message;
    const okBtn = $('#confirm-ok-btn');
    okBtn.textContent = confirmText;
    okBtn.className = isDanger ? 'btn btn-danger' : 'btn btn-primary';
    const iconWrap = $('#confirm-icon-wrap');
    iconWrap.className = isDanger ? 'confirm-icon-wrap' : 'confirm-icon-wrap is-info';
    $('#confirm-icon').setAttribute('data-lucide', isDanger ? 'alert-triangle' : 'info');
    state.confirmCallback = onConfirm;
    openModal('confirm-modal');
  }

  /* -------------------------------------------------------------------
     UNIFIED DATA AGGREGATORS
     ------------------------------------------------------------------- */
  function getTruckById(id) {
    return state.data.trucks.find((t) => t.id === id) || null;
  }

  function getDriverById(id) {
    return state.data.drivers.find((d) => d.id === id) || null;
  }

  function getTruckInsuranceDoc(truck) {
    if (!truck) return null;
    return (truck.documents || []).find((d) => d.typeKey === 'insurance') || null;
  }

  function syncInsuranceBetweenFieldsAndDocs(truck) {
    if (!truck.documents) truck.documents = createStandardDocs();
    let insDoc = truck.documents.find((d) => d.typeKey === 'insurance');
    if (!insDoc) {
      insDoc = {
        id: uid('doc'),
        typeKey: 'insurance',
        category: 'Insurance',
        name: 'Insurance',
        number: '',
        issueDate: '',
        expiryDate: '',
        attachment: null,
        isCustom: false
      };
      truck.documents.unshift(insDoc);
    }
    insDoc.number = truck.insurance?.policyNumber || insDoc.number || '';
    insDoc.issueDate = truck.insurance?.startDate || insDoc.issueDate || '';
    insDoc.expiryDate = truck.insurance?.expiryDate || '';
  }

  function getTruckWorstStatus(truck) {
    const docs = truck.documents || [];
    if (!docs.length) return getExpiryInfo(truck.insurance?.expiryDate);
    let worst = getExpiryInfo(truck.insurance?.expiryDate);
    docs.forEach((doc) => {
      const info = getExpiryInfo(doc.expiryDate);
      if (info.rank < worst.rank) {
        worst = info;
      }
    });
    return worst;
  }

  function getAllUnifiedDocuments() {
    const items = [];

    state.data.trucks.forEach((truck) => {
      const docs = truck.documents || [];
      docs.forEach((doc) => {
        const expiry = getExpiryInfo(doc.expiryDate);
        items.push({
          uid: `trk:${truck.id}:${doc.id}`,
          docId: doc.id,
          ownerType: 'truck',
          ownerId: truck.id,
          ownerLabel: truck.plate,
          ownerSub: truck.name,
          category: doc.category || (doc.isCustom ? 'Other Document' : doc.name),
          name: doc.name,
          number: doc.number || '',
          issueDate: doc.issueDate || '',
          expiryDate: doc.expiryDate || '',
          attachment: doc.attachment || null,
          expiry
        });
      });
    });

    state.data.drivers.forEach((driver) => {
      const expiry = getExpiryInfo(driver.licenceExpiryDate);
      items.push({
        uid: `drv:${driver.id}:licence`,
        docId: 'licence',
        ownerType: 'driver',
        ownerId: driver.id,
        ownerLabel: driver.name,
        ownerSub: driver.phone || 'Driver',
        category: 'Driving Licence',
        name: `Driving Licence — ${(driver.licenceType || 'Commercial').replace(/\s*\([^)]*\)/g, '')}`,
        number: driver.licenceNumber || '',
        issueDate: driver.licenceIssueDate || '',
        expiryDate: driver.licenceExpiryDate || '',
        attachment: null,
        expiry
      });
    });

    return items;
  }

  function computeSummaryStats() {
    const visibleTrucks = getVisibleTrucks();
    const visibleDrivers = getVisibleDrivers();
    const visibleTruckIds = new Set(visibleTrucks.map((t) => t.id));
    const visibleDriverIds = new Set(visibleDrivers.map((d) => d.id));
    const allDocs = getAllUnifiedDocuments().filter((d) =>
      d.entityType === 'truck' ? visibleTruckIds.has(d.entityId) : visibleDriverIds.has(d.entityId)
    );
    const totalTrucks = visibleTrucks.length;
    const totalDrivers = visibleDrivers.length;

    let activeInsurance = 0;
    visibleTrucks.forEach((t) => {
      const info = getExpiryInfo(t.insurance?.expiryDate);
      if (info.daysLeft !== null && info.daysLeft > 0) {
        activeInsurance += 1;
      }
    });

    const expiredDocs = allDocs.filter((d) => d.expiry.status === 'expired');
    const urgentDocs = allDocs.filter((d) => d.expiry.status === 'urgent');
    const warningDocs = allDocs.filter((d) => d.expiry.status === 'warning');
    const validDocs = allDocs.filter((d) => d.expiry.status === 'valid');
    const missingDocs = allDocs.filter((d) => d.expiry.status === 'missing');

    return {
      totalTrucks,
      totalDrivers,
      activeInsurance,
      expiringSoonCount: urgentDocs.length + warningDocs.length,
      expiredCount: expiredDocs.length,
      allDocs,
      expiredDocs,
      urgentDocs,
      warningDocs,
      validDocs,
      missingDocs
    };
  }

  /* -------------------------------------------------------------------
     NAVIGATION & VIEW SWITCHING
     ------------------------------------------------------------------- */
  function navigateTo(view, options = {}) {
    if (view === 'admin-access' && !isAdmin() && !getUserPerm('editTemplate')) {
      showToast('Admin access only.', 'warning');
      view = 'dashboard';
    }
    if (!options.isBack && state.currentView && state.currentView !== view) {
      state.viewHistory.push({
        view: state.currentView,
        selectedTruckId: state.selectedTruckId,
        selectedDriverId: state.selectedDriverId
      });
      if (state.viewHistory.length > 30) state.viewHistory.shift();
    }
    state.currentView = view;

    if (options.truckId !== undefined) state.selectedTruckId = options.truckId;
    if (options.driverId !== undefined) state.selectedDriverId = options.driverId;

    if (options.trucksStatus) state.filters.trucksStatus = options.trucksStatus;
    if (options.driversStatus) state.filters.driversStatus = options.driversStatus;
    if (options.docsStatus) state.filters.docsStatus = options.docsStatus;
    if (options.docsTruck) state.filters.docsTruck = options.docsTruck;
    if (options.docsDriver) state.filters.docsDriver = options.docsDriver;
    if (options.docsType) state.filters.docsType = options.docsType;

    // Hide all page views
    $$('.page-view').forEach((sec) => {
      sec.hidden = true;
    });
    if ($('#portal-view')) $('#portal-view').hidden = true;
    if ($('#quotation-view')) $('#quotation-view').hidden = true;

    if (view === 'portal') {
      if ($('#portal-view')) $('#portal-view').hidden = false;
      renderPortalCompanies();
      updateSidebarCounters();
      renderBreadcrumb();
      syncBranding();
      refreshIcons();
      $$('.nav-item').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-nav') === 'portal');
      });
      return;
    }
    if (view === 'quotation') {
      if ($('#quotation-view')) $('#quotation-view').hidden = false;
      applyBillTemplate();
      updateSidebarCounters();
      renderBreadcrumb();
      syncBranding();
      refreshIcons();
      $$('.nav-item').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-nav') === 'quotation');
      });
      return;
    }

    const target = $(`#view-${view}`);
    if (target) target.hidden = false;

    // Highlight sidebar active item
    const sidebarKey =
      view === 'truck-profile' ? 'trucks' : view === 'driver-profile' ? 'drivers' : view;
    $$('.sidebar-nav .nav-item[data-nav]').forEach((item) => {
      const active = item.getAttribute('data-nav') === sidebarKey;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });

    // Close mobile sidebar if open
    closeMobileSidebar();

    // Update breadcrumb & render view
    renderBreadcrumb();
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (!options.isBack && !options.fromPopState && window.history && window.history.pushState) {
      window.history.pushState(
        {
          dsbScreen: 'app',
          view,
          truckId: state.selectedTruckId,
          driverId: state.selectedDriverId
        },
        ''
      );
    }
  }

  function renderBreadcrumb() {
    const bc = $('#topbar-breadcrumb');
    if (!bc) return;
    const company = escapeHtml(state.data.companyName || 'DSB BOREWELLS');
    const view = state.currentView;

    let html = `<button type="button" class="breadcrumb-link breadcrumb-brand-btn" data-nav="dashboard"><img src="assets/images/dsb-brand-logo.png" alt="" class="breadcrumb-logo" width="20" height="20"><span>${company}</span></button>`;
    const sep = `<span aria-hidden="true">/</span>`;

    if (view === 'portal') {
      html += `${sep}<span class="breadcrumb-current">Home</span>`;
    } else if (view === 'quotation') {
      html += `${sep}<span class="breadcrumb-current">Quotation / Bill</span>`;
    } else if (view === 'companies') {
      html += `${sep}<span class="breadcrumb-current">Companies</span>`;
    } else if (view === 'dashboard') {
      html += `${sep}<span class="breadcrumb-current">Dashboard</span>`;
    } else if (view === 'vehicle-sector') {
      html += `${sep}<span class="breadcrumb-current">Vehicle Sector</span>`;
    } else if (view === 'add-document') {
      html += `${sep}<span class="breadcrumb-current">Add Document</span>`;
    } else if (view === 'admin-access') {
      html += `${sep}<span class="breadcrumb-current">Admin Access</span>`;
    } else if (view === 'trucks') {
      html += `${sep}<span class="breadcrumb-current">Trucks / Vehicles</span>`;
    } else if (view === 'truck-profile') {
      const truck = getTruckById(state.selectedTruckId);
      html += `${sep}<button type="button" class="breadcrumb-link" data-nav="trucks">Trucks</button>`;
      html += `${sep}<span class="breadcrumb-current">${escapeHtml(truck ? truck.plate : 'Profile')}</span>`;
    } else if (view === 'drivers') {
      html += `${sep}<span class="breadcrumb-current">Drivers</span>`;
    } else if (view === 'driver-profile') {
      const driver = getDriverById(state.selectedDriverId);
      html += `${sep}<button type="button" class="breadcrumb-link" data-nav="drivers">Drivers</button>`;
      html += `${sep}<span class="breadcrumb-current">${escapeHtml(driver ? driver.name : 'Profile')}</span>`;
    } else if (view === 'documents') {
      html += `${sep}<span class="breadcrumb-current">Documents</span>`;
    } else if (view === 'settings') {
      html += `${sep}<span class="breadcrumb-current">Settings</span>`;
    }

    bc.innerHTML = html;
  }

  function updateSidebarCounters() {
    const stats = computeSummaryStats();
    const compCount = $('#nav-count-companies');
    if (compCount) compCount.textContent = (state.data.companies || []).length || 1;
    const vsCount = $('#nav-count-vehicle-sector');
    if (vsCount) vsCount.textContent = stats.totalTrucks;
    $('#nav-count-trucks').textContent = stats.totalTrucks;
    $('#nav-count-drivers').textContent = stats.totalDrivers;
    const alertBadge = $('#nav-alert-docs');
    const alertCount = stats.expiredCount + stats.urgentDocs.length;
    alertBadge.textContent = alertCount;
    alertBadge.hidden = alertCount === 0;
    const reqBadge = $('#nav-pending-requests-badge');
    if (reqBadge) {
      const pendingCount = (state.pendingRequests || []).filter((r) => r.status === 'pending').length;
      reqBadge.textContent = pendingCount;
      reqBadge.hidden = pendingCount === 0;
    }
  }

  function renderCurrentView() {
    updateSidebarCounters();
    renderBreadcrumb();
    syncBranding();
    $('#today-date-label').textContent = formatTodayHeader();

    switch (state.currentView) {
      case 'companies':
        renderCompaniesHub();
        break;
      case 'dashboard':
        renderDashboard();
        break;
      case 'vehicle-sector':
        renderVehicleSector();
        break;
      case 'add-document':
        renderAddDocumentView();
        break;
      case 'admin-access':
        renderAdminAccessView();
        break;
      case 'trucks':
        renderTrucksView();
        break;
      case 'truck-profile':
        renderTruckProfile(state.selectedTruckId);
        break;
      case 'drivers':
        renderDriversView();
        break;
      case 'driver-profile':
        renderDriverProfile(state.selectedDriverId);
        break;
      case 'documents':
        renderDocumentsView();
        break;
      case 'settings':
        renderSettingsView();
        break;
      default:
        renderDashboard();
    }
    refreshIcons();
  }

  function openMobileSidebar() {
    $('#sidebar').classList.add('is-open');
    $('#sidebar-backdrop').hidden = false;
    $('#mobile-menu-btn').setAttribute('aria-expanded', 'true');
  }

  function closeMobileSidebar() {
    $('#sidebar').classList.remove('is-open');
    $('#sidebar-backdrop').hidden = true;
    $('#mobile-menu-btn').setAttribute('aria-expanded', 'false');
  }

  /* -------------------------------------------------------------------
     RENDER: DASHBOARD OVERVIEW
     ------------------------------------------------------------------- */
  function getVehicleCategory(type) {
    const val = (type || '').toLowerCase();
    if (val === 'two-wheeler' || val.includes('two wheeler') || val.includes('bike') || val.includes('scooter')) {
      return { key: 'two-wheeler', label: 'Two-Wheeler', icon: 'bike' };
    }
    if (val === 'car' || val.includes('suv') || val.includes('muv') || val.includes('innova')) {
      return { key: 'car', label: 'Car', icon: 'car' };
    }
    return { key: 'truck', label: 'Truck', icon: 'truck' };
  }

  function renderVehicleSector() {
    const grid = $('#vehicle-sector-grid');
    const tabsEl = $('#vehicle-sector-tabs');
    if (!grid) return;

    const trucks = getVisibleTrucks();
    const activeCat = state.filters.vehicleSectorCategory || 'all';
    const counts = { all: trucks.length, truck: 0, 'two-wheeler': 0, car: 0 };
    trucks.forEach((t) => {
      const cat = getVehicleCategory(t.type).key;
      counts[cat] = (counts[cat] || 0) + 1;
    });

    if (tabsEl) {
      const tabs = [
        { key: 'all', label: 'All Vehicles', icon: 'layout-grid', count: counts.all },
        { key: 'truck', label: 'Trucks', icon: 'truck', count: counts.truck },
        { key: 'two-wheeler', label: 'Two-Wheelers', icon: 'bike', count: counts['two-wheeler'] },
        { key: 'car', label: 'Cars', icon: 'car', count: counts.car }
      ];
      tabsEl.innerHTML = tabs
        .map(
          (tab) => `
          <button type="button" class="doc-chip-card ${activeCat === tab.key ? 'is-active' : ''}" data-vs-cat="${tab.key}" aria-pressed="${activeCat === tab.key}">
            <span class="doc-chip-label">
              <i data-lucide="${tab.icon}" style="width:14px;height:14px;"></i>
              <span>${tab.label}</span>
            </span>
            <span class="doc-chip-value">${tab.count}</span>
          </button>
        `
        )
        .join('');
    }

    const filtered = activeCat === 'all'
      ? trucks
      : trucks.filter((t) => getVehicleCategory(t.type).key === activeCat);

    if (filtered.length === 0) {
      grid.innerHTML = renderEmptyState({
        icon: 'truck',
        title: 'No vehicles in this category',
        desc: 'Add a Truck, Two-Wheeler, or Car to see it here.',
        actionLabel: 'Add Vehicle',
        actionAttr: 'data-action="open-add-truck"'
      });
      return;
    }

    grid.innerHTML = filtered
      .map((t) => {
        const ins = getExpiryInfo(t.insurance && t.insurance.expiryDate);
        const cat = getVehicleCategory(t.type);
        return `
          <button type="button" class="kpi-card" data-open-truck="${escapeHtml(t.id)}">
            <div class="kpi-top">
              <span class="kpi-label">${escapeHtml(t.type || cat.label)}</span>
              <span class="kpi-icon kpi-icon-blue"><i data-lucide="${cat.icon}"></i></span>
            </div>
            <div class="vehicle-tile-plate">${escapeHtml(t.plate)}</div>
            <div class="kpi-foot vehicle-tile-foot">
              <span>${escapeHtml(t.name)}</span>
              <span class="status-badge ${ins.className}"><span class="status-dot"></span>${escapeHtml(ins.shortText)}</span>
            </div>
          </button>
        `;
      })
      .join('');
  }

  function renderDashboard() {
    const stats = computeSummaryStats();
    const catCounts = { truck: 0, car: 0, 'two-wheeler': 0 };
    getVisibleTrucks().forEach((t) => {
      const k = getVehicleCategory(t.type).key;
      catCounts[k] = (catCounts[k] || 0) + 1;
    });

    // Top 4 Compact Category Tiles (Trucks, Cars, Bikes, Drivers)
    const quickCatEl = $('#dashboard-quick-categories');
    if (quickCatEl) {
      const quickTiles = [
        { key: 'truck', label: 'Trucks', count: catCounts.truck, icon: 'truck', iconClass: 'kpi-icon-blue' },
        { key: 'car', label: 'Cars', count: catCounts.car, icon: 'car', iconClass: 'kpi-icon-green' },
        { key: 'two-wheeler', label: 'Bikes', count: catCounts['two-wheeler'], icon: 'bike', iconClass: 'kpi-icon-amber' },
        { key: 'drivers', label: 'Drivers', count: stats.totalDrivers, icon: 'users', iconClass: 'kpi-icon-slate' }
      ];
      quickCatEl.innerHTML = quickTiles
        .map(
          (tile) => `
          <button type="button" class="quick-category-tile" data-dash-cat="${tile.key}">
            <div class="quick-category-top">
              <span class="quick-category-name">${tile.label}</span>
              <span class="kpi-icon ${tile.iconClass}"><i data-lucide="${tile.icon}"></i></span>
            </div>
            <div class="quick-category-count">${tile.count}</div>
          </button>
        `
        )
        .join('');
    }

    // KPI Cards (Bottom)
    const kpiHtml = `
      <button type="button" class="kpi-card" data-kpi-nav="trucks">
        <div class="kpi-top">
          <span class="kpi-label">Total Vehicles</span>
          <span class="kpi-icon kpi-icon-blue"><img src="assets/images/dsb-brand-logo.png" alt="" class="app-icon-img" style="object-fit:contain;" width="22" height="22"></span>
        </div>
        <div class="kpi-value">${stats.totalTrucks}</div>
        <div class="kpi-foot">${catCounts.truck} Trucks · ${catCounts.car} Cars · ${catCounts['two-wheeler']} 2W</div>
      </button>

      <button type="button" class="kpi-card" data-kpi-nav="drivers">
        <div class="kpi-top">
          <span class="kpi-label">Total Drivers</span>
          <span class="kpi-icon kpi-icon-slate"><i data-lucide="users"></i></span>
        </div>
        <div class="kpi-value">${stats.totalDrivers}</div>
        <div class="kpi-foot">Active crew profiles</div>
      </button>

      <button type="button" class="kpi-card" data-kpi-nav="insurance">
        <div class="kpi-top">
          <span class="kpi-label">Active Insurance</span>
          <span class="kpi-icon kpi-icon-green"><i data-lucide="shield-check"></i></span>
        </div>
        <div class="kpi-value">${stats.activeInsurance}</div>
        <div class="kpi-foot">of ${stats.totalTrucks} trucks insured</div>
      </button>

      <button type="button" class="kpi-card" data-kpi-nav="expiring">
        <div class="kpi-top">
          <span class="kpi-label">Expiring Soon</span>
          <span class="kpi-icon kpi-icon-warn"><i data-lucide="clock"></i></span>
        </div>
        <div class="kpi-value">${stats.expiringSoonCount}</div>
        <div class="kpi-foot">Due within 1–30 days</div>
      </button>

      <button type="button" class="kpi-card" data-kpi-nav="expired">
        <div class="kpi-top">
          <span class="kpi-label">Expired Documents</span>
          <span class="kpi-icon kpi-icon-red"><i data-lucide="alert-octagon"></i></span>
        </div>
        <div class="kpi-value">${stats.expiredCount}</div>
        <div class="kpi-foot">Requires immediate renewal</div>
      </button>
    `;
    $('#dashboard-kpis').innerHTML = kpiHtml;

    // Expired & Urgent Alerts
    const urgentCombined = [...stats.expiredDocs, ...stats.urgentDocs].sort(
      (a, b) => (a.expiry.daysLeft ?? 99999) - (b.expiry.daysLeft ?? 99999)
    );
    $('#alert-urgent-count').textContent = urgentCombined.length;
    $('#dashboard-expired-list').innerHTML = urgentCombined.length
      ? urgentCombined.map(renderAlertRow).join('')
      : `<div class="empty-state empty-state-compact">
          <div class="empty-icon"><i data-lucide="shield-check"></i></div>
          <p class="empty-title">All caught up</p>
          <p class="empty-desc">No expired or urgent documents right now.</p>
        </div>`;

    // Upcoming Renewals (8-30 days)
    const upcomingSorted = [...stats.warningDocs].sort(
      (a, b) => (a.expiry.daysLeft ?? 99999) - (b.expiry.daysLeft ?? 99999)
    );
    $('#alert-upcoming-count').textContent = upcomingSorted.length;
    $('#dashboard-upcoming-list').innerHTML = upcomingSorted.length
      ? upcomingSorted.map(renderAlertRow).join('')
      : `<div class="empty-state empty-state-compact">
          <div class="empty-icon"><i data-lucide="calendar-check"></i></div>
          <p class="empty-title">Clear horizon</p>
          <p class="empty-desc">No documents expiring within the next 8 to 30 days.</p>
        </div>`;

    // Recently Added Trucks
    const recentTrucks = [...state.data.trucks]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 5);

    $('#dashboard-recent-trucks').innerHTML = recentTrucks.length
      ? `<div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Number Plate</th>
                <th>Truck Name</th>
                <th>Insurance Agent</th>
                <th>Insurance Expiry</th>
                <th>Days Remaining</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${recentTrucks
                .map((t) => {
                  const ins = getExpiryInfo(t.insurance?.expiryDate);
                  const worst = getTruckWorstStatus(t);
                  return `<tr class="row-clickable" data-open-truck="${escapeHtml(t.id)}">
                    <td><span class="plate-badge">${escapeHtml(t.plate)}</span></td>
                    <td>
                      <div class="cell-primary">${escapeHtml(t.name)}</div>
                      <div class="cell-sub">${escapeHtml(t.model || t.type)}</div>
                    </td>
                    <td>
                      <div>${escapeHtml(t.insurance?.agentName || '—')}</div>
                      <div class="cell-sub tabular">${escapeHtml(t.insurance?.agentContact || '')}</div>
                    </td>
                    <td class="tabular">${escapeHtml(formatDisplayDate(t.insurance?.expiryDate))}</td>
                    <td>${renderStatusBadge(ins)}</td>
                    <td>${renderStatusBadge(worst, STATUS_META[worst.status].label)}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : renderEmptyState({
          icon: 'truck',
          title: 'No trucks added yet',
          desc: 'Add your first borewell rig or support vehicle to start tracking insurance and permits.',
          actionLabel: 'Add New Truck',
          actionAttr: 'data-action="open-add-truck"'
        });
  }

  function renderAlertRow(item) {
    const ownerTag =
      item.ownerType === 'truck'
        ? `<span class="plate-badge">${escapeHtml(item.ownerLabel)}</span>`
        : `<span class="type-tag">${escapeHtml(item.ownerLabel)}</span>`;
    const btnAttr =
      item.ownerType === 'truck'
        ? `data-quick-docs="${escapeHtml(item.ownerId)}"`
        : `data-edit-driver="${escapeHtml(item.ownerId)}"`;

    return `<div class="alert-row">
      <div class="alert-row-main">
        <div class="alert-row-title">
          ${ownerTag}
          <span>${escapeHtml(item.name)}</span>
        </div>
        <div class="alert-row-sub">
          ${item.ownerType === 'truck' ? escapeHtml(item.ownerSub) + ' · ' : 'Driver Licence · '}
          Expiry: ${escapeHtml(formatDisplayDate(item.expiryDate))}
        </div>
      </div>
      <div class="alert-row-right">
        ${renderStatusBadge(item.expiry)}
        <button type="button" class="btn btn-secondary btn-sm" ${btnAttr}>Renew</button>
      </div>
    </div>`;
  }

  function renderEmptyState({ icon, title, desc, actionLabel, actionAttr }) {
    return `<div class="empty-state">
      <div class="empty-icon"><i data-lucide="${icon}"></i></div>
      <p class="empty-title">${escapeHtml(title)}</p>
      <p class="empty-desc">${escapeHtml(desc)}</p>
      ${actionLabel ? `<div class="empty-actions"><button type="button" class="btn btn-primary btn-sm" ${actionAttr}><i data-lucide="plus"></i><span>${escapeHtml(actionLabel)}</span></button></div>` : ''}
    </div>`;
  }

  /* -------------------------------------------------------------------
     RENDER: TRUCKS / VEHICLES VIEW
     ------------------------------------------------------------------- */
  function getFilteredSortedTrucks() {
    const q = state.filters.trucksSearch.trim().toLowerCase();
    const statusFilter = state.filters.trucksStatus;
    const sortBy = state.filters.trucksSort;

    let list = getVisibleTrucks().filter((t) => {
      if (q) {
        const hay = [
          t.plate,
          t.name,
          t.model,
          t.type,
          t.insurance?.agentName,
          t.insurance?.agentContact,
          t.insurance?.company,
          t.insurance?.policyNumber
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (statusFilter !== 'all') {
        const worst = getTruckWorstStatus(t);
        const ins = getExpiryInfo(t.insurance?.expiryDate);
        if (worst.status !== statusFilter && ins.status !== statusFilter) {
          return false;
        }
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'ins-asc') {
        const da = getExpiryInfo(a.insurance?.expiryDate).daysLeft ?? 999999;
        const db = getExpiryInfo(b.insurance?.expiryDate).daysLeft ?? 999999;
        return da - db;
      }
      if (sortBy === 'recent') {
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      }
      if (sortBy === 'name-asc') {
        return (a.name || '').localeCompare(b.name || '');
      }
      if (sortBy === 'plate-asc') {
        return (a.plate || '').localeCompare(b.plate || '');
      }
      return 0;
    });

    return list;
  }

  function renderTrucksView() {
    // Sync filter controls
    $('#trucks-search').value = state.filters.trucksSearch;
    $('#trucks-status-filter').value = state.filters.trucksStatus;
    $('#trucks-sort').value = state.filters.trucksSort;
    $$('[data-truck-view]').forEach((btn) => {
      const active = btn.getAttribute('data-truck-view') === state.truckViewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const list = getFilteredSortedTrucks();
    $('#trucks-result-count').textContent = `${list.length} ${list.length === 1 ? 'vehicle' : 'vehicles'}`;
    const container = $('#trucks-list-container');

    if (state.data.trucks.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'truck',
        title: 'No trucks in your fleet yet',
        desc: 'Add your borewell rigs, compressor trucks, and support lorries to manage documents and insurance.',
        actionLabel: 'Add New Truck',
        actionAttr: 'data-action="open-add-truck"'
      });
      return;
    }

    if (list.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'search-x',
        title: 'No matching trucks',
        desc: 'Try adjusting your search query or status filter.'
      });
      return;
    }

    if (state.truckViewMode === 'cards') {
      container.innerHTML = `<div class="cards-grid">
        ${list
          .map((t) => {
            const ins = getExpiryInfo(t.insurance?.expiryDate);
            const worst = getTruckWorstStatus(t);
            const issueCount = (t.documents || []).filter((d) => {
              const s = getExpiryInfo(d.expiryDate).status;
              return s === 'expired' || s === 'urgent';
            }).length;

            return `<article class="truck-card" data-open-truck="${escapeHtml(t.id)}">
              <div class="truck-card-head">
                <div>
                  <span class="plate-badge">${escapeHtml(t.plate)}</span>
                  <h3 class="truck-card-title">${escapeHtml(t.name)}</h3>
                  <p class="cell-sub">${escapeHtml(t.model || '—')} · ${escapeHtml(t.type)}</p>
                </div>
                ${renderStatusBadge(worst, STATUS_META[worst.status].label)}
              </div>

              <div class="truck-card-meta">
                <div>
                  <span>Ins. Agent</span>
                  <strong>${escapeHtml(t.insurance?.agentName || '—')}</strong>
                </div>
                <div>
                  <span>Agent Phone</span>
                  <strong class="tabular">${escapeHtml(t.insurance?.agentContact || '—')}</strong>
                </div>
                <div>
                  <span>Ins. Expiry</span>
                  <strong class="tabular">${escapeHtml(formatDisplayDate(t.insurance?.expiryDate))}</strong>
                </div>
                <div>
                  <span>Insurance</span>
                  <strong>${escapeHtml(ins.daysText)}</strong>
                </div>
              </div>

              <div class="truck-card-foot">
                <span class="cell-sub">${issueCount > 0 ? `${issueCount} ${issueCount === 1 ? 'alert needs' : 'alerts need'} attention` : `${(t.documents || []).length} documents tracked`}</span>
                <div class="row-actions" data-stop-prop>
                  <button type="button" class="icon-btn icon-btn-bordered" data-admin-only title="Update Documents" aria-label="Update documents for ${escapeHtml(t.plate)}" data-quick-docs="${escapeHtml(t.id)}">
                    <i data-lucide="file-pen-line"></i>
                  </button>
                  <button type="button" class="icon-btn icon-btn-bordered" data-admin-only title="Edit Truck" aria-label="Edit ${escapeHtml(t.plate)}" data-edit-truck="${escapeHtml(t.id)}">
                    <i data-lucide="pencil"></i>
                  </button>
                  <button type="button" class="icon-btn icon-btn-bordered danger" data-admin-only title="Delete Truck" aria-label="Delete ${escapeHtml(t.plate)}" data-delete-truck="${escapeHtml(t.id)}">
                    <i data-lucide="trash-2"></i>
                  </button>
                </div>
              </div>
            </article>`;
          })
          .join('')}
      </div>`;
      return;
    }

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Number Plate</th>
            <th>Truck Name</th>
            <th>Insurance Agent</th>
            <th>Agent Contact</th>
            <th>Insurance Expiry</th>
            <th>Days Remaining</th>
            <th>Document Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((t) => {
              const ins = getExpiryInfo(t.insurance?.expiryDate);
              const worst = getTruckWorstStatus(t);
              const expiredOrUrgent = (t.documents || []).filter((d) => {
                const st = getExpiryInfo(d.expiryDate).status;
                return st === 'expired' || st === 'urgent';
              }).length;

              return `<tr class="row-clickable" data-open-truck="${escapeHtml(t.id)}">
                <td><span class="plate-badge">${escapeHtml(t.plate)}</span></td>
                <td>
                  <div class="cell-primary">${escapeHtml(t.name)}</div>
                  <div class="cell-sub">${escapeHtml(t.model || '—')} · ${escapeHtml(t.type)}</div>
                </td>
                <td>
                  <div>${escapeHtml(t.insurance?.agentName || '—')}</div>
                  <div class="cell-sub">${escapeHtml(t.insurance?.company || '')}</div>
                </td>
                <td class="tabular" data-stop-prop>
                  ${t.insurance?.agentContact ? `<a href="tel:${escapeHtml(safeTelHref(t.insurance.agentContact))}" class="cell-link">${escapeHtml(t.insurance.agentContact)}</a>` : '—'}
                </td>
                <td class="tabular">${escapeHtml(formatDisplayDate(t.insurance?.expiryDate))}</td>
                <td>${renderStatusBadge(ins)}</td>
                <td>
                  ${renderStatusBadge(worst, STATUS_META[worst.status].label)}
                  <div class="cell-sub">${expiredOrUrgent > 0 ? `${expiredOrUrgent} urgent/expired` : `${(t.documents || []).length} docs`}</div>
                </td>
                <td data-stop-prop>
                  <div class="row-actions">
                    <button type="button" class="icon-btn icon-btn-bordered" title="View Details" aria-label="View details for ${escapeHtml(t.plate)}" data-open-truck="${escapeHtml(t.id)}">
                      <i data-lucide="eye"></i>
                    </button>
                    <button type="button" class="icon-btn icon-btn-bordered" data-admin-only title="Edit Truck" aria-label="Edit ${escapeHtml(t.plate)}" data-edit-truck="${escapeHtml(t.id)}">
                      <i data-lucide="pencil"></i>
                    </button>
                    <button type="button" class="icon-btn icon-btn-bordered" data-admin-only title="Update Documents" aria-label="Update documents for ${escapeHtml(t.plate)}" data-quick-docs="${escapeHtml(t.id)}">
                      <i data-lucide="file-pen-line"></i>
                    </button>
                    <button type="button" class="icon-btn icon-btn-bordered danger" data-admin-only title="Delete Truck" aria-label="Delete ${escapeHtml(t.plate)}" data-delete-truck="${escapeHtml(t.id)}">
                      <i data-lucide="trash-2"></i>
                    </button>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  /* -------------------------------------------------------------------
     RENDER: TRUCK PROFILE DETAIL PAGE
     ------------------------------------------------------------------- */
  function renderTruckProfile(truckId) {
    const truck = getTruckById(truckId);
    const container = $('#truck-profile-container');
    if (!truck) {
      container.innerHTML = renderEmptyState({
        icon: 'truck',
        title: 'Truck not found',
        desc: 'This vehicle record may have been deleted.',
        actionLabel: 'Back to Trucks',
        actionAttr: 'data-nav="trucks"'
      });
      return;
    }

    const insInfo = getExpiryInfo(truck.insurance?.expiryDate);
    const worst = getTruckWorstStatus(truck);
    const assignedDrivers = state.data.drivers.filter((d) => d.assignedTruckId === truck.id);
    const unassignedOrOtherDrivers = state.data.drivers.filter((d) => d.assignedTruckId !== truck.id);

    container.innerHTML = `
      <div class="profile-top-bar">
        <button type="button" class="btn btn-secondary btn-sm" data-nav="trucks">
          <i data-lucide="arrow-left"></i>
          <span>Back to Trucks</span>
        </button>
        <div class="page-actions">
          ${isMainAdmin() ? `<button type="button" class="btn btn-secondary btn-sm" data-quick-docs="${escapeHtml(truck.id)}">
            <i data-lucide="file-pen-line"></i>
            <span>Update Documents</span>
          </button>` : ''}
          ${isMainAdmin() || getUserPerm('addVehicles') ? `<button type="button" class="btn btn-primary btn-sm" data-edit-truck="${escapeHtml(truck.id)}">
            <i data-lucide="pencil"></i>
            <span>Edit Truck</span>
          </button>` : ''}
          ${isMainAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-truck="${escapeHtml(truck.id)}">
            <i data-lucide="trash-2"></i>
            <span>Delete</span>
          </button>` : `<button type="button" class="btn btn-danger-outline btn-sm" data-request-delete-truck="${escapeHtml(truck.id)}">
            <i data-lucide="trash-2"></i>
            <span>Request Delete</span>
          </button>`}
        </div>
      </div>

      <section class="profile-hero">
        <div class="profile-hero-main">
          <div class="profile-icon-box"><img src="assets/images/dsb-brand-logo.png" alt="" class="app-icon-img" style="object-fit:contain;" width="34" height="34"></div>
          <div>
            <div class="profile-title-row">
              <h1 id="truck-profile-title" class="profile-title">${escapeHtml(truck.name)}</h1>
              <span class="plate-badge">${escapeHtml(truck.plate)}</span>
              ${renderStatusBadge(worst, `Compliance: ${STATUS_META[worst.status].label}`)}
            </div>
            <p class="profile-sub">${escapeHtml(truck.model || 'Model not specified')} · ${escapeHtml(truck.type)} · Added ${escapeHtml(formatDisplayDate(truck.createdAt))}</p>
            ${(() => {
              const attachedDocs = (truck.documents || []).filter((d) => d.attachment);
              if (attachedDocs.length === 0) return '';
              const insDoc = attachedDocs.find((d) => d.typeKey === 'insurance') || attachedDocs[0];
              const otherDocs = attachedDocs.filter((d) => d.id !== insDoc.id);
              return `<div class="profile-quick-docs">
                <button type="button" class="btn btn-primary btn-sm" data-preview-attachment="${escapeHtml(truck.id)}:${escapeHtml(insDoc.id)}">
                  <i data-lucide="file-text"></i>
                  <span>View Insurance Doc</span>
                </button>
                <a href="${escapeHtml(insDoc.attachment.dataUrl)}" download="${escapeHtml(insDoc.attachment.name)}" class="btn btn-secondary btn-sm">
                  <i data-lucide="download"></i>
                  <span>Download</span>
                </a>
                ${otherDocs.map((d) => `<button type="button" class="btn btn-secondary btn-sm" data-preview-attachment="${escapeHtml(truck.id)}:${escapeHtml(d.id)}"><i data-lucide="paperclip"></i><span>${escapeHtml(d.name || d.category)}</span></button>`).join('')}
              </div>`;
            })()}
          </div>
        </div>
        <div class="profile-hero-status">
          <span class="cell-sub" style="display:block;margin-bottom:4px;">Insurance Status</span>
          ${renderStatusBadge(insInfo)}
        </div>
      </section>

      <div class="profile-grid">
        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Vehicle Information</h2>
          </div>
          <dl class="detail-list">
            <div class="detail-item">
              <dt>Number Plate</dt>
              <dd class="tabular">${escapeHtml(truck.plate)}</dd>
            </div>
            <div class="detail-item">
              <dt>Truck Name</dt>
              <dd>${escapeHtml(truck.name)}</dd>
            </div>
            <div class="detail-item">
              <dt>Model</dt>
              <dd>${escapeHtml(truck.model || '—')}</dd>
            </div>
            <div class="detail-item">
              <dt>Vehicle Type</dt>
              <dd>${escapeHtml(truck.type)}</dd>
            </div>
            <div class="detail-item detail-span-2">
              <dt>Notes</dt>
              <dd>${escapeHtml(truck.notes || 'No additional notes recorded.')}</dd>
            </div>
          </dl>
        </article>

        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Insurance Details</h2>
            ${renderStatusBadge(insInfo)}
          </div>
          <dl class="detail-list">
            <div class="detail-item">
              <dt>Insurance Company</dt>
              <dd>${escapeHtml(truck.insurance?.company || '—')}</dd>
            </div>
            <div class="detail-item">
              <dt>Policy Number</dt>
              <dd class="tabular">${escapeHtml(truck.insurance?.policyNumber || '—')}</dd>
            </div>
            <div class="detail-item">
              <dt>Agent Name</dt>
              <dd>${escapeHtml(truck.insurance?.agentName || '—')}</dd>
            </div>
            <div class="detail-item">
              <dt>Agent Contact</dt>
              <dd class="tabular">${truck.insurance?.agentContact ? `<a href="tel:${escapeHtml(safeTelHref(truck.insurance.agentContact))}" class="cell-link">${escapeHtml(truck.insurance.agentContact)}</a>` : '—'}</dd>
            </div>
            <div class="detail-item">
              <dt>Start Date</dt>
              <dd class="tabular">${escapeHtml(formatDisplayDate(truck.insurance?.startDate))}</dd>
            </div>
            <div class="detail-item">
              <dt>Expiry Date</dt>
              <dd class="tabular">${escapeHtml(formatDisplayDate(truck.insurance?.expiryDate))}</dd>
            </div>
          </dl>
        </article>

        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Assigned Drivers (${assignedDrivers.length})</h2>
          </div>
          <div class="assigned-driver-list">
            ${assignedDrivers.length
              ? assignedDrivers
                  .map((d) => {
                    const lic = getExpiryInfo(d.licenceExpiryDate);
                    return `<div class="assigned-driver-item">
                      <div class="driver-cell">
                        <span class="avatar-sm">${escapeHtml(getInitials(d.name))}</span>
                        <div>
                          <button type="button" class="cell-link" style="background:none;border:0;padding:0;font-weight:600;" data-open-driver="${escapeHtml(d.id)}">${escapeHtml(d.name)}</button>
                          <div class="cell-sub tabular">${escapeHtml(d.phone)} · ${renderStatusBadge(lic)}</div>
                        </div>
                      </div>
                      <button type="button" class="icon-btn icon-btn-bordered danger" title="Unassign Driver" aria-label="Unassign ${escapeHtml(d.name)}" data-unassign-driver="${escapeHtml(d.id)}">
                        <i data-lucide="user-minus"></i>
                      </button>
                    </div>`;
                  })
                  .join('')
              : `<div class="empty-state empty-state-compact">
                  <p class="empty-desc">No driver currently assigned to this truck.</p>
                </div>`}
          </div>
          ${unassignedOrOtherDrivers.length
            ? `<div class="quick-assign-row">
                <select id="profile-assign-driver-select" class="form-control form-control-sm" aria-label="Select driver to assign">
                  <option value="">Assign a driver…</option>
                  ${unassignedOrOtherDrivers
                    .map(
                      (d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}${d.assignedTruckId ? ' (reassign)' : ''}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" class="btn btn-primary btn-sm" id="profile-assign-driver-btn" data-truck-id="${escapeHtml(truck.id)}">Assign</button>
              </div>`
            : ''}
        </article>
      </div>

      <article class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Vehicle Compliance Documents (${(truck.documents || []).length})</h2>
            <p class="card-subtitle">Insurance, PUC, Fitness Certificate, Road Tax, National Permit, State Permit, and custom documents.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-quick-docs="${escapeHtml(truck.id)}">
            <i data-lucide="plus"></i>
            <span>Update / Add Docs</span>
          </button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Document Name</th>
                <th>Reference / Number</th>
                <th>Issue Date</th>
                <th>Expiry Date</th>
                <th>Days Remaining</th>
                <th>Attachment</th>
              </tr>
            </thead>
            <tbody>
              ${(truck.documents || [])
                .map((doc) => {
                  const info = getExpiryInfo(doc.expiryDate);
                  return `<tr>
                    <td>
                      <div class="cell-primary">${escapeHtml(doc.name)}</div>
                      <div class="cell-sub">${escapeHtml(doc.category || 'Other Document')}</div>
                    </td>
                    <td class="tabular">${escapeHtml(doc.number || '—')}</td>
                    <td class="tabular">${escapeHtml(formatDisplayDate(doc.issueDate))}</td>
                    <td class="tabular">${escapeHtml(formatDisplayDate(doc.expiryDate))}</td>
                    <td>${renderStatusBadge(info)}</td>
                    <td>
                      ${doc.attachment
                        ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-attachment="${escapeHtml(truck.id)}:${escapeHtml(doc.id)}">
                            <i data-lucide="paperclip"></i>
                            <span>${escapeHtml(doc.attachment.name)}</span>
                          </button>`
                        : `<span class="text-muted">None</span>`}
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </article>
    `;
  }

  /* -------------------------------------------------------------------
     RENDER: DRIVERS VIEW
     ------------------------------------------------------------------- */
  function getFilteredSortedDrivers() {
    const q = state.filters.driversSearch.trim().toLowerCase();
    const statusFilter = state.filters.driversStatus;
    const assignedFilter = state.filters.driversAssigned;
    const sortBy = state.filters.driversSort;

    const list = state.data.drivers.filter((d) => {
      if (q) {
        const truck = getTruckById(d.assignedTruckId);
        const hay = [
          d.name,
          d.phone,
          d.licenceNumber,
          d.licenceType,
          d.address,
          truck?.plate,
          truck?.name
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (statusFilter !== 'all') {
        const info = getExpiryInfo(d.licenceExpiryDate);
        if (info.status !== statusFilter) return false;
      }

      if (assignedFilter === 'assigned' && !d.assignedTruckId) return false;
      if (assignedFilter === 'unassigned' && d.assignedTruckId) return false;

      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'lic-asc') {
        const da = getExpiryInfo(a.licenceExpiryDate).daysLeft ?? 999999;
        const db = getExpiryInfo(b.licenceExpiryDate).daysLeft ?? 999999;
        return da - db;
      }
      if (sortBy === 'recent') {
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      }
      if (sortBy === 'name-asc') {
        return (a.name || '').localeCompare(b.name || '');
      }
      return 0;
    });

    return list;
  }

  function renderDriversView() {
    $('#drivers-search').value = state.filters.driversSearch;
    $('#drivers-status-filter').value = state.filters.driversStatus;
    $('#drivers-assigned-filter').value = state.filters.driversAssigned;
    $('#drivers-sort').value = state.filters.driversSort;

    const list = getFilteredSortedDrivers();
    $('#drivers-result-count').textContent = `${list.length} ${list.length === 1 ? 'driver' : 'drivers'}`;
    const container = $('#drivers-list-container');

    if (state.data.drivers.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'users',
        title: 'No drivers added yet',
        desc: 'Add your fleet drivers to track licence renewals and assign them to borewell trucks.',
        actionLabel: 'Add New Driver',
        actionAttr: 'data-action="open-add-driver"'
      });
      return;
    }

    if (list.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'search-x',
        title: 'No matching drivers',
        desc: 'Try clearing or adjusting your driver filters.'
      });
      return;
    }

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Driver Name</th>
            <th>Phone Number</th>
            <th>Licence Number</th>
            <th>Licence Expiry</th>
            <th>Days Remaining</th>
            <th>Assigned Truck</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((d) => {
              const lic = getExpiryInfo(d.licenceExpiryDate);
              const truck = getTruckById(d.assignedTruckId);
              return `<tr class="row-clickable" data-open-driver="${escapeHtml(d.id)}">
                <td>
                  <div class="driver-cell">
                    <span class="avatar-sm">${escapeHtml(getInitials(d.name))}</span>
                    <div>
                      <div class="cell-primary">${escapeHtml(d.name)}</div>
                      <div class="cell-sub">${escapeHtml(d.licenceType || 'Driver')}</div>
                    </div>
                  </div>
                </td>
                <td class="tabular" data-stop-prop>
                  <a href="tel:${escapeHtml(safeTelHref(d.phone))}" class="cell-link">${escapeHtml(d.phone)}</a>
                </td>
                <td class="tabular"><span class="badge-mono">${escapeHtml(d.licenceNumber)}</span></td>
                <td class="tabular">${escapeHtml(formatDisplayDate(d.licenceExpiryDate))}</td>
                <td>${renderStatusBadge(lic)}</td>
                <td data-stop-prop>
                  ${truck
                    ? `<button type="button" class="plate-badge" style="cursor:pointer;" data-open-truck="${escapeHtml(truck.id)}" title="${escapeHtml(truck.name)}">${escapeHtml(truck.plate)}</button>`
                    : `<span class="type-tag">Unassigned</span>`}
                </td>
                <td>${renderStatusBadge(lic, STATUS_META[lic.status].label)}</td>
                <td data-stop-prop>
                  <div class="row-actions">
                    <button type="button" class="icon-btn icon-btn-bordered" title="View Profile" aria-label="View profile for ${escapeHtml(d.name)}" data-open-driver="${escapeHtml(d.id)}">
                      <i data-lucide="eye"></i>
                    </button>
                    <button type="button" class="icon-btn icon-btn-bordered" data-admin-only title="Edit Driver" aria-label="Edit ${escapeHtml(d.name)}" data-edit-driver="${escapeHtml(d.id)}">
                      <i data-lucide="pencil"></i>
                    </button>
                    <button type="button" class="icon-btn icon-btn-bordered danger" data-admin-only title="Delete Driver" aria-label="Delete ${escapeHtml(d.name)}" data-delete-driver="${escapeHtml(d.id)}">
                      <i data-lucide="trash-2"></i>
                    </button>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  /* -------------------------------------------------------------------
     RENDER: DRIVER PROFILE DETAIL PAGE
     ------------------------------------------------------------------- */
  function renderDriverProfile(driverId) {
    const driver = getDriverById(driverId);
    const container = $('#driver-profile-container');
    if (!driver) {
      container.innerHTML = renderEmptyState({
        icon: 'users',
        title: 'Driver not found',
        desc: 'This driver profile may have been deleted.',
        actionLabel: 'Back to Drivers',
        actionAttr: 'data-nav="drivers"'
      });
      return;
    }

    const lic = getExpiryInfo(driver.licenceExpiryDate);
    const assignedTruck = getTruckById(driver.assignedTruckId);

    container.innerHTML = `
      <div class="profile-top-bar">
        <button type="button" class="btn btn-secondary btn-sm" data-nav="drivers">
          <i data-lucide="arrow-left"></i>
          <span>Back to Drivers</span>
        </button>
        <div class="page-actions">
          ${isMainAdmin() || getUserPerm('addDrivers') ? `<button type="button" class="btn btn-primary btn-sm" data-edit-driver="${escapeHtml(driver.id)}">
            <i data-lucide="pencil"></i>
            <span>Edit Driver</span>
          </button>` : ''}
          ${isMainAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-driver="${escapeHtml(driver.id)}">
            <i data-lucide="trash-2"></i>
            <span>Delete</span>
          </button>` : `<button type="button" class="btn btn-danger-outline btn-sm" data-request-delete-driver="${escapeHtml(driver.id)}">
            <i data-lucide="trash-2"></i>
            <span>Request Delete</span>
          </button>`}
        </div>
      </div>

      <section class="profile-hero">
        <div class="profile-hero-main">
          <div class="profile-icon-box" style="font-size:20px;font-weight:700;">${escapeHtml(getInitials(driver.name))}</div>
          <div>
            <div class="profile-title-row">
              <h1 id="driver-profile-title" class="profile-title">${escapeHtml(driver.name)}</h1>
              <span class="type-tag">${escapeHtml(driver.licenceType || 'Driver')}</span>
              ${renderStatusBadge(lic, `Licence: ${STATUS_META[lic.status].label}`)}
            </div>
            <p class="profile-sub tabular">${escapeHtml(driver.phone)} · Added ${escapeHtml(formatDisplayDate(driver.createdAt))}</p>
          </div>
        </div>
        <div>
          <span class="cell-sub" style="display:block;text-align:right;margin-bottom:4px;">Licence Countdown</span>
          ${renderStatusBadge(lic)}
        </div>
      </section>

      <div class="profile-grid-2">
        <article class="card">
          <div class="card-header">
            <h2 class="card-title">Personal &amp; Contact Information</h2>
          </div>
          <dl class="detail-list">
            <div class="detail-item">
              <dt>Full Name</dt>
              <dd>${escapeHtml(driver.name)}</dd>
            </div>
            <div class="detail-item">
              <dt>Phone Number</dt>
              <dd class="tabular"><a href="tel:${escapeHtml(safeTelHref(driver.phone))}" class="cell-link">${escapeHtml(driver.phone)}</a></dd>
            </div>
            <div class="detail-item detail-span-2">
              <dt>Address</dt>
              <dd>${escapeHtml(driver.address || '—')}</dd>
            </div>
            <div class="detail-item detail-span-2">
              <dt>Emergency Contact</dt>
              <dd>${escapeHtml(driver.emergencyContact || '—')}</dd>
            </div>
            <div class="detail-item detail-span-2">
              <dt>Additional Notes</dt>
              <dd>${escapeHtml(driver.notes || 'No additional notes recorded.')}</dd>
            </div>
          </dl>
        </article>

        <div style="display:flex;flex-direction:column;gap:16px;">
          <article class="card">
            <div class="card-header">
              <h2 class="card-title">Driving Licence Details</h2>
              ${renderStatusBadge(lic)}
            </div>
            <dl class="detail-list">
              <div class="detail-item">
                <dt>Licence Number</dt>
                <dd class="tabular"><span class="badge-mono">${escapeHtml(driver.licenceNumber)}</span></dd>
              </div>
              <div class="detail-item">
                <dt>Licence Type</dt>
                <dd>${escapeHtml(driver.licenceType || '—')}</dd>
              </div>
              <div class="detail-item">
                <dt>Issue Date</dt>
                <dd class="tabular">${escapeHtml(formatDisplayDate(driver.licenceIssueDate))}</dd>
              </div>
              <div class="detail-item">
                <dt>Expiry Date</dt>
                <dd class="tabular">${escapeHtml(formatDisplayDate(driver.licenceExpiryDate))}</dd>
              </div>
            </dl>
          </article>

          <article class="card">
            <div class="card-header">
              <h2 class="card-title">Assigned Truck</h2>
            </div>
            <div class="card-body">
              ${assignedTruck
                ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:16px;">
                    <div>
                      <span class="plate-badge">${escapeHtml(assignedTruck.plate)}</span>
                      <div class="cell-primary" style="margin-top:8px;">${escapeHtml(assignedTruck.name)}</div>
                      <div class="cell-sub">${escapeHtml(assignedTruck.model || '')} · ${escapeHtml(assignedTruck.type)}</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" data-open-truck="${escapeHtml(assignedTruck.id)}">View Truck</button>
                  </div>`
                : `<p class="text-muted" style="margin-bottom:16px;">No truck currently assigned to this driver.</p>`}
              <div class="inline-input-group">
                <select id="driver-profile-truck-select" class="form-control form-control-sm" aria-label="Change assigned truck">
                  <option value="">Unassigned</option>
                  ${state.data.trucks
                    .map(
                      (t) => `<option value="${escapeHtml(t.id)}" ${t.id === driver.assignedTruckId ? 'selected' : ''}>${escapeHtml(t.plate)} — ${escapeHtml(t.name)}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" class="btn btn-primary btn-sm" id="driver-profile-assign-btn" data-driver-id="${escapeHtml(driver.id)}">Update</button>
              </div>
            </div>
          </article>
        </div>
      </div>
    `;
  }

  /* -------------------------------------------------------------------
     RENDER: UNIFIED DOCUMENTS VIEW
     ------------------------------------------------------------------- */
  function populateDocumentFilters() {
    const truckSel = $('#docs-truck-filter');
    truckSel.innerHTML =
      `<option value="all">All Trucks</option>` +
      state.data.trucks
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.plate)} (${escapeHtml(t.name)})</option>`)
        .join('');
    truckSel.value = state.filters.docsTruck;

    const driverSel = $('#docs-driver-filter');
    driverSel.innerHTML =
      `<option value="all">All Drivers</option>` +
      state.data.drivers
        .map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`)
        .join('');
    driverSel.value = state.filters.docsDriver;

    const allCats = [
      'Insurance',
      'PUC Certificate',
      'Fitness Certificate',
      'Road Tax',
      'National Permit',
      'State Permit',
      'Driving Licence',
      'Other Document'
    ];
    const typeSel = $('#docs-type-filter');
    typeSel.innerHTML =
      `<option value="all">All Document Types</option>` +
      allCats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    typeSel.value = state.filters.docsType;

    $('#docs-search').value = state.filters.docsSearch;
    $('#docs-status-filter').value = state.filters.docsStatus;
    $('#docs-sort').value = state.filters.docsSort;
  }

  function getFilteredSortedDocuments() {
    const q = state.filters.docsSearch.trim().toLowerCase();
    const { docsTruck, docsDriver, docsType, docsStatus, docsSort } = state.filters;

    const all = getAllUnifiedDocuments();
    const filtered = all.filter((item) => {
      if (q) {
        const hay = [item.name, item.category, item.number, item.ownerLabel, item.ownerSub]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (docsTruck !== 'all' && !(item.ownerType === 'truck' && item.ownerId === docsTruck)) {
        return false;
      }

      if (docsDriver !== 'all' && !(item.ownerType === 'driver' && item.ownerId === docsDriver)) {
        return false;
      }

      if (docsType !== 'all' && item.category !== docsType) {
        return false;
      }

      if (docsStatus !== 'all' && item.expiry.status !== docsStatus) {
        return false;
      }

      return true;
    });

    filtered.sort((a, b) => {
      if (docsSort === 'expiry-asc') {
        const da = a.expiry.daysLeft ?? 999999;
        const db = b.expiry.daysLeft ?? 999999;
        return da - db;
      }
      if (docsSort === 'expiry-desc') {
        const da = a.expiry.daysLeft ?? -999999;
        const db = b.expiry.daysLeft ?? -999999;
        return db - da;
      }
      if (docsSort === 'name-asc') {
        return (a.name || '').localeCompare(b.name || '');
      }
      if (docsSort === 'owner-asc') {
        return (a.ownerLabel || '').localeCompare(b.ownerLabel || '');
      }
      return 0;
    });

    return filtered;
  }

  function renderDocumentsView() {
    populateDocumentFilters();
    const stats = computeSummaryStats();

    // Summary Filter Chips
    const chipDefs = [
      { key: 'all', label: 'All Docs', count: stats.allDocs.length, dot: '' },
      { key: 'expired', label: 'Expired', count: stats.expiredDocs.length, dot: 'seg-expired' },
      { key: 'urgent', label: 'Urgent (1–7d)', count: stats.urgentDocs.length, dot: 'seg-urgent' },
      { key: 'warning', label: 'Expiring (8–30d)', count: stats.warningDocs.length, dot: 'seg-warning' },
      { key: 'valid', label: 'Valid (>30d)', count: stats.validDocs.length, dot: 'seg-valid' },
      { key: 'missing', label: 'No Date', count: stats.missingDocs.length, dot: 'seg-missing' }
    ];

    $('#documents-summary-chips').innerHTML = chipDefs
      .map(
        (c) => `<button type="button" class="doc-chip-card ${state.filters.docsStatus === c.key ? 'is-active' : ''}" data-doc-chip="${c.key}">
          <span class="doc-chip-label">
            ${c.dot ? `<span class="legend-dot ${c.dot}" aria-hidden="true"></span>` : ''}
            ${escapeHtml(c.label)}
          </span>
          <span class="doc-chip-value">${c.count}</span>
        </button>`
      )
      .join('');

    const hasActiveFilter =
      state.filters.docsSearch ||
      state.filters.docsTruck !== 'all' ||
      state.filters.docsDriver !== 'all' ||
      state.filters.docsType !== 'all' ||
      state.filters.docsStatus !== 'all';
    $('#docs-clear-filters-btn').hidden = !hasActiveFilter;

    const list = getFilteredSortedDocuments();
    $('#docs-result-count').textContent = `${list.length} ${list.length === 1 ? 'document' : 'documents'}`;

    const container = $('#documents-list-container');
    if (stats.allDocs.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'file-text',
        title: 'No documents tracked yet',
        desc: 'Documents appear automatically when you add trucks or drivers.'
      });
      return;
    }

    if (list.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'filter-x',
        title: 'No documents match your filters',
        desc: 'Reset filters to see all vehicle certificates and driver licences.'
      });
      return;
    }

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Document</th>
            <th>Owner</th>
            <th>Ref / Policy No.</th>
            <th>Issue Date</th>
            <th>Expiry Date</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((item) => {
              const ownerBtn =
                item.ownerType === 'truck'
                  ? `<button type="button" class="plate-badge" style="cursor:pointer;" data-open-truck="${escapeHtml(item.ownerId)}">${escapeHtml(item.ownerLabel)}</button>
                     <div class="cell-sub">${escapeHtml(item.ownerSub)}</div>`
                  : `<button type="button" class="cell-link" style="background:none;border:0;padding:0;font-weight:600;" data-open-driver="${escapeHtml(item.ownerId)}">${escapeHtml(item.ownerLabel)}</button>
                     <div class="cell-sub">Driver</div>`;

              const actionBtn =
                item.ownerType === 'truck'
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-admin-only data-quick-docs="${escapeHtml(item.ownerId)}">Update</button>`
                  : `<button type="button" class="btn btn-secondary btn-sm" data-admin-only data-edit-driver="${escapeHtml(item.ownerId)}">Edit</button>`;

              return `<tr>
                <td>
                  <div class="cell-primary">${escapeHtml(item.name)}</div>
                  <div class="cell-sub">${escapeHtml(item.category)}</div>
                </td>
                <td>${ownerBtn}</td>
                <td class="tabular">${escapeHtml(item.number || '—')}</td>
                <td class="tabular">${escapeHtml(formatDisplayDate(item.issueDate))}</td>
                <td class="tabular">${escapeHtml(formatDisplayDate(item.expiryDate))}</td>
                <td>${renderStatusBadge(item.expiry)}</td>
                <td>
                  <div class="row-actions">
                    ${item.attachment
                      ? `<button type="button" class="icon-btn icon-btn-bordered" title="Preview attachment: ${escapeHtml(item.attachment.name)}" data-preview-attachment="${escapeHtml(item.ownerId)}:${escapeHtml(item.docId)}">
                          <i data-lucide="paperclip"></i>
                        </button>`
                      : ''}
                    ${actionBtn}
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  /* -------------------------------------------------------------------
     RENDER: SETTINGS VIEW
     ------------------------------------------------------------------- */
  function renderSettingsView() {
    const raw = localStorage.getItem(STORAGE_KEYS.DATA) || '';
    const kb = (new Blob([raw]).size / 1024).toFixed(1);
    $('#storage-usage-text').textContent = `Currently using ${kb} KB of LocalStorage in this browser.`;
    $('#storage-counts-text').textContent = `${state.data.trucks.length} trucks · ${state.data.drivers.length} drivers`;
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(theme, false);
  }

  /* -------------------------------------------------------------------
     GLOBAL SEARCH DROPDOWN
     ------------------------------------------------------------------- */
  function handleGlobalSearch(query) {
    const dropdown = $('#global-search-results');
    const q = query.trim().toLowerCase();
    if (!q) {
      dropdown.hidden = true;
      dropdown.innerHTML = '';
      return;
    }

    const truckMatches = state.data.trucks.filter((t) =>
      [t.plate, t.name, t.model, t.insurance?.agentName, t.insurance?.agentContact, t.insurance?.company]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );

    const driverMatches = state.data.drivers.filter((d) =>
      [d.name, d.phone, d.licenceNumber, d.address].join(' ').toLowerCase().includes(q)
    );

    const docMatches = getAllUnifiedDocuments().filter((doc) =>
      [doc.name, doc.category, doc.number].join(' ').toLowerCase().includes(q)
    );

    const parts = [];

    if (truckMatches.length) {
      parts.push(`<div class="search-group-label">Trucks (${truckMatches.length})</div>`);
      truckMatches.slice(0, 5).forEach((t) => {
        parts.push(`<button type="button" class="search-result-item" data-search-truck="${escapeHtml(t.id)}">
          <span class="search-result-icon"><i data-lucide="truck"></i></span>
          <span class="search-result-meta">
            <span class="search-result-title">${escapeHtml(t.plate)} — ${escapeHtml(t.name)}</span>
            <span class="search-result-sub">Agent: ${escapeHtml(t.insurance?.agentName || '—')} · ${escapeHtml(t.type)}</span>
          </span>
        </button>`);
      });
    }

    if (driverMatches.length) {
      parts.push(`<div class="search-group-label">Drivers (${driverMatches.length})</div>`);
      driverMatches.slice(0, 5).forEach((d) => {
        parts.push(`<button type="button" class="search-result-item" data-search-driver="${escapeHtml(d.id)}">
          <span class="search-result-icon"><i data-lucide="user"></i></span>
          <span class="search-result-meta">
            <span class="search-result-title">${escapeHtml(d.name)}</span>
            <span class="search-result-sub">${escapeHtml(d.phone)} · ${escapeHtml(d.licenceNumber)}</span>
          </span>
        </button>`);
      });
    }

    if (docMatches.length) {
      parts.push(`<div class="search-group-label">Documents (${docMatches.length})</div>`);
      docMatches.slice(0, 5).forEach((doc) => {
        const attr =
          doc.ownerType === 'truck'
            ? `data-search-truck="${escapeHtml(doc.ownerId)}"`
            : `data-search-driver="${escapeHtml(doc.ownerId)}"`;
        parts.push(`<button type="button" class="search-result-item" ${attr}>
          <span class="search-result-icon"><i data-lucide="file-text"></i></span>
          <span class="search-result-meta">
            <span class="search-result-title">${escapeHtml(doc.name)}</span>
            <span class="search-result-sub">${escapeHtml(doc.ownerLabel)} · ${escapeHtml(doc.expiry.badgeText)}</span>
          </span>
        </button>`);
      });
    }

    if (!parts.length) {
      dropdown.innerHTML = `<div class="search-empty">No results found for “${escapeHtml(query)}”.</div>`;
    } else {
      dropdown.innerHTML = parts.join('');
    }
    dropdown.hidden = false;
    refreshIcons();
  }

  /* -------------------------------------------------------------------
     TRUCK MODAL (ADD / EDIT) & DOCUMENT EDITOR
     ------------------------------------------------------------------- */
  function setTruckModalTab(tabKey) {
    state.activeTruckModalTab = tabKey;
    $$('[data-truck-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-truck-tab') === tabKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    $$('[data-truck-panel]').forEach((panel) => {
      const active = panel.getAttribute('data-truck-panel') === tabKey;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });

    const order = ['info', 'insurance', 'documents'];
    const idx = order.indexOf(tabKey);
    $('#truck-prev-tab-btn').hidden = idx === 0;
    $('#truck-next-tab-btn').hidden = idx === order.length - 1;
  }

  function renderDocEditorList(containerId, docsArray, scopePrefix) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = docsArray
      .map((doc, idx) => {
        const expiryInfo = getExpiryInfo(doc.expiryDate);
        const isInsurance = doc.typeKey === 'insurance';
        const lockedName = !doc.isCustom;

        return `<div class="doc-editor-card" data-doc-idx="${idx}">
          <div class="doc-editor-head">
            <div class="doc-editor-title">
              <i data-lucide="${isInsurance ? 'shield-check' : 'file-text'}"></i>
              <span>${escapeHtml(doc.isCustom ? doc.name || 'Other Document' : doc.name)}</span>
              ${isInsurance ? `<span class="type-tag">Synced with Insurance</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span data-live-badge="${scopePrefix}-${idx}">${renderStatusBadge(expiryInfo)}</span>
              ${doc.isCustom
                ? `<button type="button" class="icon-btn icon-btn-bordered danger" title="Remove document" aria-label="Remove custom document" data-remove-doc="${scopePrefix}:${idx}">
                    <i data-lucide="trash-2"></i>
                  </button>`
                : ''}
            </div>
          </div>

          <div class="doc-editor-grid">
            <div class="form-group">
              <label for="${scopePrefix}-name-${idx}">Document Name</label>
              <input type="text" id="${scopePrefix}-name-${idx}" class="form-control form-control-sm" value="${escapeHtml(doc.name)}" ${lockedName ? 'readonly' : ''} data-doc-field="${scopePrefix}:${idx}:name" placeholder="Document name">
            </div>
            <div class="form-group">
              <label for="${scopePrefix}-num-${idx}">Number / Ref</label>
              <input type="text" id="${scopePrefix}-num-${idx}" class="form-control form-control-sm" value="${escapeHtml(doc.number || '')}" data-doc-field="${scopePrefix}:${idx}:number" placeholder="Optional">
            </div>
            <div class="form-group">
              <label for="${scopePrefix}-issue-${idx}">Issue Date</label>
              <input type="date" id="${scopePrefix}-issue-${idx}" class="form-control form-control-sm" value="${escapeHtml(doc.issueDate || '')}" data-doc-field="${scopePrefix}:${idx}:issueDate">
            </div>
            <div class="form-group">
              <label for="${scopePrefix}-exp-${idx}">Expiry Date</label>
              <input type="date" id="${scopePrefix}-exp-${idx}" class="form-control form-control-sm" value="${escapeHtml(doc.expiryDate || '')}" data-doc-field="${scopePrefix}:${idx}:expiryDate">
            </div>
          </div>

          <div class="doc-editor-attachment">
            ${doc.attachment
              ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="attachment-chip"><i data-lucide="paperclip"></i><span>${escapeHtml(doc.attachment.name)}</span> <span class="text-muted">(${escapeHtml(formatFileSize(doc.attachment.size))})</span></span>
                  <button type="button" class="btn btn-ghost btn-sm" data-clear-attachment="${scopePrefix}:${idx}">Remove file</button>
                </div>`
              : `<span class="cell-sub">No file attached (optional PDF / JPG / PNG, max 300 KB)</span>`}
            <label class="btn btn-secondary btn-sm file-btn-label" for="${scopePrefix}-file-${idx}">
              <i data-lucide="upload"></i>
              <span>${doc.attachment ? 'Replace File' : 'Attach File'}</span>
              <input type="file" id="${scopePrefix}-file-${idx}" accept=".pdf,.png,.jpg,.jpeg,.webp,image/*,application/pdf" data-doc-file="${scopePrefix}:${idx}" hidden>
            </label>
          </div>
        </div>`;
      })
      .join('');

    refreshIcons();
  }

  function updateTruckInsLiveHint() {
    const val = $('#truck-ins-expiry').value;
    $('#truck-ins-live-status').innerHTML = val ? renderStatusBadge(getExpiryInfo(val)) : '';
  }

  function updateDriverLicLiveHint() {
    const val = $('#driver-licence-expiry').value;
    $('#driver-lic-live-status').innerHTML = val ? renderStatusBadge(getExpiryInfo(val)) : '';
  }

  function openTruckModal(truckId = null) {
    const form = $('#truck-form');
    form.reset();
    $('#truck-form-error').hidden = true;
    populateCompanySelects();

    if (truckId) {
      const truck = getTruckById(truckId);
      if (!truck) return;
      $('#truck-modal-title').textContent = `Edit Truck — ${truck.plate}`;
      $('#truck-save-btn').innerHTML = `<i data-lucide="check"></i><span>Save Changes</span>`;
      $('#truck-id').value = truck.id;
      $('#truck-plate').value = truck.plate || '';
      $('#truck-name').value = truck.name || '';
      $('#truck-model').value = truck.model || '';
      $('#truck-type').value = truck.type || 'Borewell Rig Truck';
      if ($('#truck-company')) $('#truck-company').value = truck.companyId || 'comp_dsb';
      $('#truck-notes').value = truck.notes || '';

      $('#truck-ins-company').value = truck.insurance?.company || '';
      $('#truck-ins-policy').value = truck.insurance?.policyNumber || '';
      $('#truck-ins-agent').value = truck.insurance?.agentName || '';
      $('#truck-ins-contact').value = truck.insurance?.agentContact || '';
      $('#truck-ins-start').value = truck.insurance?.startDate || '';
      $('#truck-ins-expiry').value = truck.insurance?.expiryDate || '';

      state.tempTruckDocs = clone(truck.documents || createStandardDocs());
      // Guarantee all 6 standard categories exist
      STANDARD_DOC_TYPES.forEach((def) => {
        if (!state.tempTruckDocs.some((d) => d.typeKey === def.key)) {
          state.tempTruckDocs.push({
            id: uid('doc'),
            typeKey: def.key,
            category: def.category,
            name: def.label,
            number: '',
            issueDate: '',
            expiryDate: '',
            attachment: null,
            isCustom: false
          });
        }
      });
    } else {
      $('#truck-modal-title').textContent = 'Add New Truck';
      $('#truck-save-btn').innerHTML = `<i data-lucide="check"></i><span>Save Truck</span>`;
      $('#truck-id').value = '';
      if ($('#truck-company')) {
        const pre = state.selectedCompanyId && state.selectedCompanyId !== 'all' ? state.selectedCompanyId : '';
        $('#truck-company').value = pre;
      }
      state.tempTruckDocs = createStandardDocs();
    }

    updateTruckInsLiveHint();
    renderDocEditorList('truck-documents-form-list', state.tempTruckDocs, 'tdoc');
    setTruckModalTab('info');
    openModal('truck-modal');
  }

  function handleTruckFormSubmit(e) {
    e.preventDefault();
    const errBox = $('#truck-form-error');
    const errText = $('#truck-form-error-text');
    errBox.hidden = true;

    const id = $('#truck-id').value;
    const plate = $('#truck-plate').value.trim().toUpperCase();
    const name = $('#truck-name').value.trim();
    const selectedComp = isMainAdmin()
      ? ($('#truck-company')?.value || '').trim()
      : ((state.auth && state.auth.companyId) || 'comp_dsb');

    if (isMainAdmin() && !selectedComp) {
      setTruckModalTab('info');
      errText.textContent = 'Please select the Company for this vehicle.';
      errBox.hidden = false;
      return;
    }

    if (!plate || !name) {
      setTruckModalTab('info');
      errText.textContent = 'Registration Number Plate and Truck Name are required.';
      errBox.hidden = false;
      return;
    }

    const duplicate = state.data.trucks.find(
      (t) => t.plate.toUpperCase() === plate && t.id !== id
    );
    if (duplicate) {
      setTruckModalTab('info');
      errText.textContent = `A truck with registration plate "${plate}" already exists.`;
      errBox.hidden = false;
      return;
    }

    const insurance = {
      company: $('#truck-ins-company').value.trim(),
      policyNumber: $('#truck-ins-policy').value.trim(),
      agentName: $('#truck-ins-agent').value.trim(),
      agentContact: $('#truck-ins-contact').value.trim(),
      startDate: $('#truck-ins-start').value,
      expiryDate: $('#truck-ins-expiry').value
    };

    const docs = clone(state.tempTruckDocs).map((d) => ({
      ...d,
      name: (d.name || d.category || 'Other Document').trim()
    }));

    const payload = {
      id: id || uid('trk'),
      companyId: selectedComp || (id ? getTruckById(id)?.companyId : null) || 'comp_dsb',
      plate,
      name,
      model: $('#truck-model').value.trim(),
      type: $('#truck-type').value,
      notes: $('#truck-notes').value.trim(),
      createdAt: id ? getTruckById(id)?.createdAt || offsetDateISO(0) : offsetDateISO(0),
      insurance,
      documents: docs
    };

    syncInsuranceBetweenFieldsAndDocs(payload);

    if (id) {
      const idx = state.data.trucks.findIndex((t) => t.id === id);
      if (idx !== -1) state.data.trucks[idx] = payload;
    } else {
      state.data.trucks.unshift(payload);
    }

    if (isMainAdmin()) {
      if (saveData()) {
        sendArchiveLog({
          entityType: id ? 'edited_vehicle' : 'added_vehicle',
          companyId: payload.companyId,
          companyName: getCompanyById(payload.companyId).name,
          label: `${plate} (${name})`,
          details: `${id ? 'Edited' : 'Added'} ${payload.type}`
        });
        showToast(id ? `Updated truck ${plate}.` : `Added truck ${plate}.`);
        closeModal('truck-modal');
        renderCurrentView();
      }
    } else {
      saveCompanyItemToCloud('vehicle', payload).then((ok) => {
        if (ok) {
          showToast(id ? `Updated truck ${plate}.` : `Added truck ${plate}.`);
          closeModal('truck-modal');
          renderCurrentView();
        }
      });
    }
  }

  async function saveCompanyItemToCloud(itemType, item) {
    if (!state.auth || !state.auth.token) return false;
    try {
      const res = await fetch('/api/fleet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${state.auth.token}`
        },
        body: JSON.stringify({ action: 'saveCompanyFleetItem', itemType, item })
      });
      const payload = await res.json();
      if (res.ok) {
        if (payload.updatedAt) state.cloudUpdatedAt = payload.updatedAt;
        return true;
      }
      showToast((payload && payload.error) || 'Could not save to server.', 'error');
      return false;
    } catch (err) {
      console.warn('Scoped save failed:', err);
      showToast('Offline: could not save to server.', 'error');
      return false;
    }
  }

  /* Quick Update Documents Modal */
  function openQuickDocsModal(truckId) {
    const truck = getTruckById(truckId);
    if (!truck) return;
    $('#quick-docs-truck-id').value = truck.id;
    $('#quick-docs-subtitle').textContent = `${truck.plate} — ${truck.name}`;
    state.tempQuickDocs = clone(truck.documents || createStandardDocs());
    renderDocEditorList('quick-docs-list', state.tempQuickDocs, 'qdoc');
    openModal('quick-docs-modal');
  }

  function handleQuickDocsSubmit(e) {
    e.preventDefault();
    const truckId = $('#quick-docs-truck-id').value;
    const truck = getTruckById(truckId);
    if (!truck) return;

    truck.documents = clone(state.tempQuickDocs).map((d) => ({
      ...d,
      name: (d.name || d.category || 'Other Document').trim()
    }));

    // Sync Insurance document changes back to truck.insurance summary
    const insDoc = truck.documents.find((d) => d.typeKey === 'insurance');
    if (insDoc) {
      truck.insurance = truck.insurance || {};
      truck.insurance.policyNumber = insDoc.number || truck.insurance.policyNumber || '';
      truck.insurance.startDate = insDoc.issueDate || truck.insurance.startDate || '';
      truck.insurance.expiryDate = insDoc.expiryDate || '';
    }

    if (saveData()) {
      closeModal('quick-docs-modal');
      renderCurrentView();
      showToast(`Documents updated for ${truck.plate}.`);
    }
  }

  let moveCategoryTruckId = null;

  function openMoveCategoryModal(truckId) {
    if (!isAdmin()) return;
    const truck = getTruckById(truckId);
    if (!truck) return;
    moveCategoryTruckId = truckId;
    $('#move-cat-subtitle').textContent = `${truck.plate} · ${truck.name} (Currently: ${truck.type || 'Vehicle'})`;
    const currentCat = getVehicleCategory(truck.type).key;
    $$('#move-category-options [data-move-cat]').forEach((btn) => {
      const targetCat = getVehicleCategory(btn.getAttribute('data-move-cat')).key;
      btn.classList.toggle('is-current', targetCat === currentCat);
    });
    openModal('move-category-modal');
  }

  async function sendArchiveLog(entry) {
    if (!state.auth || !state.auth.token) return;
    try {
      const res = await fetch('/api/fleet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${state.auth.token}`
        },
        body: JSON.stringify({ action: 'logArchive', entry })
      });
      if (res.ok) {
        const payload = await res.json();
        if (Array.isArray(payload.archiveLogs)) {
          state.archiveLogs = payload.archiveLogs;
          if (state.currentView === 'admin-access') renderAdminArchived();
        }
      }
    } catch {}
  }

  function deleteTruck(truckId) {
    const truck = getTruckById(truckId);
    if (!truck) return;

    openConfirm({
      title: `Delete ${truck.plate}?`,
      message: `This will permanently remove "${truck.name}" and all its associated documents. Any assigned drivers will be set to unassigned.`,
      confirmText: 'Delete Truck',
      isDanger: true,
      onConfirm: () => {
        const compName = getCompanyById(truck.companyId || 'comp_dsb').name;
        state.data.trucks = state.data.trucks.filter((t) => t.id !== truckId);
        state.data.drivers.forEach((d) => {
          if (d.assignedTruckId === truckId) d.assignedTruckId = '';
        });
        saveData();
        sendArchiveLog({
          entityType: 'vehicle',
          companyId: truck.companyId || 'comp_dsb',
          companyName: compName,
          label: `${truck.plate} (${truck.name})`,
          details: `Deleted ${truck.type || 'Vehicle'} and ${(truck.documents || []).length} documents`
        });
        showToast(`Deleted truck ${truck.plate}.`, 'info');
        if (state.currentView === 'truck-profile' && state.selectedTruckId === truckId) {
          navigateTo('trucks');
        } else {
          renderCurrentView();
        }
      }
    });
  }

  /* -------------------------------------------------------------------
     DRIVER MODAL (ADD / EDIT)
     ------------------------------------------------------------------- */
  function openDriverModal(driverId = null) {
    const form = $('#driver-form');
    form.reset();
    $('#driver-form-error').hidden = true;

    // Populate Assigned Truck dropdown
    const truckSel = $('#driver-truck');
    truckSel.innerHTML =
      `<option value="">Unassigned</option>` +
      state.data.trucks
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.plate)} — ${escapeHtml(t.name)}</option>`)
        .join('');

    if (driverId) {
      const driver = getDriverById(driverId);
      if (!driver) return;
      $('#driver-modal-title').textContent = `Edit Driver — ${driver.name}`;
      $('#driver-save-btn').innerHTML = `<i data-lucide="check"></i><span>Save Changes</span>`;
      $('#driver-id').value = driver.id;
      $('#driver-name').value = driver.name || '';
      $('#driver-phone').value = driver.phone || '';
      $('#driver-licence-no').value = driver.licenceNumber || '';
      $('#driver-licence-type').value = driver.licenceType || 'HMV / Transport';
      $('#driver-licence-issue').value = driver.licenceIssueDate || '';
      $('#driver-licence-expiry').value = driver.licenceExpiryDate || '';
      $('#driver-truck').value = driver.assignedTruckId || '';
      $('#driver-emergency').value = driver.emergencyContact || '';
      $('#driver-address').value = driver.address || '';
      $('#driver-notes').value = driver.notes || '';
    } else {
      $('#driver-modal-title').textContent = 'Add New Driver';
      $('#driver-save-btn').innerHTML = `<i data-lucide="check"></i><span>Save Driver</span>`;
      $('#driver-id').value = '';
    }

    updateDriverLicLiveHint();
    openModal('driver-modal');
  }

  function handleDriverFormSubmit(e) {
    e.preventDefault();
    const errBox = $('#driver-form-error');
    const errText = $('#driver-form-error-text');
    errBox.hidden = true;

    const id = $('#driver-id').value;
    const name = $('#driver-name').value.trim();
    const phone = $('#driver-phone').value.trim();
    const licenceNumber = $('#driver-licence-no').value.trim().toUpperCase();

    if (!name || !phone || !licenceNumber) {
      errText.textContent = 'Driver Full Name, Phone Number, and Driving Licence Number are required.';
      errBox.hidden = false;
      return;
    }

    const payload = {
      id: id || uid('drv'),
      companyId: (id ? getDriverById(id)?.companyId : null) || (isMainAdmin() && state.selectedCompanyId !== 'all' ? state.selectedCompanyId : null) || (state.auth && state.auth.companyId) || 'comp_dsb',
      name,
      phone,
      licenceNumber,
      licenceType: $('#driver-licence-type').value,
      licenceIssueDate: $('#driver-licence-issue').value,
      licenceExpiryDate: $('#driver-licence-expiry').value,
      assignedTruckId: $('#driver-truck').value,
      emergencyContact: $('#driver-emergency').value.trim(),
      address: $('#driver-address').value.trim(),
      notes: $('#driver-notes').value.trim(),
      createdAt: id ? getDriverById(id)?.createdAt || offsetDateISO(0) : offsetDateISO(0)
    };

    if (id) {
      const idx = state.data.drivers.findIndex((d) => d.id === id);
      if (idx !== -1) state.data.drivers[idx] = payload;
    } else {
      state.data.drivers.unshift(payload);
    }

    if (isMainAdmin()) {
      if (saveData()) {
        sendArchiveLog({
          entityType: id ? 'edited_driver' : 'added_driver',
          companyId: payload.companyId,
          companyName: getCompanyById(payload.companyId).name,
          label: name,
          details: `${id ? 'Edited' : 'Added'} driver (${licenceNumber})`
        });
        showToast(id ? `Updated driver ${name}.` : `Added driver ${name}.`);
        closeModal('driver-modal');
        renderCurrentView();
      }
    } else {
      saveCompanyItemToCloud('driver', payload).then((ok) => {
        if (ok) {
          showToast(id ? `Updated driver ${name}.` : `Added driver ${name}.`);
          closeModal('driver-modal');
          renderCurrentView();
        }
      });
    }
  }

  function deleteDriver(driverId) {
    const driver = getDriverById(driverId);
    if (!driver) return;

    openConfirm({
      title: `Delete ${driver.name}?`,
      message: 'This will permanently remove the driver profile and driving licence record from the system.',
      confirmText: 'Delete Driver',
      isDanger: true,
      onConfirm: () => {
        state.data.drivers = state.data.drivers.filter((d) => d.id !== driverId);
        saveData();
        sendArchiveLog({
          entityType: 'driver',
          companyId: driver.companyId || 'comp_dsb',
          companyName: getCompanyById(driver.companyId || 'comp_dsb').name,
          label: driver.name,
          details: `Deleted driver (${driver.licenceNumber || 'No licence no.'})`
        });
        showToast(`Deleted driver ${driver.name}.`, 'info');
        if (state.currentView === 'driver-profile' && state.selectedDriverId === driverId) {
          navigateTo('drivers');
        } else {
          renderCurrentView();
        }
      }
    });
  }

  /* -------------------------------------------------------------------
     ATTACHMENT PREVIEW
     ------------------------------------------------------------------- */
  function openAttachmentPreview(truckId, docId) {
    const truck = getTruckById(truckId);
    if (!truck) return;
    const doc = (truck.documents || []).find((d) => d.id === docId);
    if (!doc || !doc.attachment) return;

    const att = doc.attachment;
    $('#preview-modal-title').textContent = doc.name;
    $('#preview-modal-subtitle').textContent = `${truck.plate} · ${att.name} (${formatFileSize(att.size)})`;

    const link = $('#preview-download-link');
    link.href = att.dataUrl;
    link.download = att.name;

    const body = $('#preview-modal-body');
    if ((att.type || '').startsWith('image/')) {
      body.innerHTML = `<img src="${escapeHtml(att.dataUrl)}" alt="${escapeHtml(att.name)}">`;
    } else if (att.type === 'application/pdf') {
      body.innerHTML = `<iframe src="${escapeHtml(att.dataUrl)}" title="${escapeHtml(att.name)}"></iframe>`;
    } else {
      body.innerHTML = `<div class="empty-state">
        <div class="empty-icon"><i data-lucide="file"></i></div>
        <p class="empty-title">${escapeHtml(att.name)}</p>
        <p class="empty-desc">Preview is not available for this file type. Click Download to view it.</p>
      </div>`;
    }

    openModal('preview-modal');
  }

  /* -------------------------------------------------------------------
     EXPORT & IMPORT (JSON / CSV)
     ------------------------------------------------------------------- */
  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function csvEscape(val) {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportJSONBackup() {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'DSB Borewells Fleet Management System',
      version: 1,
      data: state.data
    };
    const dateStamp = toISODateLocal(getTodayLocal());
    downloadBlob(JSON.stringify(payload, null, 2), `dsb-borewells-backup-${dateStamp}.json`, 'application/json');
    showToast('JSON backup downloaded.');
  }

  function exportTrucksCSV() {
    const headers = [
      'Number Plate',
      'Truck Name',
      'Model',
      'Vehicle Type',
      'Insurance Company',
      'Policy Number',
      'Agent Name',
      'Agent Contact',
      'Insurance Start',
      'Insurance Expiry',
      'Days Remaining',
      'Overall Status',
      'Notes'
    ];
    const rows = state.data.trucks.map((t) => {
      const ins = getExpiryInfo(t.insurance?.expiryDate);
      const worst = getTruckWorstStatus(t);
      return [
        t.plate,
        t.name,
        t.model,
        t.type,
        t.insurance?.company,
        t.insurance?.policyNumber,
        t.insurance?.agentName,
        t.insurance?.agentContact,
        t.insurance?.startDate,
        t.insurance?.expiryDate,
        ins.daysLeft ?? '',
        STATUS_META[worst.status].label,
        t.notes
      ]
        .map(csvEscape)
        .join(',');
    });
    const dateStamp = toISODateLocal(getTodayLocal());
    downloadBlob([headers.join(','), ...rows].join('\r\n'), `dsb-trucks-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    showToast('Trucks CSV exported.');
  }

  function exportDriversCSV() {
    const headers = [
      'Driver Name',
      'Phone',
      'Licence Number',
      'Licence Type',
      'Issue Date',
      'Expiry Date',
      'Days Remaining',
      'Licence Status',
      'Assigned Truck',
      'Emergency Contact',
      'Address',
      'Notes'
    ];
    const rows = state.data.drivers.map((d) => {
      const lic = getExpiryInfo(d.licenceExpiryDate);
      const truck = getTruckById(d.assignedTruckId);
      return [
        d.name,
        d.phone,
        d.licenceNumber,
        d.licenceType,
        d.licenceIssueDate,
        d.licenceExpiryDate,
        lic.daysLeft ?? '',
        STATUS_META[lic.status].label,
        truck ? `${truck.plate} (${truck.name})` : 'Unassigned',
        d.emergencyContact,
        d.address,
        d.notes
      ]
        .map(csvEscape)
        .join(',');
    });
    const dateStamp = toISODateLocal(getTodayLocal());
    downloadBlob([headers.join(','), ...rows].join('\r\n'), `dsb-drivers-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    showToast('Drivers CSV exported.');
  }

  function exportDocumentsCSV(items, filenamePrefix = 'dsb-documents') {
    const headers = [
      'Document Name',
      'Category',
      'Owner Type',
      'Owner',
      'Reference Number',
      'Issue Date',
      'Expiry Date',
      'Days Remaining',
      'Status'
    ];
    const rows = items.map((item) =>
      [
        item.name,
        item.category,
        item.ownerType,
        item.ownerLabel,
        item.number,
        item.issueDate,
        item.expiryDate,
        item.expiry.daysLeft ?? '',
        STATUS_META[item.expiry.status].label
      ]
        .map(csvEscape)
        .join(',')
    );
    const dateStamp = toISODateLocal(getTodayLocal());
    downloadBlob([headers.join(','), ...rows].join('\r\n'), `${filenamePrefix}-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    showToast('Documents CSV exported.');
  }

  function handleJSONImport(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const candidate = parsed?.data && Array.isArray(parsed.data.trucks) ? parsed.data : parsed;
        if (!candidate || !Array.isArray(candidate.trucks) || !Array.isArray(candidate.drivers)) {
          throw new Error('Invalid backup structure.');
        }

        openConfirm({
          title: 'Restore Backup Data?',
          message: `This will replace current records with ${candidate.trucks.length} truck(s) and ${candidate.drivers.length} driver(s) from "${file.name}".`,
          confirmText: 'Restore Backup',
          isDanger: false,
          onConfirm: () => {
            state.data = {
              companyName: candidate.companyName || 'DSB BOREWELLS',
              trucks: candidate.trucks,
              drivers: candidate.drivers
            };
            saveData();
            renderCurrentView();
            showToast('Backup restored successfully.');
          }
        });
      } catch (err) {
        showToast('Invalid JSON backup file. Please select a valid export.', 'error');
      }
    };
    reader.readAsText(file);
  }

  /* -------------------------------------------------------------------
     LOGIN & LOGOUT FLOW
     ------------------------------------------------------------------- */
  function renderPortalCompanies() {
    const stage = $('#portal-admin-companies-stage');
    const selectedBar = $('#portal-company-selected-bar');
    const cardsGrid = $('#portal-cards-grid');
    if (!stage || !selectedBar || !cardsGrid) return;

    const usersSection = $('#portal-company-users-section');
    if (!isMainAdmin()) {
      stage.hidden = true;
      selectedBar.hidden = true;
      cardsGrid.hidden = false;
      if (usersSection) usersSection.hidden = true;
      return;
    }

    const companies = (state.data.companies && state.data.companies.length > 0)
      ? state.data.companies
      : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB', disabled: false }];

    if (state.portalCompanyId && !companies.some((c) => c.id === state.portalCompanyId)) {
      state.portalCompanyId = null;
    }

    if (state.portalCompanyId) {
      stage.hidden = true;
      selectedBar.hidden = false;
      cardsGrid.hidden = false;
      const selComp = getCompanyById(state.portalCompanyId);
      if ($('#portal-selected-company-name')) {
        $('#portal-selected-company-name').textContent = selComp.name;
      }
      if (usersSection) {
        usersSection.hidden = false;
        if ($('#portal-users-company-name')) $('#portal-users-company-name').textContent = selComp.name;
        const companyUsers = (state.accounts || []).filter(
          (a) => a.role !== 'admin' && (a.companyId || 'comp_dsb') === state.portalCompanyId
        );
        if ($('#portal-company-users-count')) {
          $('#portal-company-users-count').textContent = `${companyUsers.length} ${companyUsers.length === 1 ? 'User' : 'Users'}`;
        }
        const uContainer = $('#portal-company-users-container');
        if (uContainer) {
          uContainer.innerHTML = companyUsers.length
            ? buildUsersTableHtml(companyUsers, 'portal')
            : `<div class="cell-sub" style="padding:16px 24px;">No users assigned to ${escapeHtml(selComp.name)} yet. Click "Add User" to create one.</div>`;
        }
      }
      return;
    }

    if (usersSection) usersSection.hidden = true;

    stage.hidden = false;
    selectedBar.hidden = true;
    cardsGrid.hidden = true;
    if ($('#portal-companies-count')) {
      $('#portal-companies-count').textContent = String(companies.length);
    }

    const grid = $('#portal-companies-grid');
    if (!grid) return;
    const trucks = state.data.trucks || [];
    const accounts = state.accounts || [];

    grid.innerHTML = companies
      .map((c) => {
        const isDisabled = Boolean(c.disabled);
        const companyUsers = accounts.filter((a) => a.role !== 'admin' && (a.companyId || 'comp_dsb') === c.id);
        const vCount = trucks.filter((t) => (t.companyId || 'comp_dsb') === c.id).length;
        const uCount = companyUsers.length;
        const statusBadge = isDisabled
          ? `<span class="status-badge status-expired"><span class="status-dot"></span>Disabled</span>`
          : `<span class="status-badge status-valid"><span class="status-dot"></span>Active</span>`;
        const userPills = companyUsers.length
          ? `<div class="company-users-pills">${companyUsers.map((u) => `<span class="company-badge">${escapeHtml(u.userId)}${u.role === 'subadmin' ? ' · Owner' : ''}</span>`).join('')}</div>`
          : '';
        const delBtn = c.id !== 'comp_dsb'
          ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-company="${escapeHtml(c.id)}">Delete</button>`
          : '';
        return `<article class="company-hub-card ${isDisabled ? 'is-disabled' : ''}" data-portal-company="${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(c.name)}">
          <div>
            <div class="company-hub-top">
              <div>
                <h2 class="company-hub-name">${escapeHtml(c.name)}</h2>
                <span class="company-badge" style="margin-top:4px;">${escapeHtml(c.code || 'CMP')}</span>
              </div>
              ${statusBadge}
            </div>
            <div class="company-hub-meta" style="margin-top:12px;">
              <span><i data-lucide="truck" style="width:14px;height:14px;vertical-align:-2px;"></i> ${vCount} ${vCount === 1 ? 'Vehicle' : 'Vehicles'}</span>
              <span><i data-lucide="users" style="width:14px;height:14px;vertical-align:-2px;"></i> ${uCount} ${uCount === 1 ? 'User' : 'Users'}</span>
            </div>
            ${userPills}
          </div>
          <div class="company-hub-actions">
            <span class="btn btn-secondary btn-sm">Open Company →</span>
            ${delBtn}
          </div>
        </article>`;
      })
      .join('');
  }

  function showPortalView(fromPopState = false) {
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    const botRoot = $('#help-bot-root');
    if (botRoot) botRoot.hidden = false;
    applyRoleUI();
    syncBranding();
    navigateTo('portal', { isBack: true, fromPopState });
    startLiveSync();
    if (!fromPopState && window.history && window.history.replaceState) {
      window.history.replaceState({ dsbScreen: 'portal' }, '');
    }
  }

  function openDocumentsConsole(fromPopState = false, viewOverride = null) {
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    const botRoot = $('#help-bot-root');
    if (botRoot) botRoot.hidden = false;
    state.viewHistory = [];
    applyRoleUI();
    syncBranding();
    const initialView = viewOverride || (isMainAdmin() && !state.portalCompanyId ? 'companies' : 'dashboard');
    navigateTo(initialView, { isBack: true, fromPopState });
    startLiveSync();
    if (!fromPopState && window.history && window.history.pushState) {
      window.history.pushState({ dsbScreen: 'app', view: initialView }, '');
    }
  }

  function openQuotationView(fromPopState = false) {
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    const botRoot = $('#help-bot-root');
    if (botRoot) botRoot.hidden = false;
    applyRoleUI();
    syncBranding();
    navigateTo('quotation', { isBack: true, fromPopState });
    startLiveSync();
    if (!fromPopState && window.history && window.history.pushState) {
      window.history.pushState({ dsbScreen: 'quotation' }, '');
    }
  }

  function showAppView() {
    showPortalView();
  }

  let loginSuccessTimer = null;

  function setLoginMood(mood) {
    const face = $('#login-mood-face');
    if (!face) return;
    face.classList.remove('is-idle', 'is-happy', 'is-sad');
    // Force reflow so repeating the same animation replays cleanly on consecutive attempts
    void face.offsetWidth;
    face.classList.add(`is-${mood}`);
  }

  function resetLoginFeedback() {
    $('#login-error').hidden = true;
    $('#login-success').hidden = true;
    $('#login-userid').classList.remove('is-error');
    $('#login-password').classList.remove('is-error');
    $('#login-form').classList.remove('is-shaking');
    const btn = $('#login-submit-btn');
    btn.classList.remove('btn-login-success');
    btn.disabled = false;
    btn.innerHTML = `<span>Sign in</span><i data-lucide="arrow-right"></i>`;
    setLoginMood('idle');
    refreshIcons();
  }

  function showLoginView() {
    if (loginSuccessTimer) {
      clearTimeout(loginSuccessTimer);
      loginSuccessTimer = null;
    }
    stopLiveSync();
    document.body.classList.remove('role-user');
    const botRoot = $('#help-bot-root');
    if (botRoot) botRoot.hidden = true;
    const botPanel = $('#help-bot-panel');
    if (botPanel) botPanel.hidden = true;
    if ($('#portal-view')) $('#portal-view').hidden = true;
    if ($('#quotation-view')) $('#quotation-view').hidden = true;
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    $('#login-form').reset();
    $('#login-remember').checked = true;
    $('#login-password').type = 'password';
    $('#toggle-password-btn').setAttribute('aria-label', 'Show password');
    $('#toggle-password-btn').setAttribute('aria-pressed', 'false');
    $('#toggle-password-btn').innerHTML = `<i data-lucide="eye"></i>`;
    resetLoginFeedback();
    setTimeout(() => $('#login-userid').focus(), 40);
  }

  /* -------------------------------------------------------------------
     EVENT LISTENERS
     ------------------------------------------------------------------- */
  function bindEvents() {
    // Login form
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (loginSuccessTimer) return;

      const userId = $('#login-userid').value.trim();
      const password = $('#login-password').value;
      const remember = $('#login-remember').checked;
      const errBox = $('#login-error');
      const okBox = $('#login-success');
      const btn = $('#login-submit-btn');

      const token = btoa(`${userId}:${password}`);
      let verifiedRole = null;
      let loginAtTs = Date.now();

      btn.disabled = true;
      btn.innerHTML = `<span>Signing in…</span>`;

      try {
        const res = await fetch('/api/fleet?login=1', {
          method: 'GET',
          headers: { Authorization: `Basic ${token}` },
          cache: 'no-store'
        });

        if (res.ok) {
          const payload = await res.json();
          verifiedRole = payload.role;
          loginAtTs = Number(payload.loginAt || Date.now());
          if (Array.isArray(payload.loginLogs)) {
            state.loginLogs = payload.loginLogs;
          }
          if (Array.isArray(payload.accounts)) {
            state.accounts = payload.accounts;
          }
          if (Array.isArray(payload.archiveLogs)) {
            state.archiveLogs = payload.archiveLogs;
          }
          if (Array.isArray(payload.pendingRequests)) {
            state.pendingRequests = payload.pendingRequests;
          }
          if (Array.isArray(payload.myRequests)) {
            state.myRequests = payload.myRequests;
          }
          if (payload && payload.permissions && typeof payload.permissions === 'object') {
            state.auth = state.auth || {};
            state.auth.permissions = payload.permissions;
          }
          if (payload && !payload.empty && payload.data && Array.isArray(payload.data.trucks)) {
            state.cloudUpdatedAt = Number(payload.updatedAt || 0);
            state.data = {
              companyName: payload.data.companyName || 'DSB BOREWELLS',
              billTemplate: payload.data.billTemplate || null,
              billTemplates: payload.data.billTemplates && typeof payload.data.billTemplates === 'object' ? payload.data.billTemplates : {},
              companies: Array.isArray(payload.data.companies) && payload.data.companies.length > 0
                ? payload.data.companies
                : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB', disabled: false }],
              trucks: payload.data.trucks,
              drivers: Array.isArray(payload.data.drivers) ? payload.data.drivers : []
            };
          }
        } else if (res.status === 403) {
          let msg = 'Company access is disabled. Contact Admin (Jack).';
          try {
            const errData = await res.json();
            if (errData && errData.error) msg = errData.error;
          } catch {}
          verifiedRole = null;
          setLoginMood('sad');
          $('#login-error-text').textContent = msg;
          $('#login-error').hidden = false;
          btn.disabled = false;
          btn.innerHTML = `<span>Sign in</span><i data-lucide="arrow-right"></i>`;
          refreshIcons();
          return;
        } else if (res.status === 401) {
          verifiedRole = null;
        } else {
          const localAcc = AUTH_ACCOUNTS[userId];
          if (localAcc && localAcc.password === password) {
            verifiedRole = localAcc.role;
          }
        }
      } catch {
        const localAcc = AUTH_ACCOUNTS[userId];
        if (localAcc && localAcc.password === password) {
          verifiedRole = localAcc.role;
        }
      }

      if (verifiedRole) {
        errBox.hidden = true;
        $('#login-userid').classList.remove('is-error');
        $('#login-password').classList.remove('is-error');
        $('#login-form').classList.remove('is-shaking');

        okBox.hidden = false;
        setLoginMood('happy');
        btn.disabled = true;
        btn.classList.add('btn-login-success');
        btn.innerHTML = `<i data-lucide="check-circle-2"></i><span>Verified! Opening dashboard…</span>`;
        refreshIcons();

        setAuthenticated({ userId, role: verifiedRole, token, loginAt: loginAtTs }, remember);
        loginSuccessTimer = setTimeout(() => {
          loginSuccessTimer = null;
          showAppView();
          showToast(
            verifiedRole === 'admin'
              ? `Welcome back, ${userId} (Admin).`
              : `Signed in as ${userId} (View-Only Mode).`
          );
        }, 850);
      } else {
        btn.disabled = false;
        btn.innerHTML = `<span>Sign in</span><i data-lucide="arrow-right"></i>`;
        refreshIcons();
        okBox.hidden = true;
        $('#login-error-text').textContent = 'Invalid User ID or password. Please try again.';
        errBox.hidden = false;
        $('#login-userid').classList.add('is-error');
        $('#login-password').classList.add('is-error');

        const form = $('#login-form');
        form.classList.remove('is-shaking');
        void form.offsetWidth;
        form.classList.add('is-shaking');

        setLoginMood('sad');
        $('#login-password').value = '';
        $('#login-password').focus();
      }
    });

    // Clear error mood smoothly as user starts retyping
    ['#login-userid', '#login-password'].forEach((sel) => {
      $(sel).addEventListener('input', () => {
        if (!$('#login-error').hidden) {
          resetLoginFeedback();
        }
      });
    });

    // Show/hide password
    $('#toggle-password-btn').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const pwd = $('#login-password');
      const showing = pwd.type === 'text';
      pwd.type = showing ? 'password' : 'text';
      btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      btn.setAttribute('aria-pressed', String(!showing));
      btn.innerHTML = `<i data-lucide="${showing ? 'eye' : 'eye-off'}"></i>`;
      refreshIcons();
    });

    // Logout
    $('#logout-btn').addEventListener('click', () => {
      clearAuth();
      closeMobileSidebar();
      showLoginView();
      showToast('Signed out successfully.', 'info');
    });

    // Mobile sidebar controls
    $('#mobile-menu-btn').addEventListener('click', openMobileSidebar);
    $('#sidebar-close-btn').addEventListener('click', closeMobileSidebar);
    $('#sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Theme toggle in topbar
    $('#theme-toggle-btn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    // Global Search input
    const globalSearch = $('#global-search-input');
    globalSearch.addEventListener('input', (e) => handleGlobalSearch(e.target.value));
    globalSearch.addEventListener('focus', (e) => {
      if (e.target.value.trim()) handleGlobalSearch(e.target.value);
    });

    // Keyboard shortcuts: '/' focuses global search, 'Escape' closes modals/dropdowns
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !isTypingTarget(e.target) && !$('#app-view').hidden) {
        const anyModal = $$('.modal-overlay').some((m) => !m.hidden);
        if (!anyModal) {
          e.preventDefault();
          globalSearch.focus();
        }
      }
      if (e.key === 'Escape') {
        const openModals = $$('.modal-overlay').filter((m) => !m.hidden);
        if (openModals.length) {
          closeModal(openModals[openModals.length - 1].id);
          return;
        }
        if (!$('#global-search-results').hidden) {
          $('#global-search-results').hidden = true;
        }
        closeMobileSidebar();
      }
    });

    // Close global search dropdown when clicking outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.global-search-wrap')) {
        $('#global-search-results').hidden = true;
      }
    });

    // Delegated clicks across app
    document.addEventListener('click', (e) => {
      const target = e.target;

      // Close modal buttons & overlay backdrop
      const closeBtn = target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
        return;
      }
      if (target.classList.contains('modal-overlay')) {
        closeModal(target.id);
        return;
      }

      // Navigation buttons
      const navEl = target.closest('[data-nav]');
      if (navEl) {
        e.preventDefault();
        const dest = navEl.getAttribute('data-nav');
        navigateTo(dest);
        return;
      }

      // Quick actions
      const actionEl = target.closest('[data-action]');
      if (actionEl) {
        if (!isAdmin()) {
          showToast('View-only mode: Only Admin can edit.', 'warning');
          return;
        }
        const action = actionEl.getAttribute('data-action');
        if (action === 'open-add-truck') openTruckModal(null);
        if (action === 'open-add-driver') openDriverModal(null);
        return;
      }

      // Dashboard KPI navigation
      const kpi = target.closest('[data-kpi-nav]');
      if (kpi) {
        const key = kpi.getAttribute('data-kpi-nav');
        if (key === 'trucks') navigateTo('trucks', { trucksStatus: 'all' });
        if (key === 'drivers') navigateTo('drivers', { driversStatus: 'all' });
        if (key === 'insurance') navigateTo('documents', { docsType: 'Insurance', docsStatus: 'all' });
        if (key === 'expiring') navigateTo('documents', { docsStatus: 'warning', docsType: 'all', docsTruck: 'all', docsDriver: 'all' });
        if (key === 'expired') navigateTo('documents', { docsStatus: 'expired', docsType: 'all', docsTruck: 'all', docsDriver: 'all' });
        return;
      }

      // Quick Move Vehicle Category (Long-press on mobile, Right-click on laptop)
    let longPressTimer = null;
    let longPressStart = null;
    let suppressNextTruckClick = false;

    document.addEventListener('pointerdown', (e) => {
      if (!isAdmin()) return;
      const tile = e.target.closest('[data-open-truck]');
      if (!tile || e.button === 2) return;
      longPressStart = { x: e.clientX, y: e.clientY };
      clearTimeout(longPressTimer);
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        suppressNextTruckClick = true;
        openMoveCategoryModal(tile.getAttribute('data-open-truck'));
      }, 500);
    });

    document.addEventListener('pointermove', (e) => {
      if (!longPressTimer || !longPressStart) return;
      if (Math.hypot(e.clientX - longPressStart.x, e.clientY - longPressStart.y) > 10) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    });

    ['pointerup', 'pointercancel', 'scroll'].forEach((evt) => {
      document.addEventListener(evt, () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      }, true);
    });

    document.addEventListener('contextmenu', (e) => {
      if (!isAdmin()) return;
      const tile = e.target.closest('[data-open-truck]');
      if (!tile) return;
      e.preventDefault();
      openMoveCategoryModal(tile.getAttribute('data-open-truck'));
    });

    const moveCatOptions = $('#move-category-options');
    if (moveCatOptions) {
      moveCatOptions.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-move-cat]');
        if (!btn || !moveCategoryTruckId || !isAdmin()) return;
        const newType = btn.getAttribute('data-move-cat');
        const truck = getTruckById(moveCategoryTruckId);
        if (!truck) return;
        truck.type = newType;
        saveData();
        closeModal('move-category-modal');
        renderCurrentView();
        showToast(`Moved ${truck.plate} to ${newType}.`);
        moveCategoryTruckId = null;
      });
    }

    // Global search result clicks
      const sTruck = target.closest('[data-search-truck]');
      if (sTruck) {
        $('#global-search-results').hidden = true;
        globalSearch.value = '';
        navigateTo('truck-profile', { truckId: sTruck.getAttribute('data-search-truck') });
        return;
      }
      const sDriver = target.closest('[data-search-driver]');
      if (sDriver) {
        $('#global-search-results').hidden = true;
        globalSearch.value = '';
        navigateTo('driver-profile', { driverId: sDriver.getAttribute('data-search-driver') });
        return;
      }

      // Theme buttons in Settings
      const themeSet = target.closest('[data-theme-set]');
      if (themeSet) {
        applyTheme(themeSet.getAttribute('data-theme-set'));
        return;
      }

      // Trucks view toggle (Table vs Cards)
      const viewToggle = target.closest('[data-truck-view]');
      if (viewToggle) {
        state.truckViewMode = viewToggle.getAttribute('data-truck-view');
        renderTrucksView();
        refreshIcons();
        return;
      }

      // Truck modal tabs
      const tabBtn = target.closest('[data-truck-tab]');
      if (tabBtn) {
        setTruckModalTab(tabBtn.getAttribute('data-truck-tab'));
        return;
      }

      // Top 4 Dashboard category tiles
      const dashCatBtn = target.closest('[data-dash-cat]');
      if (dashCatBtn) {
        const cat = dashCatBtn.getAttribute('data-dash-cat');
        if (cat === 'drivers') {
          navigateTo('drivers');
        } else {
          state.filters.vehicleSectorCategory = cat || 'all';
          navigateTo('vehicle-sector');
        }
        return;
      }

      // Vehicle Sector category chips
      const vsCatBtn = target.closest('[data-vs-cat]');
      if (vsCatBtn) {
        state.filters.vehicleSectorCategory = vsCatBtn.getAttribute('data-vs-cat') || 'all';
        renderVehicleSector();
        refreshIcons();
        return;
      }

      // Document summary filter chips
      const docChip = target.closest('[data-doc-chip]');
      if (docChip) {
        state.filters.docsStatus = docChip.getAttribute('data-doc-chip');
        renderDocumentsView();
        refreshIcons();
        return;
      }

      // Preview attachment
      const previewBtn = target.closest('[data-preview-attachment]');
      if (previewBtn) {
        e.stopPropagation();
        const [ownerId, docId] = previewBtn.getAttribute('data-preview-attachment').split(':');
        openAttachmentPreview(ownerId, docId);
        return;
      }

      // Remove custom doc row
      const rmDoc = target.closest('[data-remove-doc]');
      if (rmDoc) {
        const [scope, idxStr] = rmDoc.getAttribute('data-remove-doc').split(':');
        const idx = Number(idxStr);
        if (scope === 'tdoc') {
          state.tempTruckDocs.splice(idx, 1);
          renderDocEditorList('truck-documents-form-list', state.tempTruckDocs, 'tdoc');
        } else {
          state.tempQuickDocs.splice(idx, 1);
          renderDocEditorList('quick-docs-list', state.tempQuickDocs, 'qdoc');
        }
        return;
      }

      // Clear attachment in editor
      const clrAtt = target.closest('[data-clear-attachment]');
      if (clrAtt) {
        const [scope, idxStr] = clrAtt.getAttribute('data-clear-attachment').split(':');
        const idx = Number(idxStr);
        if (scope === 'tdoc' && state.tempTruckDocs[idx]) {
          state.tempTruckDocs[idx].attachment = null;
          renderDocEditorList('truck-documents-form-list', state.tempTruckDocs, 'tdoc');
        } else if (scope === 'qdoc' && state.tempQuickDocs[idx]) {
          state.tempQuickDocs[idx].attachment = null;
          renderDocEditorList('quick-docs-list', state.tempQuickDocs, 'qdoc');
        }
        return;
      }

      // CRUD action buttons on trucks/drivers
      const quickDocsBtn = target.closest('[data-quick-docs]');
      if (quickDocsBtn) {
        e.stopPropagation();
        if (!isAdmin()) {
          showToast('View-only mode: Only Admin can edit.', 'warning');
          return;
        }
        openQuickDocsModal(quickDocsBtn.getAttribute('data-quick-docs'));
        return;
      }
      const editTruckBtn = target.closest('[data-edit-truck]');
      if (editTruckBtn) {
        e.stopPropagation();
        if (!isMainAdmin() && !getUserPerm('addVehicles')) {
          showToast('Add/Edit Vehicles access is disabled for your account.', 'warning');
          return;
        }
        openTruckModal(editTruckBtn.getAttribute('data-edit-truck'));
        return;
      }
      const delTruckBtn = target.closest('[data-delete-truck]');
      if (delTruckBtn) {
        e.stopPropagation();
        if (!isMainAdmin()) {
          showToast('Only Super Admin (Jack) can delete directly. Use Request Delete.', 'warning');
          return;
        }
        deleteTruck(delTruckBtn.getAttribute('data-delete-truck'));
        return;
      }
      const reqDelTruckBtn = target.closest('[data-request-delete-truck]');
      if (reqDelTruckBtn) {
        e.stopPropagation();
        const tid = reqDelTruckBtn.getAttribute('data-request-delete-truck');
        const trk = getTruckById(tid);
        if (!trk || !state.auth || !state.auth.token) return;
        openConfirm({
          title: `Request Delete ${trk.plate}?`,
          message: `Send a delete request for "${trk.name}" (${trk.plate}) to Super Admin (Jack)? It will be deleted once Jack approves.`,
          confirmText: 'Send Delete Request',
          isDanger: true,
          onConfirm: async () => {
            try {
              const res = await fetch('/api/fleet', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Basic ${state.auth.token}`
                },
                body: JSON.stringify({
                  action: 'submitRequest',
                  request: {
                    docType: 'delete_request',
                    targetEntityType: 'vehicle',
                    targetEntityId: trk.id,
                    targetVehicleId: trk.id,
                    newPlate: trk.plate,
                    companyName: getCompanyById(trk.companyId || 'comp_dsb').name,
                    notes: `Delete request for ${trk.plate} (${trk.name})`
                  }
                })
              });
              if (res.ok) {
                showToast(`Delete request for ${trk.plate} sent to Super Admin (Jack)!`);
              } else {
                const p = await res.json();
                showToast((p && p.error) || 'Could not send delete request.', 'error');
              }
            } catch {
              showToast('Offline: could not send delete request.', 'error');
            }
          }
        });
        return;
      }
      const editDriverBtn = target.closest('[data-edit-driver]');
      if (editDriverBtn) {
        e.stopPropagation();
        if (!isMainAdmin() && !getUserPerm('addDrivers')) {
          showToast('Add/Edit Drivers access is disabled for your account.', 'warning');
          return;
        }
        openDriverModal(editDriverBtn.getAttribute('data-edit-driver'));
        return;
      }
      const delDriverBtn = target.closest('[data-delete-driver]');
      if (delDriverBtn) {
        e.stopPropagation();
        if (!isMainAdmin()) {
          showToast('Only Super Admin (Jack) can delete directly. Use Request Delete.', 'warning');
          return;
        }
        deleteDriver(delDriverBtn.getAttribute('data-delete-driver'));
        return;
      }
      const reqDelDriverBtn = target.closest('[data-request-delete-driver]');
      if (reqDelDriverBtn) {
        e.stopPropagation();
        const did = reqDelDriverBtn.getAttribute('data-request-delete-driver');
        const drv = getDriverById(did);
        if (!drv || !state.auth || !state.auth.token) return;
        openConfirm({
          title: `Request Delete ${drv.name}?`,
          message: `Send a delete request for driver "${drv.name}" to Super Admin (Jack)? It will be deleted once Jack approves.`,
          confirmText: 'Send Delete Request',
          isDanger: true,
          onConfirm: async () => {
            try {
              const res = await fetch('/api/fleet', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Basic ${state.auth.token}`
                },
                body: JSON.stringify({
                  action: 'submitRequest',
                  request: {
                    docType: 'delete_request',
                    targetEntityType: 'driver',
                    targetEntityId: drv.id,
                    driverName: drv.name,
                    companyName: getCompanyById(drv.companyId || 'comp_dsb').name,
                    notes: `Delete request for driver ${drv.name}`
                  }
                })
              });
              if (res.ok) {
                showToast(`Delete request for ${drv.name} sent to Super Admin (Jack)!`);
              } else {
                const p = await res.json();
                showToast((p && p.error) || 'Could not send delete request.', 'error');
              }
            } catch {
              showToast('Offline: could not send delete request.', 'error');
            }
          }
        });
        return;
      }
      const unassignBtn = target.closest('[data-unassign-driver]');
      if (unassignBtn) {
        const drv = getDriverById(unassignBtn.getAttribute('data-unassign-driver'));
        if (drv) {
          drv.assignedTruckId = '';
          saveData();
          renderCurrentView();
          showToast(`Unassigned ${drv.name}.`, 'info');
        }
        return;
      }

      // Inline assign on Truck Profile
      if (target.closest('#profile-assign-driver-btn')) {
        const btn = target.closest('#profile-assign-driver-btn');
        const sel = $('#profile-assign-driver-select');
        const driverId = sel?.value;
        const truckId = btn.getAttribute('data-truck-id');
        if (!driverId) return;
        const drv = getDriverById(driverId);
        if (drv) {
          drv.assignedTruckId = truckId;
          saveData();
          renderCurrentView();
          showToast(`Assigned ${drv.name} to this truck.`);
        }
        return;
      }

      // Inline assign on Driver Profile
      if (target.closest('#driver-profile-assign-btn')) {
        const btn = target.closest('#driver-profile-assign-btn');
        const sel = $('#driver-profile-truck-select');
        const drv = getDriverById(btn.getAttribute('data-driver-id'));
        if (drv) {
          drv.assignedTruckId = sel?.value || '';
          saveData();
          renderCurrentView();
          showToast(drv.assignedTruckId ? 'Truck assignment updated.' : 'Driver set to unassigned.');
        }
        return;
      }

      // Stop propagation guard for table action cells
      if (target.closest('[data-stop-prop]') && !target.closest('[data-open-truck]') && !target.closest('[data-open-driver]')) {
        return;
      }

      // Open Truck / Driver Profile
      const openTruckEl = target.closest('[data-open-truck]');
      if (openTruckEl) {
        if (suppressNextTruckClick) {
          suppressNextTruckClick = false;
          return;
        }
        navigateTo('truck-profile', { truckId: openTruckEl.getAttribute('data-open-truck') });
        return;
      }
      const openDriverEl = target.closest('[data-open-driver]');
      if (openDriverEl) {
        navigateTo('driver-profile', { driverId: openDriverEl.getAttribute('data-open-driver') });
        return;
      }
    });

    // Truck Modal Prev / Next tab buttons
    $('#truck-prev-tab-btn').addEventListener('click', () => {
      const order = ['info', 'insurance', 'documents'];
      const idx = order.indexOf(state.activeTruckModalTab);
      if (idx > 0) setTruckModalTab(order[idx - 1]);
    });
    $('#truck-next-tab-btn').addEventListener('click', () => {
      const order = ['info', 'insurance', 'documents'];
      const idx = order.indexOf(state.activeTruckModalTab);
      if (idx < order.length - 1) setTruckModalTab(order[idx + 1]);
    });

    // Sync Insurance dates inside Truck Modal to the Insurance doc editor row
    $('#truck-ins-expiry').addEventListener('input', () => {
      updateTruckInsLiveHint();
      const insDoc = state.tempTruckDocs.find((d) => d.typeKey === 'insurance');
      if (insDoc) {
        insDoc.expiryDate = $('#truck-ins-expiry').value;
        const idx = state.tempTruckDocs.indexOf(insDoc);
        const expEl = $(`#tdoc-exp-${idx}`);
        const badgeEl = $(`[data-live-badge="tdoc-${idx}"]`);
        if (expEl) expEl.value = insDoc.expiryDate;
        if (badgeEl) badgeEl.innerHTML = renderStatusBadge(getExpiryInfo(insDoc.expiryDate));
      }
    });
    $('#truck-ins-start').addEventListener('input', () => {
      const insDoc = state.tempTruckDocs.find((d) => d.typeKey === 'insurance');
      if (insDoc) {
        insDoc.issueDate = $('#truck-ins-start').value;
        const idx = state.tempTruckDocs.indexOf(insDoc);
        const el = $(`#tdoc-issue-${idx}`);
        if (el) el.value = insDoc.issueDate;
      }
    });
    $('#truck-ins-policy').addEventListener('input', () => {
      const insDoc = state.tempTruckDocs.find((d) => d.typeKey === 'insurance');
      if (insDoc) {
        insDoc.number = $('#truck-ins-policy').value;
        const idx = state.tempTruckDocs.indexOf(insDoc);
        const el = $(`#tdoc-num-${idx}`);
        if (el) el.value = insDoc.number;
      }
    });

    $('#driver-licence-expiry').addEventListener('input', updateDriverLicLiveHint);

    // Add custom "Other Document" buttons
    $('#add-custom-doc-btn').addEventListener('click', () => {
      state.tempTruckDocs.push({
        id: uid('doc'),
        typeKey: 'other',
        category: 'Other Document',
        name: 'Other Document',
        number: '',
        issueDate: '',
        expiryDate: '',
        attachment: null,
        isCustom: true
      });
      renderDocEditorList('truck-documents-form-list', state.tempTruckDocs, 'tdoc');
    });

    $('#quick-add-custom-doc-btn').addEventListener('click', () => {
      state.tempQuickDocs.push({
        id: uid('doc'),
        typeKey: 'other',
        category: 'Other Document',
        name: 'Other Document',
        number: '',
        issueDate: '',
        expiryDate: '',
        attachment: null,
        isCustom: true
      });
      renderDocEditorList('quick-docs-list', state.tempQuickDocs, 'qdoc');
    });

    // Live updates for document editor inputs (both Truck Modal & Quick Docs Modal)
    document.addEventListener('input', (e) => {
      const field = e.target.getAttribute('data-doc-field');
      if (!field) return;
      const [scope, idxStr, prop] = field.split(':');
      const idx = Number(idxStr);
      const arr = scope === 'tdoc' ? state.tempTruckDocs : state.tempQuickDocs;
      const doc = arr[idx];
      if (!doc) return;

      doc[prop] = e.target.value;

      if (prop === 'expiryDate') {
        const badgeEl = $(`[data-live-badge="${scope}-${idx}"]`);
        if (badgeEl) badgeEl.innerHTML = renderStatusBadge(getExpiryInfo(doc.expiryDate));
        if (scope === 'tdoc' && doc.typeKey === 'insurance') {
          $('#truck-ins-expiry').value = doc.expiryDate;
          updateTruckInsLiveHint();
        }
      }
      if (scope === 'tdoc' && doc.typeKey === 'insurance') {
        if (prop === 'issueDate') $('#truck-ins-start').value = doc.issueDate;
        if (prop === 'number') $('#truck-ins-policy').value = doc.number;
      }
    });

    // File attachment upload handler inside document editors
    document.addEventListener('change', (e) => {
      const fileAttr = e.target.getAttribute('data-doc-file');
      if (fileAttr) {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > MAX_ATTACHMENT_BYTES) {
          showToast('File too large. Max size is 300 KB for LocalStorage attachments.', 'warning');
          e.target.value = '';
          return;
        }
        const [scope, idxStr] = fileAttr.split(':');
        const idx = Number(idxStr);
        const reader = new FileReader();
        reader.onload = () => {
          const arr = scope === 'tdoc' ? state.tempTruckDocs : state.tempQuickDocs;
          if (!arr[idx]) return;
          arr[idx].attachment = {
            name: file.name,
            type: file.type || 'application/octet-stream',
            size: file.size,
            dataUrl: String(reader.result)
          };
          renderDocEditorList(
            scope === 'tdoc' ? 'truck-documents-form-list' : 'quick-docs-list',
            arr,
            scope
          );
          showToast(`Attached ${file.name}.`);
        };
        reader.readAsDataURL(file);
        return;
      }

      if (e.target.id === 'import-json-input') {
        handleJSONImport(e.target.files?.[0]);
        e.target.value = '';
      }
    });

    // Forms submit
    $('#truck-form').addEventListener('submit', handleTruckFormSubmit);
    $('#quick-docs-form').addEventListener('submit', handleQuickDocsSubmit);
    $('#driver-form').addEventListener('submit', handleDriverFormSubmit);

    // Confirmation modal buttons
    $('#confirm-cancel-btn').addEventListener('click', () => {
      state.confirmCallback = null;
      closeModal('confirm-modal');
    });
    $('#confirm-ok-btn').addEventListener('click', () => {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      closeModal('confirm-modal');
      if (typeof cb === 'function') cb();
    });

    // Trucks filters
    $('#trucks-search').addEventListener('input', (e) => {
      state.filters.trucksSearch = e.target.value;
      renderTrucksView();
      refreshIcons();
    });
    $('#trucks-status-filter').addEventListener('change', (e) => {
      state.filters.trucksStatus = e.target.value;
      renderTrucksView();
      refreshIcons();
    });
    $('#trucks-sort').addEventListener('change', (e) => {
      state.filters.trucksSort = e.target.value;
      renderTrucksView();
      refreshIcons();
    });

    // Drivers filters
    $('#drivers-search').addEventListener('input', (e) => {
      state.filters.driversSearch = e.target.value;
      renderDriversView();
      refreshIcons();
    });
    $('#drivers-status-filter').addEventListener('change', (e) => {
      state.filters.driversStatus = e.target.value;
      renderDriversView();
      refreshIcons();
    });
    $('#drivers-assigned-filter').addEventListener('change', (e) => {
      state.filters.driversAssigned = e.target.value;
      renderDriversView();
      refreshIcons();
    });
    $('#drivers-sort').addEventListener('change', (e) => {
      state.filters.driversSort = e.target.value;
      renderDriversView();
      refreshIcons();
    });

    // Documents filters
    $('#docs-search').addEventListener('input', (e) => {
      state.filters.docsSearch = e.target.value;
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-truck-filter').addEventListener('change', (e) => {
      state.filters.docsTruck = e.target.value;
      if (e.target.value !== 'all') state.filters.docsDriver = 'all';
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-driver-filter').addEventListener('change', (e) => {
      state.filters.docsDriver = e.target.value;
      if (e.target.value !== 'all') state.filters.docsTruck = 'all';
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-type-filter').addEventListener('change', (e) => {
      state.filters.docsType = e.target.value;
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-status-filter').addEventListener('change', (e) => {
      state.filters.docsStatus = e.target.value;
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-sort').addEventListener('change', (e) => {
      state.filters.docsSort = e.target.value;
      renderDocumentsView();
      refreshIcons();
    });
    $('#docs-clear-filters-btn').addEventListener('click', () => {
      state.filters.docsSearch = '';
      state.filters.docsTruck = 'all';
      state.filters.docsDriver = 'all';
      state.filters.docsType = 'all';
      state.filters.docsStatus = 'all';
      state.filters.docsSort = 'expiry-asc';
      renderDocumentsView();
      refreshIcons();
    });

    // Exports
    $('#export-docs-csv-btn').addEventListener('click', () => {
      exportDocumentsCSV(getFilteredSortedDocuments(), 'dsb-documents-filtered');
    });
    $('#export-json-btn').addEventListener('click', exportJSONBackup);
    $('#export-trucks-csv-btn').addEventListener('click', exportTrucksCSV);
    $('#export-drivers-csv-btn').addEventListener('click', exportDriversCSV);
    $('#export-all-docs-csv-btn').addEventListener('click', () => {
      exportDocumentsCSV(getAllUnifiedDocuments(), 'dsb-all-documents');
    });

    // Settings company name
    $('#settings-company-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = $('#settings-company-name').value.trim();
      if (!val) return;
      state.data.companyName = val;
      saveData();
      syncBranding();
      renderBreadcrumb();
      showToast('Company display name updated.');
    });

    // Restore Sample Data
    $('#load-demo-data-btn').addEventListener('click', () => {
      openConfirm({
        title: 'Restore Sample Demo Data?',
        message: 'This will replace your current trucks and drivers with the default 5 sample trucks and 5 sample drivers.',
        confirmText: 'Restore Sample Data',
        isDanger: false,
        onConfirm: () => {
          const companyName = state.data.companyName;
          state.data = buildSampleData();
          state.data.companyName = companyName || 'DSB BOREWELLS';
          saveData();
          renderCurrentView();
          showToast('Sample demo data restored.');
        }
      });
    });

    // Clear All Data
    $('#clear-all-data-btn').addEventListener('click', () => {
      openConfirm({
        title: 'Clear All Fleet Data?',
        message: 'This will permanently delete every truck, driver, and document stored in your browser. Export a JSON backup first if needed.',
        confirmText: 'Clear All Data',
        isDanger: true,
        onConfirm: () => {
          state.data.trucks = [];
          state.data.drivers = [];
          saveData();
          renderCurrentView();
          showToast('All trucks and drivers removed.', 'info');
        }
      });
    });
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  /* -------------------------------------------------------------------
     DSB HELP BOT (TAMIL + ENGLISH TYPE & VOICE ASSISTANT)
     ------------------------------------------------------------------- */
  function initHelpBot() {
    const panel = $('#help-bot-panel');
    const fab = $('#help-bot-fab');
    const closeBtn = $('#help-bot-close-btn');
    const form = $('#help-bot-form');
    const input = $('#help-bot-input');
    const messagesEl = $('#help-bot-messages');
    const micBtn = $('#help-bot-mic-btn');
    const voiceReplyBtn = $('#help-bot-voice-reply-btn');
    const voiceReplyIcon = $('#help-bot-voice-reply-icon');
    const quickChips = $('#help-bot-quick-chips');
    const botAvatar = $('#help-bot-avatar');

    if (!panel || !fab || !form || !input || !messagesEl) return;

    let botLang = 'en-IN';
    let voiceReplyEnabled = true;
    let recognition = null;
    let isListening = false;
    let userTypingTimer = null;

    function setBotTyping(active) {
      if (botAvatar) botAvatar.classList.toggle('is-typing', Boolean(active));
    }

    function setBotSpeaking(active) {
      if (botAvatar) botAvatar.classList.toggle('is-speaking', Boolean(active));
    }

    let cachedVoices = [];
    if ('speechSynthesis' in window) {
      cachedVoices = window.speechSynthesis.getVoices() || [];
      window.speechSynthesis.onvoiceschanged = () => {
        cachedVoices = window.speechSynthesis.getVoices() || [];
      };
    }

    function pickBestVoice(lang) {
      if (!('speechSynthesis' in window)) return null;
      const voices = (window.speechSynthesis.getVoices() || cachedVoices || []);
      if (voices.length === 0) return null;

      // Strictly restrict to English or Tamil voices only
      const allowedVoices = voices.filter((v) => /^(en|ta)(-|$)/i.test((v.lang || '').trim()));
      const pool = allowedVoices.length > 0 ? allowedVoices : voices;

      const femaleHints = /(female|woman|heera|neerja|kavya|priya|kalpana|aria|jenny|zira|samantha|victoria|karen|moira|serena|susan|hazel|libby|sonia|natasha|veena|lekha|aditi|raveena|pallavi|shruti|valluvar|google uk english female|google us english)/i;
      const maleHints = /\b(male|man|ravi|prabhat|mark|david|daniel|george|rishi|alex|fred|guy|christopher|ryan|richard|thomas)\b/i;
      const naturalHints = /(natural|neural|google|online|enhanced|premium)/i;
      const wantsTamil = /^ta(-|$)/i.test(lang || '');

      let best = null;
      let bestScore = -999;

      pool.forEach((v) => {
        const name = (v.name || '').toLowerCase();
        const vLang = (v.lang || '').toLowerCase();
        let score = 0;

        if (wantsTamil && vLang.startsWith('ta')) score += 60;
        else if (vLang === 'en-in') score += 50;
        else if (vLang.startsWith('ta')) score += 45;
        else if (vLang === 'en-gb' || vLang === 'en-us') score += 35;
        else if (vLang.startsWith('en')) score += 25;

        if (femaleHints.test(name)) score += 120;
        if (maleHints.test(name)) score -= 120;
        if (naturalHints.test(name)) score += 35;

        if (score > bestScore) {
          bestScore = score;
          best = v;
        }
      });

      return best || pool[0];
    }

    function speakText(text) {
      if (!voiceReplyEnabled || !('speechSynthesis' in window) || !text) return;
      try {
        window.speechSynthesis.cancel();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        const utter = new SpeechSynthesisUtterance(text);
        const voice = pickBestVoice(botLang);
        if (voice) {
          utter.voice = voice;
          utter.lang = voice.lang;
        } else {
          utter.lang = 'en-IN';
        }
        utter.rate = 0.98;
        utter.pitch = 1.08;
        utter.volume = 1;
        utter.onstart = () => setBotSpeaking(true);
        utter.onend = () => setBotSpeaking(false);
        utter.onerror = () => setBotSpeaking(false);
        window.speechSynthesis.speak(utter);
      } catch (err) {
        setBotSpeaking(false);
        console.warn('Speech synthesis unavailable:', err);
      }
    }

    function showTypingBubble() {
      const bubble = document.createElement('div');
      bubble.className = 'bot-msg bot-msg-agent bot-typing-bubble';
      bubble.setAttribute('aria-label', 'DSB Help Bot is typing');
      bubble.innerHTML = '<span class="bot-typing-dot"></span><span class="bot-typing-dot"></span><span class="bot-typing-dot"></span>';
      messagesEl.appendChild(bubble);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      setBotTyping(true);
      return bubble;
    }

    function appendMessage(sender, htmlContent, speakPlainText = '') {
      if (sender === 'agent' && speakPlainText) {
        speakText(speakPlainText);
      }
      if (sender === 'agent' && messagesEl.children.length > 0) {
        const typingBubble = showTypingBubble();
        setTimeout(() => {
          typingBubble.remove();
          setBotTyping(false);
          const msg = document.createElement('div');
          msg.className = 'bot-msg bot-msg-agent';
          msg.innerHTML = htmlContent;
          messagesEl.appendChild(msg);
          messagesEl.scrollTop = messagesEl.scrollHeight;
          refreshIcons();
        }, 220);
        return;
      }

      const msg = document.createElement('div');
      msg.className = `bot-msg ${sender === 'user' ? 'bot-msg-user' : 'bot-msg-agent'}`;
      msg.innerHTML = htmlContent;
      messagesEl.appendChild(msg);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      refreshIcons();
    }

    function renderTruckBotCard(truck) {
      const ins = truck.insurance || {};
      const expInfo = getExpiryInfo(ins.expiryDate);
      const docs = truck.documents || [];
      const docRows = docs.map((d) => {
        const dExp = getExpiryInfo(d.expiryDate);
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0;border-top:1px dashed var(--border);">
            <div style="min-width:0;">
              <div><strong>${escapeHtml(d.name || d.category)}</strong>${d.number ? ` · <code>${escapeHtml(d.number)}</code>` : ''}</div>
              <div class="text-muted">${escapeHtml(formatDisplayDate(d.issueDate))} → ${escapeHtml(formatDisplayDate(d.expiryDate))} (${escapeHtml(dExp.shortText)})</div>
            </div>
            ${d.attachment ? `<button type="button" class="btn btn-ghost btn-sm" data-preview-attachment="${escapeHtml(truck.id)}:${escapeHtml(d.id)}">View</button>` : ''}
          </div>
        `;
      }).join('');
      return `
        <div class="bot-truck-card">
          <div class="bot-truck-card-top">
            <strong>${escapeHtml(truck.plate)} · ${escapeHtml(truck.name)}</strong>
            <span class="status-badge ${expInfo.className}"><span class="status-dot"></span>${escapeHtml(expInfo.label)}</span>
          </div>
          <div><strong>Model:</strong> ${escapeHtml(truck.model || '—')}</div>
          <div><strong>Insurer:</strong> ${escapeHtml(ins.company || '—')}</div>
          <div><strong>Policy No:</strong> ${escapeHtml(ins.policyNumber || '—')}</div>
          <div><strong>Validity:</strong> ${escapeHtml(formatDisplayDate(ins.startDate))} → ${escapeHtml(formatDisplayDate(ins.expiryDate))} (${escapeHtml(expInfo.shortText)})</div>
          ${ins.agentName ? `<div><strong>Agent:</strong> ${escapeHtml(ins.agentName)}${ins.agentContact ? ` (${escapeHtml(ins.agentContact)})` : ''}</div>` : ''}
          ${truck.notes ? `<div class="text-muted">${escapeHtml(truck.notes)}</div>` : ''}
          ${docs.length ? `<div style="margin-top:4px;"><div style="font-weight:600;margin-bottom:2px;">Documents (${docs.length}):</div>${docRows}</div>` : ''}
          <div class="bot-truck-card-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-bot-open-truck="${escapeHtml(truck.id)}">Open Truck Profile</button>
          </div>
        </div>
      `;
    }

    function processHelpBotQuery(rawText) {
      const query = (rawText || '').trim();
      if (!query) return;

      appendMessage('user', escapeHtml(query));

      const q = query.toLowerCase();
      const normQ = q.replace(/[^a-z0-9]/g, '');
      const trucks = state.data.trucks || [];

      // 1. Greeting / Help
      if (/^(hi|hello|hey|vanakkam|help|epdi|வணக்கம்|உதவி)\b/.test(q) || q.includes('help') || q.includes('epdi')) {
        const reply = 'Vanakkam! Naan <strong>DSB Help Bot</strong>.<br>Neenga Tamil or English-la kezhkalam:<br>• Plate number (e.g. <code>KA-01-NE-1688</code>, <code>7764</code>)<br>• <code>expired</code> / <code>expiring</code> (mudiyura policy)<br>• <code>summary</code> / <code>ella truck</code><br>• Agent or insurer name (e.g. <code>Selvam</code>, <code>New India</code>)';
        appendMessage('agent', reply, 'Vanakkam! Ask any truck plate number, insurance expiry, or fleet summary in Tamil or English.');
        return;
      }

      // 2. Expiring / Expired / Renewal
      if (/(expir|renew|urgent|due|mudiy|kalam|kalavathi|முடி|புதுப்பி|காலாவதி)/.test(q)) {
        const items = trucks
          .map((t) => ({ truck: t, exp: getExpiryInfo(t.insurance && t.insurance.expiryDate) }))
          .filter((item) => item.exp.status === 'expired' || item.exp.status === 'urgent' || item.exp.status === 'warning' || (item.exp.daysLeft !== null && item.exp.daysLeft <= 60))
          .sort((a, b) => (a.exp.daysLeft ?? 9999) - (b.exp.daysLeft ?? 9999));

        if (items.length === 0) {
          const msg = 'Good news! Ipothaikku endha truck insurance-um expire aagala or 60 days-kulla illa (All clear).';
          appendMessage('agent', msg, msg);
          return;
        }

        const cards = items.map((i) => renderTruckBotCard(i.truck)).join('');
        const text = `Idho ${items.length} vehicle(s) expired / renewal-ku ready-aa irukku:`;
        appendMessage('agent', `${text}${cards}`, `Found ${items.length} vehicles expired or renewing soon.`);
        return;
      }

      // 2b. Category queries (Two-Wheelers, Cars, Trucks)
      if (/(two[\s-]?wheeler|bike|scooter|2w)\b/.test(q)) {
        const list = trucks.filter((t) => getVehicleCategory(t.type).key === 'two-wheeler');
        const msg = list.length
          ? `Idho <strong>${list.length}</strong> Two-Wheeler(s):${list.map(renderTruckBotCard).join('')}`
          : 'Ipothaikku Two-Wheeler edhuvum add pannala.';
        appendMessage('agent', msg, `Found ${list.length} two wheelers.`);
        return;
      }
      if (/\b(car|cars)\b/.test(q)) {
        const list = trucks.filter((t) => getVehicleCategory(t.type).key === 'car');
        const msg = list.length
          ? `Idho <strong>${list.length}</strong> Car(s):${list.map(renderTruckBotCard).join('')}`
          : 'Ipothaikku Car edhuvum add pannala.';
        appendMessage('agent', msg, `Found ${list.length} cars.`);
        return;
      }

      // 3. Direct search across trucks (ending plate digits, plate, model, insurer, agent, policy, notes)
      const joinedDigits = q.replace(/[^0-9]/g, '');
      const fillerWords = new Set([
        'truck', 'trucks', 'vandi', 'vehicle', 'vehicles', 'number', 'plate', 'num',
        'ending', 'end', 'last', 'digit', 'digits', 'details', 'detail', 'document',
        'documents', 'docs', 'doc', 'policy', 'insurance', 'expiry', 'exp', 'show',
        'give', 'get', 'find', 'tell', 'sollunga', 'sollu', 'kaattu', 'kattu',
        'enna', 'eppo', 'idhu', 'indha', 'oda', 'pls', 'please', 'about', 'for', 'the', 'of'
      ]);

      let matches = [];
      if (joinedDigits.length >= 3) {
        const endsWithMatches = trucks.filter((t) => {
          const normPlate = (t.plate || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return normPlate.endsWith(joinedDigits);
        });
        matches = endsWithMatches.length > 0
          ? endsWithMatches
          : trucks.filter((t) => {
              const normPlate = (t.plate || '').toLowerCase().replace(/[^a-z0-9]/g, '');
              return normPlate.includes(joinedDigits);
            });
      }

      if (matches.length === 0) {
        matches = trucks.filter((t) => {
          const ins = t.insurance || {};
          const haystack = [
            t.plate,
            t.name,
            t.model,
            t.type,
            t.notes,
            ins.company,
            ins.agentName,
            ins.policyNumber,
            ...(t.documents || []).map((d) => `${d.name} ${d.number}`)
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          const normPlate = (t.plate || '').toLowerCase().replace(/[^a-z0-9]/g, '');

          if (normQ.length >= 3 && normPlate.includes(normQ)) return true;
          if (haystack.includes(q)) return true;

          const tokens = q
            .split(/[\s,?.!]+/)
            .map((tok) => tok.trim())
            .filter((tok) => tok.length >= 2 && !fillerWords.has(tok));
          return tokens.length > 0 && tokens.every((tok) => haystack.includes(tok) || normPlate.includes(tok.replace(/[^a-z0-9]/g, '')));
        });
      }

      if (matches.length > 0) {
        const shown = matches.slice(0, 5);
        const cards = shown.map(renderTruckBotCard).join('');
        const extra = matches.length > 5 ? `<div class="text-muted" style="margin-top:6px;">+ ${matches.length - 5} more matching vehicles.</div>` : '';
        appendMessage(
          'agent',
          `Idho <strong>${matches.length}</strong> matching vehicle(s):${cards}${extra}`,
          `Found ${matches.length} matching vehicles. Showing ${shown[0].plate}.`
        );
        return;
      }

      // 4. Fleet summary / count
      if (/(summary|total|count|all|how many|ella|ethanai|vandi|fleet|list|எத்தனை|மொத்தம்|வண்டி)/.test(q)) {
        let valid = 0;
        let soon = 0;
        let expired = 0;
        trucks.forEach((t) => {
          const st = getExpiryInfo(t.insurance && t.insurance.expiryDate).status;
          if (st === 'expired') expired += 1;
          else if (st === 'urgent' || st === 'warning') soon += 1;
          else if (st === 'valid') valid += 1;
        });
        const listItems = trucks.map((t) => `<li><strong>${escapeHtml(t.plate)}</strong> — ${escapeHtml(t.name)} (${escapeHtml(getExpiryInfo(t.insurance && t.insurance.expiryDate).shortText)})</li>`).join('');
        const html = `
          <div><strong>DSB Fleet Summary:</strong> Mottham <strong>${trucks.length}</strong> vehicles irukku:</div>
          <div>• Valid: <strong>${valid}</strong> · Expiring Soon: <strong>${soon}</strong> · Expired: <strong>${expired}</strong></div>
          <ul style="margin:6px 0 0 16px;padding:0;">${listItems}</ul>
        `;
        appendMessage('agent', html, `Total ${trucks.length} vehicles. ${valid} valid, ${soon} expiring soon, ${expired} expired.`);
        return;
      }

      // 5. Fallback
      const fallback = 'Sorry, indha query-ku matching details kidaikkala. Plate number (e.g. <code>7764</code>, <code>KA-01-NE-1688</code>), insurer (<code>United India</code>, <code>Shriram</code>), or <code>expired</code> / <code>summary</code> nu kezhunga!<br><br><strong>Please contact Admin for more details or queries.</strong>';
      appendMessage('agent', fallback, 'Sorry, no matching details found. Please contact Admin for more details or queries.');
    }

    function openHelpBot() {
      panel.hidden = false;
      fab.setAttribute('aria-expanded', 'true');
      if (messagesEl.children.length === 0) {
        appendMessage(
          'agent',
          'Vanakkam! Naan <strong>DSB Help Bot</strong> (Tamil + English).<br>Endha truck details, insurance expiry, or policy venum-naalum type pannunga illa <strong>Mic</strong> press panni pesunga!'
        );
      }
      setTimeout(() => input.focus(), 40);
      refreshIcons();
    }

    function closeHelpBot() {
      panel.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
      if (isListening && recognition) {
        recognition.stop();
      }
    }

    let isDraggingFab = false;
    let suppressFabClick = false;
    let fabDragStart = null;
    const botRoot = $('#help-bot-root');

    fab.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || !botRoot) return;
      const rect = botRoot.getBoundingClientRect();
      fabDragStart = {
        x: e.clientX,
        y: e.clientY,
        left: rect.left,
        top: rect.top
      };
      isDraggingFab = false;
      fab.setPointerCapture(e.pointerId);
    });

    fab.addEventListener('pointermove', (e) => {
      if (!fabDragStart || !botRoot) return;
      const dx = e.clientX - fabDragStart.x;
      const dy = e.clientY - fabDragStart.y;
      if (!isDraggingFab && Math.hypot(dx, dy) > 6) {
        isDraggingFab = true;
        suppressFabClick = true;
        fab.classList.add('is-dragging');
      }
      if (isDraggingFab) {
        const maxLeft = Math.max(8, window.innerWidth - botRoot.offsetWidth - 8);
        const maxTop = Math.max(8, window.innerHeight - botRoot.offsetHeight - 8);
        const nextLeft = Math.min(maxLeft, Math.max(8, fabDragStart.left + dx));
        const nextTop = Math.min(maxTop, Math.max(8, fabDragStart.top + dy));
        botRoot.style.left = `${nextLeft}px`;
        botRoot.style.top = `${nextTop}px`;
        botRoot.style.right = 'auto';
        botRoot.style.bottom = 'auto';
      }
    });

    function endFabDrag(e) {
      if (!fabDragStart) return;
      fabDragStart = null;
      isDraggingFab = false;
      fab.classList.remove('is-dragging');
      try {
        if (e && e.pointerId !== undefined) fab.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    fab.addEventListener('pointerup', endFabDrag);
    fab.addEventListener('pointercancel', endFabDrag);

    fab.addEventListener('click', () => {
      if (suppressFabClick) {
        suppressFabClick = false;
        return;
      }
      if (panel.hidden) openHelpBot();
      else closeHelpBot();
    });
    closeBtn.addEventListener('click', closeHelpBot);

    input.addEventListener('input', () => {
      setBotTyping(true);
      clearTimeout(userTypingTimer);
      userTypingTimer = setTimeout(() => setBotTyping(false), 650);
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(userTypingTimer);
      setBotTyping(false);
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      processHelpBotQuery(val);
    });

    if (quickChips) {
      quickChips.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-bot-prompt]');
        if (!chip) return;
        processHelpBotQuery(chip.getAttribute('data-bot-prompt'));
      });
    }

    messagesEl.addEventListener('click', (e) => {
      const openBtn = e.target.closest('[data-bot-open-truck]');
      if (openBtn) {
        const truckId = openBtn.getAttribute('data-bot-open-truck');
        state.selectedTruckId = truckId;
        navigateTo('truck-profile');
        if (window.innerWidth <= 768) closeHelpBot();
      }
    });

    $$('[data-bot-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        botLang = btn.getAttribute('data-bot-lang') || 'en-IN';
        $$('[data-bot-lang]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
      });
    });

    if (voiceReplyBtn) {
      voiceReplyBtn.addEventListener('click', () => {
        voiceReplyEnabled = !voiceReplyEnabled;
        voiceReplyBtn.setAttribute('aria-pressed', String(voiceReplyEnabled));
        if (voiceReplyIcon) {
          voiceReplyIcon.setAttribute('data-lucide', voiceReplyEnabled ? 'volume-2' : 'volume-x');
        }
        if (!voiceReplyEnabled && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        refreshIcons();
        showToast(voiceReplyEnabled ? 'Bot voice reply enabled.' : 'Bot voice reply muted.', 'info');
      });
    }

    if (micBtn) {
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        micBtn.addEventListener('click', () => {
          showToast('Voice input is supported in Chrome, Edge, or Safari.', 'warning');
        });
      } else {
        recognition = new SpeechRec();
        recognition.continuous = false;
        recognition.interimResults = false;

        recognition.onstart = () => {
          isListening = true;
          micBtn.classList.add('is-listening');
          setBotSpeaking(true);
          input.placeholder = botLang === 'ta-IN' ? 'Pesunga... (Listening in Tamil)' : 'Speak now... (Listening)';
        };
        recognition.onend = () => {
          isListening = false;
          micBtn.classList.remove('is-listening');
          setBotSpeaking(false);
          input.placeholder = 'Ask in Tamil / English (e.g. 7764 expiry?)';
        };
        recognition.onerror = (ev) => {
          isListening = false;
          micBtn.classList.remove('is-listening');
          setBotSpeaking(false);
          if (ev.error !== 'aborted') {
            showToast(`Mic error: ${ev.error}. Please allow microphone access.`, 'warning');
          }
        };
        recognition.onresult = (ev) => {
          const transcript = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
          if (transcript) {
            input.value = '';
            processHelpBotQuery(transcript);
          }
        };

        micBtn.addEventListener('click', () => {
          if (isListening) {
            recognition.stop();
          } else {
            recognition.lang = botLang;
            try {
              recognition.start();
            } catch (err) {
              console.warn('Speech recognition start error:', err);
            }
          }
        });
      }
    }
  }

  /* -------------------------------------------------------------------
     ADMIN ACCESS: LOGIN ACTIVITY LOG & SMART DOCUMENT AGENT
     ------------------------------------------------------------------- */
  function renderAdminLoginLogs() {
    const container = $('#admin-login-logs-container');
    if (!container) return;
    const logs = state.loginLogs || [];
    if (logs.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'history',
        title: 'No login events recorded yet',
        desc: 'Every sign-in by jack, user, or dsb will appear here with date, time, and device.'
      });
      return;
    }

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>User ID</th>
            <th>Role</th>
            <th>Date &amp; Time</th>
            <th>Device</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${logs
            .map((log) => {
              const dt = new Date(log.timestamp);
              const when = Number.isNaN(dt.getTime())
                ? '—'
                : dt.toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true
                  });
              const roleBadge =
                log.role === 'admin'
                  ? `<span class="status-badge status-valid"><span class="status-dot"></span>Admin</span>`
                  : `<span class="status-badge status-warning"><span class="status-dot"></span>User (View Only)</span>`;
              const actionCell =
                log.role === 'admin'
                  ? '<span class="cell-sub">—</span>'
                  : `<button type="button" class="btn btn-danger-outline btn-sm" data-force-logout="${escapeHtml(log.userId)}">Logout User</button>`;
              return `<tr>
                <td><strong>${escapeHtml(log.userId)}</strong></td>
                <td>${roleBadge}</td>
                <td class="tabular">${escapeHtml(when)}</td>
                <td class="cell-sub">${escapeHtml(log.device || '—')}</td>
                <td>${actionCell}</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderCompaniesHub() {
    const grid = $('#companies-hub-grid');
    if (!grid) return;

    const companies = (state.data.companies && state.data.companies.length > 0)
      ? state.data.companies
      : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB', disabled: false }];
    const trucks = state.data.trucks || [];
    const accounts = state.accounts || [];

    const cardsHtml = companies
      .map((c) => {
        const isDisabled = Boolean(c.disabled);
        const companyUsers = accounts.filter((a) => a.role !== 'admin' && (a.companyId || 'comp_dsb') === c.id);
        const vCount = trucks.filter((t) => (t.companyId || 'comp_dsb') === c.id).length;
        const uCount = companyUsers.length;
        const statusBadge = isDisabled
          ? `<span class="status-badge status-expired"><span class="status-dot"></span>Disabled</span>`
          : `<span class="status-badge status-valid"><span class="status-dot"></span>Active</span>`;
        const toggleBtn = `<button type="button" class="btn ${isDisabled ? 'btn-primary' : 'btn-danger-outline'} btn-sm" data-toggle-company="${escapeHtml(c.id)}" data-next-disabled="${!isDisabled}">${isDisabled ? 'Enable' : 'Disable'}</button>`;
        const delBtn = c.id !== 'comp_dsb'
          ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-company="${escapeHtml(c.id)}">Delete</button>`
          : '';
        const userPills = companyUsers.length
          ? `<div class="company-users-pills">${companyUsers.map((u) => `<span class="company-badge">${escapeHtml(u.userId)}${u.role === 'subadmin' ? ' · Owner' : ''}</span>`).join('')}</div>`
          : '';

        return `<article class="company-hub-card ${isDisabled ? 'is-disabled' : ''}" data-open-company="${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(c.name)} vehicles">
          <div>
            <div class="company-hub-top">
              <div>
                <h2 class="company-hub-name">${escapeHtml(c.name)}</h2>
                <span class="company-badge" style="margin-top:4px;">${escapeHtml(c.code || 'CMP')}</span>
              </div>
              ${statusBadge}
            </div>
            <div class="company-hub-meta" style="margin-top:12px;">
              <span><i data-lucide="truck" style="width:14px;height:14px;vertical-align:-2px;"></i> ${vCount} ${vCount === 1 ? 'Vehicle' : 'Vehicles'}</span>
              <span><i data-lucide="users" style="width:14px;height:14px;vertical-align:-2px;"></i> ${uCount} ${uCount === 1 ? 'User' : 'Users'}</span>
            </div>
            ${userPills}
          </div>
          <div class="company-hub-actions">
            <span class="btn btn-secondary btn-sm">Open Vehicles →</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${toggleBtn}
              ${delBtn}
            </div>
          </div>
        </article>`;
      })
      .join('');

    const addCard = `<button type="button" class="company-hub-card company-hub-add-card" id="companies-hub-add-card-btn">
      <span class="kpi-icon kpi-icon-blue"><i data-lucide="plus"></i></span>
      <strong style="font-size:15px;color:var(--text-primary);">Add New Company</strong>
      <span class="cell-sub">Create another company &amp; allocate vehicles</span>
    </button>`;

    grid.innerHTML = cardsHtml + addCard;
  }

  function renderAdminCompanies() {
    const container = $('#admin-companies-container');
    const countBadge = $('#admin-companies-count');
    if (!container) return;

    const companies = (state.data.companies && state.data.companies.length > 0)
      ? state.data.companies
      : [{ id: 'comp_dsb', name: 'DSB Borewells', code: 'DSB', disabled: false }];
    if (countBadge) {
      countBadge.textContent = `${companies.length} ${companies.length === 1 ? 'Company' : 'Companies'}`;
    }

    const trucks = state.data.trucks || [];
    const accounts = state.accounts || [];

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Company</th>
            <th>Status</th>
            <th>Vehicles</th>
            <th>Users</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${companies
            .map((c) => {
              const isDisabled = Boolean(c.disabled);
              const companyUsers = accounts.filter((a) => a.role !== 'admin' && (a.companyId || 'comp_dsb') === c.id);
              const vCount = trucks.filter((t) => (t.companyId || 'comp_dsb') === c.id).length;
              const uCount = companyUsers.length;
              const canDelete = c.id !== 'comp_dsb';
              const statusBadge = isDisabled
                ? `<span class="status-badge status-expired"><span class="status-dot"></span>Disabled</span>`
                : `<span class="status-badge status-valid"><span class="status-dot"></span>Active</span>`;
              const userPills = companyUsers.length
                ? `<div class="company-users-pills">${companyUsers.map((u) => `<span class="company-badge">${escapeHtml(u.userId)}</span>`).join('')}</div>`
                : '';
              return `<tr>
                <td><strong>${escapeHtml(c.name)}</strong> <span class="company-badge">${escapeHtml(c.code || 'CMP')}</span>${userPills}</td>
                <td>${statusBadge}</td>
                <td>${vCount}</td>
                <td>${uCount}</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-secondary btn-sm" data-focus-company="${escapeHtml(c.id)}">View Fleet</button>
                    <button type="button" class="btn ${isDisabled ? 'btn-primary' : 'btn-danger-outline'} btn-sm" data-toggle-company="${escapeHtml(c.id)}" data-next-disabled="${!isDisabled}">${isDisabled ? 'Enable' : 'Disable'}</button>
                    ${canDelete ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-company="${escapeHtml(c.id)}">Delete</button>` : ''}
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderAllocateVehicleCheckboxes(companyId, selectedIds = []) {
    const listEl = $('#allocate-vehicles-list');
    const countEl = $('#allocate-selected-count');
    if (!listEl) return;

    const selectedSet = new Set(selectedIds);
    const companyTrucks = (state.data.trucks || []).filter((t) => (t.companyId || 'comp_dsb') === companyId);

    if (companyTrucks.length === 0) {
      listEl.innerHTML = `<div class="cell-sub" style="padding:12px;text-align:center;">No vehicles in this company yet. Add vehicles to this company first.</div>`;
      if (countEl) countEl.textContent = '0';
      return;
    }

    listEl.innerHTML = companyTrucks
      .map((t) => {
        const checked = selectedSet.has(t.id);
        return `<label class="allocate-vehicle-item">
          <span class="allocate-vehicle-left">
            <input type="checkbox" class="allocate-vehicle-cb" value="${escapeHtml(t.id)}" ${checked ? 'checked' : ''}>
            <span class="allocate-vehicle-plate">${escapeHtml(t.plate)}</span>
            <span class="allocate-vehicle-name">${escapeHtml(t.name)}</span>
          </span>
          <span class="allocate-vehicle-type">${escapeHtml(t.type || 'Vehicle')}</span>
        </label>`;
      })
      .join('');

    if (countEl) {
      countEl.textContent = String(listEl.querySelectorAll('.allocate-vehicle-cb:checked').length);
    }
  }

  function openAllocateVehiclesModal(userId) {
    const acc = (state.accounts || []).find((a) => a.userId === userId);
    if (!acc) return;
    populateCompanySelects();
    $('#allocate-target-userid').value = acc.userId;
    $('#allocate-modal-subtitle').textContent = `Assign company and specific vehicles for "${acc.userId}".`;
    const compId = acc.companyId || 'comp_dsb';
    if ($('#allocate-user-company')) $('#allocate-user-company').value = compId;
    renderAllocateVehicleCheckboxes(compId, acc.allocatedVehicleIds || []);
    openModal('allocate-vehicles-modal');
  }

  function openUserPermissionsModal(userId) {
    const acc = (state.accounts || []).find((a) => a.userId === userId);
    if (!acc || acc.role === 'admin') return;
    $('#perms-target-userid').value = acc.userId;
    $('#perms-modal-subtitle').textContent = `Enable or disable access permissions for "${acc.userId}".`;
    const perms = acc.permissions || {};
    const listEl = $('#perms-modal-list');
    if (listEl) {
      listEl.innerHTML = PERMISSION_DEFS.map((p) => {
        const checked = Boolean(perms[p.key]);
        return `<label class="perm-modal-row">
          <div class="perm-modal-info">
            <span class="perm-modal-title">${escapeHtml(p.label)}</span>
            <span class="perm-modal-desc">${escapeHtml(p.desc)}</span>
          </div>
          <input type="checkbox" class="perm-modal-cb" value="${escapeHtml(p.key)}" ${checked ? 'checked' : ''}>
        </label>`;
      }).join('');
    }
    openModal('user-permissions-modal');
  }

  function buildUsersTableHtml(accountsList, inputPrefix = 'cred') {
    const mainAdmin = isMainAdmin();
    return `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>User ID</th>
            <th>Role</th>
            <th>Company</th>
            <th>Allocated Vehicles</th>
            <th>Permissions</th>
            <th>Password</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${accountsList
            .map((acc) => {
              const isUserDisabled = Boolean(acc.disabled);
              const roleBadge =
                acc.role === 'admin'
                  ? `<span class="status-badge status-valid"><span class="status-dot"></span>Super Admin (Jack)</span>`
                  : acc.role === 'subadmin'
                    ? `<span class="status-badge status-info"><span class="status-dot"></span>Sub-Admin (Owner)</span>`
                    : `<span class="status-badge status-warning"><span class="status-dot"></span>User (Worker)</span>`;
              const statusPill = isUserDisabled
                ? ` <span class="status-badge status-expired"><span class="status-dot"></span>Disabled</span>`
                : '';
              const compLabel =
                acc.role === 'admin'
                  ? '<span class="company-badge">All Companies</span>'
                  : `<span class="company-badge">${escapeHtml(getCompanyById(acc.companyId || 'comp_dsb').name)}</span>`;
              const allocCount = Array.isArray(acc.allocatedVehicleIds) ? acc.allocatedVehicleIds.length : 0;
              const perms = acc.permissions || {};
              const enabledPerms = acc.role === 'admin'
                ? PERMISSION_DEFS.length
                : PERMISSION_DEFS.filter((p) => Boolean(perms[p.key])).length;
              const allocCell =
                acc.role === 'admin'
                  ? '<span class="cell-sub">All Vehicles</span>'
                  : perms.viewAllCompanyVehicles
                    ? '<span class="cell-sub">All Company Vehicles</span>'
                    : `<span class="cell-sub">${allocCount} ${allocCount === 1 ? 'Vehicle' : 'Vehicles'}</span>`;
              const permCell =
                acc.role === 'admin'
                  ? '<span class="company-badge">Full Access</span>'
                  : `<span class="company-badge">${enabledPerms}/${PERMISSION_DEFS.length} Enabled</span>`;
              const passCell = mainAdmin
                ? `<input type="text" class="form-control form-control-sm" data-cred-input="${escapeHtml(inputPrefix + ':' + acc.userId)}" value="${escapeHtml(acc.password)}" style="min-width:120px;max-width:170px;">`
                : `<span class="cell-sub">••••••••</span>`;
              const canRemove = mainAdmin && acc.userId !== 'jack' && acc.userId !== (state.auth && state.auth.userId);
              return `<tr>
                <td><strong>${escapeHtml(acc.userId)}</strong>${statusPill}</td>
                <td>${roleBadge}</td>
                <td>${compLabel}</td>
                <td>${allocCell}</td>
                <td>${permCell}</td>
                <td>${passCell}</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    ${mainAdmin && acc.role !== 'admin' ? `<button type="button" class="btn btn-secondary btn-sm" data-edit-permissions="${escapeHtml(acc.userId)}">Permissions</button>` : ''}
                    ${mainAdmin && acc.role !== 'admin' ? `<button type="button" class="btn btn-secondary btn-sm" data-allocate-user="${escapeHtml(acc.userId)}">Move / Allocate</button>` : ''}
                    ${mainAdmin ? `<button type="button" class="btn btn-primary btn-sm" data-save-cred-pass="${escapeHtml(acc.userId)}" data-cred-prefix="${escapeHtml(inputPrefix)}">Save Password</button>` : ''}
                    ${mainAdmin && acc.role !== 'admin' ? `<button type="button" class="btn ${isUserDisabled ? 'btn-primary' : 'btn-danger-outline'} btn-sm" data-toggle-user="${escapeHtml(acc.userId)}" data-next-disabled="${!isUserDisabled}">${isUserDisabled ? 'Enable' : 'Disable'}</button>` : ''}
                    ${canRemove ? `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-cred-user="${escapeHtml(acc.userId)}">Remove</button>` : ''}
                    ${!mainAdmin && !canRemove ? '<span class="cell-sub">—</span>' : ''}
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderAdminCreds() {
    const container = $('#admin-login-creds-container');
    const countBadge = $('#admin-creds-count');
    if (!container) return;

    const accounts =
      state.accounts && state.accounts.length > 0
        ? state.accounts
        : Object.entries(AUTH_ACCOUNTS).map(([id, info]) => ({
            userId: id,
            role: info.role,
            companyId: info.role === 'admin' ? null : 'comp_dsb',
            allocatedVehicleIds: [],
            permissions: {},
            disabled: false,
            password: info.password
          }));

    const userCount = accounts.filter((a) => a.role === 'user').length;
    if (countBadge) {
      countBadge.textContent = `${accounts.length} Accounts (${userCount} Users)`;
    }

    const roleSelect = $('#admin-new-userrole');
    if (roleSelect) {
      const subOpt = roleSelect.querySelector('option[value="subadmin"]');
      if (subOpt) subOpt.hidden = !isMainAdmin();
      if (!isMainAdmin()) roleSelect.value = 'user';
    }

    container.innerHTML = buildUsersTableHtml(accounts, 'cred');
  }

  function renderAdminArchived() {
    const container = $('#admin-archived-container');
    const countBadge = $('#admin-archived-count');
    if (!container) return;
    const logs = state.archiveLogs || [];
    if (countBadge) {
      countBadge.textContent = `${logs.length} ${logs.length === 1 ? 'Item' : 'Items'}`;
    }
    if (logs.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'archive',
        title: 'No deleted items archived yet',
        desc: 'Whenever a company, vehicle, driver, or document is deleted, a permanent audit record appears here for Super Admin.'
      });
      return;
    }
    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Deleted Item</th>
            <th>Company</th>
            <th>Deleted By</th>
            <th>Date &amp; Time</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          ${logs
            .map((item) => {
              const dt = new Date(item.deletedAt || Date.now()).toLocaleString('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short'
              });
              return `<tr>
                <td><span class="company-badge">${escapeHtml((item.entityType || 'item').toUpperCase())}</span></td>
                <td><strong>${escapeHtml(item.label || '—')}</strong></td>
                <td>${escapeHtml(item.companyName || '—')}</td>
                <td><strong>${escapeHtml(item.deletedBy || '—')}</strong></td>
                <td>${escapeHtml(dt)}</td>
                <td><span class="cell-sub">${escapeHtml(item.details || '—')}</span></td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function populateAgentVehicleSelect(selectedValue = '') {
    const sel = $('#agent-target-vehicle');
    if (!sel) return;
    const trucks = state.data.trucks || [];
    const opts = trucks.map(
      (t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.plate)} — ${escapeHtml(t.name)}</option>`
    );
    opts.push('<option value="__new__">+ Create New Vehicle</option>');
    sel.innerHTML = opts.join('');
    if (selectedValue) sel.value = selectedValue;
  }

  function toggleAgentFormFields() {
    const docType = $('#agent-doc-type')?.value || 'insurance';
    const targetVal = $('#agent-target-vehicle')?.value || '';
    const isDriver = docType === 'driver_licence';
    const isNewVehicle = !isDriver && targetVal === '__new__';

    if ($('#agent-target-vehicle-group')) $('#agent-target-vehicle-group').hidden = isDriver;
    if ($('#agent-driver-name-group')) $('#agent-driver-name-group').hidden = !isDriver;
    if ($('#agent-new-plate-group')) $('#agent-new-plate-group').hidden = !isNewVehicle;
    if ($('#agent-new-vehicle-type-group')) $('#agent-new-vehicle-type-group').hidden = !isNewVehicle;
  }

  function renderAdminPendingRequests() {
    const container = $('#admin-pending-requests-container');
    const countEl = $('#admin-pending-count');
    if (!container) return;

    const pending = (state.pendingRequests || []).filter((r) => r.status === 'pending');
    if (countEl) countEl.textContent = `${pending.length} Pending`;

    if (pending.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'inbox',
        title: 'No pending document approvals',
        desc: 'When Users submit documents from Add Document, they will appear here for your approval.'
      });
      return;
    }

    const typeLabels = {
      delete_request: 'DELETE REQUEST',
      insurance: 'Insurance Policy',
      rc: 'Registration Certificate (RC)',
      driver_licence: 'Driver Licence',
      puc: 'PUC Certificate',
      fitness: 'Fitness Certificate',
      road_tax: 'Road Tax',
      national_permit: 'National Permit',
      state_permit: 'State Permit',
      other: 'Other Document'
    };

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Submitted By</th>
            <th>Document &amp; Target</th>
            <th>Doc No. &amp; Dates</th>
            <th>File</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${pending
            .map((req) => {
              const dt = new Date(req.submittedAt);
              const when = Number.isNaN(dt.getTime())
                ? '—'
                : dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
              const truck = req.targetVehicleId && req.targetVehicleId !== '__new__' ? getTruckById(req.targetVehicleId) : null;
              const targetText =
                req.docType === 'driver_licence'
                  ? `Driver: ${req.driverName || 'New Driver'}`
                  : truck
                    ? `${truck.plate} (${truck.name})`
                    : `+ New: ${req.newPlate || 'Unspecified'} (${req.newVehicleType || 'Truck'})`;
              const fileBtn = req.attachment && req.attachment.dataUrl
                ? `<button type="button" class="btn btn-secondary btn-sm" data-preview-pending="${escapeHtml(req.id)}">View File</button>`
                : '<span class="cell-sub">No file</span>';
              return `<tr>
                <td>
                  <strong>${escapeHtml(req.submittedBy)}</strong>
                  <div class="cell-sub">${escapeHtml(when)}</div>
                </td>
                <td>
                  <div class="cell-primary">${escapeHtml(typeLabels[req.docType] || req.docType)}</div>
                  <div class="cell-sub">${escapeHtml(targetText)}</div>
                  ${req.notes ? `<div class="cell-sub">${escapeHtml(req.notes)}</div>` : ''}
                </td>
                <td class="tabular">
                  <div>${escapeHtml(req.docNumber || '—')}</div>
                  <div class="cell-sub">${escapeHtml(formatDisplayDate(req.issueDate))} → ${escapeHtml(formatDisplayDate(req.expiryDate))}</div>
                  ${req.insurer ? `<div class="cell-sub">${escapeHtml(req.insurer)}</div>` : ''}
                </td>
                <td>${fileBtn}</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary btn-sm" data-approve-req="${escapeHtml(req.id)}">Approve</button>
                    <button type="button" class="btn btn-danger-outline btn-sm" data-reject-req="${escapeHtml(req.id)}">Reject</button>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function setAdminAccessTab(tab = 'all') {
    const activeTab = tab || 'all';
    state.adminAccessTab = activeTab;
    const onlyTpl = !isAdmin() && getUserPerm('editTemplate');
    const resolvedTab = onlyTpl ? 'template' : activeTab;

    $$('[data-admin-tab]').forEach((btn) => {
      const isAct = btn.getAttribute('data-admin-tab') === resolvedTab;
      btn.classList.toggle('is-active', isAct);
    });
    $$('[data-admin-subnav]').forEach((btn) => {
      const isAct = state.currentView === 'admin-access' && btn.getAttribute('data-admin-subnav') === resolvedTab;
      btn.classList.toggle('is-active', isAct);
    });

    const subtabsEl = $('#admin-access-subtabs');
    if (subtabsEl) subtabsEl.hidden = onlyTpl;

    $$('#view-admin-access [data-admin-panel]').forEach((panel) => {
      const key = panel.getAttribute('data-admin-panel');
      if (key === 'companies' && !isMainAdmin()) {
        panel.hidden = true;
        return;
      }
      panel.hidden = resolvedTab !== 'all' && key !== resolvedTab;
    });
  }

  function renderAdminAccessView() {
    const canEditTpl = isMainAdmin() || getUserPerm('editTemplate');
    if (!isAdmin() && !canEditTpl) return;
    const onlyTpl = !isAdmin() && canEditTpl;

    populateCompanySelects();
    if (!onlyTpl) {
      renderAdminCompanies();
      renderAdminLoginLogs();
      renderAdminCreds();
      renderAdminPendingRequests();
      if (isMainAdmin()) renderAdminArchived();
      populateAgentVehicleSelect();
      toggleAgentFormFields();
    }
    populateBillTemplateForm();
    setAdminAccessTab(state.adminAccessTab || 'all');
  }

  function populateUserReqVehicleSelect() {
    const sel = $('#user-req-vehicle');
    if (!sel) return;
    const trucks = state.data.trucks || [];
    const opts = trucks.map(
      (t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.plate)} — ${escapeHtml(t.name)}</option>`
    );
    opts.push('<option value="__new__">+ New Vehicle</option>');
    sel.innerHTML = opts.join('');
  }

  function toggleUserReqFields() {
    const docType = $('#user-req-doctype')?.value || 'insurance';
    const targetVal = $('#user-req-vehicle')?.value || '';
    const isDriver = docType === 'driver_licence';
    const isNewVehicle = !isDriver && targetVal === '__new__';

    if ($('#user-req-vehicle-group')) $('#user-req-vehicle-group').hidden = isDriver;
    if ($('#user-req-driver-name-group')) $('#user-req-driver-name-group').hidden = !isDriver;
    if ($('#user-req-driver-phone-group')) $('#user-req-driver-phone-group').hidden = !isDriver;
    if ($('#user-req-new-plate-group')) $('#user-req-new-plate-group').hidden = !isNewVehicle;
    if ($('#user-req-new-vtype-group')) $('#user-req-new-vtype-group').hidden = !isNewVehicle;
  }

  function renderUserMyRequests() {
    const container = $('#user-my-requests-container');
    if (!container) return;
    const list = isAdmin() ? (state.pendingRequests || []) : (state.myRequests || []);
    if (list.length === 0) {
      container.innerHTML = renderEmptyState({
        icon: 'clock',
        title: 'No submissions yet',
        desc: 'Submit a vehicle document or driver licence on the left to send it to Admin for approval.'
      });
      return;
    }

    container.innerHTML = `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Document</th>
            <th>Number</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((r) => {
              const badge =
                r.status === 'approved'
                  ? '<span class="status-badge status-valid"><span class="status-dot"></span>Approved</span>'
                  : r.status === 'rejected'
                    ? '<span class="status-badge status-expired"><span class="status-dot"></span>Rejected</span>'
                    : '<span class="status-badge status-warning"><span class="status-dot"></span>Pending Admin</span>';
              const target = r.docType === 'driver_licence' ? (r.driverName || 'Driver') : (r.newPlate || (getTruckById(r.targetVehicleId)?.plate) || 'Vehicle');
              return `<tr>
                <td>
                  <strong>${escapeHtml(r.docType.replace('_', ' ').toUpperCase())}</strong>
                  <div class="cell-sub">${escapeHtml(target)}</div>
                </td>
                <td class="tabular">${escapeHtml(r.docNumber || '—')}</td>
                <td>${badge}</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderAddDocumentView() {
    populateUserReqVehicleSelect();
    toggleUserReqFields();
    renderUserMyRequests();
  }

  function initUserSubmitDoc() {
    const form = $('#user-submit-doc-form');
    const fileInput = $('#user-req-file');
    const fileNote = $('#user-req-file-note');
    if (!form) return;

    let userPendingAttachment = null;

    $('#user-req-doctype')?.addEventListener('change', toggleUserReqFields);
    $('#user-req-vehicle')?.addEventListener('change', toggleUserReqFields);

    fileInput?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) {
        userPendingAttachment = null;
        if (fileNote) fileNote.textContent = 'Optional: PDF or Photo (images are auto-compressed).';
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        let dataUrl = reader.result;
        if (file.type.startsWith('image/')) {
          dataUrl = await new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement('canvas');
              const maxDim = 1400;
              let { width, height } = img;
              if (width > maxDim || height > maxDim) {
                const ratio = Math.min(maxDim / width, maxDim / height);
                width = Math.round(width * ratio);
                height = Math.round(height * ratio);
              }
              canvas.width = width;
              canvas.height = height;
              canvas.getContext('2d').drawImage(img, 0, 0, width, height);
              let q = 0.78;
              let out = canvas.toDataURL('image/jpeg', q);
              while (out.length * 0.75 > 240 * 1024 && q > 0.4) {
                q -= 0.1;
                out = canvas.toDataURL('image/jpeg', q);
              }
              resolve(out);
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
          });
        }
        const approxBytes = Math.round(dataUrl.length * 0.75);
        if (approxBytes > MAX_ATTACHMENT_BYTES) {
          userPendingAttachment = null;
          if (fileNote) fileNote.textContent = 'File is over 300 KB. Details will be submitted without the file.';
          showToast('File over 300 KB — details will submit without file.', 'warning');
        } else {
          userPendingAttachment = {
            name: file.name,
            size: approxBytes,
            type: file.type || 'application/octet-stream',
            dataUrl
          };
          if (fileNote) fileNote.textContent = `Ready: ${file.name} (${formatFileSize(approxBytes)})`;
        }
      };
      reader.readAsDataURL(file);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.auth || !state.auth.token) return;

      const docType = $('#user-req-doctype').value;
      const targetVehicleId = $('#user-req-vehicle').value;
      const newPlate = ($('#user-req-new-plate')?.value || '').trim().toUpperCase();
      const newVehicleType = $('#user-req-new-vtype')?.value || 'Borewell Rig Truck';
      const driverName = ($('#user-req-driver-name')?.value || '').trim();
      const driverPhone = ($('#user-req-driver-phone')?.value || '').trim();
      const docNumber = ($('#user-req-number')?.value || '').trim();
      const insurer = ($('#user-req-insurer')?.value || '').trim();
      const issueDate = $('#user-req-issue')?.value || '';
      const expiryDate = $('#user-req-expiry')?.value || '';
      const notes = ($('#user-req-notes')?.value || '').trim();

      if (docType !== 'driver_licence' && targetVehicleId === '__new__' && !newPlate) {
        showToast('Please enter the New Vehicle Plate.', 'warning');
        return;
      }
      if (docType === 'driver_licence' && !driverName) {
        showToast('Please enter the Driver Name.', 'warning');
        return;
      }

      const btn = $('#user-req-submit-btn');
      if (btn) btn.disabled = true;

      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`,
            ...(state.auth.loginAt ? { 'X-DSB-Login-At': String(state.auth.loginAt) } : {})
          },
          body: JSON.stringify({
            action: 'submitRequest',
            request: {
              docType,
              targetVehicleId,
              newPlate,
              newVehicleType,
              driverName,
              driverPhone,
              docNumber,
              insurer,
              issueDate,
              expiryDate,
              notes,
              attachment: userPendingAttachment
            }
          })
        });
        const payload = await res.json();
        if (res.ok && payload.request) {
          state.myRequests = [payload.request, ...(state.myRequests || [])];
          userPendingAttachment = null;
          form.reset();
          if (fileNote) fileNote.textContent = 'Optional: PDF or Photo (images are auto-compressed).';
          toggleUserReqFields();
          renderUserMyRequests();
          refreshIcons();
          showToast('Submitted to Admin for approval!');
        } else {
          showToast((payload && payload.error) || 'Failed to submit request.', 'error');
        }
      } catch (err) {
        console.warn('Submit request failed:', err);
        showToast('Offline: could not submit to Admin.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  function initAdminAccess() {
    const dropzone = $('#agent-dropzone');
    const fileInput = $('#agent-file-input');
    const statusBox = $('#agent-status-box');
    const resultForm = $('#agent-result-form');
    const resetBtn = $('#agent-reset-btn');
    const refreshLogsBtn = $('#refresh-login-logs-btn');
    const clearLogsBtn = $('#clear-login-logs-btn');

    let pendingAttachment = null;

    function loadExternalScript(src) {
      return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
          resolve();
          return;
        }
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error(`Failed to load ${src}`));
        document.head.appendChild(s);
      });
    }

    function readFileAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    function compressImageDataUrl(dataUrl, maxBytes = 240 * 1024) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          let quality = 0.78;
          let out = canvas.toDataURL('image/jpeg', quality);
          while (out.length * 0.75 > maxBytes && quality > 0.4) {
            quality -= 0.1;
            out = canvas.toDataURL('image/jpeg', quality);
          }
          resolve(out);
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      });
    }

    async function extractPdfText(file) {
      await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
      const pdfjs = window.pdfjsLib;
      if (!pdfjs) return '';
      pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;
      let text = '';
      const pages = Math.min(doc.numPages, 4);
      for (let i = 1; i <= pages; i += 1) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        text += ' ' + content.items.map((it) => it.str).join(' ');
      }
      return text;
    }

    async function extractImageText(dataUrl) {
      await loadExternalScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      if (!window.Tesseract) return '';
      const { data } = await window.Tesseract.recognize(dataUrl, 'eng');
      return (data && data.text) || '';
    }

    function parseIndianDate(str) {
      const m = str.match(/(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
      if (!m) return '';
      const [, dd, mm, yyyy] = m;
      const y = Number(yyyy);
      const mo = Number(mm);
      const d = Number(dd);
      if (y < 1990 || y > 2050 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
      return `${yyyy}-${mm}-${dd}`;
    }

    function analyzeDocumentText(rawText, fileName = '') {
      const text = `${rawText || ''} ${fileName}`.replace(/\s+/g, ' ');
      const lower = text.toLowerCase();

      // 1. Detect Document Type
      let docType = 'other';
      if (/(driving\s*licen[cs]e|dl\s*no|learner.*licen|transport.*hmv|authorisation to drive)/i.test(lower)) {
        docType = 'driver_licence';
      } else if (/(policy\s*no|certificate of insurance|new india|united india|royal sundaram|shriram general|national insurance|iffco|bajaj allianz|hdfc ergo|icici lombard|oriental insurance|idv|own damage)/i.test(lower)) {
        docType = 'insurance';
      } else if (/(registration\s*certificate|form\s*23|rc\s*book|chassis\s*no|engine\s*no|registering authority|date of regn)/i.test(lower)) {
        docType = 'rc';
      } else if (/(pollution|puc\b|emission)/i.test(lower)) {
        docType = 'puc';
      } else if (/(fitness\s*certificate|form\s*38|\bfc\b)/i.test(lower)) {
        docType = 'fitness';
      } else if (/(road\s*tax|mv\s*tax|tax\s*receipt)/i.test(lower)) {
        docType = 'road_tax';
      } else if (/(national\s*permit)/i.test(lower)) {
        docType = 'national_permit';
      } else if (/(state\s*permit|goods\s*carriage\s*permit)/i.test(lower)) {
        docType = 'state_permit';
      }

      // 2. Detect Vehicle Registration Plate
      const plateMatches = text.toUpperCase().match(/\b[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{3,4}\b/g) || [];
      let detectedPlate = '';
      let matchedTruck = null;
      for (const rawPlate of plateMatches) {
        const norm = rawPlate.replace(/[^A-Z0-9]/g, '');
        const found = (state.data.trucks || []).find(
          (t) => (t.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === norm
        );
        if (found) {
          matchedTruck = found;
          detectedPlate = found.plate;
          break;
        }
        if (!detectedPlate && norm.length >= 8) {
          detectedPlate = rawPlate.replace(/\s+/g, '-');
        }
      }

      // 3. Detect Document / Policy / Licence Number
      let docNumber = '';
      const policyMatch = text.match(/(?:Policy\s*(?:No|Number)|Certificate\s*No|Receipt\s*No|DL\s*No|Licence\s*No)\s*[:.#-]?\s*([A-Z0-9\/-]{6,26})/i);
      if (policyMatch) docNumber = policyMatch[1].trim();

      // 4. Detect Insurer / Authority
      let insurer = '';
      const insurers = [
        'The New India Assurance Co. Ltd.',
        'United India Insurance Co. Ltd.',
        'Royal Sundaram General Insurance',
        'Shriram General Insurance Co. Ltd.',
        'National Insurance Co. Ltd.',
        'IFFCO-TOKIO General Insurance',
        'Bajaj Allianz General Insurance',
        'HDFC ERGO General Insurance',
        'ICICI Lombard General Insurance',
        'Oriental Insurance Co. Ltd.'
      ];
      for (const ins of insurers) {
        if (lower.includes(ins.split(' ')[0].toLowerCase()) && lower.includes(ins.split(' ')[1].toLowerCase())) {
          insurer = ins;
          break;
        }
      }

      // 5. Detect Dates (Issue & Expiry)
      const dateMatches = text.match(/\b\d{2}[\/\-]\d{2}[\/\-]\d{4}\b/g) || [];
      const parsedDates = [...new Set(dateMatches.map(parseIndianDate).filter(Boolean))].sort();
      const issueDate = parsedDates[0] || '';
      const expiryDate = parsedDates.length > 1 ? parsedDates[parsedDates.length - 1] : '';

      return { docType, matchedTruck, detectedPlate, docNumber, insurer, issueDate, expiryDate };
    }

    async function handleAgentFile(file) {
      if (!file || !isAdmin()) return;
      statusBox.hidden = false;
      resultForm.hidden = true;
      statusBox.textContent = `Analyzing "${file.name}"... Please wait.`;

      try {
        let rawDataUrl = await readFileAsDataUrl(file);
        let extractedText = '';

        if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          statusBox.textContent = `Reading PDF "${file.name}"...`;
          extractedText = await extractPdfText(file);
        } else if (file.type.startsWith('image/')) {
          statusBox.textContent = `Running OCR scan on image "${file.name}"...`;
          rawDataUrl = await compressImageDataUrl(rawDataUrl);
          extractedText = await extractImageText(rawDataUrl);
        }

        const approxBytes = Math.round(rawDataUrl.length * 0.75);
        pendingAttachment = approxBytes <= MAX_ATTACHMENT_BYTES
          ? { name: file.name, size: approxBytes, type: file.type || 'application/octet-stream', dataUrl: rawDataUrl }
          : null;

        const analysis = analyzeDocumentText(extractedText, file.name);
        populateAgentVehicleSelect(analysis.matchedTruck ? analysis.matchedTruck.id : '__new__');

        $('#agent-doc-type').value = analysis.docType;
        $('#agent-new-plate').value = analysis.detectedPlate || '';
        $('#agent-doc-number').value = analysis.docNumber || '';
        $('#agent-insurer').value = analysis.insurer || '';
        $('#agent-issue-date').value = analysis.issueDate || '';
        $('#agent-expiry-date').value = analysis.expiryDate || '';
        $('#agent-driver-name').value = '';
        toggleAgentFormFields();

        const attachNote = pendingAttachment
          ? 'File attached.'
          : 'File over 300 KB (details saved without raw file).';
        const canAutoSave =
          analysis.docType !== 'other' &&
          analysis.docType !== 'driver_licence' &&
          (Boolean(analysis.matchedTruck) || Boolean(analysis.detectedPlate));

        if (canAutoSave) {
          const savedTarget = applyAgentChanges(true);
          statusBox.innerHTML = `<strong>Auto-Analyzed &amp; Saved Live:</strong> Added <strong>${escapeHtml(analysis.docType.replace('_', ' ').toUpperCase())}</strong> to <strong>${escapeHtml(savedTarget)}</strong>. ${attachNote}`;
        } else {
          statusBox.innerHTML = `<strong>Analysis Complete:</strong> Detected <strong>${escapeHtml(analysis.docType.replace('_', ' ').toUpperCase())}</strong>. Please confirm target and click Save. ${attachNote}`;
        }
        resultForm.hidden = false;
        refreshIcons();
      } catch (err) {
        console.error('Smart Document Agent error:', err);
        statusBox.textContent = 'Could not auto-read this file. Please fill in the fields below manually.';
        populateAgentVehicleSelect();
        toggleAgentFormFields();
        resultForm.hidden = false;
      }
    }

    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) handleAgentFile(f);
        fileInput.value = '';
      });
    }

    if (dropzone) {
      ['dragenter', 'dragover'].forEach((evt) => {
        dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          dropzone.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach((evt) => {
        dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          dropzone.classList.remove('is-dragover');
        });
      });
      dropzone.addEventListener('drop', (e) => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handleAgentFile(f);
      });
    }

    $('#agent-doc-type')?.addEventListener('change', toggleAgentFormFields);
    $('#agent-target-vehicle')?.addEventListener('change', toggleAgentFormFields);

    resetBtn?.addEventListener('click', () => {
      pendingAttachment = null;
      statusBox.hidden = true;
      resultForm.hidden = true;
      resultForm.reset();
    });

    function applyAgentChanges(isAuto = false) {
      if (!isAdmin()) return '';

      const docType = $('#agent-doc-type').value;
      const docNumber = $('#agent-doc-number').value.trim();
      const insurer = $('#agent-insurer').value.trim();
      const issueDate = $('#agent-issue-date').value;
      const expiryDate = $('#agent-expiry-date').value;

      if (docType === 'driver_licence') {
        const driverName = $('#agent-driver-name').value.trim() || 'New Driver';
        state.data.drivers.unshift({
          id: uid('drv'),
          name: driverName,
          phone: '',
          address: '',
          licenceNumber: docNumber,
          licenceType: 'HMV / Transport',
          licenceIssueDate: issueDate,
          licenceExpiryDate: expiryDate,
          assignedTruckId: '',
          emergencyContact: '',
          notes: insurer ? `Authority: ${insurer}` : '',
          createdAt: toISODateLocal(getTodayLocal())
        });
        saveData();
        showToast(`Added driver "${driverName}" with licence to live server.`);
        if (!isAuto) {
          resultForm.hidden = true;
          statusBox.hidden = true;
          pendingAttachment = null;
        }
        renderCurrentView();
        return driverName;
      }

      const targetVal = $('#agent-target-vehicle').value;
      let truck = targetVal !== '__new__' ? getTruckById(targetVal) : null;

      if (!truck) {
        const newPlate = ($('#agent-new-plate').value || '').trim().toUpperCase();
        if (!newPlate) {
          showToast('Please enter a vehicle plate number.', 'warning');
          return '';
        }
        const newType = $('#agent-new-vehicle-type').value || 'Borewell Rig Truck';
        truck = {
          id: uid('trk'),
          plate: newPlate,
          name: newPlate,
          model: '',
          type: newType,
          notes: '',
          createdAt: toISODateLocal(getTodayLocal()),
          insurance: {
            company: docType === 'insurance' ? insurer : '',
            agentName: '',
            agentContact: '',
            policyNumber: docType === 'insurance' ? docNumber : '',
            startDate: docType === 'insurance' ? issueDate : '',
            expiryDate: docType === 'insurance' ? expiryDate : ''
          },
          documents: []
        };
        state.data.trucks.unshift(truck);
        populateAgentVehicleSelect(truck.id);
        toggleAgentFormFields();
      }

      const typeLabels = {
        insurance: 'Insurance',
        rc: 'Registration Certificate (RC)',
        puc: 'PUC Certificate',
        fitness: 'Fitness Certificate',
        road_tax: 'Road Tax',
        national_permit: 'National Permit',
        state_permit: 'State Permit',
        other: 'Other Document'
      };
      const label = typeLabels[docType] || 'Document';
      if (!Array.isArray(truck.documents)) truck.documents = [];

      const existingIdx = truck.documents.findIndex((d) => d.typeKey === docType);
      const newDoc = {
        id: existingIdx >= 0 ? truck.documents[existingIdx].id : uid('doc'),
        typeKey: docType,
        category: label,
        name: label,
        number: docNumber,
        issueDate,
        expiryDate,
        attachment: pendingAttachment || (existingIdx >= 0 ? truck.documents[existingIdx].attachment : null),
        isCustom: docType === 'rc' || docType === 'other'
      };

      if (existingIdx >= 0) {
        truck.documents[existingIdx] = newDoc;
      } else {
        truck.documents.push(newDoc);
      }

      if (docType === 'insurance') {
        truck.insurance = {
          ...(truck.insurance || {}),
          company: insurer || (truck.insurance && truck.insurance.company) || '',
          policyNumber: docNumber || (truck.insurance && truck.insurance.policyNumber) || '',
          startDate: issueDate || (truck.insurance && truck.insurance.startDate) || '',
          expiryDate: expiryDate || (truck.insurance && truck.insurance.expiryDate) || ''
        };
      }

      saveData();
      showToast(`${isAuto ? 'Auto-saved' : 'Saved'} ${label} to ${truck.plate} and synced live!`);
      if (!isAuto) {
        resultForm.hidden = true;
        statusBox.hidden = true;
        pendingAttachment = null;
      }
      renderCurrentView();
      return truck.plate;
    }

    resultForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      applyAgentChanges(false);
    });

    refreshLogsBtn?.addEventListener('click', () => {
      syncFromCloud(false);
      showToast('Login activity refreshed.', 'info');
    });

    async function sendForceLogout(targetUserId) {
      if (!isAdmin() || !state.auth || !state.auth.token) return;
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'forceLogout', targetUserId })
        });
        if (res.ok) {
          showToast(
            targetUserId === 'all'
              ? 'All active user sessions logged out.'
              : `Logged out "${targetUserId}" from all devices.`,
            'info'
          );
        } else {
          showToast('Could not log out user.', 'error');
        }
      } catch (err) {
        console.warn('Force logout failed:', err);
      }
    }

    $('#force-logout-all-btn')?.addEventListener('click', () => {
      sendForceLogout('all');
    });

    $('#admin-login-logs-container')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-force-logout]');
      if (!btn) return;
      sendForceLogout(btn.getAttribute('data-force-logout'));
    });

    async function createNewCompany(name, code) {
      if (!isMainAdmin() || !state.auth || !state.auth.token) return false;
      if (name.length < 2) {
        showToast('Company name must be at least 2 characters.', 'warning');
        return false;
      }
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'addCompany', name, code })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.companies)) {
          if (payload.updatedAt) state.cloudUpdatedAt = payload.updatedAt;
          state.data.companies = payload.companies;
          if (payload.company && payload.company.id) {
            state.selectedCompanyId = payload.company.id;
            state.portalCompanyId = payload.company.id;
          }
          populateCompanySelects();
          renderAdminCompanies();
          renderCompaniesHub();
          renderPortalCompanies();
          updateSidebarCounters();
          syncBranding();
          renderCurrentView();
          refreshIcons();
          showToast(`Added company "${name}"!`);
          return true;
        }
        showToast((payload && payload.error) || 'Could not add company.', 'error');
        return false;
      } catch (err) {
        console.warn('Add company failed:', err);
        showToast('Offline: could not add company.', 'error');
        return false;
      }
    }

    $('#topbar-add-company-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      $('#company-modal-form')?.reset();
      openModal('company-modal');
    });

    $('#company-modal-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = ($('#modal-company-name')?.value || '').trim();
      const code = ($('#modal-company-code')?.value || '').trim().toUpperCase();
      if (await createNewCompany(name, code)) {
        closeModal('company-modal');
      }
    });

    $('#admin-company-filter')?.addEventListener('change', (e) => {
      if (e.target.value === '__add_company__') {
        e.target.value = state.selectedCompanyId || 'all';
        if (isMainAdmin()) {
          $('#company-modal-form')?.reset();
          openModal('company-modal');
        }
        return;
      }
      state.selectedCompanyId = e.target.value || 'all';
      syncBranding();
      renderCurrentView();
      refreshIcons();
    });

    $('#admin-add-company-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = ($('#admin-new-company-name')?.value || '').trim();
      const code = ($('#admin-new-company-code')?.value || '').trim().toUpperCase();
      if (await createNewCompany(name, code)) {
        $('#admin-add-company-form').reset();
      }
    });

    async function toggleCompanyDisabled(companyId, disabled) {
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'toggleCompanyStatus', companyId, disabled })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.companies)) {
          if (payload.updatedAt) state.cloudUpdatedAt = payload.updatedAt;
          state.data.companies = payload.companies;
          populateCompanySelects();
          renderAdminCompanies();
          renderCompaniesHub();
          renderPortalCompanies();
          refreshIcons();
          const compName = getCompanyById(companyId).name;
          showToast(
            disabled ? `Disabled "${compName}" until re-enabled.` : `Enabled "${compName}"!`,
            disabled ? 'warning' : 'success'
          );
        } else {
          showToast((payload && payload.error) || 'Could not update company status.', 'error');
        }
      } catch (err) {
        console.warn('Toggle company failed:', err);
        showToast('Offline: could not update company status.', 'error');
      }
    }

    $('#companies-view-add-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      $('#company-modal-form')?.reset();
      openModal('company-modal');
    });

    $('#companies-hub-grid')?.addEventListener('click', (e) => {
      if (e.target.closest('#companies-hub-add-card-btn')) {
        if (!isMainAdmin()) return;
        $('#company-modal-form')?.reset();
        openModal('company-modal');
        return;
      }
      const delBtn = e.target.closest('[data-delete-company]');
      if (delBtn && isMainAdmin()) {
        e.stopPropagation();
        deleteCompanyById(delBtn.getAttribute('data-delete-company'));
        return;
      }
      const toggleBtn = e.target.closest('[data-toggle-company]');
      if (toggleBtn) {
        e.stopPropagation();
        const cid = toggleBtn.getAttribute('data-toggle-company');
        const nextDisabled = toggleBtn.getAttribute('data-next-disabled') === 'true';
        toggleCompanyDisabled(cid, nextDisabled);
        return;
      }
      const card = e.target.closest('[data-open-company]');
      if (card) {
        const cid = card.getAttribute('data-open-company');
        state.selectedCompanyId = cid;
        if ($('#admin-company-filter')) $('#admin-company-filter').value = cid;
        syncBranding();
        navigateTo('vehicle-sector');
      }
    });

    $('#admin-companies-container')?.addEventListener('click', async (e) => {
      const toggleBtn = e.target.closest('[data-toggle-company]');
      if (toggleBtn) {
        const cid = toggleBtn.getAttribute('data-toggle-company');
        const nextDisabled = toggleBtn.getAttribute('data-next-disabled') === 'true';
        toggleCompanyDisabled(cid, nextDisabled);
        return;
      }

      const focusBtn = e.target.closest('[data-focus-company]');
      if (focusBtn) {
        const cid = focusBtn.getAttribute('data-focus-company');
        state.selectedCompanyId = cid;
        if ($('#admin-company-filter')) $('#admin-company-filter').value = cid;
        syncBranding();
        navigateTo('vehicle-sector');
        return;
      }

      const delBtn = e.target.closest('[data-delete-company]');
      if (delBtn && isMainAdmin()) {
        deleteCompanyById(delBtn.getAttribute('data-delete-company'));
        return;
      }
    });

    $('#admin-add-user-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      const newUserId = ($('#admin-new-userid')?.value || '').trim();
      const newPassword = ($('#admin-new-userpass')?.value || '').trim();
      const role = $('#admin-new-userrole')?.value || 'user';
      const companyId = $('#admin-new-usercompany')?.value || 'comp_dsb';
      const permissions = {};
      $$('#admin-new-user-perms input[name="perm"]').forEach((cb) => {
        permissions[cb.value] = cb.checked;
      });
      if (!newUserId || newPassword.length < 3) {
        showToast('Enter a valid User ID and password (min 3 chars).', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'addUser', newUserId, newPassword, role, companyId, permissions })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.accounts)) {
          state.accounts = payload.accounts;
          renderAdminCreds();
          renderAdminCompanies();
          $('#admin-add-user-form').reset();
          showToast(`Added user "${newUserId}" under ${getCompanyById(companyId).name}!`);
        } else {
          showToast((payload && payload.error) || 'Could not add user.', 'error');
        }
      } catch (err) {
        console.warn('Add user failed:', err);
        showToast('Offline: could not add user.', 'error');
      }
    });

    $('#user-permissions-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      const targetUserId = $('#perms-target-userid')?.value;
      const permissions = {};
      $$('#perms-modal-list .perm-modal-cb').forEach((cb) => {
        permissions[cb.value] = cb.checked;
      });
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'updateUserPermissions', targetUserId, permissions })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.accounts)) {
          state.accounts = payload.accounts;
          renderAdminCreds();
          closeModal('user-permissions-modal');
          showToast(`Updated permissions for "${targetUserId}"!`);
        } else {
          showToast((payload && payload.error) || 'Could not update permissions.', 'error');
        }
      } catch (err) {
        console.warn('Permissions update failed:', err);
        showToast('Offline: could not save permissions.', 'error');
      }
    });

    $('#settings-own-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.auth || !state.auth.token) return;
      const newPassword = ($('#settings-own-new-password')?.value || '').trim();
      if (newPassword.length < 3) {
        showToast('Password must be at least 3 characters.', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'changeOwnPassword', newPassword })
        });
        const payload = await res.json();
        if (res.ok) {
          const newToken = btoa(`${state.auth.userId}:${newPassword}`);
          const remember = Boolean(localStorage.getItem(STORAGE_KEYS.AUTH));
          setAuthenticated({ ...state.auth, token: newToken }, remember);
          $('#settings-own-password-form').reset();
          showToast('Password updated successfully!');
        } else {
          showToast((payload && payload.error) || 'Could not update password.', 'error');
        }
      } catch (err) {
        console.warn('Own password update failed:', err);
        showToast('Offline: could not update password.', 'error');
      }
    });

    $('#allocate-user-company')?.addEventListener('change', (e) => {
      const targetUserId = $('#allocate-target-userid')?.value;
      const acc = (state.accounts || []).find((a) => a.userId === targetUserId);
      const selected = acc && acc.companyId === e.target.value ? (acc.allocatedVehicleIds || []) : [];
      renderAllocateVehicleCheckboxes(e.target.value, selected);
    });

    $('#allocate-vehicles-list')?.addEventListener('change', () => {
      const count = $$('#allocate-vehicles-list .allocate-vehicle-cb:checked').length;
      if ($('#allocate-selected-count')) $('#allocate-selected-count').textContent = String(count);
    });

    $('#allocate-select-all-btn')?.addEventListener('click', () => {
      const cbs = $$('#allocate-vehicles-list .allocate-vehicle-cb');
      cbs.forEach((cb) => { cb.checked = true; });
      if ($('#allocate-selected-count')) $('#allocate-selected-count').textContent = String(cbs.length);
    });

    $('#allocate-clear-all-btn')?.addEventListener('click', () => {
      $$('#allocate-vehicles-list .allocate-vehicle-cb').forEach((cb) => { cb.checked = false; });
      if ($('#allocate-selected-count')) $('#allocate-selected-count').textContent = '0';
    });

    $('#allocate-vehicles-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      const targetUserId = $('#allocate-target-userid')?.value;
      const companyId = $('#allocate-user-company')?.value || 'comp_dsb';
      const allocatedVehicleIds = $$('#allocate-vehicles-list .allocate-vehicle-cb:checked').map((cb) => cb.value);
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'updateUserAllocation', targetUserId, companyId, allocatedVehicleIds })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.accounts)) {
          state.accounts = payload.accounts;
          renderAdminCreds();
          renderAdminCompanies();
          renderPortalCompanies();
          closeModal('allocate-vehicles-modal');
          showToast(`Updated allocation for "${targetUserId}" (${allocatedVehicleIds.length} vehicles).`);
        } else {
          showToast((payload && payload.error) || 'Could not update allocation.', 'error');
        }
      } catch (err) {
        console.warn('Allocation update failed:', err);
        showToast('Offline: could not save allocation.', 'error');
      }
    });

    $('#portal-quick-add-user-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      const targetCid = state.portalCompanyId || 'comp_dsb';
      state.adminAccessTab = 'creds';
      navigateTo('admin-access');
      setTimeout(() => {
        if ($('#admin-new-usercompany')) $('#admin-new-usercompany').value = targetCid;
        $('#admin-new-userid')?.focus();
      }, 80);
    });

    $('#clear-archive-logs-btn')?.addEventListener('click', () => {
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      openConfirm({
        title: 'Clear Archived Log?',
        message: 'This will clear the audit log of deleted items.',
        confirmText: 'Clear Log',
        isDanger: true,
        onConfirm: async () => {
          try {
            const res = await fetch('/api/fleet', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${state.auth.token}`
              },
              body: JSON.stringify({ action: 'clearArchiveLogs' })
            });
            if (res.ok) {
              state.archiveLogs = [];
              renderAdminArchived();
              showToast('Archived log cleared.', 'info');
            }
          } catch {}
        }
      });
    });

    async function handleUsersTableClick(e) {
      const permBtn = e.target.closest('[data-edit-permissions]');
      if (permBtn && isMainAdmin()) {
        openUserPermissionsModal(permBtn.getAttribute('data-edit-permissions'));
        return;
      }

      const allocBtn = e.target.closest('[data-allocate-user]');
      if (allocBtn && isMainAdmin()) {
        openAllocateVehiclesModal(allocBtn.getAttribute('data-allocate-user'));
        return;
      }

      const toggleUserBtn = e.target.closest('[data-toggle-user]');
      if (toggleUserBtn && isMainAdmin() && state.auth && state.auth.token) {
        const targetUserId = toggleUserBtn.getAttribute('data-toggle-user');
        const disabled = toggleUserBtn.getAttribute('data-next-disabled') === 'true';
        try {
          const res = await fetch('/api/fleet', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Basic ${state.auth.token}`
            },
            body: JSON.stringify({ action: 'toggleUserStatus', targetUserId, disabled })
          });
          const payload = await res.json();
          if (res.ok && Array.isArray(payload.accounts)) {
            state.accounts = payload.accounts;
            renderAdminCreds();
            renderPortalCompanies();
            showToast(
              disabled ? `Disabled user "${targetUserId}".` : `Enabled user "${targetUserId}"!`,
              disabled ? 'warning' : 'success'
            );
          } else {
            showToast((payload && payload.error) || 'Could not update user status.', 'error');
          }
        } catch (err) {
          console.warn('Toggle user failed:', err);
        }
        return;
      }

      const delBtn = e.target.closest('[data-delete-cred-user]');
      if (delBtn && isMainAdmin() && state.auth && state.auth.token) {
        const targetUserId = delBtn.getAttribute('data-delete-cred-user');
        try {
          const res = await fetch('/api/fleet', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Basic ${state.auth.token}`
            },
            body: JSON.stringify({ action: 'deleteUser', targetUserId })
          });
          const payload = await res.json();
          if (res.ok && Array.isArray(payload.accounts)) {
            state.accounts = payload.accounts;
            renderAdminCreds();
            renderAdminCompanies();
            renderPortalCompanies();
            showToast(`Removed user "${targetUserId}".`, 'info');
          } else {
            showToast((payload && payload.error) || 'Could not remove user.', 'error');
          }
        } catch (err) {
          console.warn('Delete user failed:', err);
        }
        return;
      }

      const btn = e.target.closest('[data-save-cred-pass]');
      if (!btn || !isMainAdmin() || !state.auth || !state.auth.token) return;
      const targetUserId = btn.getAttribute('data-save-cred-pass');
      const prefix = btn.getAttribute('data-cred-prefix') || 'cred';
      const inputEl = $(`[data-cred-input="${prefix}:${targetUserId}"]`) || $(`[data-cred-input="${targetUserId}"]`);
      const newPassword = (inputEl ? inputEl.value : '').trim();
      if (newPassword.length < 3) {
        showToast('Password must be at least 3 characters.', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'updatePassword', targetUserId, newPassword })
        });
        if (res.ok) {
          const payload = await res.json();
          if (Array.isArray(payload.accounts)) {
            state.accounts = payload.accounts;
          }
          if (Array.isArray(payload.archiveLogs)) {
            state.archiveLogs = payload.archiveLogs;
          }
          if (Array.isArray(payload.pendingRequests)) {
            state.pendingRequests = payload.pendingRequests;
          }
          if (Array.isArray(payload.myRequests)) {
            state.myRequests = payload.myRequests;
          }
          if (targetUserId === state.auth.userId) {
            const newToken = btoa(`${targetUserId}:${newPassword}`);
            const remember = Boolean(localStorage.getItem(STORAGE_KEYS.AUTH));
            setAuthenticated({ ...state.auth, token: newToken }, remember);
          }
          renderAdminCreds();
          renderPortalCompanies();
          showToast(`Updated password for "${targetUserId}" live!`);
        } else {
          showToast('Failed to update password.', 'error');
        }
      } catch (err) {
        console.warn('Update password failed:', err);
        showToast('Offline: could not update password.', 'error');
      }
    }

    $('#admin-login-creds-container')?.addEventListener('click', handleUsersTableClick);
    $('#portal-company-users-container')?.addEventListener('click', handleUsersTableClick);

    $('#admin-pending-requests-container')?.addEventListener('click', async (e) => {
      if (!isAdmin() || !state.auth || !state.auth.token) return;

      const prevBtn = e.target.closest('[data-preview-pending]');
      if (prevBtn) {
        const reqId = prevBtn.getAttribute('data-preview-pending');
        const req = (state.pendingRequests || []).find((r) => r.id === reqId);
        if (!req || !req.attachment || !req.attachment.dataUrl) return;
        const att = req.attachment;
        $('#preview-modal-title').textContent = `${req.docType.toUpperCase()} — Submitted by ${req.submittedBy}`;
        $('#preview-modal-subtitle').textContent = `${att.name} (${formatFileSize(att.size)})`;
        const link = $('#preview-download-link');
        link.href = att.dataUrl;
        link.download = att.name;
        const body = $('#preview-modal-body');
        if ((att.type || '').startsWith('image/')) {
          body.innerHTML = `<img src="${escapeHtml(att.dataUrl)}" alt="${escapeHtml(att.name)}">`;
        } else if (att.type === 'application/pdf') {
          body.innerHTML = `<iframe src="${escapeHtml(att.dataUrl)}" title="${escapeHtml(att.name)}"></iframe>`;
        } else {
          body.innerHTML = `<p class="empty-desc">Click Download to view this file.</p>`;
        }
        openModal('preview-modal');
        return;
      }

      const approveBtn = e.target.closest('[data-approve-req]');
      const rejectBtn = e.target.closest('[data-reject-req]');
      if (!approveBtn && !rejectBtn) return;

      const reqId = (approveBtn || rejectBtn).getAttribute(approveBtn ? 'data-approve-req' : 'data-reject-req');
      const req = (state.pendingRequests || []).find((r) => r.id === reqId);
      if (!req) return;

      if (approveBtn) {
        if (req.docType === 'delete_request') {
          if (req.targetEntityType === 'driver') {
            const drv = getDriverById(req.targetEntityId);
            state.data.drivers = state.data.drivers.filter((d) => d.id !== req.targetEntityId);
            sendArchiveLog({
              entityType: 'deleted_driver',
              companyId: req.companyId || 'comp_dsb',
              companyName: getCompanyById(req.companyId || 'comp_dsb').name,
              label: drv ? drv.name : (req.driverName || req.targetEntityId),
              details: `Approved delete request from ${req.submittedBy}`
            });
          } else {
            const trk = getTruckById(req.targetEntityId);
            state.data.trucks = state.data.trucks.filter((t) => t.id !== req.targetEntityId);
            state.data.drivers.forEach((d) => {
              if (d.assignedTruckId === req.targetEntityId) d.assignedTruckId = '';
            });
            sendArchiveLog({
              entityType: 'deleted_vehicle',
              companyId: req.companyId || 'comp_dsb',
              companyName: getCompanyById(req.companyId || 'comp_dsb').name,
              label: trk ? `${trk.plate} (${trk.name})` : (req.newPlate || req.targetEntityId),
              details: `Approved delete request from ${req.submittedBy}`
            });
          }
          saveData();
        } else if (req.docType === 'driver_licence') {
          state.data.drivers.unshift({
            id: uid('drv'),
            name: req.driverName || 'New Driver',
            phone: req.driverPhone || '',
            address: '',
            licenceNumber: req.docNumber || '',
            licenceType: 'HMV / Transport',
            licenceIssueDate: req.issueDate || '',
            licenceExpiryDate: req.expiryDate || '',
            assignedTruckId: '',
            emergencyContact: '',
            notes: [req.insurer ? `Authority: ${req.insurer}` : '', req.notes].filter(Boolean).join(' · '),
            createdAt: toISODateLocal(getTodayLocal())
          });
        } else {
          let truck = req.targetVehicleId && req.targetVehicleId !== '__new__' ? getTruckById(req.targetVehicleId) : null;
          if (!truck) {
            const plate = (req.newPlate || 'NEW-VEHICLE').toUpperCase();
            truck = {
              id: uid('trk'),
              plate,
              name: plate,
              model: '',
              type: req.newVehicleType || 'Borewell Rig Truck',
              notes: req.notes || '',
              createdAt: toISODateLocal(getTodayLocal()),
              insurance: {
                company: req.docType === 'insurance' ? req.insurer : '',
                agentName: '',
                agentContact: '',
                policyNumber: req.docType === 'insurance' ? req.docNumber : '',
                startDate: req.docType === 'insurance' ? req.issueDate : '',
                expiryDate: req.docType === 'insurance' ? req.expiryDate : ''
              },
              documents: []
            };
            state.data.trucks.unshift(truck);
          }

          const typeLabels = {
            insurance: 'Insurance',
            rc: 'Registration Certificate (RC)',
            puc: 'PUC Certificate',
            fitness: 'Fitness Certificate',
            road_tax: 'Road Tax',
            national_permit: 'National Permit',
            state_permit: 'State Permit',
            other: 'Other Document'
          };
          const label = typeLabels[req.docType] || 'Document';
          if (!Array.isArray(truck.documents)) truck.documents = [];
          const existingIdx = truck.documents.findIndex((d) => d.typeKey === req.docType);
          const docObj = {
            id: existingIdx >= 0 ? truck.documents[existingIdx].id : uid('doc'),
            typeKey: req.docType,
            category: label,
            name: label,
            number: req.docNumber || '',
            issueDate: req.issueDate || '',
            expiryDate: req.expiryDate || '',
            attachment: req.attachment || (existingIdx >= 0 ? truck.documents[existingIdx].attachment : null),
            isCustom: req.docType === 'rc' || req.docType === 'other'
          };
          if (existingIdx >= 0) truck.documents[existingIdx] = docObj;
          else truck.documents.push(docObj);

          if (req.docType === 'insurance') {
            truck.insurance = {
              ...(truck.insurance || {}),
              company: req.insurer || (truck.insurance && truck.insurance.company) || '',
              policyNumber: req.docNumber || (truck.insurance && truck.insurance.policyNumber) || '',
              startDate: req.issueDate || (truck.insurance && truck.insurance.startDate) || '',
              expiryDate: req.expiryDate || (truck.insurance && truck.insurance.expiryDate) || ''
            };
          }
        }
        saveData();
      }

      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({
            action: 'reviewRequest',
            requestId: reqId,
            decision: approveBtn ? 'approved' : 'rejected'
          })
        });
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.pendingRequests)) {
          state.pendingRequests = payload.pendingRequests;
        } else {
          state.pendingRequests = (state.pendingRequests || []).map((r) =>
            r.id === reqId ? { ...r, status: approveBtn ? 'approved' : 'rejected' } : r
          );
        }
        updateSidebarCounters();
        renderAdminPendingRequests();
        refreshIcons();
        showToast(approveBtn ? 'Approved and added to live fleet!' : 'Request rejected.', approveBtn ? 'success' : 'info');
      } catch (err) {
        console.warn('Review request failed:', err);
      }
    });

    clearLogsBtn?.addEventListener('click', async () => {
      if (!isAdmin() || !state.auth || !state.auth.token) return;
      try {
        const res = await fetch('/api/fleet', {
          method: 'DELETE',
          headers: { Authorization: `Basic ${state.auth.token}` }
        });
        if (res.ok) {
          state.loginLogs = [];
          renderAdminLoginLogs();
          showToast('Login activity log cleared.', 'info');
        }
      } catch (err) {
        console.warn('Clear logs failed:', err);
      }
    });
  }

  /* -------------------------------------------------------------------
     PORTAL SELECTOR & QUOTATION / BILL CALCULATOR
     ------------------------------------------------------------------- */
  const DEFAULT_BILL_TEMPLATE = {
    companyName: 'DSB BOREWELLS',
    tagline: 'KRISHNAGIRI',
    depthLabel: 'Depth Total Cost',
    transportLabel: 'Transport',
    padiLabel: 'Padi',
    grandLabel: 'Grand Total',
    customFields: [],
    terms: ''
  };

  const DEFAULT_BILL_ROWS = [
    { id: 'r1', label: '0 – 300 ft', defaultQty: 300, kind: 'slab' },
    { id: 'r2', label: '300 – 400 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r3', label: '400 – 500 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r4', label: '500 – 600 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r5', label: '600 – 700 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r6', label: '700 – 800 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r7', label: '800 – 900 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r8', label: '900 – 1000 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r9', label: '1000 – 1100 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r10', label: '1100 – 1200 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r11', label: '1200 – 1300 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r12', label: '1300 – 1400 ft', defaultQty: 100, kind: 'slab' },
    { id: 'r13', label: '1400 – 1500 ft', defaultQty: 100, kind: 'slab' },
    { id: 'pvc1', label: 'PVC', defaultSub: '7', defaultQty: 100, kind: 'pvc' },
    { id: 'pvc2', label: 'PVC', defaultSub: '8', defaultQty: 100, kind: 'pvc' },
    { id: 'pvc3', label: 'PVC', defaultSub: '10', defaultQty: 100, kind: 'pvc' },
    { id: 'ms1', label: 'MS Pipe', defaultSub: '', defaultQty: 100, kind: 'ms' },
    { id: 'ms2', label: 'MS Collar', defaultSub: '', defaultQty: 100, kind: 'ms' },
    { id: 'ms3', label: 'MS Welding', defaultSub: '', defaultQty: 100, kind: 'ms' },
    { id: 'ex1', label: 'Extra Hour', defaultQty: 0, kind: 'extra' }
  ];

  function getActiveBillCompanyId(companyIdOverride = null) {
    if (!isMainAdmin()) {
      return (state.auth && state.auth.companyId) || 'comp_dsb';
    }
    if (companyIdOverride) return companyIdOverride;
    const selVal = $('#bill-company-select')?.value;
    if (selVal) return selVal;
    return state.selectedCompanyId && state.selectedCompanyId !== 'all' ? state.selectedCompanyId : 'comp_dsb';
  }

  function getBillTemplate(companyIdOverride = null) {
    const cid = getActiveBillCompanyId(companyIdOverride);
    const compName = !isMainAdmin()
      ? (state.data.companyName || getCompanyById(cid).name)
      : getCompanyById(cid).name;
    const map = state.data && state.data.billTemplates ? state.data.billTemplates : {};
    const raw = map[cid] || (cid === 'comp_dsb' && state.data ? state.data.billTemplate : null) || {};
    return {
      ...DEFAULT_BILL_TEMPLATE,
      ...raw,
      companyName: isMainAdmin() ? (raw.companyName || compName) : compName,
      showTransport: raw.showTransport !== false,
      showPadi: raw.showPadi !== false,
      rows: Array.isArray(raw.rows) ? raw.rows : clone(DEFAULT_BILL_ROWS),
      customFields: Array.isArray(raw.customFields) ? raw.customFields : []
    };
  }

  let renderBillRowsHook = null;

  function applyBillTemplate() {
    const tpl = getBillTemplate();
    const billLogo = $('#bill-sheet .bill-logo');
    if (billLogo) {
      billLogo.src = getActiveBrandLogoSrc(getActiveBillCompanyId());
    }
    if ($('#bill-company-name')) $('#bill-company-name').textContent = tpl.companyName;
    if ($('#bill-company-tagline')) {
      $('#bill-company-tagline').textContent = tpl.tagline;
      $('#bill-company-tagline').hidden = !tpl.tagline;
    }
    if ($('#bill-transport-row')) $('#bill-transport-row').hidden = !tpl.showTransport;
    if ($('#bill-padi-row')) $('#bill-padi-row').hidden = !tpl.showPadi;
    if ($('#bill-label-transport')) $('#bill-label-transport').textContent = `${tpl.transportLabel} (Rs.)`;
    if ($('#bill-label-padi')) $('#bill-label-padi').textContent = `${tpl.padiLabel} (Rs.)`;
    if ($('#bill-label-depth-sum')) $('#bill-label-depth-sum').textContent = tpl.depthLabel;
    if ($('#bill-label-extras-sum')) {
      const parts = [];
      if (tpl.showTransport) parts.push(tpl.transportLabel);
      if (tpl.showPadi) parts.push(tpl.padiLabel);
      if (tpl.customFields.length) parts.push('Extras');
      $('#bill-label-extras-sum').textContent = parts.length ? parts.join(' + ') : 'Extras';
    }
    if ($('#bill-label-grand-total')) $('#bill-label-grand-total').textContent = `${tpl.grandLabel} (Rs.)`;

    const customExtrasEl = $('#bill-custom-extras');
    if (customExtrasEl) {
      const prevValues = {};
      $$('[data-custom-extra]', customExtrasEl).forEach((inp) => {
        prevValues[inp.getAttribute('data-custom-extra')] = inp.value;
      });
      customExtrasEl.innerHTML = tpl.customFields
        .map(
          (f) => `
          <div class="bill-extra-row" style="margin-top:8px;">
            <label for="bill-cf-${escapeHtml(f.id)}">${escapeHtml(f.label)} (Rs.)</label>
            <input type="number" id="bill-cf-${escapeHtml(f.id)}" class="form-control form-control-sm bill-num-input" data-custom-extra="${escapeHtml(f.id)}" min="0" step="any" placeholder="0" value="${escapeHtml(prevValues[f.id] || '')}">
          </div>
        `
        )
        .join('');
    }

    const termsEl = $('#bill-terms-box');
    if (termsEl) {
      if (tpl.terms && tpl.terms.trim()) {
        termsEl.textContent = `Terms & Notes:\n${tpl.terms.trim()}`;
        termsEl.hidden = false;
      } else {
        termsEl.textContent = '';
        termsEl.hidden = true;
      }
    }

    if (typeof renderBillRowsHook === 'function') {
      renderBillRowsHook();
    }
  }

  let tempTemplateCustomFields = [];
  let tempTemplateRows = [];

  function renderTemplateRowsEditor() {
    const listEl = $('#tpl-rows-editor-list');
    if (!listEl) return;
    if (tempTemplateRows.length === 0) {
      listEl.innerHTML = '<span class="cell-sub" style="padding:8px;">No bill rows. Click "+ Add Bill Row" to add rows.</span>';
      return;
    }
    listEl.innerHTML = tempTemplateRows
      .map(
        (r, idx) => `
        <div class="tpl-row-tile">
          <input type="text" class="form-control form-control-sm" data-tpl-row-label="${idx}" value="${escapeHtml(r.label)}" placeholder="Row label (e.g. 0 - 300 ft)" required>
          <input type="number" class="form-control form-control-sm" data-tpl-row-qty="${idx}" value="${Number(r.defaultQty || 0)}" min="0" step="any" placeholder="Default ft/hr">
          <select class="form-control form-control-sm" data-tpl-row-kind="${idx}">
            <option value="slab" ${r.kind === 'slab' ? 'selected' : ''}>Depth Slab</option>
            <option value="pvc" ${r.kind === 'pvc' ? 'selected' : ''}>PVC Inch</option>
            <option value="ms" ${r.kind === 'ms' ? 'selected' : ''}>MS / Optional Note</option>
            <option value="extra" ${r.kind === 'extra' ? 'selected' : ''}>Extra Hour</option>
          </select>
          <button type="button" class="btn btn-danger-outline btn-sm" data-tpl-row-remove="${idx}">Remove</button>
        </div>
      `
      )
      .join('');
  }

  function renderTemplateCustomFieldsEditor() {
    const listEl = $('#tpl-custom-fields-list');
    if (!listEl) return;
    if (tempTemplateCustomFields.length === 0) {
      listEl.innerHTML = '<span class="cell-sub">No extra fields added. Click "+ Add Extra Field" to add custom charge rows to the bill.</span>';
      return;
    }
    listEl.innerHTML = tempTemplateCustomFields
      .map(
        (f, idx) => `
        <div style="display:flex;gap:8px;align-items:center;">
          <input type="text" class="form-control form-control-sm" data-tpl-cf-label="${idx}" value="${escapeHtml(f.label)}" placeholder="Field name (e.g. Casing / Diesel)" required style="flex:1;">
          <button type="button" class="btn btn-danger-outline btn-sm" data-tpl-cf-remove="${idx}">Remove</button>
        </div>
      `
      )
      .join('');
  }

  function populateBillTemplateForm(companyIdOverride = null) {
    populateCompanySelects();
    const cid = companyIdOverride || $('#tpl-company-select')?.value || getActiveBillCompanyId();
    if ($('#tpl-company-select')) $('#tpl-company-select').value = cid;
    const tpl = getBillTemplate(cid);
    if ($('#tpl-company-name')) $('#tpl-company-name').value = tpl.companyName;
    if ($('#tpl-tagline')) $('#tpl-tagline').value = tpl.tagline;
    if ($('#tpl-depth-label')) $('#tpl-depth-label').value = tpl.depthLabel;
    if ($('#tpl-transport-label')) $('#tpl-transport-label').value = tpl.transportLabel;
    if ($('#tpl-show-transport')) $('#tpl-show-transport').checked = tpl.showTransport !== false;
    if ($('#tpl-padi-label')) $('#tpl-padi-label').value = tpl.padiLabel;
    if ($('#tpl-show-padi')) $('#tpl-show-padi').checked = tpl.showPadi !== false;
    if ($('#tpl-grand-label')) $('#tpl-grand-label').value = tpl.grandLabel;
    if ($('#tpl-terms')) $('#tpl-terms').value = tpl.terms || '';
    tempTemplateRows = tpl.rows.map((r) => ({
      id: r.id || uid('row'),
      label: r.label || '',
      defaultSub: r.defaultSub || '',
      defaultQty: Number(r.defaultQty || 0),
      kind: r.kind || 'slab'
    }));
    tempTemplateCustomFields = tpl.customFields.map((f) => ({ id: f.id, label: f.label }));
    renderTemplateRowsEditor();
    renderTemplateCustomFieldsEditor();
  }

  function initPortalAndQuotation() {
    const mc = $('#main-content');
    if (mc) {
      if ($('#quotation-view')) mc.prepend($('#quotation-view'));
      if ($('#portal-view')) mc.prepend($('#portal-view'));
    }
    applyBillTemplate();
    async function deleteCompanyById(companyId) {
      if (!isMainAdmin() || !state.auth || !state.auth.token) return;
      const compName = getCompanyById(companyId).name;
      openConfirm({
        title: `Delete "${compName}"?`,
        message: `This will permanently delete "${compName}" along with its vehicles, drivers, and company user accounts. This cannot be undone.`,
        confirmText: 'Delete Company',
        isDanger: true,
        onConfirm: async () => {
          try {
            const res = await fetch('/api/fleet', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${state.auth.token}`
              },
              body: JSON.stringify({ action: 'deleteCompany', companyId })
            });
            const payload = await res.json();
            if (res.ok && Array.isArray(payload.companies)) {
              if (payload.updatedAt) state.cloudUpdatedAt = payload.updatedAt;
              state.data.companies = payload.companies;
              if (Array.isArray(payload.trucks)) state.data.trucks = payload.trucks;
              if (Array.isArray(payload.drivers)) state.data.drivers = payload.drivers;
              if (Array.isArray(payload.accounts)) state.accounts = payload.accounts;
              if (Array.isArray(payload.archiveLogs)) state.archiveLogs = payload.archiveLogs;
              if (state.selectedCompanyId === companyId) state.selectedCompanyId = 'all';
              if (state.portalCompanyId === companyId) state.portalCompanyId = null;
              populateCompanySelects();
              renderAdminCompanies();
              renderCompaniesHub();
              renderPortalCompanies();
              renderAdminCreds();
              renderAdminArchived();
              updateSidebarCounters();
              syncBranding();
              refreshIcons();
              showToast(`Deleted company "${compName}".`, 'info');
            } else {
              showToast((payload && payload.error) || 'Could not delete company.', 'error');
            }
          } catch (err) {
            console.warn('Delete company failed:', err);
            showToast('Offline: could not delete company.', 'error');
          }
        }
      });
    }

    document.addEventListener('click', (e) => {
      const subnavBtn = e.target.closest('[data-admin-subnav]');
      if (subnavBtn) {
        const tab = subnavBtn.getAttribute('data-admin-subnav') || 'all';
        state.adminAccessTab = tab;
        if (state.currentView !== 'admin-access') {
          navigateTo('admin-access');
        } else {
          setAdminAccessTab(tab);
        }
        closeMobileSidebar();
        return;
      }
      const tabBtn = e.target.closest('[data-admin-tab]');
      if (tabBtn) {
        setAdminAccessTab(tabBtn.getAttribute('data-admin-tab') || 'all');
      }
    });

    $('#portal-companies-grid')?.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-company]');
      if (delBtn && isMainAdmin()) {
        e.stopPropagation();
        deleteCompanyById(delBtn.getAttribute('data-delete-company'));
        return;
      }
      const card = e.target.closest('[data-portal-company]');
      if (!card || !isMainAdmin()) return;
      const cid = card.getAttribute('data-portal-company');
      state.portalCompanyId = cid;
      state.selectedCompanyId = cid;
      if ($('#admin-company-filter')) $('#admin-company-filter').value = cid;
      renderPortalCompanies();
      syncBranding();
      refreshIcons();
    });

    $('#portal-back-to-companies-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      state.portalCompanyId = null;
      state.selectedCompanyId = 'all';
      if ($('#admin-company-filter')) $('#admin-company-filter').value = 'all';
      renderPortalCompanies();
      syncBranding();
      refreshIcons();
    });

    $('#portal-add-company-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      $('#company-modal-form')?.reset();
      openModal('company-modal');
    });

    $('#portal-go-admin-access-btn')?.addEventListener('click', () => {
      if (!isMainAdmin()) return;
      openDocumentsConsole(false, 'admin-access');
    });

    $('#portal-choose-quotation')?.addEventListener('click', () => {
      populateCompanySelects();
      if ($('#bill-company-select') && isMainAdmin()) {
        const cid = state.portalCompanyId || (state.selectedCompanyId && state.selectedCompanyId !== 'all' ? state.selectedCompanyId : 'comp_dsb');
        $('#bill-company-select').value = cid;
      }
      applyBillTemplate();
      openQuotationView(false);
    });
    $('#bill-company-select')?.addEventListener('change', () => {
      applyBillTemplate();
    });
    $('#tpl-company-select')?.addEventListener('change', (e) => {
      populateBillTemplateForm(e.target.value);
    });
    $('#quotation-edit-template-btn')?.addEventListener('click', () => {
      if (!isMainAdmin() && !getUserPerm('editTemplate')) return;
      const activeCid = getActiveBillCompanyId();
      openDocumentsConsole(false);
      navigateTo('admin-access');
      setTimeout(() => {
        populateBillTemplateForm(activeCid);
        $('#admin-bill-template-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    });
    $('#tpl-add-row-btn')?.addEventListener('click', () => {
      if (!isMainAdmin() && !getUserPerm('editTemplate')) return;
      tempTemplateRows.push({ id: uid('row'), label: 'New Row', defaultQty: 100, kind: 'slab' });
      renderTemplateRowsEditor();
    });
    $('#tpl-rows-editor-list')?.addEventListener('input', (e) => {
      const lIdx = e.target.getAttribute('data-tpl-row-label');
      const qIdx = e.target.getAttribute('data-tpl-row-qty');
      if (lIdx !== null && tempTemplateRows[Number(lIdx)]) {
        tempTemplateRows[Number(lIdx)].label = e.target.value;
      } else if (qIdx !== null && tempTemplateRows[Number(qIdx)]) {
        tempTemplateRows[Number(qIdx)].defaultQty = Number(e.target.value || 0);
      }
    });
    $('#tpl-rows-editor-list')?.addEventListener('change', (e) => {
      const kIdx = e.target.getAttribute('data-tpl-row-kind');
      if (kIdx !== null && tempTemplateRows[Number(kIdx)]) {
        tempTemplateRows[Number(kIdx)].kind = e.target.value;
      }
    });
    $('#tpl-rows-editor-list')?.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-tpl-row-remove]');
      if (!rmBtn) return;
      const idx = Number(rmBtn.getAttribute('data-tpl-row-remove'));
      tempTemplateRows.splice(idx, 1);
      renderTemplateRowsEditor();
    });
    $('#tpl-add-field-btn')?.addEventListener('click', () => {
      if (!isMainAdmin() && !getUserPerm('editTemplate')) return;
      tempTemplateCustomFields.push({ id: uid('cf'), label: '' });
      renderTemplateCustomFieldsEditor();
      refreshIcons();
    });
    $('#tpl-custom-fields-list')?.addEventListener('input', (e) => {
      const idx = e.target.getAttribute('data-tpl-cf-label');
      if (idx !== null && tempTemplateCustomFields[Number(idx)]) {
        tempTemplateCustomFields[Number(idx)].label = e.target.value;
      }
    });
    $('#tpl-custom-fields-list')?.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-tpl-cf-remove]');
      if (!rmBtn) return;
      const idx = Number(rmBtn.getAttribute('data-tpl-cf-remove'));
      tempTemplateCustomFields.splice(idx, 1);
      renderTemplateCustomFieldsEditor();
    });
    $('#admin-bill-template-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isMainAdmin() && !getUserPerm('editTemplate')) return;
      const targetCompanyId = isMainAdmin()
        ? ($('#tpl-company-select')?.value || 'comp_dsb')
        : getActiveBillCompanyId();
      const cleanedRows = tempTemplateRows
        .map((r) => ({
          id: r.id || uid('row'),
          label: (r.label || '').trim(),
          defaultSub: r.defaultSub || '',
          defaultQty: Math.max(0, Number(r.defaultQty || 0)),
          kind: r.kind === 'pvc' || r.kind === 'extra' || r.kind === 'ms' ? r.kind : 'slab'
        }))
        .filter((r) => r.label.length > 0);
      const cleanedCustomFields = tempTemplateCustomFields
        .map((f) => ({ id: f.id || uid('cf'), label: (f.label || '').trim() }))
        .filter((f) => f.label.length > 0);
      const newTpl = {
        companyName: ($('#tpl-company-name')?.value || '').trim() || getCompanyById(targetCompanyId).name,
        tagline: ($('#tpl-tagline')?.value || '').trim(),
        depthLabel: ($('#tpl-depth-label')?.value || '').trim() || DEFAULT_BILL_TEMPLATE.depthLabel,
        transportLabel: ($('#tpl-transport-label')?.value || '').trim() || DEFAULT_BILL_TEMPLATE.transportLabel,
        showTransport: Boolean($('#tpl-show-transport')?.checked),
        padiLabel: ($('#tpl-padi-label')?.value || '').trim() || DEFAULT_BILL_TEMPLATE.padiLabel,
        showPadi: Boolean($('#tpl-show-padi')?.checked),
        grandLabel: ($('#tpl-grand-label')?.value || '').trim() || DEFAULT_BILL_TEMPLATE.grandLabel,
        rows: cleanedRows,
        customFields: cleanedCustomFields,
        terms: ($('#tpl-terms')?.value || '').trim()
      };
      try {
        const res = await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'saveCompanyBillTemplate', companyId: targetCompanyId, template: newTpl })
        });
        const payload = await res.json();
        if (res.ok) {
          state.data.billTemplates = payload.billTemplates || { ...(state.data.billTemplates || {}), [targetCompanyId]: newTpl };
          if (targetCompanyId === 'comp_dsb') state.data.billTemplate = newTpl;
          applyBillTemplate();
          showToast(`Saved Bill Template for ${getCompanyById(targetCompanyId).name}!`);
        } else {
          showToast((payload && payload.error) || 'Could not save bill template.', 'error');
        }
      } catch (err) {
        console.warn('Save template failed:', err);
        showToast('Offline: could not save bill template.', 'error');
      }
    });
    $('#tpl-reset-btn')?.addEventListener('click', async () => {
      if (!isMainAdmin() && !getUserPerm('editTemplate')) return;
      const targetCompanyId = isMainAdmin()
        ? ($('#tpl-company-select')?.value || 'comp_dsb')
        : getActiveBillCompanyId();
      const resetTpl = {
        ...DEFAULT_BILL_TEMPLATE,
        companyName: getCompanyById(targetCompanyId).name,
        showTransport: true,
        showPadi: true,
        rows: clone(DEFAULT_BILL_ROWS),
        customFields: []
      };
      state.data.billTemplates = { ...(state.data.billTemplates || {}), [targetCompanyId]: resetTpl };
      if (targetCompanyId === 'comp_dsb') state.data.billTemplate = resetTpl;
      populateBillTemplateForm(targetCompanyId);
      applyBillTemplate();
      try {
        await fetch('/api/fleet', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${state.auth.token}`
          },
          body: JSON.stringify({ action: 'saveCompanyBillTemplate', companyId: targetCompanyId, template: resetTpl })
        });
      } catch {}
      showToast('Bill template reset to default.', 'info');
    });
    $('#portal-choose-documents')?.addEventListener('click', () => openDocumentsConsole(false));
    $('#portal-logout-btn')?.addEventListener('click', () => {
      clearAuth();
      showLoginView();
      showToast('Signed out.', 'info');
    });
    $('#switch-portal-btn')?.addEventListener('click', () => {
      stopLiveSync();
      showPortalView();
    });
    $('#app-back-btn')?.addEventListener('click', () => {
      if (state.viewHistory && state.viewHistory.length > 0) {
        const prev = state.viewHistory.pop();
        navigateTo(prev.view, {
          isBack: true,
          truckId: prev.selectedTruckId,
          driverId: prev.selectedDriverId
        });
      } else if (state.currentView !== 'dashboard') {
        navigateTo('dashboard', { isBack: true });
      } else {
        stopLiveSync();
        showPortalView();
      }
    });
    $('#quotation-back-btn')?.addEventListener('click', () => showPortalView(false));

    const tbody = $('#bill-slabs-tbody');
    const transportInput = $('#bill-transport-input');
    const padiInput = $('#bill-padi-input');
    const grandInput = $('#bill-grand-total-input');
    const dateInput = $('#bill-date-input');
    if (!tbody || !transportInput || !padiInput || !grandInput) return;

    if (dateInput && !dateInput.value) {
      dateInput.value = toISODateLocal(getTodayLocal());
    }

    function renderSlabs() {
      const tpl = getBillTemplate();
      const rows = tpl.rows || [];
      tbody.innerHTML = rows
        .map((r, idx) => {
          if (r.kind === 'pvc') {
            return `<tr data-bill-row="${idx}" data-row-kind="pvc">
              <td>
                <span class="bill-pvc-label">
                  <span>${escapeHtml(r.label || 'PVC')}</span>
                  <input type="text" class="form-control form-control-sm bill-pvc-inch" data-row-pvc-inch="${idx}" placeholder="__" value="${escapeHtml(r.defaultSub || '')}" aria-label="${escapeHtml(r.label)} inch size">
                  <span>inch</span>
                </span>
              </td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-qty="${idx}" min="0" step="any" value="${Number(r.defaultQty || 0)}" aria-label="${escapeHtml(r.label)} quantity"></td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-rate="${idx}" min="0" step="any" placeholder="0" aria-label="${escapeHtml(r.label)} rate"></td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-amount="${idx}" min="0" step="any" value="0" aria-label="${escapeHtml(r.label)} amount"></td>
            </tr>`;
          }
          if (r.kind === 'ms') {
            return `<tr data-bill-row="${idx}" data-row-kind="ms">
              <td>
                <span class="bill-pvc-label">
                  <strong>${escapeHtml(r.label)}</strong>
                  <span>(</span>
                  <input type="text" class="form-control form-control-sm bill-pvc-inch" data-row-sub="${idx}" placeholder="__" value="${escapeHtml(r.defaultSub || '')}" aria-label="${escapeHtml(r.label)} optional note">
                  <span>)</span>
                </span>
              </td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-qty="${idx}" min="0" step="any" value="${r.defaultQty ? Number(r.defaultQty) : ''}" placeholder="0" aria-label="${escapeHtml(r.label)} quantity"></td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-rate="${idx}" min="0" step="any" placeholder="0" aria-label="${escapeHtml(r.label)} rate"></td>
              <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-amount="${idx}" min="0" step="any" value="0" aria-label="${escapeHtml(r.label)} amount"></td>
            </tr>`;
          }
          return `<tr data-bill-row="${idx}" data-row-kind="${escapeHtml(r.kind || 'slab')}">
            <td><strong>${escapeHtml(r.label)}</strong></td>
            <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-qty="${idx}" min="0" step="any" value="${r.defaultQty ? Number(r.defaultQty) : ''}" placeholder="0" aria-label="${escapeHtml(r.label)} quantity"></td>
            <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-rate="${idx}" min="0" step="any" placeholder="0" aria-label="${escapeHtml(r.label)} rate"></td>
            <td><input type="number" class="form-control form-control-sm bill-num-input" data-row-amount="${idx}" min="0" step="any" value="0" aria-label="${escapeHtml(r.label)} amount"></td>
          </tr>`;
        })
        .join('');
    }

    renderBillRowsHook = () => {
      renderSlabs();
      recalculateBill(false);
    };

    function recalculateBill(skipGrandUpdate = false) {
      const tpl = getBillTemplate();
      const rows = tpl.rows || [];
      let totalFeet = 0;
      let productSum = 0;

      rows.forEach((r, idx) => {
        const qtyVal = Number($(`[data-row-qty="${idx}"]`)?.value || 0);
        const rateVal = Number($(`[data-row-rate="${idx}"]`)?.value || 0);
        const amtVal = Number($(`[data-row-amount="${idx}"]`)?.value || 0);
        if (r.kind === 'slab' && (rateVal > 0 || amtVal > 0)) {
          totalFeet += Math.max(0, qtyVal);
        }
        productSum += Math.max(0, amtVal);
      });

      const transport = tpl.showTransport ? Math.max(0, Number(transportInput.value || 0)) : 0;
      const padi = tpl.showPadi ? Math.max(0, Number(padiInput.value || 0)) : 0;
      let customSum = 0;
      $$('[data-custom-extra]').forEach((inp) => {
        customSum += Math.max(0, Number(inp.value || 0));
      });
      const extrasSum = transport + padi + customSum;
      const grandTotal = productSum + extrasSum;

      if ($('#bill-total-feet')) $('#bill-total-feet').textContent = `${totalFeet} ft`;
      if ($('#bill-product-sum')) $('#bill-product-sum').textContent = `Rs. ${productSum.toLocaleString('en-IN')}`;
      if ($('#bill-extras-sum')) $('#bill-extras-sum').textContent = `Rs. ${extrasSum.toLocaleString('en-IN')}`;
      if (!skipGrandUpdate) {
        grandInput.value = String(Math.round(grandTotal * 100) / 100);
      }
    }

    tbody.addEventListener('input', (e) => {
      const target = e.target;
      const qIdx = target.getAttribute('data-row-qty');
      const rIdx = target.getAttribute('data-row-rate');
      const aIdx = target.getAttribute('data-row-amount');

      if (qIdx !== null || rIdx !== null) {
        const idx = qIdx !== null ? qIdx : rIdx;
        const qty = Math.max(0, Number($(`[data-row-qty="${idx}"]`)?.value || 0));
        const rate = Math.max(0, Number($(`[data-row-rate="${idx}"]`)?.value || 0));
        const amtEl = $(`[data-row-amount="${idx}"]`);
        if (amtEl) amtEl.value = String(Math.round(qty * rate * 100) / 100);
        recalculateBill(false);
      } else if (aIdx !== null) {
        recalculateBill(false);
      }
    });

    [transportInput, padiInput].forEach((el) => {
      el.addEventListener('input', () => recalculateBill(false));
    });

    $('#bill-custom-extras')?.addEventListener('input', () => recalculateBill(false));

    $('#quotation-reset-btn')?.addEventListener('click', () => {
      renderSlabs();
      transportInput.value = '';
      padiInput.value = '';
      $$('[data-custom-extra]').forEach((inp) => {
        inp.value = '';
      });
      if ($('#bill-customer-name')) $('#bill-customer-name').value = '';
      if ($('#bill-customer-place')) $('#bill-customer-place').value = '';
      if (dateInput) dateInput.value = toISODateLocal(getTodayLocal());
      recalculateBill(false);
      showToast('Bill cleared.', 'info');
    });

    $('#quotation-print-btn')?.addEventListener('click', () => {
      window.print();
    });

    $('#quotation-text-share-btn')?.addEventListener('click', async () => {
      const kind = $('#bill-doc-kind')?.value || 'QUOTATION';
      const dateVal = dateInput?.value || toISODateLocal(getTodayLocal());
      const custName = ($('#bill-customer-name')?.value || '').trim();
      const custPlace = ($('#bill-customer-place')?.value || '').trim();

      const tpl = getBillTemplate();
      const lines = [
        `*${tpl.companyName}* (${kind})`,
        ...(tpl.tagline ? [tpl.tagline] : []),
        `Date: ${formatDisplayDate(dateVal)}`
      ];
      if (custName) lines.push(`Customer: ${custName}`);
      if (custPlace) lines.push(`Site / Phone: ${custPlace}`);
      lines.push('-------------------------');

      let totalFeet = 0;
      let productSum = 0;
      (tpl.rows || []).forEach((r, idx) => {
        const qty = Number($(`[data-row-qty="${idx}"]`)?.value || 0);
        const rate = Number($(`[data-row-rate="${idx}"]`)?.value || 0);
        const amt = Number($(`[data-row-amount="${idx}"]`)?.value || 0);
        if (rate === 0 && amt === 0) return;
        if (r.kind === 'slab') totalFeet += qty;
        productSum += amt;
        if (r.kind === 'pvc') {
          const inch = ($(`[data-row-pvc-inch="${idx}"]`)?.value || '').trim();
          const pvcLabel = inch ? `${r.label || 'PVC'} ${inch} inch` : (r.label || 'PVC');
          lines.push(`${pvcLabel}: ${qty} x ${rate} = Rs. ${amt.toLocaleString('en-IN')}`);
        } else if (r.kind === 'ms') {
          const sub = ($(`[data-row-sub="${idx}"]`)?.value || '').trim();
          const msLabel = sub ? `${r.label} (${sub})` : r.label;
          lines.push(`${msLabel}: ${qty} x ${rate} = Rs. ${amt.toLocaleString('en-IN')}`);
        } else {
          lines.push(`${r.label}: ${qty} x ${rate} = Rs. ${amt.toLocaleString('en-IN')}`);
        }
      });

      const transport = tpl.showTransport ? Number(transportInput.value || 0) : 0;
      const padi = tpl.showPadi ? Number(padiInput.value || 0) : 0;
      const grand = Number(grandInput.value || 0);

      lines.push('-------------------------');
      lines.push(`Total Feet: ${totalFeet} ft`);
      lines.push(`${tpl.depthLabel}: Rs. ${productSum.toLocaleString('en-IN')}`);
      if (tpl.showTransport && transport > 0) lines.push(`${tpl.transportLabel}: Rs. ${transport.toLocaleString('en-IN')}`);
      if (tpl.showPadi && padi > 0) lines.push(`${tpl.padiLabel}: Rs. ${padi.toLocaleString('en-IN')}`);
      tpl.customFields.forEach((f) => {
        const val = Number($(`[data-custom-extra="${f.id}"]`)?.value || 0);
        if (val > 0) lines.push(`${f.label}: Rs. ${val.toLocaleString('en-IN')}`);
      });
      lines.push(`*${tpl.grandLabel}: Rs. ${grand.toLocaleString('en-IN')}*`);
      if (tpl.terms) lines.push('', tpl.terms);

      const text = lines.join('\n');

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast('Bill text copied to clipboard!');
      } catch {
        showToast('Ready to share bill text.', 'info');
      }

      if (navigator.share) {
        try {
          await navigator.share({
            title: `${tpl.companyName} ${kind}`,
            text
          });
        } catch (err) {
          if (err && err.name !== 'AbortError') {
            console.warn('Share cancelled/failed:', err);
          }
        }
      }
    });

    function loadJsPdfScript() {
      return new Promise((resolve, reject) => {
        if (window.jspdf && window.jspdf.jsPDF) {
          resolve(window.jspdf.jsPDF);
          return;
        }
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
        s.onload = () => resolve(window.jspdf && window.jspdf.jsPDF);
        s.onerror = () => reject(new Error('Could not load PDF library'));
        document.head.appendChild(s);
      });
    }

    $('#quotation-pdf-btn')?.addEventListener('click', async () => {
      const btn = $('#quotation-pdf-btn');
      if (btn) btn.disabled = true;
      try {
        const JsPDF = await loadJsPdfScript();
        if (!JsPDF) throw new Error('jsPDF unavailable');

        const doc = new JsPDF({ unit: 'pt', format: 'a4' });
        const kind = $('#bill-doc-kind')?.value || 'QUOTATION';
        const dateVal = dateInput?.value || toISODateLocal(getTodayLocal());
        const custName = ($('#bill-customer-name')?.value || '').trim() || '—';
        const custPlace = ($('#bill-customer-place')?.value || '').trim() || '—';

        const tpl = getBillTemplate();
        const billLogoSrc = getActiveBrandLogoSrc(getActiveBillCompanyId());
        let y = 48;
        if (billLogoSrc && billLogoSrc.startsWith('data:image/')) {
          try {
            const imgType = billLogoSrc.startsWith('data:image/png') ? 'PNG' : 'JPEG';
            doc.addImage(billLogoSrc, imgType, 40, 26, 36, 36);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(20);
            doc.text(tpl.companyName, 84, y);
            doc.setFontSize(10);
            doc.setFont('helvetica', 'normal');
            if (tpl.tagline) doc.text(tpl.tagline, 84, y + 16);
          } catch {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(20);
            doc.text(tpl.companyName, 40, y);
            doc.setFontSize(10);
            doc.setFont('helvetica', 'normal');
            if (tpl.tagline) doc.text(tpl.tagline, 40, y + 16);
          }
        } else {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(20);
          doc.text(tpl.companyName, 40, y);
          doc.setFontSize(10);
          doc.setFont('helvetica', 'normal');
          if (tpl.tagline) doc.text(tpl.tagline, 40, y + 16);
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text(kind, 555, y, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.text(`Date: ${formatDisplayDate(dateVal)}`, 555, y + 16, { align: 'right' });

        y += 36;
        doc.line(40, y, 555, y);
        y += 20;

        doc.setFontSize(10);
        doc.text(`Customer: ${custName}`, 40, y);
        doc.text(`Site / Phone: ${custPlace}`, 320, y);
        y += 22;

        // Table Header
        doc.setFillColor(241, 245, 249);
        doc.rect(40, y - 12, 515, 20, 'F');
        doc.setFont('helvetica', 'bold');
        doc.text('Depth Slab (ft)', 48, y);
        doc.text('Feet', 260, y, { align: 'right' });
        doc.text('Rate (Rs.)', 390, y, { align: 'right' });
        doc.text('Amount (Rs.)', 545, y, { align: 'right' });
        y += 18;

        doc.setFont('helvetica', 'normal');
        let productSum = 0;
        let totalFeet = 0;
        (tpl.rows || []).forEach((r, idx) => {
          const qty = Number($(`[data-row-qty="${idx}"]`)?.value || 0);
          const rate = Number($(`[data-row-rate="${idx}"]`)?.value || 0);
          const amt = Number($(`[data-row-amount="${idx}"]`)?.value || 0);
          if (rate === 0 && amt === 0) return;
          if (r.kind === 'slab') totalFeet += qty;
          productSum += amt;
          let labelText = r.label || '';
          if (r.kind === 'pvc') {
            const inch = ($(`[data-row-pvc-inch="${idx}"]`)?.value || '').trim();
            labelText = inch ? `${r.label || 'PVC'} ${inch} inch` : (r.label || 'PVC');
          } else if (r.kind === 'ms') {
            const sub = ($(`[data-row-sub="${idx}"]`)?.value || '').trim();
            labelText = sub ? `${r.label} (${sub})` : r.label;
          }
          doc.text(labelText, 48, y);
          doc.text(String(qty), 260, y, { align: 'right' });
          doc.text(String(rate), 390, y, { align: 'right' });
          doc.text(amt.toLocaleString('en-IN'), 545, y, { align: 'right' });
          y += 18;
        });

        const transport = tpl.showTransport ? Number(transportInput.value || 0) : 0;
        const padi = tpl.showPadi ? Number(padiInput.value || 0) : 0;
        const grand = Number(grandInput.value || 0);

        y += 8;
        doc.line(40, y, 555, y);
        y += 20;

        doc.text(`Total Feet: ${totalFeet} ft`, 320, y);
        y += 18;
        doc.text(`${tpl.depthLabel}:`, 320, y);
        doc.text(`Rs. ${productSum.toLocaleString('en-IN')}`, 545, y, { align: 'right' });
        y += 18;
        doc.text(`${tpl.transportLabel}:`, 320, y);
        doc.text(`Rs. ${transport.toLocaleString('en-IN')}`, 545, y, { align: 'right' });
        y += 18;
        doc.text(`${tpl.padiLabel}:`, 320, y);
        doc.text(`Rs. ${padi.toLocaleString('en-IN')}`, 545, y, { align: 'right' });
        y += 18;
        tpl.customFields.forEach((f) => {
          const val = Number($(`[data-custom-extra="${f.id}"]`)?.value || 0);
          if (val > 0) {
            doc.text(`${f.label}:`, 320, y);
            doc.text(`Rs. ${val.toLocaleString('en-IN')}`, 545, y, { align: 'right' });
            y += 18;
          }
        });
        y += 4;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text(`${tpl.grandLabel}:`, 320, y);
        doc.text(`Rs. ${grand.toLocaleString('en-IN')}`, 545, y, { align: 'right' });

        if (tpl.terms) {
          y += 28;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9.5);
          const wrappedTerms = doc.splitTextToSize(tpl.terms, 515);
          doc.text(wrappedTerms, 40, y);
        }

        const fileName = `DSB-Borewells-${kind.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${dateVal}.pdf`;
        const pdfBlob = doc.output('blob');
        const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

        if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title: `DSB Borewells ${kind}`,
            text: `DSB Borewells ${kind} - Grand Total: Rs. ${grand.toLocaleString('en-IN')}`,
            files: [pdfFile]
          });
        } else {
          doc.save(fileName);
        }
        showToast('PDF generated!');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        console.warn('PDF generation/share fallback to print:', err);
        window.print();
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    renderSlabs();
    recalculateBill(false);
  }

  /* -------------------------------------------------------------------
     INITIALIZATION
     ------------------------------------------------------------------- */
  function init() {
    loadTheme();
    loadData();
    syncBranding();
    bindEvents();
    initPortalAndQuotation();
    initHelpBot();
    initAdminAccess();
    initUserSubmitDoc();
    refreshIcons();

    // Sync immediately when returning to the tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isAuthenticated()) {
        syncFromCloud(true);
      }
    });

    // Handle mobile hardware/gesture Back button inside installed web app (PWA)
    window.addEventListener('popstate', (ev) => {
      if (!isAuthenticated()) return;
      const openModalEl = $$('.modal-overlay').find((m) => !m.hidden);
      if (openModalEl) {
        closeModal(openModalEl.id);
        return;
      }
      const st = ev.state;
      if (!st || st.dsbScreen === 'portal') {
        stopLiveSync();
        showPortalView(true);
      } else if (st.dsbScreen === 'quotation') {
        openQuotationView(true);
      } else if (st.dsbScreen === 'app') {
        if ($('#app-view')?.hidden) {
          openDocumentsConsole(true);
        }
        navigateTo(st.view || 'dashboard', {
          isBack: true,
          fromPopState: true,
          truckId: st.truckId,
          driverId: st.driverId
        });
      }
    });

    function initLogoCropper() {
      const fileInput = $('#settings-logo-file-input');
      const canvas = $('#logo-crop-canvas');
      const zoomInput = $('#logo-crop-zoom');
      const saveBtn = $('#logo-crop-save-btn');
      const resetBtn = $('#settings-logo-reset-btn');
      const compSelect = $('#settings-logo-company-select');
      if (!fileInput || !canvas || !zoomInput || !saveBtn) return;

      const ctx = canvas.getContext('2d');
      let cropImg = null;
      let zoom = 1;
      let offsetX = 0;
      let offsetY = 0;
      let dragging = false;
      let lastX = 0;
      let lastY = 0;

      function drawCrop() {
        if (!cropImg) return;
        const size = canvas.width;
        ctx.clearRect(0, 0, size, size);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        const baseScale = Math.max(size / cropImg.width, size / cropImg.height);
        const scale = baseScale * zoom;
        const dw = cropImg.width * scale;
        const dh = cropImg.height * scale;
        const dx = (size - dw) / 2 + offsetX;
        const dy = (size - dh) / 2 + offsetY;
        ctx.drawImage(cropImg, dx, dy, dw, dh);
      }

      compSelect?.addEventListener('change', () => syncBranding());

      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            cropImg = img;
            zoom = 1;
            offsetX = 0;
            offsetY = 0;
            zoomInput.value = '1';
            drawCrop();
            openModal('logo-crop-modal');
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
        fileInput.value = '';
      });

      zoomInput.addEventListener('input', () => {
        zoom = Number(zoomInput.value || 1);
        drawCrop();
      });

      canvas.addEventListener('pointerdown', (e) => {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        offsetX += e.clientX - lastX;
        offsetY += e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        drawCrop();
      });
      canvas.addEventListener('pointerup', () => { dragging = false; });
      canvas.addEventListener('pointercancel', () => { dragging = false; });

      async function saveCompanyLogo(logoDataUrl) {
        if (!state.auth || !state.auth.token) return;
        const targetCid = isMainAdmin()
          ? (compSelect?.value || 'comp_dsb')
          : ((state.auth && state.auth.companyId) || 'comp_dsb');
        try {
          const res = await fetch('/api/fleet', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Basic ${state.auth.token}`
            },
            body: JSON.stringify({ action: 'updateCompanyLogo', companyId: targetCid, logoDataUrl })
          });
          const payload = await res.json();
          if (res.ok && Array.isArray(payload.companies)) {
            if (payload.updatedAt) state.cloudUpdatedAt = payload.updatedAt;
            state.data.companies = payload.companies;
            syncBranding();
            applyBillTemplate();
            renderPortalCompanies();
            closeModal('logo-crop-modal');
            showToast(logoDataUrl ? 'Company profile picture saved!' : 'Company logo reset to default.');
          } else {
            showToast((payload && payload.error) || 'Could not update company logo.', 'error');
          }
        } catch (err) {
          console.warn('Update logo failed:', err);
          showToast('Offline: could not save company logo.', 'error');
        }
      }

      saveBtn.addEventListener('click', () => {
        if (!cropImg) return;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        saveCompanyLogo(dataUrl);
      });

      resetBtn?.addEventListener('click', () => {
        saveCompanyLogo('');
      });
    }

    initLogoCropper();

    if (isAuthenticated()) {
      showAppView();
    } else {
      showLoginView();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
