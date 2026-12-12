/**
 * Canonical Sync Context Guard Service (P23)
 *
 * Implements a strict, fail-closed, read-only tenant isolation guard for all
 * local sync operations.
 *
 * Rules:
 * - Read-only: zero writes, zero metadata updates, zero network calls.
 * - Fail-closed: invalid schema, missing preconditions, reader failures, or tenant mismatch blocks operations.
 * - Multi-source consistency: checks push_binding (P12), pull_binding (P13),
 *   push_inflight (P12/P21), bootstrap_state (P14), and auto_settings (P20).
 * - Fresh/unbound device or push-only binding: returns ok: true, status: 'unbound'.
 * - Safe matching context with full anchor: returns ok: true, status: 'safe'.
 */

const REQUIRED_CHANGE_KEYS = Object.freeze([
  'categories',
  'products',
  'customers',
  'shifts',
  'sales',
  'sale_items',
  'expenses',
])

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
}

function isValidStrictId(val) {
  return typeof val === 'number' && Number.isInteger(val) && val > 0
}

function isValidDeviceIdentifier(val) {
  if (typeof val !== 'string') return false
  const trimmed = val.trim().toLowerCase()
  return (
    trimmed.length > 0 &&
    trimmed.length <= 128 &&
    trimmed !== 'null' &&
    trimmed !== 'undefined'
  )
}

function isValidNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0
}

function isValidDateString(val) {
  if (typeof val !== 'string' || val.trim().length === 0) return false
  const d = new Date(val)
  return !isNaN(d.getTime())
}

function validateCurrentContext(context) {
  if (!isPlainObject(context)) return null

  const {
    user = null,
    cloudAccess = false,
    selectedBusiness = null,
    selectedOutlet = null,
    deviceIdentifier = null,
    registeredDeviceId = null,
    role = null,
    requireDeviceRegistration = null,
  } = context

  const hasValidUser =
    isPlainObject(user) &&
    user.id !== null &&
    user.id !== undefined &&
    String(user.id).trim().length > 0
  const hasCloudAccess = cloudAccess === true
  const hasValidBiz =
    isPlainObject(selectedBusiness) && isValidStrictId(selectedBusiness.id)
  const hasValidOutlet =
    isPlainObject(selectedOutlet) && isValidStrictId(selectedOutlet.id)
  const hasValidDevId = isValidDeviceIdentifier(deviceIdentifier)

  const isCashierStrict = role === 'cashier' || (requireDeviceRegistration === true && role !== 'owner' && role !== 'member')
  const hasValidRegDevId = isCashierStrict
    ? isValidStrictId(registeredDeviceId)
    : (registeredDeviceId === null || registeredDeviceId === undefined || isValidStrictId(registeredDeviceId))

  if (
    !hasValidUser ||
    !hasCloudAccess ||
    !hasValidBiz ||
    !hasValidOutlet ||
    !hasValidDevId ||
    !hasValidRegDevId
  ) {
    return null
  }

  return {
    businessId: Number(selectedBusiness.id),
    outletId: Number(selectedOutlet.id),
    deviceIdentifier: deviceIdentifier.trim(),
    registeredDeviceId: registeredDeviceId != null ? Number(registeredDeviceId) : null,
  }
}

function isValidFullContext(ctx) {
  if (!isPlainObject(ctx)) return false
  return (
    isValidStrictId(ctx.businessId) &&
    isValidStrictId(ctx.outletId) &&
    isValidDeviceIdentifier(ctx.deviceIdentifier) &&
    (isValidStrictId(ctx.registeredDeviceId) || ctx.registeredDeviceId === null || ctx.registeredDeviceId === undefined)
  )
}

function validateInflightEnvelope(val) {
  if (!isPlainObject(val) || val.version !== 1) return false
  if (!isValidNonEmptyString(val.requestId)) return false
  if (!isValidStrictId(val.businessId)) return false
  if (!isValidStrictId(val.outletId)) return false
  if (!isValidDeviceIdentifier(val.deviceIdentifier)) return false
  if (!isValidStrictId(val.registeredDeviceId) && val.registeredDeviceId !== null && val.registeredDeviceId !== undefined) return false
  if (!isValidNonEmptyString(val.createdAt)) return false

  if (!Array.isArray(val.queueSnapshots) || val.queueSnapshots.length === 0) {
    return false
  }

  for (const item of val.queueSnapshots) {
    if (!isPlainObject(item)) return false
    if (!isValidNonEmptyString(item.id)) return false
    if (!isValidNonEmptyString(item.entityType)) return false
    if (item.entityId === null || item.entityId === undefined || String(item.entityId).trim().length === 0) {
      return false
    }
    if (!isValidNonEmptyString(item.operation)) return false
    if (item.updatedAt === null || item.updatedAt === undefined || String(item.updatedAt).trim().length === 0) {
      return false
    }
  }

  if (!isPlainObject(val.changes)) return false
  for (const key of REQUIRED_CHANGE_KEYS) {
    if (!Array.isArray(val.changes[key])) return false
  }

  return true
}

export function createSyncContextGuardService({ adapter } = {}) {
  /**
   * Inspects current runtime cloud context against canonical local storage bindings.
   *
   * @param {object} options
   * @param {object} options.context The current active cloud context snapshot.
   * @returns {Promise<object>} Guard outcome object.
   */
  async function inspect({ context = null } = {}) {
    const currentContext = validateCurrentContext(context)
    if (!currentContext) {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_INVALID',
        status: 'blocked',
        currentContext: null,
        canonicalContext: null,
        sources: [],
        issues: [{ code: 'CURRENT_CONTEXT_INVALID', source: 'runtime' }],
      }
    }

    // Check required reader capabilities (fail closed)
    if (
      !adapter ||
      typeof adapter.loadSyncPushBinding !== 'function' ||
      typeof adapter.loadSyncPullBinding !== 'function' ||
      typeof adapter.loadSyncPushInflight !== 'function' ||
      typeof adapter.loadSyncBootstrapState !== 'function' ||
      typeof adapter.loadSyncAutoSettings !== 'function'
    ) {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_READ_FAILED',
        status: 'blocked',
        currentContext,
        canonicalContext: null,
        sources: [],
        issues: [{ code: 'REQUIRED_READER_MISSING', source: 'adapter' }],
      }
    }

    let pushBinding
    let pullBinding
    let inflight
    let bootstrapState
    let autoSettings

    try {
      const results = await Promise.all([
        adapter.loadSyncPushBinding(),
        adapter.loadSyncPullBinding(),
        adapter.loadSyncPushInflight(),
        adapter.loadSyncBootstrapState(),
        adapter.loadSyncAutoSettings(),
      ])

      pushBinding = results[0]
      pullBinding = results[1]
      inflight = results[2]
      bootstrapState = results[3]
      autoSettings = results[4]
    } catch {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_READ_FAILED',
        status: 'blocked',
        currentContext,
        canonicalContext: null,
        sources: [],
        issues: [{ code: 'READ_FAILED', source: 'adapter' }],
      }
    }

    let initJournal = null
    if (typeof adapter.loadCloudInitializationJournal === 'function') {
      try {
        initJournal = await adapter.loadCloudInitializationJournal()
      } catch {
        initJournal = null
      }
    }

    const schemaIssues = []

    // 1. Validate push binding schema (Actual P12: { businessId, boundAt }, NO version)
    if (pushBinding !== null && pushBinding !== undefined) {
      const isValidPushBinding =
        isPlainObject(pushBinding) &&
        isValidStrictId(pushBinding.businessId) &&
        isValidNonEmptyString(pushBinding.boundAt)

      if (!isValidPushBinding) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'push_binding',
        })
      }
    }

    // 2. Validate pull binding schema (Actual P13: { businessId, outletId, deviceIdentifier, registeredDeviceId, boundAt }, NO version)
    if (pullBinding !== null && pullBinding !== undefined) {
      const isValidPullBinding =
        isPlainObject(pullBinding) &&
        isValidStrictId(pullBinding.businessId) &&
        isValidStrictId(pullBinding.outletId) &&
        isValidDeviceIdentifier(pullBinding.deviceIdentifier) &&
        (isValidStrictId(pullBinding.registeredDeviceId) || pullBinding.registeredDeviceId === null) &&
        isValidNonEmptyString(pullBinding.boundAt)

      if (!isValidPullBinding) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'pull_binding',
        })
      }
    }

    // 3. Validate push inflight envelope schema (Actual P12/P21 structural envelope)
    if (inflight !== null && inflight !== undefined) {
      if (!validateInflightEnvelope(inflight)) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'inflight',
        })
      }
    }

    // 4. Validate bootstrap state schema (Actual P14)
    if (bootstrapState !== null && bootstrapState !== undefined) {
      const isValidBootstrapState =
        isPlainObject(bootstrapState) &&
        bootstrapState.version === 1 &&
        ['staged', 'completed'].includes(bootstrapState.status) &&
        isValidStrictId(bootstrapState.businessId) &&
        (isValidStrictId(bootstrapState.outletId) || bootstrapState.outletId === null || bootstrapState.outletId === undefined) &&
        isValidDeviceIdentifier(bootstrapState.deviceIdentifier) &&
        (isValidStrictId(bootstrapState.registeredDeviceId) || bootstrapState.registeredDeviceId === null || bootstrapState.registeredDeviceId === undefined) &&
        isValidNonEmptyString(bootstrapState.stagedAt) &&
        (bootstrapState.counts === undefined || bootstrapState.counts === null || isPlainObject(bootstrapState.counts))

      if (!isValidBootstrapState) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'bootstrap',
        })
      }
    }

    // 5. Validate auto settings schema (Actual P20: version: 1, enabled: boolean, context: null | {...}, updatedAt)
    if (autoSettings !== null && autoSettings !== undefined) {
      const hasContextProp = Object.prototype.hasOwnProperty.call(autoSettings, 'context')
      const autoKeys = Object.keys(autoSettings)
      const hasExtraKeys = autoKeys.some(key => !['version', 'enabled', 'context', 'updatedAt'].includes(key))

      const isValidBaseShape =
        isPlainObject(autoSettings) &&
        autoSettings.version === 1 &&
        typeof autoSettings.enabled === 'boolean' &&
        isValidDateString(autoSettings.updatedAt) &&
        hasContextProp &&
        autoSettings.context !== undefined &&
        !hasExtraKeys

      let isContextValid = true
      if (isValidBaseShape) {
        if (autoSettings.context !== null) {
          if (!isPlainObject(autoSettings.context)) {
            isContextValid = false
          } else {
            const contextKeys = Object.keys(autoSettings.context)
            const hasExtraContextKeys = contextKeys.some(key => !['businessId', 'outletId', 'deviceIdentifier', 'registeredDeviceId'].includes(key))
            if (hasExtraContextKeys || !isValidFullContext(autoSettings.context)) {
              isContextValid = false
            }
          }
        }
      }

      if (!isValidBaseShape) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'auto_sync',
        })
      } else if (autoSettings.enabled === true) {
        if (autoSettings.context === null || !isContextValid) {
          schemaIssues.push({
            code: 'INVALID_METADATA_SCHEMA',
            source: 'auto_sync',
          })
        }
      } else if (autoSettings.context !== null && !isContextValid) {
        schemaIssues.push({
          code: 'INVALID_METADATA_SCHEMA',
          source: 'auto_sync',
        })
      }
    }

    if (schemaIssues.length > 0) {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_METADATA_INVALID',
        status: 'blocked',
        currentContext,
        canonicalContext: null,
        sources: [],
        issues: schemaIssues,
      }
    }

    // Collect sources and full-context anchors
    const sources = []
    const fullAnchors = []

    if (pushBinding) {
      sources.push('push_binding')
    }

    if (pullBinding) {
      sources.push('pull_binding')
      const isCloudFirst = pullBinding.mode === 'cloud_first_read'
      const isCompleted = !isCloudFirst || pullBinding.status === 'completed'
      const isJournalPending = initJournal && initJournal.phase !== 'completed'

      if (isCompleted && !isJournalPending) {
        fullAnchors.push({
          source: 'pull_binding',
          context: {
            businessId: pullBinding.businessId,
            outletId: pullBinding.outletId,
            deviceIdentifier: pullBinding.deviceIdentifier.trim(),
            registeredDeviceId: pullBinding.registeredDeviceId,
          },
        })
      }
    }

    if (inflight) {
      sources.push('inflight')
      fullAnchors.push({
        source: 'inflight',
        context: {
          businessId: inflight.businessId,
          outletId: inflight.outletId,
          deviceIdentifier: inflight.deviceIdentifier.trim(),
          registeredDeviceId: inflight.registeredDeviceId,
        },
      })
    }

    if (bootstrapState) {
      sources.push('bootstrap')
      fullAnchors.push({
        source: 'bootstrap',
        context: {
          businessId: bootstrapState.businessId,
          outletId: bootstrapState.outletId ?? currentContext.outletId,
          deviceIdentifier: bootstrapState.deviceIdentifier.trim(),
          registeredDeviceId: bootstrapState.registeredDeviceId ?? null,
        },
      })
    }

    if (autoSettings && autoSettings.enabled === true && autoSettings.context) {
      sources.push('auto_sync')
      fullAnchors.push({
        source: 'auto_sync',
        context: {
          businessId: autoSettings.context.businessId,
          outletId: autoSettings.context.outletId,
          deviceIdentifier: autoSettings.context.deviceIdentifier.trim(),
          registeredDeviceId: autoSettings.context.registeredDeviceId ?? null,
        },
      })
    }

    // Check consistency between all full-context anchors
    if (fullAnchors.length > 1) {
      const primary = fullAnchors[0]
      const conflicts = []
      for (let i = 1; i < fullAnchors.length; i++) {
        const candidate = fullAnchors[i]
        const regDevMismatch =
          candidate.context.registeredDeviceId !== null &&
          candidate.context.registeredDeviceId !== undefined &&
          primary.context.registeredDeviceId !== null &&
          primary.context.registeredDeviceId !== undefined &&
          Number(candidate.context.registeredDeviceId) !== Number(primary.context.registeredDeviceId)

        const outletMismatch =
          candidate.context.outletId !== null &&
          candidate.context.outletId !== undefined &&
          primary.context.outletId !== null &&
          primary.context.outletId !== undefined &&
          Number(candidate.context.outletId) !== Number(primary.context.outletId)

        if (
          Number(candidate.context.businessId) !== Number(primary.context.businessId) ||
          outletMismatch ||
          candidate.context.deviceIdentifier !== primary.context.deviceIdentifier ||
          regDevMismatch
        ) {
          conflicts.push({
            code: 'METADATA_ANCHOR_CONFLICT',
            source: `${primary.source}_vs_${candidate.source}`,
          })
        }
      }
      if (conflicts.length > 0) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_METADATA_CONFLICT',
          status: 'blocked',
          currentContext,
          canonicalContext: null,
          sources,
          issues: conflicts,
        }
      }
    }

    // Form canonicalContext ONLY when at least one full anchor exists.
    // Push-only binding is business-level only, NOT canonical full context.
    const canonicalContext =
      fullAnchors.length > 0 ? { ...fullAnchors[0].context } : null

    // Check push business binding against current and canonical business
    if (pushBinding) {
      if (Number(pushBinding.businessId) !== Number(currentContext.businessId)) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_BUSINESS_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'BUSINESS_ID_MISMATCH',
              source: 'push_binding',
            },
          ],
        }
      }
      if (
        canonicalContext &&
        Number(pushBinding.businessId) !== Number(canonicalContext.businessId)
      ) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_BUSINESS_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'BUSINESS_ID_MISMATCH',
              source: 'push_binding',
            },
          ],
        }
      }
    }

    if (pullBinding && Number(pullBinding.businessId) !== Number(currentContext.businessId)) {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_BUSINESS_MISMATCH',
        status: 'blocked',
        currentContext,
        canonicalContext,
        sources,
        issues: [
          {
            code: 'BUSINESS_ID_MISMATCH',
            source: 'pull_binding',
          },
        ],
      }
    }

    if (initJournal && Number(initJournal.businessId) !== Number(currentContext.businessId)) {
      return {
        ok: false,
        code: 'SYNC_CONTEXT_BUSINESS_MISMATCH',
        status: 'blocked',
        currentContext,
        canonicalContext,
        sources,
        issues: [
          {
            code: 'BUSINESS_ID_MISMATCH',
            source: 'cloud_initialization',
          },
        ],
      }
    }

    // Check current context against canonical context if bound
    if (canonicalContext !== null) {
      if (Number(currentContext.businessId) !== Number(canonicalContext.businessId)) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_BUSINESS_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'BUSINESS_ID_MISMATCH',
              source: 'canonical_context',
            },
          ],
        }
      }

      if (Number(currentContext.outletId) !== Number(canonicalContext.outletId)) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'OUTLET_ID_MISMATCH',
              source: 'canonical_context',
            },
          ],
        }
      }

      const currentDev = (currentContext.deviceIdentifier || '').trim().toLowerCase()
      const canonicalDev = (canonicalContext.deviceIdentifier || '').trim().toLowerCase()
      if (currentDev !== canonicalDev) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'DEVICE_IDENTIFIER_MISMATCH',
              source: 'canonical_context',
            },
          ],
        }
      }

      if (
        currentContext.registeredDeviceId !== null &&
        canonicalContext.registeredDeviceId !== null &&
        Number(currentContext.registeredDeviceId) !== Number(canonicalContext.registeredDeviceId)
      ) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_MISMATCH',
          status: 'blocked',
          currentContext,
          canonicalContext,
          sources,
          issues: [
            {
              code: 'REGISTERED_DEVICE_ID_MISMATCH',
              source: 'canonical_context',
            },
          ],
        }
      }
    }

    // If no full anchor (fresh device OR push-only binding matching current business): UNBOUND
    if (fullAnchors.length === 0) {
      return {
        ok: true,
        code: 'SYNC_CONTEXT_UNBOUND',
        status: 'unbound',
        currentContext,
        canonicalContext: null,
        sources,
        issues: [],
      }
    }

    // Full anchor exists and matches current context: SAFE
    return {
      ok: true,
      code: 'SYNC_CONTEXT_SAFE',
      status: 'safe',
      currentContext,
      canonicalContext,
      sources,
      issues: [],
    }
  }

  return {
    inspect,
  }
}
