import { randomBytes } from 'node:crypto'
import { compileCharacterCard } from './card-compiler.mjs'

export const MAX_GAME_DATA_BYTES = 58 * 1024

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function clampInt(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

function normalizeModel(selection) {
  if (!selection || typeof selection !== 'object') return null
  const provider = cleanStr(selection.provider)
  const model = cleanStr(selection.model)
  if (!provider || !model) return null
  const reasoningEffort = cleanStr(selection.reasoningEffort)
  return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
}

function normalizeAgenda(agenda) {
  if (!agenda || typeof agenda !== 'object') {
    return { title: '', progress: 0, max: 4, active: false }
  }
  return {
    title: cleanStr(agenda.title).slice(0, 120),
    progress: clampInt(agenda.progress, 0, 99, 0),
    max: clampInt(agenda.max, 1, 99, 4),
    active: agenda.active === true
  }
}

function normalizePrivateNotes(notes) {
  if (!Array.isArray(notes)) return []
  const out = []
  for (const item of notes) {
    if (typeof item === 'string') {
      const text = item.trim().slice(0, 400)
      if (text) out.push({ turn: 0, text })
    } else if (item && typeof item === 'object') {
      const text = cleanStr(item.text).slice(0, 400)
      if (text) {
        const turn = Number.isSafeInteger(Number(item.turn)) && Number(item.turn) >= 0 ? Number(item.turn) : 0
        out.push({ turn, text })
      }
    }
  }
  return out.slice(-24)
}

function normalizeWitnessedTurns(turns) {
  if (!Array.isArray(turns)) return []
  const unique = new Set()
  for (const t of turns) {
    const num = Number(t)
    if (Number.isSafeInteger(num) && num > 0) unique.add(num)
  }
  return [...unique].sort((a, b) => a - b)
}

function normalizeCompactReceipt(turn, raw) {
  if (!raw || typeof raw !== 'object') return null
  const actors = Array.isArray(raw.actors)
    ? raw.actors.slice(0, 8).map(a => {
        if (!a || typeof a !== 'object') return null
        const charId = cleanStr(a.charId || a.id)
        if (!charId) return null
        return {
          charId,
          name: cleanStr(a.name).slice(0, 80),
          avatarUrl: cleanStr(a.avatarUrl).slice(0, 300),
          ok: a.ok !== false,
          error: cleanStr(a.error).slice(0, 200),
          emotion: cleanStr(a.emotion).slice(0, 60),
          innerThought: cleanStr(a.innerThought).slice(0, 400),
          actionAndSpeech: cleanStr(a.actionAndSpeech).slice(0, 1200),
          privateNoteUpdate: cleanStr(a.privateNoteUpdate).slice(0, 300),
          wantsToLeave: Boolean(a.wantsToLeave)
        }
      }).filter(Boolean)
    : []
  const offscreenLogs = Array.isArray(raw.offscreenLogs)
    ? raw.offscreenLogs.slice(-8).map(l => (l && typeof l === 'object' ? { ...l } : null)).filter(Boolean)
    : []
  return {
    version: 1,
    turn,
    textVersion: cleanStr(raw.textVersion),
    settledAt: Number(raw.settledAt) || 0,
    outputMode: raw.outputMode === 'bubbles' ? 'bubbles' : 'fused',
    actors,
    ...(offscreenLogs.length > 0 ? { offscreenLogs } : {})
  }
}

export function normalizeTurnReceipts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries = []
  for (const [k, v] of Object.entries(raw)) {
    const turn = Number(k)
    if (!Number.isSafeInteger(turn) || turn < 1) continue
    const normalized = normalizeCompactReceipt(turn, v)
    if (normalized && (normalized.actors.length > 0 || normalized.offscreenLogs?.length)) {
      entries.push([turn, normalized])
    }
  }
  entries.sort((a, b) => a[0] - b[0])
  const out = {}
  for (const [turn, rec] of entries.slice(-24)) {
    out[String(turn)] = rec
  }
  return out
}

export function makeMemberKey(charId, memberGen) {
  const safeId = cleanStr(charId).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'actor'
  const gen = clampInt(memberGen, 1, 999999, 1)
  return `c-${safeId}-${gen}`
}

export function defaultGameState() {
  return {
    version: 1,
    enabled: false,
    initialized: false,
    locale: 'zh-TW',
    ignoreBasePersona: false,
    outputMode: 'fused',
    antiSpoiler: false,
    maxWakePerTurn: 3,
    defaultModel: null,
    offscreen: {
      enabled: true,
      intervalTurns: 4,
      maxActorsPerTick: 2,
      lastTickTurn: 0
    },
    pendingHooks: [],
    turnReceipts: {},
    characters: []
  }
}

export function normalizeCharacter(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = cleanStr(raw.id) || randomBytes(4).toString('hex')
  const cardId = cleanStr(raw.cardId)
  if (!cardId) return null
  const memberGen = clampInt(raw.memberGen, 1, 999999, 1)
  const witnessedTurns = normalizeWitnessedTurns(raw.witnessedTurns)
  const rawLastWitnessed = clampInt(raw.lastWitnessedTurn, 0, Number.MAX_SAFE_INTEGER, 0)
  const lastWitnessedTurn = witnessedTurns.length
    ? Math.max(rawLastWitnessed, witnessedTurns[witnessedTurns.length - 1])
    : rawLastWitnessed
  const lastDeliveredTurn = clampInt(raw.lastDeliveredTurn, 0, Number.MAX_SAFE_INTEGER, 0)

  return {
    id,
    cardId,
    name: cleanStr(raw.name) || '未命名角色',
    avatarUrl: cleanStr(raw.avatarUrl),
    brief: cleanStr(raw.brief).slice(0, 400),
    present: raw.present !== false,
    model: normalizeModel(raw.model),
    memberGen,
    memberKey: makeMemberKey(id, memberGen),
    needsRebuild: raw.needsRebuild === true,
    lastWitnessedTurn,
    lastDeliveredTurn,
    witnessedTurns,
    estimatedTokens: clampInt(raw.estimatedTokens, 0, Number.MAX_SAFE_INTEGER, 0),
    memorySummary: cleanStr(raw.memorySummary).slice(0, 2400),
    privateNotes: normalizePrivateNotes(raw.privateNotes),
    emotion: cleanStr(raw.emotion).slice(0, 60),
    lastWantsToLeave: raw.lastWantsToLeave === true,
    agenda: normalizeAgenda(raw.agenda),
    compiledMeta: {
      prefixTokens: clampInt(raw.compiledMeta?.prefixTokens, 0, 100000, 0),
      loreCount: clampInt(raw.compiledMeta?.loreCount, 0, 10000, 0),
      hasLoreEntries: raw.compiledMeta?.hasLoreEntries === true
    }
  }
}

export function normalizeGameState(saved) {
  const base = defaultGameState()
  if (!saved || typeof saved !== 'object') return base

  const outputMode = saved.outputMode === 'bubbles' ? 'bubbles' : 'fused'
  const locale = saved.locale === 'zh-CN' ? 'zh-CN' : 'zh-TW'
  const offscreenRaw = saved.offscreen && typeof saved.offscreen === 'object' ? saved.offscreen : {}
  const pendingHooks = Array.isArray(saved.pendingHooks)
    ? saved.pendingHooks.filter(h => h && typeof h === 'object').slice(-20)
    : []
  const characters = Array.isArray(saved.characters)
    ? saved.characters.map(normalizeCharacter).filter(Boolean)
    : []

  return {
    version: 1,
    enabled: saved.enabled === true,
    initialized: saved.initialized === true,
    locale,
    ignoreBasePersona: saved.ignoreBasePersona === true,
    outputMode,
    antiSpoiler: saved.antiSpoiler === true,
    maxWakePerTurn: clampInt(saved.maxWakePerTurn, 1, 8, 3),
    defaultModel: normalizeModel(saved.defaultModel),
    offscreen: {
      enabled: offscreenRaw.enabled !== false,
      intervalTurns: clampInt(offscreenRaw.intervalTurns, 1, 30, 4),
      maxActorsPerTick: clampInt(offscreenRaw.maxActorsPerTick, 1, 6, 2),
      lastTickTurn: clampInt(offscreenRaw.lastTickTurn, 0, Number.MAX_SAFE_INTEGER, 0)
    },
    pendingHooks,
    turnReceipts: normalizeTurnReceipts(saved.turnReceipts),
    characters
  }
}

/**
 * Enforce < 58 KB payload size for tavern.saveGameData.
 */
export function fitGameStateWithinBudget(state, maxBytes = MAX_GAME_DATA_BYTES) {
  let current = normalizeGameState(state)
  const byteSize = obj => Buffer.byteLength(JSON.stringify(obj), 'utf8')
  if (byteSize(current) <= maxBytes) return current

  // 0. Trim cached turnReceipts fallback first so character memories stay intact
  const trimReceiptsCap = cap => {
    const keys = Object.keys(current.turnReceipts || {})
      .map(Number)
      .filter(n => Number.isSafeInteger(n) && n > 0)
      .sort((a, b) => a - b)
      .slice(-cap)
    const next = {}
    for (const k of keys) next[String(k)] = current.turnReceipts[String(k)]
    current.turnReceipts = next
  }
  for (const cap of [12, 6]) {
    if (byteSize(current) <= maxBytes) break
    trimReceiptsCap(cap)
  }
  if (byteSize(current) > maxBytes) {
    const stripped = {}
    for (const [k, rec] of Object.entries(current.turnReceipts || {})) {
      stripped[k] = {
        ...rec,
        actors: (rec.actors || []).map(a => ({ ...a, innerThought: '', actionAndSpeech: '' }))
      }
    }
    current.turnReceipts = stripped
  }
  if (byteSize(current) > maxBytes) {
    current.turnReceipts = {}
  }

  // 1. Trim pendingHooks oldest first
  while (current.pendingHooks.length > 0 && byteSize(current) > maxBytes) {
    current.pendingHooks.shift()
  }

  // 2. Trim privateNotes across characters down to 5, then 2, then 0
  for (const cap of [5, 2, 0]) {
    if (byteSize(current) <= maxBytes) break
    current.characters = current.characters.map(c => ({
      ...c,
      privateNotes: c.privateNotes.slice(-cap)
    }))
  }

  // 3. Trim witnessedTurns down to recent 32, 16, 8
  for (const cap of [32, 16, 8]) {
    if (byteSize(current) <= maxBytes) break
    current.characters = current.characters.map(c => ({
      ...c,
      witnessedTurns: c.witnessedTurns.slice(-cap)
    }))
  }

  // 4. Trim memorySummary & brief if still needed
  if (byteSize(current) > maxBytes) {
    current.characters = current.characters.map(c => ({
      ...c,
      memorySummary: c.memorySummary.slice(0, 300),
      brief: c.brief.slice(0, 120)
    }))
  }

  return current
}

export function createCastStore({ tavern }) {
  // Compiled card cache kept strictly in memory (never saved to saveGameData).
  // Keyed by `${gameId}::${cardId}` (with fallback lookup by `::${cardId}`).
  const compiledCache = new Map()
  // Per-game async serialization queue so concurrent read-modify-write updates never clobber.
  const gameLocks = new Map()

  const cacheKey = (gameId, cardId) => `${cleanStr(gameId)}::${cleanStr(cardId)}`

  function runSerial(gameId, fn) {
    const key = cleanStr(gameId)
    if (!key) throw new Error('gameId 必须是非空字符串')
    const prev = gameLocks.get(key) || Promise.resolve()
    const next = prev.then(fn, fn)
    const settled = next.catch(() => {})
    gameLocks.set(key, settled)
    return next.finally(() => {
      if (gameLocks.get(key) === settled) gameLocks.delete(key)
    })
  }

  async function readState(gameId) {
    const saved = await tavern.readGameData({ gameId })
    return normalizeGameState(saved)
  }

  async function saveState(gameId, nextState) {
    const fitted = fitGameStateWithinBudget(nextState)
    await tavern.saveGameData({ gameId, data: fitted })
    return fitted
  }

  async function updateState(gameId, updater) {
    return runSerial(gameId, async () => {
      const current = await readState(gameId)
      const next = await updater(current)
      if (!next) return current
      return saveState(gameId, next)
    })
  }

  function getCompiledCard(cardId, gameId = '') {
    const id = cleanStr(cardId)
    if (!id) return null
    if (gameId) {
      const hit = compiledCache.get(cacheKey(gameId, id))
      if (hit) return hit
    }
    const fallback = compiledCache.get(cacheKey('', id))
    if (fallback) return fallback
    for (const [k, value] of compiledCache.entries()) {
      if (k.endsWith(`::${id}`)) return value
    }
    return null
  }

  async function ensureCompiledCard({ gameId, cardId, cardSummary = null, force = false } = {}) {
    const gId = cleanStr(gameId)
    const cId = cleanStr(cardId)
    if (!cId) throw new TypeError('cardId 必须是非空字符串')

    const key = cacheKey(gId, cId)
    if (!force && compiledCache.has(key)) {
      return compiledCache.get(key)
    }

    const [rawCard, worldbook, playerName, cardsList] = await Promise.all([
      tavern.readCardRaw({ card: cId }),
      typeof tavern.readWorldbook === 'function' ? tavern.readWorldbook({ card: cId }).catch(() => null) : Promise.resolve(null),
      gId && typeof tavern.getPlayerName === 'function' ? tavern.getPlayerName({ gameId: gId }).catch(() => '你') : Promise.resolve('你'),
      !cardSummary && typeof tavern.listCards === 'function' ? tavern.listCards().catch(() => []) : Promise.resolve([])
    ])

    const summary = cardSummary || (Array.isArray(cardsList) ? cardsList.find(c => c.id === cId) : null)
    const compiled = compileCharacterCard({
      cardId: cId,
      cardSummary: summary,
      rawCard,
      worldbook,
      playerName: playerName || '你'
    })
    compiledCache.set(key, compiled)
    return compiled
  }

  async function addCharacter(gameId, { cardId, brief, present = true, model = null } = {}) {
    const compiled = await ensureCompiledCard({ gameId, cardId, force: false })
    let added = null
    const nextState = await updateState(gameId, state => {
      const existingIds = new Set(state.characters.map(c => c.id))
      let id = randomBytes(4).toString('hex')
      while (existingIds.has(id)) id = randomBytes(4).toString('hex')

      const char = normalizeCharacter({
        id,
        cardId: compiled.cardId,
        name: compiled.name,
        avatarUrl: compiled.imageUrl,
        brief: cleanStr(brief) || compiled.brief,
        present: present !== false,
        model,
        memberGen: 1,
        needsRebuild: false,
        lastWitnessedTurn: 0,
        lastDeliveredTurn: 0,
        witnessedTurns: [],
        estimatedTokens: 0,
        memorySummary: '',
        privateNotes: [],
        emotion: '',
        agenda: { title: '', progress: 0, max: 4, active: false },
        compiledMeta: {
          prefixTokens: compiled.prefixTokens,
          loreCount: compiled.loreCount,
          hasLoreEntries: compiled.hasLoreEntries
        }
      })
      added = char
      return {
        ...state,
        characters: [...state.characters, char]
      }
    })
    return { state: nextState, character: added, compiled }
  }

  async function removeCharacter(gameId, charId) {
    const targetId = cleanStr(charId)
    let removed = null
    const nextState = await updateState(gameId, state => {
      const found = state.characters.find(c => c.id === targetId)
      if (!found) throw new Error(`未找到角色：${targetId}`)
      removed = found
      return {
        ...state,
        characters: state.characters.filter(c => c.id !== targetId)
      }
    })
    return { state: nextState, removed }
  }

  async function updateCharacter(gameId, charId, patch = {}) {
    const targetId = cleanStr(charId)
    if (!patch || typeof patch !== 'object') throw new TypeError('patch 必须是对象')
    let updated = null
    const nextState = await updateState(gameId, state => {
      const idx = state.characters.findIndex(c => c.id === targetId)
      if (idx < 0) throw new Error(`未找到角色：${targetId}`)
      const current = state.characters[idx]
      const merged = normalizeCharacter({
        ...current,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
        ...(patch.brief !== undefined ? { brief: patch.brief } : {}),
        ...(patch.present !== undefined ? { present: patch.present } : {}),
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.emotion !== undefined ? { emotion: patch.emotion } : {}),
        ...(patch.agenda !== undefined ? { agenda: { ...current.agenda, ...patch.agenda } } : {}),
        ...(patch.needsRebuild !== undefined ? { needsRebuild: patch.needsRebuild } : {}),
        ...(patch.memberGen !== undefined ? { memberGen: patch.memberGen } : {}),
        ...(patch.lastWitnessedTurn !== undefined ? { lastWitnessedTurn: patch.lastWitnessedTurn } : {}),
        ...(patch.lastDeliveredTurn !== undefined ? { lastDeliveredTurn: patch.lastDeliveredTurn } : {}),
        ...(patch.witnessedTurns !== undefined ? { witnessedTurns: patch.witnessedTurns } : {}),
        ...(patch.estimatedTokens !== undefined ? { estimatedTokens: patch.estimatedTokens } : {}),
        ...(patch.memorySummary !== undefined ? { memorySummary: patch.memorySummary } : {}),
        ...(patch.privateNotes !== undefined ? { privateNotes: patch.privateNotes } : {}),
        ...(patch.lastWantsToLeave !== undefined ? { lastWantsToLeave: patch.lastWantsToLeave } : {}),
        ...(patch.compiledMeta !== undefined ? { compiledMeta: { ...current.compiledMeta, ...patch.compiledMeta } } : {})
      })
      updated = merged
      const characters = state.characters.slice()
      characters[idx] = merged
      return { ...state, characters }
    })
    return { state: nextState, character: updated }
  }

  async function updateSettings(gameId, patch = {}) {
    if (!patch || typeof patch !== 'object') throw new TypeError('patch 必须是对象')
    return updateState(gameId, state => normalizeGameState({
      ...state,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled === true, initialized: true } : {}),
      ...(patch.initialized !== undefined ? { initialized: patch.initialized === true } : {}),
      ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
      ...(patch.ignoreBasePersona !== undefined ? { ignoreBasePersona: patch.ignoreBasePersona === true } : {}),
      ...(patch.outputMode !== undefined ? { outputMode: patch.outputMode } : {}),
      ...(patch.antiSpoiler !== undefined ? { antiSpoiler: patch.antiSpoiler === true } : {}),
      ...(patch.maxWakePerTurn !== undefined ? { maxWakePerTurn: patch.maxWakePerTurn } : {}),
      ...(patch.defaultModel !== undefined ? { defaultModel: patch.defaultModel } : {}),
      ...(patch.offscreen !== undefined ? { offscreen: { ...state.offscreen, ...patch.offscreen } } : {})
    }))
  }

  async function saveTurnReceipts(gameId, { turn, textVersion, data }) {
    return tavern.saveTurnData({
      gameId,
      turn,
      ...(textVersion ? { textVersion } : {}),
      data
    })
  }

  async function readTurnReceipts(gameId, turn) {
    return tavern.readTurnData({ gameId, turn })
  }

  function clearGame(gameId) {
    const prefix = `${cleanStr(gameId)}::`
    for (const key of Array.from(compiledCache.keys())) {
      if (key.startsWith(prefix)) compiledCache.delete(key)
    }
  }

  function clearAll() {
    compiledCache.clear()
  }

  return {
    readState,
    saveState,
    updateState,
    addCharacter,
    removeCharacter,
    updateCharacter,
    updateSettings,
    saveTurnReceipts,
    readTurnReceipts,
    getCompiledCard,
    ensureCompiledCard,
    clearGame,
    clearAll
  }
}
