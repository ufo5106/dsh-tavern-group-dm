import { createHash } from 'node:crypto'
import { combineSignals } from './actor-pool.mjs'
import { replaceMacros } from './card-compiler.mjs'

export const DEFAULT_EXTRACT_TIMEOUT_MS = 300000
export const MAX_EXTRACTION_PROMPT_CHARS = 48000
export const MAX_CACHED_EXTRACTED_CARDS = 40
export const MAX_EXTRACTED_CHARACTERS = 16

const SYSTEM_ENTRY_RE = /mvu|initvar|status\s*panel|状态栏|狀態欄|系统规则|系統規則|写作规范|寫作規範|输出格式|輸出格式|防出戏|防出戲|变量规则|變數規則|jailbreak|<mvu-status|<script|<style|提示词规则|提示詞規則|输出指令|輸出指令/i
const SYSTEM_CONTENT_RE = /<mvu-status|<initvar|<script|\$meta\.strictSet/i
const USER_PLACEHOLDER_RE = /^(?:\{\{user\}\}|<user>|玩家|主角|你|user|player)$/i

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : ''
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

function normalizeStringList(value, { maxItems = 6, maxLen = 32, exclude = '' } = {}) {
  if (!Array.isArray(value)) return []
  const excludedLower = cleanStr(exclude).toLowerCase()
  const out = []
  const seen = new Set()
  for (const item of value) {
    const str = cleanStr(String(item ?? '')).slice(0, maxLen)
    if (!str) continue
    const key = str.toLowerCase()
    if (excludedLower && key === excludedLower) continue
    if (seen.has(key)) continue
    seen.add(key)
    out.push(str)
    if (out.length >= maxItems) break
  }
  return out
}

function normalizeIdList(value, validEntryIds) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    const id = cleanStr(String(item ?? ''))
    if (!id || seen.has(id)) continue
    if (validEntryIds && validEntryIds.size > 0 && !validEntryIds.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/**
 * Unwrap Tavern V2/V3 card payload and return normalized core text fields.
 */
export function normalizeCardRawData(rawCard = {}) {
  const raw = rawCard && typeof rawCard === 'object' ? rawCard : {}
  const data = raw.data && typeof raw.data === 'object' ? { ...raw, ...raw.data } : raw
  return {
    raw,
    data,
    name: cleanStr(data.name) || cleanStr(raw.name) || '',
    description: cleanStr(data.description),
    personality: cleanStr(data.personality),
    scenario: cleanStr(data.scenario),
    mes_example: cleanStr(data.mes_example),
    first_mes: cleanStr(data.first_mes)
  }
}

/**
 * Extract enabled worldbook entries using the same ID rule as card-compiler.mjs.
 */
export function normalizeWorldbookEntries(worldbook, cardData) {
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

  const out = []
  rawEntries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    if (entry.enabled === false || entry.disable === true) return
    const content = cleanStr(entry.content)
    if (!content) return
    const title = cleanStr(entry.title || entry.comment)
    const keys = normalizeKeywordList(entry.keys ?? entry.key)
    const secondaryKeys = normalizeKeywordList(entry.secondaryKeys ?? entry.keysecondary)
    const id = cleanStr(String(entry.uid ?? entry.id ?? entry.ref ?? '')) || `wb-${index + 1}`
    out.push({
      id,
      title: title || keys[0] || `条目 ${index + 1}`,
      keys,
      secondaryKeys,
      constant: entry.constant === true,
      content
    })
  })
  return out
}

/**
 * Compute a deterministic 16-hex-char SHA-256 hash over normalized card fields and enabled worldbook entries.
 */
export function computeCardSourceHash({ rawCard = {}, worldbook = null } = {}) {
  const norm = normalizeCardRawData(rawCard)
  const entries = normalizeWorldbookEntries(worldbook, norm.data)
  const canonical = JSON.stringify({
    name: norm.name,
    description: norm.description,
    personality: norm.personality,
    scenario: norm.scenario,
    mes_example: norm.mes_example,
    first_mes: norm.first_mes,
    entries: entries.map(e => ({
      id: e.id,
      title: e.title,
      keys: e.keys,
      constant: e.constant,
      content: e.content
    }))
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16)
}

/**
 * Pre-filter enabled worldbook entries, separating MVU/status/system instructions from character & world lore.
 */
export function classifyWorldbookEntries(entries = []) {
  const list = Array.isArray(entries) ? entries : []
  const loreEntries = []
  const systemEntries = []

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const header = `${cleanStr(entry.title)} ${Array.isArray(entry.keys) ? entry.keys.join(' ') : ''}`
    const content = cleanStr(entry.content)
    if (SYSTEM_ENTRY_RE.test(header) || SYSTEM_CONTENT_RE.test(content)) {
      systemEntries.push(entry)
    } else {
      loreEntries.push(entry)
    }
  }

  return {
    loreEntries,
    systemEntries,
    totalCount: list.length
  }
}

export function buildExtractionSystemPrompt(locale = 'zh-TW') {
  const localeRule = cleanStr(locale) === 'zh-TW'
    ? '6. 输出语言：除必须忠实保留原卡专名外，所有角色简述、性格、描述、世界观摘要请统一使用繁体中文（正体中文）。'
    : '6. 输出语言：除必须忠实保留原卡专名外，所有角色简述、性格、描述、世界观摘要请统一使用简体中文。'

  return [
    '你是多角色人物卡结构化拆解专家。你的任务是从一张多角色/后宫/大世界角色卡及世界书中，精准识别并剥离出全部主要可交互 NPC / 女主 / 伙伴角色。',
    '',
    '【剥离与认知隔离铁律】',
    '1. 只识别有明确姓名与独立人设的主要角色（最多 12 名）；排除 {{user}}／玩家化身、无名路人群众与纯系统旁白。',
    '2. 严禁串味或剧透：每个角色的 description、personality、speechStyle、relationshipToUser 只能写入【该角色自身】的设定与对他人的公开表层认知，绝不能把其他角色的隐私、隐藏路线或秘密塞进该角色。',
    '3. 精准切分世界书条目 ID：',
    '   - 只允许使用输入材料中方括号 [] 内真实存在的条目 ID，严禁编造或猜测 ID。',
    '   - sharedLoreEntryIds 只放所有角色都能公开知道的共通世界观、地点、规则条目 ID。',
    '   - 某角色专属的设定/秘密/个人经历条目 ID 只能放入该角色的 loreEntryIds，不要放进 sharedLoreEntryIds。',
    '4. 默认开场在场（defaultPresent）：结合 first_mes 判断开场已在现场的 1~3 名角色设为 true，其余设为 false。',
    '5. 严格只输出一个合法 JSON 对象（不要输出任何解释文字或 Markdown 代码块包裹），保持字段精炼不重复，避免冗长铺陈导致输出截断或超时。格式如下：',
    '{',
    '  "sharedWorldSummary": "全体角色可见的公开世界观与背景规则（精简至 500 字以内）",',
    '  "sharedLoreEntryIds": ["entryId1"],',
    '  "characters": [',
    '    {',
    '      "name": "角色全名",',
    '      "aliases": ["常用昵称或简称"],',
    '      "brief": "一句话场景定位（不超过 80 字）",',
    '      "description": "仅属于该角色的外貌、身份与核心背景（150~250 字以内，细节留待世界书条目）",',
    '      "personality": "核心性格特质、价值观与情绪模式（120 字以内）",',
    '      "speechStyle": "说话习惯、口癖、语气与 1 句代表性短台词（120 字以内）",',
    '      "relationshipToUser": "对 {{user}} 的初始态度/关系，及对其他角色的表层公开认知（120 字以内）",',
    '      "loreEntryIds": ["entryId2"],',
    '      "defaultPresent": true',
    '    }',
    '  ]',
    '}',
    localeRule
  ].join('\n')
}

export function buildExtractionPrompt({ cardName = '', data = {}, loreEntries = [], playerName = '你' } = {}) {
  const macroOpts = { charName: cleanStr(cardName) || '卡片', playerName: cleanStr(playerName) || '你' }
  const sections = []

  const addSection = (title, text, maxChars) => {
    const cleaned = replaceMacros(cleanStr(text), macroOpts)
    if (!cleaned) return
    const clipped = cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}\n…（过长已截断）` : cleaned
    sections.push(`## ${title}\n${clipped}`)
  }

  addSection('卡片名称', cardName || data.name, 120)
  addSection('卡片核心描述 (description)', data.description, 12000)
  addSection('性格与群像设定 (personality)', data.personality, 6000)
  addSection('场景与初始背景 (scenario)', data.scenario, 6000)
  addSection('台词示例 (mes_example)', data.mes_example, 5000)
  addSection('开场白片段 (first_mes)', data.first_mes, 2500)

  let usedChars = sections.reduce((sum, s) => sum + s.length + 2, 0)
  const remainingBudget = Math.max(0, MAX_EXTRACTION_PROMPT_CHARS - usedChars - 400)

  if (Array.isArray(loreEntries) && loreEntries.length > 0 && remainingBudget > 200) {
    const entryLines = []
    let entryUsed = 0
    const perEntryMax = Math.max(400, Math.min(2400, Math.floor(remainingBudget / Math.min(loreEntries.length, 16))))

    for (const entry of loreEntries) {
      const keysText = Array.isArray(entry.keys) && entry.keys.length > 0
        ? `（关键词：${entry.keys.slice(0, 6).join(' / ')}）`
        : ''
      const contentRaw = replaceMacros(cleanStr(entry.content), macroOpts)
      const content = contentRaw.length > perEntryMax
        ? `${contentRaw.slice(0, perEntryMax)}…（已截断）`
        : contentRaw
      const block = `[${entry.id}] ${cleanStr(entry.title)}${keysText}\n${content}`
      if (entryUsed + block.length + 2 > remainingBudget) {
        entryLines.push(`…（其余 ${loreEntries.length - entryLines.length} 条因长度上限省略）`)
        break
      }
      entryLines.push(block)
      entryUsed += block.length + 2
    }

    if (entryLines.length > 0) {
      sections.push(`## 可用世界书条目（请仅引用 [] 内的真实 ID）\n${entryLines.join('\n\n')}`)
    }
  }

  sections.push('请分析上述材料，严格按 JSON 格式返回 sharedWorldSummary、sharedLoreEntryIds 与 characters。')
  const joined = sections.join('\n\n')
  return joined.length > MAX_EXTRACTION_PROMPT_CHARS
    ? joined.slice(0, MAX_EXTRACTION_PROMPT_CHARS)
    : joined
}

/**
 * Parse and strictly sanitize the LLM extraction JSON output.
 * Deduplicates characters, strips hallucinated lore entry IDs, and prevents private-lore leakage into sharedLoreEntryIds.
 */
export function parseExtractionJson(rawText, { validEntryIds = new Set(), cardId = '' } = {}) {
  const source = cleanStr(rawText)
  if (!source) {
    throw new Error('未能从该卡片中识别出有效的主要角色（模型返回为空）')
  }

  const unfenced = stripCodeFences(source)
  const candidates = [unfenced]
  const extractedObjStr = extractFirstJsonObject(unfenced) || extractFirstJsonObject(source)
  if (extractedObjStr && extractedObjStr !== unfenced) candidates.push(extractedObjStr)

  let parsed = null
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const obj = JSON.parse(candidate)
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj
        break
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsed || !Array.isArray(parsed.characters)) {
    throw new Error('未能从该卡片中识别出有效的主要角色（JSON 格式无效）')
  }

  const validSet = validEntryIds instanceof Set
    ? validEntryIds
    : new Set(Array.isArray(validEntryIds) ? validEntryIds.map(String) : [])

  const seenNames = new Set()
  const privateLoreIds = new Set()
  const characters = []

  for (let idx = 0; idx < parsed.characters.length; idx++) {
    const item = parsed.characters[idx]
    if (!item || typeof item !== 'object') continue
    const name = cleanStr(item.name).slice(0, 60)
    if (!name || USER_PLACEHOLDER_RE.test(name)) continue

    const normName = name.toLowerCase()
    if (seenNames.has(normName)) continue
    seenNames.add(normName)

    const extractId = `ext-${createHash('sha256').update(normName, 'utf8').digest('hex').slice(0, 8)}`
    const loreEntryIds = normalizeIdList(item.loreEntryIds ?? item.lore_entry_ids, validSet)
    for (const id of loreEntryIds) privateLoreIds.add(id)

    const description = cleanStr(item.description).slice(0, 2400)
    const personality = cleanStr(item.personality).slice(0, 1200)
    const speechStyle = cleanStr(item.speechStyle ?? item.speech_style ?? item.mes_example).slice(0, 1200)
    const relationshipToUser = cleanStr(item.relationshipToUser ?? item.relationship_to_user ?? item.scenario).slice(0, 800)
    const rawBrief = cleanStr(item.brief).slice(0, 200)
    const brief = rawBrief || (personality || description).replace(/\s+/g, ' ').slice(0, 80) || `${name}（剥离角色）`
    const aliases = normalizeStringList(item.aliases, { maxItems: 6, maxLen: 32, exclude: name })
    const defaultPresent = typeof item.defaultPresent === 'boolean'
      ? item.defaultPresent
      : (typeof item.default_present === 'boolean' ? item.default_present : characters.length < 3)

    characters.push({
      extractId,
      cardId: cleanStr(cardId),
      name,
      aliases,
      brief,
      description,
      personality,
      speechStyle,
      relationshipToUser,
      loreEntryIds,
      defaultPresent
    })

    if (characters.length >= MAX_EXTRACTED_CHARACTERS) break
  }

  if (characters.length === 0) {
    throw new Error('未能从该卡片中识别出有效的主要角色')
  }

  // Filter sharedLoreEntryIds: must exist in validSet AND must not appear in any character's private loreEntryIds
  const rawShared = normalizeIdList(parsed.sharedLoreEntryIds ?? parsed.shared_lore_entry_ids, validSet)
  const sharedLoreEntryIds = rawShared.filter(id => !privateLoreIds.has(id))
  const sharedWorldSummary = cleanStr(parsed.sharedWorldSummary ?? parsed.shared_world_summary).slice(0, 1600)

  return {
    sharedWorldSummary,
    sharedLoreEntryIds,
    characters
  }
}

/**
 * Plugin-level persistent cache for extracted multi-character card bundles.
 * Stored under `pluginData.extractedCards` so saveGameData stays well below 58 KB.
 * Always preserves unrelated top-level pluginData keys (e.g. blankStageAutoInstalled).
 */
export function createExtractionStore({ tavern } = {}) {
  const memoryFallback = new Map()
  let queue = Promise.resolve()

  const canUsePluginData = () => Boolean(
    tavern &&
    typeof tavern.readPluginData === 'function' &&
    typeof tavern.savePluginData === 'function'
  )

  function runSerial(work) {
    const next = queue.then(work, work)
    queue = next.catch(() => {})
    return next
  }

  function pruneMap(mapObj) {
    const entries = Object.entries(mapObj)
      .filter(([k, v]) => k && v && typeof v === 'object')
      .sort((a, b) => (Number(b[1]?.extractedAt) || 0) - (Number(a[1]?.extractedAt) || 0))
      .slice(0, MAX_CACHED_EXTRACTED_CARDS)
    const pruned = {}
    for (const [k, v] of entries) pruned[k] = v
    return pruned
  }

  async function readRoot() {
    if (!canUsePluginData()) return null
    const saved = await tavern.readPluginData().catch(() => null)
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  }

  async function get(cardId) {
    const id = cleanStr(cardId)
    if (!id) return null
    if (canUsePluginData()) {
      const root = await readRoot()
      const found = root?.extractedCards?.[id]
      if (found && typeof found === 'object') return found
    }
    return memoryFallback.get(id) || null
  }

  async function set(cardId, bundle) {
    const id = cleanStr(cardId)
    if (!id || !bundle || typeof bundle !== 'object') return null
    return runSerial(async () => {
      const stored = { ...bundle, cardId: id }
      memoryFallback.set(id, stored)
      if (canUsePluginData()) {
        const root = await readRoot() || {}
        const prevMap = root.extractedCards && typeof root.extractedCards === 'object' && !Array.isArray(root.extractedCards)
          ? root.extractedCards
          : {}
        const nextMap = pruneMap({
          ...prevMap,
          [id]: stored
        })
        await tavern.savePluginData({
          data: {
            ...root,
            extractedCards: nextMap
          }
        })
      }
      return stored
    })
  }

  async function remove(cardId) {
    const id = cleanStr(cardId)
    if (!id) return false
    return runSerial(async () => {
      memoryFallback.delete(id)
      if (canUsePluginData()) {
        const root = await readRoot() || {}
        if (!root.extractedCards || typeof root.extractedCards !== 'object') return false
        const nextMap = { ...root.extractedCards }
        delete nextMap[id]
        await tavern.savePluginData({
          data: {
            ...root,
            extractedCards: nextMap
          }
        })
      }
      return true
    })
  }

  async function list() {
    if (canUsePluginData()) {
      const root = await readRoot()
      const mapObj = root?.extractedCards && typeof root.extractedCards === 'object' && !Array.isArray(root.extractedCards)
        ? root.extractedCards
        : {}
      return Object.values(mapObj).sort((a, b) => (Number(b?.extractedAt) || 0) - (Number(a?.extractedAt) || 0))
    }
    return Array.from(memoryFallback.values()).sort((a, b) => (Number(b?.extractedAt) || 0) - (Number(a?.extractedAt) || 0))
  }

  return {
    get,
    set,
    remove,
    list
  }
}

/**
 * Scan a multi-character / harem card and extract structured character profiles with strict lore isolation.
 * Uses pluginData cache keyed by cardId + sourceHash unless force=true.
 */
export async function extractCharactersFromCard({
  tavern,
  extractionStore,
  gameId,
  cardId,
  state = null,
  force = false,
  selection = null,
  signal,
  timeoutMs = DEFAULT_EXTRACT_TIMEOUT_MS
} = {}) {
  const gId = cleanStr(gameId)
  const cId = cleanStr(cardId)
  if (!gId) throw new Error('请先打开一局游戏（缺少 gameId）')
  if (!cId) throw new Error('缺少要扫描的角色卡 cardId')

  const [rawCard, worldbook, playerName, cardsList] = await Promise.all([
    tavern.readCardRaw({ card: cId }),
    typeof tavern.readWorldbook === 'function' ? tavern.readWorldbook({ card: cId }).catch(() => null) : Promise.resolve(null),
    typeof tavern.getPlayerName === 'function' ? tavern.getPlayerName({ gameId: gId }).catch(() => '你') : Promise.resolve('你'),
    typeof tavern.listCards === 'function' ? tavern.listCards().catch(() => []) : Promise.resolve([])
  ])

  const summary = Array.isArray(cardsList) ? cardsList.find(c => c?.id === cId || c?.path === cId) : null
  const norm = normalizeCardRawData(rawCard)
  const cardName = norm.name || cleanStr(summary?.name) || cId
  const sourceHash = computeCardSourceHash({ rawCard, worldbook })

  if (!force && extractionStore) {
    const cached = await extractionStore.get(cId)
    if (
      cached &&
      cached.sourceHash === sourceHash &&
      Array.isArray(cached.characters) &&
      cached.characters.length > 0
    ) {
      return {
        ...cached,
        cardId: cId,
        cardName: cached.cardName || cardName,
        fromCache: true
      }
    }
  }

  const allEntries = normalizeWorldbookEntries(worldbook, norm.data)
  const { loreEntries, systemEntries, totalCount } = classifyWorldbookEntries(allEntries)
  const validEntryIds = new Set(loreEntries.map(e => e.id))

  const locale = state?.locale === 'zh-CN' ? 'zh-CN' : 'zh-TW'
  const system = buildExtractionSystemPrompt(locale)
  const prompt = buildExtractionPrompt({
    cardName,
    data: norm.data,
    loreEntries,
    playerName: playerName || '你'
  })

  const candidateSelection = selection || state?.defaultModel || null
  const explicitReasoning = cleanStr(selection?.reasoningEffort)
  const rawReasoning = cleanStr(candidateSelection?.reasoningEffort)
  const effectiveReasoning = explicitReasoning
    ? explicitReasoning
    : (/^(medium|high|xhigh)$/i.test(rawReasoning) ? 'low' : rawReasoning)
  const effectiveSelection = (candidateSelection?.provider && candidateSelection?.model)
    ? {
        provider: String(candidateSelection.provider),
        model: String(candidateSelection.model),
        ...(effectiveReasoning ? { reasoningEffort: effectiveReasoning } : {})
      }
    : null
  const extractSignal = combineSignals(signal, timeoutMs)

  // Stateless one-off runTask: NEVER pass member / history / opening / ephemeral here.
  const response = await tavern.runTask({
    gameId: gId,
    system,
    prompt,
    ...(effectiveSelection ? { selection: effectiveSelection } : {}),
    ...(extractSignal ? { signal: extractSignal } : {}),
    maxToolCalls: 0,
    taskName: 'group-extract',
    title: (`群聊拆角 · ${cardName}`).slice(0, 40)
  })

  const parsed = parseExtractionJson(String(response?.text || ''), {
    validEntryIds,
    cardId: cId
  })

  const bundle = {
    version: 1,
    cardId: cId,
    cardName,
    sourceHash,
    extractedAt: Date.now(),
    totalWorldbookEntries: totalCount,
    filteredSystemEntries: systemEntries.length,
    sharedWorldSummary: parsed.sharedWorldSummary,
    sharedLoreEntryIds: parsed.sharedLoreEntryIds,
    characters: parsed.characters
  }

  if (extractionStore) {
    await extractionStore.set(cId, bundle)
  }

  return {
    ...bundle,
    fromCache: false
  }
}
