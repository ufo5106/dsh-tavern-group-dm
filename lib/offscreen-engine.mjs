import { randomBytes } from 'node:crypto'
import {
  buildActorOpening,
  estimateTokens,
  stripPromptDirectives
} from './card-compiler.mjs'
import {
  combineSignals,
  createReadOwnLoreTool,
  DEFAULT_ACTOR_TIMEOUT_MS,
  resolveSelection
} from './actor-pool.mjs'

export const MAX_OFFSCREEN_GUIDE_CHARS = 1500
export const MAX_PENDING_HOOKS = 8
export const MAX_OFFSCREEN_NOTES = 12

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function clampInt(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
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
 * Resiliently parse an off-screen dark-box JSON response.
 */
export function parseOffscreenJson(rawText) {
  const source = cleanStr(rawText)
  const fallback = {
    progress_delta: source ? 1 : 0,
    private_note_update: '',
    log_summary: source.slice(0, 300),
    interrupt_hook: ''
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

      const rawDelta = obj.progress_delta ?? obj.progressDelta
      const hasExplicitDelta = rawDelta !== undefined && rawDelta !== null && Number.isFinite(Number(rawDelta))
      const logSummary = cleanStr(obj.log_summary ?? obj.logSummary ?? obj.summary ?? '').slice(0, 400)
      const privateNoteUpdate = cleanStr(obj.private_note_update ?? obj.privateNoteUpdate ?? obj.note ?? '').slice(0, 400)
      const interruptHook = cleanStr(obj.interrupt_hook ?? obj.interruptHook ?? obj.hook ?? '').slice(0, 300)

      return {
        progress_delta: clampInt(rawDelta, 0, 3, hasExplicitDelta ? 0 : (logSummary ? 1 : 0)),
        private_note_update: privateNoteUpdate,
        log_summary: logSummary || source.slice(0, 300),
        interrupt_hook: interruptHook
      }
    } catch {
      // try next candidate
    }
  }

  return fallback
}

function buildOffscreenSystemPrompt(profile) {
  const name = cleanStr(profile?.name) || '角色'
  const lines = [
    `你是多角色群聊剧场中扮演离场角色「${name}」的幕后暗箱推演代理。`,
    '',
    '【幕后推演铁律】',
    '1. 严格保持离场认知隔离：你当前不在主场景现场，只能依据自身设定、个人已知记忆与个人目标在幕后独立行动。',
    '2. 请推进一步你的当前暗线目标，并严格输出一个合法 JSON 对象（总长不超过 250 tokens，不要 Markdown 代码块包裹）：',
    '   - "progress_delta": 整数 0～2，本轮目标推进的步数（通常成功推进取 1，重大进展取 2，受阻取 0）。',
    '   - "private_note_update": 字符串，本轮需要记录的私人新发现或盘算（无则填 ""）。',
    '   - "log_summary": 字符串，1～2 句精炼概括你在幕后做了什么及结果。',
    '   - "interrupt_hook": 字符串，仅当本次幕后行动产生了能够自然切入主场景（例如传出风声、寄来信件、触发异动或准备现身）的线索时填写简短描述；否则填 ""。'
  ]

  const hasLore = Boolean(profile?.hasLoreEntries || (Array.isArray(profile?.loreEntries) && profile.loreEntries.length > 0))
  if (hasLore && profile?.loreIndexText) {
    lines.push(
      '',
      '【角色专属资料索引（可调用 read_own_lore 工具按关键词检索）】',
      profile.loreIndexText
    )
  }

  return lines.join('\n')
}

function buildOffscreenPrompt({ char, turn }) {
  const lines = [
    `当前剧情轮次：第 ${turn || 0} 轮（你正处于离场状态）`,
    `当前暗线目标：${cleanStr(char?.agenda?.title)}`,
    `当前进度：${Number(char?.agenda?.progress) || 0} / ${Number(char?.agenda?.max) || 4}`
  ]
  if (cleanStr(char?.brief)) {
    lines.push(`角色简述：${cleanStr(char.brief)}`)
  }
  const notes = (Array.isArray(char?.privateNotes) ? char.privateNotes : [])
    .slice(-4)
    .map(n => (n?.turn ? `[第 ${n.turn} 轮] ` : '') + cleanStr(n?.text))
    .filter(Boolean)
  if (notes.length > 0) {
    lines.push('', `【近期私人笔记】\n${notes.join('\n')}`)
  }
  lines.push('', '请推进你的幕后行动，并严格按 JSON 格式返回 progress_delta、private_note_update、log_summary、interrupt_hook。')
  return lines.join('\n')
}

function buildOffscreenOpeningContext(char) {
  const parts = []
  if (cleanStr(char?.memorySummary)) {
    parts.push(`【此前记忆摘要】\n${cleanStr(char.memorySummary)}`)
  }
  const notes = (Array.isArray(char?.privateNotes) ? char.privateNotes : [])
    .slice(-6)
    .map(n => (n?.turn ? `[第 ${n.turn} 轮] ` : '') + cleanStr(n?.text))
    .filter(Boolean)
  if (notes.length > 0) {
    parts.push(`【你的私人笔记】\n${notes.join('\n')}`)
  }
  return parts.join('\n\n')
}

/**
 * Off-screen dark-box engine:
 * - Registers `settlementTask` ('offscreen-tick', phase: 'after')
 * - Registers `guideSource` ('group-offscreen-hooks')
 * - Exposes manual trigger & delivered-hook consumption on turn settlement.
 */
export function createOffscreenEngine({
  tavern,
  castStore,
  actorPool,
  perActorTimeoutMs = DEFAULT_ACTOR_TIMEOUT_MS,
  onStatePublished
}) {
  // Per-game candidate hooks delivered by guideSource before foreground generation.
  // Only removed from state.pendingHooks when onTurnSettled actually commits.
  const candidateDeliveredHooks = new Map() // gameId -> { turn: number, hookIds: string[] }
  const disposers = []

  async function runSingleOffscreenActor({ gameId, state, char, turn, signal }) {
    const startedAt = Date.now()
    let compiled = typeof castStore.getCompiledForCharacter === 'function'
      ? castStore.getCompiledForCharacter(char, gameId)
      : castStore.getCompiledCard(char.cardId, gameId)
    if (!compiled) {
      if (typeof castStore.ensureCompiledForCharacter === 'function') {
        compiled = await castStore.ensureCompiledForCharacter({ gameId, char }).catch(() => null)
      } else if (typeof castStore.ensureCompiledCard === 'function') {
        compiled = await castStore.ensureCompiledCard({ gameId, cardId: char.cardId }).catch(() => null)
      }
    }

    const profile = compiled || {
      name: char.name,
      prefix: `### 角色姓名\n${char.name}\n\n### 核心设定\n${char.brief || char.name}`,
      prefixTokens: estimateTokens(char.brief || char.name),
      hasLoreEntries: false,
      loreEntries: [],
      loreIndexText: ''
    }

    const selection = resolveSelection(char, state)
    const system = buildOffscreenSystemPrompt(profile)
    const prompt = buildOffscreenPrompt({ char, turn })
    const openingContext = buildOffscreenOpeningContext(char)
    const readOwnLoreTool = createReadOwnLoreTool(profile)
    const tools = readOwnLoreTool ? [readOwnLoreTool] : []
    const actorSignal = combineSignals(signal, perActorTimeoutMs)

    return actorPool.enqueue(gameId, char.memberKey, char.name, async () => {
      try {
        actorSignal?.throwIfAborted()
        let openingUsed = false
        const response = await tavern.runTask({
          gameId,
          member: char.memberKey,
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
          taskName: 'group-offscreen',
          title: (`群聊幕后 · ${cleanStr(char.name) || char.id}`).slice(0, 40)
        })

        const rawText = String(response?.text || '')
        const parsed = parseOffscreenJson(rawText)
        const durationMs = Date.now() - startedAt
        const addedTokens = estimateTokens(prompt) + estimateTokens(rawText) +
          (openingUsed ? (Number(profile.prefixTokens) || 0) + estimateTokens(openingContext) : 0)

        return {
          ok: true,
          char,
          model: selection,
          parsed,
          durationMs,
          addedTokens
        }
      } catch (error) {
        return {
          ok: false,
          char,
          model: selection,
          parsed: null,
          durationMs: Date.now() - startedAt,
          addedTokens: 0,
          error: String(error?.message || error || '幕后推演失败')
        }
      }
    })
  }

  async function executeTick({
    gameId,
    turn,
    textVersion,
    canSaveTurnData = true,
    signal,
    manual = false
  }) {
    if (signal?.aborted) {
      return { ok: false, skipped: true, reason: '已取消', logs: [] }
    }

    const state = await castStore.readState(gameId)
    if (!state?.enabled) {
      return { ok: false, skipped: true, reason: '群聊剧场未启用', logs: [] }
    }
    if (!manual) {
      if (state.offscreen?.enabled === false) {
        return { ok: true, skipped: true, reason: '离场暗箱推演已关闭', logs: [] }
      }
      const interval = Math.max(1, Number(state.offscreen?.intervalTurns) || 4)
      const lastTick = Number(state.offscreen?.lastTickTurn) || 0
      if (turn - lastTick < interval) {
        return { ok: true, skipped: true, reason: '未到推演间隔轮次', logs: [] }
      }
    }

    const eligible = state.characters.filter(c =>
      c.present === false &&
      c.agenda?.active === true &&
      Number(c.agenda.progress) < Number(c.agenda.max)
    )
    if (eligible.length === 0) {
      return {
        ok: true,
        skipped: true,
        reason: '当前没有激活暗线目标的离场角色',
        logs: []
      }
    }

    const maxActors = Math.max(1, Math.min(6, Number(state.offscreen?.maxActorsPerTick) || 2))
    const targets = eligible.slice(0, maxActors)

    const settled = await Promise.allSettled(
      targets.map(char => runSingleOffscreenActor({ gameId, state, char, turn, signal }))
    )

    if (signal?.aborted) {
      return { ok: false, skipped: true, reason: '已取消', logs: [] }
    }

    const successResults = settled
      .filter(item => item.status === 'fulfilled' && item.value?.ok)
      .map(item => item.value)

    if (successResults.length === 0) {
      return {
        ok: false,
        skipped: false,
        turn,
        logs: [],
        error: '本轮离场暗箱推演均未返回有效结果'
      }
    }

    const byCharId = new Map(successResults.map(r => [r.char.id, r]))
    const newLogs = []
    const newHooks = []

    const nextState = await castStore.updateState(gameId, cur => {
      const nextChars = cur.characters.map(char => {
        const res = byCharId.get(char.id)
        if (!res) return char

        const max = Math.max(1, Number(char.agenda?.max) || 4)
        const beforeProgress = Math.max(0, Math.min(max, Number(char.agenda?.progress) || 0))
        const afterProgress = Math.max(0, Math.min(max, beforeProgress + (Number(res.parsed.progress_delta) || 0)))
        const completed = afterProgress >= max

        const nextNotes = Array.isArray(char.privateNotes) ? char.privateNotes.slice() : []
        const noteText = cleanStr(res.parsed.private_note_update)
        if (noteText) {
          nextNotes.push({ turn, text: noteText.slice(0, 400) })
        }

        newLogs.push({
          charId: char.id,
          charName: char.name,
          actorName: char.name,
          turn,
          agendaTitle: cleanStr(char.agenda?.title),
          progressBefore: beforeProgress,
          progressAfter: afterProgress,
          max,
          completed,
          summary: res.parsed.log_summary,
          privateNoteUpdate: noteText,
          interruptHook: cleanStr(res.parsed.interrupt_hook),
          model: res.model,
          durationMs: res.durationMs
        })

        const hookText = cleanStr(res.parsed.interrupt_hook)
        if (hookText) {
          newHooks.push({
            id: `hook-${turn}-${char.id}-${randomBytes(2).toString('hex')}`,
            charId: char.id,
            actorName: char.name,
            charName: char.name,
            text: hookText,
            summary: res.parsed.log_summary,
            createdAtTurn: turn
          })
        }

        return {
          ...char,
          agenda: {
            ...char.agenda,
            progress: afterProgress,
            active: !completed
          },
          privateNotes: nextNotes.slice(-MAX_OFFSCREEN_NOTES),
          estimatedTokens: (Number(char.estimatedTokens) || 0) + (Number(res.addedTokens) || 0)
        }
      })

      const prevHooks = Array.isArray(cur.pendingHooks) ? cur.pendingHooks : []
      const mergedHooks = [...prevHooks, ...newHooks].slice(-MAX_PENDING_HOOKS)

      return {
        ...cur,
        offscreen: {
          ...cur.offscreen,
          lastTickTurn: Math.max(Number(cur.offscreen?.lastTickTurn) || 0, turn)
        },
        pendingHooks: mergedHooks,
        characters: nextChars
      }
    })

    if (canSaveTurnData && turn >= 1 && newLogs.length > 0 && typeof tavern.saveTurnData === 'function') {
      try {
        const existingRecord = typeof tavern.readTurnData === 'function'
          ? await tavern.readTurnData({ gameId, turn }).catch(() => null)
          : null
        const exactRecord = existingRecord && Number(existingRecord.turn) === turn ? existingRecord : null
        const existingData = exactRecord?.data && typeof exactRecord.data === 'object'
          ? exactRecord.data
          : { version: 1, turn, actors: [] }
        const prevLogs = Array.isArray(existingData.offscreenLogs) ? existingData.offscreenLogs : []
        const mergedData = {
          ...existingData,
          offscreenLogs: [...prevLogs, ...newLogs].slice(-20)
        }
        const effectiveVersion = cleanStr(textVersion) || cleanStr(exactRecord?.textVersion) || undefined
        await tavern.saveTurnData({
          gameId,
          turn,
          ...(effectiveVersion ? { textVersion: effectiveVersion } : {}),
          data: mergedData
        })
        if (typeof tavern.publishState === 'function') {
          await tavern.publishState({
            gameId,
            name: 'group-turn-saved',
            data: {
              turn,
              textVersion: effectiveVersion || '',
              receipt: mergedData
            }
          }).catch(() => {})
        }
      } catch {
        // Turn may have been rolled back or unavailable during manual trigger; keep state updated.
      }
    }

    await onStatePublished?.(gameId, nextState)

    return {
      ok: true,
      skipped: false,
      turn,
      logs: newLogs,
      hooksAdded: newHooks.length
    }
  }

  async function runManualTick({ gameId, signal } = {}) {
    const id = cleanStr(gameId)
    if (!id) throw new Error('缺少 gameId')
    const state = await castStore.readState(id)
    if (!state?.enabled) {
      throw new Error('请先启用群聊剧场后再推演幕后')
    }
    const turnState = typeof tavern.getTurnState === 'function'
      ? await tavern.getTurnState({ gameId: id }).catch(() => null)
      : null
    const turn = Number.isSafeInteger(Number(turnState?.turn)) ? Number(turnState.turn) : 0
    const textVersion = cleanStr(turnState?.textVersion)
    const canSaveTurnData = turn >= 1 && !turnState?.busy && !turnState?.generating
    return executeTick({
      gameId: id,
      turn,
      textVersion,
      canSaveTurnData,
      signal,
      manual: true
    })
  }

  function consumeDeliveredHooks(gameId, settledTurn) {
    const id = cleanStr(gameId)
    if (!id) return []
    const entry = candidateDeliveredHooks.get(id)
    if (!entry) return []
    if (entry.turn && settledTurn && settledTurn < entry.turn) {
      return []
    }
    candidateDeliveredHooks.delete(id)
    return Array.isArray(entry.hookIds) ? entry.hookIds.slice() : []
  }

  if (typeof tavern.settlementTask === 'function') {
    disposers.push(tavern.settlementTask({
      name: 'offscreen-tick',
      title: '群聊离场暗箱推进',
      phase: 'after',
      async run(ctx = {}) {
        const gameId = cleanStr(ctx.gameId)
        const turn = Number(ctx.turn)
        if (!gameId || !Number.isSafeInteger(turn) || turn < 1) return
        if (ctx.signal?.aborted) return
        await executeTick({
          gameId,
          turn,
          textVersion: cleanStr(ctx.textVersion),
          canSaveTurnData: true,
          signal: ctx.signal,
          manual: false
        })
      }
    }))
  }

  if (typeof tavern.guideSource === 'function') {
    disposers.push(tavern.guideSource({
      name: 'group-offscreen-hooks',
      async text({ gameId, turn, storyTurn } = {}) {
        const id = cleanStr(gameId)
        if (!id) return ''
        const state = await castStore.readState(id).catch(() => null)
        if (!state?.enabled) return ''
        const hooks = Array.isArray(state.pendingHooks) ? state.pendingHooks : []
        if (hooks.length === 0) return ''

        const picked = hooks.slice(0, 2)
        const cueLines = [
          '【幕后暗线切入线索】',
          '以下离场角色在后台行动产生了可自然切入当前场景的动态（请酌情以环境异动、传闻、信件或角色突然现身等方式自然融入，勿生硬剧透）：'
        ]
        for (const h of picked) {
          const who = stripPromptDirectives(cleanStr(h.actorName || h.charName) || '幕后角色')
          const content = stripPromptDirectives(cleanStr(h.text || h.summary))
          if (content) cueLines.push(`- ${who}：${content}`)
        }

        const formatted = stripPromptDirectives(cueLines.join('\n')).slice(0, MAX_OFFSCREEN_GUIDE_CHARS)
        if (!formatted) return ''

        candidateDeliveredHooks.set(id, {
          turn: Number(storyTurn ?? turn) || 0,
          hookIds: picked.map(h => h.id).filter(Boolean)
        })
        return formatted
      }
    }))
  }

  function clearGame(gameId) {
    candidateDeliveredHooks.delete(cleanStr(gameId))
  }

  function dispose() {
    candidateDeliveredHooks.clear()
    while (disposers.length) {
      const off = disposers.pop()
      try { off?.() } catch {}
    }
  }

  return {
    candidateDeliveredHooks,
    runManualTick,
    consumeDeliveredHooks,
    clearGame,
    dispose
  }
}
