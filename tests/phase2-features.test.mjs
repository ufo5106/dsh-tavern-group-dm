import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name as pluginName } from '../index.mjs'
import {
  buildActorOpening,
  compileCharacterCard,
  estimateTokens,
  searchCharacterLore
} from '../lib/card-compiler.mjs'
import {
  COMPACT_TOKEN_THRESHOLD,
  consultBatch,
  consultCharacter,
  createActorPool,
  maybeCompactCharacter
} from '../lib/actor-pool.mjs'
import { parseOffscreenJson } from '../lib/offscreen-engine.mjs'

function createPhase2MockTavern({
  gameId = 'game-p2',
  playerName = '林默',
  cards = [],
  rawCards = {},
  worldbooks = {},
  onRunTask
} = {}) {
  const gameData = new Map()
  const turnData = new Map()
  const turns = new Map()
  const publishedStates = []
  const registeredMembers = new Map()
  const registeredTools = new Map()
  const handlers = new Map()
  const settlementTasks = []
  const guideSources = []
  const settledListeners = []
  const timelineListeners = []
  const removedListeners = []
  const effectCleanups = []

  let currentTurn = 0
  let inFlightTurn = false
  let currentTextVersion = null

  const tavern = {}

  function assertBound(self) {
    if (self !== tavern) {
      throw new Error('请勿解构 tavern 方法；必须通过 tavern.method() 调用')
    }
  }

  Object.assign(tavern, {
    capabilities: { guideSource: 1, taskHistoryRecall: 1 },
    async getPlayerName({ gameId: gId } = {}) {
      assertBound(this)
      assert.equal(gId, gameId)
      return playerName
    },
    async listCards() {
      assertBound(this)
      return structuredClone(cards)
    },
    async readCardRaw({ card } = {}) {
      assertBound(this)
      if (!rawCards[card]) throw Object.assign(new Error('人物卡不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return structuredClone(rawCards[card])
    },
    async readWorldbook({ card } = {}) {
      assertBound(this)
      return worldbooks[card] ? structuredClone(worldbooks[card]) : { source: { kind: 'card' }, name: '', revision: 1, entries: [] }
    },
    async taskModels({ gameId: gId } = {}) {
      assertBound(this)
      assert.ok(gId)
      return {
        catalog: [
          {
            provider: 'openai',
            providerName: 'OpenAI',
            models: [
              { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' },
              { id: 'gpt-4.1', name: 'GPT-4.1' }
            ]
          }
        ],
        background: { provider: 'openai', model: 'gpt-4.1-mini' }
      }
    },
    async readGameData({ gameId: gId } = {}) {
      assertBound(this)
      return gameData.has(gId) ? structuredClone(gameData.get(gId)) : null
    },
    async saveGameData({ gameId: gId, data } = {}) {
      assertBound(this)
      const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8')
      if (bytes > 60 * 1024) throw new Error(`saveGameData exceeds 60KB (${bytes} bytes)`)
      gameData.set(gId, structuredClone(data))
    },
    async saveTurnData({ gameId: gId, turn, textVersion, data } = {}) {
      assertBound(this)
      if (inFlightTurn || turn > currentTurn || !turns.has(`${gId}:${turn}`)) {
        throw Object.assign(new Error('这一轮不存在'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
      }
      const existing = turns.get(`${gId}:${turn}`)
      if (textVersion !== undefined && textVersion !== existing.textVersion) {
        throw Object.assign(new Error('textVersion 不匹配'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
      }
      turnData.set(`${gId}:${turn}`, { turn, textVersion: existing.textVersion, data: structuredClone(data) })
      return { turn, textVersion: existing.textVersion }
    },
    async readTurnData({ gameId: gId, turn } = {}) {
      assertBound(this)
      const rec = turnData.get(`${gId}:${turn}`)
      return rec ? structuredClone(rec) : null
    },
    async getTurnState({ gameId: gId } = {}) {
      assertBound(this)
      return {
        gameId: gId,
        turn: currentTurn,
        textVersion: currentTextVersion,
        greeting: currentTurn === 1,
        generating: inFlightTurn,
        settling: false,
        busy: inFlightTurn,
        settled: !inFlightTurn && currentTurn > 0
      }
    },
    async getTurn({ gameId: gId, turn } = {}) {
      assertBound(this)
      const rec = turns.get(`${gId}:${turn}`)
      return rec ? { gameId: gId, turn: rec.turn, textVersion: rec.textVersion, text: rec.text } : null
    },
    async getHistory({ gameId: gId, from = 1, to = 50 } = {}) {
      assertBound(this)
      const rows = []
      for (let t = from; t <= to; t++) {
        const rec = turns.get(`${gId}:${t}`)
        if (rec) rows.push({ turn: t, text: rec.text })
      }
      return rows
    },
    async publishState({ gameId: gId, name, data } = {}) {
      assertBound(this)
      publishedStates.push({ gameId: gId, name, data: structuredClone(data) })
    },
    member({ name, title } = {}) {
      assertBound(this)
      if (registeredMembers.has(name)) throw new Error(`成员 ${name} 已注册`)
      const entry = { name, title }
      registeredMembers.set(name, entry)
      return () => {
        if (registeredMembers.get(name) === entry) registeredMembers.delete(name)
      }
    },
    async runTask(input = {}) {
      assertBound(this)
      const member = registeredMembers.get(input.member)
      if (!member) throw new Error(`未注册成员 ${input.member}`)
      if (input.history === 'conversation' && typeof input.opening === 'function') {
        input._opened = await input.opening()
      }
      if (typeof onRunTask === 'function') {
        return await onRunTask(input)
      }
      return { text: '{}', traceSessionId: `trace-${input.member}` }
    },
    promptSection() { return () => {} },
    turnSection() { return () => {} },
    registerTool(tool) {
      assertBound(this)
      registeredTools.set(tool.name, tool)
      return () => registeredTools.delete(tool.name)
    },
    handle(name, fn) {
      assertBound(this)
      handlers.set(name, fn)
      return () => handlers.delete(name)
    },
    settlementTask(def) {
      assertBound(this)
      settlementTasks.push(def)
      return () => {
        const i = settlementTasks.indexOf(def)
        if (i >= 0) settlementTasks.splice(i, 1)
      }
    },
    guideSource(def) {
      assertBound(this)
      guideSources.push(def)
      return () => {
        const i = guideSources.indexOf(def)
        if (i >= 0) guideSources.splice(i, 1)
      }
    },
    onTurnSettled(fn) {
      assertBound(this)
      settledListeners.push(fn)
      return () => {
        const i = settledListeners.indexOf(fn)
        if (i >= 0) settledListeners.splice(i, 1)
      }
    },
    onTimelineChanged(fn) {
      assertBound(this)
      timelineListeners.push(fn)
      return () => {
        const i = timelineListeners.indexOf(fn)
        if (i >= 0) timelineListeners.splice(i, 1)
      }
    },
    onGameRemoved(fn) {
      assertBound(this)
      removedListeners.push(fn)
      return () => {
        const i = removedListeners.indexOf(fn)
        if (i >= 0) removedListeners.splice(i, 1)
      }
    }
  })

  const ctx = {
    tavern,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') effectCleanups.push(dispose)
      return dispose
    }
  }

  return {
    ctx,
    tavern,
    gameData,
    turnData,
    turns,
    publishedStates,
    registeredMembers,
    registeredTools,
    handlers,
    settlementTasks,
    guideSources,
    setInFlight(flag) {
      inFlightTurn = flag
    },
    async readGuides(turnNum) {
      const texts = []
      for (const gs of guideSources) {
        const out = await gs.text({ gameId, turn: currentTurn, storyTurn: turnNum })
        if (out) texts.push(out)
      }
      return texts.join('\n')
    },
    async settleTurn(turn, text, textVersion = `v-${turn}`) {
      inFlightTurn = false
      currentTurn = Math.max(currentTurn, turn)
      currentTextVersion = textVersion
      turns.set(`${gameId}:${turn}`, { turn, textVersion, text })
      const snapshot = {
        gameId,
        turn,
        textVersion,
        greeting: turn === 1,
        text,
        rawText: text,
        settledAt: Date.now()
      }
      for (const fn of settledListeners) {
        await fn(snapshot)
      }
      for (const task of settlementTasks) {
        if (task.phase === 'after') {
          await task.run({
            gameId,
            turn,
            textVersion,
            signal: new AbortController().signal
          })
        }
      }
      return snapshot
    },
    disposeAll() {
      while (effectCleanups.length) effectCleanups.pop()()
    }
  }
}

test('searchCharacterLore & read_own_lore tool: CJK weighted scoring, opening prefix L0 index, and macro-safe output', async () => {
  const compiled = compileCharacterCard({
    cardId: 'cards/erin.png',
    playerName: '阿哲',
    rawCard: {
      data: {
        name: '艾琳',
        description: '{{char}}是北境调查员。',
        personality: '冷静敏锐'
      }
    },
    worldbook: {
      revision: 2,
      entries: [
        {
          uid: '10',
          comment: '银月密令',
          key: ['银月密令', '旧徽章'],
          content: '{{char}}曾经从{{user}}父亲手中接过一枚刻有银月纹章的密令。',
          constant: false,
          enabled: true
        },
        {
          uid: '11',
          comment: '钟楼暗门',
          key: ['钟楼', '暗门'],
          secondaryKeys: ['密室'],
          content: '钟楼三层的壁画后藏着通往地下的暗门，只有银月家族成员知晓。<%danger%>@@[GENERATE:skip]',
          constant: false,
          enabled: true
        },
        {
          uid: '12',
          comment: '北境风雪',
          key: ['北境', '银月密令', '钟楼'],
          content: '凛冬时节北境常有暴雪封路。' + '风雪细节。'.repeat(180),
          constant: false,
          enabled: true
        },
        {
          uid: '13',
          comment: '银月守则',
          key: ['银月密令'],
          content: '第三条目验证默认最多召回 2 条限制。',
          constant: false,
          enabled: true
        }
      ]
    }
  })

  // L0 index is embedded into compiled.prefix and preserved by buildActorOpening
  assert.ok(compiled.prefix.includes('银月密令'))
  assert.ok(compiled.prefix.includes('钟楼暗门'))
  const opening = buildActorOpening(compiled, '')
  assert.ok(opening.prefix.includes('银月密令'))
  assert.ok(opening.prefix.includes('read_own_lore'))

  // Exact key/title > content bigram match
  const exactTitleHits = searchCharacterLore(compiled.loreEntries, '银月密令', 3)
  assert.equal(exactTitleHits[0].id, '10')
  assert.ok(exactTitleHits[0].score > (exactTitleHits[1]?.score || 0))

  // CJK bigram / substring content search
  const contentHits = searchCharacterLore(compiled.loreEntries, '壁画后面有什么', 3)
  assert.equal(contentHits.length, 1)
  assert.equal(contentHits[0].id, '11')

  // No match returns []
  assert.deepEqual(searchCharacterLore(compiled.loreEntries, '完全无关的航天火箭'), [])

  // consultCharacter attaches read_own_lore when loreEntries > 0, and tool returns macro-safe + directive-stripped output
  const capturedTasks = []
  let toolReplyJson = null
  const mock = createPhase2MockTavern({
    async onRunTask(input) {
      capturedTasks.push(input)
      if (input.tools?.length) {
        const loreTool = input.tools.find(t => t.name === 'read_own_lore')
        assert.ok(loreTool, 'read_own_lore tool should be attached')
        toolReplyJson = JSON.parse(await loreTool.execute({ query: '钟楼' }))
      }
      return {
        text: JSON.stringify({
          inner_thought: '想起钟楼的暗门。',
          emotion: '沉思',
          action_and_speech: '「钟楼三层或许有线索。」',
          private_note_update: '',
          wants_to_leave: false
        })
      }
    }
  })

  const pool = createActorPool({ tavern: mock.tavern })
  const char = {
    id: 'erin',
    cardId: 'cards/erin.png',
    name: '艾琳',
    brief: '调查员',
    memberGen: 1,
    memberKey: 'c-erin-1',
    estimatedTokens: 0,
    privateNotes: [],
    witnessedTurns: []
  }

  const res = await consultCharacter({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { maxWakePerTurn: 3, defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    char,
    compiled,
    sceneContext: '众人正在讨论钟楼。'
  })

  assert.equal(res.ok, true)
  assert.equal(capturedTasks[0].maxToolCalls, 4)
  assert.equal(toolReplyJson.ok, true)
  assert.equal(toolReplyJson.matches[0].id, '11')
  assert.ok(!toolReplyJson.matches[0].content.includes('<%'))
  assert.ok(!toolReplyJson.matches[0].content.includes('@@'))
  assert.ok(!toolReplyJson.matches[0].content.includes('[GENERATE:'))

  // Also test macro expansion when raw loreEntries still contain {{char}} / {{user}}
  const loreHitsMacro = await capturedTasks[0].tools[0].execute({ query: '银月密令' })
  const parsedMacro = JSON.parse(loreHitsMacro)
  assert.ok(parsedMacro.matches[0].content.includes('艾琳'))
  assert.ok(parsedMacro.matches[0].content.includes('阿哲'))
  assert.ok(!parsedMacro.matches[0].content.includes('{{char}}'))
  assert.ok(!parsedMacro.matches[0].content.includes('{{user}}'))
  assert.ok(parsedMacro.matches.length <= 2, 'read_own_lore defaults to max 2 matches')

  // Long lore entries are cleanly truncated to <= 801 chars
  const longLoreHits = JSON.parse(await capturedTasks[0].tools[0].execute({ query: '北境风雪' }))
  const windEntry = longLoreHits.matches.find(m => m.id === '12')
  assert.ok(windEntry && windEntry.content.length <= 801 && windEntry.content.endsWith('…'))

  // Character without loreEntries should NOT receive tools
  await consultCharacter({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { maxWakePerTurn: 3 },
    char: { ...char, id: 'plain', memberKey: 'c-plain-1' },
    compiled: { name: '路人', prefix: '### 角色姓名\n路人', prefixTokens: 10, loreEntries: [], hasLoreEntries: false },
    sceneContext: '普通对话'
  })
  assert.equal(capturedTasks[1].tools, undefined)

  pool.disposeAll()
})

test('25k soft-cap auto-compaction: threshold rotation, memorySummary injection, and graceful failure fallback', async () => {
  assert.equal(COMPACT_TOKEN_THRESHOLD, 25000)

  const calls = []
  let failCompact = false

  const mock = createPhase2MockTavern({
    async onRunTask(input) {
      calls.push(input)
      if (input.taskName === 'group-compact') {
        if (failCompact) throw new Error('压缩模型临时限流')
        return {
          text: '【核心关系】与林默保持谨慎合作。\n【关键经历】曾在第1轮交换密室情报。\n【约定与秘密】保管着旧仓库钥匙。'
        }
      }
      return {
        text: JSON.stringify({
          inner_thought: '按之前的记忆摘要行事。',
          emotion: '沉稳',
          action_and_speech: '「我记得钥匙的事。」',
          private_note_update: '',
          wants_to_leave: false
        })
      }
    }
  })

  const pool = createActorPool({ tavern: mock.tavern })
  const compiled = compileCharacterCard({
    cardId: 'cards/alice.png',
    rawCard: { data: { name: '爱丽丝', description: '情报贩子。' } }
  })

  const char = {
    id: 'alice',
    cardId: 'cards/alice.png',
    name: '爱丽丝',
    brief: '情报贩子',
    memberGen: 1,
    memberKey: 'c-alice-1',
    needsRebuild: true,
    estimatedTokens: 1500,
    memorySummary: '',
    privateNotes: [{ turn: 1, text: '林默拿走了旧仓库钥匙。' }],
    witnessedTurns: [1]
  }

  // 1. Below threshold -> no compaction
  const below = await maybeCompactCharacter({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    char,
    compiled,
    threshold: 2000
  })
  assert.equal(below.compacted, false)
  assert.equal(calls.length, 0)

  // 2. Above threshold -> compacts, rotates memberGen & memberKey, releases old memberKey
  const compacted = await maybeCompactCharacter({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    char,
    compiled,
    threshold: 1000
  })
  assert.equal(compacted.compacted, true)
  assert.equal(compacted.memberGen, 2)
  assert.equal(compacted.memberKey, 'c-alice-2')
  assert.equal(compacted.char.needsRebuild, false)
  assert.ok(compacted.summary.includes('旧仓库钥匙'))
  assert.equal(
    compacted.estimatedTokens,
    compiled.prefixTokens + estimateTokens(compacted.summary)
  )
  // Old member key should be released
  await new Promise(r => setTimeout(r, 10))
  assert.equal(mock.registeredMembers.has('c-alice-1'), false)

  // 3. Subsequent consultCharacter on rotated char injects memorySummary via opening().context
  calls.length = 0
  const afterRes = await consultCharacter({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    char: compacted.char,
    compiled,
    sceneContext: '爱丽丝再次开口。',
    compactThreshold: 25000
  })
  assert.equal(afterRes.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].member, 'c-alice-2')
  assert.ok(calls[0]._opened?.context?.includes('旧仓库钥匙'))

  // 4. Integrated consultBatch compaction + graceful failure fallback
  failCompact = true
  calls.length = 0
  const failingChar = {
    ...char,
    id: 'bob',
    name: '鲍勃',
    memberGen: 1,
    memberKey: 'c-bob-1',
    estimatedTokens: 26000
  }
  const batchRes = await consultBatch({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { maxWakePerTurn: 3, defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    chars: [failingChar],
    compiledMap: new Map([['cards/alice.png', compiled]]),
    sceneContext: '继续对话。',
    compactThreshold: 25000
  })
  // Compaction failed gracefully, turn still succeeded on original memberKey!
  assert.equal(batchRes[0].ok, true)
  assert.equal(batchRes[0].compacted, null)
  assert.equal(calls.some(c => c.taskName === 'group-compact'), true)
  assert.equal(calls.some(c => c.taskName === 'group-actor' && c.member === 'c-bob-1'), true)

  // 5. Integrated consultBatch compaction success resets tokens & rotates memberKey cleanly
  failCompact = false
  calls.length = 0
  const highTokenChar = {
    ...char,
    id: 'carol',
    name: '卡萝尔',
    memberGen: 1,
    memberKey: 'c-carol-1',
    estimatedTokens: 26000
  }
  const batchOk = await consultBatch({
    pool,
    tavern: mock.tavern,
    gameId: 'game-p2',
    state: { maxWakePerTurn: 3, defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    chars: [highTokenChar],
    compiledMap: new Map([['cards/alice.png', compiled]]),
    sceneContext: '卡萝尔回应。',
    compactThreshold: 25000
  })
  assert.equal(batchOk[0].ok, true)
  assert.ok(batchOk[0].compacted)
  assert.equal(batchOk[0].compacted.memberGen, 2)
  assert.equal(batchOk[0].compacted.memberKey, 'c-carol-2')
  const actorCall = calls.find(c => c.taskName === 'group-actor' && c.member === 'c-carol-2')
  assert.ok(actorCall)
  assert.ok(actorCall._opened?.context?.includes('旧仓库钥匙'))

  pool.disposeAll()
})

test('off-screen dark-box engine: interval gating vs manual trigger, maxActorsPerTick, saveTurnData merge, guideSource lifecycle & clear-hooks', async () => {
  assert.equal(parseOffscreenJson('```json\n{"progress_delta":2,"private_note_update":"找到账本","log_summary":"潜入地下室。","interrupt_hook":"门缝里渗出药水味。"}\n```').progress_delta, 2)

  const cards = [
    { id: 'cards/alice.png', name: '爱丽丝', imageUrl: '' },
    { id: 'cards/carol.png', name: '卡萝尔', imageUrl: '' },
    { id: 'cards/dave.png', name: '戴夫', imageUrl: '' },
    { id: 'cards/eve.png', name: '伊芙', imageUrl: '' }
  ]
  const rawCards = {
    'cards/alice.png': { data: { name: '爱丽丝', description: '在场角色' } },
    'cards/carol.png': { data: { name: '卡萝尔', description: '炼金术士' } },
    'cards/dave.png': { data: { name: '戴夫', description: '酒馆老板' } },
    'cards/eve.png': { data: { name: '伊芙', description: '游吟诗人' } }
  }

  const offscreenCalls = []
  const mock = createPhase2MockTavern({
    cards,
    rawCards,
    async onRunTask(input) {
      if (input.taskName === 'group-offscreen') {
        offscreenCalls.push(input.title)
        if (input.title.includes('卡萝尔')) {
          return {
            text: JSON.stringify({
              progress_delta: 2,
              private_note_update: '地下室发现了旧账本。',
              log_summary: '卡萝尔破解了地下室柜锁并记录了账目。',
              interrupt_hook: '楼下传来玻璃器皿碎裂的清脆声响。<%bad%>'
            })
          }
        }
        return {
          text: JSON.stringify({
            progress_delta: 1,
            private_note_update: '马车已经备好。',
            log_summary: '戴夫在后院安排撤离马车。',
            interrupt_hook: '后巷响起低沉的马蹄声。'
          })
        }
      }
      return {
        text: JSON.stringify({
          inner_thought: '在场观察中。',
          emotion: '警惕',
          action_and_speech: '「楼下是不是有动静？」',
          private_note_update: '',
          wants_to_leave: false
        })
      }
    }
  })

  apply(mock.ctx)

  const stateHandler = mock.handlers.get(`${pluginName}/state`)
  const updateSettings = mock.handlers.get(`${pluginName}/update-settings`)
  const addChar = mock.handlers.get(`${pluginName}/add-character`)
  const updateChar = mock.handlers.get(`${pluginName}/update-character`)
  const triggerOffscreen = mock.handlers.get(`${pluginName}/trigger-offscreen`)
  const clearHooks = mock.handlers.get(`${pluginName}/clear-hooks`)
  const consultTool = mock.registeredTools.get('consult_characters')

  await updateSettings({
    gameId: 'game-p2',
    patch: {
      enabled: true,
      offscreen: { enabled: true, intervalTurns: 4, maxActorsPerTick: 2 }
    }
  })

  const alice = (await addChar({ gameId: 'game-p2', cardId: 'cards/alice.png', present: true })).addedCharacter
  const carol = (await addChar({ gameId: 'game-p2', cardId: 'cards/carol.png', present: false })).addedCharacter
  const dave = (await addChar({ gameId: 'game-p2', cardId: 'cards/dave.png', present: false })).addedCharacter
  const eve = (await addChar({ gameId: 'game-p2', cardId: 'cards/eve.png', present: false })).addedCharacter

  // Give all 3 offscreen characters active agendas (maxActorsPerTick = 2 should throttle!)
  await updateChar({ gameId: 'game-p2', charId: carol.id, patch: { agenda: { title: '搜查地下室', progress: 0, max: 3, active: true } } })
  await updateChar({ gameId: 'game-p2', charId: dave.id, patch: { agenda: { title: '准备后院马车', progress: 0, max: 2, active: true } } })
  await updateChar({ gameId: 'game-p2', charId: eve.id, patch: { agenda: { title: '打探城门守卫', progress: 0, max: 4, active: true } } })

  // Turns 1..3 should NOT trigger offscreen settlementTask (intervalTurns = 4)
  for (const t of [1, 2, 3]) {
    await mock.settleTurn(t, `第 ${t} 轮正文`, `tv-${t}`)
  }
  assert.equal(offscreenCalls.length, 0)

  // Turn 4: Alice acts in foreground, then Turn 4 settles -> triggers offscreen-tick!
  mock.setInFlight(true)
  await consultTool.execute(
    { character_ids: [alice.id], scene_context: '酒馆大厅灯光昏暗。' },
    { agent: { session: { id: 'game-p2' } }, signal: new AbortController().signal }
  )
  await mock.settleTurn(4, '第 4 轮正文：爱丽丝环顾大厅。', 'tv-4')

  // Only 2 offscreen actors ran due to maxActorsPerTick = 2 (Carol & Dave, NOT Eve)
  assert.equal(offscreenCalls.length, 2)
  assert.ok(offscreenCalls.some(t => t.includes('卡萝尔')))
  assert.ok(offscreenCalls.some(t => t.includes('戴夫')))
  assert.ok(!offscreenCalls.some(t => t.includes('伊芙')))

  // Verify saveTurnData merged offscreenLogs WITHOUT clobbering Turn 4's actors receipt!
  const turn4Record = await mock.tavern.readTurnData({ gameId: 'game-p2', turn: 4 })
  assert.equal(turn4Record.data.actors.length, 1)
  assert.equal(turn4Record.data.actors[0].charId, alice.id)
  assert.equal(turn4Record.data.offscreenLogs.length, 2)
  assert.equal(turn4Record.data.offscreenLogs[0].progressAfter, 2)

  // Verify state updates: lastTickTurn = 4, pendingHooks populated, privateNotes updated
  const stAfterT4 = await stateHandler({ gameId: 'game-p2' })
  assert.equal(stAfterT4.offscreen.lastTickTurn, 4)
  assert.equal(stAfterT4.pendingHooks.length, 2)
  const carolAfterT4 = stAfterT4.characters.find(c => c.id === carol.id)
  assert.equal(carolAfterT4.agenda.progress, 2)
  assert.equal(carolAfterT4.agenda.active, true)
  assert.equal(carolAfterT4.privateNotes.length, 1)

  // guideSource delivers clean plain-text cues (<= 1500 chars, no directives)
  // If foreground turn aborts (never settles), pendingHooks MUST NOT be lost!
  const guideText = await mock.readGuides(5)
  assert.ok(guideText.includes('楼下传来玻璃器皿碎裂的清脆声响'))
  assert.ok(!guideText.includes('<%bad%>'))
  assert.ok(guideText.length <= 1500)
  assert.equal((await stateHandler({ gameId: 'game-p2' })).pendingHooks.length, 2, 'hooks preserved before turn settles')

  // Once Turn 5 settles, delivered hooks are consumed cleanly
  await mock.settleTurn(5, '第 5 轮正文：楼下传来的碎裂声引来众人侧目。', 'tv-5')
  assert.equal((await stateHandler({ gameId: 'game-p2' })).pendingHooks.length, 0)
  assert.equal(await mock.readGuides(6), '')

  // Manual trigger-offscreen RPC bypasses interval check (even at turn 5, lastTickTurn=4)
  offscreenCalls.length = 0
  const manualRes = await triggerOffscreen({ gameId: 'game-p2' })
  assert.equal(manualRes.tickResult.ok, true)
  assert.equal(manualRes.tickResult.skipped, false)
  assert.equal(offscreenCalls.length, 2)
  // Carol hit progress 3/3 -> agenda becomes active: false!
  const carolDone = manualRes.characters.find(c => c.id === carol.id)
  assert.equal(carolDone.agenda.progress, 3)
  assert.equal(carolDone.agenda.active, false)
  assert.equal(manualRes.pendingHooks.length, 2)

  // clear-hooks RPC: single hook dismiss, then clear all
  const firstHookId = manualRes.pendingHooks[0].id
  const afterDismissOne = await clearHooks({ gameId: 'game-p2', hookId: firstHookId })
  assert.equal(afterDismissOne.pendingHooks.length, 1)
  const afterClearAll = await clearHooks({ gameId: 'game-p2' })
  assert.equal(afterClearAll.pendingHooks.length, 0)

  mock.disposeAll()
})
