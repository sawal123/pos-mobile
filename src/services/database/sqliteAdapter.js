import {
  APP_META_KEYS,
  APP_STATE_KEYS,
  CREATE_TABLE_STATEMENTS,
  DB_NAME,
  DB_VERSION,
  MIGRATIONS,
  RESERVED_CATEGORY,
} from './schema'
import { applyMigrations } from './migrations'

// Normalize any error shape into a plain string before it is persisted. SQLite
// bind parameters must never receive an Error object.
export function normalizeErrorMessage(error) {
  if (error === null || error === undefined) {
    return ''
  }

  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}

// Split a multi-statement SQL string (statements separated by ";\n") into
// individual statements. The native upgrade runner executes each element with
// a single execSQL call, so each element must be exactly one SQL statement.
function splitSqlStatements(sql) {
  return sql
    .split(';\n')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}

// Build the official @capacitor-community/sqlite upgrade statement list from
// the single source of truth in schema.js. Version 1 is the P8 base schema;
// every MIGRATIONS entry upgrades the native database to its version during
// open(). This gives the complete sequence v0 -> v1 -> v2 for fresh installs
// while existing v1 databases only run the v2 step (data untouched).
function buildUpgradeStatements(targetVersion) {
  const upgrades = []

  if (targetVersion >= 1) {
    upgrades.push({
      toVersion: 1,
      statements: splitSqlStatements(CREATE_TABLE_STATEMENTS),
    })
  }

  for (const [versionKey, sql] of Object.entries(MIGRATIONS)) {
    const toVersion = Number(versionKey)

    if (toVersion > 1 && toVersion <= targetVersion) {
      upgrades.push({
        toVersion,
        statements: splitSqlStatements(sql),
      })
    }
  }

  return upgrades
}

function parseJsonValue(value, fallback) {
  if (value === null || value === undefined) {
    return fallback
  }

  try {
    return JSON.parse(value)
  } catch {
    if (typeof value === 'string') {
      return value
    }
    return fallback
  }
}

export function deserializeTransactionRows(rows) {
  const transactions = []

  for (const row of rows) {
    try {
      transactions.push(JSON.parse(row.payload))
    } catch (error) {
      console.error(`Failed to parse transaction payload for ${row.id}.`, error)
    }
  }

  return transactions
}

export function createSQLiteAdapter({ database = DB_NAME, version = DB_VERSION } = {}) {
  let sqliteConnection = null
  let rawConnection = null
  let dbConnection = null

  // ── Single-writer coordination ─────────────────────────────────────────────
  // @capacitor-community/sqlite allows only ONE transaction per connection, and
  // its `run`/`query`/`execute` helpers default to `transaction = true` (the
  // plugin opens its own BEGIN/COMMIT). Several independent producers drive this
  // adapter — the PersistenceService write queue, the P38 local operation
  // journal, the sync queue, restore and workspace switching — so without a
  // single writer an implicit BEGIN could collide with an explicit transaction
  // and leave the connection with a stale/rolled-back transaction state
  // (`Run: Failed in beginTransactionAlready in transaction`, followed by
  // `CommitTransaction: ... no current transaction`).
  //
  // The mutex below serializes every write and every explicit transaction.
  // Reads never take the lock (so they cannot deadlock a transaction) and never
  // let the plugin manage a transaction.
  let writerTail = Promise.resolve()

  function runExclusive(task) {
    const run = writerTail.then(() => task())
    writerTail = run.then(
      () => {},
      () => {},
    )
    return run
  }

  /**
   * Connection wrapper used OUTSIDE an explicit transaction: reads are direct,
   * writes are serialized with every explicit transaction, and no call ever lets
   * the plugin open an implicit transaction.
   */
  function createGuardedConnection(raw) {
    return {
      query: (statement, values = []) => raw.query(statement, values, false),
      run: (statement, values = []) => runExclusive(() => raw.run(statement, values, false)),
      execute: (statements) => runExclusive(() => raw.execute(statements, false)),
      beginTransaction: () => raw.beginTransaction(),
      commitTransaction: () => raw.commitTransaction(),
      rollbackTransaction: () => raw.rollbackTransaction(),
      isDBOpen: () => raw.isDBOpen(),
      open: () => raw.open(),
      close: () => raw.close(),
    }
  }

  /**
   * Connection wrapper handed to a `withTransaction` callback. The writer lock
   * is already held by the transaction, so these calls go straight to the plugin
   * (acquiring the lock again would deadlock) and never manage a transaction
   * themselves — they are part of the explicit one.
   */
  function createTransactionConnection(raw) {
    return {
      query: (statement, values = []) => raw.query(statement, values, false),
      run: (statement, values = []) => raw.run(statement, values, false),
      execute: (statements) => raw.execute(statements, false),
    }
  }

  async function ensureRawConnection() {
    if (rawConnection) {
      return rawConnection
    }

    const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite')

    if (!sqliteConnection) {
      sqliteConnection = new SQLiteConnection(CapacitorSQLite)
    }

    // Register the official upgrade statements BEFORE createConnection/open so
    // that opening an existing P8 (v1) database upgrades it to v2 natively.
    // Never rely on a custom migration running after the native connection is
    // already open.
    await sqliteConnection.addUpgradeStatement(database, buildUpgradeStatements(version))

    const consistency = await sqliteConnection.checkConnectionsConsistency()
    const existingConnection = await sqliteConnection.isConnection(database, false)

    if (consistency.result && existingConnection.result) {
      rawConnection = await sqliteConnection.retrieveConnection(database, false)
    } else {
      rawConnection = await sqliteConnection.createConnection(
        database,
        false,
        'no-encryption',
        version,
        false,
      )
    }

    const isOpen = await rawConnection.isDBOpen()

    if (!isOpen.result) {
      await rawConnection.open()
    }

    return rawConnection
  }

  async function ensureConnection() {
    const raw = await ensureRawConnection()

    if (!dbConnection) {
      dbConnection = createGuardedConnection(raw)
    }

    return dbConnection
  }

  async function withTransaction(work) {
    return runExclusive(async () => {
      const raw = await ensureRawConnection()
      await raw.beginTransaction()

      try {
        const result = await work(createTransactionConnection(raw))
        await raw.commitTransaction()
        return result
      } catch (error) {
        try {
          await raw.rollbackTransaction()
        } catch (rollbackError) {
          console.error('Failed to rollback SQLite transaction.', rollbackError)
        }

        throw error
      }
    })
  }

  async function readMetaValue(key, fallback = null) {
    const db = await ensureConnection()
    const { values = [] } = await db.query('SELECT value FROM app_meta WHERE key = ? LIMIT 1', [
      key,
    ])

    if (!values.length) {
      return fallback
    }

    return parseJsonValue(values[0].value, fallback)
  }

  async function writeMetaValue(key, value) {
    const db = await ensureConnection()
    await db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', [
      key,
      JSON.stringify(value),
    ])
  }

  async function readAppState(key, fallback = null) {
    const db = await ensureConnection()
    const { values = [] } = await db.query('SELECT value FROM app_state WHERE key = ? LIMIT 1', [
      key,
    ])

    if (!values.length) {
      return fallback
    }

    return parseJsonValue(values[0].value, fallback)
  }

  async function writeAppState(key, value) {
    const db = await ensureConnection()
    await db.run('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)', [
      key,
      JSON.stringify(value),
    ])
  }

  /**
   * Inserts multiple rows in chunks using multi-row INSERT (...), (...)
   * This drastically reduces IPC bridge overhead on mobile devices while
   * staying well below SQLite's variable limit (safe max ~500 params per chunk).
   */
  async function batchInsert(db, insertClause, colsPerRow, rows, maxChunkSize = 50) {
    if (!rows || rows.length === 0) {
      return
    }

    const chunkSize = Math.max(1, Math.min(maxChunkSize, Math.floor(500 / colsPerRow)))
    const singleRowPlaceholders = `(${Array(colsPerRow).fill('?').join(', ')})`

    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize)
      const placeholders = Array(chunk.length).fill(singleRowPlaceholders).join(', ')
      const sql = `${insertClause} VALUES ${placeholders}`
      const params = chunk.flat()
      await db.run(sql, params, false)
    }
  }

  return {
    name: 'sqlite',
    async initialize() {
      const db = await ensureConnection()
      await db.execute('PRAGMA foreign_keys = ON;')
      await db.execute(CREATE_TABLE_STATEMENTS)

      await applyMigrations(
        {
          getVersion: () => this.getSchemaVersion(),
          setVersion: (nextVersion) => this.setSchemaVersion(nextVersion),
          execute: (sql) => db.execute(sql),
        },
        version,
      )

      try {
        await db.run("DELETE FROM sync_queue WHERE entity_type = 'business';")
      } catch {
        // non-blocking
      }
    },
    async getSchemaVersion() {
      const db = await ensureConnection()
      const { values = [] } = await db.query('PRAGMA user_version;')
      return Number(values[0]?.user_version ?? 0)
    },
    async setSchemaVersion(nextVersion) {
      const db = await ensureConnection()
      await db.execute(`PRAGMA user_version = ${Number(nextVersion)};`)
    },
    async isInitialized() {
      return (await readMetaValue(APP_META_KEYS.initialized, false)) === true
    },
    async markInitialized() {
      await writeMetaValue(APP_META_KEYS.initialized, true)
    },
    async loadBusiness() {
      const db = await ensureConnection()
      const { values = [] } = await db.query(
        'SELECT name, type, owner, phone, outlet, mode FROM business WHERE id = 1 LIMIT 1',
      )

      if (!values.length) {
        return null
      }

      return {
        name: values[0].name,
        type: values[0].type,
        owner: values[0].owner,
        phone: values[0].phone,
        outlet: values[0].outlet,
        mode: values[0].mode,
      }
    },
    async saveBusiness(data) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM business', [], false)
        await db.run(
          'INSERT INTO business (id, name, type, owner, phone, outlet, mode) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [1, data.name, data.type, data.owner, data.phone, data.outlet, data.mode],
          false,
        )
      })
    },
    async loadTaxState() {
      return readAppState(APP_STATE_KEYS.tax, null)
    },
    async saveTaxState(state) {
      await writeAppState(APP_STATE_KEYS.tax, state)
    },
    async loadProducts() {
      const db = await ensureConnection()
      const [{ values: categoryRows = [] }, { values: productRows = [] }] = await Promise.all([
        db.query('SELECT name FROM categories ORDER BY name ASC'),
        db.query(
          `SELECT id, name, category, sku, cost, price, promo_price, stock, unit, min_stock,
             kind, pricing_unit, min_quantity, estimated_duration, image_data, is_sellable, is_active, variant_group_ids, barcode
           FROM products ORDER BY rowid ASC`,
        ),
      ])

      const tierPricesByProductId = new Map()
      try {
        const { values: tierPriceRows = [] } = await db.query(
          `SELECT product_sync_id, price_tier_sync_id, price, is_override
           FROM product_price_tiers ORDER BY rowid ASC`,
        )
        for (const row of tierPriceRows) {
          const prodKey = String(row.product_sync_id ?? '')
          if (!prodKey) continue
          const tierId = String(row.price_tier_sync_id ?? '').toLowerCase()
          if (!tierId) continue
          if (!tierPricesByProductId.has(prodKey)) {
            tierPricesByProductId.set(prodKey, [])
          }
          const isOverride = Boolean(row.is_override)
          tierPricesByProductId.get(prodKey).push({
            priceTierSyncId: tierId,
            price_tier_sync_id: tierId,
            price: Number(row.price ?? 0),
            isOverride,
            is_override: isOverride,
          })
        }
      } catch {
        // Table may not exist in legacy test mocks
      }

      return {
        categories: categoryRows.map((row) => row.name),
        products: productRows.map((row) => ({
          id: row.id,
          name: row.name,
          category: row.category,
          sku: row.sku ?? '',
          barcode: row.barcode ?? '',
          cost: Number(row.cost ?? 0),
          price: Number(row.price),
          promoPrice: (row.promo_price !== null && row.promo_price !== undefined && row.promo_price !== '') ? Number(row.promo_price) : null,
          unitPrice: Number(row.price),
          stock: Number(row.stock),
          unit: row.unit ?? 'pcs',
          minStock: Number(row.min_stock ?? 0),
          kind: row.kind ?? 'product',
          pricingUnit: row.pricing_unit ?? 'pcs',
          minQuantity: Number(row.min_quantity ?? 0),
          estimatedDuration: row.estimated_duration ?? '',
          imageData: row.image_data ?? '',
          isSellable: row.is_sellable === undefined ? true : Boolean(row.is_sellable),
          isActive: Boolean(row.is_active),
          variantGroupIds: parseJsonValue(row.variant_group_ids, []),
          tierPrices: tierPricesByProductId.get(String(row.id)) ?? [],
        })),
        stockMovements: await readAppState(APP_STATE_KEYS.stockMovements, []),
      }
    },
    async saveProducts(products, categories, stockMovements) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM products', [], false)
        await db.run('DELETE FROM categories', [], false)

        const validCategories = (categories || []).filter((category) => String(category) !== RESERVED_CATEGORY)
        if (validCategories.length > 0) {
          await batchInsert(
            db,
            'INSERT INTO categories (name)',
            1,
            validCategories.map((category) => [category]),
            100,
          )
        }

        if (products && products.length > 0) {
          const productRows = products.map((product) => [
            String(product.id),
            product.name,
            product.category,
            product.sku ?? '',
            Number(product.cost ?? 0),
            Number(product.price),
            (product.promoPrice !== null && product.promoPrice !== undefined && product.promoPrice !== '') ? Number(product.promoPrice) : null,
            Number(product.stock),
            product.unit ?? 'pcs',
            Number(product.minStock ?? 0),
            product.kind ?? 'product',
            product.pricingUnit ?? 'pcs',
            Number(product.minQuantity ?? 0),
            product.estimatedDuration ?? '',
            product.imageData ?? '',
            product.isSellable === undefined ? 1 : (product.isSellable ? 1 : 0),
            product.isActive ? 1 : 0,
            Array.isArray(product.variantGroupIds)
              ? JSON.stringify(product.variantGroupIds)
              : (typeof product.variantGroupIds === 'string' ? product.variantGroupIds : '[]'),
            product.barcode ?? '',
          ])

          await batchInsert(
            db,
            `INSERT INTO products
              (id, name, category, sku, cost, price, promo_price, stock, unit, min_stock,
               kind, pricing_unit, min_quantity, estimated_duration, image_data, is_sellable, is_active, variant_group_ids, barcode)`,
            19,
            productRows,
            25,
          )
        }

        try {
          await db.run('DELETE FROM product_price_tiers', [], false)
          const tierPriceRows = []
          for (const product of products || []) {
            const rawTierPrices = Array.isArray(product.tierPrices)
              ? product.tierPrices
              : Array.isArray(product.tier_prices)
                ? product.tier_prices
                : []
            for (const tp of rawTierPrices) {
              const tierId = String(tp?.priceTierSyncId ?? tp?.price_tier_sync_id ?? '').trim().toLowerCase()
              if (!tierId) continue
              const priceNum = Number(tp?.price)
              if (!Number.isFinite(priceNum) || priceNum < 0) continue
              tierPriceRows.push([
                String(product.id),
                tierId,
                Math.round(priceNum),
                (tp.isOverride ?? tp.is_override) ? 1 : 0,
              ])
            }
          }
          if (tierPriceRows.length > 0) {
            await batchInsert(
              db,
              'INSERT OR REPLACE INTO product_price_tiers (product_sync_id, price_tier_sync_id, price, is_override)',
              4,
              tierPriceRows,
              50,
            )
          }
        } catch {
          // Table may not exist in legacy test mocks
        }

        if (stockMovements !== undefined) {
          await db.run(
            'INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)',
            [APP_STATE_KEYS.stockMovements, JSON.stringify(stockMovements)],
            false,
          )
        }
      })
    },
    async loadCustomers() {
      const db = await ensureConnection()
      const { values = [] } = await db.query(
        'SELECT id, name, phone, email FROM customers ORDER BY rowid ASC',
      )

      return values.map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
      }))
    },
    async saveCustomers(customers) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM customers', [], false)

        if (customers && customers.length > 0) {
          const customerRows = customers.map((customer) => [
            String(customer.id),
            customer.name,
            customer.phone,
            customer.email,
          ])
          await batchInsert(
            db,
            'INSERT INTO customers (id, name, phone, email)',
            4,
            customerRows,
            50,
          )
        }
      })
    },
    async loadPromos() {
      const db = await ensureConnection()
      const { values: rows = [] } = await db.query(
        `SELECT id, name, code, discount_type, discount_value, scope, min_purchase, max_discount,
                weekdays, starts_at, ends_at, start_time, end_time, usage_limit_total,
                usage_limit_per_customer, is_stackable, status, sync_id, sync_version, targets, updated_at
         FROM promos ORDER BY rowid ASC`,
      )

      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code ?? null,
        discountType: row.discount_type,
        discountValue: Number(row.discount_value ?? 0),
        scope: row.scope ?? 'all',
        minPurchase: Number(row.min_purchase ?? 0),
        maxDiscount: row.max_discount !== null && row.max_discount !== undefined ? Number(row.max_discount) : null,
        weekdays: parseJsonValue(row.weekdays, null),
        startsAt: row.starts_at ?? null,
        endsAt: row.ends_at ?? null,
        startTime: row.start_time ?? null,
        endTime: row.end_time ?? null,
        usageLimitTotal: row.usage_limit_total !== null && row.usage_limit_total !== undefined ? Number(row.usage_limit_total) : null,
        usageLimitPerCustomer: row.usage_limit_per_customer !== null && row.usage_limit_per_customer !== undefined ? Number(row.usage_limit_per_customer) : null,
        isStackable: Boolean(row.is_stackable),
        status: row.status ?? 'active',
        syncId: row.sync_id ?? row.id,
        syncVersion: Number(row.sync_version ?? 1),
        targets: parseJsonValue(row.targets, []),
        updatedAt: row.updated_at ?? new Date().toISOString(),
      }))
    },
    async savePromos(promos = []) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM promos', [], false)

        if (promos && promos.length > 0) {
          const promoRows = promos.map((promo) => [
            String(promo.id ?? promo.syncId),
            promo.name,
            promo.code ?? null,
            promo.discountType ?? promo.discount_type,
            Number(promo.discountValue ?? promo.discount_value ?? 0),
            promo.scope ?? 'all',
            Number(promo.minPurchase ?? promo.min_purchase ?? 0),
            promo.maxDiscount !== undefined && promo.maxDiscount !== null ? Number(promo.maxDiscount) : (promo.max_discount !== undefined && promo.max_discount !== null ? Number(promo.max_discount) : null),
            Array.isArray(promo.weekdays) ? JSON.stringify(promo.weekdays) : (typeof promo.weekdays === 'string' ? promo.weekdays : null),
            promo.startsAt ?? promo.starts_at ?? null,
            promo.endsAt ?? promo.ends_at ?? null,
            promo.startTime ?? promo.start_time ?? null,
            promo.endTime ?? promo.end_time ?? null,
            promo.usageLimitTotal !== undefined && promo.usageLimitTotal !== null ? Number(promo.usageLimitTotal) : (promo.usage_limit_total !== undefined && promo.usage_limit_total !== null ? Number(promo.usage_limit_total) : null),
            promo.usageLimitPerCustomer !== undefined && promo.usageLimitPerCustomer !== null ? Number(promo.usageLimitPerCustomer) : (promo.usage_limit_per_customer !== undefined && promo.usage_limit_per_customer !== null ? Number(promo.usage_limit_per_customer) : null),
            promo.isStackable || promo.is_stackable ? 1 : 0,
            promo.status ?? 'active',
            String(promo.syncId ?? promo.sync_id ?? promo.id),
            Number(promo.syncVersion ?? promo.sync_version ?? 1),
            Array.isArray(promo.targets) ? JSON.stringify(promo.targets) : (typeof promo.targets === 'string' ? promo.targets : '[]'),
            promo.updatedAt ?? promo.updated_at ?? new Date().toISOString(),
          ])

          await batchInsert(
            db,
            `INSERT INTO promos
              (id, name, code, discount_type, discount_value, scope, min_purchase, max_discount,
               weekdays, starts_at, ends_at, start_time, end_time, usage_limit_total,
               usage_limit_per_customer, is_stackable, status, sync_id, sync_version, targets, updated_at)`,
            21,
            promoRows,
            20,
          )
        }
      })
    },
    async loadVariantGroups() {
      const db = await ensureConnection()
      const { values: rows = [] } = await db.query(
        `SELECT id, sync_id, name, selection_type, is_required, min_selection,
                max_selection, sort_order, status, sync_version, options, updated_at
         FROM variant_groups ORDER BY sort_order ASC, rowid ASC`,
      )

      return rows.map((row) => ({
        id: row.id,
        syncId: row.sync_id ?? row.id,
        name: row.name,
        selectionType: row.selection_type ?? 'single',
        isRequired: Boolean(row.is_required),
        minSelection: Number(row.min_selection ?? 1),
        maxSelection: row.max_selection !== null && row.max_selection !== undefined ? Number(row.max_selection) : null,
        sortOrder: Number(row.sort_order ?? 0),
        status: row.status ?? 'active',
        syncVersion: Number(row.sync_version ?? 1),
        options: parseJsonValue(row.options, []),
        updatedAt: row.updated_at ?? new Date().toISOString(),
      }))
    },
    async saveVariantGroups(groups = []) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM variant_groups', [], false)

        if (groups && groups.length > 0) {
          const groupRows = groups.map((group) => [
            String(group.id ?? group.syncId),
            String(group.syncId ?? group.sync_id ?? group.id),
            group.name,
            group.selectionType ?? group.selection_type ?? 'single',
            group.isRequired !== undefined ? (group.isRequired ? 1 : 0) : (group.is_required ? 1 : 0),
            Number(group.minSelection ?? group.min_selection ?? 1),
            group.maxSelection !== undefined && group.maxSelection !== null ? Number(group.maxSelection) : (group.max_selection !== undefined && group.max_selection !== null ? Number(group.max_selection) : null),
            Number(group.sortOrder ?? group.sort_order ?? 0),
            group.status ?? 'active',
            Number(group.syncVersion ?? group.sync_version ?? 1),
            Array.isArray(group.options) ? JSON.stringify(group.options) : (typeof group.options === 'string' ? group.options : '[]'),
            group.updatedAt ?? group.updated_at ?? new Date().toISOString(),
          ])

          await batchInsert(
            db,
            `INSERT INTO variant_groups
              (id, sync_id, name, selection_type, is_required, min_selection,
               max_selection, sort_order, status, sync_version, options, updated_at)`,
            12,
            groupRows,
            25,
          )
        }
      })
    },
    async loadDiningTables() {
      const db = await ensureConnection()
      try {
        const { values: rows = [] } = await db.query(
          `SELECT id, outlet_id, name, capacity, status, sort_order, updated_at
           FROM dining_tables ORDER BY sort_order ASC, rowid ASC`,
        )

        return rows.map((row) => ({
          id: row.id,
          outletId: row.outlet_id,
          outlet_id: row.outlet_id,
          name: row.name,
          capacity: Number(row.capacity ?? 4),
          status: row.status ?? 'available',
          sortOrder: Number(row.sort_order ?? 0),
          sort_order: Number(row.sort_order ?? 0),
          updatedAt: row.updated_at ?? new Date().toISOString(),
          updated_at: row.updated_at ?? new Date().toISOString(),
        }))
      } catch {
        return []
      }
    },
    async saveDiningTables(tables = []) {
      await withTransaction(async (db) => {
        try {
          await db.run('DELETE FROM dining_tables', [], false)

          if (tables && tables.length > 0) {
            const tableRows = tables.map((table) => [
              String(table.id),
              table.outlet_id ?? table.outletId ?? null,
              table.name,
              Number(table.capacity ?? 4),
              table.status ?? 'available',
              Number(table.sort_order ?? table.sortOrder ?? 0),
              table.updated_at ?? table.updatedAt ?? new Date().toISOString(),
            ])

            await batchInsert(
              db,
              `INSERT OR REPLACE INTO dining_tables
                (id, outlet_id, name, capacity, status, sort_order, updated_at)`,
              7,
              tableRows,
              50,
            )
          }
        } catch (e) {
          console.error('Failed to save dining tables', e)
        }
      })
    },
    async loadPriceTiers() {
      const db = await ensureConnection()
      try {
        const { values: rows = [] } = await db.query(
          `SELECT sync_id, sync_version, name, code, markup_type, markup_value,
                  rounding_unit, is_active, sort_order, status
           FROM price_tiers ORDER BY sort_order ASC, rowid ASC`,
        )

        return rows.map((row) => {
          const syncId = String(row.sync_id).toLowerCase()
          const isActive = Boolean(row.is_active)
          const markupType = row.markup_type ?? 'none'
          const markupValue = Number(row.markup_value ?? 0)
          const roundingUnit = Number(row.rounding_unit ?? 0)
          const sortOrder = Number(row.sort_order ?? 0)
          return {
            id: syncId,
            syncId,
            sync_id: syncId,
            syncVersion: Number(row.sync_version ?? 1),
            name: row.name,
            code: row.code ?? null,
            markupType,
            markup_type: markupType,
            markupValue,
            markup_value: markupValue,
            roundingUnit,
            rounding_unit: roundingUnit,
            isActive,
            is_active: isActive,
            sortOrder,
            sort_order: sortOrder,
            status: row.status ?? 'active',
          }
        })
      } catch {
        return []
      }
    },
    async savePriceTiers(tiers = []) {
      await withTransaction(async (db) => {
        try {
          await db.run('DELETE FROM price_tiers', [], false)

          if (tiers && tiers.length > 0) {
            const tierRows = tiers.map((tier) => [
              String(tier.syncId ?? tier.sync_id ?? tier.id).toLowerCase(),
              Number(tier.syncVersion ?? tier.sync_version ?? 1),
              String(tier.name ?? '').trim(),
              tier.code ?? null,
              String(tier.markupType ?? tier.markup_type ?? 'none'),
              Number(tier.markupValue ?? tier.markup_value ?? 0),
              Number(tier.roundingUnit ?? tier.rounding_unit ?? 0),
              (tier.isActive ?? tier.is_active ?? true) ? 1 : 0,
              Number(tier.sortOrder ?? tier.sort_order ?? 0),
              String(tier.status ?? 'active'),
            ])

            await batchInsert(
              db,
              `INSERT OR REPLACE INTO price_tiers
                (sync_id, sync_version, name, code, markup_type, markup_value,
                 rounding_unit, is_active, sort_order, status)`,
              10,
              tierRows,
              50,
            )
          }
        } catch (e) {
          console.error('Failed to save price tiers', e)
        }
      })
    },
    async loadPaymentMethods() {
      const db = await ensureConnection()
      try {
        const { values: rows = [] } = await db.query(
          `SELECT id, name, code, category, is_cash, sort_order, description, enabled_outlet_ids, updated_at
           FROM payment_methods ORDER BY sort_order ASC, rowid ASC`,
        )

        return rows.map((row) => ({
          id: row.id,
          name: row.name,
          label: row.name,
          code: row.code,
          category: row.category,
          type: row.category,
          is_cash: Boolean(row.is_cash),
          isCash: Boolean(row.is_cash),
          sort_order: Number(row.sort_order ?? 0),
          sortOrder: Number(row.sort_order ?? 0),
          description: row.description || '',
          enabled_outlet_ids: (() => {
            try {
              const parsed = JSON.parse(row.enabled_outlet_ids || '[]')
              return Array.isArray(parsed) ? parsed : []
            } catch {
              return []
            }
          })(),
          updated_at: row.updated_at || null,
        }))
      } catch {
        return []
      }
    },
    async savePaymentMethods(methods = []) {
      await withTransaction(async (db) => {
        try {
          await db.run('DELETE FROM payment_methods', [], false)

          if (methods && methods.length > 0) {
            const methodRows = methods.map((method) => [
              String(method.id ?? method.code),
              method.name || method.label || '',
              String(method.code || method.id || '').toLowerCase(),
              method.category || method.type || 'other',
              (method.is_cash ?? method.isCash) ? 1 : 0,
              Number(method.sort_order ?? method.sortOrder ?? 0),
              method.description || '',
              Array.isArray(method.enabled_outlet_ids)
                ? JSON.stringify(method.enabled_outlet_ids)
                : (typeof method.enabled_outlet_ids === 'string' ? method.enabled_outlet_ids : '[]'),
              method.updated_at ?? method.updatedAt ?? new Date().toISOString(),
            ])

            await batchInsert(
              db,
              `INSERT OR REPLACE INTO payment_methods
                (id, name, code, category, is_cash, sort_order, description, enabled_outlet_ids, updated_at)`,
              9,
              methodRows,
              50,
            )
          }
        } catch (e) {
          console.error('Failed to save payment methods', e)
        }
      })
    },
    async loadExpenses() {
      const db = await ensureConnection()
      const { values = [] } = await db.query(
        'SELECT id, title, category, amount, note, created_at FROM expenses ORDER BY rowid ASC',
      )

      return values.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        amount: Number(row.amount),
        note: row.note,
        createdAt: row.created_at,
      }))
    },
    async saveExpenses(expenses) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM expenses', [], false)

        if (expenses && expenses.length > 0) {
          const expenseRows = expenses.map((expense) => [
            String(expense.id),
            expense.title,
            expense.category,
            Number(expense.amount),
            expense.note,
            expense.createdAt,
          ])

          await batchInsert(
            db,
            'INSERT INTO expenses (id, title, category, amount, note, created_at)',
            6,
            expenseRows,
            50,
          )
        }
      })
    },
    async loadTransactions() {
      const db = await ensureConnection()
      const { values = [] } = await db.query(
        'SELECT id, payload, created_at FROM transactions ORDER BY rowid ASC',
      )

      return deserializeTransactionRows(values)
    },
    async saveTransactions(transactions) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM transactions', [], false)

        if (transactions && transactions.length > 0) {
          const transactionRows = transactions.map((transaction) => [
            String(transaction.id),
            JSON.stringify(transaction),
            String(transaction.createdAt ?? '') || new Date().toISOString(),
          ])

          await batchInsert(
            db,
            'INSERT INTO transactions (id, payload, created_at)',
            3,
            transactionRows,
            50,
          )
        }
      })
    },
    async loadCashierState() {
      return readAppState(APP_STATE_KEYS.cashier, null)
    },
    async saveCashierState(state) {
      await writeAppState(APP_STATE_KEYS.cashier, state)
    },
    async loadCashState() {
      return readAppState(APP_STATE_KEYS.cash, null)
    },
    async saveCashState(state) {
      await writeAppState(APP_STATE_KEYS.cash, state)
    },
    async loadShiftState() {
      return readAppState(APP_STATE_KEYS.shift, null)
    },
    async saveShiftState(state) {
      await writeAppState(APP_STATE_KEYS.shift, state)
    },
    // P33: device-local Bluetooth printer selection (not business data)
    async loadPrinterState() {
      return readAppState(APP_STATE_KEYS.printer, null)
    },
    async loadReceiptSettings() {
      return readAppState(APP_STATE_KEYS.receipt, null)
    },
    async saveReceiptSettings(state) {
      await writeAppState(APP_STATE_KEYS.receipt, state)
    },
    async savePrinterState(state) {
      await writeAppState(APP_STATE_KEYS.printer, state)
    },
    async loadIngredients() {
      return readAppState(APP_STATE_KEYS.ingredients, { ingredients: [], recipes: {}, movements: [] })
    },
    async saveIngredients(data) {
      await writeAppState(APP_STATE_KEYS.ingredients, data)
    },
    async upsertSyncQueueItem(entry) {
      const db = await ensureConnection()

      // Single-statement upsert. On conflict the latest mutation wins while
      // created_at and id (first-queued identity) are preserved and retry
      // metadata is reset for the new payload.
      await db.run(
        `INSERT INTO sync_queue
           (id, entity_type, entity_id, operation, payload, created_at, updated_at, attempt_count, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           operation = excluded.operation,
           payload = excluded.payload,
           updated_at = excluded.updated_at,
           attempt_count = 0,
           last_error = NULL`,
        [
          entry.id,
          entry.entityType,
          entry.entityId,
          entry.operation,
          entry.payload === null || entry.payload === undefined
            ? null
            : JSON.stringify(entry.payload),
          entry.createdAt,
          entry.updatedAt,
        ],
      )
    },
    async upsertSyncQueueItems(entries) {
      if (!Array.isArray(entries) || entries.length === 0) {
        return
      }

      await withTransaction(async (db) => {
        for (const entry of entries) {
          await db.run(
            `INSERT INTO sync_queue
               (id, entity_type, entity_id, operation, payload, created_at, updated_at, attempt_count, last_error)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL)
             ON CONFLICT(entity_type, entity_id) DO UPDATE SET
               operation = excluded.operation,
               payload = excluded.payload,
               updated_at = excluded.updated_at,
               attempt_count = 0,
               last_error = NULL`,
            [
              entry.id,
              entry.entityType,
              entry.entityId,
              entry.operation,
              entry.payload === null || entry.payload === undefined
                ? null
                : JSON.stringify(entry.payload),
              entry.createdAt,
              entry.updatedAt,
            ],
            false,
          )
        }
      })
    },
    async listSyncQueueItems({ limit = 100 } = {}) {
      const db = await ensureConnection()
      const { values = [] } = await db.query(
        `SELECT id, entity_type, entity_id, operation, payload, created_at, updated_at, attempt_count, last_error
         FROM sync_queue
         ORDER BY created_at ASC, rowid ASC
         LIMIT ?`,
        [Number(limit)],
      )

      return values.map((row) => ({
        id: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        operation: row.operation,
        payload: row.payload === null || row.payload === undefined ? null : JSON.parse(row.payload),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        attemptCount: Number(row.attempt_count),
        lastError: row.last_error,
      }))
    },
    async countSyncQueueItems() {
      const db = await ensureConnection()
      const { values = [] } = await db.query("SELECT COUNT(*) AS total FROM sync_queue")
      return Number(values[0]?.total ?? 0)
    },
    async markSyncQueueItemFailed(id, error) {
      const db = await ensureConnection()
      await db.run(
        'UPDATE sync_queue SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?',
        [normalizeErrorMessage(error), id],
      )
    },
    async deleteSyncQueueItem(id) {
      const db = await ensureConnection()
      await db.run('DELETE FROM sync_queue WHERE id = ?', [id])
    },
    async deleteSyncQueueItemIfUnchanged(snapshot) {
      if (!snapshot || !snapshot.id) return { changes: 0 }
      const db = await ensureConnection()
      const payloadStr =
        snapshot.payload === null || snapshot.payload === undefined
          ? null
          : JSON.stringify(snapshot.payload)

      const result = await db.run(
        `DELETE FROM sync_queue
         WHERE id = ?
           AND updated_at = ?
           AND operation = ?
           AND ((payload IS NULL AND ? IS NULL) OR payload = ?)`,
        [snapshot.id, snapshot.updatedAt, snapshot.operation, payloadStr, payloadStr],
      )

      const count = result?.changes?.changes ?? 0
      return { changes: Number(count) }
    },
    async markSyncQueueItemFailedIfUnchanged(snapshot, error) {
      if (!snapshot || !snapshot.id) return { changes: 0 }
      const db = await ensureConnection()
      const payloadStr =
        snapshot.payload === null || snapshot.payload === undefined
          ? null
          : JSON.stringify(snapshot.payload)

      const result = await db.run(
        `UPDATE sync_queue
         SET attempt_count = attempt_count + 1,
             last_error = ?
         WHERE id = ?
           AND updated_at = ?
           AND operation = ?
           AND ((payload IS NULL AND ? IS NULL) OR payload = ?)`,
        [
          normalizeErrorMessage(error),
          snapshot.id,
          snapshot.updatedAt,
          snapshot.operation,
          payloadStr,
          payloadStr,
        ],
      )

      const count = result?.changes?.changes ?? 0
      return { changes: Number(count) }
    },
    // P10: device identifier (stable, non-sensitive, survives logout)
    async loadDeviceIdentifier() {
      return readMetaValue('device_identifier', null)
    },
    async saveDeviceIdentifier(id) {
      await writeMetaValue('device_identifier', id)
    },
    // P10: non-sensitive cloud session context (user, business, outlet, etc.)
    async loadCloudContext() {
      return readMetaValue('cloud_context', null)
    },
    async saveCloudContext(ctx) {
      await writeMetaValue('cloud_context', ctx)
    },
    async clearCloudContext() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'cloud_context'", [])
    },
    // Workspace isolation: registry of local/Cloud workspaces + their durable
    // snapshots. Stored in the generic app_meta key/value table so no schema
    // migration is required and existing databases keep working untouched.
    async loadWorkspaceRegistry() {
      return readMetaValue('workspace_registry_v1', null)
    },
    async saveWorkspaceRegistry(registry) {
      await writeMetaValue('workspace_registry_v1', registry)
    },
    async loadWorkspaceSnapshot(workspaceId) {
      return readMetaValue(`workspace_snapshot_v1:${String(workspaceId)}`, null)
    },
    async saveWorkspaceSnapshot(workspaceId, snapshot) {
      await writeMetaValue(`workspace_snapshot_v1:${String(workspaceId)}`, snapshot)
    },
    async deleteWorkspaceSnapshot(workspaceId) {
      const db = await ensureConnection()
      await db.run('DELETE FROM app_meta WHERE key = ?', [
        `workspace_snapshot_v1:${String(workspaceId)}`,
      ])
    },
    // Durable workspace-switch journal. Written before the singleton tables are
    // touched and cleared only after the registry commit, so an interrupted
    // switch is always detectable and recoverable on the next start.
    async loadWorkspaceSwitchJournal() {
      return readMetaValue('workspace_switch_journal_v1', null)
    },
    async saveWorkspaceSwitchJournal(journal) {
      await writeMetaValue('workspace_switch_journal_v1', journal)
    },
    async clearWorkspaceSwitchJournal() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'workspace_switch_journal_v1'", [])
    },
    // Cloud-first initialization journal (crash-safe recovery)
    async loadCloudInitializationJournal() {
      return readMetaValue('cloud_initialization_journal_v1', null)
    },
    async saveCloudInitializationJournal(journal) {
      await writeMetaValue('cloud_initialization_journal_v1', journal)
    },
    async clearCloudInitializationJournal() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'cloud_initialization_journal_v1'", [])
    },
    async replaceSyncQueueItems(entries) {
      await withTransaction(async (db) => {
        await db.run('DELETE FROM sync_queue', [], false)

        for (const entry of Array.isArray(entries) ? entries : []) {
          await db.run(
            `INSERT INTO sync_queue
               (id, entity_type, entity_id, operation, payload, created_at, updated_at, attempt_count, last_error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              entry.id,
              entry.entityType,
              entry.entityId,
              entry.operation,
              entry.payload === null || entry.payload === undefined
                ? null
                : JSON.stringify(entry.payload),
              entry.createdAt,
              entry.updatedAt,
              Number(entry.attemptCount ?? 0),
              entry.lastError ?? null,
            ],
            false,
          )
        }
      })
    },
    // PREM-M04: non-sensitive pending subscription payment (recovery only).
    async loadPendingSubscriptionPayment() {
      return readMetaValue('premium_pending_payment', null)
    },
    async savePendingSubscriptionPayment(payment) {
      await writeMetaValue('premium_pending_payment', payment)
    },
    async clearPendingSubscriptionPayment() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'premium_pending_payment'", [])
    },
    // P11: sync identity map (stable, durable, non-sensitive, survives logout)
    async loadSyncIdentityMap() {
      return readMetaValue('sync_identity_map', null)
    },
    async saveSyncIdentityMap(map) {
      await writeMetaValue('sync_identity_map', map)
    },
    // P12: sync push business binding (stable, durable, survives logout)
    async loadSyncPushBinding() {
      return readMetaValue('sync_push_binding_v1', null)
    },
    async saveSyncPushBinding(binding) {
      await writeMetaValue('sync_push_binding_v1', binding)
    },
    // P12: sync push in-flight request envelope (durable, survives restart)
    async loadSyncPushInflight() {
      return readMetaValue('sync_push_inflight_v1', null)
    },
    async saveSyncPushInflight(envelope) {
      await writeMetaValue('sync_push_inflight_v1', envelope)
    },
    async clearSyncPushInflight() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'sync_push_inflight_v1'", [])
    },
    // P13: sync pull context binding (durable, survives restart & logout)
    async loadSyncPullBinding() {
      return readMetaValue('sync_pull_binding_v1', null)
    },
    async saveSyncPullBinding(binding) {
      await writeMetaValue('sync_pull_binding_v1', binding)
    },
    // P13: sync pull state/cursor (durable, survives restart & logout)
    async loadSyncPullState() {
      return readMetaValue('sync_pull_state_v1', null)
    },
    async saveSyncPullState(pullState) {
      await writeMetaValue('sync_pull_state_v1', pullState)
    },
    // P13: sync server versions metadata (durable, survives restart & logout)
    async loadSyncServerVersions() {
      return readMetaValue('sync_server_versions_v1', null)
    },
    async saveSyncServerVersions(versions) {
      await writeMetaValue('sync_server_versions_v1', versions)
    },
    // P14: sync bootstrap state (durable, survives restart & logout)
    async loadSyncBootstrapState() {
      return readMetaValue('sync_bootstrap_state_v1', null)
    },
    async saveSyncBootstrapState(state) {
      await writeMetaValue('sync_bootstrap_state_v1', state)
    },
    // P15: sync conflicts (durable, survives restart & logout)
    async loadSyncConflicts() {
      return readMetaValue('sync_conflicts_v1', null)
    },
    async saveSyncConflicts(conflictsState) {
      await writeMetaValue('sync_conflicts_v1', conflictsState)
    },
    async clearSyncConflicts() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'sync_conflicts_v1'", [])
    },
    // P19: sync activity log (durable local audit trail, max 100 entries, survives logout)
    async loadSyncActivityLog() {
      return readMetaValue('sync_activity_log_v1', null)
    },
    async saveSyncActivityLog(logState) {
      await writeMetaValue('sync_activity_log_v1', logState)
    },
    async clearSyncActivityLog() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'sync_activity_log_v1'", [])
    },
    // P20: sync auto settings (local device, context bound, default off)
    async loadSyncAutoSettings() {
      return readMetaValue('sync_auto_settings_v1', null)
    },
    async saveSyncAutoSettings(settings) {
      await writeMetaValue('sync_auto_settings_v1', settings)
    },
    async clearSyncAutoSettings() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'sync_auto_settings_v1'", [])
    },
    // P38: durable local operation journal. Written before the first
    // irreversible local mutation and cleared only after every domain store
    // and the outbox are durable, so a crash mid-operation is always
    // detectable and idempotently recoverable on the next start.
    async loadLocalOperationJournal() {
      return readMetaValue('local_operation_journal_v1', null)
    },
    async saveLocalOperationJournal(journal) {
      await writeMetaValue('local_operation_journal_v1', journal)
    },
    // PREM-M06B2: restore safety journal. It is separate from the P38 local
    // operation journal because destructive restore has a different lifecycle.
    async loadRestoreJournal() {
      return readMetaValue('restore_journal_v1', null)
    },
    async saveRestoreJournal(journal) {
      await writeMetaValue('restore_journal_v1', journal)
    },
    async clearRestoreJournal() {
      const db = await ensureConnection()
      await db.run("DELETE FROM app_meta WHERE key = 'restore_journal_v1'", [])
    },
    async applyRestoreSnapshotAtomic({ snapshot, hooks = null }) {
      return await withTransaction(async (db) => {
        await db.run('DELETE FROM business', [], false)
        await db.run(
          'INSERT INTO business (id, name, type, owner, phone, outlet, mode) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            1,
            snapshot.business.name,
            snapshot.business.type,
            snapshot.business.owner,
            snapshot.business.phone,
            snapshot.business.outlet,
            snapshot.business.mode,
          ],
          false,
        )

        await db.run('DELETE FROM products', [], false)
        await db.run('DELETE FROM categories', [], false)

        for (const category of snapshot.categories) {
          if (String(category) === RESERVED_CATEGORY) {
            continue
          }

          await db.run('INSERT INTO categories (name) VALUES (?)', [category], false)
        }

        for (const product of snapshot.products) {
          await db.run(
            `INSERT INTO products
              (id, name, category, sku, cost, price, stock, unit, min_stock,
               kind, pricing_unit, min_quantity, estimated_duration, image_data, is_active, barcode)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              String(product.id),
              product.name,
              product.category,
              product.sku ?? '',
              Number(product.cost ?? 0),
              Number(product.price),
              Number(product.stock),
              product.unit ?? 'pcs',
              Number(product.minStock ?? 0),
              product.kind ?? 'product',
              product.pricingUnit ?? 'pcs',
              Number(product.minQuantity ?? 0),
              product.estimatedDuration ?? '',
              product.imageData ?? '',
              product.isActive ? 1 : 0,
              product.barcode ?? '',
            ],
            false,
          )
        }

        await db.run('DELETE FROM customers', [], false)
        for (const customer of snapshot.customers) {
          await db.run(
            'INSERT INTO customers (id, name, phone, email) VALUES (?, ?, ?, ?)',
            [String(customer.id), customer.name, customer.phone, customer.email],
            false,
          )
        }

        await db.run('DELETE FROM expenses', [], false)
        for (const expense of snapshot.expenses) {
          await db.run(
            'INSERT INTO expenses (id, title, category, amount, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [
              String(expense.id),
              expense.title,
              expense.category,
              Number(expense.amount),
              expense.note,
              expense.createdAt,
            ],
            false,
          )
        }

        await db.run('DELETE FROM transactions', [], false)
        for (const transaction of snapshot.transactions) {
          await db.run(
            'INSERT INTO transactions (id, payload, created_at) VALUES (?, ?, ?)',
            [
              String(transaction.id),
              JSON.stringify(transaction),
              String(transaction.createdAt ?? '') || new Date().toISOString(),
            ],
            false,
          )
        }

        await db.run(
          'INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)',
          [APP_STATE_KEYS.tax, JSON.stringify(snapshot.taxSettings)],
          false,
        )
        await db.run(
          'INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)',
          [APP_STATE_KEYS.receipt, JSON.stringify(snapshot.receiptSettings ?? null)],
          false,
        )
        await db.run(
          'INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)',
          [APP_STATE_KEYS.stockMovements, JSON.stringify(snapshot.stockMovements)],
          false,
        )
        await db.run(
          'INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)',
          [APP_STATE_KEYS.cash, JSON.stringify(snapshot.cash)],
          false,
        )
        await hooks?.afterDomainApply?.()

        if (snapshot.syncMetadata) {
          await db.run(
            'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)',
            ['sync_identity_map', JSON.stringify(snapshot.syncMetadata.identityMap)],
            false,
          )
          await hooks?.afterIdentityMapApply?.()
          await db.run(
            'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)',
            ['sync_server_versions_v1', JSON.stringify(snapshot.syncMetadata.serverVersions)],
            false,
          )
          await hooks?.afterServerVersionsApply?.()
        }

        return { ok: true }
      })
    },
    async persistSyncConflictsAndClearInflightAtomic({ expectedRequestId, conflictsState }) {
      return await withTransaction(async (db) => {
        const { values = [] } = await db.query('SELECT value FROM app_meta WHERE key = ? LIMIT 1', [
          'sync_push_inflight_v1',
        ])

        if (!values.length || !values[0].value) {
          return {
            ok: false,
            code: 'SYNC_CONFLICT_INFLIGHT_MISSING',
            message: 'In-flight sync push envelope is missing.',
          }
        }

        let inflight
        try {
          inflight = JSON.parse(values[0].value)
        } catch {
          return {
            ok: false,
            code: 'SYNC_CONFLICT_INFLIGHT_MISSING',
            message: 'In-flight sync push envelope is corrupted.',
          }
        }

        if (String(inflight.requestId) !== String(expectedRequestId)) {
          return {
            ok: false,
            code: 'SYNC_CONFLICT_INFLIGHT_MISMATCH',
            message: `In-flight requestId mismatch: expected ${expectedRequestId}, found ${inflight.requestId}`,
          }
        }

        await db.run(
          'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)',
          ['sync_conflicts_v1', JSON.stringify(conflictsState)],
          false,
        )

        const deleteResult = await db.run(
          'DELETE FROM app_meta WHERE key = ?',
          ['sync_push_inflight_v1'],
          false,
        )

        const changes = deleteResult?.changes?.changes ?? 0
        if (Number(changes) !== 1) {
          throw new Error('Failed to delete in-flight envelope atomically.')
        }

        return {
          ok: true,
          code: 'SYNC_CONFLICT_PERSISTED',
        }
      })
    },
    async resolveSyncConflictUseServerAtomic({ queueSnapshot, conflictsState }) {
      if (!queueSnapshot || !queueSnapshot.id) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_QUEUE_MISSING',
          message: 'Queue snapshot is required for atomic useServer resolution.',
        }
      }

      return await withTransaction(async (db) => {
        const { values = [] } = await db.query(
          'SELECT id, updated_at, operation, payload FROM sync_queue WHERE id = ? LIMIT 1',
          [queueSnapshot.id],
        )

        if (!values.length) {
          return {
            ok: false,
            code: 'SYNC_CONFLICT_QUEUE_MISSING',
            message: 'Queue item is missing from sync_queue.',
          }
        }

        const existingRow = values[0]
        const snapPayloadStr =
          queueSnapshot.payload === null || queueSnapshot.payload === undefined
            ? null
            : JSON.stringify(queueSnapshot.payload)

        const isUnchanged =
          String(existingRow.updated_at) === String(queueSnapshot.updatedAt) &&
          String(existingRow.operation) === String(queueSnapshot.operation) &&
          (existingRow.payload === snapPayloadStr ||
            (existingRow.payload === null && snapPayloadStr === null))

        if (!isUnchanged) {
          return {
            ok: false,
            code: 'SYNC_CONFLICT_LOCAL_CHANGED',
            message: 'Local queue item has changed since conflict was recorded.',
          }
        }

        await db.run(
          `DELETE FROM sync_queue
           WHERE id = ?
             AND updated_at = ?
             AND operation = ?
             AND ((payload IS NULL AND ? IS NULL) OR payload = ?)`,
          [
            queueSnapshot.id,
            queueSnapshot.updatedAt,
            queueSnapshot.operation,
            snapPayloadStr,
            snapPayloadStr,
          ],
          false,
        )

        await db.run(
          'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)',
          ['sync_conflicts_v1', JSON.stringify(conflictsState)],
          false,
        )

        return {
          ok: true,
          code: 'SYNC_CONFLICT_RESOLVED',
        }
      })
    },
    async close() {
      if (!rawConnection) {
        return
      }

      // Let any queued writer finish before the connection is closed so a
      // transaction is never torn down mid-flight.
      await writerTail.catch(() => {})

      await rawConnection.close()

      if (sqliteConnection) {
        await sqliteConnection.closeConnection(database, false)
      }

      rawConnection = null
      dbConnection = null
    },
  }
}
