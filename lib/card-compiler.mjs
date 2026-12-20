const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/g
const NON_CJK_STRIP_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef\s]+/g

export const PERSONA_TOKEN_BUDGET = 1800
export const CORE_LORE_TOKEN_BUDGET = 1500
export const PREFIX_TOKEN_BUDGET = 3300

const DIRECTIVE_STRIP_RE = /<%|%>|@@|@INJECT|\[GENERATE:|\[RENDER:/gi

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function stripPromptDirectives(text) {
  if (typeof text !== 'string' || !text) return ''
  return text.replace(DIRECTIVE_STRIP_RE, '')
}

/**
 * CJK-aware heuristic token estimator:
 * CJK chars * 0.65 + non-CJK non-whitespace chars * 0.35.
 */
export function estimateTokens(text) {
  if (typeof text !== 'string' || !text) return 0
  const cjkMatches = text.match(CJK_RE)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjk = text.replace(NON_CJK_STRIP_RE, '')
  return Math.ceil(cjkCount * 0.65 + nonCjk.length * 0.35)
}

/**
 * Replace {{char}} and {{user}} macros case-insensitively.
 */
export function replaceMacros(text, { charName = '角色', playerName = '你' } = {}) {
  if (typeof text !== 'string' || !text) return ''
  const resolvedChar = cleanStr(charName) || '角色'
  const resolvedUser = cleanStr(playerName) || '你'
  return text
    .replace(/\{\{char\}\}/gi, resolvedChar)
    .replace(/\{\{user\}\}/gi, resolvedUser)
}

/**
 * Truncate text so its estimated token count does not exceed maxTokens.
 */
export function truncateToTokenBudget(text, maxTokens) {
  const input = cleanStr(text)
  if (!input || maxTokens <= 0) return ''
  if (estimateTokens(input) <= maxTokens) return input

  let lo = 0
  let hi = input.length
  let best = ''
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const candidate = input.slice(0, mid).trimEnd()
    if (estimateTokens(candidate) <= maxTokens) {
      best = candidate
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (!best) return ''
  const suffix = '\n…（设定过长已截断）'
  if (estimateTokens(best + suffix) <= maxTokens) return best + suffix
  // Trim a little more to fit suffix if budget allows.
  let trimmed = best
  while (trimmed.length > 0 && estimateTokens(trimmed + suffix) > maxTokens) {
    trimmed = trimmed.slice(0, Math.max(0, trimmed.length - 16)).trimEnd()
  }
  return trimmed ? trimmed + suffix : best
}

function normalizeKeywordList(value) {
  if (Array.isArray(value)) {
    return value.map(item => cleanStr(String(item ?? ''))).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)
  }
  return []
}

function extractWorldbookEntries(worldbook, cardData) {
  let rawEntries = []
  if (Array.isArray(worldbook?.entries)) {
    rawEntries = worldbook.entries
  } else if (worldbook?.entries && typeof worldbook.entries === 'object') {
    rawEntries = Object.values(worldbook.entries)
  } else if (Array.isArray(cardData?.character_book?.entries)) {
    rawEntries = cardData.character_book.entries
  } else if (cardData?.character_book?.entries && typeof cardData.character_book.entries === 'object') {
    rawEntries = Object.values(cardData.character_book.entries)
  }
  return rawEntries
}

function compilePersonaSections({ name, description, personality, scenario, mes_example }, budget) {
  const parts = [
    { label: '角色姓名', text: name, minBudget: 32 },
    { label: '核心设定', text: description, minBudget: 500 },
    { label: '性格特质', text: personality, minBudget: 300 },
    { label: '基础背景与关系', text: scenario, minBudget: 250 },
    { label: '说话风格与台词示例', text: mes_example, minBudget: 200 }
  ].filter(item => Boolean(item.text))

  const formatAll = list => list.map(item => `### ${item.label}\n${item.text}`).join('\n\n')
  const rawJoined = formatAll(parts)
  if (estimateTokens(rawJoined) <= budget) return rawJoined

  // Allocate budget prioritizing name, description, personality, then scenario, then mes_example.
  let remaining = budget
  const allocated = new Map()
  // Pass 1: reserve overhead for headings
  remaining = Math.max(40, remaining - parts.length * 10)

  const priorityOrder = ['角色姓名', '核心设定', '性格特质', '基础背景与关系', '说话风格与台词示例']
  const byLabel = new Map(parts.map(p => [p.label, p]))

  // First ensure each present section gets up to its minBudget (or full length if smaller)
  const shareWeights = {
    '角色姓名': 0.04,
    '核心设定': 0.42,
    '性格特质': 0.24,
    '基础背景与关系': 0.16,
    '说话风格与台词示例': 0.14
  }

  for (const label of priorityOrder) {
    const part = byLabel.get(label)
    if (!part) continue
    const tokens = estimateTokens(part.text)
    const target = Math.max(20, Math.floor(budget * (shareWeights[label] || 0.15)))
    const grant = Math.min(tokens, Math.max(target, Math.min(remaining, part.minBudget)))
    allocated.set(label, grant)
    remaining = Math.max(0, remaining - grant)
  }

  // Distribute leftover tokens to sections that still need more
  if (remaining > 0) {
    for (const label of priorityOrder) {
      const part = byLabel.get(label)
      if (!part) continue
      const tokens = estimateTokens(part.text)
      const current = allocated.get(label) || 0
      if (tokens > current && remaining > 0) {
        const extra = Math.min(remaining, tokens - current)
        allocated.set(label, current + extra)
        remaining -= extra
      }
    }
  }

  const fitted = parts.map(part => ({
    label: part.label,
    text: truncateToTokenBudget(part.text, allocated.get(part.label) || 40)
  })).filter(item => Boolean(item.text))

  return truncateToTokenBudget(formatAll(fitted), budget)
}

function buildLoreIndexText(loreEntries, maxChars = 1200) {
  if (!loreEntries.length) return ''
  const lines = []
  let used = 0
  for (const entry of loreEntries) {
    const title = entry.title || entry.keys[0] || entry.id
    const keys = entry.keys.slice(0, 4).join(' / ')
    const line = keys ? `- [${entry.id}] ${title}（关键词：${keys}）` : `- [${entry.id}] ${title}`
    if (used + line.length + 1 > maxChars) {
      lines.push(`…（另有 ${loreEntries.length - lines.length} 条可用检索查阅）`)
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

function extractSearchTerms(query) {
  const q = cleanStr(query).toLowerCase()
  if (!q) return { q: '', terms: [], bigrams: [] }

  const rawParts = q.split(/[\s,，、。；;|/\\:：\-_!?！？()（）【】[\]「」"']+/).filter(Boolean)
  const terms = new Set(rawParts)

  const asciiMatches = q.match(/[a-z0-9_]+/g) || []
  for (const token of asciiMatches) terms.add(token)

  const cjkRuns = q.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]+/g) || []
  const bigrams = new Set()
  for (const run of cjkRuns) {
    terms.add(run)
    if (run.length >= 2) {
      for (let i = 0; i <= run.length - 2; i++) {
        bigrams.add(run.slice(i, i + 2))
      }
    } else {
      bigrams.add(run)
    }
  }

  return {
    q,
    terms: Array.from(terms).filter(Boolean),
    bigrams: Array.from(bigrams)
  }
}

/**
 * CJK-aware weighted keyword/title/content search over a character's non-prefix lore entries.
 * Exact title/key > partial title/key > content term/bigram match.
 */
export function searchCharacterLore(loreEntries, query, limit = 3) {
  if (!Array.isArray(loreEntries) || loreEntries.length === 0) return []
  const { q, terms, bigrams } = extractSearchTerms(query)
  if (!q) return []

  const maxResults = Math.max(1, Math.min(20, Number(limit) || 3))
  const scored = []

  loreEntries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const title = cleanStr(entry.title).toLowerCase()
    const keys = (Array.isArray(entry.keys) ? entry.keys : []).map(k => cleanStr(k).toLowerCase()).filter(Boolean)
    const secondaryKeys = (Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : [])
      .map(k => cleanStr(k).toLowerCase())
      .filter(Boolean)
    const content = cleanStr(entry.content).toLowerCase()

    let score = 0

    // 1. Full query exact & partial match on title / keys (highest weight)
    if (title && title === q) score += 120
    else if (title && (title.includes(q) || (title.length >= 2 && q.includes(title)))) score += 65

    if (keys.some(k => k === q)) score += 110
    else if (keys.some(k => k.includes(q) || (k.length >= 2 && q.includes(k)))) score += 55

    if (secondaryKeys.some(k => k === q)) score += 80
    else if (secondaryKeys.some(k => k.includes(q) || (k.length >= 2 && q.includes(k)))) score += 35

    if (content && content.includes(q)) score += 28

    // 2. Extracted terms
    for (const term of terms) {
      if (term === q) continue
      const minLen = /[\u3400-\u9fff]/.test(term) ? 1 : 2
      if (term.length < minLen) continue

      if (title) {
        if (title === term) score += 40
        else if (title.includes(term)) score += 24
      }
      if (keys.some(k => k === term)) score += 36
      else if (keys.some(k => k.includes(term))) score += 20

      if (secondaryKeys.some(k => k === term)) score += 22
      else if (secondaryKeys.some(k => k.includes(term))) score += 12

      if (content && content.includes(term)) score += 10
    }

    // 3. CJK bigrams fallback
    for (const bg of bigrams) {
      if (title && title.includes(bg)) score += 10
      if (keys.some(k => k.includes(bg))) score += 8
      if (secondaryKeys.some(k => k.includes(bg))) score += 5
      if (content && content.includes(bg)) score += 3
    }

    if (score > 0) {
      scored.push({
        index,
        id: cleanStr(String(entry.id ?? '')) || `wb-${index + 1}`,
        title: cleanStr(entry.title) || (Array.isArray(entry.keys) && entry.keys[0]) || `条目 ${index + 1}`,
        content: cleanStr(entry.content),
        score
      })
    }
  })

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index))
  return scored.slice(0, maxResults).map(({ id, title, content, score }) => ({
    id,
    title,
    content,
    score
  }))
}

function deriveDefaultBrief({ name, personality, description }) {
  const source = cleanStr(personality) || cleanStr(description)
  if (!source) return `${name}（已载入角色卡）`
  const singleLine = source.replace(/\s+/g, ' ').trim()
  return singleLine.length <= 140 ? singleLine : singleLine.slice(0, 137) + '...'
}

/**
 * Compile a Tavern V2/V3 character card + optional worldbook into an immutable prefix
 * (<= 3,300 tokens) and searchable non-constant lore entries.
 */
export function compileCharacterCard({ cardId = '', cardSummary = null, rawCard = {}, worldbook = null, playerName = '你' } = {}) {
  const raw = rawCard && typeof rawCard === 'object' ? rawCard : {}
  const data = raw.data && typeof raw.data === 'object' ? { ...raw, ...raw.data } : raw

  const name = cleanStr(data.name) || cleanStr(raw.name) || cleanStr(cardSummary?.name) || '未命名角色'
  const macroOpts = { charName: name, playerName: cleanStr(playerName) || '你' }

  const description = replaceMacros(cleanStr(data.description), macroOpts)
  const personality = replaceMacros(cleanStr(data.personality), macroOpts)
  const scenario = replaceMacros(cleanStr(data.scenario), macroOpts)
  const mes_example = replaceMacros(cleanStr(data.mes_example), macroOpts)
  const first_mes = replaceMacros(cleanStr(data.first_mes), macroOpts)
  const imageUrl = cleanStr(cardSummary?.imageUrl)

  const personaText = compilePersonaSections(
    { name, description, personality, scenario, mes_example },
    PERSONA_TOKEN_BUDGET
  )

  const rawBookEntries = extractWorldbookEntries(worldbook, data)
  const constantBlocks = []
  let constantTokensUsed = 0
  const loreEntries = []

  rawBookEntries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    if (entry.enabled === false || entry.disable === true) return
    const content = replaceMacros(cleanStr(entry.content), macroOpts)
    if (!content) return

    const title = replaceMacros(cleanStr(entry.title || entry.comment), macroOpts)
    const keys = normalizeKeywordList(entry.keys ?? entry.key).map(k => replaceMacros(k, macroOpts))
    const secondaryKeys = normalizeKeywordList(entry.secondaryKeys ?? entry.keysecondary).map(k => replaceMacros(k, macroOpts))
    const id = cleanStr(String(entry.uid ?? entry.id ?? entry.ref ?? '')) || `wb-${index + 1}`
    const isConstant = entry.constant === true

    const formatted = title ? `[${title}]\n${content}` : content
    const entryTokens = estimateTokens(formatted)

    if (isConstant && constantTokensUsed + entryTokens + 4 <= CORE_LORE_TOKEN_BUDGET) {
      constantBlocks.push(formatted)
      constantTokensUsed += entryTokens + 4
    } else {
      loreEntries.push({
        id,
        title: title || keys[0] || `条目 ${index + 1}`,
        keys,
        secondaryKeys,
        content
      })
    }
  })

  const loreIndexText = buildLoreIndexText(loreEntries, 1000)
  const loreIndexSection = loreIndexText
    ? `### 角色专属资料索引（按需调用 read_own_lore 检索）\n${loreIndexText}`
    : ''
  const loreIndexTokens = loreIndexSection ? estimateTokens(loreIndexSection) + 4 : 0

  let fittedCoreLore = constantBlocks.length
    ? truncateToTokenBudget(`### 常驻核心设定\n${constantBlocks.join('\n\n')}`, CORE_LORE_TOKEN_BUDGET)
    : ''

  if (loreIndexSection) {
    const personaTokens = estimateTokens(personaText)
    const maxCoreWithIndex = Math.max(200, PREFIX_TOKEN_BUDGET - personaTokens - loreIndexTokens)
    if (fittedCoreLore && estimateTokens(fittedCoreLore) > maxCoreWithIndex) {
      fittedCoreLore = truncateToTokenBudget(fittedCoreLore, maxCoreWithIndex)
    }
  }

  const rawPrefix = [personaText, fittedCoreLore, loreIndexSection].filter(Boolean).join('\n\n')
  const prefix = truncateToTokenBudget(rawPrefix, PREFIX_TOKEN_BUDGET)
  const prefixTokens = estimateTokens(prefix)

  return {
    cardId: cleanStr(cardId),
    name,
    playerName: macroOpts.playerName,
    imageUrl,
    description,
    personality,
    scenario,
    mes_example,
    first_mes,
    brief: deriveDefaultBrief({ name, personality, description }),
    personaText,
    coreLoreText: fittedCoreLore,
    prefix,
    prefixTokens,
    loreEntries,
    loreIndexText,
    loreCount: loreEntries.length,
    hasLoreEntries: loreEntries.length > 0,
    worldbookRevision: worldbook?.revision ?? null
  }
}

/**
 * Compile an extracted virtual character from a multi-character / harem card
 * with STRICT epistemic isolation: only the character's own persona, own loreEntryIds,
 * and public sharedLoreEntryIds/sharedWorldSummary are included.
 */
export function compileExtractedCharacter({
  cardId = '',
  extracted = {},
  sharedWorldSummary = '',
  sharedLoreEntryIds = [],
  rawCard = {},
  worldbook = null,
  cardSummary = null,
  playerName = '你'
} = {}) {
  const raw = rawCard && typeof rawCard === 'object' ? rawCard : {}
  const data = raw.data && typeof raw.data === 'object' ? { ...raw, ...raw.data } : raw

  const name = cleanStr(extracted?.name) || '未命名角色'
  const macroOpts = { charName: name, playerName: cleanStr(playerName) || '你' }

  const description = replaceMacros(cleanStr(extracted?.description), macroOpts)
  const personality = replaceMacros(cleanStr(extracted?.personality), macroOpts)
  const sharedSummary = replaceMacros(cleanStr(sharedWorldSummary), macroOpts)
  const relText = replaceMacros(cleanStr(extracted?.relationshipToUser), macroOpts)
  const scenario = [sharedSummary, relText].filter(Boolean).join('\n\n')
  const mes_example = replaceMacros(cleanStr(extracted?.speechStyle), macroOpts)

  const personaText = compilePersonaSections(
    { name, description, personality, scenario, mes_example },
    PERSONA_TOKEN_BUDGET
  )

  const ownIdSet = new Set(
    (Array.isArray(extracted?.loreEntryIds) ? extracted.loreEntryIds : [])
      .map(id => cleanStr(String(id ?? '')))
      .filter(Boolean)
  )
  const sharedIdSet = new Set(
    (Array.isArray(sharedLoreEntryIds) ? sharedLoreEntryIds : [])
      .map(id => cleanStr(String(id ?? '')))
      .filter(Boolean)
  )

  const rawBookEntries = extractWorldbookEntries(worldbook, data)
  const ownMatched = []
  const sharedMatched = []

  rawBookEntries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    if (entry.enabled === false || entry.disable === true) return
    const content = replaceMacros(cleanStr(entry.content), macroOpts)
    if (!content) return
    const id = cleanStr(String(entry.uid ?? entry.id ?? entry.ref ?? '')) || `wb-${index + 1}`
    if (ownIdSet.has(id)) {
      ownMatched.push({ entry, index, id, content, isOwn: true })
    } else if (sharedIdSet.has(id)) {
      sharedMatched.push({ entry, index, id, content, isOwn: false })
    }
    // Entries outside ownIdSet & sharedIdSet are strictly excluded to prevent cross-character leakage.
  })

  // Prioritize the character's own entries before shared world entries.
  const allowedEntries = [...ownMatched, ...sharedMatched]
  const constantBlocks = []
  let constantTokensUsed = 0
  const loreEntries = []

  for (const { entry, index, id, content } of allowedEntries) {
    const title = replaceMacros(cleanStr(entry.title || entry.comment), macroOpts)
    const keys = normalizeKeywordList(entry.keys ?? entry.key).map(k => replaceMacros(k, macroOpts))
    const secondaryKeys = normalizeKeywordList(entry.secondaryKeys ?? entry.keysecondary).map(k => replaceMacros(k, macroOpts))
    const isConstant = entry.constant === true

    const formatted = title ? `[${title}]\n${content}` : content
    const entryTokens = estimateTokens(formatted)

    if (isConstant && constantTokensUsed + entryTokens + 4 <= CORE_LORE_TOKEN_BUDGET) {
      constantBlocks.push(formatted)
      constantTokensUsed += entryTokens + 4
    } else {
      loreEntries.push({
        id,
        title: title || keys[0] || `条目 ${index + 1}`,
        keys,
        secondaryKeys,
        content
      })
    }
  }

  const loreIndexText = buildLoreIndexText(loreEntries, 1000)
  const loreIndexSection = loreIndexText
    ? `### 角色专属资料索引（按需调用 read_own_lore 检索）\n${loreIndexText}`
    : ''
  const loreIndexTokens = loreIndexSection ? estimateTokens(loreIndexSection) + 4 : 0

  let fittedCoreLore = constantBlocks.length
    ? truncateToTokenBudget(`### 常驻核心设定\n${constantBlocks.join('\n\n')}`, CORE_LORE_TOKEN_BUDGET)
    : ''

  if (loreIndexSection) {
    const personaTokens = estimateTokens(personaText)
    const maxCoreWithIndex = Math.max(200, PREFIX_TOKEN_BUDGET - personaTokens - loreIndexTokens)
    if (fittedCoreLore && estimateTokens(fittedCoreLore) > maxCoreWithIndex) {
      fittedCoreLore = truncateToTokenBudget(fittedCoreLore, maxCoreWithIndex)
    }
  }

  const rawPrefix = [personaText, fittedCoreLore, loreIndexSection].filter(Boolean).join('\n\n')
  const prefix = truncateToTokenBudget(rawPrefix, PREFIX_TOKEN_BUDGET)
  const prefixTokens = estimateTokens(prefix)

  const aliases = Array.isArray(extracted?.aliases)
    ? extracted.aliases.map(a => cleanStr(String(a ?? ''))).filter(Boolean).slice(0, 6)
    : []

  return {
    cardId: cleanStr(cardId),
    sourceType: 'extracted',
    extractId: cleanStr(extracted?.extractId),
    name,
    aliases,
    playerName: macroOpts.playerName,
    // Default blank so extracted heroines from one card get distinct colored initial avatars in bubbles mode.
    imageUrl: '',
    description,
    personality,
    scenario,
    mes_example,
    first_mes: '',
    brief: cleanStr(extracted?.brief) || deriveDefaultBrief({ name, personality, description }),
    personaText,
    coreLoreText: fittedCoreLore,
    prefix,
    prefixTokens,
    loreEntries,
    loreIndexText,
    loreCount: loreEntries.length,
    hasLoreEntries: loreEntries.length > 0,
    worldbookRevision: worldbook?.revision ?? null,
    cardName: cleanStr(cardSummary?.name) || cleanStr(data.name) || cleanStr(raw.name)
  }
}

/**
 * Build the stable per-character system prompt (used by tavern.runTask).
 */
export function buildActorSystemPrompt(profile = {}) {
  const name = cleanStr(profile.name) || '角色'
  const lines = [
    `你是多角色群聊剧场中扮演「${name}」的独立角色代理。`,
    '',
    '【核心演绎与认知隔离铁律】',
    '1. 严格第一人称视角（以「我」的立场思考，输出第三人称或角色视角的动作与台词）：你只知道自己的人物卡设定、亲历过并送达给你的剧情轮次、以及你自己的私人笔记。',
    '2. 绝对禁止上帝视角或剧透：绝不能引用、暗示或利用你离场期间发生但未亲眼见证的事件，也不得窥探其他角色未说出口的内心想法。',
    '3. 保持角色自主性与独占视角：依照自身性格、当前情绪与目标做出真实反应；不配合强行降智或违背人设的要求，若认为当前角色会选择离开现场，可将 wants_to_leave 设为 true。只写你自己的动作、神态与台词，严禁替其他在场角色接戏或代写台词／反应，叙事语言保持纯正中文（除非角色卡明确要求外语）。',
    '4. 每次回复必须且仅输出一个合法的 JSON 对象（不要输出额外解释或 Markdown 代码块包裹），字段定义如下：',
    '   - "inner_thought": 字符串，本轮最真实的内心独白、隐秘算计或情绪暗流（对其他角色不可见）。',
    '   - "emotion": 字符串，1～6 字概括当前主导情绪标签（例如 "警惕"、"温和微笑"、"强装镇定"）。',
    '   - "action_and_speech": 字符串，仅描写你自己的动作、神态与台词（严禁写入其他角色的台词或动作替其接戏，也不要替玩家做决定）。',
    '   - "private_note_update": 字符串，需要长期记住的私人备忘或对他人的判断更新（无需更新时填 ""）。',
    '   - "wants_to_leave": 布尔值，本轮结束时是否想要主动离开当前场景（通常为 false）。'
  ]

  const hasLore = Boolean(profile.hasLoreEntries || (Array.isArray(profile.loreEntries) && profile.loreEntries.length > 0))
  if (hasLore && profile.loreIndexText) {
    lines.push(
      '',
      '【角色专属资料索引（仅在确实需要核对未知专名、价格、地点或设定细节时才调用 read_own_lore；日常互动请直接输出 JSON）】',
      profile.loreIndexText
    )
  }

  return lines.join('\n')
}

/**
 * Build the opening callback payload { prefix, context } for conversation-mode tavern.runTask.
 */
export function buildActorOpening(profile = {}, recapContext = '') {
  const name = cleanStr(profile?.name) || '角色'
  let prefix = cleanStr(profile?.prefix) || `### 角色姓名\n${name}`
  const hasLore = Boolean(profile?.hasLoreEntries || (Array.isArray(profile?.loreEntries) && profile.loreEntries.length > 0))
  const loreIndexText = cleanStr(profile?.loreIndexText)
  if (hasLore && loreIndexText && !prefix.includes(loreIndexText)) {
    prefix = `${prefix}\n\n### 角色专属资料索引（按需调用 read_own_lore 检索）\n${loreIndexText}`
  }
  const context = typeof recapContext === 'string' ? recapContext.trim() : ''
  return { prefix, context }
}
