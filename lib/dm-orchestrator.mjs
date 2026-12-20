import { consultBatch } from './actor-pool.mjs'
import { fetchWitnessedTurns } from './timeline-sync.mjs'

export const MAX_SECTION_TEXT = 8000

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Derive short in-story aliases from a card display name (e.g. '越南情事之阮氏垂' -> ['阮氏垂', '垂']).
 */
export function deriveShortAliases(name) {
  const raw = cleanStr(name)
  if (!raw) return []
  const aliases = []
  const push = val => {
    const clean = cleanStr(val)
    if (clean && clean !== raw && !aliases.includes(clean)) aliases.push(clean)
  }

  let core = raw
  const prefixMatch = raw.match(/^[\u4e00-\u9fffA-Za-z0-9\s]{1,16}[之·・\-：:]([\u4e00-\u9fffA-Za-z0-9\s]{2,12})$/)
  if (prefixMatch && prefixMatch[1]) {
    core = cleanStr(prefixMatch[1])
    push(core)
  }

  if (/^[\u4e00-\u9fff]{3,4}$/.test(core)) {
    if (core.length === 3 && core[1] === '氏') {
      push(core.slice(2))
    } else if (core.length === 4) {
      push(core.slice(2))
    } else if (core.length === 3) {
      push(core.slice(1))
    }
  }
  return aliases.slice(0, 4)
}

/**
 * Build a compact, read-only cross-plugin snapshot of the active group-dm cast & mode.
 */
export function buildGroupContextSnapshot(state) {
  return {
    version: 1,
    enabled: Boolean(state?.enabled),
    outputMode: state?.outputMode === 'bubbles' ? 'bubbles' : 'fused',
    locale: cleanStr(state?.locale) || 'zh-CN',
    characters: (Array.isArray(state?.characters) ? state.characters : []).map(c => {
      const mergedAliases = []
      const pushAlias = val => {
        const clean = cleanStr(val)
        if (clean && clean !== cleanStr(c.name) && !mergedAliases.includes(clean)) mergedAliases.push(clean)
      }
      if (Array.isArray(c.aliases)) {
        for (const a of c.aliases) pushAlias(a)
      }
      for (const a of deriveShortAliases(c.name)) pushAlias(a)
      return {
        id: cleanStr(c.id),
        name: cleanStr(c.name),
        aliases: mergedAliases.slice(0, 6),
        present: c.present !== false,
        brief: cleanStr(c.brief).slice(0, 120),
        emotion: cleanStr(c.emotion).slice(0, 40)
      }
    })
  }
}

/**
 * Cache-stable DM rules promptSection (constant when enabled).
 */
export function buildDmPromptSection(state) {
  if (!state?.enabled) return ''
  const lines = [
    '【群聊剧场 · DM 编排总则】',
    '你正在主持一个多角色独立演绎的群聊剧场。每位主要角色都由独立的角色子代理驱动，拥有各自独立记忆与认知边界。',
    '1. 先唤醒、后叙事：每当在场角色需要开口、动作或对当前局势做出反应时，必须先调用 consult_characters 工具唤醒相关在场角色，再根据返回的角色台词与行动来撰写本轮正文；收到角色回执后，务必立即调用 submit_story 提交最终正文，切勿在工具外输出普通文本。',
    '2. 严格认知与空间隔离：调用 consult_characters 时，scene_context 只能描述受唤角色此时此刻在同一视野／空间内能直接看到、听到、感知到的公开情境与玩家行动。若在场角色分处不同封闭空间（如包间内 vs 店门外），严禁把闭室内部细节写入门外角色共用上下文，应使用 character_ids 仅唤醒能感知该空间的角色（或分次传入各自可见的 scene_context）。',
    '3. 尊重独立人格与留白：不要替未唤醒或已离场的角色擅自发言；若某角色在回执中表示 wants_to_leave 为 true，应在正文中自然体现其离开倾向或告别。',
    '4. 内心独白不可直泄：角色返回的 inner_thought_private 仅作 DM 把握潜台词与微表情之用，严禁让其他角色直接听见或点破其内心独白。'
  ]
  const hasExtracted = Array.isArray(state.characters) && state.characters.some(c => c?.sourceType === 'extracted')
  if (hasExtracted) {
    lines.push(
      '5. 【多角底座剥离模式】当前阵容包含从多角色底座卡剥离出的独立角色：这些已剥离角色由各自的独立子代理全权演绎。请将底座卡仅视为世界观、场景规则与旁白舞台，绝不要跳过 consult_characters 直接替已剥离角色代写发言、动作或心理活动。'
    )
  } else if (state.ignoreBasePersona === true) {
    lines.push(
      '5. 【忽略底座单角设定覆写】当前对局以群聊阵容为唯一角色权威：请将开局底座人物卡中的单角性格、口癖或原定女主角剧情仅视为可选背景风味，绝不让底座单角抢戏或覆盖 consult_characters 返回的角色演绎。'
    )
  }
  return lines.join('\n')
}

/**
 * Dynamic per-turn DM context (cast roster + active output mode + hooks).
 */
export function buildDmTurnSection(state) {
  if (!state?.enabled) return ''

  const characters = Array.isArray(state.characters) ? state.characters : []
  const presentChars = characters.filter(c => c.present !== false)
  const offscreenChars = characters.filter(c => c.present === false)

  const formatCharLine = c => {
    const parts = [`- [${c.id}] ${c.name}`]
    if (cleanStr(c.brief)) parts.push(cleanStr(c.brief))
    if (cleanStr(c.emotion)) parts.push(`当前情绪：${cleanStr(c.emotion)}`)
    if (c.agenda?.active && cleanStr(c.agenda.title)) {
      parts.push(`暗线目标：${cleanStr(c.agenda.title)}（${c.agenda.progress}/${c.agenda.max}）`)
    }
    if (c.lastWantsToLeave) parts.push('（上轮已有离场倾向）')
    return parts.join(' ｜ ')
  }

  const lines = ['【群聊剧场 · 本轮阵容与输出规则】']

  if (presentChars.length > 0) {
    lines.push('在场角色（可通过 consult_characters 唤醒）：', ...presentChars.map(formatCharLine))
  } else {
    lines.push('在场角色：当前无在场角色（请勿强行替未出场角色发言）。')
  }

  if (offscreenChars.length > 0) {
    lines.push(
      '',
      '离场角色（当前不在现场，不得对其透露现场事件，也不要替其发言）：',
      ...offscreenChars.map(c => `- [${c.id}] ${c.name}${cleanStr(c.brief) ? ' ｜ ' + cleanStr(c.brief) : ''}`)
    )
  }

  lines.push('', `每次 consult_characters 最多唤醒 ${state.maxWakePerTurn || 3} 名在场角色。`)

  if (state.antiSpoiler) {
    lines.push('防剧透模式已开启：角色内心独白已隐藏在后台记录中，请仅依据角色的 action_and_speech 与情绪标签进行叙事。')
  }

  if (state.outputMode === 'bubbles') {
    lines.push(
      '',
      '【输出模式：气泡群聊（bubbles）】',
      '请先用简短的旁白描写场景变化或环境动作（如有需要），随后为每一位在本轮发言/行动的在场角色单独输出一个标记块，格式必须严格如下：',
      '[[group_reply:<charId>]]',
      '<该角色的动作与台词>',
      '[[/group_reply]]',
      '注意：<charId> 必须精确使用上方阵容中 [] 内的角色 id；不要把多个角色的发言混在同一个 [[group_reply:...]] 块内。'
    )
  } else {
    lines.push(
      '',
      '【输出模式：融合叙事（fused）】',
      '请将唤醒到的各角色 action_and_speech 自然融入同一段连贯的第三人称场景正文中，兼顾互动节奏、镜头衔接与环境氛围，不要输出机械的 JSON 或 [[group_reply:...]] 标签。'
    )
  }

  if (cleanStr(state.locale) === 'zh-TW') {
    lines.push('', '输出字形：请统一使用繁体中文（正体中文）撰写正文与对白，避免简繁混用。')
  }

  if (Array.isArray(state.pendingHooks) && state.pendingHooks.length > 0) {
    const hooks = state.pendingHooks
      .slice(-5)
      .map(h => `- ${cleanStr(h.actorName) || '幕后'}：${cleanStr(h.text || h.summary)}`)
      .filter(Boolean)
    if (hooks.length > 0) {
      lines.push('', '【待自然切入的幕后事件线索（仅作场景触发参考）】', ...hooks)
    }
  }

  return lines.join('\n').slice(0, MAX_SECTION_TEXT)
}

function selectTargetCharacters(presentChars, requestedIds, maxWake) {
  if (!Array.isArray(requestedIds) || requestedIds.length === 0) {
    return presentChars.slice(0, maxWake)
  }
  const picked = []
  const seen = new Set()
  for (const rawRef of requestedIds) {
    const ref = cleanStr(String(rawRef ?? ''))
    if (!ref) continue
    const found = presentChars.find(c => c.id === ref || c.name === ref)
    if (found && !seen.has(found.id)) {
      seen.add(found.id)
      picked.push(found)
      if (picked.length >= maxWake) break
    }
  }
  return picked.length > 0 ? picked : presentChars.slice(0, maxWake)
}

export function createDmOrchestrator({
  tavern,
  castStore,
  actorPool,
  timelineSync,
  offscreenEngine,
  perActorTimeoutMs,
  onStatePublished
}) {
  // Staged receipts keyed by gameId: saveTurnData cannot be called while the foreground tool is in-flight.
  const pendingReceipts = new Map()
  // Recent committed receipts keyed by gameId -> Map<turn, receipt> for post-edit rebinding.
  const recentReceipts = new Map()
  // Per-game serialization queue so concurrent settle & post-edit rebind calls never interleave.
  const settleQueues = new Map()

  function enqueueSettle(gameId, work) {
    const id = cleanStr(gameId)
    if (!id) return Promise.resolve().then(work)
    const prev = settleQueues.get(id) || Promise.resolve()
    const next = prev.then(work, work)
    const settled = next.catch(() => {})
    settleQueues.set(id, settled)
    return next.finally(() => {
      if (settleQueues.get(id) === settled) settleQueues.delete(id)
    })
  }

  async function publishContextOutput(gameId, turn, state) {
    if (!state || typeof tavern.publishOutput !== 'function') return
    const t = Number(turn)
    if (!Number.isSafeInteger(t) || t < 1) return
    await tavern.publishOutput({
      gameId,
      turn: t,
      name: 'group-context',
      value: buildGroupContextSnapshot(state)
    }).catch(() => {})
  }

  async function saveTurnReceiptsWithRetry(gameId, turn, textVersion, receipt) {
    try {
      const saved = await castStore.saveTurnReceipts(gameId, {
        turn,
        ...(textVersion ? { textVersion } : {}),
        data: receipt
      })
      return saved?.textVersion || textVersion || ''
    } catch (err) {
      const msg = String(err?.message || err)
      const isStale = err?.code === 'TAVERN_PLUGIN_STALE_VERSION' || /stale|textVersion|版本/i.test(msg)
      if (!isStale) return textVersion || ''
      const ts = await tavern.getTurnState?.({ gameId }).catch(() => null)
      const latestVer = Number(ts?.turn) === Number(turn) ? cleanStr(ts?.textVersion) : ''
      const reboundReceipt = latestVer
        ? { ...receipt, textVersion: latestVer }
        : receipt
      const saved2 = await castStore.saveTurnReceipts(gameId, {
        turn,
        data: reboundReceipt
      }).catch(() => null)
      return saved2?.textVersion || latestVer || textVersion || ''
    }
  }

  function rememberRecentReceipt(gameId, turn, receipt) {
    const id = cleanStr(gameId)
    const t = Number(turn)
    if (!id || !Number.isSafeInteger(t) || t < 1 || !receipt) return
    let map = recentReceipts.get(id)
    if (!map) {
      map = new Map()
      recentReceipts.set(id, map)
    }
    map.set(t, receipt)
    if (map.size > 32) {
      const oldest = map.keys().next().value
      if (oldest !== undefined) map.delete(oldest)
    }
  }

  function pruneReceiptsFrom(gameId, fromTurn) {
    const id = cleanStr(gameId)
    if (!id) return
    const map = recentReceipts.get(id)
    if (!map) return
    const cutoff = Number(fromTurn)
    if (!Number.isSafeInteger(cutoff) || cutoff < 1) {
      recentReceipts.delete(id)
      return
    }
    for (const t of Array.from(map.keys())) {
      if (t >= cutoff) map.delete(t)
    }
  }

  const disposers = []

  disposers.push(tavern.promptSection({
    name: 'group-dm-rules',
    target: 'story',
    async text({ gameId } = {}) {
      if (!gameId) return ''
      const state = await castStore.readState(gameId).catch(() => null)
      return buildDmPromptSection(state)
    }
  }))

  disposers.push(tavern.turnSection({
    name: 'group-dm-cast',
    position: 'after',
    target: 'story',
    async text({ gameId } = {}) {
      if (!gameId) return ''
      const state = await castStore.readState(gameId).catch(() => null)
      return buildDmTurnSection(state)
    }
  }))

  disposers.push(tavern.registerTool({
    name: 'consult_characters',
    description: '并行唤醒本轮需要发言或反应的在场角色子代理，收集各自严格基于其亲历认知的反应、动作、台词与情绪。',
    modes: ['story'],
    timeoutMs: 120000,
    instruction: '当群聊剧场启用且有在场角色需要互动、发言或反应时，先调用 consult_characters 收集在场角色回应，再写本轮正文。',
    parameters: {
      type: 'object',
      properties: {
        character_ids: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：指定本轮唤醒的在场角色 id 列表；留空则按顺序唤醒在场角色（不超过 maxWakePerTurn）。'
        },
        scene_context: {
          type: 'string',
          description: '当前在场角色能直接感知到的场景、玩家行动与事件摘要；严禁包含离场角色的秘密或未见证剧情。'
        },
        focus: {
          type: 'string',
          description: '可选：希望角色重点回应的话题、矛盾或行动焦点。'
        }
      },
      required: ['scene_context']
    },
    async when({ agent } = {}) {
      const gameId = cleanStr(agent?.session?.id)
      if (!gameId) return false
      const state = await castStore.readState(gameId).catch(() => null)
      return Boolean(state?.enabled && state.characters.some(c => c.present !== false))
    },
    async execute(args = {}, exec = {}) {
      const gameId = cleanStr(exec?.agent?.session?.id) || cleanStr(exec?.gameId)
      if (!gameId) throw new Error('consult_characters 缺少有效的 gameId')
      const signal = exec?.signal

      const state = await castStore.readState(gameId)
      if (!state?.enabled) {
        return JSON.stringify({ ok: false, error: '群聊剧场当前未在本局启用。' })
      }

      const presentChars = state.characters.filter(c => c.present !== false)
      if (presentChars.length === 0) {
        return JSON.stringify({ ok: false, error: '当前没有在场角色可唤醒。' })
      }

      const maxWake = Math.max(1, Math.min(8, Number(state.maxWakePerTurn) || 3))
      const targets = selectTargetCharacters(presentChars, args?.character_ids, maxWake)
      const sceneContext = cleanStr(args?.scene_context)
      const focus = cleanStr(args?.focus)

      const turnState = await tavern.getTurnState?.({ gameId }).catch(() => null)
      const currentCommittedTurn = Number.isSafeInteger(Number(turnState?.turn)) ? Number(turnState.turn) : 0

      // Ensure compiled cards & prepare strictly epistemic-isolated deltas per character
      const compiledMap = new Map()
      const deltaStoriesByCharId = new Map()
      const rebuildRecapByCharId = new Map()

      await Promise.all(targets.map(async char => {
        let compiled = typeof castStore.getCompiledForCharacter === 'function'
          ? castStore.getCompiledForCharacter(char, gameId)
          : castStore.getCompiledCard(char.cardId, gameId)
        if (!compiled) {
          compiled = typeof castStore.ensureCompiledForCharacter === 'function'
            ? await castStore.ensureCompiledForCharacter({ gameId, char }).catch(() => null)
            : await castStore.ensureCompiledCard({ gameId, cardId: char.cardId }).catch(() => null)
        }
        if (compiled) compiledMap.set(char.id, compiled)

        if (char.needsRebuild) {
          const recap = await timelineSync.buildRebuildRecap({
            gameId,
            char,
            upToTurn: currentCommittedTurn + 1
          })
          rebuildRecapByCharId.set(char.id, recap)
          deltaStoriesByCharId.set(char.id, [])
        } else {
          const lastDelivered = Number(char.lastDeliveredTurn) || 0
          const unseenWitnessed = (Array.isArray(char.witnessedTurns) ? char.witnessedTurns : [])
            .filter(t => t > lastDelivered && t <= currentCommittedTurn)
          const deltaStories = unseenWitnessed.length > 0
            ? await fetchWitnessedTurns({ tavern, gameId, turns: unseenWitnessed })
            : []
          deltaStoriesByCharId.set(char.id, deltaStories)
        }
      }))

      const publishLive = livePayload => {
        if (typeof tavern.publishState !== 'function') return Promise.resolve()
        return tavern.publishState({ gameId, name: 'group-live', data: livePayload }).catch(() => {})
      }

      const results = await consultBatch({
        pool: actorPool,
        tavern,
        gameId,
        state,
        chars: targets,
        compiledMap,
        sceneContext,
        focus,
        mode: state.outputMode,
        deltaStoriesByCharId,
        rebuildRecapByCharId,
        signal,
        ...(perActorTimeoutMs !== undefined ? { perActorTimeoutMs } : {}),
        async onCompacted(compactedInfo) {
          if (!compactedInfo?.charId) return
          await castStore.updateCharacter(gameId, compactedInfo.charId, {
            memorySummary: compactedInfo.memorySummary,
            memberGen: compactedInfo.memberGen,
            needsRebuild: false,
            estimatedTokens: compactedInfo.baseTokens
          }).catch(() => null)
        },
        onLiveUpdate: publishLive
      })

      pendingReceipts.set(gameId, {
        stagedAt: Date.now(),
        sceneContext,
        focus,
        mode: state.outputMode,
        results
      })

      const payload = {
        ok: true,
        mode: state.outputMode,
        antiSpoiler: state.antiSpoiler === true,
        presentCount: presentChars.length,
        consultedCount: results.length,
        characters: results.map(r => ({
          charId: r.charId,
          name: r.name,
          ok: r.ok,
          ...(r.ok ? {
            emotion: r.parsed.emotion,
            action_and_speech: r.parsed.action_and_speech,
            ...(state.antiSpoiler ? {} : { inner_thought_private: r.parsed.inner_thought }),
            wants_to_leave: r.parsed.wants_to_leave
          } : {
            error: r.error
          })
        })),
        format_hint: state.outputMode === 'bubbles'
          ? '已收集本轮角色回应。请立即调用 submit_story 工具提交完整正文（切勿在工具外输出普通文本），并严格使用成对的 [[group_reply:<charId>]]...[[/group_reply]] 包裹每个角色的台词与动作。'
          : '已收集本轮角色回应。请立即调用 submit_story 工具提交融合后的完整正文（切勿在工具外输出普通文本）。'
      }

      return JSON.stringify(payload)
    }
  }))

  async function runTurnSettled(snapshot = {}) {
    const gameId = cleanStr(snapshot.gameId)
    const turn = Number(snapshot.turn)
    if (!gameId || !Number.isSafeInteger(turn) || turn < 1) return null

    const staged = pendingReceipts.get(gameId) || null

    const currentState = await castStore.readState(gameId).catch(() => null)
    const cachedReceipt = !staged
      ? (recentReceipts.get(gameId)?.get(turn) || currentState?.turnReceipts?.[String(turn)] || null)
      : null

    // Post-edit / autoproof second settle: re-bind existing turn receipt to the new textVersion
    // without re-running character witnessedTurns or privateNotes updates.
    if (!staged && cachedReceipt) {
      const currentRecord = await castStore.readTurnReceipts(gameId, turn).catch(() => null)
      const incomingVersion = cleanStr(snapshot.textVersion)
      const hasCurrentMatch = Boolean(
        currentRecord &&
        Number(currentRecord.turn) === turn &&
        (!incomingVersion || currentRecord.textVersion === incomingVersion)
      )
      if (hasCurrentMatch) {
        rememberRecentReceipt(gameId, turn, currentRecord.data || cachedReceipt)
        await publishContextOutput(gameId, turn, currentState)
        return { state: currentState, receipt: currentRecord.data || cachedReceipt, rebound: false }
      }

      const existingLogs = (
        currentRecord &&
        Number(currentRecord.turn) === turn &&
        Array.isArray(currentRecord.data?.offscreenLogs) &&
        currentRecord.data.offscreenLogs.length > 0
      )
        ? currentRecord.data.offscreenLogs
        : null

      const rebound = {
        ...cachedReceipt,
        turn,
        textVersion: incomingVersion || cleanStr(cachedReceipt.textVersion),
        settledAt: Number(snapshot.settledAt) || cachedReceipt.settledAt || Date.now(),
        ...(existingLogs && !cachedReceipt.offscreenLogs?.length ? { offscreenLogs: existingLogs } : {})
      }

      rememberRecentReceipt(gameId, turn, rebound)
      const boundVer = await saveTurnReceiptsWithRetry(gameId, turn, snapshot.textVersion, rebound)
      if (boundVer && rebound.textVersion !== boundVer) {
        rebound.textVersion = boundVer
        rememberRecentReceipt(gameId, turn, rebound)
      }

      const updatedState = await castStore.updateState(gameId, state => ({
        ...state,
        turnReceipts: {
          ...(state.turnReceipts || {}),
          [String(turn)]: rebound
        }
      })).catch(() => currentState)

      await publishContextOutput(gameId, turn, updatedState)

      if (typeof tavern.publishState === 'function') {
        await tavern.publishState({
          gameId,
          name: 'group-turn-saved',
          data: { turn, textVersion: rebound.textVersion || snapshot.textVersion || '', receipt: rebound }
        }).catch(() => {})
      }

      return { state: updatedState, receipt: rebound, rebound: true }
    }

    if (staged) pendingReceipts.delete(gameId)
    if (!currentState?.enabled && !staged) return null

    const resultByCharId = new Map((staged?.results || []).map(r => [r.charId, r]))
    const consumedHookIds = offscreenEngine?.consumeDeliveredHooks?.(gameId, turn) || []
    const consumedHookSet = new Set(consumedHookIds)

    let existingLogs = []
    if (staged) {
      const existingTurnRecord = await castStore.readTurnReceipts(gameId, turn).catch(() => null)
      if (
        existingTurnRecord &&
        Number(existingTurnRecord.turn) === turn &&
        Array.isArray(existingTurnRecord.data?.offscreenLogs) &&
        existingTurnRecord.data.offscreenLogs.length > 0
      ) {
        existingLogs = existingTurnRecord.data.offscreenLogs
      }
    }

    let receipt = staged
      ? {
          version: 1,
          turn,
          textVersion: cleanStr(snapshot.textVersion),
          settledAt: Number(snapshot.settledAt) || Date.now(),
          outputMode: staged.mode || currentState?.outputMode || 'fused',
          sceneContext: staged.sceneContext || '',
          focus: staged.focus || '',
          actors: staged.results.map(r => ({
            charId: r.charId,
            name: r.name,
            avatarUrl: r.avatarUrl,
            ok: r.ok,
            model: r.model,
            traceSessionId: r.traceSessionId,
            durationMs: r.durationMs,
            error: r.error || '',
            emotion: r.parsed?.emotion || '',
            innerThought: r.parsed?.inner_thought || '',
            actionAndSpeech: r.parsed?.action_and_speech || '',
            privateNoteUpdate: r.parsed?.private_note_update || '',
            wantsToLeave: Boolean(r.parsed?.wants_to_leave)
          })),
          ...(existingLogs.length > 0 ? { offscreenLogs: existingLogs } : {})
        }
      : null

    if (receipt) {
      rememberRecentReceipt(gameId, turn, receipt)
    }

    const nextState = await castStore.updateState(gameId, state => {
      if (!state.enabled && !staged && consumedHookSet.size === 0) return null
      const nextCharacters = state.characters.map(char => {
        const isPresent = char.present !== false
        const res = resultByCharId.get(char.id)

        let witnessedTurns = Array.isArray(char.witnessedTurns) ? char.witnessedTurns.slice() : []
        let lastWitnessedTurn = Number(char.lastWitnessedTurn) || 0
        if (isPresent) {
          if (!witnessedTurns.includes(turn)) {
            witnessedTurns.push(turn)
            witnessedTurns.sort((a, b) => a - b)
          }
          lastWitnessedTurn = Math.max(lastWitnessedTurn, turn)
        }

        if (!res || !res.ok) {
          return isPresent
            ? { ...char, witnessedTurns, lastWitnessedTurn }
            : char
        }

        const nextNotes = Array.isArray(char.privateNotes) ? char.privateNotes.slice() : []
        const noteText = cleanStr(res.parsed?.private_note_update)
        if (noteText) {
          nextNotes.push({ turn, text: noteText.slice(0, 400) })
        }

        const compacted = res.compacted
        const baseTokens = compacted
          ? (Number(compacted.baseTokens) || 0)
          : (res.needsRebuildCleared ? 0 : (Number(char.estimatedTokens) || 0))

        return {
          ...char,
          ...(compacted ? {
            memberGen: Math.max(Number(char.memberGen) || 1, Number(compacted.memberGen) || 1),
            memberKey: compacted.memberKey || char.memberKey,
            memorySummary: compacted.memorySummary ?? char.memorySummary
          } : {}),
          witnessedTurns,
          lastWitnessedTurn,
          lastDeliveredTurn: Math.max(Number(char.lastDeliveredTurn) || 0, Number(res.deliveredUpToTurn) || 0),
          needsRebuild: (res.needsRebuildCleared || compacted) ? false : char.needsRebuild,
          emotion: cleanStr(res.parsed?.emotion) || char.emotion,
          lastWantsToLeave: Boolean(res.parsed?.wants_to_leave),
          estimatedTokens: baseTokens + (Number(res.addedTokens) || 0),
          privateNotes: nextNotes.slice(-24)
        }
      })

      const nextPendingHooks = consumedHookSet.size > 0
        ? (Array.isArray(state.pendingHooks) ? state.pendingHooks : []).filter(h => !consumedHookSet.has(h?.id))
        : state.pendingHooks

      if (staged && receipt) {
        receipt.outputMode = staged.mode || state.outputMode
      }

      return {
        ...state,
        pendingHooks: nextPendingHooks,
        ...(receipt ? {
          turnReceipts: {
            ...(state.turnReceipts || {}),
            [String(turn)]: receipt
          }
        } : {}),
        characters: nextCharacters
      }
    })

    if (receipt) {
      const boundVer = await saveTurnReceiptsWithRetry(gameId, turn, snapshot.textVersion, receipt)
      if (boundVer && receipt.textVersion !== boundVer) {
        receipt.textVersion = boundVer
        rememberRecentReceipt(gameId, turn, receipt)
        await castStore.updateState(gameId, state => ({
          ...state,
          turnReceipts: {
            ...(state.turnReceipts || {}),
            [String(turn)]: receipt
          }
        })).catch(() => null)
      }
    }

    await publishContextOutput(gameId, turn, nextState)

    if (typeof tavern.publishState === 'function') {
      await tavern.publishState({ gameId, name: 'group-live', data: null }).catch(() => {})
      if (receipt) {
        await tavern.publishState({
          gameId,
          name: 'group-turn-saved',
          data: { turn, textVersion: receipt.textVersion || snapshot.textVersion || '', receipt }
        }).catch(() => {})
      }
    }

    await onStatePublished?.(gameId, nextState)
    return { state: nextState, receipt }
  }

  function onTurnSettled(snapshot = {}) {
    const gameId = cleanStr(snapshot?.gameId)
    if (!gameId) return Promise.resolve(null)
    return enqueueSettle(gameId, () => runTurnSettled(snapshot))
  }

  async function runRebindEditedTurn({ gameId, turn } = {}) {
    const cleanGameId = cleanStr(gameId)
    if (!cleanGameId) return null

    const ts = await tavern.getTurnState?.({ gameId: cleanGameId }).catch(() => null)
    let targetTurn = Number(turn)
    if (!Number.isSafeInteger(targetTurn) || targetTurn < 1) {
      targetTurn = Number(ts?.turn) || 0
    }
    if (!Number.isSafeInteger(targetTurn) || targetTurn < 1) return null

    const liveTextVersion = Number(ts?.turn) === targetTurn ? cleanStr(ts?.textVersion) : ''
    const currentState = await castStore.readState(cleanGameId).catch(() => null)
    const cached = recentReceipts.get(cleanGameId)?.get(targetTurn)
      || currentState?.turnReceipts?.[String(targetTurn)]
      || null
    if (!cached) return null

    const existing = await castStore.readTurnReceipts(cleanGameId, targetTurn).catch(() => null)
    if (
      existing &&
      Number(existing.turn) === targetTurn &&
      existing.data &&
      (!liveTextVersion || existing.textVersion === liveTextVersion)
    ) {
      rememberRecentReceipt(cleanGameId, targetTurn, existing.data)
      await publishContextOutput(cleanGameId, targetTurn, currentState)
      return existing.data
    }

    const rebound = {
      ...cached,
      turn: targetTurn,
      textVersion: liveTextVersion || cleanStr(cached.textVersion)
    }
    rememberRecentReceipt(cleanGameId, targetTurn, rebound)
    const boundVer = await saveTurnReceiptsWithRetry(cleanGameId, targetTurn, liveTextVersion || undefined, rebound)
    if (boundVer && rebound.textVersion !== boundVer) {
      rebound.textVersion = boundVer
      rememberRecentReceipt(cleanGameId, targetTurn, rebound)
    }

    await publishContextOutput(cleanGameId, targetTurn, currentState)

    if (typeof tavern.publishState === 'function') {
      await tavern.publishState({
        gameId: cleanGameId,
        name: 'group-turn-saved',
        data: { turn: targetTurn, textVersion: rebound.textVersion || '', receipt: rebound }
      }).catch(() => {})
    }

    return rebound
  }

  function rebindEditedTurn(opts = {}) {
    const cleanGameId = cleanStr(opts?.gameId)
    if (!cleanGameId) return Promise.resolve(null)
    return enqueueSettle(cleanGameId, () => runRebindEditedTurn(opts))
  }

  function clearGame(gameId) {
    const id = cleanStr(gameId)
    pendingReceipts.delete(id)
    recentReceipts.delete(id)
    settleQueues.delete(id)
  }

  function dispose() {
    pendingReceipts.clear()
    recentReceipts.clear()
    settleQueues.clear()
    while (disposers.length) {
      const off = disposers.pop()
      try { off?.() } catch {}
    }
  }

  return {
    pendingReceipts,
    onTurnSettled,
    pruneReceiptsFrom,
    rebindEditedTurn,
    clearGame,
    dispose
  }
}
