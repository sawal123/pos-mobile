import { defineStore } from 'pinia'

export function normalizePriceTier(raw) {
  if (!raw || typeof raw !== 'object') return null
  const rawSyncId = raw.syncId ?? raw.sync_id ?? (typeof raw.id === 'string' ? raw.id : null)
  const serverId =
    typeof raw.serverId === 'number' || (typeof raw.id === 'number' && Number.isFinite(raw.id))
      ? Number(raw.serverId ?? raw.id)
      : raw.server_id != null && Number.isFinite(Number(raw.server_id))
        ? Number(raw.server_id)
        : null
  const fallbackId = rawSyncId ?? (serverId !== null ? String(serverId) : null)
  if (!fallbackId) return null
  const syncId = String(fallbackId).trim().toLowerCase()
  if (!syncId) return null

  const markupTypeRaw = String(raw.markupType ?? raw.markup_type ?? 'none').toLowerCase()
  const markupType = ['none', 'percent', 'fixed'].includes(markupTypeRaw) ? markupTypeRaw : 'none'
  const markupValue = Number(raw.markupValue ?? raw.markup_value ?? 0)
  const roundingUnit = Number(raw.roundingUnit ?? raw.rounding_unit ?? 0)
  const isActiveRaw = raw.isActive ?? raw.is_active
  const isActive =
    isActiveRaw === undefined || isActiveRaw === null
      ? true
      : typeof isActiveRaw === 'boolean'
        ? isActiveRaw
        : Number(isActiveRaw) !== 0
  const sortOrder = Number(raw.sortOrder ?? raw.sort_order ?? 0)
  const status = typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim().toLowerCase() : 'active'

  return {
    id: syncId,
    serverId,
    syncId,
    sync_id: syncId,
    syncVersion: Number(raw.syncVersion ?? raw.sync_version ?? 1),
    name: String(raw.name ?? '').trim(),
    code: raw.code ? String(raw.code).trim() : null,
    markupType,
    markup_type: markupType,
    markupValue: Number.isFinite(markupValue) ? markupValue : 0,
    markup_value: Number.isFinite(markupValue) ? markupValue : 0,
    roundingUnit: Number.isFinite(roundingUnit) ? Math.max(0, Math.round(roundingUnit)) : 0,
    rounding_unit: Number.isFinite(roundingUnit) ? Math.max(0, Math.round(roundingUnit)) : 0,
    isActive,
    is_active: isActive,
    sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
    sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
    status,
  }
}

export const usePriceTierStore = defineStore('priceTier', {
  state: () => ({
    tiers: [],
  }),
  getters: {
    activeTiers(state) {
      return (state.tiers || [])
        .filter((tier) => tier && tier.status === 'active' && tier.isActive === true)
        .slice()
        .sort((a, b) => {
          const orderDiff = (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
          if (orderDiff !== 0) return orderDiff
          return String(a.name || '').localeCompare(String(b.name || ''))
        })
    },
    hasActiveTiers() {
      return this.activeTiers.length > 0
    },
  },
  actions: {
    getTierBySyncId(syncId) {
      if (!syncId) return null
      const target = String(syncId).trim().toLowerCase()
      return (
        (this.tiers || []).find(
          (tier) => String(tier.syncId ?? tier.sync_id ?? tier.id ?? '').toLowerCase() === target,
        ) || null
      )
    },
    setTiers(tiers = []) {
      const normalized = []
      for (const raw of Array.isArray(tiers) ? tiers : []) {
        const tier = normalizePriceTier(raw)
        if (tier && tier.status !== 'deleted') {
          normalized.push(tier)
        }
      }
      this.tiers = normalized
    },
    upsertTier(rawTier) {
      const tier = normalizePriceTier(rawTier)
      if (!tier) return null
      if (tier.status === 'deleted') {
        this.removeTier(tier.syncId)
        return null
      }
      const index = this.tiers.findIndex(
        (existing) => String(existing.syncId ?? existing.id).toLowerCase() === tier.syncId,
      )
      if (index !== -1) {
        this.tiers.splice(index, 1, tier)
      } else {
        this.tiers.push(tier)
      }
      return tier
    },
    removeTier(syncId) {
      if (!syncId) return
      const target = String(syncId).trim().toLowerCase()
      this.tiers = this.tiers.filter(
        (tier) => String(tier.syncId ?? tier.sync_id ?? tier.id ?? '').toLowerCase() !== target,
      )
    },
  },
})
