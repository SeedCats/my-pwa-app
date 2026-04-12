import { reactive, readonly } from 'vue'

const API_URL = import.meta.env.VITE_API_URL || ''

// LocalStorage helpers with namespace prefix
const LS_PREFIX = 'my_pwa:'
const setLS = (key, value) => { try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(value)) } catch (e) { console.warn('Failed to write to localStorage:', e) } }
const getLS = (key) => { try { return JSON.parse(localStorage.getItem(LS_PREFIX + key) || 'null') } catch { return null } }
const removeLS = (key) => { try { localStorage.removeItem(LS_PREFIX + key) } catch (e) { console.warn('Failed to remove from localStorage:', e) } }

const state = reactive({
  isAuthenticated: null,
  user: null,
  bmiData: null,
  heartRateDates: null,
  stressDates: null,
  lastAuthCheck: 0,
  lastBmiLoad: 0,
  lastHeartRateDatesLoad: 0,
  lastStressDatesLoad: 0
})

const AUTH_CACHE_DURATION = 5 * 60 * 1000
const DATA_CACHE_DURATION = 2 * 60 * 1000
const OFFLINE_CACHE_DURATION = 7 * 24 * 60 * 60 * 1000

const isCacheValid = (lastLoad, duration) => Date.now() - lastLoad < duration

export const checkAuth = async (forceRefresh = false) => {
  if (!forceRefresh && state.isAuthenticated !== null && isCacheValid(state.lastAuthCheck, AUTH_CACHE_DURATION))
    return state.isAuthenticated

  const lsAuth = getLS('isAuth')
  if (!forceRefresh && lsAuth === false) {
    state.isAuthenticated = false
    state.user = null
    state.lastAuthCheck = Date.now()
    return false
  }

  try {
    const token = localStorage.getItem('token')
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers['Authorization'] = `Bearer ${token}`

    const response = await fetch(`${API_URL}/api/user/me?_t=${Date.now()}`, { 
      method: 'GET', 
      headers,
      cache: 'no-store'
    })
    if (!response.ok) { 
      state.isAuthenticated = false; 
      state.user = null; 
      state.lastAuthCheck = Date.now(); 
      setLS('isAuth', false);
      localStorage.removeItem('token');
      return false 
    }
    const data = await response.json()
    const isAuthed = !!(data.success === true && (data.data?.user || data.user))
    state.isAuthenticated = isAuthed
    state.user = data.data?.user || data.user || null
    state.lastAuthCheck = Date.now()
    setLS('isAuth', isAuthed)
    return state.isAuthenticated
  } catch (error) {
    if (localStorage.getItem('token')) {
      // Network layer failed (Offline, DNS, etc): assume authenticated if token exists
      state.isAuthenticated = true;
      state.lastAuthCheck = Date.now();
      return true;
    }
    state.isAuthenticated = false
    state.user = null
    state.lastAuthCheck = Date.now()
    setLS('isAuth', false)
    return false
  }
}

const DB_NAME = 'my_pwa_cache';
const STORE_NAME = 'cache_store';

const openDB = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore(STORE_NAME);
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const getIDB = async (key) => {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    return null;
  }
};

const setIDB = async (key, value) => {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    // ignore
  }
};

const removeIDB = async (key) => {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (e) {}
};

// Generic cached getter that checks memory then indexDB
const getCached = async (stateKey, lastLoadKey, lsKey, dataField = 'data') => {
  if (state.user?.role !== 'user') return null
  if (state[stateKey] && isCacheValid(state[lastLoadKey], DATA_CACHE_DURATION)) return state[stateKey]
  const entry = await getIDB(lsKey)
  if (entry && Date.now() - entry.ts < OFFLINE_CACHE_DURATION) {
    state[stateKey] = entry[dataField]
    state[lastLoadKey] = entry.ts
    return entry[dataField]
  }
  return null
}

const setCached = async (stateKey, lastLoadKey, lsKey, value, dataField = 'data') => {
  if (state.user?.role !== 'user') return
  state[stateKey] = value
  state[lastLoadKey] = Date.now()
  await setIDB(lsKey, { ts: state[lastLoadKey], [dataField]: value })
}

export const getCachedBmiData = () => getCached('bmiData', 'lastBmiLoad', 'bmiData')
export const setCachedBmiData = (data) => setCached('bmiData', 'lastBmiLoad', 'bmiData', data)

export const getCachedHeartRateDates = () => getCached('heartRateDates', 'lastHeartRateDatesLoad', 'heartRateDates', 'dates')
export const setCachedHeartRateDates = (dates) => setCached('heartRateDates', 'lastHeartRateDatesLoad', 'heartRateDates', dates, 'dates')

export const getCachedStressDates = () => getCached('stressDates', 'lastStressDatesLoad', 'stressDates', 'dates')
export const setCachedStressDates = (dates) => setCached('stressDates', 'lastStressDatesLoad', 'stressDates', dates, 'dates')

export const getCachedHeartRateRecord = async (date) => {
  if (state.user?.role !== 'user') return null
  const entry = await getIDB(`hr:${date}`)
  return entry && Date.now() - entry.ts < OFFLINE_CACHE_DURATION ? entry.record : null
}
export const setCachedHeartRateRecord = async (date, record) => {
  if (state.user?.role !== 'user') return
  await setIDB(`hr:${date}`, { ts: Date.now(), record })
}

export const getCachedStressRecord = async (date) => {
  if (state.user?.role !== 'user') return null
  const entry = await getIDB(`stress:${date}`)
  return entry && Date.now() - entry.ts < OFFLINE_CACHE_DURATION ? entry.record : null
}
export const setCachedStressRecord = async (date, record) => {
  if (state.user?.role !== 'user') return
  await setIDB(`stress:${date}`, { ts: Date.now(), record })
}

export const invalidateBmiCache = async () => { state.bmiData = null; state.lastBmiLoad = 0; await removeIDB('bmiData') }
export const invalidateHeartRateCache = async () => { state.heartRateDates = null; state.lastHeartRateDatesLoad = 0; await removeIDB('heartRateDates') }
export const invalidateStressCache = async () => { state.stressDates = null; state.lastStressDatesLoad = 0; await removeIDB('stressDates') }

export const clearAllCaches = async () => {
  Object.assign(state, { isAuthenticated: false, user: null, bmiData: null, heartRateDates: null, stressDates: null, lastAuthCheck: Date.now(), lastBmiLoad: 0, lastHeartRateDatesLoad: 0, lastStressDatesLoad: 0 })
  setLS('isAuth', false)
  localStorage.removeItem('token')
  await removeIDB('bmiData'); await removeIDB('heartRateDates'); await removeIDB('stressDates')
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      req.result.forEach(k => {
        if (k.startsWith('hr:') || k.startsWith('stress:')) {
          store.delete(k);
        }
      });
    };
  } catch (e) { console.warn('Failed to clear IDB records:', e) }
}

export const hasRole = (role) => state.user?.role === role
export const isAdmin = () => hasRole('admin')
export const useUserStore = () => readonly(state)
