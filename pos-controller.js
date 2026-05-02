
# Write the JavaScript part - the core controller with OCR, Quick Commands, and Worker integration

js_part = '''
/**
 * ═══════════════════════════════════════════════════════════════════════
 * IBN AL-SABRAH POS CONTROLLER v4.1
 * Phase 3 Complete: OCR · Quick Commands · Worker Integration
 * ═══════════════════════════════════════════════════════════════════════
 */

const POSController = (function() {
    "use strict";

    // State
    let cart = [];
    let products = [];
    let categories = [];
    let customers = [];
    let selectedMethod = 'cash';
    let isDrawerExpanded = false;
    let ocrImage = null;
    let dataWorker = null;
    let workerReady = false;

    // DOM References
    const els = {
        searchInput: document.getElementById('searchInput'),
        categoryStrip: document.getElementById('categoryStrip'),
        productsContainer: document.getElementById('productsContainer'),
        cartItems: document.getElementById('cartItems'),
        cartCount: document.getElementById('cartCount'),
        cartTotal: document.getElementById('cartTotal'),
        cartDrawer: document.getElementById('cartDrawer'),
        drawerHandle: document.getElementById('drawerHandle'),
        paymentModal: document.getElementById('paymentModal'),
        paymentTotal: document.getElementById('paymentTotal'),
        paidAmount: document.getElementById('paidAmount'),
        changeAmount: document.getElementById('changeAmount'),
        paymentCustomer: document.getElementById('paymentCustomer'),
        toastContainer: document.getElementById('toastContainer'),
        ocrModal: document.getElementById('ocrModal'),
        ocrPreview: document.getElementById('ocrPreview'),
        ocrFileInput: document.getElementById('ocrFileInput'),
        ocrProgress: document.getElementById('ocrProgress'),
        ocrProgressBar: document.getElementById('ocrProgressBar'),
        ocrResult: document.getElementById('ocrResult'),
        ocrAmount: document.getElementById('ocrAmount'),
        quickCommandBar: document.getElementById('quickCommandBar'),
        quickCommandInput: document.getElementById('quickCommandInput'),
        reportsPanel: document.getElementById('reportsPanel'),
        workerStatus: document.getElementById('workerStatus')
    };

    // ═════════════════════════════════════════════════════════════════
    // INITIALIZATION
    // ═════════════════════════════════════════════════════════════════

    async function init() {
        await loadProducts();
        await loadCustomers();
        renderCategories();
        renderProductsByRows();
        renderCustomerSelect();
        initWorker();
        bindEvents();
        showToast('✅ جاهز للعمل — المرحلة الثالثة', 'success');
    }

    async function loadProducts() {
        try {
            if (typeof IbnAlSabrahCore !== 'undefined') {
                products = await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.PRODUCTS);
            } else {
                products = getDemoProducts();
            }
            const catSet = new Set(products.map(p => p.category || 'عام'));
            categories = ['all', ...Array.from(catSet)];
        } catch (err) {
            products = getDemoProducts();
            categories = ['all', 'مواد غذائية', 'مشروبات', 'منظفات', 'أخرى'];
        }
    }

    async function loadCustomers() {
        try {
            if (typeof IbnAlSabrahCore !== 'undefined') {
                customers = await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.CUSTOMERS);
            } else {
                customers = getDemoCustomers();
            }
        } catch (err) {
            customers = getDemoCustomers();
        }
    }

    // ═════════════════════════════════════════════════════════════════
    // WORKER INTEGRATION
    // ═════════════════════════════════════════════════════════════════

    function initWorker() {
        try {
            dataWorker = new Worker('worker.js');
            dataWorker.onmessage = handleWorkerResponse;
            dataWorker.onerror = (err) => {
                console.error('Worker error:', err);
                updateWorkerStatus('error', '❌ خطأ في المحرك');
            };
            
            // Test worker with a simple ping
            sendWorkerRequest('rebuildIndexes', {
                dbName: IbnAlSabrahCore?.DB_NAME || 'IbnAlSabrahDB_v4',
                dbVersion: IbnAlSabrahCore?.DB_VERSION || 4,
                stores: IbnAlSabrahCore?.STORES || {}
            }).then(() => {
                workerReady = true;
                updateWorkerStatus('ready', '✅ المحرك جاهز');
            }).catch(() => {
                updateWorkerStatus('error', '⚠️ المحرك غير متاح');
            });
        } catch (err) {
            console.warn('Worker not available:', err);
            updateWorkerStatus('error', '⚠️ المتصفح لا يدعم Workers');
        }
    }

    let _workerReqId = 0;
    const _workerCallbacks = new Map();

    function sendWorkerRequest(action, payload) {
        return new Promise((resolve, reject) => {
            if (!dataWorker) {
                reject(new Error('Worker not initialized'));
                return;
            }
            const id = ++_workerReqId;
            _workerCallbacks.set(id, { resolve, reject });
            dataWorker.postMessage({ id, action, payload });
        });
    }

    function handleWorkerResponse(e) {
        const { id, success, result, error } = e.data;
        const callback = _workerCallbacks.get(id);
        if (!callback) return;
        _workerCallbacks.delete(id);
        
        if (success) {
            callback.resolve(result);
        } else {
            callback.reject(new Error(error));
        }
    }

    function updateWorkerStatus(status, message) {
        els.workerStatus.className = 'worker-status ' + status;
        els.workerStatus.innerHTML = `<span>${status === 'ready' ? '✅' : status === 'error' ? '❌' : '⏳'}</span> ${message}`;
    }

    // ═════════════════════════════════════════════════════════════════
    // REPORT GENERATION (via Worker)
    // ═════════════════════════════════════════════════════════════════

    async function generateTrialBalance() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري توليد ميزان المراجعة...', 'info');
        
        try {
            const result = await sendWorkerRequest('generateReport', {
                type: 'trialBalance',
                params: {},
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            document.getElementById('tbDebit').textContent = result.totals.debit.toFixed(2) + ' ₪';
            document.getElementById('tbCredit').textContent = result.totals.credit.toFixed(2) + ' ₪';
            showToast(`✅ ميزان المراجعة: ${result.totals.isBalanced ? 'متوازن' : 'غير متوازن!'}`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function generateIncomeStatement() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري توليد قائمة الدخل...', 'info');
        
        try {
            const today = new Date().toISOString().slice(0, 10);
            const firstDay = today.slice(0, 7) + '-01';
            
            const result = await sendWorkerRequest('generateReport', {
                type: 'incomeStatement',
                params: { fromDate: firstDay, toDate: today },
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            document.getElementById('isRevenue').textContent = result.revenue.toFixed(2) + ' ₪';
            document.getElementById('isExpenses').textContent = result.expenses.toFixed(2) + ' ₪';
            showToast(`✅ صافي الدخل: ${result.netIncome.toFixed(2)} ₪ (${result.isProfit ? 'ربح' : 'خسارة'})`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function generateBalanceSheet() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري توليد الميزانية العمومية...', 'info');
        
        try {
            const result = await sendWorkerRequest('generateReport', {
                type: 'balanceSheet',
                params: {},
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            document.getElementById('bsAssets').textContent = result.assets.total.toFixed(2) + ' ₪';
            document.getElementById('bsLiab').textContent = result.totalLiabilitiesAndEquity.toFixed(2) + ' ₪';
            showToast(`✅ الميزانية: ${result.isBalanced ? 'متوازنة' : 'غير متوازنة!'}`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function generateInventoryValuation() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري تقييم المخزون...', 'info');
        
        try {
            const result = await sendWorkerRequest('generateReport', {
                type: 'inventoryValuation',
                params: {},
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            document.getElementById('invTotalValue').textContent = result.summary.totalValue.toFixed(2) + ' ₪';
            document.getElementById('invProfit').textContent = result.summary.potentialProfit.toFixed(2) + ' ₪';
            showToast(`✅ قيمة المخزون: ${result.summary.totalValue.toFixed(2)} ₪`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function generateCustomerAging() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري تحليل تقادم العملاء...', 'info');
        
        try {
            // Get first customer as example
            const customerId = customers[0]?.id || 1;
            const result = await sendWorkerRequest('generateReport', {
                type: 'customerAging',
                params: { customerId: customerId },
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            document.getElementById('arTotal').textContent = result.aging.total.toFixed(2) + ' ₪';
            document.getElementById('arOverdue').textContent = result.aging.days90.toFixed(2) + ' ₪';
            showToast('✅ تم تحليل تقادم العملاء', 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    // ═════════════════════════════════════════════════════════════════
    // BACKUP OPERATIONS (via Worker)
    // ═════════════════════════════════════════════════════════════════

    async function exportBackup() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري تصدير البيانات...', 'info');
        
        try {
            const result = await sendWorkerRequest('exportData', {
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES,
                compress: false
            });
            
            // Save to file
            const blob = new Blob([result.data], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ibnalsabrah_backup_${new Date().toISOString().slice(0,10)}.json`;
            a.click();
            URL.revokeObjectURL(url);
            
            showToast(`✅ تم التصدير: ${result.size} بايت`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function importBackup() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            
            showToast('⏳ جاري استيراد البيانات...', 'info');
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                
                const result = await sendWorkerRequest('importData', {
                    data: data,
                    dbName: IbnAlSabrahCore.DB_NAME,
                    dbVersion: IbnAlSabrahCore.DB_VERSION,
                    stores: IbnAlSabrahCore.STORES,
                    merge: false
                });
                
                showToast(`✅ تم الاستيراد: ${Object.keys(result.imported).length} جدول`, 'success');
            } catch (err) {
                showToast('❌ ' + err.message, 'error');
            }
        };
        input.click();
    }

    async function shareBackup() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        
        try {
            const result = await sendWorkerRequest('exportData', {
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES,
                compress: true
            });
            
            const blob = new Blob([result.data], { type: 'application/json' });
            const file = new File([blob], `ibnalsabrah_backup_${new Date().toISOString().slice(0,10)}.json`, { type: 'application/json' });
            
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({
                    title: 'نسخة احتياطية - ابن الصبرة',
                    text: 'نسخة احتياطية لنظام ابن الصبرة المحاسبي',
                    files: [file]
                });
                showToast('✅ تمت المشاركة بنجاح', 'success');
            } else {
                showToast('⚠️ المتصفح لا يدعم مشاركة الملفات', 'warn');
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                showToast('❌ ' + err.message, 'error');
            }
        }
    }

    async function copyBackup() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        
        try {
            const result = await sendWorkerRequest('exportData', {
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES,
                compress: false
            });
            
            await navigator.clipboard.writeText(result.data);
            showToast('✅ تم النسخ إلى الحافظة', 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function compressBackup() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري ضغط البيانات...', 'info');
        
        try {
            const result = await sendWorkerRequest('exportData', {
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES,
                compress: true
            });
            
            showToast(`✅ تم الضغط: ${result.ratio}% من الحجم الأصلي`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function rebuildIndexes() {
        if (!workerReady) { showToast('⚠️ المحرك غير جاهز', 'warn'); return; }
        showToast('⏳ جاري إعادة بناء الفهارس...', 'info');
        
        try {
            const result = await sendWorkerRequest('rebuildIndexes', {
                dbName: IbnAlSabrahCore.DB_NAME,
                dbVersion: IbnAlSabrahCore.DB_VERSION,
                stores: IbnAlSabrahCore.STORES
            });
            
            const totalRecords = Object.values(result).reduce((sum, r) => sum + (r.count || 0), 0);
            showToast(`✅ تم بناء الفهارس: ${totalRecords} سجل`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    // ═════════════════════════════════════════════════════════════════
    // OCR ENGINE (Tesseract.js)
    // ═════════════════════════════════════════════════════════════════

    async function initOCR() {
        els.ocrModal.classList.add('active');
        els.ocrResult.textContent = '';
        els.ocrAmount.value = '';
        els.ocrPreview.classList.remove('has-image');
        els.ocrPreview.innerHTML = `
            <span class="ocr-preview-icon">📷</span>
            <span class="ocr-preview-text">اضغط لالتقاط صورة أو اختر من المعرض</span>
        `;
        ocrImage = null;
        document.getElementById('btnScanOCR').disabled = true;
    }

    function handleOCRFileSelect(file) {
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = (e) => {
            ocrImage = e.target.result;
            els.ocrPreview.classList.add('has-image');
            els.ocrPreview.innerHTML = `<img src="${ocrImage}" alt="Selected">`;
            document.getElementById('btnScanOCR').disabled = false;
            showToast('✅ تم تحميل الصورة', 'success');
        };
        reader.readAsDataURL(file);
    }

    async function performOCR() {
        if (!ocrImage) {
            showToast('⚠️ الرجاء اختيار صورة أولاً', 'warn');
            return;
        }

        els.ocrProgress.classList.add('active');
        els.ocrProgressBar.style.width = '0%';
        els.ocrResult.textContent = '⏳ جاري المسح الضوئي...';
        
        try {
            const worker = await Tesseract.createWorker('ara+eng', 1, {
                logger: (m) => {
                    if (m.status === 'recognizing text') {
                        els.ocrProgressBar.style.width = (m.progress * 100) + '%';
                    }
                }
            });
            
            const { data: { text } } = await worker.recognize(ocrImage);
            await worker.terminate();
            
            els.ocrResult.textContent = text || 'لم يتم التعرف على نص';
            
            // Extract amount from text
            const amount = extractAmountFromText(text);
            if (amount) {
                els.ocrAmount.value = amount.toFixed(2);
                showToast(`✅ تم استخراج المبلغ: ${amount.toFixed(2)} ₪`, 'success');
            } else {
                showToast('⚠️ لم يتم العثور على مبلغ في النص', 'warn');
            }
            
        } catch (err) {
            showToast('❌ خطأ في OCR: ' + err.message, 'error');
            els.ocrResult.textContent = 'خطأ: ' + err.message;
        } finally {
            els.ocrProgress.classList.remove('active');
        }
    }

    function extractAmountFromText(text) {
        // Look for patterns like: 1,234.56 or 1234.56 or ١٢٣٤٫٥٦
        const patterns = [
            /(?:مبلغ|amount|المبلغ|قيمة|value)\s*[:\-]?\s*([\d,\.]+)/i,
            /([\d,]+\.\d{2})/,
            /([\d\.]+)\s*(?:₪|NIS|شيكل)/i,
            /\b(\d{1,3}(?:,\d{3})*\.?\d{0,2})\b/
        ];
        
        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) {
                const amount = parseFloat(match[1].replace(/,/g, ''));
                if (!isNaN(amount) && amount > 0) return amount;
            }
        }
        
        // Try Arabic-Indic digits
        const arabicDigits = text.replace(/[٠١٢٣٤٥٦٧٨٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
        const arabicMatch = arabicDigits.match(/(\d+\.?\d{0,2})/);
        if (arabicMatch) {
            const amount = parseFloat(arabicMatch[1]);
            if (!isNaN(amount) && amount > 0) return amount;
        }
        
        return null;
    }

    function applyOCRAmount() {
        const amount = parseFloat(els.ocrAmount.value);
        if (isNaN(amount) || amount <= 0) {
            showToast('⚠️ الرجاء إدخال مبلغ صحيح', 'warn');
            return;
        }
        
        els.paidAmount.value = amount.toFixed(2);
        calculateChange();
        els.ocrModal.classList.remove('active');
        showToast(`✅ تم تعيين المبلغ المدفوع: ${amount.toFixed(2)} ₪`, 'success');
    }

    // ═════════════════════════════════════════════════════════════════
    // QUICK COMMAND ENGINE
    // ═════════════════════════════════════════════════════════════════

    function toggleQuickCommand() {
        els.quickCommandBar.classList.toggle('active');
        if (els.quickCommandBar.classList.contains('active')) {
            els.quickCommandInput.focus();
        }
    }

    function executeQuickCommand() {
        const cmd = els.quickCommandInput.value.trim();
        if (!cmd) return;
        
        const parsed = parseQuickCommand(cmd);
        if (!parsed) {
            showToast('❌ لم يتم التعرف على الأمر', 'error');
            return;
        }
        
        showToast(`✅ تم التعرف: ${parsed.description}`, 'success');
        
        // Execute based on type
        switch(parsed.type) {
            case 'expense':
                executeExpenseCommand(parsed);
                break;
            case 'revenue':
                executeRevenueCommand(parsed);
                break;
            case 'sale':
                executeSaleCommand(parsed);
                break;
            case 'purchase':
                executePurchaseCommand(parsed);
                break;
            default:
                showToast('⚠️ نوع الأمر غير مدعوم بعد', 'warn');
        }
        
        els.quickCommandInput.value = '';
        els.quickCommandBar.classList.remove('active');
    }

    function parseQuickCommand(cmd) {
        const lower = cmd.toLowerCase();
        
        // Expense patterns: "صرف 100 كهرباء", "دفع 50 مواصلات"
        const expenseMatch = lower.match(/(?:صرف|دفع|سحب|مصروف)\s+(\d+(?:\.\d{1,2})?)\s+(.+)/);
        if (expenseMatch) {
            return {
                type: 'expense',
                amount: parseFloat(expenseMatch[1]),
                category: expenseMatch[2].trim(),
                description: `مصروف: ${expenseMatch[2].trim()} - ${expenseMatch[1]} ₪`
            };
        }
        
        // Revenue patterns: "قبض 500 من محمد", "تحصيل 1000 إيجار"
        const revenueMatch = lower.match(/(?:قبض|تحصيل|إيراد|دخل)\s+(\d+(?:\.\d{1,2})?)\s*(?:من\s+)?(.+)?/);
        if (revenueMatch) {
            return {
                type: 'revenue',
                amount: parseFloat(revenueMatch[1]),
                source: (revenueMatch[2] || 'عام').trim(),
                description: `إيراد: ${revenueMatch[2] || 'عام'} - ${revenueMatch[1]} ₪`
            };
        }
        
        // Sale patterns: "بيع 5 طحين", "مبيعات 10 سكر"
        const saleMatch = lower.match(/(?:بيع|مبيعات|باع)\s+(\d+)\s+(.+)/);
        if (saleMatch) {
            return {
                type: 'sale',
                qty: parseInt(saleMatch[1]),
                product: saleMatch[2].trim(),
                description: `بيع: ${saleMatch[1]} ${saleMatch[2].trim()}`
            };
        }
        
        // Purchase patterns: "شراء 20 زيت", "مشتريات 50 أرز"
        const purchaseMatch = lower.match(/(?:شراء|مشتريات|اشتري)\s+(\d+)\s+(.+)/);
        if (purchaseMatch) {
            return {
                type: 'purchase',
                qty: parseInt(purchaseMatch[1]),
                product: purchaseMatch[2].trim(),
                description: `شراء: ${purchaseMatch[1]} ${purchaseMatch[2].trim()}`
            };
        }
        
        return null;
    }

    async function executeExpenseCommand(parsed) {
        try {
            if (typeof IbnAlSabrahCore !== 'undefined') {
                // Create journal entry for expense
                const expenseAcc = (await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.ACCOUNTS))
                    .find(a => a.name.includes(parsed.category) || a.type === 'مصروف');
                const cashAcc = (await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.ACCOUNTS))
                    .find(a => a.code === '1110');
                
                if (expenseAcc && cashAcc) {
                    await IbnAlSabrahCore.JournalEngine.createEntry({
                        date: new Date().toISOString().slice(0, 10),
                        description: parsed.description,
                        refType: 'expense',
                        refId: null,
                        lines: [
                            { accountId: expenseAcc.id, accountCode: expenseAcc.code, accountName: expenseAcc.name, debit: parsed.amount, credit: 0 },
                            { accountId: cashAcc.id, accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: parsed.amount }
                        ]
                    });
                }
            }
            showToast(`✅ تم تسجيل المصروف: ${parsed.amount} ₪`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    async function executeRevenueCommand(parsed) {
        try {
            if (typeof IbnAlSabrahCore !== 'undefined') {
                const revenueAcc = (await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.ACCOUNTS))
                    .find(a => a.type === 'إيراد');
                const cashAcc = (await IbnAlSabrahCore.getAll(IbnAlSabrahCore.STORES.ACCOUNTS))
                    .find(a => a.code === '1110');
                
                if (revenueAcc && cashAcc) {
                    await IbnAlSabrahCore.JournalEngine.createEntry({
                        date: new Date().toISOString().slice(0, 10),
                        description: parsed.description,
                        refType: 'revenue',
                        refId: null,
                        lines: [
                            { accountId: cashAcc.id, accountCode: cashAcc.code, accountName: cashAcc.name, debit: parsed.amount, credit: 0 },
                            { accountId: revenueAcc.id, accountCode: revenueAcc.code, accountName: revenueAcc.name, debit: 0, credit: parsed.amount }
                        ]
                    });
                }
            }
            showToast(`✅ تم تسجيل الإيراد: ${parsed.amount} ₪`, 'success');
        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    function executeSaleCommand(parsed) {
        const product = products.find(p => p.name.includes(parsed.product));
        if (product) {
            addToCart(product.id);
            // Update quantity if needed
            const cartItem = cart.find(item => item.id === product.id);
            if (cartItem && parsed.qty > 1) {
                cartItem.qty = parsed.qty;
                renderCart();
            }
            showToast(`✅ تمت إضافة ${parsed.qty} ${product.name} للسلة`, 'success');
        } else {
            showToast(`⚠️ الصنف "${parsed.product}" غير موجود`, 'warn');
        }
    }

    function executePurchaseCommand(parsed) {
        showToast(`⏳ شراء ${parsed.qty} ${parsed.product} (يتطلب ربط بالمورد)`, 'info');
        // This would open purchase modal in full implementation
    }

    // ═════════════════════════════════════════════════════════════════
    // RENDER FUNCTIONS
    // ═════════════════════════════════════════════════════════════════

    function renderCategories() {
        const catNames = {
            'all': 'الكل',
            'مواد غذائية': '🍞 مواد غذائية',
            'مشروبات': '🥤 مشروبات',
            'منظفات': '🧼 منظفات',
            'أدوات منزلية': '🏠 أدوات',
            'عام': '📦 عام'
        };

        els.categoryStrip.innerHTML = categories.map(cat => `
            <span class="cat-chip ${cat === 'all' ? 'active' : ''}" data-cat="${cat}">
                ${catNames[cat] || cat}
            </span>
        `).join('');
    }

    function renderProductsByRows(filterText = '', selectedCat = 'all') {
        const container = els.productsContainer;
        
        let filtered = products;
        
        if (selectedCat !== 'all') {
            filtered = filtered.filter(p => (p.category || 'عام') === selectedCat);
        }
        
        if (filterText) {
            const lower = filterText.toLowerCase();
            filtered = filtered.filter(p => 
                p.name.toLowerCase().includes(lower) || 
                (p.code && p.code.toLowerCase().includes(lower))
            );
        }

        if (filtered.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; padding: 60px 20px; color: var(--text-muted);">
                    <div style="font-size: 48px; margin-bottom: 16px;">🔍</div>
                    <div>لا توجد أصناف مطابقة</div>
                </div>
            `;
            return;
        }

        const grouped = {};
        filtered.forEach(p => {
            const cat = p.category || 'عام';
            if (!grouped[cat]) grouped[cat] = [];
            grouped[cat].push(p);
        });

        container.innerHTML = Object.entries(grouped).map(([category, items]) => `
            <div class="category-row">
                <div class="category-header">
                    <div class="category-title">
                        ${getCategoryIcon(category)} ${category}
                    </div>
                    <div class="category-count">${items.length} صنف</div>
                </div>
                <div class="products-scroll-row">
                    ${items.map(product => renderProductCard(product)).join('')}
                </div>
            </div>
        `).join('');
    }

    function renderProductCard(product) {
        const isLowStock = (product.qty || 0) <= 5 && (product.qty || 0) > 0;
        const isOutOfStock = (product.qty || 0) <= 0;
        
        return `
            <div class="product-card ${isOutOfStock ? 'out-of-stock' : ''}" 
                 data-product-id="${product.id}"
                 ${isOutOfStock ? 'style="opacity: .5;"' : ''}>
                <div class="product-image">
                    ${product.emoji || getProductEmoji(product.name)}
                    ${isLowStock ? '<span class="product-badge low">قليل</span>' : ''}
                    ${isOutOfStock ? '<span class="product-badge">نفذ</span>' : ''}
                </div>
                <div class="product-info">
                    <div class="product-name">${product.name}</div>
                    <div class="product-meta">
                        <span class="product-price">${(product.sellPrice || 0).toFixed(2)} ₪</span>
                        <span class="product-unit">${product.unit || 'وحدة'}</span>
                    </div>
                </div>
                ${!isOutOfStock ? `<button class="add-btn" data-add="${product.id}">+</button>` : ''}
            </div>
        `;
    }

    function renderCart() {
        if (cart.length === 0) {
            els.cartItems.innerHTML = `
                <div class="cart-empty">
                    <div class="cart-empty-icon">🛒</div>
                    <div class="cart-empty-text">السلة فارغة<br>اضغط على أي صنف لإضافته</div>
                </div>
            `;
            els.cartCount.textContent = '0';
            els.cartTotal.textContent = '0.00 ₪';
            return;
        }

        els.cartItems.innerHTML = cart.map((item, index) => `
            <div class="cart-item" data-index="${index}">
                <div class="cart-item-img">${item.emoji || getProductEmoji(item.name)}</div>
                <div class="cart-item-details">
                    <div class="cart-item-name">${item.name}</div>
                    <div class="cart-item-price">${(item.price * item.qty).toFixed(2)} ₪</div>
                </div>
                <div class="cart-item-qty">
                    <button class="qty-btn" data-dec="${index}">−</button>
                    <span class="qty-value">${item.qty}</span>
                    <button class="qty-btn" data-inc="${index}">+</button>
                </div>
                <button class="cart-item-remove" data-remove="${index}">🗑️</button>
            </div>
        `).join('');

        const total = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
        const count = cart.reduce((sum, item) => sum + item.qty, 0);
        
        els.cartCount.textContent = count;
        els.cartTotal.textContent = total.toFixed(2) + ' ₪';
    }

    function renderCustomerSelect() {
        els.paymentCustomer.innerHTML = `
            <option value="">-- عميل نقدي --</option>
            ${customers.map(c => `<option value="${c.id}">${c.name} (${c.code || ''})</option>`).join('')}
        `;
    }

    // ═════════════════════════════════════════════════════════════════
    // CART OPERATIONS
    // ═════════════════════════════════════════════════════════════════

    function addToCart(productId) {
        const product = products.find(p => p.id == productId);
        if (!product) return;
        
        if ((product.qty || 0) <= 0) {
            showToast('❌ الصنف نفذ من المخزون', 'error');
            return;
        }

        const existing = cart.find(item => item.id == productId);
        
        if (existing) {
            if (existing.qty >= (product.qty || 999)) {
                showToast('⚠️ الكمية المتوفرة غير كافية', 'warn');
                return;
            }
            existing.qty++;
        } else {
            cart.push({
                id: product.id,
                name: product.name,
                price: product.sellPrice || 0,
                qty: 1,
                emoji: product.emoji || getProductEmoji(product.name),
                product: product
            });
        }

        renderCart();
        showToast(`✅ تمت إضافة ${product.name}`, 'success');
        
        if (cart.length === 1 && !isDrawerExpanded) {
            toggleDrawer();
        }
    }

    function updateQty(index, delta) {
        const item = cart[index];
        if (!item) return;

        const newQty = item.qty + delta;
        
        if (newQty <= 0) {
            cart.splice(index, 1);
        } else {
            const product = products.find(p => p.id == item.id);
            if (product && newQty > (product.qty || 999)) {
                showToast('⚠️ الكمية المتوفرة غير كافية', 'warn');
                return;
            }
            item.qty = newQty;
        }

        renderCart();
    }

    function removeFromCart(index) {
        cart.splice(index, 1);
        renderCart();
    }

    function clearCart() {
        if (cart.length === 0) return;
        if (!confirm('هل تريد إفراغ السلة؟')) return;
        cart = [];
        renderCart();
        showToast('🗑️ تم إفراغ السلة', 'warn');
    }

    // ═════════════════════════════════════════════════════════════════
    // CHECKOUT & PAYMENT
    // ═════════════════════════════════════════════════════════════════

    function openPayment() {
        if (cart.length === 0) {
            showToast('⚠️ السلة فارغة', 'warn');
            return;
        }

        const total = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
        els.paymentTotal.textContent = total.toFixed(2) + ' ₪';
        els.paidAmount.value = total.toFixed(2);
        calculateChange();
        els.paymentModal.classList.add('active');
    }

    function calculateChange() {
        const total = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
        const paid = parseFloat(els.paidAmount.value) || 0;
        const change = paid - total;
        els.changeAmount.textContent = change.toFixed(2) + ' ₪';
        els.changeAmount.style.color = change >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    async function confirmPayment() {
        const customerId = els.paymentCustomer.value;
        const total = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
        const paid = parseFloat(els.paidAmount.value) || 0;

        if (paid < total) {
            showToast('⚠️ المبلغ المدفوع أقل من الإجمالي', 'warn');
            return;
        }

        try {
            if (typeof IbnAlSabrahCore !== 'undefined') {
                const saleData = {
                    date: new Date().toISOString().slice(0, 10),
                    customerId: customerId || null,
                    items: cart.map(item => ({
                        productId: item.id,
                        qty: item.qty,
                        price: item.price
                    })),
                    paymentMethod: getPaymentMethodName(selectedMethod),
                    costCenterId: 1
                };

                const result = await IbnAlSabrahCore.processSale(saleData);
                console.log('Sale processed:', result);
            }

            showToast(`✅ تم البيع بنجاح! ${total.toFixed(2)} ₪`, 'success');
            
            cart = [];
            renderCart();
            els.paymentModal.classList.remove('active');
            
            await loadProducts();
            renderProductsByRows();

        } catch (err) {
            showToast('❌ ' + err.message, 'error');
        }
    }

    function getPaymentMethodName(method) {
        const map = {
            'cash': 'نقدي',
            'credit': 'آجل',
            'bank-palestine': 'بنك فلسطين',
            'bank-alquds': 'بنك القدس',
            'palpay': 'Pal Pay',
            'jawwal': 'محفظة جوال'
        };
        return map[method] || 'نقدي';
    }

    // ═════════════════════════════════════════════════════════════════
    // UI HELPERS
    // ═════════════════════════════════════════════════════════════════

    function toggleDrawer() {
        isDrawerExpanded = !isDrawerExpanded;
        els.cartDrawer.classList.toggle('expanded', isDrawerExpanded);
    }

    function toggleReports() {
        els.reportsPanel.classList.toggle('active');
    }

    function switchReportTab(tabName) {
        document.querySelectorAll('.report-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.report-section').forEach(s => s.classList.remove('active'));
        
        document.querySelector(`[data-tab="${tabName}"]`)?.classList.add('active');
        document.getElementById(`tab-${tabName}`)?.classList.add('active');
    }

    function showToast(message, type = 'success') {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = message;
        els.toastContainer.appendChild(toast);
        
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(-20px)';
            setTimeout(() => toast.remove(), 300);
        }, 2500);
    }

    function getCategoryIcon(category) {
        const icons = {
            'مواد غذائية': '🍞',
            'مشروبات': '🥤',
            'منظفات': '🧼',
            'أدوات منزلية': '🏠',
            'عام': '📦'
        };
        return icons[category] || '📦';
    }

    function getProductEmoji(name) {
        const map = {
            'طحين': '🌾', 'سكر': '🍬', 'أرز': '🍚', 'زيت': '🫒',
            'حليب': '🥛', 'جبن': '🧀', 'لحوم': '🥩', 'دجاج': '🍗',
            'ماء': '💧', 'عصير': '🧃', 'شاي': '🍵', 'قهوة': '☕',
            'صابون': '🧼', 'منظف': '🧴', 'شامبو': '🧴'
        };
        for (let [key, emoji] of Object.entries(map)) {
            if (name.includes(key)) return emoji;
        }
        return '📦';
    }

    // ═════════════════════════════════════════════════════════════════
    // DEMO DATA
    // ═════════════════════════════════════════════════════════════════

    function getDemoProducts() {
        return [
            { id: 1, code: 'P001', name: 'طحين أبيض', category: 'مواد غذائية', sellPrice: 18.00, buyPrice: 15.00, qty: 50, unit: 'كجم', emoji: '🌾' },
            { id: 2, code: 'P002', name: 'سكر ناعم', category: 'مواد غذائية', sellPrice: 12.00, buyPrice: 10.00, qty: 30, unit: 'كجم', emoji: '🍬' },
            { id: 3, code: 'P003', name: 'أرز مصري', category: 'مواد غذائية', sellPrice: 22.00, buyPrice: 18.00, qty: 25, unit: 'كجم', emoji: '🍚' },
            { id: 4, code: 'P004', name: 'زيت زيتون', category: 'مواد غذائية', sellPrice: 35.00, buyPrice: 28.00, qty: 15, unit: 'لتر', emoji: '🫒' },
            { id: 5, code: 'P005', name: 'حليب طازج', category: 'مشروبات', sellPrice: 8.00, buyPrice: 6.50, qty: 40, unit: 'لتر', emoji: '🥛' },
            { id: 6, code: 'P006', name: 'عصير برتقال', category: 'مشروبات', sellPrice: 12.00, buyPrice: 9.00, qty: 20, unit: 'لتر', emoji: '🧃' },
            { id: 7, code: 'P007', name: 'ماء معدني', category: 'مشروبات', sellPrice: 3.00, buyPrice: 2.00, qty: 100, unit: 'لتر', emoji: '💧' },
            { id: 8, code: 'P008', name: 'قهوة تركية', category: 'مشروبات', sellPrice: 28.00, buyPrice: 22.00, qty: 12, unit: 'كجم', emoji: '☕' },
            { id: 9, code: 'P009', name: 'صابون غسيل', category: 'منظفات', sellPrice: 15.00, buyPrice: 11.00, qty: 8, unit: 'قطعة', emoji: '🧼' },
            { id: 10, code: 'P010', name: 'منظف زجاج', category: 'منظفات', sellPrice: 10.00, buyPrice: 7.50, qty: 18, unit: 'لتر', emoji: '🧴' },
            { id: 11, code: 'P011', name: 'شامبو شعر', category: 'منظفات', sellPrice: 20.00, buyPrice: 15.00, qty: 6, unit: 'قطعة', emoji: '🧴' },
            { id: 12, code: 'P012', name: 'معجون أسنان', category: 'منظفات', sellPrice: 8.00, buyPrice: 5.50, qty: 22, unit: 'قطعة', emoji: '🪥' },
            { id: 13, code: 'P013', name: 'جبن أبيض', category: 'مواد غذائية', sellPrice: 25.00, buyPrice: 20.00, qty: 3, unit: 'كجم', emoji: '🧀' },
            { id: 14, code: 'P014', name: 'زبدة طبيعية', category: 'مواد غذائية', sellPrice: 30.00, buyPrice: 24.00, qty: 10, unit: 'كجم', emoji: '🧈' },
            { id: 15, code: 'P015', name: 'شاي أخضر', category: 'مشروبات', sellPrice: 18.00, buyPrice: 14.00, qty: 14, unit: 'كجم', emoji: '🍵' },
        ];
    }

    function getDemoCustomers() {
        return [
            { id: 1, code: 'C001', name: 'محمد أحمد', phone: '0599000001', balance: 0 },
            { id: 2, code: 'C002', name: 'خالد محمود', phone: '0599000002', balance: 150 },
            { id: 3, code: 'C003', name: 'أحمد علي', phone: '0599000003', balance: -50 },
            { id: 4, code: 'C004', name: 'سامي يوسف', phone: '0599000004', balance: 0 },
        ];
    }

    // ═════════════════════════════════════════════════════════════════
    // EVENT BINDING
    // ═════════════════════════════════════════════════════════════════

    function bindEvents() {
        // Search
        let searchTimeout;
        els.searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                const activeCat = document.querySelector('.cat-chip.active')?.dataset.cat || 'all';
                renderProductsByRows(e.target.value, activeCat);
            }, 200);
        });

        // Category filter
        els.categoryStrip.addEventListener('click', (e) => {
            const chip = e.target.closest('.cat-chip');
            if (!chip) return;
            
            document.querySelectorAll('.cat-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            
            renderProductsByRows(els.searchInput.value, chip.dataset.cat);
        });

        // Product add
        els.productsContainer.addEventListener('click', (e) => {
            const addBtn = e.target.closest('[data-add]');
            if (addBtn) {
                addToCart(addBtn.dataset.add);
                return;
            }
            
            const card = e.target.closest('.product-card');
            if (card && !card.classList.contains('out-of-stock')) {
                addToCart(card.dataset.productId);
            }
        });

        // Cart operations
        els.cartItems.addEventListener('click', (e) => {
            if (e.target.closest('[data-inc]')) {
                updateQty(parseInt(e.target.closest('[data-inc]').dataset.inc), 1);
            } else if (e.target.closest('[data-dec]')) {
                updateQty(parseInt(e.target.closest('[data-dec]').dataset.dec), -1);
            } else if (e.target.closest('[data-remove]')) {
                removeFromCart(parseInt(e.target.closest('[data-remove]').dataset.remove));
            }
        });

        // Drawer toggle
        els.drawerHandle.addEventListener('click', toggleDrawer);

        // Clear cart
        document.getElementById('btnClearCart').addEventListener('click', clearCart);

        // Checkout
        document.getElementById('btnCheckout').addEventListener('click', openPayment);

        // Payment modal
        document.getElementById('btnClosePayment').addEventListener('click', () => {
            els.paymentModal.classList.remove('active');
        });

        els.paymentModal.addEventListener('click', (e) => {
            if (e.target === els.paymentModal) {
                els.paymentModal.classList.remove('active');
            }
        });

        // Payment method selection
        document.querySelectorAll('.pay-method').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.pay-method').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                selectedMethod = btn.dataset.method;
            });
        });

        // Paid amount change
        els.paidAmount.addEventListener('input', calculateChange);

        // Confirm payment
        document.getElementById('btnConfirmPay').addEventListener('click', confirmPayment);

        // Hold button
        document.getElementById('btnHold').addEventListener('click', () => {
            if (cart.length === 0) {
                showToast('⚠️ لا يوجد شيء للتعليق', 'warn');
                return;
            }
            showToast('⏸️ تم تعليق الفاتورة', 'success');
        });

        // OCR buttons
        document.getElementById('btnOCR').addEventListener('click', initOCR);
        document.getElementById('btnCloseOCR').addEventListener('click', () => {
            els.ocrModal.classList.remove('active');
        });
        document.getElementById('btnCamera').addEventListener('click', () => {
            els.ocrFileInput.setAttribute('capture', 'environment');
            els.ocrFileInput.click();
        });
        document.getElementById('btnGallery').addEventListener('click', () => {
            els.ocrFileInput.removeAttribute('capture');
            els.ocrFileInput.click();
        });
        els.ocrFileInput.addEventListener('change', (e) => {
            handleOCRFileSelect(e.target.files[0]);
        });
        els.ocrPreview.addEventListener('click', () => {
            els.ocrFileInput.click();
        });
        document.getElementById('btnScanOCR').addEventListener('click', performOCR);
        document.getElementById('btnApplyOCR').addEventListener('click', applyOCRAmount);

        // Quick Command
        document.getElementById('btnQuickCmd').addEventListener('click', toggleQuickCommand);
        document.getElementById('btnCloseCmd').addEventListener('click', toggleQuickCommand);
        document.getElementById('btnExecuteCmd').addEventListener('click', executeQuickCommand);
        els.quickCommandInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') executeQuickCommand();
            if (e.key === 'Escape') toggleQuickCommand();
        });

        // Reports & Backup
        document.getElementById('btnReports').addEventListener('click', toggleReports);
        document.getElementById('btnCloseReports').addEventListener('click', toggleReports);
        
        document.querySelectorAll('.report-tab').forEach(tab => {
            tab.addEventListener('click', () => switchReportTab(tab.dataset.tab));
        });

        // Report generation buttons
        document.getElementById('btnGenTrialBalance').addEventListener('click', generateTrialBalance);
        document.getElementById('btnGenIncomeStmt').addEventListener('click', generateIncomeStatement);
        document.getElementById('btnGenBalanceSheet').addEventListener('click', generateBalanceSheet);
        document.getElementById('btnGenInventory').addEventListener('click', generateInventoryValuation);
        document.getElementById('btnGenAging').addEventListener('click', generateCustomerAging);

        // Backup buttons
        document.getElementById('btnExportJSON').addEventListener('click', exportBackup);
        document.getElementById('btnImportJSON').addEventListener('click', importBackup);
        document.getElementById('btnShareBackup').addEventListener('click', shareBackup);
        document.getElementById('btnCopyBackup').addEventListener('click', copyBackup);
        document.getElementById('btnCompressBackup').addEventListener('click', compressBackup);
        document.getElementById('btnRebuildIndexes').addEventListener('click', rebuildIndexes);

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            if (e.key === 'F1') {
                e.preventDefault();
                openPayment();
            } else if (e.key === 'F2') {
                e.preventDefault();
                toggleQuickCommand();
            } else if (e.key === 'F3') {
                e.preventDefault();
                initOCR();
            } else if (e.key === 'Escape') {
                els.paymentModal.classList.remove('active');
                els.ocrModal.classList.remove('active');
                els.reportsPanel.classList.remove('active');
                els.quickCommandBar.classList.remove('active');
            }
        });
    }

    // Public API
    return { init };

})();

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    POSController.init();
});
</script>

</body>
</html>
'''

with open('/mnt/agents/output/ibnalsabrah-pos-ui-v4.1.html', 'a', encoding='utf-8') as f:
    f.write(js_part)

print("✅ Complete file written successfully!")

# Get final file size
import os
file_size = os.path.getsize('/mnt/agents/output/ibnalsabrah-pos-ui-v4.1.html')
print(f"📄 Final file size: {file_size:,} bytes ({file_size/1024:.1f} KB)")
