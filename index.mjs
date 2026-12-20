import { buildGroupContextSnapshot } from './lib/dm-orchestrator.mjs'
import { createActorPool } from './lib/actor-pool.mjs'
import { createExtractionStore, extractCharactersFromCard } from './lib/card-extractor.mjs'
import { createCastStore } from './lib/cast-store.mjs'
import { createDmOrchestrator } from './lib/dm-orchestrator.mjs'
import { createOffscreenEngine } from './lib/offscreen-engine.mjs'
import { createStageCardInstaller } from './lib/stage-card-installer.mjs'
import { createTimelineSync } from './lib/timeline-sync.mjs'

export const name = 'dsh-tavern-group-dm'
export const inject = ['tavern']
const GROUP_CONTEXT_PROVIDER_SYMBOL = Symbol.for('dsh-tavern-group-dm.contextProvider')

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function requireGameId(value) {
  const gameId = cleanStr(value)
  if (!gameId) throw new Error('请先打开一局游戏（缺少 gameId）')
  return gameId
}

export function apply(ctx, options = {}) {
  const tavern = ctx.tavern
  if (!tavern || typeof tavern.registerTool !== 'function' || typeof tavern.member !== 'function') {
    throw new Error('群聊剧场插件需要支持 registerTool 与 member 的 DSH Tavern v3.6+ 版本')
  }

  const extractionStore = createExtractionStore({ tavern })
  const castStore = createCastStore({ tavern, extractionStore })
  const actorPool = createActorPool({ tavern })
  const stageCardInstaller = createStageCardInstaller({
    tavern,
    pluginDir: options.pluginDir,
    cardsDir: options.cardsDir
  })

  async function detectBaseCard(gameId) {
    const [cardId, card] = await Promise.all([
      typeof tavern.getGameCardId === 'function' ? tavern.getGameCardId({ gameId }).catch(() => null) : Promise.resolve(null),
      typeof tavern.getCard === 'function' ? tavern.getCard({ gameId }).catch(() => null) : Promise.resolve(null)
    ])
    const cleanCardId = cleanStr(cardId)
    const name = cleanStr(card?.name || card?.data?.name)
    const isBlankStage = Boolean(
      cleanCardId.includes('group-dm-blank-stage') ||
      card?.extensions?.group_dm_stage === true ||
      card?.data?.extensions?.group_dm_stage === true
    )
    return { cardId: cleanCardId, name, isBlankStage }
  }

  async function ensureBlankStageInitialized(gameId, state, baseCard) {
    if (baseCard?.isBlankStage === true && state.initialized !== true && state.enabled === false) {
      return await castStore.updateSettings(gameId, {
        enabled: true,
        initialized: true,
        ignoreBasePersona: false
      })
    }
    return state
  }

  const latestContextByGame = new Map()
  const contextProvider = gameId => {
    const id = cleanStr(gameId)
    return id ? (latestContextByGame.get(id) || null) : null
  }
  globalThis[GROUP_CONTEXT_PROVIDER_SYMBOL] = contextProvider

  function rememberGameContext(gameId, state) {
    const id = cleanStr(gameId)
    if (!id || !state) return null
    const snapshot = buildGroupContextSnapshot(state)
    latestContextByGame.set(id, snapshot)
    return snapshot
  }

  async function presentState(gameId, state, baseCardOverride = null) {
    rememberGameContext(gameId, state)
    const [turnState, baseCard] = await Promise.all([
      typeof tavern.getTurnState === 'function'
        ? tavern.getTurnState({ gameId }).catch(() => null)
        : Promise.resolve(null),
      baseCardOverride ? Promise.resolve(baseCardOverride) : detectBaseCard(gameId)
    ])
    return {
      gameId,
      ...state,
      baseCard,
      turnState
    }
  }

  async function publishGroupState(gameId, state) {
    const snapshot = rememberGameContext(gameId, state)
    const presented = await presentState(gameId, state)
    if (typeof tavern.publishState === 'function') {
      await tavern.publishState({ gameId, name: 'group-state', data: presented }).catch(() => {})
    }
    const curTurn = Number(presented?.turnState?.turn)
    if (snapshot && typeof tavern.publishOutput === 'function' && Number.isSafeInteger(curTurn) && curTurn >= 1) {
      await tavern.publishOutput({ gameId, turn: curTurn, name: 'group-context', value: snapshot }).catch(() => {})
    }
  }

  async function validateModelSelection(gameId, selection) {
    if (selection === null || selection === undefined) return
    const provider = cleanStr(selection?.provider)
    const model = cleanStr(selection?.model)
    if (!provider || !model) throw new Error('模型选择必须包含 provider 和 model')
    if (typeof tavern.taskModels !== 'function') return
    const { catalog } = await tavern.taskModels({ gameId })
    if (Array.isArray(catalog) && catalog.length > 0) {
      const exists = catalog.some(group =>
        group.provider === provider &&
        Array.isArray(group.models) &&
        group.models.some(item => item.id === model)
      )
      if (!exists) throw new Error(`所选模型不可用：${provider}/${model}`)
    }
  }

  let dmOrchestrator = null
  const timelineSync = createTimelineSync({
    castStore,
    actorPool,
    tavern,
    onStateUpdated: publishGroupState,
    onTimelinePruned: evt => dmOrchestrator?.pruneReceiptsFrom?.(evt?.gameId, evt?.turn),
    onEditRebind: evt => dmOrchestrator?.rebindEditedTurn?.(evt)
  })

  const offscreenEngine = createOffscreenEngine({
    tavern,
    castStore,
    actorPool,
    perActorTimeoutMs: options.perActorTimeoutMs,
    onStatePublished: publishGroupState
  })

  dmOrchestrator = createDmOrchestrator({
    tavern,
    castStore,
    actorPool,
    timelineSync,
    offscreenEngine,
    perActorTimeoutMs: options.perActorTimeoutMs,
    onStatePublished: publishGroupState
  })

  const disposers = []

  disposers.push(tavern.handle(`${name}/state`, async ({ gameId } = {}) => {
    const id = requireGameId(gameId)
    const baseCard = await detectBaseCard(id)
    let state = await castStore.readState(id)
    state = await ensureBlankStageInitialized(id, state, baseCard)
    return presentState(id, state, baseCard)
  }))

  disposers.push(tavern.handle(`${name}/models`, async ({ gameId } = {}) => {
    const id = requireGameId(gameId)
    const result = await tavern.taskModels({ gameId: id })
    return {
      catalog: Array.isArray(result?.catalog) ? result.catalog : [],
      background: result?.background ?? null
    }
  }))

  disposers.push(tavern.handle(`${name}/cards`, async () => {
    const cards = await tavern.listCards()
    return { cards: Array.isArray(cards) ? cards : [] }
  }))

  disposers.push(tavern.handle(`${name}/blank-stage-status`, async () => {
    return stageCardInstaller.getStatus()
  }))

  disposers.push(tavern.handle(`${name}/install-blank-stage`, async ({ force = false } = {}) => {
    return stageCardInstaller.installBlankStage({
      force: Boolean(force),
      markAutoInstalled: true
    })
  }))

  disposers.push(tavern.handle(`${name}/update-settings`, async ({ gameId, patch } = {}) => {
    const id = requireGameId(gameId)
    if (patch?.defaultModel !== undefined && patch.defaultModel !== null) {
      await validateModelSelection(id, patch.defaultModel)
    }
    const nextState = await castStore.updateSettings(id, patch || {})
    await publishGroupState(id, nextState)
    return presentState(id, nextState)
  }))

  disposers.push(tavern.handle(`${name}/add-character`, async ({ gameId, cardId, brief, present = true, model = null } = {}) => {
    const id = requireGameId(gameId)
    const cId = cleanStr(cardId)
    if (!cId) throw new Error('请选择要加入群聊的人物卡（缺少 cardId）')
    if (model !== null && model !== undefined) {
      await validateModelSelection(id, model)
    }
    const { state: nextState, character } = await castStore.addCharacter(id, {
      cardId: cId,
      brief,
      present,
      model
    })
    await publishGroupState(id, nextState)
    return {
      ...(await presentState(id, nextState)),
      addedCharacter: character
    }
  }))

  disposers.push(tavern.handle(`${name}/extract-card-preview`, async ({ gameId, cardId, force = false } = {}) => {
    const id = requireGameId(gameId)
    const baseCard = await detectBaseCard(id)
    const targetCardId = cleanStr(cardId) || baseCard.cardId
    if (!targetCardId) {
      throw new Error('请选择要扫描的多角色卡片（未检测到当前底座卡）')
    }
    if (targetCardId.includes('group-dm-blank-stage')) {
      throw new Error('空白 DM 舞台卡不包含角色，请选择其他多角色卡进行剥离')
    }
    const state = await castStore.readState(id)
    const bundle = await extractCharactersFromCard({
      tavern,
      extractionStore,
      gameId: id,
      cardId: targetCardId,
      state,
      force: Boolean(force)
    })
    const existingSet = new Set(
      state.characters
        .filter(c => c.sourceType === 'extracted' && c.cardId === targetCardId && c.extractId)
        .map(c => c.extractId)
    )
    const characters = (bundle.characters || []).map(item => ({
      ...item,
      alreadyInGroup: existingSet.has(item.extractId)
    }))
    return {
      ok: true,
      ...bundle,
      characters
    }
  }))

  disposers.push(tavern.handle(`${name}/add-extracted-characters`, async ({ gameId, cardId, characters = [], autoConfigureBase = true } = {}) => {
    const id = requireGameId(gameId)
    const cId = cleanStr(cardId)
    if (!cId) throw new Error('缺少多角色来源卡 cardId')
    if (!Array.isArray(characters) || characters.length === 0) {
      throw new Error('请至少勾选 1 位要加入群聊的角色')
    }
    for (const item of characters) {
      if (item?.model !== null && item?.model !== undefined) {
        await validateModelSelection(id, item.model)
      }
    }
    const baseCard = await detectBaseCard(id)
    const isBaseNonBlank = Boolean(!baseCard.isBlankStage && baseCard.cardId && baseCard.cardId === cId)
    const { state: nextState, addedCharacters, skippedCount } = await castStore.addExtractedCharacters(id, {
      cardId: cId,
      items: characters,
      autoEnable: Boolean(autoConfigureBase && isBaseNonBlank),
      autoIgnoreBase: Boolean(autoConfigureBase && isBaseNonBlank)
    })
    await publishGroupState(id, nextState)
    return {
      ...(await presentState(id, nextState)),
      addedCharacters,
      skippedCount
    }
  }))

  disposers.push(tavern.handle(`${name}/remove-character`, async ({ gameId, charId } = {}) => {
    const id = requireGameId(gameId)
    const targetId = cleanStr(charId)
    if (!targetId) throw new Error('缺少要移除的角色 charId')
    const { state: nextState, removed } = await castStore.removeCharacter(id, targetId)
    if (removed?.memberKey) actorPool.releaseMember(id, removed.memberKey)
    await publishGroupState(id, nextState)
    return {
      ...(await presentState(id, nextState)),
      removedCharacterId: removed.id
    }
  }))

  disposers.push(tavern.handle(`${name}/update-character`, async ({ gameId, charId, patch } = {}) => {
    const id = requireGameId(gameId)
    const targetId = cleanStr(charId)
    if (!targetId) throw new Error('缺少角色 charId')
    if (patch?.model !== undefined && patch.model !== null) {
      await validateModelSelection(id, patch.model)
    }
    const { state: nextState, character } = await castStore.updateCharacter(id, targetId, patch || {})
    await publishGroupState(id, nextState)
    return {
      ...(await presentState(id, nextState)),
      character
    }
  }))

  disposers.push(tavern.handle(`${name}/rebuild-character`, async ({ gameId, charId } = {}) => {
    const id = requireGameId(gameId)
    const targetId = cleanStr(charId)
    if (!targetId) throw new Error('缺少角色 charId')

    const before = await castStore.readState(id)
    const existing = before.characters.find(c => c.id === targetId)
    if (!existing) throw new Error(`未找到角色：${targetId}`)

    const oldMemberKey = existing.memberKey
    const compiled = await castStore.ensureCompiledForCharacter({
      gameId: id,
      char: existing,
      force: true
    }).catch(() => null)

    const { state: nextState, character } = await castStore.updateCharacter(id, targetId, {
      memberGen: (Number(existing.memberGen) || 1) + 1,
      needsRebuild: true,
      estimatedTokens: 0,
      ...(compiled ? {
        compiledMeta: {
          prefixTokens: compiled.prefixTokens,
          loreCount: compiled.loreCount,
          hasLoreEntries: compiled.hasLoreEntries
        }
      } : {})
    })

    if (oldMemberKey) actorPool.releaseMember(id, oldMemberKey)
    await publishGroupState(id, nextState)
    return {
      ...(await presentState(id, nextState)),
      character
    }
  }))

  disposers.push(tavern.handle(`${name}/turn-receipts`, async ({ gameId, turn, textVersion } = {}) => {
    const id = requireGameId(gameId)
    let targetTurn = Number(turn)
    if (!Number.isSafeInteger(targetTurn) || targetTurn < 1) {
      const ts = await tavern.getTurnState?.({ gameId: id }).catch(() => null)
      targetTurn = Number(ts?.turn) || 0
    }
    if (!Number.isSafeInteger(targetTurn) || targetTurn < 1) {
      return { gameId: id, turn: 0, textVersion: null, stale: false, receipt: null }
    }
    const record = await castStore.readTurnReceipts(id, targetTurn)
    const exactRecord = record && Number(record.turn) === targetTurn ? record : null
    if (exactRecord?.data) {
      const stale = Boolean(textVersion && exactRecord.textVersion && exactRecord.textVersion !== textVersion)
      return {
        gameId: id,
        turn: targetTurn,
        textVersion: exactRecord.textVersion || null,
        stale,
        receipt: exactRecord.data
      }
    }

    const state = await castStore.readState(id).catch(() => null)
    const fallback = state?.turnReceipts?.[String(targetTurn)] || null
    if (fallback) {
      // Self-heal turn data binding lazily for turns whose textVersion changed (e.g. proofread edit)
      castStore.saveTurnReceipts(id, {
        turn: targetTurn,
        data: fallback
      }).catch(() => null)
      return {
        gameId: id,
        turn: targetTurn,
        textVersion: cleanStr(textVersion) || fallback.textVersion || null,
        stale: false,
        receipt: fallback,
        recovered: true
      }
    }

    return {
      gameId: id,
      turn: targetTurn,
      textVersion: null,
      stale: false,
      receipt: null
    }
  }))

  disposers.push(tavern.handle(`${name}/trigger-offscreen`, async ({ gameId } = {}) => {
    const id = requireGameId(gameId)
    const tickResult = await offscreenEngine.runManualTick({ gameId: id })
    const latestState = await castStore.readState(id)
    return {
      ...(await presentState(id, latestState)),
      tickResult
    }
  }))

  disposers.push(tavern.handle(`${name}/clear-hooks`, async ({ gameId, hookId } = {}) => {
    const id = requireGameId(gameId)
    const targetHookId = cleanStr(hookId)
    const nextState = await castStore.updateState(id, state => {
      const currentHooks = Array.isArray(state.pendingHooks) ? state.pendingHooks : []
      const nextHooks = targetHookId
        ? currentHooks.filter(h => h?.id !== targetHookId)
        : []
      return { ...state, pendingHooks: nextHooks }
    })
    if (!targetHookId) offscreenEngine.clearGame(id)
    await publishGroupState(id, nextState)
    return presentState(id, nextState)
  }))

  if (typeof tavern.onTurnSettled === 'function') {
    disposers.push(tavern.onTurnSettled(snapshot => dmOrchestrator.onTurnSettled(snapshot)))
  }

  if (typeof tavern.onTimelineChanged === 'function') {
    disposers.push(tavern.onTimelineChanged(event => timelineSync.onTimelineChanged(event)))
  }

  if (typeof tavern.onGameRemoved === 'function') {
    disposers.push(tavern.onGameRemoved(({ gameId } = {}) => {
      if (!gameId) return
      latestContextByGame.delete(cleanStr(gameId))
      offscreenEngine.clearGame(gameId)
      dmOrchestrator.clearGame(gameId)
      actorPool.releaseGame(gameId)
      castStore.clearGame(gameId)
    }))
  }

  if (options.autoInstallBlankStage !== false) {
    Promise.resolve()
      .then(() => stageCardInstaller.ensureAutoInstalledOnBoot())
      .catch(() => {})
  }

  const cleanup = () => {
    if (globalThis[GROUP_CONTEXT_PROVIDER_SYMBOL] === contextProvider) {
      delete globalThis[GROUP_CONTEXT_PROVIDER_SYMBOL]
    }
    latestContextByGame.clear()
    while (disposers.length) {
      const off = disposers.pop()
      try { off?.() } catch {}
    }
    offscreenEngine.dispose()
    dmOrchestrator.dispose()
    actorPool.disposeAll()
    castStore.clearAll()
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => cleanup)
  }
}
