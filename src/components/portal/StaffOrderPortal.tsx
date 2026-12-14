import React, { useState, useMemo, useEffect } from 'react';
import {
  Tenant,
  Warehouse,
  TenantDepartment,
  MultiTenantOrderItem,
  PackagingUnit,
  STANDARD_PACKAGING_UNITS,
  StaffDirectory,
} from '../../types/multiTenant';
import {
  getPublicTenants,
  sortTenants,
  getWarehouses,
  getInventory,
  saveInventory,
  getTenantDepartments,
  getTenantOrders,
  saveTenantOrders,
  createTenantOrder,
  deleteTenantOrder,
  clearAllTenantOrders,
  fetchTenantDepartmentsFromFirestore,
  subscribeToTenantDepartments,
  fetchTenantsFromFirestore,
  subscribeToTenantsFirestore,
  fetchWarehousesFromFirestore,
  fetchInventoryFromFirestore,
  inventoryProductsToStockMap,
  stockMapToInventoryProducts,
} from '../../services/multiTenantDb';
import {
  checkRequesterOrderAccess,
  getLocalStaffDirectory,
  matchStaffMember,
  normalizeDomainUsername,
  subscribeToStaffDirectory,
} from '../../services/staffAccessService';
import { getDbStock, saveDbStock, getDbDepartments, CANONICAL_DEPARTMENTS } from '../../services/unifiedDb';
import { pushOrderToFirestore, subscribeToFirestoreStock, fetchStockFromFirestore, deleteOrderFromFirestore, fetchOrdersFromFirestore } from '../../services/firestoreSync';
import { isFirebaseReady, db } from '../../services/firebase';
import { StockItem } from '../../types';
import {
  detectPackageSize,
  getCanonicalWarehouseCatalog,
  normalizeProductName,
} from '../../utils/stockManager';
import { InstallAppModal } from './InstallAppModal';
import {
  ShoppingBag,
  Search,
  Plus,
  Minus,
  CheckCircle2,
  Clock,
  ChevronRight,
  Package,
  Building2,
  ArrowRight,
  Send,
  AlertCircle,
  Sparkles,
  ClipboardList,
  Smartphone,
  Download,
  Trash2,
  Users,
  ArrowUp,
  X,
  RotateCcw,
  Tag,
  FileText,
  ShieldCheck,
  Flame,
  Check,
  ChevronDown,
  Sun,
  Moon,
  AlertTriangle,
  ShieldAlert,
  KeyRound,
} from 'lucide-react';

interface StaffOrderPortalProps {
  key?: React.Key;
  initialTenantId?: string;
  initialDepartment?: string;
  initialWarehouseId?: string;
}

const DEFAULT_DEPARTMENTS = CANONICAL_DEPARTMENTS;

const QUICK_NOTE_CHIPS = [
  '⚡ דחוף להיום',
  '☀️ משמרת בוקר',
  '🌙 משמרת לילה',
  '📦 להניח בחדר אחיות',
  '🔄 השלמת ציוד חסר',
];

// Smart Category Classifier
function detectItemCategory(name: string): 'gloves' | 'dressings' | 'hygiene' | 'medical' | 'general' {
  const n = (name || '').toLowerCase();
  if (n.includes('כפפ') || n.includes('כפפות') || n.includes('מסכ') || n.includes('חלוק') || n.includes('מיגון')) {
    return 'gloves';
  }
  if (
    n.includes('גאז') ||
    n.includes('חביש') ||
    n.includes('פלסטר') ||
    n.includes('תחבושת') ||
    n.includes('אגד') ||
    n.includes('פד') ||
    n.includes('ספוג') ||
    n.includes('סרט הדבקה')
  ) {
    return 'dressings';
  }
  if (
    n.includes('סדינ') ||
    n.includes('חיתול') ||
    n.includes('מגבונ') ||
    n.includes('שמפו') ||
    n.includes('סבון') ||
    n.includes('נייר') ||
    n.includes('שקית') ||
    n.includes('קרם') ||
    n.includes('משחה') ||
    n.includes('ספיגה')
  ) {
    return 'hygiene';
  }
  if (
    n.includes('מזרק') ||
    n.includes('מחט') ||
    n.includes('עירוי') ||
    n.includes('צינור') ||
    n.includes('קטטר') ||
    n.includes('ונפלון') ||
    n.includes('מדחום') ||
    n.includes('סט עירוי') ||
    n.includes('סליין') ||
    n.includes('אלכוהול') ||
    n.includes('כלורהקסידין')
  ) {
    return 'medical';
  }
  return 'general';
}

export function StaffOrderPortal({ initialTenantId, initialDepartment, initialWarehouseId }: StaffOrderPortalProps) {
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isDeptModalOpen, setIsDeptModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('storeprint_portal_theme');
      if (saved === 'light' || saved === 'dark') return saved;
    }
    return 'light';
  });

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('storeprint_portal_theme', next);
    }
  };

  const isLight = theme === 'light';

  const [tenants, setTenants] = useState<Tenant[]>(() => sortTenants(getPublicTenants()));
  const [selectedTenantId, setSelectedTenantId] = useState<string>(() => {
    const initialTenants = sortTenants(getPublicTenants());
    const rawTarget = initialTenantId || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tenant') : null);
    if (rawTarget) {
      const match = initialTenants.find((t) => t.id === rawTarget || t.slug === rawTarget);
      if (match) return match.id;
      return rawTarget;
    }
    // ALWAYS default to tenant-main-01 (Naot Hatichon) unless a specific tenant parameter was provided
    const mainTenant = initialTenants.find((t) => t.id === 'tenant-main-01');
    return mainTenant ? mainTenant.id : 'tenant-main-01';
  });

  // Subscribe to tenants and warehouses from Firestore so mobile QR links for any of the 4+ warehouses resolve properly
  useEffect(() => {
    fetchTenantsFromFirestore()
      .then((list) => {
        if (list && list.length > 0) {
          setTenants(sortTenants(list.map((t) => ({ ...t, passwordHash: '' }))));
        }
      })
      .catch(console.warn);
    const unsub = subscribeToTenantsFirestore((list) => {
      if (list && list.length > 0) {
        setTenants(sortTenants(list.map((t) => ({ ...t, passwordHash: '' }))));
      }
    });
    return () => {
      if (unsub) unsub();
    };
  }, []);

  useEffect(() => {
    if (initialTenantId) {
      const match = tenants.find((t) => t.id === initialTenantId || t.slug === initialTenantId);
      const resolvedId = match ? match.id : initialTenantId;
      if (resolvedId !== selectedTenantId) {
        setSelectedTenantId(resolvedId);
      }
    }
  }, [initialTenantId, selectedTenantId, tenants]);

  const activeTenant = tenants.find((t) => t.id === selectedTenantId) || tenants.find((t) => t.id === 'tenant-main-01') || tenants[0];
  const [staffDirectory, setStaffDirectory] = useState<StaffDirectory>(() =>
    getLocalStaffDirectory(selectedTenantId)
  );

  useEffect(() => {
    setStaffDirectory(getLocalStaffDirectory(selectedTenantId));
    const unsubStaff = subscribeToStaffDirectory(selectedTenantId, setStaffDirectory);
    return () => {
      if (unsubStaff) unsubStaff();
    };
  }, [selectedTenantId]);

  const [warehouses, setWarehouses] = useState<Warehouse[]>(() => getWarehouses(selectedTenantId));

  useEffect(() => {
    setWarehouses(getWarehouses(selectedTenantId));
    fetchWarehousesFromFirestore()
      .then((allWh) => {
        const tenantWh = allWh.filter((w) => w.tenantId === selectedTenantId);
        if (tenantWh.length > 0) setWarehouses(tenantWh);
      })
      .catch(console.warn);
  }, [selectedTenantId]);

  const activeWarehouse = useMemo(() => {
    if (initialWarehouseId) {
      const match = warehouses.find(
        (w) => w.id === initialWarehouseId || w.code === initialWarehouseId || w.name === initialWarehouseId
      );
      if (match) return match;
    }
    const primary = warehouses.find((w) => w.isPrimary) || warehouses.find((w) => w.id === 'wh-main-01');
    if (primary) return primary;
    return warehouses[0] || null;
  }, [warehouses, initialWarehouseId]);

  const [tenantDepartments, setTenantDepartments] = useState<TenantDepartment[]>(() => {
    return getTenantDepartments(selectedTenantId);
  });

  // Subscribe to real-time departments from Firestore strictly for active tenant
  useEffect(() => {
    // 1. Initial fetch from Firestore
    fetchTenantDepartmentsFromFirestore(selectedTenantId)
      .then((remoteDepts) => {
        if (remoteDepts && remoteDepts.length > 0) {
          setTenantDepartments(remoteDepts);
        }
      })
      .catch(console.warn);

    // 2. Real-time subscription to departments
    const unsub = subscribeToTenantDepartments(selectedTenantId, (remoteDepts) => {
      if (remoteDepts && remoteDepts.length > 0) {
        setTenantDepartments(remoteDepts);
      }
    });

    return () => {
      if (unsub) unsub();
    };
  }, [selectedTenantId]);

  // Departments List (Loaded dynamically for active tenant)
  const departmentsList = useMemo(() => {
    if (tenantDepartments && tenantDepartments.length > 0) {
      return tenantDepartments.map((d) => d.name);
    }
    const localDepts = getTenantDepartments(selectedTenantId);
    if (localDepts && localDepts.length > 0) {
      return localDepts.map((d) => d.name);
    }
    if (selectedTenantId === 'tenant-main-01') {
      return CANONICAL_DEPARTMENTS;
    }
    return [];
  }, [tenantDepartments, selectedTenantId]);

  const [selectedDepartmentName, setSelectedDepartmentName] = useState<string>(() => {
    if (initialDepartment) {
      return initialDepartment.trim();
    }
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const d = urlParams.get('dept');
      if (d) {
        return decodeURIComponent(d).trim();
      }
      const saved =
        localStorage.getItem(`storeprint_portal_saved_dept_${selectedTenantId}`) ||
        localStorage.getItem('storeprint_portal_saved_dept');
      if (saved) {
        return saved.trim();
      }
    }
    return selectedTenantId === 'tenant-main-01' ? CANONICAL_DEPARTMENTS[4] : '';
  });

  // Session verification: Has user verified their department in this session?
  const [isDeptConfirmedForSession, setIsDeptConfirmedForSession] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('dept')) return true;
      return sessionStorage.getItem(`storeprint_dept_confirmed_${selectedTenantId}`) === 'true';
    }
    return false;
  });
  const [isDeptWelcomeModalOpen, setIsDeptWelcomeModalOpen] = useState(false);
  const [isFinalConfirmOpen, setIsFinalConfirmOpen] = useState(false);

  // Keep selected department in sync if tenant changes or departments list updates
  useEffect(() => {
    if (departmentsList.length > 0 && !departmentsList.includes(selectedDepartmentName)) {
      setSelectedDepartmentName(departmentsList[0]);
    }
  }, [departmentsList, selectedDepartmentName]);

  // Prompt department verification on initial session entry
  useEffect(() => {
    if (!isDeptConfirmedForSession && selectedDepartmentName) {
      const timer = setTimeout(() => {
        setIsDeptWelcomeModalOpen(true);
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [isDeptConfirmedForSession, selectedDepartmentName]);

  const [deptSearchTerm, setDeptSearchTerm] = useState('');
  const [patientsCount, setPatientsCount] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('storeprint_portal_patients_count') || '';
    }
    return '';
  });
  const getSavedRequesterKey = (tId: string) => `storeprint_portal_requester_username_v1_${tId}`;

  const [requesterName, setRequesterName] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return (
        localStorage.getItem(getSavedRequesterKey(selectedTenantId)) ||
        localStorage.getItem('storeprint_portal_requester_name') ||
        ''
      );
    }
    return '';
  });
  const [staffPin, setStaffPin] = useState('');
  const [accessError, setAccessError] = useState<string | null>(null);

  // Reload saved username when tenant switches
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const tenantSaved =
      localStorage.getItem(getSavedRequesterKey(selectedTenantId)) ||
      localStorage.getItem('storeprint_portal_requester_name') ||
      '';
    setRequesterName(tenantSaved);
  }, [selectedTenantId]);

  const activeStaffMembers = useMemo(
    () => staffDirectory.members.filter((m) => m.status === 'active'),
    [staffDirectory]
  );
  const matchedRequester = useMemo(
    () => (requesterName.trim() ? matchStaffMember(staffDirectory, requesterName) : undefined),
    [staffDirectory, requesterName]
  );
  const isRequesterBlocked = matchedRequester?.status === 'blocked';
  const requiresPinInput = Boolean(
    !isRequesterBlocked && (matchedRequester?.pinHash || staffDirectory.policy.requirePersonalPin)
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | 'frequent' | 'gloves' | 'dressings' | 'hygiene' | 'medical' | 'in_stock' | 'in_cart'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [notes, setNotes] = useState('');

  // Cart State: Map of productId -> MultiTenantOrderItem
  const [cart, setCart] = useState<Record<string, MultiTenantOrderItem>>({});
  const [selectedUnits, setSelectedUnits] = useState<Record<string, PackagingUnit>>({});
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [orderSuccessNumber, setOrderSuccessNumber] = useState<string | null>(null);
  const [lastSubmittedOrder, setLastSubmittedOrder] = useState<any | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fail-safe auto-reset for isSubmitting after 5s to guarantee UI never freezes
  useEffect(() => {
    if (isSubmitting) {
      const timer = setTimeout(() => {
        setIsSubmitting(false);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [isSubmitting]);

  // Helper to load base stock for active tenant (preserving packageSize & packagingMode)
  const getInitialStockForTenant = (tId: string): Record<string, StockItem> => {
    if (tId === 'tenant-main-01') {
      return getDbStock();
    }
    return inventoryProductsToStockMap(getInventory(tId));
  };

  const [liveStock, setLiveStock] = useState<Record<string, StockItem>>(() => getInitialStockForTenant(selectedTenantId));
  const [hasRemoteStock, setHasRemoteStock] = useState<boolean>(false);

  // Sync initial stock when tenant changes
  useEffect(() => {
    setHasRemoteStock(false);
    setLiveStock(getInitialStockForTenant(selectedTenantId));
  }, [selectedTenantId]);

  // Save selected department across all storage keys
  useEffect(() => {
    if (selectedDepartmentName && typeof window !== 'undefined') {
      localStorage.setItem('storeprint_portal_saved_dept', selectedDepartmentName);
      localStorage.setItem(`storeprint_portal_saved_dept_${selectedTenantId}`, selectedDepartmentName);
    }
  }, [selectedDepartmentName, selectedTenantId]);

  // Persist requester username locally on phone once verified (or when open mode allows any non-empty input)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = requesterName.trim();
    if (!raw) return;
    if (matchedRequester && matchedRequester.status === 'active') {
      const toStore = matchedRequester.domainUsername || normalizeDomainUsername(raw) || raw;
      localStorage.setItem(getSavedRequesterKey(selectedTenantId), toStore);
      localStorage.setItem('storeprint_portal_requester_name', toStore);
    } else if (!staffDirectory.policy.requireRegisteredStaff && !isRequesterBlocked) {
      const cleaned = raw.includes('@') || raw.includes('\\') ? normalizeDomainUsername(raw) : raw;
      if (cleaned) {
        localStorage.setItem(getSavedRequesterKey(selectedTenantId), cleaned);
        localStorage.setItem('storeprint_portal_requester_name', cleaned);
      }
    }
  }, [requesterName, matchedRequester, isRequesterBlocked, staffDirectory.policy.requireRegisteredStaff, selectedTenantId]);

  const handleSwitchRequester = () => {
    setRequesterName('');
    setStaffPin('');
    setAccessError(null);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(getSavedRequesterKey(selectedTenantId));
      localStorage.removeItem('storeprint_portal_requester_name');
    }
    setIsCartOpen(true);
  };

  // Save patients count
  useEffect(() => {
    if (patientsCount && typeof window !== 'undefined') {
      localStorage.setItem('storeprint_portal_patients_count', patientsCount);
    }
  }, [patientsCount]);

  // Subscribe & hydrate real-time warehouse stock from Firestore strictly for active tenant
  useEffect(() => {
    let cancelled = false;
    const applyRemoteStock = (remoteStock: Record<string, StockItem>) => {
      if (cancelled || !remoteStock || Object.keys(remoteStock).length === 0) return;
      setHasRemoteStock(true);
      setLiveStock(remoteStock);
      if (selectedTenantId === 'tenant-main-01') {
        saveDbStock(remoteStock, false);
      } else {
        const whId = getWarehouses(selectedTenantId)[0]?.id || 'wh-01';
        saveInventory(
          selectedTenantId,
          stockMapToInventoryProducts(remoteStock, selectedTenantId, whId),
          false
        );
      }
    };

    // 1. Initial direct fetch (master_stock first, then inventory_data fallback for branches)
    fetchStockFromFirestore(selectedTenantId)
      .then((remoteStock) => {
        if (remoteStock && Object.keys(remoteStock).length > 0) {
          applyRemoteStock(remoteStock);
          return null;
        }
        return fetchInventoryFromFirestore(selectedTenantId);
      })
      .then((fallbackItems) => {
        if (fallbackItems && Array.isArray(fallbackItems) && fallbackItems.length > 0) {
          applyRemoteStock(inventoryProductsToStockMap(fallbackItems));
        }
      })
      .catch(console.warn);

    // 2. Real-time Firestore listener
    const unsub = subscribeToFirestoreStock((newStock) => {
      applyRemoteStock(newStock);
    }, selectedTenantId);

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [selectedTenantId]);

  // Scroll to Top Listener
  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 250);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Auto-prompt mobile installation on first visit
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;

    if (!isStandalone) {
      const alreadyPrompted = sessionStorage.getItem('storeprint_portal_installed_prompted');
      if (!alreadyPrompted) {
        sessionStorage.setItem('storeprint_portal_installed_prompted', 'true');
        const timer = setTimeout(() => {
          setIsInstallModalOpen(true);
        }, 1500);
        return () => clearTimeout(timer);
      }
    }
  }, []);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleForceUpdate = () => {
    if (typeof window === 'undefined') return;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const reg of registrations) {
          reg.unregister();
        }
        if ('caches' in window) {
          caches.keys().then((keys) => {
            Promise.all(keys.map((k) => caches.delete(k))).then(() => {
              (window as any).location.reload();
            });
          });
        } else {
          (window as any).location.reload();
        }
      });
    } else {
      window.location.reload();
    }
  };

  // RULE 1: Catalog strictly matches active warehouse stock (#1..#activeCount) and excludes frozen/inactive items
  const inventoryItems = useMemo(() => {
    let sourceStock: Record<string, StockItem> = {};
    if (hasRemoteStock && liveStock && Object.keys(liveStock).length > 0) {
      sourceStock = liveStock;
    } else if (liveStock && Object.keys(liveStock).length > 0) {
      sourceStock = liveStock;
    } else if (selectedTenantId === 'tenant-main-01') {
      sourceStock = getDbStock();
    } else {
      const scopedInv = activeWarehouse ? getInventory(selectedTenantId, activeWarehouse.id) : [];
      const inv = scopedInv.length > 0 ? scopedInv : getInventory(selectedTenantId);
      sourceStock = inventoryProductsToStockMap(inv);
    }

    const catalog = getCanonicalWarehouseCatalog(sourceStock);

    return catalog.activeList.map((item, idx) => {
      const pkgSize = item.packageSize || detectPackageSize(item.name);
      let cleanUnit = item.unit || "יח'";
      if (cleanUnit === 'ליטר' || cleanUnit === 'מטר') {
        cleanUnit = pkgSize && pkgSize > 1 ? 'מארז' : "יח'";
      }
      const defaultMode = item.packagingMode || (pkgSize && pkgSize > 1 ? 'both' : (cleanUnit === "יח'" ? 'pieces_only' : 'package_only'));
      const norm = normalizeProductName(item.name) || item.name.trim().toLowerCase();
      const displayNumber = catalog.displayNumberByNormName.get(norm) ?? idx + 1;

      return {
        id: item.id || item.name,
        warehouseId: activeWarehouse?.id || 'wh-default',
        name: item.name,
        unit: cleanUnit as PackagingUnit,
        packageSize: pkgSize,
        packagingMode: defaultMode,
        currentStock: typeof item.currentStock === 'number' && !isNaN(item.currentStock) ? item.currentStock : 0,
        minThreshold: item.minThreshold || 10,
        colIndex: item.colIndex || idx + 4,
        displayNumber,
        isActive: true,
        limitByPatients: Boolean(item.limitByPatients),
        category: detectItemCategory(item.name),
      };
    });
  }, [hasRemoteStock, liveStock, selectedTenantId, activeWarehouse]);

  const [orderHistoryVersion, setOrderHistoryVersion] = useState(0);

  // Sync tenant orders from Firestore on load and on tenant change
  useEffect(() => {
    fetchOrdersFromFirestore(selectedTenantId)
      .then(() => setOrderHistoryVersion((v) => v + 1))
      .catch(console.warn);
  }, [selectedTenantId]);

  // Department's own past submissions (strictly isolated to active tenant)
  const myDeptOrders = useMemo(() => {
    return getTenantOrders(selectedTenantId).filter(
      (o) =>
        o.departmentName === selectedDepartmentName &&
        (selectedTenantId === 'tenant-main-01' ? (!o.tenantId || o.tenantId === 'tenant-main-01') : o.tenantId === selectedTenantId)
    );
  }, [selectedTenantId, selectedDepartmentName, orderSuccessNumber, orderHistoryVersion]);

  // 30-day per-item ordering statistics for the active department (hint-only; never pre-fills cart)
  const deptMonthlyItemStats = useMemo(() => {
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const cutoffMs = nowMs - THIRTY_DAYS_MS;

    const acc = new Map<
      string,
      { totalQty: number; orderCount: number; lastOrderedAt: number; lastUnit: string }
    >();

    for (const order of myDeptOrders) {
      const createdMs = new Date(order.createdAt).getTime();
      if (!Number.isFinite(createdMs) || createdMs < cutoffMs) continue;

      for (const it of order.items || []) {
        const qty = Number(it.orderedQty);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const norm = normalizeProductName(it.name) || it.name.trim().toLowerCase();
        if (!norm) continue;

        const prev = acc.get(norm);
        if (!prev) {
          acc.set(norm, {
            totalQty: qty,
            orderCount: 1,
            lastOrderedAt: createdMs,
            lastUnit: it.orderedUnit || "יח'",
          });
        } else {
          prev.totalQty += qty;
          prev.orderCount += 1;
          if (createdMs >= prev.lastOrderedAt) {
            prev.lastOrderedAt = createdMs;
            prev.lastUnit = it.orderedUnit || prev.lastUnit;
          }
        }
      }
    }

    const stats = new Map<
      string,
      { avgQty: number; avgLabel: string; orderCount: number; lastOrderedAt: number; lastOrderedLabel: string; lastUnit: string }
    >();

    acc.forEach((v, key) => {
      const avgQty = Math.round((v.totalQty / v.orderCount) * 10) / 10;
      const avgLabel = Number.isInteger(avgQty) ? String(avgQty) : avgQty.toFixed(1);
      const daysSince = Math.max(0, Math.floor((nowMs - v.lastOrderedAt) / (24 * 60 * 60 * 1000)));
      const lastOrderedLabel =
        daysSince === 0 ? 'הוזמן היום' : daysSince === 1 ? 'הוזמן אתמול' : `הוזמן לפני ${daysSince} ימים`;

      stats.set(key, {
        avgQty,
        avgLabel,
        orderCount: v.orderCount,
        lastOrderedAt: v.lastOrderedAt,
        lastOrderedLabel,
        lastUnit: v.lastUnit,
      });
    });

    return stats;
  }, [myDeptOrders]);

  const frequentItemsCount = useMemo(() => {
    if (deptMonthlyItemStats.size === 0) return 0;
    return inventoryItems.filter((p) => {
      const norm = normalizeProductName(p.name) || p.name.trim().toLowerCase();
      return deptMonthlyItemStats.has(norm);
    }).length;
  }, [inventoryItems, deptMonthlyItemStats]);

  // Filtered Products by Category & Search Query
  const filteredProducts = useMemo(() => {
    return inventoryItems.filter((p) => {
      // Category Filter
      if (categoryFilter === 'in_cart') {
        const inCartQty = cart[p.id]?.orderedQty || 0;
        if (inCartQty <= 0) return false;
      } else if (categoryFilter === 'frequent') {
        const norm = normalizeProductName(p.name) || p.name.trim().toLowerCase();
        if (!deptMonthlyItemStats.has(norm)) return false;
      } else if (categoryFilter === 'in_stock') {
        if (p.currentStock <= 0) return false;
      } else if (categoryFilter !== 'all') {
        if (p.category !== categoryFilter) return false;
      }

      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const numQuery = q.replace(/^#/, '');
        const matchesName = p.name.toLowerCase().includes(q);
        const matchesUnit = p.unit && p.unit.toLowerCase().includes(q);
        const matchesIndex =
          numQuery !== '' &&
          (String(p.displayNumber).includes(numQuery) || String(p.colIndex).includes(numQuery));
        if (!matchesName && !matchesUnit && !matchesIndex) return false;
      }

      return true;
    });
  }, [inventoryItems, categoryFilter, searchQuery, cart, deptMonthlyItemStats]);

  // Cart totals
  const cartItemsList: MultiTenantOrderItem[] = useMemo(() => {
    return (Object.values(cart) as MultiTenantOrderItem[]).filter(
      (item) => Boolean(item && item.orderedQty > 0)
    );
  }, [cart]);

  const totalCartCount = useMemo(() => {
    return cartItemsList.reduce((acc, item) => acc + item.orderedQty, 0);
  }, [cartItemsList]);

  // Handlers for cart
  const handleSetQty = (product: any, unit: PackagingUnit, exactQty: number) => {
    const safeQty = Math.max(0, exactQty);
    if (product.limitByPatients && safeQty > 0) {
      const maxAllowed = parseInt(patientsCount, 10);
      if (isNaN(maxAllowed) || maxAllowed <= 0) {
        alert(
          `הפריט "${product.name}" מוגבל לפי כמות המטופלים במחלקה.\nנא להזין תחילה את מספר המטופלים במחלקה.`
        );
        return;
      }
      if (safeQty > maxAllowed) {
        alert(
          `הכמות המרבית להזמנה עבור "${product.name}" היא ${maxAllowed} יח' (לפי מספר המטופלים הרשום במחלקה).`
        );
        return;
      }
    }

    setCart((prev) => {
      if (safeQty === 0) {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      }

      const existing = prev[product.id] || {
        id: `item-${product.id}`,
        productId: product.id,
        name: product.name,
        orderedQty: 0,
        orderedUnit: unit || product.unit || "יח'",
      };

      return {
        ...prev,
        [product.id]: {
          ...existing,
          orderedQty: safeQty,
          orderedUnit: unit,
        },
      };
    });
  };

  const handleUpdateQty = (product: any, unit: PackagingUnit, delta: number) => {
    const currentQty = cart[product.id]?.orderedQty || 0;
    handleSetQty(product, unit, currentQty + delta);
  };

  const handleUnitChange = (product: any, newUnit: PackagingUnit) => {
    setCart((prev) => {
      if (!prev[product.id]) return prev;
      return {
        ...prev,
        [product.id]: {
          ...prev[product.id],
          orderedUnit: newUnit,
        },
      };
    });
  };

  const getProductActiveUnit = (product: any): PackagingUnit => {
    // 1. If packagingMode is pieces_only, strictly return "יח'"
    if (product.packagingMode === 'pieces_only') {
      return "יח'";
    }

    const primaryPackUnit = (product.unit && product.unit !== "יח'" && product.unit !== 'מטר' ? product.unit : 'חבילה') as PackagingUnit;
    // 2. If packagingMode is package_only, strictly return package unit
    if (product.packagingMode === 'package_only') {
      return primaryPackUnit;
    }

    // 3. If in cart, prioritize selected cart unit
    if (cart[product.id]?.orderedUnit) {
      return cart[product.id].orderedUnit as PackagingUnit;
    }

    // 4. If selected by user toggle
    if (selectedUnits[product.id]) {
      return selectedUnits[product.id];
    }

    // 5. Default: if both mode, default to primaryPackUnit if packageSize > 1
    if (product.packageSize && product.packageSize > 1) {
      return primaryPackUnit;
    }
    return (product.unit && product.unit !== 'מטר' ? product.unit : "יח'") as PackagingUnit;
  };

  const handleToggleProductUnit = (product: any, newUnit: PackagingUnit) => {
    setSelectedUnits((prev) => ({ ...prev, [product.id]: newUnit }));
    if (cart[product.id]) {
      handleUnitChange(product, newUnit);
    }
  };

  const handleClearCart = () => {
    if (window.confirm('האם לאפס ולרוקן את כל סל ההזמנה?')) {
      setCart({});
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccessError(null);
    if (!selectedDepartmentName.trim()) {
      alert('נא לבחור את שם המחלקה המזמינה');
      setIsDeptModalOpen(true);
      return;
    }
    if (!requesterName.trim()) {
      setAccessError('נא להזין שם משתמש בדומיין (החלק לפני @)');
      alert('נא להזין שם משתמש בדומיין (החלק לפני @)');
      return;
    }
    if (!patientsCount.trim() || parseInt(patientsCount, 10) <= 0) {
      alert('נא להזין את מספר המטופלים במחלקה כעת');
      return;
    }
    if (cartItemsList.length === 0) {
      alert('סל ההזמנה ריק. נא לבחור לפחות פריט אחד להזמנה.');
      return;
    }

    try {
      const accessCheck = await checkRequesterOrderAccess({
        directory: staffDirectory,
        requesterName,
        departmentName: selectedDepartmentName,
        pin: staffPin,
      });
      if (!accessCheck.allowed) {
        setAccessError(accessCheck.message || 'אינך מורשה לשלוח הזמנות בסניף זה.');
        return;
      }
    } catch (err) {
      console.error('Staff access check error:', err);
      setAccessError('שגיאה בבדיקת הרשאת העובד. נסה לרענן את האפליקציה ולנסות שוב.');
      return;
    }

    // All fields valid -> Trigger Final Pre-Submit Department Verification Modal
    setIsFinalConfirmOpen(true);
  };

  const handleFinalSubmitOrder = async () => {
    setIsSubmitting(true);
    setAccessError(null);
    try {
      const accessCheck = await checkRequesterOrderAccess({
        directory: staffDirectory,
        requesterName,
        departmentName: selectedDepartmentName,
        pin: staffPin,
      });
      if (!accessCheck.allowed) {
        setAccessError(accessCheck.message || 'אינך מורשה לשלוח הזמנות בסניף זה.');
        setIsFinalConfirmOpen(false);
        return;
      }

      const resolvedDisplayName =
        accessCheck.matchedMember?.fullName?.trim() ||
        normalizeDomainUsername(requesterName) ||
        requesterName.trim();

      if (typeof window !== 'undefined') {
        const savedLogin =
          accessCheck.matchedMember?.domainUsername ||
          normalizeDomainUsername(requesterName) ||
          requesterName.trim();
        if (savedLogin) {
          localStorage.setItem(getSavedRequesterKey(selectedTenantId), savedLogin);
          localStorage.setItem('storeprint_portal_requester_name', savedLogin);
        }
      }

      const formattedNotes = [
        resolvedDisplayName ? `שם מזמין/ה: ${resolvedDisplayName}` : '',
        notes.trim() ? notes.trim() : '',
      ]
        .filter(Boolean)
        .join(' | ');

      // 1. Create order synchronously in local tenant DB (guaranteed 100% saved on device!)
      const newOrder = createTenantOrder(selectedTenantId, {
        tenantId: selectedTenantId,
        warehouseId: activeWarehouse?.id || 'wh-default',
        departmentId: `dept-${Date.now()}`,
        departmentName: selectedDepartmentName.trim(),
        items: cartItemsList,
        totalItemsCount: cartItemsList.length,
        notes: formattedNotes,
        requesterName: resolvedDisplayName,
        requesterStaffId: accessCheck.matchedMember?.id,
        patientsCount: patientsCount.trim() || '',
        status: 'NEW',
        source: 'WEB_PORTAL',
        printed: false,
      });

      // 2. Optimistic instant UI update: clear cart, show success banner, close modal immediately!
      setLastSubmittedOrder(newOrder);
      setOrderSuccessNumber(newOrder.orderNumber);
      setCart({});
      setNotes('');
      setStaffPin('');
      setAccessError(null);
      setIsFinalConfirmOpen(false);
      setIsCartOpen(false);
      window.dispatchEvent(new Event('storeprint_order_created'));

      // 3. Fast push to Firestore (with 4s timeout protection and background retry)
      pushOrderToFirestore(newOrder, selectedTenantId, 4000)
        .then((ok) => {
          if (!ok) {
            console.warn('Order saved locally, background cloud push in progress');
          }
        })
        .catch((err) => {
          console.warn('Background Firestore push warning (order safe in device DB):', err);
        });
    } catch (err: any) {
      console.error('Order submit error:', err);
      alert(err.message || 'שגיאה בשליחת ההזמנה');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canDeleteFromPortal = Boolean(staffDirectory.policy.allowPortalOrderDelete);

  const handleDeleteOrderFromPortal = (orderId: string) => {
    if (!canDeleteFromPortal) {
      alert('מחיקת הזמנות מפורטל המחלקות חסומה על ידי מדיניות האבטחה של המחסן.');
      return;
    }
    const targetOrder = myDeptOrders.find((o) => o.id === orderId);
    if (targetOrder?.printed) {
      alert('לא ניתן למחוק הזמנה שכבר הודפסה וסופקה במחסן.');
      return;
    }
    if (!window.confirm('האם למחוק הזמנה זו מההיסטוריה?')) return;
    deleteTenantOrder(selectedTenantId, orderId);
    deleteOrderFromFirestore(orderId, selectedTenantId).catch(console.warn);
    setOrderHistoryVersion((v) => v + 1);
  };

  const handleClearDepartmentOrders = () => {
    if (!canDeleteFromPortal) {
      alert('מחיקת היסטוריית הזמנות מפורטל המחלקות חסומה על ידי מדיניות האבטחה של המחסן.');
      return;
    }
    const deletableOrders = myDeptOrders.filter((o) => !o.printed);
    if (deletableOrders.length === 0) {
      alert('אין הזמנות פתוחות למחיקה (הזמנות שהודפסו נשמרות בתיעוד המחסן).');
      return;
    }
    if (!window.confirm(`האם לנקות ${deletableOrders.length} הזמנות ממתינות של מחלקת ${selectedDepartmentName}?`)) return;
    deletableOrders.forEach((o) => {
      deleteTenantOrder(selectedTenantId, o.id);
      deleteOrderFromFirestore(o.id, selectedTenantId).catch(console.warn);
    });
    setOrderHistoryVersion((v) => v + 1);
  };

  return (
    <div
      className={`min-h-screen ${
        isLight ? 'bg-slate-100 text-slate-900' : 'bg-slate-950 text-slate-100'
      } font-sans pb-36 text-sm selection:bg-indigo-500 selection:text-white transition-colors duration-200`}
      dir="rtl"
    >
      {/* Sticky Header & Navigation Area */}
      <div
        className={`sticky top-0 z-30 ${
          isLight ? 'bg-white/95 border-slate-200/90 shadow-xs' : 'bg-slate-900/95 border-slate-800 shadow-md'
        } backdrop-blur-md border-b transition-colors duration-200`}
      >
        {/* Top App Header */}
        <header className="px-3 sm:px-4 pt-2.5 pb-2">
          <div className="max-w-2xl mx-auto space-y-2">
            {/* Row 1: Prominent Department Selector (Hero) + Quick Actions */}
            <div className="flex items-center justify-between gap-2">
              {/* Department Selector Hero Button */}
              <button
                onClick={() => setIsDeptModalOpen(true)}
                className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 ${
                  isLight
                    ? 'bg-amber-50 hover:bg-amber-100/90 text-amber-950 border-amber-400 shadow-xs ring-2 ring-amber-400/30'
                    : 'bg-amber-950/40 hover:bg-amber-900/60 text-amber-100 border-amber-500/60 ring-2 ring-amber-500/20'
                } rounded-2xl border-2 transition-all cursor-pointer text-right group`}
                title="לחץ כאן להחלפת המחלקה המזמינה"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1.5 bg-amber-200/80 dark:bg-amber-800/80 text-amber-800 dark:text-amber-100 rounded-xl shrink-0">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`text-[10px] ${
                        isLight ? 'text-amber-800' : 'text-amber-300'
                      } font-extrabold leading-tight flex items-center gap-1`}
                    >
                      <span>מחלקה מזמינה:</span>
                      <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80 font-normal hidden xs:inline">
                        (לחץ להחלפה)
                      </span>
                    </div>
                    <div
                      className={`font-black text-xs sm:text-sm ${
                        isLight ? 'text-slate-900' : 'text-white'
                      } truncate`}
                    >
                      {selectedDepartmentName}
                    </div>
                  </div>
                </div>
                <ChevronDown className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 group-hover:translate-y-0.5 transition-transform" />
              </button>

              {/* Action Buttons */}
              <div className="flex items-center gap-1 shrink-0">
                {/* Theme Toggle Button */}
                <button
                  onClick={toggleTheme}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-indigo-600 border-slate-300 shadow-xs'
                      : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700'
                  }`}
                  title={isLight ? 'מעבר למצב כהה (Dark Mode)' : 'מעבר למצב בהיר קליני (Light Mode)'}
                >
                  {isLight ? <Moon className="w-4 h-4 text-indigo-600" /> : <Sun className="w-4 h-4 text-amber-400" />}
                </button>

                <button
                  onClick={() => setIsHistoryModalOpen(true)}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl border transition-colors cursor-pointer relative ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="היסטוריית הזמנות המחלקה"
                >
                  <Clock className="w-4 h-4 text-sky-500" />
                  {myDeptOrders.length > 0 && (
                    <span className="absolute -top-1 -right-1 bg-sky-500 text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                      {myDeptOrders.length}
                    </span>
                  )}
                </button>

                <button
                  onClick={handleForceUpdate}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="רענן ומשוך גרסה עדכנית מהענן"
                >
                  <RotateCcw className="w-4 h-4 text-emerald-500" />
                </button>

                <button
                  onClick={() => setIsInstallModalOpen(true)}
                  className={`w-9 h-9 flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="התקנת האפליקציה למסך הבית"
                >
                  <Smartphone className="w-4 h-4 text-sky-500" />
                </button>
              </div>
            </div>

            {/* Row 2: Destination Warehouse & Cloud Status */}
            <div className="flex items-center justify-between text-[11px] px-1 font-medium pt-0.5">
              {activeWarehouse && (
                <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 min-w-0">
                  <Package className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="text-[10px] text-slate-400 shrink-0">יעד אספקה:</span>
                  <span className="font-bold text-slate-700 dark:text-slate-200 truncate">
                    {activeTenant?.name ? `${activeTenant.name} • ` : ''}{activeWarehouse.name}
                  </span>
                </div>
              )}
              <div
                className={`flex items-center gap-1.5 px-2 py-0.5 ${
                  isLight
                    ? 'bg-emerald-50 border-emerald-300/80 text-emerald-800'
                    : 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                } border rounded-lg text-[10px] font-bold shrink-0`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>ענן מחובר</span>
              </div>
            </div>
          </div>
        </header>

        {/* Search & Category Sub-Header */}
        <div
          className={`border-t ${
            isLight ? 'bg-slate-50/70 border-slate-200/90' : 'bg-slate-950/60 border-slate-800'
          } px-3 sm:px-4 py-2 transition-colors duration-200`}
        >
          <div className="max-w-2xl mx-auto space-y-2">
            {/* Search Bar */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-3.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש פריט, ציוד רפואי, חבישה, כפפות..."
                className={`w-full pr-10 pl-10 py-2.5 rounded-xl text-sm font-medium ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 shadow-xs'
                    : 'bg-slate-900 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 shadow-inner'
                } border focus:outline-none transition-all`}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className={`absolute left-3.5 top-2.5 p-1 rounded-full cursor-pointer ${
                    isLight
                      ? 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                  title="נקה חיפוש"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Category Pills (Horizontal Scroll) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-xs">
              {[
                { id: 'all', label: '🌟 הכל', count: inventoryItems.length },
                { id: 'frequent', label: '⭐ הקבועים של המחלקה', count: frequentItemsCount },
                { id: 'gloves', label: '🧤 כפפות ומיגון', count: inventoryItems.filter((i) => i.category === 'gloves').length },
                { id: 'dressings', label: '🩹 חבישה וגאזות', count: inventoryItems.filter((i) => i.category === 'dressings').length },
                { id: 'hygiene', label: '🧼 ספיגה והיגיינה', count: inventoryItems.filter((i) => i.category === 'hygiene').length },
                { id: 'medical', label: '💉 עירוי ורפואי', count: inventoryItems.filter((i) => i.category === 'medical').length },
                { id: 'in_stock', label: '⚡ במלאי זמין', count: inventoryItems.filter((i) => i.currentStock > 0).length },
                { id: 'in_cart', label: `🛒 בסל (${totalCartCount})`, count: cartItemsList.length },
              ].map((cat) => {
                const isSelected = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    onClick={() => setCategoryFilter(cat.id as any)}
                    className={`px-3 py-1.5 rounded-xl font-bold whitespace-nowrap transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                        : isLight
                          ? 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/90 shadow-xs'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                    }`}
                  >
                    <span>{cat.label}</span>
                    {cat.count > 0 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                          isSelected
                            ? 'bg-indigo-800/80 text-white'
                            : isLight
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {cat.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Main Shopping Area */}
      <main className="max-w-2xl mx-auto p-3 sm:p-4 space-y-3">
        {/* Saved Verified Staff Identity Pill on Phone */}
        {matchedRequester && matchedRequester.status === 'active' && (
          <div
            className={`rounded-2xl border px-3.5 py-2 flex items-center justify-between gap-2 text-xs ${
              isLight
                ? 'bg-emerald-50/90 border-emerald-200 text-emerald-900'
                : 'bg-emerald-950/40 border-emerald-800/70 text-emerald-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="truncate font-bold">
                מחובר כ: <strong className={isLight ? 'text-slate-900' : 'text-white'}>{matchedRequester.fullName}</strong>
                {matchedRequester.domainUsername && (
                  <span dir="ltr" className="font-mono text-[11px] opacity-80 mr-1.5">
                    (@{matchedRequester.domainUsername})
                  </span>
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={handleSwitchRequester}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                isLight
                  ? 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-emerald-900/60 border border-emerald-700 text-emerald-200 hover:bg-emerald-800/80'
              }`}
            >
              החלף משתמש
            </button>
          </div>
        )}

        {(isRequesterBlocked || accessError) && (
          <div
            className={`rounded-2xl border-2 p-3.5 flex items-start gap-2.5 text-xs ${
              isLight
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-rose-950/50 border-rose-500/60 text-rose-100'
            }`}
          >
            <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-black text-sm">
                {isRequesterBlocked ? 'גישה להזמנות חסומה עבור שם זה' : 'שגיאת אימות מזמין'}
              </div>
              <p className="leading-relaxed">
                {accessError ||
                  (matchedRequester?.blockedReason
                    ? `הגישה להזמנות עבור "${matchedRequester.fullName}" נחסמה (${matchedRequester.blockedReason}).`
                    : `הגישה להזמנות עבור "${matchedRequester?.fullName || requesterName}" נחסמה על ידי הנהלת המחסן.`)}
              </p>
            </div>
          </div>
        )}

        {/* Success Confirmation Card */}
        {orderSuccessNumber && lastSubmittedOrder && (
          <div
            className={`${
              isLight
                ? 'bg-gradient-to-br from-emerald-50 to-white border-2 border-emerald-500 shadow-xl'
                : 'bg-gradient-to-br from-emerald-950/90 to-slate-900 border-2 border-emerald-500/60 shadow-2xl'
            } rounded-3xl p-5 space-y-4 animate-in fade-in zoom-in-95 duration-200`}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div
                  className={`p-3 ${
                    isLight
                      ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                      : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                  } rounded-2xl border`}
                >
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h3 className={`text-lg font-black ${isLight ? 'text-emerald-950' : 'text-white'}`}>
                    ההזמנה נשלחה בהצלחה למחסן! 🎉
                  </h3>
                  <p className={`text-xs ${isLight ? 'text-emerald-800' : 'text-emerald-300'} font-mono mt-0.5`}>
                    מספר הזמנה: <strong>{orderSuccessNumber}</strong> • מחלקת {lastSubmittedOrder.departmentName}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setOrderSuccessNumber(null);
                  setLastSubmittedOrder(null);
                }}
                className={`p-1.5 rounded-lg cursor-pointer ${
                  isLight
                    ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <button
                onClick={() => {
                  setOrderSuccessNumber(null);
                  setLastSubmittedOrder(null);
                }}
                className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-sm shadow-md cursor-pointer transition-colors text-center flex items-center justify-center gap-2"
              >
                <span>אישור וביצוע הזמנה נוספת ✓</span>
              </button>
            </div>
          </div>
        )}

        {/* Results Counter if searching or filtering */}
        {(searchQuery || categoryFilter !== 'all') && (
          <div className="flex items-center justify-between text-xs px-1">
            <span className={`font-semibold ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              נמצאו {filteredProducts.length} פריטים
            </span>
            <button
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
              }}
              className="text-indigo-600 hover:underline cursor-pointer font-bold"
            >
              איפוס סינון
            </button>
          </div>
        )}

        {/* Frequent Items Info Banner */}
        {categoryFilter === 'frequent' && (
          <div
            className={`rounded-2xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
              isLight
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : 'bg-sky-950/40 border-sky-800/70 text-sky-200'
            }`}
          >
            <span className="shrink-0">📋</span>
            <span className="font-semibold">
              פריטים שהוזמנו במחלקה ב-30 הימים האחרונים — יש לבדוק מלאי במחלקה ולהזין כמות ידנית.
            </span>
          </div>
        )}

        {/* Product Cards List */}
        <div className="space-y-3 pt-0.5">
          {filteredProducts.length === 0 ? (
            <div
              className={`${
                isLight ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-800'
              } border rounded-3xl p-8 text-center space-y-3 shadow-xs`}
            >
              <Package className={`w-12 h-12 ${isLight ? 'text-slate-400' : 'text-slate-600'} mx-auto`} />
              <div>
                <h4 className={`text-base font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  לא נמצאו פריטים מתאימים
                </h4>
                <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'} mt-1`}>
                  נסה לשנות את מילת החיפוש או לבחור קטגוריה אחרת
                </p>
              </div>
              <button
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                }}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-xs"
              >
                הצג את כל הפריטים
              </button>
            </div>
          ) : (
            filteredProducts.map((product) => {
              const inCartQty = cart[product.id]?.orderedQty || 0;
              const isSelected = inCartQty > 0;
              const isOutOfStock = product.currentStock <= 0;
              const isLowStock = product.currentStock > 0 && product.currentStock <= product.minThreshold;
              const normProductName = normalizeProductName(product.name) || product.name.trim().toLowerCase();
              const monthlyStat = deptMonthlyItemStats.get(normProductName);

              return (
                <div
                  key={product.id}
                  className={`rounded-2xl p-3.5 sm:p-4 border transition-all ${
                    isSelected
                      ? isLight
                        ? 'bg-indigo-50/70 border-indigo-400 shadow-md ring-1 ring-indigo-400/30'
                        : 'bg-slate-900 border-indigo-500/80 shadow-lg shadow-indigo-950/40 ring-1 ring-indigo-500/30'
                      : isLight
                        ? 'bg-white border-slate-200/90 hover:border-slate-300 shadow-sm'
                        : 'bg-slate-900 border-slate-800/90 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    {/* Product Info */}
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Index number badge */}
                        <span
                          className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-md ${
                            isLight
                              ? 'bg-slate-100 text-slate-600 border border-slate-200'
                              : 'bg-slate-800 text-slate-400 border border-slate-700'
                          }`}
                        >
                          #{product.displayNumber}
                        </span>

                        <span
                          className={`font-black text-base sm:text-lg leading-snug ${
                            isLight ? 'text-slate-900' : 'text-white'
                          }`}
                        >
                          {product.name}
                        </span>

                        {product.limitByPatients && (
                          <span className="text-[11px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-md">
                            מוגבל לפי מטופלים
                          </span>
                        )}
                      </div>

                      {/* Badges: Stock Availability & Packaging Unit */}
                      <div className="flex items-center gap-2 flex-wrap text-xs">
                        {/* Live Stock Badge */}
                        {isOutOfStock ? (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                              isLight
                                ? 'text-rose-700 bg-rose-50 border-rose-200'
                                : 'text-rose-400 bg-rose-950/40 border-rose-900/40'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                            אזל זמנית מהמלאי
                          </span>
                        ) : isLowStock ? (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                              isLight
                                ? 'text-amber-800 bg-amber-50 border-amber-300'
                                : 'text-amber-300 bg-amber-950/40 border-amber-800/40'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                            נותרו במלאי: {product.currentStock} {product.unit}
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                              isLight
                                ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                                : 'text-emerald-400 bg-emerald-950/40 border-emerald-900/40'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                            במלאי: {product.currentStock} {product.unit}
                          </span>
                        )}

                        {/* Packaging Unit & Mode Badge */}
                        {(() => {
                          if (product.packagingMode === 'pieces_only') {
                            return (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                                  isLight
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                                }`}
                                title="מוצר המוזמן ביחידות בודדות בלבד"
                              >
                                <span>🔹</span>
                                <span>בודדים בלבד (יח')</span>
                              </span>
                            );
                          }

                          if (product.packagingMode === 'package_only') {
                            return (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                                  isLight
                                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                    : 'bg-indigo-950/60 text-indigo-300 border-indigo-800'
                                }`}
                                title="מוצר המוזמן באריזות שלמות בלבד"
                              >
                                <span>📦</span>
                                <span>
                                  אריזה בלבד: {product.unit}
                                  {product.packageSize && product.packageSize > 1 ? ` (${product.packageSize} יח')` : ''}
                                </span>
                              </span>
                            );
                          }

                          // Both / Default: Can order either package or individual units
                          return product.packageSize && product.packageSize > 1 ? (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                                isLight
                                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                                  : 'bg-sky-950/60 text-sky-300 border-sky-800'
                              }`}
                              title="כמות יחידות במארז"
                            >
                              <span>📦</span>
                              <span>מארז של {product.packageSize} יח' ({product.unit})</span>
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                                isLight
                                  ? 'bg-slate-50 text-slate-700 border-slate-200'
                                  : 'bg-slate-800/80 text-slate-300 border-slate-700'
                              }`}
                            >
                              <span>אריזה:</span>
                              <strong className={isLight ? 'text-slate-900' : 'text-white'}>
                                {product.unit}
                              </strong>
                            </span>
                          );
                        })()}

                        {/* 30-day department average hint (read-only guidance, never pre-fills qty) */}
                        {monthlyStat && (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                              isLight
                                ? 'bg-violet-50 text-violet-800 border-violet-200'
                                : 'bg-violet-950/50 text-violet-300 border-violet-800/70'
                            }`}
                            title={`ממוצע מחלקתי מ-${monthlyStat.orderCount} הזמנות ב-30 הימים האחרונים`}
                          >
                            <span>📊</span>
                            <span>
                              ממוצע להזמנה (30 יום): {monthlyStat.avgLabel} {monthlyStat.lastUnit} • {monthlyStat.lastOrderedLabel}
                            </span>
                          </span>
                        )}
                      </div>

                      {/* Unit Choice Toggle: Package vs Pieces (ONLY when packagingMode === 'both' or allows choice) */}
                      {(() => {
                        if (product.packagingMode === 'pieces_only' || product.packagingMode === 'package_only') {
                          return null;
                        }
                        const itemPkgSize = product.packageSize || detectPackageSize(product.name);
                        const primaryPackUnit = (product.unit && product.unit !== "יח'" && product.unit !== 'מטר' ? product.unit : 'חבילה') as PackagingUnit;
                        const hasPackagingChoice = Boolean(itemPkgSize && itemPkgSize > 1) || (Boolean(product.unit) && product.unit !== "יח'");
                        const activeUnit = getProductActiveUnit(product);

                        if (!hasPackagingChoice) return null;

                        return (
                          <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                            <span className={`text-[10px] font-bold ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                              הזמן לפי:
                            </span>
                            <div
                              className={`inline-flex p-0.5 rounded-xl border ${
                                isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-950 border-slate-700'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleToggleProductUnit(product, primaryPackUnit)}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                                  activeUnit === primaryPackUnit
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : isLight
                                      ? 'text-slate-600 hover:text-slate-900'
                                      : 'text-slate-400 hover:text-white'
                                }`}
                                title={`הזמן לפי ${primaryPackUnit} (אריזה)`}
                              >
                                📦 {primaryPackUnit}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleProductUnit(product, "יח'")}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                                  activeUnit === "יח'"
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : isLight
                                      ? 'text-slate-600 hover:text-slate-900'
                                      : 'text-slate-400 hover:text-white'
                                }`}
                                title="הזמן לפי יחידות בודדות (יח')"
                              >
                                יח' (בודדים)
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Quantity Selector - Large Touch Targets */}
                    <div className="shrink-0 flex flex-col items-end gap-1.5">
                      {(() => {
                        const itemPkgSize = product.packageSize || detectPackageSize(product.name);
                        const activeUnit = getProductActiveUnit(product);

                        if (!isSelected) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(product, activeUnit, 1)}
                              className="h-11 sm:h-12 px-5 sm:px-6 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 active:scale-95 text-white rounded-xl text-sm font-black shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
                            >
                              <Plus className="w-4 h-4 stroke-[3]" />
                              <span>הוסף {activeUnit}</span>
                            </button>
                          );
                        }

                        return (
                          <div className="space-y-1.5">
                            {/* Stepper Pill */}
                            <div
                              className={`flex items-center rounded-2xl p-1 shadow-sm border ${
                                isLight
                                  ? 'bg-white border-indigo-300 shadow-sm'
                                  : 'bg-slate-950 border-indigo-500/60 shadow-inner'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleUpdateQty(product, activeUnit, -1)}
                                className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                                  inCartQty === 1
                                    ? 'text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600'
                                    : isLight
                                      ? 'text-slate-700 hover:bg-slate-100 active:bg-slate-200'
                                      : 'text-slate-300 hover:bg-slate-800 active:bg-slate-700'
                                }`}
                                title={inCartQty === 1 ? 'הסר מהסל' : 'הפחת 1'}
                              >
                                {inCartQty === 1 ? (
                                  <Trash2 className="w-5 h-5 text-rose-500" />
                                ) : (
                                  <Minus className="w-5 h-5 stroke-[2.5]" />
                                )}
                              </button>

                              <div className="flex flex-col items-center justify-center">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  min="0"
                                  value={inCartQty}
                                  onChange={(e) =>
                                    handleSetQty(product, activeUnit, parseInt(e.target.value, 10) || 0)
                                  }
                                  className={`w-14 sm:w-16 h-8 text-center bg-transparent text-lg sm:text-xl font-black focus:outline-none ${
                                    isLight ? 'text-slate-900' : 'text-white'
                                  }`}
                                />
                                <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 -mt-1">
                                  {activeUnit}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleUpdateQty(product, activeUnit, 1)}
                                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-all cursor-pointer active:scale-95"
                                title="הוסף 1"
                              >
                                <Plus className="w-5 h-5 stroke-[3]" />
                              </button>
                            </div>

                            {/* Total pieces note if package is selected */}
                            {activeUnit !== "יח'" && itemPkgSize && itemPkgSize > 1 && (
                              <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 text-left pr-1">
                                (= {inCartQty * itemPkgSize} יחידות)
                              </div>
                            )}

                            {/* Quick Increment Chips */}
                            <div className="flex items-center justify-end gap-1.5 pt-0.5">
                              {[1, 5, 10].map((inc) => (
                                <button
                                  key={inc}
                                  type="button"
                                  onClick={() => handleUpdateQty(product, activeUnit, inc)}
                                  className={`h-7 px-2.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer active:scale-95 ${
                                    isLight
                                      ? 'bg-slate-50 hover:bg-indigo-50 text-indigo-700 border-slate-200 hover:border-indigo-300'
                                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                                  }`}
                                  title={`הוסף עוד ${inc} ${activeUnit}`}
                                >
                                  +{inc}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </main>

      {/* Floating Bottom Sticky Cart Bar */}
      {totalCartCount > 0 && !isCartOpen && (
        <div className="fixed bottom-4 inset-x-0 z-30 px-3 max-w-2xl mx-auto animate-in slide-in-from-bottom-5 duration-200">
          <button
            onClick={() => setIsCartOpen(true)}
            className="w-full py-3.5 px-5 bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 hover:from-emerald-500 hover:to-indigo-500 text-white rounded-2xl shadow-2xl flex items-center justify-between font-black text-sm sm:text-base cursor-pointer transition-all active:scale-[0.99] border border-white/20"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 bg-white/20 rounded-xl">
                <ShoppingBag className="w-6 h-6 text-white" />
              </div>
              <div className="text-right">
                <div className="text-sm sm:text-base font-black">
                  {cartItemsList.length} פריטים בסל ({totalCartCount} יח')
                </div>
                <div className="text-xs text-emerald-100 font-medium">
                  מחלקת {selectedDepartmentName}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 bg-white/20 hover:bg-white/30 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-colors">
              <span>המשך להזמנה</span>
              <ChevronRight className="w-4 h-4 rotate-180" />
            </div>
          </button>
        </div>
      )}

      {/* Scroll to Top Button */}
      {showScrollTop && (
        <button
          onClick={scrollToTop}
          className={`fixed left-4 z-20 p-3 ${
            isLight
              ? 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
          } rounded-full shadow-xl border cursor-pointer transition-all ${
            totalCartCount > 0 ? 'bottom-24' : 'bottom-6'
          }`}
          title="חזרה לראש העמוד"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      )}

      {/* Slide-Up Bottom Cart Drawer / Checkout Sheet */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150 p-0 sm:p-4"
          dir="rtl"
        >
          <div
            className={`${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-slate-900 border-slate-800 text-white'
            } border rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl animate-in slide-in-from-bottom duration-200`}
          >
            {/* Drawer Header */}
            <div
              className={`p-4 border-b ${
                isLight ? 'border-slate-200' : 'border-slate-800'
              } flex items-center justify-between shrink-0`}
            >
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-600/10 text-indigo-600 rounded-xl">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`text-base font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    סל הזמנה למחלקה
                  </h3>
                  <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {selectedDepartmentName} • {cartItemsList.length} פריטים ({totalCartCount} יח')
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsSubmitting(false);
                  setIsCartOpen(false);
                }}
                className={`p-1.5 rounded-lg cursor-pointer ${
                  isLight
                    ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body Form */}
            <form onSubmit={handleSubmitOrder} className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Items List */}
              <div className="space-y-2">
                <div
                  className={`flex items-center justify-between text-xs ${
                    isLight ? 'text-slate-500' : 'text-slate-400'
                  }`}
                >
                  <span>רשימת הפריטים שנבחרו:</span>
                  <button
                    type="button"
                    onClick={handleClearCart}
                    className="text-rose-500 hover:underline cursor-pointer font-bold"
                  >
                    רוקן סל
                  </button>
                </div>

                {cartItemsList.length === 0 ? (
                  <div
                    className={`text-center py-8 ${isLight ? 'text-slate-400' : 'text-slate-500'} text-xs`}
                  >
                    הסל ריק כרגע. סגור את החלון והוסף פריטים מהקטלוג.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {cartItemsList.map((item) => {
                      const product = inventoryItems.find((p) => p.name === item.name) || {
                        id: item.productId,
                        name: item.name,
                        unit: item.orderedUnit || "יח'",
                        currentStock: 99,
                        minThreshold: 10,
                      };

                      return (
                        <div
                          key={item.productId}
                          className={`${
                            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
                          } p-3 rounded-xl border flex items-center justify-between gap-2`}
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className={`font-bold text-xs sm:text-sm truncate ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}
                            >
                              {item.name}
                            </div>
                            <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'} flex items-center gap-1.5 flex-wrap`}>
                              <span>יחידה: <strong className="font-bold text-indigo-600 dark:text-indigo-400">{item.orderedUnit || "יח'"}</strong></span>
                              {(() => {
                                const pkgSize = product.packageSize || detectPackageSize(product.name);
                                if (pkgSize && pkgSize > 1 && item.orderedUnit !== "יח'") {
                                  return (
                                    <span className="text-[10px] text-slate-400 font-normal">
                                      ({item.orderedQty * pkgSize} יח' בסה"כ)
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(product, item.orderedUnit as PackagingUnit, -1)}
                              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer ${
                                isLight
                                  ? 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              }`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span
                              className={`font-black text-sm w-8 text-center ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}
                            >
                              {item.orderedQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(product, item.orderedUnit as PackagingUnit, 1)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetQty(product, item.orderedUnit as PackagingUnit, 0)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer mr-1"
                              title="הסר פריט"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Order Info Fields */}
              <div className={`space-y-3 pt-3 border-t ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
                {/* Prominent Active Department Banner inside Cart */}
                <div
                  className={`p-3.5 rounded-2xl border-2 flex items-center justify-between gap-3 shadow-xs ${
                    isLight
                      ? 'bg-gradient-to-r from-indigo-50 to-sky-50 border-indigo-200 text-indigo-950'
                      : 'bg-gradient-to-r from-indigo-950/40 to-slate-900 border-indigo-800 text-indigo-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2.5 bg-indigo-600 text-white rounded-xl shrink-0 shadow-xs">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className={`text-[10px] font-bold uppercase tracking-wider ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`}>
                        ההזמנה תירשם ותישלח עבור:
                      </div>
                      <div className="text-base font-black truncate">
                        מחלקת {selectedDepartmentName}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDeptModalOpen(true)}
                    className={`px-3 py-1.5 rounded-xl border font-bold text-xs shrink-0 cursor-pointer transition-all active:scale-95 shadow-2xs ${
                      isLight
                        ? 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-indigo-300 border-indigo-700'
                    }`}
                  >
                    החלף מחלקה ✏️
                  </button>
                </div>

                <div>
                  <label
                    className={`text-xs font-bold flex items-center justify-between gap-2 mb-1.5 ${
                      isLight ? 'text-slate-800' : 'text-slate-300'
                    }`}
                  >
                    <span>
                      שם משתמש בדומיין (החלק לפני @) <span className="text-rose-500">*</span>
                    </span>
                    {staffDirectory.policy.requireRegisteredStaff && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                        עובדים מורשים בלבד 🔒
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    name="portal_requester_username"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    dir="ltr"
                    required
                    placeholder="לדוגמה: dana.cohen"
                    value={requesterName}
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      // Auto-strip @domain.com if user pasted full work email
                      const nextVal = rawVal.includes('@') || rawVal.includes('\\')
                        ? normalizeDomainUsername(rawVal)
                        : rawVal;
                      setRequesterName(nextVal);
                      setAccessError(null);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-xl text-base sm:text-sm font-mono font-bold border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                      isRequesterBlocked
                        ? isLight
                          ? 'bg-rose-50 border-rose-400 text-rose-900 placeholder-rose-400 focus:border-rose-600'
                          : 'bg-rose-950/40 border-rose-500 text-rose-100 placeholder-rose-400 focus:border-rose-400'
                        : matchedRequester && matchedRequester.status === 'active'
                          ? isLight
                            ? 'bg-emerald-50/70 border-emerald-400 text-emerald-950 focus:border-emerald-600'
                            : 'bg-emerald-950/30 border-emerald-500/70 text-emerald-100 focus:border-emerald-400'
                          : isLight
                            ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600'
                            : 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-indigo-500'
                    }`}
                  />
                  {matchedRequester && matchedRequester.status === 'active' && (
                    <div
                      className={`mt-2 p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                        isLight
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-emerald-950/40 border-emerald-800/70 text-emerald-200'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 font-bold">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span>
                          מזוהה ומאושר: <strong>{matchedRequester.fullName}</strong> (נשמר בטלפון)
                        </span>
                      </span>
                    </div>
                  )}
                  {staffDirectory.policy.requireRegisteredStaff &&
                    requesterName.trim() !== '' &&
                    !isRequesterBlocked &&
                    !matchedRequester && (
                      <div
                        className={`mt-2 p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                          isLight
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-amber-950/40 border-amber-600/50 text-amber-200'
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                        <span>
                          הסניף פועל במצב עובדים מורשים בלבד: שם המשתמש &quot;{normalizeDomainUsername(requesterName) || requesterName.trim()}&quot; עדיין לא אושר ב&quot;צוות והרשאות&quot;.
                        </span>
                      </div>
                    )}
                  {isRequesterBlocked && (
                    <div
                      className={`mt-2 p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                        isLight
                          ? 'bg-rose-50 border-rose-300 text-rose-800'
                          : 'bg-rose-950/50 border-rose-500/50 text-rose-200'
                      }`}
                    >
                      <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      <span>
                        {matchedRequester?.blockedReason
                          ? `משתמש זה חסום להזמנות (${matchedRequester.blockedReason}). יש לפנות למנהל המחסן.`
                          : `הגישה להזמנות עבור "${matchedRequester?.fullName || requesterName}" חסומה על ידי הנהלת המחסן.`}
                      </span>
                    </div>
                  )}
                </div>

                {requiresPinInput && (
                  <div>
                    <label
                      className={`text-xs font-bold block mb-1.5 flex items-center gap-1.5 ${
                        isLight ? 'text-slate-800' : 'text-slate-300'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                      <span>קוד PIN אישי לאימות עובד</span>
                      <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      placeholder="הזן קוד אישי"
                      value={staffPin}
                      onChange={(e) => {
                        setStaffPin(e.target.value);
                        setAccessError(null);
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-mono font-bold border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                        isLight
                          ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600'
                          : 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-indigo-500'
                      }`}
                    />
                  </div>
                )}

                <div>
                  <label
                    className={`text-xs font-bold block mb-1.5 ${
                      isLight ? 'text-slate-800' : 'text-slate-300'
                    }`}
                  >
                    מספר מטופלים במחלקה כעת <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="לדוגמה: 36"
                    value={patientsCount}
                    onChange={(e) => setPatientsCount(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                      isLight
                        ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600'
                        : 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-indigo-500'
                    }`}
                  />
                </div>

                <div>
                  <label
                    className={`text-xs font-bold block mb-1.5 ${
                      isLight ? 'text-slate-800' : 'text-slate-300'
                    }`}
                  >
                    הערות מיוחדות למחסן (אופציונלי)
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="לדוגמה: דחוף למשמרת בוקר, להניח בחדר אחיות..."
                    className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                      isLight
                        ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600'
                        : 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-indigo-500'
                    }`}
                  />

                  {/* Quick Preset Note Chips */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-1.5">
                    <span className={`text-[10px] font-semibold ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                      הוספה מהירה:
                    </span>
                    {QUICK_NOTE_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          setNotes((prev) => {
                            const trimmed = prev.trim();
                            if (!trimmed) return chip;
                            if (trimmed.includes(chip)) return trimmed;
                            return `${trimmed}, ${chip}`;
                          });
                        }}
                        className={`text-[11px] px-2.5 py-1 rounded-lg font-medium border transition-colors cursor-pointer ${
                          isLight
                            ? 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border-slate-200'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {accessError && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    isLight
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-rose-950/60 border-rose-500/50 text-rose-200'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span className="font-semibold leading-relaxed">{accessError}</span>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isSubmitting || cartItemsList.length === 0 || isRequesterBlocked}
                className="w-full py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-2xl font-black text-base shadow-xl flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 active:scale-[0.99]"
              >
                {isSubmitting ? (
                  <span>שולח הזמנה למחסן...</span>
                ) : (
                  <>
                    <Send className="w-5 h-5" />
                    <span>שלח הזמנה למחסן ({totalCartCount} יח') 🚀</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Department Picker Modal */}
      {isDeptModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          dir="rtl"
        >
          <div
            className={`${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-2xl' : 'bg-slate-900 border-slate-800 text-white shadow-2xl'
            } border rounded-3xl max-w-md w-full max-h-[85vh] flex flex-col p-5 animate-in zoom-in-95 duration-150`}
          >
            <div className={`flex items-center justify-between pb-3 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-indigo-500" />
                <h3 className={`text-base font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>בחירת מחלקה מזמינה</h3>
              </div>
              <button
                onClick={() => setIsDeptModalOpen(false)}
                className={`p-1 rounded-lg cursor-pointer ${
                  isLight ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100' : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-3">
              <input
                type="text"
                placeholder="חפש מחלקה..."
                value={deptSearchTerm}
                onChange={(e) => setDeptSearchTerm(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                  isLight
                    ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600'
                    : 'bg-slate-950 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500'
                }`}
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {departmentsList
                .filter((d) => !deptSearchTerm || d.toLowerCase().includes(deptSearchTerm.toLowerCase()))
                .map((dept) => {
                  const isSelected = dept === selectedDepartmentName;
                  return (
                    <button
                      key={dept}
                      onClick={() => {
                        setSelectedDepartmentName(dept);
                        setIsDeptConfirmedForSession(true);
                        try {
                          sessionStorage.setItem(`storeprint_dept_confirmed_${selectedTenantId}`, 'true');
                          localStorage.setItem('storeprint_portal_saved_dept', dept);
                          localStorage.setItem(`storeprint_portal_saved_dept_${selectedTenantId}`, dept);
                        } catch {}
                        setIsDeptModalOpen(false);
                        setIsDeptWelcomeModalOpen(false);
                      }}
                      className={`w-full p-3 rounded-xl text-right font-bold text-xs sm:text-sm flex items-center justify-between transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-600 text-white shadow-md'
                          : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200'
                            : 'bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800/80'
                      }`}
                    >
                      <span>{dept}</span>
                      {isSelected && <Check className="w-4 h-4" />}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Session Start: Department Verification Modal */}
      {isDeptWelcomeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4 animate-in fade-in duration-200"
          dir="rtl"
        >
          <div
            className={`${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-slate-900 border-slate-800 text-white'
            } border rounded-3xl max-w-md w-full p-6 shadow-2xl flex flex-col gap-5 animate-in zoom-in-95 duration-200`}
          >
            {/* Header */}
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 rounded-2xl border border-indigo-500/20 shrink-0">
                <Building2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-black tracking-tight">אימות מחלקה מזמינה</h3>
                <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'} mt-0.5`}>
                  נא לוודא את שם המחלקה לפני תחילת ההזמנה
                </p>
              </div>
            </div>

            {/* Department Card */}
            <div className="p-4 rounded-2xl bg-indigo-50/80 border-2 border-indigo-200 dark:bg-indigo-950/40 dark:border-indigo-800 text-center space-y-1">
              <div className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                המכשיר מוגדר כעת עבור:
              </div>
              <div className="text-xl sm:text-2xl font-black text-indigo-950 dark:text-white">
                מחלקת {selectedDepartmentName}
              </div>
              {activeTenant?.name && (
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {activeTenant.name} {activeWarehouse ? `• ${activeWarehouse.name}` : ''}
                </div>
              )}
            </div>

            <p className={`text-xs text-center leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
              האם את/ה מזמין/ה כעת עבור מחלקה זו? אימות זה מונע שליחת הזמנה למחלקה שגויה.
            </p>

            {/* Actions */}
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsDeptConfirmedForSession(true);
                  try {
                    sessionStorage.setItem(`storeprint_dept_confirmed_${selectedTenantId}`, 'true');
                  } catch {}
                  setIsDeptWelcomeModalOpen(false);
                }}
                className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-black text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99]"
              >
                <Check className="w-4 h-4" />
                <span>כן, המשך כמחלקת {selectedDepartmentName}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsDeptWelcomeModalOpen(false);
                  setIsDeptModalOpen(true);
                }}
                className={`w-full py-3 px-4 rounded-2xl font-bold text-xs border transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  isLight
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>לא, זו מחלקה אחרת — החלף מחלקה</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Final Pre-Submit Confirmation Modal */}
      {isFinalConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          dir="rtl"
        >
          <div
            className={`${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-slate-900 border-slate-800 text-white'
            } border rounded-3xl max-w-md w-full p-6 shadow-2xl flex flex-col gap-4 animate-in zoom-in-95 duration-150`}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-500/20 text-amber-600 dark:text-amber-400 rounded-xl border border-amber-500/30">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black">אישור סופי לפני שליחה</h3>
                  <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    בדיקת פרטי ההזמנה ומחלקת היעד
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFinalConfirmOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Department Highlight Box */}
            <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 dark:bg-amber-950/50 dark:border-amber-700/80 text-center space-y-1 shadow-xs">
              <div className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center justify-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>יעד ההזמנה — נא לוודא בקפידה:</span>
              </div>
              <div className="text-2xl font-black text-amber-950 dark:text-amber-100">
                מחלקת {selectedDepartmentName}
              </div>
              {activeWarehouse && (
                <div className="text-xs font-bold text-amber-800/80 dark:text-amber-300/80">
                  נשלח למחסן: {activeWarehouse.name}
                </div>
              )}
            </div>

            {/* Order Summary Details */}
            <div className={`p-3.5 rounded-2xl border text-xs space-y-2 ${
              isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-800 text-slate-300'
            }`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-500 dark:text-slate-400">איש קשר / מזמין:</span>
                <span className="font-black text-slate-900 dark:text-white">
                  {matchedRequester?.fullName || requesterName}
                  {matchedRequester?.domainUsername ? ` (@${matchedRequester.domainUsername})` : ''}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-500 dark:text-slate-400">מספר מטופלים במחלקה:</span>
                <span className="font-black text-slate-900 dark:text-white">{patientsCount} מטופלים</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-500 dark:text-slate-400">כמות פריטים בסל:</span>
                <span className="font-black text-emerald-600 dark:text-emerald-400 font-mono">
                  {cartItemsList.length} פריטים ({totalCartCount} יחידות)
                </span>
              </div>
              {notes.trim() && (
                <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
                  <span className="font-semibold text-slate-500 dark:text-slate-400 shrink-0">הערות:</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 text-left truncate">{notes}</span>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmitting || isRequesterBlocked}
                onClick={handleFinalSubmitOrder}
                className="w-full py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-2xl font-black text-base shadow-xl flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 active:scale-[0.99]"
              >
                {isSubmitting ? (
                  <span>שולח הזמנה למחסן...</span>
                ) : (
                  <>
                    <Send className="w-5 h-5" />
                    <span>כן, אשר ושלח הזמנה למחסן 🚀</span>
                  </>
                )}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsSubmitting(false);
                    setIsFinalConfirmOpen(false);
                    setIsDeptModalOpen(true);
                  }}
                  className={`py-2.5 px-3 rounded-xl font-bold text-xs border transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    isLight
                      ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-amber-950/40 hover:bg-amber-900/40 text-amber-300 border-amber-700'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>טעות! החלף מחלקה</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsSubmitting(false);
                    setIsFinalConfirmOpen(false);
                  }}
                  className={`py-2.5 px-3 rounded-xl font-bold text-xs border transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                >
                  <span>חזור לעריכת הסל</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Department History Modal */}
      {isHistoryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          dir="rtl"
        >
          <div
            className={`${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-2xl' : 'bg-slate-900 border-slate-800 text-white shadow-2xl'
            } border rounded-3xl max-w-lg w-full max-h-[85vh] flex flex-col p-5 animate-in zoom-in-95 duration-150`}
          >
            <div className={`flex items-center justify-between pb-3 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-sky-500" />
                <div>
                  <h3 className={`text-base font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    הזמנות קודמות של מחלקת {selectedDepartmentName}
                  </h3>
                  <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {myDeptOrders.length} הזמנות שנשלחו למחסן • לצפייה ומעקב סטטוס בלבד
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canDeleteFromPortal && myDeptOrders.some((o) => !o.printed) && (
                  <button
                    onClick={handleClearDepartmentOrders}
                    className="px-2.5 py-1 rounded-xl text-xs font-bold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 border border-rose-500/20 flex items-center gap-1 cursor-pointer transition-colors"
                    title="נקה הזמנות ממתינות של מחלקה זו"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>נקה היסטוריה</span>
                  </button>
                )}
                <button
                  onClick={() => setIsHistoryModalOpen(false)}
                  className={`p-1 rounded-lg cursor-pointer ${
                    isLight ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100' : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 py-3 pr-1">
              {myDeptOrders.length === 0 ? (
                <div className={`text-center py-10 ${isLight ? 'text-slate-400' : 'text-slate-500'} text-xs`}>
                  לא נמצאו הזמנות קודמות עבור מחלקה זו.
                </div>
              ) : (
                myDeptOrders.map((order) => {
                  const dateStr = new Date(order.createdAt).toLocaleString('he-IL', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div
                      key={order.id}
                      className={`${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
                      } p-3.5 rounded-2xl border space-y-2.5`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-mono font-bold text-xs text-indigo-600 dark:text-indigo-400">
                            {order.orderNumber}
                          </div>
                          <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>{dateStr}</div>
                        </div>

                        <div>
                          {order.printed ? (
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              הודפס וסופק ✓
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              ממתין להדפסה ⏱
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {order.items.map((it, idx) => (
                          <span
                            key={idx}
                            className={`text-[11px] px-2 py-0.5 rounded-lg border ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-800'
                                : 'bg-slate-900 border-slate-800 text-slate-300'
                            }`}
                          >
                            <strong>{it.orderedQty}</strong> {it.name}
                          </span>
                        ))}
                      </div>

                      {canDeleteFromPortal && !order.printed && (
                        <div className={`flex gap-2 pt-2 border-t ${isLight ? 'border-slate-200' : 'border-slate-900'}`}>
                          <button
                            onClick={() => handleDeleteOrderFromPortal(order.id)}
                            className="py-2 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 border border-rose-500/20 rounded-xl text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-xs"
                            title="מחק הזמנה זו מההיסטוריה"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>מחק</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* PWA Install Modal */}
      <InstallAppModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
        tenantId={selectedTenantId}
        tenantName={activeTenant?.name}
      />
    </div>
  );
}
