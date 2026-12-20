import {
  buildActorOpening,
  buildActorSystemPrompt,
  estimateTokens,
  replaceMacros,
  searchCharacterLore,
  stripPromptDirectives,
  truncateToTokenBudget
} from './card-compiler.mjs'
import { makeMemberKey } from './cast-store.mjs'

export const DEFAULT_ACTOR_TIMEOUT_MS = 45000
export const COMPACT_TOKEN_THRESHOLD = 25000
export const COMPACT_SUMMARY_MAX_TOKENS = 1200
export const DEFAULT_LORE_LIMIT = 2
export const MAX_LORE_ENTRY_CHARS = 800

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function stripCodeFences(text) {
  const trimmed = cleanStr(text)
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  if (fenced) return fenced[1].trim()
  return trimmed
}

function extractFirstJsonObject(text) {
  const input = String(text || '')
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}') {
      if (depth > 0) {
        depth--
        if (depth === 0 && start >= 0) {
          return input.slice(start, i + 1)
        }
      }
    }
  }
  return ''
}

/**
 * Resiliently parse an actor subagent JSON response.
 * Strips markdown code fences, extracts the first balanced {...} block,
 * and falls back gracefully to plain text action_and_speech.
 */
export function parseActorJson(rawText) {
  const source = cleanStr(rawText)
  const fallback = {
    inner_thought: '',
    emotion: '',
    action_and_speech: source,
    private_note_update: '',
    wants_to_leave: false
  }
  if (!source) return fallback

  const unfenced = stripCodeFences(source)
  const candidates = [unfenced]
  const extracted = extractFirstJsonObject(unfenced) || extractFirstJsonObject(source)
  if (extracted && extracted !== unfenced) candidates.push(extracted)

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const obj = JSON.parse(candidate)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue
      const innerThought = cleanStr(obj.inner_thought ?? obj.innerThought ?? obj.thought ?? '')
      const emotion = cleanStr(obj.emotion ?? obj.mood ?? '').slice(0, 40)
      const actionAndSpeech = cleanStr(
        obj.action_and_speech ?? obj.actionAndSpeech ?? obj.reply ?? obj.speech ?? obj.response ?? ''
      )
      const privateNoteUpdate = cleanStr(obj.private_note_update ?? obj.privateNoteUpdate ?? obj.note ?? '')
      const wantsToLeave = Boolean(obj.wants_to_leave ?? obj.wantsToLeave ?? false)
      return {
        inner_thought: innerThought,
        emotion,
        action_and_speech: actionAndSpeech || (innerThought ? '' : source),
        private_note_update: privateNoteUpdate,
        wants_to_leave: wantsToLeave
      }
    } catch {
      // try next candidate
    }
  }

  return fallback
}

export function combineSignals(parentSignal, timeoutMs) {
  const signals = []
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    signals.push(AbortSignal.timeout(timeoutMs))
  }
  if (parentSignal) signals.push(parentSignal)
  if (signals.length === 0) return undefined
  if (signals.length === 1) return signals[0]
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any(signals)
  }
  // Fallback for older Node environments
  const controller = new AbortController()
  const onAbort = event => controller.abort(event?.target?.reason)
  for (const sig of signals) {
    if (sig.aborted) {
      controller.abort(sig.reason)
      break
    }
    sig.addEventListener('abort', onAbort, { once: true })
  }
  return controller.signal
}

function normalizeSelection(candidate) {
  if (!candidate || !candidate.provider || !candidate.model) return null
  return {
    provider: String(candidate.provider),
    model: String(candidate.model),
    ...(candidate.reasoningEffort ? { reasoningEffort: String(candidate.reasoningEffort) } : {})
  }
}

export function resolveSelection(char, state) {
  const candidate = (char?.model?.provider && char?.model?.model)
    ? char.model
    : (state?.defaultModel?.provider && state?.defaultModel?.model ? state.defaultModel : null)
  return normalizeSelection(candidate)
}

export function resolveCompactionSelection(char, state, explicitSelection) {
  return normalizeSelection(explicitSelection) ||
    normalizeSelection(state?.defaultModel) ||
    resolveSelection(char, state)
}

/**
 * Build a character-scoped `read_own_lore` tool when the character has non-prefix lore entries.
 */
export function createReadOwnLoreTool(profile, { limit = DEFAULT_LORE_LIMIT, maxEntryChars = MAX_LORE_ENTRY_CHARS } = {}) {
  const loreEntries = Array.isArray(profile?.loreEntries) ? profile.loreEntries : []
  if (loreEntries.length === 0) return null

  const macroOpts = {
    charName: cleanStr(profile?.name) || '角色',
    playerName: cleanStr(profile?.playerName) || '你'
  }
  const safeMaxChars = Number.isFinite(Number(maxEntryChars)) && Number(maxEntryChars) > 0
    ? Number(maxEntryChars)
    : MAX_LORE_ENTRY_CHARS

  return {
    name: 'read_own_lore',
    description: '【按需节制使用】仅当本轮确实需要核对不确定的专有名词、价格、地点或隐秘背景细节时才调用；若日常对话已足够自然，请直接输出 JSON，不要为查而查。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '要检索的人物、地点、术语或事件关键词'
        }
      },
      required: ['query']
    },
    async execute(args = {}) {
      const query = cleanStr(args?.query)
      if (!query) {
        return JSON.stringify({ ok: false, error: '请提供检索关键词 query', matches: [] })
      }
      const rawMatches = searchCharacterLore(loreEntries, query, limit)
      const matches = rawMatches.map(m => {
        const cleanedContent = stripPromptDirectives(replaceMacros(m.content, macroOpts))
        const content = cleanedContent.length > safeMaxChars
          ? `${cleanedContent.slice(0, safeMaxChars)}…`
          : cleanedContent
        return {
          id: m.id,
          title: stripPromptDirectives(replaceMacros(m.title, macroOpts)),
          content,
          score: m.score
        }
      })
      return JSON.stringify({
        ok: true,
        query,
        totalEntries: loreEntries.length,
        matches
      })
    }
  }
}

function buildOpeningRecapContext(char, rebuildRecap = '') {
  const explicit = cleanStr(rebuildRecap)
  if (explicit) return explicit

  const summary = cleanStr(char?.memorySummary)
  if (!summary) return ''

  const sections = [`【此前记忆摘要】\n${summary}`]
  const notes = (Array.isArray(char?.privateNotes) ? char.privateNotes : [])
    .slice(-8)
    .map(n => {
      const text = cleanStr(n?.text)
      if (!text) return ''
      return n?.turn ? `[第 ${n.turn} 轮] ${text}` : text
    })
    .filter(Boolean)
  if (notes.length > 0) {
    sections.push(`【你的私人笔记】\n${notes.join('\n')}`)
  }
  return sections.join('\n\n')
}

function buildCompactPrompt(char) {
  const lines = [
    `请以「${cleanStr(char?.name) || '角色'}」的第一人称笔记视角，将你截至目前的全部个人记忆、关系变化、约定/承诺、秘密与待办事项压缩整理为一份精炼的记忆摘要（不超过 1,200 tokens，纯文本分条或分段，不要输出 JSON）。`,
    '要求：',
    '1. 严格保留只属于你亲历或私密掌握的事实、立场、怀疑对象、承诺与未解线索；',
    '2. 去除冗余修饰与重复寒暄，按「核心关系」「关键经历」「约定与秘密」「当前目标」简明归档。'
  ]
  if (cleanStr(char?.memorySummary)) {
    lines.push('', `【此前已有摘要（需合并更新）】\n${cleanStr(char.memorySummary)}`)
  }
  const notes = (Array.isArray(char?.privateNotes) ? char.privateNotes : [])
    .slice(-12)
    .map(n => (n?.turn ? `[第 ${n.turn} 轮] ` : '') + cleanStr(n?.text))
    .filter(Boolean)
  if (notes.length > 0) {
    lines.push('', `【近期私人笔记】\n${notes.join('\n')}`)
  }
  return lines.join('\n')
}

/**
 * Soft-cap auto-compaction & session rotation when a character's estimatedTokens >= threshold.
 * Fails gracefully so a compaction error never crashes the turn.
 */
export async function maybeCompactCharacter({
  pool,
  tavern,
  gameId,
  state,
  char,
  compiled,
  selection,
  signal,
  threshold = COMPACT_TOKEN_THRESHOLD
} = {}) {
  const effectiveThreshold = Number.isFinite(Number(threshold)) && Number(threshold) > 0
    ? Number(threshold)
    : COMPACT_TOKEN_THRESHOLD
  const currentTokens = Number(char?.estimatedTokens) || 0
  if (!char || currentTokens < effectiveThreshold) {
    return { compacted: false, char }
  }

  const profile = compiled || {
    name: char.name,
    prefix: `### 角色姓名\n${char.name}\n\n### 核心设定\n${char.brief || char.name}`,
    prefixTokens: Number(char.compiledMeta?.prefixTokens) || estimateTokens(char.brief || char.name),
    hasLoreEntries: false,
    loreEntries: [],
    loreIndexText: ''
  }

  const oldMemberKey = cleanStr(char.memberKey) || makeMemberKey(char.id, char.memberGen || 1)
  const compactSelection = resolveCompactionSelection(char, state, selection)
  const compactSignal = combineSignals(signal, DEFAULT_ACTOR_TIMEOUT_MS)

  const runCompactTask = async () => {
    compactSignal?.throwIfAborted()
    const response = await tavern.runTask({
      gameId,
      member: oldMemberKey,
      history: 'conversation',
      system: `你是负责为「${cleanStr(char.name) || '角色'}」归档私人记忆的记忆整理员。请严格保留其第一人称认知边界内的关键信息，输出简洁忠实的记忆摘要。`,
      async opening() {
        return buildActorOpening(profile, buildOpeningRecapContext(char))
      },
      prompt: buildCompactPrompt(char),
      ...(compactSelection ? { selection: compactSelection } : {}),
      ...(compactSignal ? { signal: compactSignal } : {}),
      maxToolCalls: 0,
      taskName: 'group-compact',
      title: (`群聊记忆压缩 · ${cleanStr(char.name) || char.id}`).slice(0, 40)
    })

    const rawSummary = cleanStr(response?.text)
    if (!rawSummary) {
      throw new Error('记忆压缩返回了空摘要')
    }
    const summary = truncateToTokenBudget(rawSummary, COMPACT_SUMMARY_MAX_TOKENS).slice(0, 2400)
    const nextGen = (Number(char.memberGen) || 1) + 1
    const nextMemberKey = makeMemberKey(char.id, nextGen)
    const prefixTokens = Number(profile.prefixTokens ?? char.compiledMeta?.prefixTokens) || 0
    const nextTokens = prefixTokens + estimateTokens(summary)

    const nextChar = {
      ...char,
      memorySummary: summary,
      memberGen: nextGen,
      memberKey: nextMemberKey,
      needsRebuild: false,
      estimatedTokens: nextTokens
    }
    return {
      compacted: true,
      char: nextChar,
      oldMemberKey,
      summary,
      memberGen: nextGen,
      memberKey: nextMemberKey,
      estimatedTokens: nextTokens
    }
  }

  try {
    const result = pool
      ? await pool.enqueue(gameId, oldMemberKey, char.name, runCompactTask)
      : await runCompactTask()
    if (pool && oldMemberKey) {
      pool.releaseMember(gameId, oldMemberKey)
    }
    return result
  } catch (error) {
    // Graceful degradation: log warning and proceed with existing session without crashing the turn.
    console.warn?.(`[dsh-tavern-group-dm] 角色 ${char.name} 记忆压缩失败，已跳过本轮压缩:`, error?.message || error)
    return {
      compacted: false,
      char,
      error: String(error?.message || error || '记忆压缩失败')
    }
  }
}

export function buildActorTurnPrompt({ char, sceneContext, focus, mode, deltaStories, locale }) {
  const sections = []

  if (Array.isArray(deltaStories) && deltaStories.length > 0) {
    const storyLines = deltaStories.map(item => `【第 ${item.turn} 轮·你亲历的已发生剧情】\n${cleanStr(item.text)}`)
    sections.push(`## 自上次发言后你亲历的新剧情\n${storyLines.join('\n\n')}`)
  }

  const statusHints = []
  if (cleanStr(char?.brief)) statusHints.push(`简述定位：${cleanStr(char.brief)}`)
  if (cleanStr(char?.emotion)) statusHints.push(`上一轮情绪：${cleanStr(char.emotion)}`)
  if (char?.agenda?.active && cleanStr(char.agenda.title)) {
    statusHints.push(`当前个人目标：${cleanStr(char.agenda.title)}（进度 ${char.agenda.progress}/${char.agenda.max}）`)
  }
  if (statusHints.length > 0) {
    sections.push(`## 角色当前状态提醒\n${statusHints.join('\n')}`)
  }

  sections.push(`## 本轮在场情境（DM 同步）\n${cleanStr(sceneContext) || '（等待角色反应）'}`)
  if (cleanStr(focus)) {
    sections.push(`## 本轮互动焦点\n${cleanStr(focus)}`)
  }

  const modeHint = mode === 'bubbles'
    ? '当前输出模式为「气泡群聊」：action_and_speech 请保持自然、适合在对话气泡中直接展示的口语化动作与台词（简练传神，不替他人接戏）。'
    : '当前输出模式为「融合叙事」：action_and_speech 请给出清晰的动作神态与台词，便于 DM 编织进同一段连贯正文。'
  const localeHint = cleanStr(locale) === 'zh-TW'
    ? '\n请统一使用繁体中文（正体中文）输出台词与动作描写。'
    : ''

  sections.push(
    `## 输出要求\n${modeHint}${localeHint}\n只描写你自己的动作、神态与台词，严禁替其他角色或玩家接戏。\n请严格输出合法 JSON 对象，包含 inner_thought、emotion、action_and_speech、private_note_update、wants_to_leave 五个字段。`
  )

  return sections.join('\n\n')
}

/**
 * Central ActorPool managing dynamic tavern.member() lifetimes and per-character async mutexes.
 */
export function createActorPool({ tavern }) {
  // Map<memberKey, { release: Function, chain: Promise, games: Set<string>, title: string }>
  const members = new Map()

  function ensureMember(gameId, memberKey, name) {
    const key = cleanStr(memberKey)
    if (!key) throw new Error('memberKey 不能为空')
    let entry = members.get(key)
    if (!entry) {
      const title = (`群聊 · ${cleanStr(name) || key}`).slice(0, 40)
      const release = tavern.member({ name: key, title })
      entry = {
        memberKey: key,
        title,
        release: typeof release === 'function' ? release : () => {},
        chain: Promise.resolve(),
        games: new Set()
      }
      members.set(key, entry)
    }
    if (gameId) entry.games.add(String(gameId))
    return entry
  }

  function enqueue(gameId, memberKey, name, work) {
    const entry = ensureMember(gameId, memberKey, name)
    const run = entry.chain.then(work, work)
    entry.chain = run.catch(() => {})
    return run
  }

  function releaseMember(gameId, memberKey) {
    const key = cleanStr(memberKey)
    const entry = members.get(key)
    if (!entry) return
    if (gameId) entry.games.delete(String(gameId))
    if (!gameId || entry.games.size === 0) {
      members.delete(key)
      void entry.chain.finally(() => {
        try { entry.release() } catch {}
      })
    }
  }

  function releaseGame(gameId) {
    const gId = String(gameId || '')
    if (!gId) return
    for (const [key, entry] of Array.from(members.entries())) {
      if (!entry.games.has(gId)) continue
      entry.games.delete(gId)
      if (entry.games.size === 0) {
        members.delete(key)
        void entry.chain.finally(() => {
          try { entry.release() } catch {}
        })
      }
    }
  }

  function disposeAll() {
    for (const entry of members.values()) {
      try { entry.release() } catch {}
    }
    members.clear()
  }

  function size() {
    return members.size
  }

  return {
    members,
    ensureMember,
    enqueue,
    releaseMember,
    releaseGame,
    disposeAll,
    size
  }
}

export async function consultCharacter({
  pool,
  tavern,
  gameId,
  state,
  char,
  compiled,
  sceneContext,
  focus = '',
  mode = 'fused',
  deltaStories = [],
  rebuildRecap = '',
  signal,
  timeoutMs = DEFAULT_ACTOR_TIMEOUT_MS,
  compactThreshold = COMPACT_TOKEN_THRESHOLD,
  autoCompact = true,
  onCompacted,
  onStatus
}) {
  const startedAt = Date.now()
  let effectiveChar = char
  let compactedInfo = null

  if (autoCompact && (Number(char?.estimatedTokens) || 0) >= compactThreshold) {
    const compactOutcome = await maybeCompactCharacter({
      pool,
      tavern,
      gameId,
      state,
      char,
      compiled,
      signal,
      threshold: compactThreshold
    })
    if (compactOutcome.compacted) {
      effectiveChar = compactOutcome.char
      compactedInfo = {
        charId: effectiveChar.id,
        oldMemberKey: compactOutcome.oldMemberKey,
        memberGen: compactOutcome.memberGen,
        memberKey: compactOutcome.memberKey,
        memorySummary: compactOutcome.memorySummary,
        baseTokens: compactOutcome.estimatedTokens
      }
      await Promise.resolve(onCompacted?.(compactedInfo)).catch(() => {})
    }
  }

  const selection = resolveSelection(effectiveChar, state)
  const avatarUrl = cleanStr(effectiveChar.avatarUrl) || cleanStr(compiled?.imageUrl)

  const profile = compiled || {
    name: effectiveChar.name,
    prefix: `### 角色姓名\n${effectiveChar.name}\n\n### 核心设定\n${effectiveChar.brief || effectiveChar.name}`,
    prefixTokens: estimateTokens(effectiveChar.brief || effectiveChar.name),
    hasLoreEntries: false,
    loreEntries: [],
    loreIndexText: ''
  }

  const system = buildActorSystemPrompt(profile)
  const prompt = buildActorTurnPrompt({ char: effectiveChar, sceneContext, focus, mode, deltaStories, locale: state?.locale })
  const actorSignal = combineSignals(signal, timeoutMs)
  const readOwnLoreTool = createReadOwnLoreTool(profile)
  const tools = readOwnLoreTool ? [readOwnLoreTool] : []
  const openingContext = buildOpeningRecapContext(effectiveChar, rebuildRecap)

  const maxDeliveredFromDelta = Array.isArray(deltaStories) && deltaStories.length > 0
    ? Math.max(...deltaStories.map(s => Number(s.turn) || 0))
    : 0
  const deliveredUpToTurn = Math.max(
    Number(effectiveChar.lastDeliveredTurn) || 0,
    maxDeliveredFromDelta,
    effectiveChar.needsRebuild ? (Number(effectiveChar.lastWitnessedTurn) || 0) : 0
  )

  return pool.enqueue(gameId, effectiveChar.memberKey, effectiveChar.name, async () => {
    try {
      actorSignal?.throwIfAborted()
      onStatus?.({ status: 'thinking', charId: effectiveChar.id, name: effectiveChar.name })

      let openingUsed = false
      const taskTitle = (`群聊角色 · ${effectiveChar.name}`).slice(0, 40)
      const response = await tavern.runTask({
        gameId,
        member: effectiveChar.memberKey,
        history: 'conversation',
        system,
        async opening() {
          openingUsed = true
          return buildActorOpening(profile, openingContext)
        },
        prompt,
        ...(tools.length > 0 ? { tools } : {}),
        ...(selection ? { selection } : {}),
        ...(actorSignal ? { signal: actorSignal } : {}),
        maxToolCalls: 4,
        taskName: 'group-actor',
        title: taskTitle
      })

      const rawText = String(response?.text || '')
      const parsed = parseActorJson(rawText)
      const durationMs = Date.now() - startedAt
      const addedTokens = estimateTokens(prompt) + estimateTokens(rawText) +
        (openingUsed && !compactedInfo ? (Number(profile.prefixTokens) || 0) + estimateTokens(openingContext) : 0)

      onStatus?.({
        status: 'done',
        charId: effectiveChar.id,
        name: effectiveChar.name,
        emotion: parsed.emotion,
        durationMs
      })

      return {
        ok: true,
        charId: effectiveChar.id,
        name: effectiveChar.name,
        avatarUrl,
        model: selection,
        traceSessionId: cleanStr(response?.traceSessionId),
        parsed,
        rawText,
        durationMs,
        addedTokens,
        deliveredUpToTurn,
        needsRebuildCleared: effectiveChar.needsRebuild === true,
        compacted: compactedInfo
      }
    } catch (error) {
      const durationMs = Date.now() - startedAt
      const message = error?.name === 'TimeoutError' || actorSignal?.aborted && !signal?.aborted
        ? `角色 ${effectiveChar.name} 响应超时（>${Math.round(timeoutMs / 1000)}s）`
        : String(error?.message || error || '角色生成失败')
      onStatus?.({
        status: 'error',
        charId: effectiveChar.id,
        name: effectiveChar.name,
        error: message,
        durationMs
      })
      return {
        ok: false,
        charId: effectiveChar.id,
        name: effectiveChar.name,
        avatarUrl,
        model: selection,
        traceSessionId: cleanStr(error?.traceSessionId),
        parsed: null,
        rawText: '',
        durationMs,
        addedTokens: 0,
        deliveredUpToTurn: Number(effectiveChar.lastDeliveredTurn) || 0,
        needsRebuildCleared: false,
        compacted: compactedInfo,
        error: message
      }
    }
  })
}

export async function consultBatch({
  pool,
  tavern,
  gameId,
  state,
  chars,
  compiledMap,
  sceneContext,
  focus = '',
  mode = 'fused',
  deltaStoriesByCharId = new Map(),
  rebuildRecapByCharId = new Map(),
  signal,
  perActorTimeoutMs = DEFAULT_ACTOR_TIMEOUT_MS,
  compactThreshold = COMPACT_TOKEN_THRESHOLD,
  autoCompact = true,
  onCompacted,
  onLiveUpdate
}) {
  const maxWake = Math.max(1, Math.min(8, Number(state?.maxWakePerTurn) || 3))
  const targets = (Array.isArray(chars) ? chars : []).slice(0, maxWake)
  const startedAt = Date.now()

  const liveActors = new Map(targets.map(c => [c.id, {
    charId: c.id,
    name: c.name,
    avatarUrl: c.avatarUrl || (compiledMap?.get(c.id) || compiledMap?.get(c.cardId))?.imageUrl || '',
    status: 'thinking',
    emotion: c.emotion || '',
    preview: '',
    durationMs: 0,
    error: ''
  }]))

  const emitLive = (phase = 'running') => {
    if (typeof onLiveUpdate !== 'function') return
    void Promise.resolve(onLiveUpdate({
      phase,
      startedAt,
      updatedAt: Date.now(),
      actors: Array.from(liveActors.values())
    })).catch(() => {})
  }

  emitLive('running')

  const settled = await Promise.allSettled(targets.map(async char => {
    const compiled = compiledMap?.get(char.id) || compiledMap?.get(char.cardId) || null
    const deltaStories = deltaStoriesByCharId.get(char.id) || []
    const rebuildRecap = rebuildRecapByCharId.get(char.id) || ''
    const result = await consultCharacter({
      pool,
      tavern,
      gameId,
      state,
      char,
      compiled,
      sceneContext,
      focus,
      mode,
      deltaStories,
      rebuildRecap,
      signal,
      timeoutMs: perActorTimeoutMs,
      compactThreshold,
      autoCompact,
      onCompacted
    })

    const current = liveActors.get(char.id)
    if (current) {
      if (result.ok) {
        current.status = 'done'
        current.emotion = result.parsed?.emotion || ''
        current.preview = cleanStr(result.parsed?.action_and_speech).slice(0, 120)
        current.durationMs = result.durationMs
      } else {
        current.status = 'error'
        current.error = result.error || '生成失败'
        current.durationMs = result.durationMs
      }
      emitLive('running')
    }
    return result
  }))

  const results = settled.map((item, idx) => {
    if (item.status === 'fulfilled') return item.value
    const char = targets[idx]
    return {
      ok: false,
      charId: char.id,
      name: char.name,
      avatarUrl: char.avatarUrl || '',
      model: null,
      traceSessionId: '',
      parsed: null,
      rawText: '',
      durationMs: Date.now() - startedAt,
      addedTokens: 0,
      deliveredUpToTurn: Number(char.lastDeliveredTurn) || 0,
      needsRebuildCleared: false,
      error: String(item.reason?.message || item.reason || '未知错误')
    }
  })

  emitLive('completed')
  return results
}
