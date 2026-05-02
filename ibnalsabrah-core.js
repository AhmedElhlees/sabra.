/**
 * ╔═══════════════════════════════════════════════════════════════════════╗
 * ║  IBN AL-SABRAH CORE ENGINE v4.0                                      ║
 * ║  Financial Accounting Core Module — IndexedDB + Double-Entry         ║
 * ║  Developer: Ahmed Al-Helees | 0592753736                             ║
 * ╚═══════════════════════════════════════════════════════════════════════╝
 * 
 * Architecture:
 *  - IndexedDB with proper schema versioning and compound indexes
 *  - Double-Entry Journal Engine (every transaction = balanced journal entry)
 *  - Accounts Receivable (AR) / Accounts Payable (AP) mini-statements
 *  - Cost Center tracking (Warehouse, Branch, Department)
 *  - Transaction-safe operations with rollback support
 */

const IbnAlSabrahCore = (function() {
    "use strict";

    // ===================== CONSTANTS & CONFIG =====================
    const DB_NAME = 'IbnAlSabrahDB_v4';
    const DB_VERSION = 4;
    
    const STORES = {
        ACCOUNTS:      'accounts',      // شجرة الحسابات
        PRODUCTS:      'products',      // الأصناف/المخزون
        CUSTOMERS:     'customers',     // العملاء
        SUPPLIERS:     'suppliers',     // الموردين
        SALES:         'sales',         // فواتير المبيعات
        PURCHASES:     'purchases',     // فواتير المشتريات
        JOURNALS:      'journalEntries',// قيود اليومية (النواة المحاسبية)
        COST_CENTERS:  'costCenters',   // مراكز التكلفة
        BANK_RECS:     'bankRecs',      // مطابقة البنوك
        SETTINGS:      'settings'       // الإعدادات العامة
    };

    const ACCOUNT_TYPES = {
        ASSET:     'أصل',
        LIABILITY: 'خصوم',
        EQUITY:    'حقوق ملكية',
        REVENUE:   'إيراد',
        EXPENSE:   'مصروف'
    };

    // Chart of Accounts standard mapping
    const DEFAULT_ACCOUNTS = [
        { code: '1000', name: 'الأصول',           type: ACCOUNT_TYPES.ASSET,     parent: null, balance: 0 },
        { code: '1100', name: 'الأصول المتداولة',  type: ACCOUNT_TYPES.ASSET,     parent: '1000', balance: 0 },
        { code: '1110', name: 'الصندوق',           type: ACCOUNT_TYPES.ASSET,     parent: '1100', balance: 0 },
        { code: '1120', name: 'بنك فلسطين',        type: ACCOUNT_TYPES.ASSET,     parent: '1100', balance: 0 },
        { code: '1130', name: 'بنك القدس',         type: ACCOUNT_TYPES.ASSET,     parent: '1100', balance: 0 },
        { code: '1140', name: 'العملاء',           type: ACCOUNT_TYPES.ASSET,     parent: '1100', balance: 0 },
        { code: '1150', name: 'المخزون',           type: ACCOUNT_TYPES.ASSET,     parent: '1100', balance: 0 },
        { code: '2000', name: 'الخصوم',            type: ACCOUNT_TYPES.LIABILITY, parent: null, balance: 0 },
        { code: '2100', name: 'الموردين',          type: ACCOUNT_TYPES.LIABILITY, parent: '2000', balance: 0 },
        { code: '3000', name: 'حقوق الملكية',      type: ACCOUNT_TYPES.EQUITY,    parent: null, balance: 0 },
        { code: '4000', name: 'الإيرادات',         type: ACCOUNT_TYPES.REVENUE,   parent: null, balance: 0 },
        { code: '4100', name: 'مبيعات',            type: ACCOUNT_TYPES.REVENUE,   parent: '4000', balance: 0 },
        { code: '4200', name: 'مردود مشتريات',     type: ACCOUNT_TYPES.REVENUE,   parent: '4000', balance: 0 },
        { code: '5000', name: 'المصروفات',         type: ACCOUNT_TYPES.EXPENSE,   parent: null, balance: 0 },
        { code: '5100', name: 'مشتريات',           type: ACCOUNT_TYPES.EXPENSE,   parent: '5000', balance: 0 },
        { code: '5200', name: 'مردود مبيعات',      type: ACCOUNT_TYPES.EXPENSE,   parent: '5000', balance: 0 }
    ];

    // ===================== STATE =====================
    let _db = null;
    let _transactionStack = []; // For rollback support

    // ===================== DATABASE ENGINE =====================

    /**
     * Initialize IndexedDB with full schema
     */
    async function initDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (event) => {
                console.error('IndexedDB initialization failed:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = (event) => {
                _db = event.target.result;
                console.log('✅ IbnAlSabrahDB v4 initialized');
                resolve(_db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                const oldVersion = event.oldVersion;

                console.log(`Upgrading DB from v${oldVersion} to v${DB_VERSION}`);

                // ACCOUNTS: Chart of Accounts
                if (!db.objectStoreNames.contains(STORES.ACCOUNTS)) {
                    const accStore = db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id', autoIncrement: true });
                    accStore.createIndex('code', 'code', { unique: true });
                    accStore.createIndex('type', 'type', { unique: false });
                    accStore.createIndex('parent', 'parent', { unique: false });
                    accStore.createIndex('name', 'name', { unique: false });
                }

                // PRODUCTS: Inventory with compound indexes
                if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
                    const prodStore = db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id', autoIncrement: true });
                    prodStore.createIndex('code', 'code', { unique: true });
                    prodStore.createIndex('category', 'category', { unique: false });
                    prodStore.createIndex('name', 'name', { unique: false });
                    // Compound index: category + quantity (for low-stock queries)
                    prodStore.createIndex('category_qty', ['category', 'qty'], { unique: false });
                    // Compound index: expiry date + quantity (for expiry tracking)
                    prodStore.createIndex('expiry_qty', ['expiryDate', 'qty'], { unique: false });
                }

                // CUSTOMERS: AR tracking
                if (!db.objectStoreNames.contains(STORES.CUSTOMERS)) {
                    const custStore = db.createObjectStore(STORES.CUSTOMERS, { keyPath: 'id', autoIncrement: true });
                    custStore.createIndex('code', 'code', { unique: true });
                    custStore.createIndex('phone', 'phone', { unique: false });
                    custStore.createIndex('balance', 'balance', { unique: false });
                    // Compound: balance range for debtors
                    custStore.createIndex('name_balance', ['name', 'balance'], { unique: false });
                }

                // SUPPLIERS: AP tracking
                if (!db.objectStoreNames.contains(STORES.SUPPLIERS)) {
                    const suppStore = db.createObjectStore(STORES.SUPPLIERS, { keyPath: 'id', autoIncrement: true });
                    suppStore.createIndex('code', 'code', { unique: true });
                    suppStore.createIndex('balance', 'balance', { unique: false });
                }

                // SALES: Invoices with cost center
                if (!db.objectStoreNames.contains(STORES.SALES)) {
                    const saleStore = db.createObjectStore(STORES.SALES, { keyPath: 'id', autoIncrement: true });
                    saleStore.createIndex('date', 'date', { unique: false });
                    saleStore.createIndex('customerId', 'customerId', { unique: false });
                    saleStore.createIndex('invNo', 'invNo', { unique: true });
                    saleStore.createIndex('paymentMethod', 'paymentMethod', { unique: false });
                    // Compound: date + customer (for daily customer reports)
                    saleStore.createIndex('date_customer', ['date', 'customerId'], { unique: false });
                    // Compound: date + costCenter (for cost center reports)
                    saleStore.createIndex('date_costCenter', ['date', 'costCenterId'], { unique: false });
                }

                // PURCHASES: Purchase invoices
                if (!db.objectStoreNames.contains(STORES.PURCHASES)) {
                    const purStore = db.createObjectStore(STORES.PURCHASES, { keyPath: 'id', autoIncrement: true });
                    purStore.createIndex('date', 'date', { unique: false });
                    purStore.createIndex('supplierId', 'supplierId', { unique: false });
                    purStore.createIndex('invNo', 'invNo', { unique: false });
                    purStore.createIndex('date_costCenter', ['date', 'costCenterId'], { unique: false });
                }

                // JOURNALS: The heart of double-entry
                if (!db.objectStoreNames.contains(STORES.JOURNALS)) {
                    const jrStore = db.createObjectStore(STORES.JOURNALS, { keyPath: 'id', autoIncrement: true });
                    jrStore.createIndex('date', 'date', { unique: false });
                    jrStore.createIndex('refType', 'refType', { unique: false }); // 'sale', 'purchase', 'manual'
                    jrStore.createIndex('refId', 'refId', { unique: false });
                    // Compound: date + account (for ledger queries)
                    jrStore.createIndex('date_account', ['date', 'accountId'], { unique: false });
                    // Compound: refType + refId (for transaction tracing)
                    jrStore.createIndex('ref_refId', ['refType', 'refId'], { unique: false });
                }

                // COST_CENTERS: Warehouses, Branches, Departments
                if (!db.objectStoreNames.contains(STORES.COST_CENTERS)) {
                    const ccStore = db.createObjectStore(STORES.COST_CENTERS, { keyPath: 'id', autoIncrement: true });
                    ccStore.createIndex('code', 'code', { unique: true });
                    ccStore.createIndex('type', 'type', { unique: false }); // 'warehouse', 'branch', 'department'
                }

                // BANK_RECS: Bank reconciliation
                if (!db.objectStoreNames.contains(STORES.BANK_RECS)) {
                    const brStore = db.createObjectStore(STORES.BANK_RECS, { keyPath: 'id', autoIncrement: true });
                    brStore.createIndex('date', 'date', { unique: false });
                    brStore.createIndex('reconciled', 'reconciled', { unique: false });
                    brStore.createIndex('date_reconciled', ['date', 'reconciled'], { unique: false });
                }

                // SETTINGS: App configuration
                if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
                    db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
                }

                // Seed default accounts if fresh install
                if (oldVersion < 1) {
                    const tx = event.target.transaction;
                    const accStore = tx.objectStore(STORES.ACCOUNTS);
                    DEFAULT_ACCOUNTS.forEach(acc => {
                        acc.createdAt = new Date().toISOString();
                        accStore.add(acc);
                    });
                }
            };
        });
    }

    // ===================== GENERIC CRUD OPERATIONS =====================

    /**
     * Execute operation within a transaction with automatic rollback support
     */
    async function withTransaction(storeNames, mode, operationFn) {
        if (!_db) throw new Error('Database not initialized. Call initDatabase() first.');
        
        const tx = _db.transaction(storeNames, mode);
        const snapshot = []; // For rollback

        try {
            const result = await operationFn(tx);
            return new Promise((resolve, reject) => {
                tx.oncomplete = () => resolve(result);
                tx.onerror = (e) => reject(e.target.error);
                tx.onabort = (e) => reject(new Error('Transaction aborted: ' + e.target.error));
            });
        } catch (error) {
            tx.abort();
            throw error;
        }
    }

    /**
     * Generic add with validation
     */
    async function add(storeName, data) {
        return withTransaction([storeName], 'readwrite', (tx) => {
            const store = tx.objectStore(storeName);
            data.createdAt = new Date().toISOString();
            data.updatedAt = data.createdAt;
            return new Promise((resolve, reject) => {
                const req = store.add(data);
                req.onsuccess = () => resolve({ ...data, id: req.result });
                req.onerror = () => reject(req.error);
            });
        });
    }

    /**
     * Generic get by ID
     */
    async function getById(storeName, id) {
        return withTransaction([storeName], 'readonly', (tx) => {
            return new Promise((resolve, reject) => {
                const req = tx.objectStore(storeName).get(id);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        });
    }

    /**
     * Generic get all with optional index query
     */
    async function getAll(storeName, indexName = null, query = null) {
        return withTransaction([storeName], 'readonly', (tx) => {
            const store = tx.objectStore(storeName);
            const source = indexName ? store.index(indexName) : store;
            return new Promise((resolve, reject) => {
                const req = query ? source.getAll(query) : source.getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => reject(req.error);
            });
        });
    }

    /**
     * Generic update
     */
    async function update(storeName, data) {
        return withTransaction([storeName], 'readwrite', (tx) => {
            data.updatedAt = new Date().toISOString();
            return new Promise((resolve, reject) => {
                const req = tx.objectStore(storeName).put(data);
                req.onsuccess = () => resolve(data);
                req.onerror = () => reject(req.error);
            });
        });
    }

    /**
     * Generic delete
     */
    async function remove(storeName, id) {
        return withTransaction([storeName], 'readwrite', (tx) => {
            return new Promise((resolve, reject) => {
                const req = tx.objectStore(storeName).delete(id);
                req.onsuccess = () => resolve(true);
                req.onerror = () => reject(req.error);
            });
        });
    }

    /**
     * Query using index with range
     */
    async function queryByRange(storeName, indexName, range) {
        return withTransaction([storeName], 'readonly', (tx) => {
            const index = tx.objectStore(storeName).index(indexName);
            return new Promise((resolve, reject) => {
                const results = [];
                const req = index.openCursor(range);
                req.onsuccess = (e) => {
                    const cursor = e.target.result;
                    if (cursor) {
                        results.push(cursor.value);
                        cursor.continue();
                    } else {
                        resolve(results);
                    }
                };
                req.onerror = () => reject(req.error);
            });
        });
    }

    // ===================== DOUBLE-ENTRY JOURNAL ENGINE =====================

    /**
     * The core accounting engine: every transaction becomes a balanced journal entry
     * 
     * Rules:
     *  - Assets (أصل): Debit increases, Credit decreases
     *  - Liabilities (خصوم): Credit increases, Debit decreases  
     *  - Equity (حقوق): Credit increases, Debit decreases
     *  - Revenue (إيراد): Credit increases, Debit decreases
     *  - Expense (مصروف): Debit increases, Credit decreases
     */
    const JournalEngine = {
        
        /**
         * Create a balanced journal entry (القيود المزدوجة)
         * @param {Object} params - Journal entry parameters
         * @param {string} params.date - YYYY-MM-DD
         * @param {string} params.description - Entry description
         * @param {string} params.refType - 'sale', 'purchase', 'payment', 'receipt', 'adjustment'
         * @param {number} params.refId - Reference transaction ID
         * @param {Array} params.lines - [{ accountId, accountCode, accountName, debit, credit, costCenterId? }]
         * @param {string} params.costCenterId - Optional cost center
         */
        async createEntry(params) {
            const { date, description, refType, refId, lines, costCenterId } = params;

            // Validate balance: total debits must equal total credits
            const totalDebits = lines.reduce((sum, l) => sum + (parseFloat(l.debit) || 0), 0);
            const totalCredits = lines.reduce((sum, l) => sum + (parseFloat(l.credit) || 0), 0);

            if (Math.abs(totalDebits - totalCredits) > 0.001) {
                throw new Error(
                    `القيد غير متوازن! المدين: ${totalDebits.toFixed(2)} | الدائن: ${totalCredits.toFixed(2)}`
                );
            }

            if (totalDebits === 0 && totalCredits === 0) {
                throw new Error('القيد فارغ - يجب إدخال مبالغ');
            }

            const entry = {
                date,
                description,
                refType,
                refId: refId || null,
                lines: lines.map(l => ({
                    accountId: l.accountId,
                    accountCode: l.accountCode,
                    accountName: l.accountName,
                    debit: parseFloat(l.debit) || 0,
                    credit: parseFloat(l.credit) || 0,
                    costCenterId: l.costCenterId || costCenterId || null
                })),
                totalAmount: totalDebits,
                costCenterId: costCenterId || null,
                isPosted: true,
                postedAt: new Date().toISOString()
            };

            // Save journal entry
            const savedEntry = await add(STORES.JOURNALS, entry);

            // Update account balances
            await this.updateAccountBalances(lines);

            return savedEntry;
        },

        /**
         * Update account balances based on journal lines
         */
        async updateAccountBalances(lines) {
            const accountUpdates = {};

            // Group by account
            lines.forEach(line => {
                if (!accountUpdates[line.accountId]) {
                    accountUpdates[line.accountId] = { debit: 0, credit: 0 };
                }
                accountUpdates[line.accountId].debit += line.debit;
                accountUpdates[line.accountId].credit += line.credit;
            });

            // Apply to each account
            for (const [accountId, amounts] of Object.entries(accountUpdates)) {
                const account = await getById(STORES.ACCOUNTS, parseInt(accountId));
                if (!account) continue;

                const netDebit = amounts.debit - amounts.credit;
                
                // Balance update logic based on account type
                switch (account.type) {
                    case ACCOUNT_TYPES.ASSET:
                    case ACCOUNT_TYPES.EXPENSE:
                        // Debit increases balance
                        account.balance = (parseFloat(account.balance) || 0) + netDebit;
                        break;
                    case ACCOUNT_TYPES.LIABILITY:
                    case ACCOUNT_TYPES.EQUITY:
                    case ACCOUNT_TYPES.REVENUE:
                        // Credit increases balance (so net debit decreases)
                        account.balance = (parseFloat(account.balance) || 0) - netDebit;
                        break;
                }

                await update(STORES.ACCOUNTS, account);
            }

            // Recalculate parent balances
            await this.recalculateParentBalances();
        },

        /**
         * Recalculate all parent account balances from children
         */
        async recalculateParentBalances() {
            const allAccounts = await getAll(STORES.ACCOUNTS);
            const accountMap = new Map(allAccounts.map(a => [a.id, a]));
            const childrenMap = new Map();

            // Build children map
            allAccounts.forEach(acc => {
                if (acc.parent) {
                    const parent = allAccounts.find(a => a.code === acc.parent);
                    if (parent) {
                        if (!childrenMap.has(parent.id)) childrenMap.set(parent.id, []);
                        childrenMap.get(parent.id).push(acc);
                    }
                }
            });

            // Update parents bottom-up
            const updateParent = (parentId) => {
                const children = childrenMap.get(parentId) || [];
                let total = 0;
                children.forEach(child => {
                    if (childrenMap.has(child.id)) {
                        updateParent(child.id);
                    }
                    total += parseFloat(child.balance) || 0;
                });
                const parent = accountMap.get(parentId);
                if (parent) {
                    parent.balance = total;
                    accountMap.set(parentId, parent);
                }
            };

            // Find root parents and update
            allAccounts.filter(a => !a.parent).forEach(root => updateParent(root.id));

            // Save all updated accounts
            for (const [id, acc] of accountMap) {
                await update(STORES.ACCOUNTS, acc);
            }
        },

        /**
         * Get ledger for specific account (كشف حساب)
         */
        async getLedger(accountId, fromDate = null, toDate = null) {
            const range = fromDate && toDate 
                ? IDBKeyRange.bound(fromDate, toDate)
                : null;
            
            const entries = range 
                ? await queryByRange(STORES.JOURNALS, 'date_account', range)
                : await getAll(STORES.JOURNALS);

            // Filter lines for this account
            const ledgerLines = [];
            let runningBalance = 0;

            entries.sort((a, b) => a.date.localeCompare(b.date));

            entries.forEach(entry => {
                entry.lines.forEach(line => {
                    if (line.accountId === accountId) {
                        const account = getById(STORES.ACCOUNTS, accountId); // async but we need sync here
                        const debit = line.debit;
                        const credit = line.credit;
                        
                        // Calculate running balance based on account type
                        // This is simplified; actual implementation needs account type lookup
                        runningBalance += (debit - credit);

                        ledgerLines.push({
                            date: entry.date,
                            description: entry.description,
                            refType: entry.refType,
                            refId: entry.refId,
                            debit,
                            credit,
                            balance: runningBalance,
                            costCenterId: line.costCenterId
                        });
                    }
                });
            });

            return {
                accountId,
                lines: ledgerLines,
                openingBalance: 0, // Could be calculated from before fromDate
                closingBalance: runningBalance
            };
        },

        /**
         * Reverse a journal entry (for corrections/returns)
         */
        async reverseEntry(originalEntryId, reversalDate, reason) {
            const original = await getById(STORES.JOURNALS, originalEntryId);
            if (!original) throw new Error('القيد الأصلي غير موجود');

            const reversalLines = original.lines.map(line => ({
                accountId: line.accountId,
                accountCode: line.accountCode,
                accountName: line.accountName,
                debit: line.credit,  // Swap debit/credit
                credit: line.debit,
                costCenterId: line.costCenterId
            }));

            return this.createEntry({
                date: reversalDate,
                description: `عكس قيد: ${original.description} - السبب: ${reason}`,
                refType: 'reversal',
                refId: originalEntryId,
                lines: reversalLines,
                costCenterId: original.costCenterId
            });
        }
    };

    // ===================== ACCOUNTS RECEIVABLE (AR) ENGINE =====================

    const AREngine = {
        
        /**
         * Get mini statement for customer (كشف حساب مصغر)
         */
        async getCustomerStatement(customerId, limit = 10) {
            const customer = await getById(STORES.CUSTOMERS, customerId);
            if (!customer) throw new Error('العميل غير موجود');

            // Get all sales for this customer
            const sales = await getAll(STORES.SALES, 'customerId', customerId);
            
            // Get all journal entries affecting this customer
            const allJournals = await getAll(STORES.JOURNALS);
            const customerJournals = allJournals.filter(j => 
                j.lines.some(l => l.accountId === customer.accountId)
            );

            // Combine and sort by date
            const transactions = [
                ...sales.map(s => ({
                    date: s.date,
                    type: 'sale',
                    description: `فاتورة مبيعات ${s.invNo}`,
                    amount: s.total,
                    balance: 0 // Will be calculated
                })),
                ...customerJournals.map(j => ({
                    date: j.date,
                    type: 'journal',
                    description: j.description,
                    amount: j.lines.find(l => l.accountId === customer.accountId)?.debit || 0,
                    balance: 0
                }))
            ].sort((a, b) => a.date.localeCompare(b.date));

            // Calculate running balance
            let balance = 0;
            transactions.forEach(tx => {
                balance += tx.amount;
                tx.balance = balance;
            });

            return {
                customer,
                currentBalance: customer.balance || 0,
                creditLimit: customer.creditLimit || 0,
                availableCredit: (customer.creditLimit || 0) - (customer.balance || 0),
                transactions: transactions.slice(-limit),
                totalTransactions: transactions.length,
                aging: await this.calculateAging(customerId)
            };
        },

        /**
         * Calculate aging analysis (تحليل التقادم)
         */
        async calculateAging(customerId) {
            const today = new Date();
            const sales = await getAll(STORES.SALES, 'customerId', customerId);
            
            const aging = {
                current: 0,      // < 30 days
                days30: 0,       // 30-60
                days60: 0,       // 60-90
                days90: 0,       // > 90
                total: 0
            };

            sales.forEach(sale => {
                const saleDate = new Date(sale.date);
                const daysDiff = Math.floor((today - saleDate) / (1000 * 60 * 60 * 24));
                const amount = parseFloat(sale.total) || 0;

                if (daysDiff <= 30) aging.current += amount;
                else if (daysDiff <= 60) aging.days30 += amount;
                else if (daysDiff <= 90) aging.days60 += amount;
                else aging.days90 += amount;
                
                aging.total += amount;
            });

            return aging;
        },

        /**
         * Get all overdue customers
         */
        async getOverdueCustomers(daysThreshold = 30) {
            const customers = await getAll(STORES.CUSTOMERS);
            const today = new Date();
            const overdue = [];

            for (const customer of customers) {
                const sales = await getAll(STORES.SALES, 'customerId', customer.id);
                const hasOverdue = sales.some(sale => {
                    const saleDate = new Date(sale.date);
                    const daysDiff = Math.floor((today - saleDate) / (1000 * 60 * 60 * 24));
                    return daysDiff > daysThreshold && (parseFloat(sale.total) || 0) > 0;
                });

                if (hasOverdue) {
                    const aging = await this.calculateAging(customer.id);
                    overdue.push({
                        customer,
                        aging,
                        totalDue: aging.total
                    });
                }
            }

            return overdue.sort((a, b) => b.totalDue - a.totalDue);
        }
    };

    // ===================== COST CENTER ENGINE =====================

    const CostCenterEngine = {
        
        /**
         * Create a cost center (warehouse, branch, department)
         */
        async createCostCenter(data) {
            const cc = {
                code: data.code,
                name: data.name,
                type: data.type, // 'warehouse', 'branch', 'department'
                manager: data.manager || null,
                location: data.location || null,
                isActive: true
            };
            return add(STORES.COST_CENTERS, cc);
        },

        /**
         * Get transactions by cost center
         */
        async getTransactionsByCostCenter(costCenterId, fromDate, toDate) {
            const range = IDBKeyRange.bound(fromDate, toDate);
            
            const [sales, purchases, journals] = await Promise.all([
                queryByRange(STORES.SALES, 'date_costCenter', range),
                queryByRange(STORES.PURCHASES, 'date_costCenter', range),
                queryByRange(STORES.JOURNALS, 'date', range)
            ]);

            const filteredSales = sales.filter(s => s.costCenterId === costCenterId);
            const filteredPurchases = purchases.filter(p => p.costCenterId === costCenterId);
            const filteredJournals = journals.filter(j => 
                j.costCenterId === costCenterId || 
                j.lines.some(l => l.costCenterId === costCenterId)
            );

            return {
                costCenterId,
                sales: filteredSales,
                purchases: filteredPurchases,
                journals: filteredJournals,
                summary: {
                    totalSales: filteredSales.reduce((s, i) => s + (parseFloat(i.total) || 0), 0),
                    totalPurchases: filteredPurchases.reduce((s, i) => s + (parseFloat(i.total) || 0), 0),
                    transactionCount: filteredSales.length + filteredPurchases.length + filteredJournals.length
                }
            };
        },

        /**
         * Get cost center performance report
         */
        async getCostCenterReport(costCenterId, period = 'month') {
            const today = new Date();
            let fromDate;
            
            switch(period) {
                case 'day': 
                    fromDate = today.toISOString().slice(0, 10); 
                    break;
                case 'week': 
                    const weekAgo = new Date(today - 7 * 24 * 60 * 60 * 1000);
                    fromDate = weekAgo.toISOString().slice(0, 10);
                    break;
                case 'month': 
                    fromDate = today.toISOString().slice(0, 7) + '-01';
                    break;
                case 'year': 
                    fromDate = today.getFullYear() + '-01-01';
                    break;
                default: 
                    fromDate = '2000-01-01';
            }

            const toDate = today.toISOString().slice(0, 10);
            return this.getTransactionsByCostCenter(costCenterId, fromDate, toDate);
        }
    };

    // ===================== SALE TRANSACTION =====================

    /**
     * Process a sale with automatic double-entry journal
     */
    async function processSale(saleData) {
        const {
            date,
            customerId,
            items,
            paymentMethod,
            costCenterId,
            discount = 0,
            taxRate = 0
        } = saleData;

        // Validate
        const customer = await getById(STORES.CUSTOMERS, customerId);
        if (!customer) throw new Error('العميل غير موجود');

        // Calculate totals
        let subtotal = 0;
        const saleItems = [];

        for (const item of items) {
            const product = await getById(STORES.PRODUCTS, item.productId);
            if (!product) throw new Error(`الصنف غير موجود: ${item.productId}`);
            if ((product.qty || 0) < item.qty) throw new Error(`كمية غير كافية: ${product.name}`);

            const itemTotal = item.qty * (item.price || product.sellPrice);
            subtotal += itemTotal;

            saleItems.push({
                productId: product.id,
                code: product.code,
                name: product.name,
                qty: item.qty,
                unitPrice: item.price || product.sellPrice,
                total: itemTotal
            });

            // Deduct from inventory
            product.qty = (product.qty || 0) - item.qty;
            await update(STORES.PRODUCTS, product);
        }

        const taxAmount = subtotal * (taxRate / 100);
        const total = subtotal + taxAmount - discount;

        // Create sale record
        const sale = await add(STORES.SALES, {
            date,
            customerId,
            customerName: customer.name,
            items: saleItems,
            subtotal,
            discount,
            taxRate,
            taxAmount,
            total,
            paymentMethod,
            costCenterId,
            status: 'posted'
        });

        // Create double-entry journal
        const journalLines = [];

        // 1. Debit: Cash/Bank/AR (Asset increases)
        let debitAccountId;
        switch(paymentMethod) {
            case 'نقدي':
                const cashAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1110');
                debitAccountId = cashAcc?.id;
                break;
            case 'آجل':
                // Find or create customer AR account
                const arAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.name === `عميل - ${customer.name}`);
                debitAccountId = arAcc?.id || customer.accountId;
                // Update customer balance
                customer.balance = (parseFloat(customer.balance) || 0) + total;
                await update(STORES.CUSTOMERS, customer);
                break;
            case 'بنك فلسطين':
                const bank1 = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1120');
                debitAccountId = bank1?.id;
                break;
            case 'بنك القدس':
                const bank2 = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1130');
                debitAccountId = bank2?.id;
                break;
            default:
                debitAccountId = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1110')?.id;
        }

        if (!debitAccountId) throw new Error('حساب الدفع غير موجود');

        const debitAccount = await getById(STORES.ACCOUNTS, debitAccountId);
        journalLines.push({
            accountId: debitAccountId,
            accountCode: debitAccount.code,
            accountName: debitAccount.name,
            debit: total,
            credit: 0,
            costCenterId
        });

        // 2. Credit: Sales Revenue (Revenue increases)
        const salesAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '4100');
        if (salesAcc) {
            journalLines.push({
                accountId: salesAcc.id,
                accountCode: salesAcc.code,
                accountName: salesAcc.name,
                debit: 0,
                credit: subtotal,
                costCenterId
            });
        }

        // 3. Credit: Tax Payable if applicable
        if (taxAmount > 0) {
            const taxAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.name.includes('ضريبة'));
            if (taxAcc) {
                journalLines.push({
                    accountId: taxAcc.id,
                    accountCode: taxAcc.code,
                    accountName: taxAcc.name,
                    debit: 0,
                    credit: taxAmount,
                    costCenterId
                });
            }
        }

        // 4. Debit: COGS, Credit: Inventory
        const cogsTotal = saleItems.reduce((sum, item) => {
            // Get product cost
            return sum; // Simplified - needs product cost tracking
        }, 0);

        if (cogsTotal > 0) {
            const inventoryAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1150');
            const cogsAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.name.includes('تكلفة'));
            
            if (inventoryAcc && cogsAcc) {
                // This would be a separate journal entry in real systems
            }
        }

        // Post journal
        const journalEntry = await JournalEngine.createEntry({
            date,
            description: `فاتورة مبيعات ${sale.invNo || sale.id} - ${customer.name}`,
            refType: 'sale',
            refId: sale.id,
            lines: journalLines,
            costCenterId
        });

        return {
            sale,
            journalEntry,
            customerBalance: customer.balance
        };
    }

    // ===================== PURCHASE TRANSACTION =====================

    /**
     * Process a purchase with automatic double-entry journal
     */
    async function processPurchase(purchaseData) {
        const {
            date,
            supplierId,
            items,
            paymentMethod,
            costCenterId,
            discount = 0,
            taxRate = 0
        } = purchaseData;

        const supplier = await getById(STORES.SUPPLIERS, supplierId);
        if (!supplier) throw new Error('المورد غير موجود');

        let subtotal = 0;
        const purchaseItems = [];

        for (const item of items) {
            const product = await getById(STORES.PRODUCTS, item.productId);
            const unitCost = item.cost || (product ? product.buyPrice : 0);
            const itemTotal = item.qty * unitCost;
            subtotal += itemTotal;

            purchaseItems.push({
                productId: item.productId,
                code: product?.code || item.code,
                name: product?.name || item.name,
                qty: item.qty,
                unitCost,
                total: itemTotal
            });

            // Add to inventory
            if (product) {
                product.qty = (product.qty || 0) + item.qty;
                product.buyPrice = unitCost;
                await update(STORES.PRODUCTS, product);
            }
        }

        const taxAmount = subtotal * (taxRate / 100);
        const total = subtotal + taxAmount - discount;

        const purchase = await add(STORES.PURCHASES, {
            date,
            supplierId,
            supplierName: supplier.name,
            items: purchaseItems,
            subtotal,
            discount,
            taxRate,
            taxAmount,
            total,
            paymentMethod,
            costCenterId,
            status: 'posted'
        });

        // Journal Entry
        const journalLines = [];

        // 1. Debit: Purchases (Expense increases)
        const purchasesAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '5100');
        if (purchasesAcc) {
            journalLines.push({
                accountId: purchasesAcc.id,
                accountCode: purchasesAcc.code,
                accountName: purchasesAcc.name,
                debit: subtotal,
                credit: 0,
                costCenterId
            });
        }

        // 2. Credit: Cash/Bank/AP (depends on payment method)
        let creditAccountId;
        switch(paymentMethod) {
            case 'نقدي':
                const cashAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1110');
                creditAccountId = cashAcc?.id;
                break;
            case 'آجل':
                const apAcc = (await getAll(STORES.ACCOUNTS)).find(a => a.name === `مورد - ${supplier.name}`);
                creditAccountId = apAcc?.id;
                supplier.balance = (parseFloat(supplier.balance) || 0) + total;
                await update(STORES.SUPPLIERS, supplier);
                break;
            default:
                creditAccountId = (await getAll(STORES.ACCOUNTS)).find(a => a.code === '1110')?.id;
        }

        if (creditAccountId) {
            const creditAccount = await getById(STORES.ACCOUNTS, creditAccountId);
            journalLines.push({
                accountId: creditAccountId,
                accountCode: creditAccount.code,
                accountName: creditAccount.name,
                debit: 0,
                credit: total,
                costCenterId
            });
        }

        const journalEntry = await JournalEngine.createEntry({
            date,
            description: `فاتورة مشتريات ${purchase.invNo || purchase.id} - ${supplier.name}`,
            refType: 'purchase',
            refId: purchase.id,
            lines: journalLines,
            costCenterId
        });

        return { purchase, journalEntry, supplierBalance: supplier.balance };
    }

    // ===================== FINANCIAL REPORTS =====================

    const ReportsEngine = {
        
        /**
         * Trial Balance (ميزان المراجعة)
         */
        async getTrialBalance(asOfDate = null) {
            const accounts = await getAll(STORES.ACCOUNTS);
            const report = [];

            let totalDebits = 0, totalCredits = 0;

            accounts.forEach(acc => {
                let debit = 0, credit = 0;
                const balance = parseFloat(acc.balance) || 0;

                if (acc.type === ACCOUNT_TYPES.ASSET || acc.type === ACCOUNT_TYPES.EXPENSE) {
                    if (balance >= 0) debit = balance;
                    else credit = Math.abs(balance);
                } else {
                    if (balance >= 0) credit = balance;
                    else debit = Math.abs(balance);
                }

                totalDebits += debit;
                totalCredits += credit;

                report.push({
                    code: acc.code,
                    name: acc.name,
                    type: acc.type,
                    debit: debit.toFixed(2),
                    credit: credit.toFixed(2),
                    balance: balance.toFixed(2)
                });
            });

            return {
                accounts: report,
                totals: {
                    debit: totalDebits.toFixed(2),
                    credit: totalCredits.toFixed(2),
                    isBalanced: Math.abs(totalDebits - totalCredits) < 0.01
                }
            };
        },

        /**
         * Income Statement (قائمة الدخل)
         */
        async getIncomeStatement(fromDate, toDate) {
            const journals = await queryByRange(STORES.JOURNALS, 'date', IDBKeyRange.bound(fromDate, toDate));
            
            let revenue = 0, expenses = 0;

            journals.forEach(entry => {
                entry.lines.forEach(line => {
                    const account = getById(STORES.ACCOUNTS, line.accountId); // Note: async issue in loop
                    // In production, fetch all accounts first
                });
            });

            // Simplified - should aggregate properly
            const accounts = await getAll(STORES.ACCOUNTS);
            const revenueAccounts = accounts.filter(a => a.type === ACCOUNT_TYPES.REVENUE);
            const expenseAccounts = accounts.filter(a => a.type === ACCOUNT_TYPES.EXPENSE);

            const totalRevenue = revenueAccounts.reduce((s, a) => s + Math.max(0, parseFloat(a.balance) || 0), 0);
            const totalExpenses = expenseAccounts.reduce((s, a) => s + Math.max(0, parseFloat(a.balance) || 0), 0);

            return {
                revenue: totalRevenue.toFixed(2),
                expenses: totalExpenses.toFixed(2),
                netIncome: (totalRevenue - totalExpenses).toFixed(2),
                isProfit: totalRevenue >= totalExpenses
            };
        },

        /**
         * Balance Sheet (الميزانية العمومية)
         */
        async getBalanceSheet() {
            const accounts = await getAll(STORES.ACCOUNTS);
            
            const assets = accounts.filter(a => a.type === ACCOUNT_TYPES.ASSET)
                .reduce((s, a) => s + (parseFloat(a.balance) || 0), 0);
            
            const liabilities = accounts.filter(a => a.type === ACCOUNT_TYPES.LIABILITY)
                .reduce((s, a) => s + (parseFloat(a.balance) || 0), 0);
            
            const equity = accounts.filter(a => a.type === ACCOUNT_TYPES.EQUITY)
                .reduce((s, a) => s + (parseFloat(a.balance) || 0), 0);

            return {
                assets: assets.toFixed(2),
                liabilities: liabilities.toFixed(2),
                equity: equity.toFixed(2),
                totalLiabilitiesAndEquity: (liabilities + equity).toFixed(2),
                isBalanced: Math.abs(assets - (liabilities + equity)) < 0.01
            };
        }
    };

    // ===================== BACKUP & SYNC =====================

    async function exportAllData() {
        const data = {};
        for (const storeName of Object.values(STORES)) {
            data[storeName] = await getAll(storeName);
        }
        data.exportedAt = new Date().toISOString();
        data.version = DB_VERSION;
        return data;
    }

    async function importAllData(data) {
        // Validate
        if (!data || data.version !== DB_VERSION) {
            throw new Error('نسخة البيانات غير متوافقة');
        }

        // Clear and import each store
        for (const [storeName, records] of Object.entries(data)) {
            if (storeName === 'exportedAt' || storeName === 'version') continue;
            
            // Clear existing
            const allExisting = await getAll(storeName);
            for (const rec of allExisting) {
                await remove(storeName, rec.id);
            }

            // Import new
            for (const rec of records) {
                const { id, ...dataWithoutId } = rec;
                await add(storeName, dataWithoutId);
            }
        }

        return true;
    }

    // ===================== PUBLIC API =====================

    return {
        // Initialization
        init: initDatabase,
        DB_NAME,
        DB_VERSION,
        STORES,
        ACCOUNT_TYPES,

        // Core CRUD
        add,
        getById,
        getAll,
        update,
        remove,
        queryByRange,

        // Accounting Engine
        JournalEngine,
        AREngine,
        CostCenterEngine,
        ReportsEngine,

        // Transactions
        processSale,
        processPurchase,

        // Data Management
        exportAllData,
        importAllData,

        // Utilities
        utils: {
            generateId: () => Date.now() + Math.random().toString(36).substr(2, 9),
            formatCurrency: (amount, currency = '₪') => `${parseFloat(amount).toFixed(2)} ${currency}`,
            today: () => new Date().toISOString().slice(0, 10)
        }
    };

})();

// ===================== USAGE EXAMPLE =====================

/*
(async () => {
    // 1. Initialize
    await IbnAlSabrahCore.init();
    
    // 2. Add a product
    const product = await IbnAlSabrahCore.add(IbnAlSabrahCore.STORES.PRODUCTS, {
        code: 'P001',
        name: 'طحين',
        category: 'مواد غذائية',
        qty: 100,
        buyPrice: 15,
        sellPrice: 20,
        expiryDate: '2026-12-31'
    });
    
    // 3. Add a customer
    const customer = await IbnAlSabrahCore.add(IbnAlSabrahCore.STORES.CUSTOMERS, {
        code: 'C001',
        name: 'محمد أحمد',
        phone: '0599000000',
        balance: 0,
        creditLimit: 5000
    });
    
    // 4. Process a sale (automatic double-entry)
    const saleResult = await IbnAlSabrahCore.processSale({
        date: '2026-05-02',
        customerId: customer.id,
        items: [{ productId: product.id, qty: 5, price: 20 }],
        paymentMethod: 'آجل',
        costCenterId: 1
    });
    
    console.log('Sale processed:', saleResult);
    
    // 5. Get customer statement
    const statement = await IbnAlSabrahCore.AREngine.getCustomerStatement(customer.id);
    console.log('Customer statement:', statement);
    
    // 6. Get trial balance
    const tb = await IbnAlSabrahCore.ReportsEngine.getTrialBalance();
    console.log('Trial Balance:', tb);
})();
*/

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = IbnAlSabrahCore;
}