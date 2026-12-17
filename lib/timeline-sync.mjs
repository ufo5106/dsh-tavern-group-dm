import { makeMemberKey } from './cast-store.mjs'

export const TIMELINE_AFFECTED_KINDS = new Set(['rollback', 'regenerate', 'fork', 'undo-rollback'])

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Strip auxiliary think blocks, HTML comments, and group bubble wrappers before feeding prose to actor subagents.
 */
export function sanitizeStoryTextForActor(text) {
  const clean = cleanStr(text)
  if (!clean) return ''
  return clean
    .replace(/<acg_think>[\s\S]*?<\/acg_think>/gi, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[(?:group_reply|char):[^\]]+\]\]/gi, '')
    .replace(/\[\[\/(?:group_reply|char)\]\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function excerptTurnText(text, maxChars = 1200) {
  const clean = cleanStr(text)
  if (!clean || clean.length <= maxChars) return clean
  const head = Math.floor(maxChars * 0.4)
  const tail = maxChars - head
  return `${clean.slice(0, head)}\n…（中段略）…\n${clean.slice(-tail)}`
}

/**
 * Fetch ONLY the explicitly allowed witnessed turns for a character.
 * Never returns turns outside `turns`.
 */
export async function fetchWitnessedTurns({ tavern, gameId, turns = [] }) {
  const wanted = [...new Set(
    (Array.isArray(turns) ? turns : [])
      .map(Number)
      .filter(n => Number.isSafeInteger(n) && n > 0)
  )].sort((a, b) => a - b)

  if (!wanted.length) return []

  if (typeof tavern.getTurn === 'function') {
    const snapshots = await Promise.all(
      wanted.map(turn => tavern.getTurn({ gameId, turn }).catch(() => null))
    )
    const rows = []
    for (let i = 0; i < wanted.length; i++) {
      const snap = snapshots[i]
      const cleanedText = sanitizeStoryTextForActor(snap?.text)
      if (snap && cleanedText) {
        rows.push({ turn: wanted[i], text: cleanedText })
      }
    }
    return rows
  }

  if (typeof tavern.getHistory === 'function') {
    const allowedSet = new Set(wanted)
    const from = wanted[0]
    const to = wanted[wanted.length - 1]
    const history = await tavern.getHistory({ gameId, from, to }).catch(() => [])
    return (Array.isArray(history) ? history : [])
      .map(row => ({ turn: Number(row?.turn), text: sanitizeStoryTextForActor(row?.text) }))
      .filter(row => allowedSet.has(row.turn) && row.text)
      .sort((a, b) => a.turn - b.turn)
  }

  return []
}

/**
 * Pure state transition for timeline mutations (rollback / regenerate / edit / fork).
 */
export function applyTimelineChangeToState(state, { kind, turn, latestTurn } = {}) {
  if (!TIMELINE_AFFECTED_KINDS.has(kind)) {
    return { changed: false, state, retiredMemberKeys: [] }
  }

  const parsedTurn = Number(turn)
  const hasAffectedTurn = Number.isSafeInteger(parsedTurn) && parsedTurn > 0
  const hasLatestTurn = Number.isSafeInteger(Number(latestTurn)) && Number(latestTurn) >= 0
  const retiredMemberKeys = []
  let changed = false

  const nextCharacters = (state.characters || []).map(char => {
    const witnessed = Array.isArray(char.witnessedTurns) ? char.witnessedTurns : []
    const lastWitnessed = Number(char.lastWitnessedTurn) || 0

    const isAffected = hasAffectedTurn
      ? (lastWitnessed >= parsedTurn || witnessed.some(t => t >= parsedTurn))
      : true

    if (!isAffected) return char

    changed = true
    const nextGen = (Number(char.memberGen) || 1) + 1
    if (char.memberKey) retiredMemberKeys.push(char.memberKey)

    let nextWitnessed = witnessed
    if (hasAffectedTurn) {
      nextWitnessed = witnessed.filter(t => t < parsedTurn)
    } else if (hasLatestTurn && kind !== 'fork' && kind !== 'edit') {
      nextWitnessed = witnessed.filter(t => t <= Number(latestTurn))
    }

    const nextLastWitnessed = nextWitnessed.length
      ? Math.max(...nextWitnessed)
      : (hasAffectedTurn ? 0 : (hasLatestTurn && kind !== 'fork' && kind !== 'edit' ? Math.min(lastWitnessed, Number(latestTurn)) : lastWitnessed))

    const nextLastDelivered = Math.min(Number(char.lastDeliveredTurn) || 0, nextLastWitnessed)

    const nextNotes = hasAffectedTurn
      ? (char.privateNotes || []).filter(note => !note.turn || note.turn < parsedTurn)
      : (char.privateNotes || [])

    return {
      ...char,
      memberGen: nextGen,
      memberKey: makeMemberKey(char.id, nextGen),
      needsRebuild: true,
      estimatedTokens: 0,
      witnessedTurns: nextWitnessed,
      lastWitnessedTurn: nextLastWitnessed,
      lastDeliveredTurn: nextLastDelivered,
      privateNotes: nextNotes
    }
  })

  const nextTurnReceipts = { ...(state.turnReceipts || {}) }
  let receiptsChanged = false
  for (const key of Object.keys(nextTurnReceipts)) {
    const rTurn = Number(key)
    const shouldRemove = hasAffectedTurn
      ? (Number.isSafeInteger(rTurn) && rTurn >= parsedTurn)
      : (hasLatestTurn && kind !== 'fork' && Number.isSafeInteger(rTurn) && rTurn > Number(latestTurn))
    if (shouldRemove) {
      delete nextTurnReceipts[key]
      receiptsChanged = true
    }
  }

  if (!changed && !receiptsChanged) {
    return { changed: false, state, retiredMemberKeys: [] }
  }

  return {
    changed: true,
    retiredMemberKeys,
    state: {
      ...state,
      turnReceipts: nextTurnReceipts,
      characters: nextCharacters
    }
  }
}

/**
 * Build a clean opening().context recap using ONLY turns in char.witnessedTurns
 * (capped to last 8 witnessed turns) and private notes before upToTurn.
 */
export async function buildRebuildRecap({ tavern, gameId, char, upToTurn } = {}) {
  const limitTurn = Number.isSafeInteger(Number(upToTurn)) && Number(upToTurn) > 0
    ? Number(upToTurn)
    : Number.MAX_SAFE_INTEGER

  const witnessedBefore = [...new Set(
    (Array.isArray(char?.witnessedTurns) ? char.witnessedTurns : [])
      .map(Number)
      .filter(t => Number.isSafeInteger(t) && t > 0 && t < limitTurn)
  )].sort((a, b) => a - b)

  const recentWitnessed = witnessedBefore.slice(-8)
  const stories = recentWitnessed.length
    ? await fetchWitnessedTurns({ tavern, gameId, turns: recentWitnessed })
    : []

  // Gather private notes from char.privateNotes + any saved turn receipts before upToTurn
  const noteSet = new Set()
  const notes = []
  const addNote = (turn, text) => {
    const clean = cleanStr(text)
    if (!clean) return
    const key = `${turn || 0}:${clean}`
    if (noteSet.has(key)) return
    noteSet.add(key)
    notes.push(turn ? `[第 ${turn} 轮] ${clean}` : clean)
  }

  for (const note of Array.isArray(char?.privateNotes) ? char.privateNotes : []) {
    const noteTurn = Number(note?.turn) || 0
    if (noteTurn === 0 || noteTurn < limitTurn) {
      addNote(noteTurn, note?.text)
    }
  }

  if (typeof tavern?.readTurnData === 'function' && recentWitnessed.length > 0) {
    const receiptRecords = await Promise.all(
      recentWitnessed.map(turn => tavern.readTurnData({ gameId, turn }).catch(() => null))
    )
    for (const record of receiptRecords) {
      const actors = record?.data?.actors
      if (!Array.isArray(actors)) continue
      const match = actors.find(a => a?.charId === char.id)
      if (match?.privateNoteUpdate) {
        addNote(record.turn, match.privateNoteUpdate)
      }
    }
  }

  const sections = []
  if (cleanStr(char?.memorySummary)) {
    sections.push(`【此前记忆摘要】\n${cleanStr(char.memorySummary)}`)
  }
  if (stories.length > 0) {
    const storyText = stories
      .map(row => `第 ${row.turn} 轮（你在场）：\n${excerptTurnText(row.text, 1100)}`)
      .join('\n\n')
    sections.push(`【你亲历的近期剧情回顾（仅限你在场轮次）】\n${storyText}`)
  }
  if (notes.length > 0) {
    sections.push(`【你的私人笔记】\n${notes.slice(-12).join('\n')}`)
  }

  return sections.join('\n\n').slice(0, 12000)
}

export function createTimelineSync({ castStore, actorPool, tavern, onStateUpdated, onTimelinePruned, onEditRebind }) {
  async function onTimelineChanged({ gameId, kind, turn } = {}) {
    if (!gameId) return null
    if (kind === 'edit') {
      await onEditRebind?.({ gameId, turn })
      return null
    }
    if (!TIMELINE_AFFECTED_KINDS.has(kind)) return null

    const parsedTurn = Number(turn)
    const hasAffectedTurn = Number.isSafeInteger(parsedTurn) && parsedTurn > 0
    let latestTurn
    if (!hasAffectedTurn) {
      const ts = await tavern.getTurnState?.({ gameId }).catch(() => null)
      if (Number.isSafeInteger(Number(ts?.turn))) latestTurn = Number(ts.turn)
    }

    let retired = []
    let didChange = false
    const nextState = await castStore.updateState(gameId, state => {
      if (!state.characters.length && !Object.keys(state.turnReceipts || {}).length) return null
      const outcome = applyTimelineChangeToState(state, { kind, turn, latestTurn })
      if (!outcome.changed) return null
      didChange = true
      retired = outcome.retiredMemberKeys
      return outcome.state
    })

    for (const oldKey of retired) {
      actorPool?.releaseMember(gameId, oldKey)
    }

    if (kind !== 'fork') {
      const pruneFrom = hasAffectedTurn
        ? parsedTurn
        : (Number.isSafeInteger(latestTurn) ? latestTurn + 1 : undefined)
      if (pruneFrom !== undefined) {
        onTimelinePruned?.({ gameId, kind, turn: pruneFrom })
      }
    }

    if (didChange) {
      await onStateUpdated?.(gameId, nextState)
    }

    return didChange ? nextState : null
  }

  return {
    onTimelineChanged,
    buildRebuildRecap: opts => buildRebuildRecap({ tavern, ...opts })
  }
}
