import { nextTick, watch } from 'vue'

import { useBusinessStore } from '@/stores/businessStore'
import { useCashierStore } from '@/stores/cashierStore'
import { useCashStore } from '@/stores/cashStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { usePrinterStore } from '@/stores/printerStore'
import { useReceiptStore } from '@/stores/receiptStore'
import { normalizeReceiptSettings } from '@/services/printer/receiptSettings'
import { useProductStore } from '@/stores/productStore'
import { usePromoStore } from '@/stores/promoStore'
import { useShiftStore } from '@/stores/shiftStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useTaxStore } from '@/stores/taxStore'
import { useVariantStore } from '@/stores/variantStore'
import { useTableStore } from '@/stores/tableStore'
import { usePaymentMethodStore } from '@/stores/paymentMethodStore'
import { useIngredientStore } from '@/stores/ingredientStore'
import { usePriceTierStore } from '@/stores/priceTierStore'

import { DB_VERSION } from './schema'

function cloneValue(value) {
  if (value === undefined) {
    return undefined
  }

  return JSON.parse(JSON.stringify(value))
}

function createPersistenceContexts(pinia) {
  const businessStore = useBusinessStore(pinia)
  const productStore = useProductStore(pinia)
  const customerStore = useCustomerStore(pinia)
  const expenseStore = useExpenseStore(pinia)
  const transactionStore = useTransactionStore(pinia)
  const cashierStore = useCashierStore(pinia)
  const cashStore = useCashStore(pinia)
  const shiftStore = useShiftStore(pinia)
  const printerStore = usePrinterStore(pinia)
  const receiptStore = useReceiptStore(pinia)
  const taxStore = useTaxStore(pinia)
  const promoStore = usePromoStore(pinia)
  const variantStore = useVariantStore(pinia)
  const tableStore = useTableStore(pinia)
  const paymentMethodStore = usePaymentMethodStore(pinia)
  const ingredientStore = useIngredientStore(pinia)
  const priceTierStore = usePriceTierStore(pinia)

  return [
    {
      key: 'receipt',
      store: receiptStore,
      initialState: cloneValue(receiptStore.$state),
      read() { return normalizeReceiptSettings(receiptStore.$state) },
      async load(adapter) {
        const state = await adapter.loadReceiptSettings?.()
        return normalizeReceiptSettings(state)
      },
      async save(adapter, snapshot) { await adapter.saveReceiptSettings?.(snapshot) },
    },
    {
      key: 'business',
      store: businessStore,
      initialState: cloneValue(businessStore.$state),
      read() {
        return {
          name: businessStore.name,
          type: businessStore.type,
          owner: businessStore.owner,
          phone: businessStore.phone,
          outlet: businessStore.outlet,
          mode: businessStore.mode,
        }
      },
      async load(adapter) {
        return adapter.loadBusiness()
      },
      async save(adapter, snapshot) {
        await adapter.saveBusiness(snapshot)
      },
    },
    {
      key: 'tax',
      store: taxStore,
      initialState: cloneValue(taxStore.$state),
      read() {
        return {
          enabled: taxStore.enabled,
          rate: taxStore.rate,
        }
      },
      async load(adapter) {
        return adapter.loadTaxState()
      },
      async save(adapter, snapshot) {
        await adapter.saveTaxState(snapshot)
      },
    },
    {
      key: 'products',
      store: productStore,
      initialState: cloneValue(productStore.$state),
      read() {
        return {
          products: cloneValue(productStore.products),
          categories: cloneValue(productStore.categories),
          stockMovements: cloneValue(productStore.stockMovements),
        }
      },
      async load(adapter) {
        const loaded = await adapter.loadProducts()
        return loaded
          ? {
              ...loaded,
              products: loaded.products.map((product) => ({
                ...product,
                barcode: typeof product.barcode === 'string' ? product.barcode : '',
              })),
            }
          : loaded
      },
      async save(adapter, snapshot) {
        await adapter.saveProducts(snapshot.products, snapshot.categories, snapshot.stockMovements)
      },
    },
    {
      key: 'customers',
      store: customerStore,
      initialState: cloneValue(customerStore.$state),
      read() {
        return {
          customers: cloneValue(customerStore.customers),
        }
      },
      async load(adapter) {
        const customers = await adapter.loadCustomers()
        return { customers }
      },
      async save(adapter, snapshot) {
        await adapter.saveCustomers(snapshot.customers)
      },
    },
    {
      key: 'expenses',
      store: expenseStore,
      initialState: cloneValue(expenseStore.$state),
      read() {
        return {
          expenses: cloneValue(expenseStore.expenses),
        }
      },
      async load(adapter) {
        const expenses = await adapter.loadExpenses()
        return { expenses }
      },
      async save(adapter, snapshot) {
        await adapter.saveExpenses(snapshot.expenses)
      },
    },
    {
      key: 'transactions',
      store: transactionStore,
      initialState: cloneValue(transactionStore.$state),
      read() {
        return {
          items: cloneValue(transactionStore.items),
        }
      },
      async load(adapter) {
        const items = await adapter.loadTransactions()
        return { items }
      },
      async save(adapter, snapshot) {
        await adapter.saveTransactions(snapshot.items)
      },
    },
    {
      key: 'cashier',
      store: cashierStore,
      initialState: cloneValue(cashierStore.$state),
      read() {
        return {
          activeCashier: cloneValue(cashierStore.activeCashier),
        }
      },
      async load(adapter) {
        const activeCashier = await adapter.loadCashierState()
        return activeCashier ? { activeCashier } : null
      },
      async save(adapter, snapshot) {
        await adapter.saveCashierState(snapshot.activeCashier)
      },
    },
    {
      key: 'cash',
      store: cashStore,
      initialState: cloneValue(cashStore.$state),
      read() {
        return {
          entries: cloneValue(cashStore.entries),
        }
      },
      async load(adapter) {
        return adapter.loadCashState()
      },
      async save(adapter, snapshot) {
        await adapter.saveCashState(snapshot)
      },
    },
    {
      key: 'shift',
      store: shiftStore,
      initialState: cloneValue(shiftStore.$state),
      read() {
        return {
          isOpen: shiftStore.isOpen,
          openingBalance: shiftStore.openingBalance,
          openedAt: shiftStore.openedAt,
          id: shiftStore.id,
          shiftNumber: shiftStore.shiftNumber,
          status: shiftStore.status,
          closingBalance: shiftStore.closingBalance,
          closedAt: shiftStore.closedAt,
          notes: shiftStore.notes,
          isCloudAutoShift: Boolean(shiftStore.isCloudAutoShift),
        }
      },
      async load(adapter) {
        return adapter.loadShiftState()
      },
      async save(adapter, snapshot) {
        await adapter.saveShiftState(snapshot)
      },
    },
    {
      // P33: device-local printer configuration only (no socket/connection state,
      // and never part of business backup or cloud sync).
      key: 'printer',
      store: printerStore,
      initialState: cloneValue(printerStore.$state),
      read() {
        return {
          selectedPrinter: cloneValue(printerStore.selectedPrinter),
          paperWidth: printerStore.paperWidth,
        }
      },
      async load(adapter) {
        return adapter.loadPrinterState()
      },
      async save(adapter, snapshot) {
        await adapter.savePrinterState(snapshot)
      },
    },
    {
      key: 'promos',
      store: promoStore,
      initialState: cloneValue(promoStore.$state),
      read() {
        return {
          promos: cloneValue(promoStore.promos),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadPromos === 'function') {
          const promos = await adapter.loadPromos()
          return { promos }
        }
        return { promos: [] }
      },
      async save(adapter, snapshot) {
        if (typeof adapter.savePromos === 'function') {
          await adapter.savePromos(snapshot.promos)
        }
      },
    },
    {
      key: 'variantGroups',
      store: variantStore,
      initialState: cloneValue(variantStore.$state),
      read() {
        return {
          groups: cloneValue(variantStore.groups),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadVariantGroups === 'function') {
          const groups = await adapter.loadVariantGroups()
          return { groups }
        }
        return { groups: [] }
      },
      async save(adapter, snapshot) {
        if (typeof adapter.saveVariantGroups === 'function') {
          await adapter.saveVariantGroups(snapshot.groups)
        }
      },
    },
    {
      key: 'diningTables',
      store: tableStore,
      initialState: cloneValue(tableStore.$state),
      read() {
        return {
          tables: cloneValue(tableStore.tables),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadDiningTables === 'function') {
          const tables = await adapter.loadDiningTables()
          return { tables }
        }
        return { tables: [] }
      },
      async save(adapter, snapshot) {
        if (typeof adapter.saveDiningTables === 'function') {
          await adapter.saveDiningTables(snapshot.tables)
        }
      },
    },
    {
      key: 'paymentMethods',
      store: paymentMethodStore,
      initialState: cloneValue(paymentMethodStore.$state),
      read() {
        return {
          methods: cloneValue(paymentMethodStore.methods),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadPaymentMethods === 'function') {
          const methods = await adapter.loadPaymentMethods()
          if (Array.isArray(methods) && methods.length > 0) {
            return { methods }
          }
        }
        return null
      },
      async save(adapter, snapshot) {
        if (typeof adapter.savePaymentMethods === 'function') {
          await adapter.savePaymentMethods(snapshot.methods)
        }
      },
    },
    {
      key: 'ingredients',
      store: ingredientStore,
      initialState: cloneValue(ingredientStore.$state),
      read() {
        return {
          ingredients: cloneValue(ingredientStore.ingredients),
          recipes: cloneValue(ingredientStore.recipes),
          movements: cloneValue(ingredientStore.movements),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadIngredients === 'function') {
          return await adapter.loadIngredients()
        }
        return { ingredients: [], recipes: {}, movements: [] }
      },
      async save(adapter, snapshot) {
        if (typeof adapter.saveIngredients === 'function') {
          await adapter.saveIngredients(snapshot)
        }
      },
    },
    {
      key: 'priceTiers',
      store: priceTierStore,
      initialState: cloneValue(priceTierStore.$state),
      read() {
        return {
          tiers: cloneValue(priceTierStore.tiers),
        }
      },
      async load(adapter) {
        if (typeof adapter.loadPriceTiers === 'function') {
          const tiers = await adapter.loadPriceTiers()
          return { tiers }
        }
        return { tiers: [] }
      },
      async save(adapter, snapshot) {
        if (typeof adapter.savePriceTiers === 'function') {
          await adapter.savePriceTiers(snapshot.tiers)
        }
      },
    },
  ]
}

export function createPersistenceService({ adapter, pinia }) {
  const contexts = createPersistenceContexts(pinia)
  const stopWatchers = []
  let suppressPersistence = false
  let writeQueue = Promise.resolve()

  function runSerialized(task, label) {
    const run = writeQueue.catch(() => {}).then(task)

    writeQueue = run.catch((error) => {
      console.error(`Persistence write failed for ${label}.`, error)
    })

    return run
  }

  async function seedCurrentState() {
    for (const context of contexts) {
      await context.save(adapter, context.read())
    }

    await adapter.markInitialized()
  }

  async function hydrateState() {
    suppressPersistence = true

    try {
      for (const context of contexts) {
        const loadedState = await context.load(adapter)

        if (!loadedState) {
          continue
        }

        context.store.$patch({
          ...cloneValue(context.initialState),
          ...cloneValue(loadedState),
        })
      }
    } finally {
      suppressPersistence = false
    }
  }

  function registerWatchers() {
    for (const context of contexts) {
      const stop = watch(
        () => context.read(),
        (snapshot) => {
          if (suppressPersistence) {
            return
          }

          const nextSnapshot = cloneValue(snapshot)
          void runSerialized(() => context.save(adapter, nextSnapshot), context.key)
        },
        { deep: true },
      )

      stopWatchers.push(stop)
    }
  }

  return {
    adapter,
    async initialize() {
      await adapter.initialize()

      const schemaVersion = await adapter.getSchemaVersion()

      if (schemaVersion !== DB_VERSION) {
        throw new Error(
          `Unsupported database schema version ${schemaVersion}. Expected ${DB_VERSION}.`,
        )
      }

      const firstRun = !(await adapter.isInitialized())

      if (firstRun) {
        await seedCurrentState()
      } else {
        await hydrateState()
      }

      registerWatchers()

      return {
        firstRun,
        schemaVersion,
      }
    },
    async flush() {
      await nextTick()
      await writeQueue
    },
    async rehydrate() {
      await nextTick()
      await writeQueue
      await hydrateState()
    },
    async close() {
      for (const stop of stopWatchers) {
        stop()
      }

      await nextTick()
      await writeQueue
      await adapter.close()
    },
    runSerialized,
  }
}
