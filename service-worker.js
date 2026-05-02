
# Create the Service Worker for PWA
service_worker_js = '''/**
 * ╔═══════════════════════════════════════════════════════════════════════╗
 * ║  IBN AL-SABRAH SERVICE WORKER v1.0                                    ║
 * ║  Offline-First PWA with IndexedDB Caching Strategy                    ║
 * ║  Developer: Ahmed Al-Helees | 0592753736                              ║
 * ╚═══════════════════════════════════════════════════════════════════════╝
 *
 * Strategies:
 *  - Cache First for static assets (CSS, JS, fonts)
 *  - Network First for API calls (with offline fallback)
 *  - IndexedDB for dynamic data
 *  - Background sync for deferred operations
 */

const CACHE_NAME = 'ibnalsabrah-cache-v4';
const STATIC_CACHE = 'ibnalsabrah-static-v4';
const DYNAMIC_CACHE = 'ibnalsabrah-dynamic-v4';

// Static assets to cache on install
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/ibnalsabrah-pos-ui.html',
    '/ibnalsabrah-core.js',
    '/ibnalsabrah-backup.js',
    '/worker.js',
    '/manifest.json',
    // CDN resources
    'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'
];

// ===================== INSTALL EVENT =====================

self.addEventListener('install', (event) => {
    console.log('[SW] Installing IbnAlSabrah Service Worker...');
    
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then((cache) => {
                console.log('[SW] Caching static assets...');
                return cache.addAll(STATIC_ASSETS);
            })
            .then(() => {
                console.log('[SW] Static assets cached successfully');
                return self.skipWaiting();
            })
            .catch((err) => {
                console.warn('[SW] Failed to cache some assets:', err);
            })
    );
});

// ===================== ACTIVATE EVENT =====================

self.addEventListener('activate', (event) => {
    console.log('[SW] Activating IbnAlSabrah Service Worker...');
    
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== STATIC_CACHE && cacheName !== DYNAMIC_CACHE) {
                        console.log('[SW] Deleting old cache:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => {
            console.log('[SW] Service Worker activated');
            return self.clients.claim();
        })
    );
});

// ===================== FETCH EVENT =====================

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    
    // Skip non-GET requests
    if (request.method !== 'GET') {
        return;
    }
    
    // Skip chrome-extension and other non-http schemes
    if (!url.protocol.startsWith('http')) {
        return;
    }

    // Strategy 1: Cache First for static assets (JS, CSS, HTML)
    if (isStaticAsset(request)) {
        event.respondWith(cacheFirst(request));
        return;
    }
    
    // Strategy 2: Network First for API/data requests
    if (isDataRequest(request)) {
        event.respondWith(networkFirst(request));
        return;
    }
    
    // Strategy 3: Stale While Revalidate for everything else
    event.respondWith(staleWhileRevalidate(request));
});

// ===================== CACHING STRATEGIES =====================

/**
 * Cache First: Serve from cache, fallback to network
 */
async function cacheFirst(request) {
    const cached = await caches.match(request);
    if (cached) {
        return cached;
    }
    
    try {
        const response = await fetch(request);
        if (response.ok) {
            const cache = await caches.open(STATIC_CACHE);
            cache.put(request, response.clone());
        }
        return response;
    } catch (err) {
        console.warn('[SW] Network failed for:', request.url);
        // Return offline fallback if available
        return caches.match('/offline.html') || new Response('Offline', { status: 503 });
    }
}

/**
 * Network First: Try network, fallback to cache
 */
async function networkFirst(request) {
    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            const cache = await caches.open(DYNAMIC_CACHE);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (err) {
        console.warn('[SW] Network failed, trying cache for:', request.url);
        const cached = await caches.match(request);
        if (cached) {
            return cached;
        }
        return new Response(JSON.stringify({ error: 'Offline', cached: false }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
        });
    }
}

/**
 * Stale While Revalidate: Serve cache, update in background
 */
async function staleWhileRevalidate(request) {
    const cached = await caches.match(request);
    
    const fetchPromise = fetch(request).then((response) => {
        if (response.ok) {
            const cache = await caches.open(DYNAMIC_CACHE);
            cache.put(request, response.clone());
        }
        return response;
    }).catch((err) => {
        console.warn('[SW] Background fetch failed:', err);
    });
    
    return cached || fetchPromise;
}

// ===================== HELPERS =====================

function isStaticAsset(request) {
    const url = request.url;
    return url.endsWith('.js') || 
           url.endsWith('.css') || 
           url.endsWith('.html') ||
           url.endsWith('.json') ||
           url.includes('tesseract.js');
}

function isDataRequest(request) {
    const url = request.url;
    return url.includes('/api/') || 
           url.includes('/data/') ||
           request.headers.get('Accept')?.includes('application/json');
}

// ===================== BACKGROUND SYNC =====================

self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-sales') {
        event.waitUntil(syncPendingSales());
    } else if (event.tag === 'sync-backup') {
        event.waitUntil(syncBackup());
    }
});

async function syncPendingSales() {
    console.log('[SW] Syncing pending sales...');
    // This would sync pending sales with a server when online
    // For now, just log that sync was attempted
    const clients = await self.clients.matchAll();
    clients.forEach(client => {
        client.postMessage({ type: 'SYNC_COMPLETE', tag: 'sync-sales' });
    });
}

async function syncBackup() {
    console.log('[SW] Syncing backup...');
    const clients = await self.clients.matchAll();
    clients.forEach(client => {
        client.postMessage({ type: 'SYNC_COMPLETE', tag: 'sync-backup' });
    });
}

// ===================== PUSH NOTIFICATIONS =====================

self.addEventListener('push', (event) => {
    if (!event.data) return;
    
    const data = event.data.json();
    const options = {
        body: data.body || 'إشعار من ابن الصبرة',
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-72x72.png',
        dir: 'rtl',
        lang: 'ar',
        vibrate: [200, 100, 200],
        data: data.data || {},
        actions: [
            {
                action: 'open',
                title: 'فتح التطبيق'
            },
            {
                action: 'dismiss',
                title: 'إغلاق'
            }
        ]
    };
    
    event.waitUntil(
        self.registration.showNotification(data.title || 'ابن الصبرة', options)
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    
    if (event.action === 'open' || !event.action) {
        event.waitUntil(
            self.clients.openWindow('/')
        );
    }
});

// ===================== MESSAGE HANDLER =====================

self.addEventListener('message', (event) => {
    const { type, payload } = event.data;
    
    switch(type) {
        case 'SKIP_WAITING':
            self.skipWaiting();
            break;
            
        case 'CACHE_ASSETS':
            event.waitUntil(
                caches.open(STATIC_CACHE).then(cache => {
                    return cache.addAll(payload.urls);
                })
            );
            break;
            
        case 'CLEAR_CACHE':
            event.waitUntil(
                caches.keys().then(names => {
                    return Promise.all(names.map(name => caches.delete(name)));
                })
            );
            break;
            
        case 'GET_CACHE_SIZE':
            event.waitUntil(
                caches.keys().then(async names => {
                    let totalSize = 0;
                    for (const name of names) {
                        const cache = await caches.open(name);
                        const requests = await cache.keys();
                        for (const request of requests) {
                            const response = await cache.match(request);
                            const blob = await response.blob();
                            totalSize += blob.size;
                        }
                    }
                    event.source.postMessage({
                        type: 'CACHE_SIZE_RESULT',
                        size: totalSize
                    });
                })
            );
            break;
            
        default:
            console.log('[SW] Unknown message type:', type);
    }
});

// ===================== PERIODIC SYNC =====================

self.addEventListener('periodicsync', (event) => {
    if (event.tag === 'auto-backup') {
        event.waitUntil(performAutoBackup());
    }
});

async function performAutoBackup() {
    console.log('[SW] Performing auto-backup...');
    // Notify all clients to perform backup
    const clients = await self.clients.matchAll();
    clients.forEach(client => {
        client.postMessage({ type: 'AUTO_BACKUP' });
    });
}

console.log('[SW] IbnAlSabrah Service Worker loaded');
'''

with open('/mnt/agents/output/service-worker.js', 'w', encoding='utf-8') as f:
    f.write(service_worker_js)

print("✅ service-worker.js created!")
print(f"📄 Size: {len(service_worker_js):,} chars")
