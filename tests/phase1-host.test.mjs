import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name as pluginName } from '../index.mjs'
import {
  buildActorOpening,
  buildActorSystemPrompt,
  compileCharacterCard,
  estimateTokens,
  replaceMacros
} from '../lib/card-compiler.mjs'
import { parseActorJson, buildActorTurnPrompt } from '../lib/actor-pool.mjs'
import { fitGameStateWithinBudget, MAX_GAME_DATA_BYTES } from '../lib/cast-store.mjs'
import {
  buildDmPromptSection,
  buildDmTurnSection,
  deriveShortAliases,
  buildGroupContextSnapshot
} from '../lib/dm-orchestrator.mjs'
import { sanitizeStoryTextForActor } from '../lib/timeline-sync.mjs'

function createMockTavern({
  gameId = 'game-1',
  playerName = '林默',
  cards = [],
  rawCards = {},
  worldbooks = {},
  gameCardId = 'cards/default.png',
  gameCard = { name: '默认测试底座卡', extensions: {} },
  onRunTask
} = {}) {
  const gameData = new Map()
  const turnData = new Map() // `${gameId}:${turn}` -> { turn, textVersion, data }
  const turns = new Map() // `${gameId}:${turn}` -> { turn, textVersion, text }
  const publishedStates = []
  const registeredMembers = new Map()
  const promptSections = []
  const turnSections = []
  const registeredTools = new Map()
  const handlers = new Map()
  const settledListeners = []
  const timelineListeners = []
  const removedListeners = []
  const effectCleanups = []

  let currentTurn = 0
  let inFlightTurn = false
  let currentTextVersion = null

  const SECTION_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/

  const tavern = {}

  function assertBound(self) {
    if (self !== tavern) {
      throw new Error('请勿解构 tavern 方法；必须通过 tavern.method() 调用')
    }
  }

  Object.assign(tavern, {
    capabilities: { guideSource: 1, taskHistoryRecall: 1 },
    async getGameCardId({ gameId: gId } = {}) {
      assertBound(this)
      return gId === gameId ? gameCardId : null
    },
    async getCard({ gameId: gId } = {}) {
      assertBound(this)
      return gId === gameId ? structuredClone(gameCard) : null
    },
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
          },
          {
            provider: 'anthropic',
            providerName: 'Anthropic',
            models: [{ id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet' }]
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
        throw Object.assign(new Error('textVersion 不是这一轮当前显示的正文版本'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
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
      if (!SECTION_RE.test(name)) throw new Error('invalid state name')
      publishedStates.push({ gameId: gId, name, data: structuredClone(data) })
    },
    member({ name, title, system, tools } = {}) {
      assertBound(this)
      if (typeof name !== 'string' || !SECTION_RE.test(name)) {
        throw new Error(`invalid member name: ${name}`)
      }
      if (registeredMembers.has(name)) {
        throw new Error(`成员 ${name} 已注册`)
      }
      const entry = { name, title, ownPrefix: system !== undefined, tools }
      registeredMembers.set(name, entry)
      return () => {
        if (registeredMembers.get(name) === entry) registeredMembers.delete(name)
      }
    },
    async runTask(input = {}) {
      assertBound(this)
      const member = registeredMembers.get(input.member)
      if (!member) throw new Error(`未注册成员 ${input.member}`)
      if (member.ownPrefix && (input.system !== undefined || (input.tools && input.tools.length))) {
        throw new Error('成员已有自己的系统提示词，不能覆盖 system/tools')
      }
      if (input.history === 'conversation' && typeof input.opening === 'function') {
        const opened = await input.opening()
        assert.equal(typeof opened?.prefix, 'string')
        assert.ok(opened.context === undefined || typeof opened.context === 'string')
        input._opened = opened
      }
      if (typeof onRunTask === 'function') {
        return await onRunTask(input)
      }
      return {
        text: JSON.stringify({
          inner_thought: '默不作声',
          emotion: '平静',
          action_and_speech: '点了点头。',
          private_note_update: '',
          wants_to_leave: false
        }),
        traceSessionId: `trace-${input.member}`
      }
    },
    promptSection(entry) {
      assertBound(this)
      promptSections.push(entry)
      return () => {
        const i = promptSections.indexOf(entry)
        if (i >= 0) promptSections.splice(i, 1)
      }
    },
    turnSection(entry) {
      assertBound(this)
      turnSections.push(entry)
      return () => {
        const i = turnSections.indexOf(entry)
        if (i >= 0) turnSections.splice(i, 1)
      }
    },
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
    promptSections,
    turnSections,
    registeredTools,
    handlers,
    setInFlight(flag) {
      inFlightTurn = flag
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
      return snapshot
    },
    async emitTimelineChanged(event) {
      if (event.kind === 'rollback' && Number.isSafeInteger(event.turn)) {
        for (const k of Array.from(turns.keys())) {
          const t = Number(k.split(':').pop())
          if (t >= event.turn) turns.delete(k)
        }
        currentTurn = Math.max(0, event.turn - 1)
        currentTextVersion = currentTurn > 0 ? turns.get(`${gameId}:${currentTurn}`)?.textVersion || null : null
      }
      for (const fn of timelineListeners) {
        await fn({ gameId, ...event })
      }
    },
    async emitGameRemoved(id = gameId) {
      for (const fn of removedListeners) {
        await fn({ gameId: id })
      }
    },
    disposeAll() {
      while (effectCleanups.length) effectCleanups.pop()()
    }
  }
}

test('card-compiler: macro replacement, token budgeting, and constant/non-constant lore split', () => {
  assert.equal(replaceMacros('{{CHAR}}看着{{user}}，{{Char}}点头。', { charName: '艾琳', playerName: '阿哲' }), '艾琳看着阿哲，艾琳点头。')
  assert.ok(estimateTokens('你好世界') >= 2)
  assert.ok(estimateTokens('Hello world!') >= 3)

  const longDesc = '银发剑士。'.repeat(1200)
  const hugeConst = '帝国禁咒典籍条目。'.repeat(700)
  const compiled = compileCharacterCard({
    cardId: 'cards/erin.png',
    cardSummary: { id: 'cards/erin.png', name: '艾琳', imageUrl: '/api/img/erin' },
    playerName: '阿哲',
    rawCard: {
      spec: 'chara_card_v2',
      data: {
        name: '艾琳',
        description: `{{char}}曾侍奉{{user}}。${longDesc}`,
        personality: '冷静克制，外冷内热。',
        scenario: '雨夜酒馆。',
        mes_example: '{{char}}：别靠太近，{{user}}。',
        first_mes: '欢迎。'
      }
    },
    worldbook: {
      revision: 3,
      entries: [
        { uid: 1, comment: '核心誓约', content: '{{char}}背负古老誓约。', constant: true, enabled: true, key: ['誓约'] },
        { uid: 2, comment: '超长常驻', content: hugeConst, constant: true, enabled: true, key: ['典籍'] },
        { uid: 3, comment: '秘密往事', content: '{{char}}曾在北境失手。', constant: false, enabled: true, key: ['北境', '往事'] },
        { uid: 4, comment: '已禁用条目', content: '不应出现', constant: true, enabled: false, key: ['禁用'] }
      ]
    }
  })

  assert.equal(compiled.name, '艾琳')
  assert.equal(compiled.imageUrl, '/api/img/erin')
  assert.ok(compiled.prefixTokens <= 3300, `prefixTokens should be <= 3300, got ${compiled.prefixTokens}`)
  assert.ok(compiled.prefix.includes('艾琳曾侍奉阿哲'))
  assert.ok(compiled.prefix.includes('核心誓约'))
  // Overflow constant entry + non-constant entry go to loreEntries, disabled entry skipped
  assert.equal(compiled.loreEntries.length, 2)
  assert.ok(compiled.loreIndexText.includes('秘密往事'))
  assert.ok(!compiled.loreIndexText.includes('已禁用条目'))

  const sys = buildActorSystemPrompt(compiled)
  assert.ok(sys.includes('艾琳'))
  assert.ok(sys.includes('秘密往事'))
  const opening = buildActorOpening(compiled, '上一轮你在酒馆喝茶。')
  assert.equal(opening.prefix, compiled.prefix)
  assert.equal(opening.context, '上一轮你在酒馆喝茶。')
})

test('parseActorJson: handles clean JSON, code fences, noisy wrappers, and plain fallback', () => {
  const clean = parseActorJson('{"inner_thought":"试探一下","emotion":"狐疑","action_and_speech":"挑了挑眉。","private_note_update":"记住对方很谨慎","wants_to_leave":false}')
  assert.equal(clean.inner_thought, '试探一下')
  assert.equal(clean.emotion, '狐疑')
  assert.equal(clean.action_and_speech, '挑了挑眉。')
  assert.equal(clean.private_note_update, '记住对方很谨慎')
  assert.equal(clean.wants_to_leave, false)

  const fenced = parseActorJson('当然，这是回应：\n```json\n{"inner_thought":"想走","emotion":"不耐","action_and_speech":"起身理了理衣袖。","private_note_update":"","wants_to_leave":true}\n```\n结束。')
  assert.equal(fenced.emotion, '不耐')
  assert.equal(fenced.wants_to_leave, true)

  const plain = parseActorJson('她冷冷地看了你一眼，一言不发地转过身。')
  assert.equal(plain.inner_thought, '')
  assert.equal(plain.action_and_speech, '她冷冷地看了你一眼，一言不发地转过身。')
  assert.equal(plain.wants_to_leave, false)
})

test('phase1 host flow: lightweight saveGameData, parallel consult_characters, timeout resilience, deferred saveTurnData, epistemic isolation & rollback', async () => {
  const cards = [
    { id: 'cards/alice.png', name: '爱丽丝', imageUrl: '/img/alice.png' },
    { id: 'cards/bob.png', name: '鲍勃', imageUrl: '/img/bob.png' },
    { id: 'cards/carol.png', name: '卡萝尔', imageUrl: '/img/carol.png' },
    { id: 'cards/dave.png', name: '戴夫', imageUrl: '/img/dave.png' }
  ]
  const rawCards = {
    'cards/alice.png': { data: { name: '爱丽丝', description: '{{char}}是情报贩子，与{{user}}合作。', personality: '敏锐狡黠' } },
    'cards/bob.png': { data: { name: '鲍勃', description: '{{char}}是退役佣兵。', personality: '寡言稳重' } },
    'cards/carol.png': { data: { name: '卡萝尔', description: '{{char}}是炼金术士。', personality: '好奇神经质' } },
    'cards/dave.png': { data: { name: '戴夫', description: '{{char}}是酒馆老板。', personality: '圆滑世故' } }
  }
  const worldbooks = {
    'cards/alice.png': {
      revision: 1,
      entries: [
        { uid: 1, comment: '暗号', content: '三短一长敲门声。', constant: true, enabled: true, key: ['暗号'] },
        { uid: 2, comment: '地下室秘密', content: '藏着一份通缉令。', constant: false, enabled: true, key: ['地下室'] }
      ]
    }
  }

  const capturedPrompts = []
  let bobShouldHang = false

  const mock = createMockTavern({
    cards,
    rawCards,
    worldbooks,
    async onRunTask(input) {
      capturedPrompts.push({
        member: input.member,
        prompt: input.prompt,
        opened: input._opened || null
      })

      if (bobShouldHang && input.member.includes('c-') && input.title.includes('鲍勃')) {
        return new Promise((_resolve, reject) => {
          input.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted by timeout'), { name: 'TimeoutError' }))
          }, { once: true })
        })
      }

      if (input.title.includes('爱丽丝')) {
        return {
          text: JSON.stringify({
            inner_thought: '他在打听地下室的消息，得装作不知道。',
            emotion: '警觉微笑',
            action_and_speech: '「一杯黑麦酒，谢谢。」爱丽丝指尖轻叩吧台。',
            private_note_update: '林默正在打听旧仓库的事。',
            wants_to_leave: false
          }),
          traceSessionId: 'trace-alice-1'
        }
      }
      if (input.title.includes('鲍勃')) {
        return {
          text: JSON.stringify({
            inner_thought: '门口有脚步声。',
            emotion: '戒备',
            action_and_speech: '鲍勃按住腰间刀柄，微微侧身挡住门缝。',
            private_note_update: '',
            wants_to_leave: false
          }),
          traceSessionId: 'trace-bob-1'
        }
      }
      return {
        text: JSON.stringify({
          inner_thought: '先观察看看。',
          emotion: '好奇',
          action_and_speech: '推了推护目镜，凑近桌边。',
          private_note_update: '需要记录样本。',
          wants_to_leave: false
        }),
        traceSessionId: 'trace-other-1'
      }
    }
  })

  const applyResult = apply(mock.ctx, { perActorTimeoutMs: 60 })
  assert.equal(applyResult, undefined)

  // 1. Initial state & settings
  const stateHandler = mock.handlers.get(`${pluginName}/state`)
  const updateSettings = mock.handlers.get(`${pluginName}/update-settings`)
  const addChar = mock.handlers.get(`${pluginName}/add-character`)
  const updateChar = mock.handlers.get(`${pluginName}/update-character`)
  const turnReceiptsHandler = mock.handlers.get(`${pluginName}/turn-receipts`)

  const init = await stateHandler({ gameId: 'game-1' })
  assert.equal(init.enabled, false)
  assert.equal(init.outputMode, 'fused')

  await updateSettings({
    gameId: 'game-1',
    patch: {
      enabled: true,
      outputMode: 'bubbles',
      antiSpoiler: false,
      maxWakePerTurn: 2,
      defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' }
    }
  })

  // 2. Add 3 characters: Alice (present), Bob (present), Carol (offscreen)
  const resAlice = await addChar({ gameId: 'game-1', cardId: 'cards/alice.png', present: true })
  const resBob = await addChar({ gameId: 'game-1', cardId: 'cards/bob.png', present: true })
  const resCarol = await addChar({ gameId: 'game-1', cardId: 'cards/carol.png', present: false })
  const alice = resAlice.addedCharacter
  const bob = resBob.addedCharacter
  const carol = resCarol.addedCharacter

  // Verify heavy compiled loreEntries and prefix are NOT stored in saveGameData
  const savedRaw = JSON.stringify(mock.gameData.get('game-1'))
  assert.ok(!savedRaw.includes('地下室秘密'))
  assert.ok(!savedRaw.includes('三短一长敲门声'))
  assert.ok(Buffer.byteLength(savedRaw, 'utf8') < 58 * 1024)

  // Verify promptSection / turnSection reflect 'bubbles' mode & [[group_reply:<charId>]]
  const promptText = await mock.promptSections[0].text({ gameId: 'game-1' })
  const turnTextBubbles = await mock.turnSections[0].text({ gameId: 'game-1' })
  assert.ok(promptText.includes('consult_characters'))
  assert.ok(promptText.includes('submit_story'))
  assert.ok(promptText.includes('空间隔离'))
  assert.ok(turnTextBubbles.includes('[[group_reply:<charId>]]'))
  assert.ok(turnTextBubbles.includes(`[${alice.id}] 爱丽丝`))
  assert.ok(turnTextBubbles.includes('离场角色'))
  assert.ok(turnTextBubbles.includes(`[${carol.id}] 卡萝尔`))

  // Also test fused mode prompt differences
  const fusedState = buildDmTurnSection({ ...resCarol, outputMode: 'fused' })
  assert.ok(fusedState.includes('融合叙事（fused）'))
  assert.ok(!fusedState.includes('[[group_reply:<charId>]]'))
  assert.ok(buildDmPromptSection({ enabled: false }) === '')

  // 3. Tool `when` check
  const tool = mock.registeredTools.get('consult_characters')
  assert.equal(await tool.when({ agent: { session: { id: 'game-1' } } }), true)
  assert.equal(await tool.when({ agent: null }), false)

  // 4. In-flight Turn 1: consult_characters runs while turn is NOT settled yet
  mock.setInFlight(true)
  const toolRaw = await tool.execute(
    { scene_context: '雨夜酒馆内，林默推门而入走向吧台。' },
    { agent: { session: { id: 'game-1' } }, signal: new AbortController().signal }
  )
  const toolOut = JSON.parse(toolRaw)
  assert.equal(toolOut.ok, true)
  assert.equal(toolOut.mode, 'bubbles')
  assert.ok(toolOut.format_hint.includes('submit_story'))
  assert.ok(toolOut.format_hint.includes('[[group_reply:<charId>]]'))
  assert.equal(toolOut.consultedCount, 2) // maxWakePerTurn = 2 (Alice & Bob)
  assert.equal(toolOut.characters[0].name, '爱丽丝')
  assert.equal(toolOut.characters[0].inner_thought_private, '他在打听地下室的消息，得装作不知道。')

  // Verify saveTurnData was NOT called during in-flight tool execution, but group-live WAS published
  assert.equal(mock.turnData.size, 0)
  assert.ok(mock.publishedStates.some(p => p.name === 'group-live'))

  // 5. Settle Turn 1 -> saveTurnData persists receipt, witnessedTurns updated ONLY for present chars
  await mock.settleTurn(1, '第1轮正文：爱丽丝轻叩吧台，鲍勃按住刀柄，两人交换了一个眼神。', 'tv-1')

  const t1Receipt = await turnReceiptsHandler({ gameId: 'game-1', turn: 1 })
  assert.equal(t1Receipt.textVersion, 'tv-1')
  assert.equal(t1Receipt.receipt.actors.length, 2)
  assert.equal(t1Receipt.receipt.actors[0].innerThought, '他在打听地下室的消息，得装作不知道。')

  const afterTurn1 = await stateHandler({ gameId: 'game-1' })
  const alice1 = afterTurn1.characters.find(c => c.id === alice.id)
  const bob1 = afterTurn1.characters.find(c => c.id === bob.id)
  const carol1 = afterTurn1.characters.find(c => c.id === carol.id)
  assert.deepEqual(alice1.witnessedTurns, [1])
  assert.deepEqual(bob1.witnessedTurns, [1])
  assert.deepEqual(carol1.witnessedTurns, []) // offscreen!
  assert.equal(alice1.privateNotes.length, 1)
  assert.equal(alice1.privateNotes[0].text, '林默正在打听旧仓库的事。')

  // 6. Turn 2: Carol is still offscreen; Turn 2 settles with auxiliary tags + secret plot only Alice & Bob saw
  await mock.settleTurn(2, '<acg_think>\n<!--\nsecret\n-->\nNPC: Alice\n</acg_think>\n\n[[group_reply:alice]]\n第2轮绝密正文：爱丽丝把旧仓库钥匙交给了林默。\n[[/group_reply]]', 'tv-2')

  // 7. Turn 3: Carol enters scene (present: true), Bob hangs (timeout test), antiSpoiler enabled
  await updateSettings({ gameId: 'game-1', patch: { antiSpoiler: true, maxWakePerTurn: 3 } })
  await updateChar({ gameId: 'game-1', charId: carol.id, patch: { present: true } })

  bobShouldHang = true
  capturedPrompts.length = 0
  mock.setInFlight(true)

  const toolRaw3 = await tool.execute(
    { scene_context: '卡萝尔推开酒馆大门走进来。' },
    { agent: { session: { id: 'game-1' } }, signal: new AbortController().signal }
  )
  const toolOut3 = JSON.parse(toolRaw3)

  // Anti-spoiler hides inner_thought_private from DM output
  const aliceRes3 = toolOut3.characters.find(c => c.charId === alice.id)
  const bobRes3 = toolOut3.characters.find(c => c.charId === bob.id)
  const carolRes3 = toolOut3.characters.find(c => c.charId === carol.id)

  assert.equal(aliceRes3.ok, true)
  assert.equal(aliceRes3.inner_thought_private, undefined)
  assert.ok(!capturedPrompts.some(p => p.prompt.includes('acg_think') || p.prompt.includes('[[group_reply')), 'sanitized stories strip think blocks and bubble tags')
  assert.equal(bobRes3.ok, false) // Bob timed out gracefully without failing Alice or Carol!
  assert.ok(bobRes3.error.includes('超时'))
  assert.equal(carolRes3.ok, true)

  // Verify epistemic isolation in prompts sent to Alice vs Carol:
  const alicePrompt3 = capturedPrompts.find(p => p.member === alice1.memberKey)
  const carolPrompt3 = capturedPrompts.find(p => p.member === carol1.memberKey)
  assert.ok(alicePrompt3.prompt.includes('第 1 轮') && alicePrompt3.prompt.includes('第2轮绝密正文'))
  assert.ok(!carolPrompt3.prompt.includes('旧仓库钥匙'), 'Off-screen Turn 2 MUST NOT leak to Carol!')
  assert.ok(!carolPrompt3.prompt.includes('第 1 轮'), 'Off-screen Turn 1 MUST NOT leak to Carol!')

  await mock.settleTurn(3, '第3轮正文：卡萝尔推门而入，发现气氛有些微妙。', 'tv-3')

  // 8. Timeline rollback to turn 2 (deleting turn 2 & 3, keeping turn 1)
  const aliceBeforeRollback = (await stateHandler({ gameId: 'game-1' })).characters.find(c => c.id === alice.id)
  const oldAliceMemberKey = aliceBeforeRollback.memberKey
  assert.ok(mock.registeredMembers.has(oldAliceMemberKey))

  await mock.emitTimelineChanged({ kind: 'rollback', turn: 2 })

  const afterRollback = await stateHandler({ gameId: 'game-1' })
  const aliceRolled = afterRollback.characters.find(c => c.id === alice.id)
  const carolRolled = afterRollback.characters.find(c => c.id === carol.id)

  assert.equal(aliceRolled.needsRebuild, true)
  assert.equal(aliceRolled.memberGen, 2)
  assert.notEqual(aliceRolled.memberKey, oldAliceMemberKey)
  assert.deepEqual(aliceRolled.witnessedTurns, [1])
  assert.equal(aliceRolled.lastWitnessedTurn, 1)
  // Carol only witnessed turn 3, which was >= 2, so she has 0 witnessedTurns now
  assert.deepEqual(carolRolled.witnessedTurns, [])
  assert.equal(carolRolled.lastWitnessedTurn, 0)

  // Wait microtask for old member release
  await new Promise(r => setTimeout(r, 10))
  assert.equal(mock.registeredMembers.has(oldAliceMemberKey), false)

  // 9. Wake Alice after rollback -> opening().context contains Turn 1 recap + Turn 1 private note (NOT Turn 2/3!)
  capturedPrompts.length = 0
  bobShouldHang = false
  mock.setInFlight(true)
  await tool.execute(
    { character_ids: [alice.id], scene_context: '重新回到第1轮后的夜晚。' },
    { agent: { session: { id: 'game-1' } }, signal: new AbortController().signal }
  )
  const aliceRebuildCall = capturedPrompts.find(p => p.member === aliceRolled.memberKey)
  assert.ok(aliceRebuildCall.opened, 'Rebuild should invoke opening() for new memberKey')
  assert.ok(aliceRebuildCall.opened.context.includes('第 1 轮'))
  assert.ok(aliceRebuildCall.opened.context.includes('林默正在打听旧仓库的事'))
  assert.ok(!aliceRebuildCall.opened.context.includes('旧仓库钥匙'))

  await mock.settleTurn(2, '重写后的第2轮正文。', 'tv-2b')
  const afterRebuildSettle = await stateHandler({ gameId: 'game-1' })
  const aliceRebuilt = afterRebuildSettle.characters.find(c => c.id === alice.id)
  assert.equal(aliceRebuilt.needsRebuild, false)
  assert.deepEqual(aliceRebuilt.witnessedTurns, [1, 2])

  // 10. Game removal and plugin dispose cleanly release all live members
  assert.ok(mock.registeredMembers.size > 0)
  await mock.emitGameRemoved('game-1')
  await new Promise(r => setTimeout(r, 10))
  assert.equal(mock.registeredMembers.size, 0)

  mock.disposeAll()
})

test('RPC handlers (models, cards, rebuild-character, remove-character), timeline edit/fork, and 58KB budget trim', async () => {
  const cards = [
    { id: 'cards/alice.png', name: '爱丽丝', imageUrl: '/img/alice.png' }
  ]
  const rawCards = {
    'cards/alice.png': { data: { name: '爱丽丝', description: '情报贩子' } }
  }
  const mock = createMockTavern({ cards, rawCards })
  apply(mock.ctx)

  const modelsHandler = mock.handlers.get(`${pluginName}/models`)
  const cardsHandler = mock.handlers.get(`${pluginName}/cards`)
  const addChar = mock.handlers.get(`${pluginName}/add-character`)
  const rebuildChar = mock.handlers.get(`${pluginName}/rebuild-character`)
  const removeChar = mock.handlers.get(`${pluginName}/remove-character`)
  const updateSettings = mock.handlers.get(`${pluginName}/update-settings`)

  const modelsRes = await modelsHandler({ gameId: 'game-1' })
  assert.equal(modelsRes.catalog.length, 2)
  assert.equal(modelsRes.background.model, 'gpt-4.1-mini')

  const cardsRes = await cardsHandler({ gameId: 'game-1' })
  assert.equal(cardsRes.cards.length, 1)
  assert.equal(cardsRes.cards[0].id, 'cards/alice.png')

  await updateSettings({ gameId: 'game-1', patch: { enabled: true } })
  const added = await addChar({ gameId: 'game-1', cardId: 'cards/alice.png' })
  const charId = added.addedCharacter.id

  await mock.settleTurn(1, '第1轮正文', 'tv-1')

  // Rebuild character manually via RPC resets memberGen, needsRebuild, and estimatedTokens
  const rebuilt = await rebuildChar({ gameId: 'game-1', charId })
  assert.equal(rebuilt.character.memberGen, 2)
  assert.equal(rebuilt.character.needsRebuild, true)
  assert.equal(rebuilt.character.estimatedTokens, 0)

  // Timeline edit (e.g. dsh-tavern-autoproof proofread) preserves subagent sessions & cache
  await mock.emitTimelineChanged({ kind: 'edit' })
  const stateAfterEdit = await mock.handlers.get(`${pluginName}/state`)({ gameId: 'game-1' })
  assert.equal(stateAfterEdit.characters[0].memberGen, 2)
  assert.equal(stateAfterEdit.characters[0].needsRebuild, true)
  assert.deepEqual(stateAfterEdit.characters[0].witnessedTurns, [1])

  // Clear needsRebuild on settle, then verify timeline regenerate & fork increment memberGen and reset tokens
  await mock.handlers.get(`${pluginName}/update-character`)({ gameId: 'game-1', charId, patch: { estimatedTokens: 9000, needsRebuild: false } })
  await mock.emitTimelineChanged({ kind: 'regenerate', turn: 1 })
  const stateAfterRegen = await mock.handlers.get(`${pluginName}/state`)({ gameId: 'game-1' })
  assert.equal(stateAfterRegen.characters[0].memberGen, 3)
  assert.equal(stateAfterRegen.characters[0].needsRebuild, true)
  assert.equal(stateAfterRegen.characters[0].estimatedTokens, 0)

  // Timeline fork increments memberGen
  await mock.emitTimelineChanged({ kind: 'fork' })
  const stateAfterFork = await mock.handlers.get(`${pluginName}/state`)({ gameId: 'game-1' })
  assert.equal(stateAfterFork.characters[0].memberGen, 4)

  // Direct sanitizeStoryTextForActor check
  assert.equal(
    sanitizeStoryTextForActor('<acg_think>meta</acg_think>\n<!-- hidden -->\n<think>t</think>\n[[group_reply:c1]]你好[[/group_reply]]'),
    '你好'
  )

  // Remove character cleanly
  const removed = await removeChar({ gameId: 'game-1', charId })
  assert.equal(removed.removedCharacterId, charId)
  assert.equal(removed.characters.length, 0)

  // 58KB budget enforcement test
  const hugeState = {
    version: 1,
    enabled: true,
    pendingHooks: Array.from({ length: 20 }, (_, i) => ({ actorName: 'A', text: 'x'.repeat(300), id: i })),
    characters: Array.from({ length: 12 }, (_, idx) => ({
      id: `a000000${idx}`,
      cardId: `cards/c${idx}.png`,
      name: `角色${idx}`,
      brief: '简述'.repeat(150),
      memorySummary: '摘要'.repeat(400),
      witnessedTurns: Array.from({ length: 200 }, (_, t) => t + 1),
      privateNotes: Array.from({ length: 24 }, (_, n) => ({ turn: n + 1, text: '笔记'.repeat(180) }))
    }))
  }
  const fitted = fitGameStateWithinBudget(hugeState)
  assert.ok(Buffer.byteLength(JSON.stringify(fitted), 'utf8') <= MAX_GAME_DATA_BYTES)

  mock.disposeAll()
})

test('Blank DM stage card auto-enables Group DM, persists locale, and ignoreBasePersona injects DM override', async () => {
  const blankMock = createMockTavern({
    gameId: 'game-blank',
    gameCardId: 'cards/group-dm-blank-stage.json',
    gameCard: {
      name: '群聊劇場 · 空白 DM 舞台',
      extensions: { group_dm_stage: true }
    }
  })
  apply(blankMock.ctx)

  const stateHandler = blankMock.handlers.get(`${pluginName}/state`)
  const updateSettings = blankMock.handlers.get(`${pluginName}/update-settings`)

  const first = await stateHandler({ gameId: 'game-blank' })
  assert.equal(first.enabled, true)
  assert.equal(first.initialized, true)
  assert.equal(first.locale, 'zh-TW')
  assert.equal(first.baseCard.isBlankStage, true)

  // Manual turn-off persists because initialized === true
  const turnedOff = await updateSettings({ gameId: 'game-blank', patch: { enabled: false, locale: 'zh-CN', ignoreBasePersona: true } })
  assert.equal(turnedOff.enabled, false)
  assert.equal(turnedOff.locale, 'zh-CN')
  assert.equal(turnedOff.ignoreBasePersona, true)

  const second = await stateHandler({ gameId: 'game-blank' })
  assert.equal(second.enabled, false)
  assert.equal(second.locale, 'zh-CN')

  const overridePrompt = buildDmPromptSection({ enabled: true, ignoreBasePersona: true })
  assert.ok(overridePrompt.includes('忽略底座单角设定覆写'))

  // Fused mode consult_characters format_hint & needsRebuildCleared token self-healing
  const fusedMock = createMockTavern({
    gameId: 'game-fused',
    cards: [{ path: 'cards/alice.png', name: '爱丽丝' }],
    rawCards: { 'cards/alice.png': { data: { name: '爱丽丝', description: '调酒师' } } },
    onRunTask: async () => ({
      text: JSON.stringify({
        inner_thought: '静观其变。',
        emotion: '平静',
        action_and_speech: '爱丽丝擦了擦杯子。',
        private_note_update: '',
        wants_to_leave: false
      })
    })
  })
  apply(fusedMock.ctx, { autoInstallBlankStage: false })
  await fusedMock.handlers.get(`${pluginName}/update-settings`)({ gameId: 'game-fused', patch: { enabled: true, outputMode: 'fused' } })
  const addFused = await fusedMock.handlers.get(`${pluginName}/add-character`)({ gameId: 'game-fused', cardId: 'cards/alice.png' })
  const fCharId = addFused.addedCharacter.id
  // Seed stale inflated tokens from v0.2.0 + needsRebuild: true
  await fusedMock.handlers.get(`${pluginName}/update-character`)({ gameId: 'game-fused', charId: fCharId, patch: { needsRebuild: true, estimatedTokens: 12000 } })
  fusedMock.setInFlight(true)
  const fusedToolOut = JSON.parse(await fusedMock.registeredTools.get('consult_characters').execute(
    { scene_context: '店里很安静。' },
    { agent: { session: { id: 'game-fused' } }, signal: new AbortController().signal }
  ))
  assert.equal(fusedToolOut.mode, 'fused')
  assert.ok(fusedToolOut.format_hint.includes('submit_story'))
  await fusedMock.settleTurn(1, '第一轮正文。', 'tv-f1')
  const fusedAfter = await fusedMock.handlers.get(`${pluginName}/state`)({ gameId: 'game-fused' })
  assert.ok(fusedAfter.characters[0].estimatedTokens < 12000, 'stale inflated tokens self-healed on rebuild settle')
  fusedMock.disposeAll()

  blankMock.disposeAll()
})

test('Post-edit autoproof re-binding, state.turnReceipts self-heal, exact-turn readTurnData guard, and rollback pruning', async () => {
  const mock = createMockTavern({
    gameId: 'game-rebind',
    cards: [{ id: 'cards/alice.png', name: '范氏玉', imageUrl: '/img/yu.png' }],
    rawCards: { 'cards/alice.png': { data: { name: '范氏玉', description: '老闆娘' } } },
    onRunTask: async () => ({
      text: JSON.stringify({
        inner_thought: '先把賬本收起來。',
        emotion: '從容',
        action_and_speech: '「進來避避雨吧。」',
        private_note_update: '見過阿垂帶來的貨。',
        wants_to_leave: false
      })
    })
  })

  // Override turnData storage with DSH Tavern's real key-bound + <=turn lookup semantics:
  // saveTurnData({ turn, textVersion, data }) binds to (turn, key), and readTurnData({ turn })
  // returns the newest record at turn <= wanted whose key equals currentKey(turn).
  const keyedTurnRecords = [] // { gameId, turn, key, data, updatedAt }
  mock.tavern.saveTurnData = async function ({ gameId: gId, turn, textVersion, data } = {}) {
    const cur = mock.turns.get(`${gId}:${turn}`)
    if (!cur || turn > (await mock.tavern.getTurnState({ gameId: gId })).turn) {
      throw Object.assign(new Error('这一轮不存在'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
    }
    const key = cur.textVersion
    if (textVersion !== undefined && textVersion !== key) {
      throw Object.assign(new Error('textVersion stale'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
    }
    for (let i = keyedTurnRecords.length - 1; i >= 0; i--) {
      if (keyedTurnRecords[i].gameId === gId && keyedTurnRecords[i].turn === turn && keyedTurnRecords[i].key === key) {
        keyedTurnRecords.splice(i, 1)
      }
    }
    if (data !== null) {
      keyedTurnRecords.push({ gameId: gId, turn, key, data: structuredClone(data), updatedAt: Date.now() })
    }
    return { turn, textVersion: key }
  }
  mock.tavern.readTurnData = async function ({ gameId: gId, turn } = {}) {
    const matching = keyedTurnRecords
      .filter(r => r.gameId === gId && r.turn <= turn)
      .sort((a, b) => b.turn - a.turn || b.updatedAt - a.updatedAt)
    for (const r of matching) {
      const active = mock.turns.get(`${gId}:${r.turn}`)
      if (active && active.textVersion === r.key) {
        return { turn: r.turn, textVersion: r.key, data: structuredClone(r.data) }
      }
    }
    return null
  }

  apply(mock.ctx, { autoInstallBlankStage: false })

  const stateHandler = mock.handlers.get(`${pluginName}/state`)
  const updateSettings = mock.handlers.get(`${pluginName}/update-settings`)
  const addChar = mock.handlers.get(`${pluginName}/add-character`)
  const turnReceiptsHandler = mock.handlers.get(`${pluginName}/turn-receipts`)
  const tool = mock.registeredTools.get('consult_characters')

  await updateSettings({ gameId: 'game-rebind', patch: { enabled: true, outputMode: 'bubbles' } })
  const { addedCharacter: yu } = await addChar({ gameId: 'game-rebind', cardId: 'cards/alice.png' })

  // Turn 2: consult + settle with original textVersion k2-orig
  mock.setInFlight(true)
  await tool.execute({ scene_context: '雨夜店內點起暖燈。' }, { agent: { session: { id: 'game-rebind' } }, signal: new AbortController().signal })
  await mock.settleTurn(2, '[[group_reply:' + yu.id + ']]「進來避避雨吧。」[[/group_reply]]', 'k2-orig')

  const afterFirst = await stateHandler({ gameId: 'game-rebind' })
  const tokensAfterFirst = afterFirst.characters[0].estimatedTokens
  assert.equal(afterFirst.characters[0].privateNotes.length, 1)
  assert.ok(afterFirst.turnReceipts['2'], 'compact receipt persisted in game state')

  // Simulate dsh-tavern-autoproof editTurn changing Turn 2 textVersion to k2-proofread
  // and firing onTimelineChanged({ kind: 'edit' }) + second onTurnSettled
  mock.turns.set('game-rebind:2', {
    turn: 2,
    textVersion: 'k2-proofread',
    text: '[[group_reply:' + yu.id + ']]「進來避避雨吧。」[[/group_reply]]'
  })
  await mock.emitTimelineChanged({ kind: 'edit', turn: 2 })
  await mock.settleTurn(2, '[[group_reply:' + yu.id + ']]「進來避避雨吧。」[[/group_reply]]', 'k2-proofread')

  const r2AfterEdit = await turnReceiptsHandler({ gameId: 'game-rebind', turn: 2 })
  assert.equal(r2AfterEdit.turn, 2)
  assert.equal(r2AfterEdit.textVersion, 'k2-proofread')
  assert.equal(r2AfterEdit.receipt.actors[0].innerThought, '先把賬本收起來。')

  // Must NOT double-increment notes or tokens on second settle
  const afterEditState = await stateHandler({ gameId: 'game-rebind' })
  assert.equal(afterEditState.characters[0].privateNotes.length, 1)
  assert.equal(afterEditState.characters[0].estimatedTokens, tokensAfterFirst)
  assert.deepEqual(afterEditState.characters[0].witnessedTurns, [2])

  // Exact-turn check: Turn 3 has NO receipt of its own, even though readTurnData(3) falls back to turn<=3 (Turn 2)
  await mock.settleTurn(3, '一段無角色回執的純旁白。', 'k3-solo')
  const r3Solo = await turnReceiptsHandler({ gameId: 'game-rebind', turn: 3 })
  assert.equal(r3Solo.turn, 3)
  assert.equal(r3Solo.receipt, null)

  // Self-heal check after DSH restart: wipe k2-proofread from keyedTurnRecords (simulating legacy un-rebound edit)
  for (let i = keyedTurnRecords.length - 1; i >= 0; i--) {
    if (keyedTurnRecords[i].turn === 2 && keyedTurnRecords[i].key === 'k2-proofread') {
      keyedTurnRecords.splice(i, 1)
    }
  }
  const healed = await turnReceiptsHandler({ gameId: 'game-rebind', turn: 2 })
  assert.equal(healed.recovered, true)
  assert.equal(healed.receipt.actors[0].emotion, '從容')
  await new Promise(r => setTimeout(r, 10))
  const readAfterHeal = await mock.tavern.readTurnData({ gameId: 'game-rebind', turn: 2 })
  assert.equal(readAfterHeal.turn, 2)
  assert.equal(readAfterHeal.textVersion, 'k2-proofread')

  // Rollback turn 2 prunes state.turnReceipts['2']
  await mock.emitTimelineChanged({ kind: 'rollback', turn: 2 })
  const afterRollback = await stateHandler({ gameId: 'game-rebind' })
  assert.equal(afterRollback.turnReceipts['2'], undefined)

  mock.disposeAll()
})

test('Concurrent onTurnSettled(v1) + immediate autoproof editTurn(v2) race, publishOutput group-context, live provider & zh-TW locale', async () => {
  const publishedOutputs = []
  let slowUpdateOnce = true
  const mock = createMockTavern({
    gameId: 'game-race',
    cards: [{ id: 'cards/chui.png', name: '越南情事之阮氏垂', imageUrl: '/img/chui.png' }],
    rawCards: { 'cards/chui.png': { data: { name: '越南情事之阮氏垂', description: '跑船的姑娘' } } },
    onRunTask: async () => ({
      text: JSON.stringify({
        inner_thought: '先看他怎麼接招。',
        emotion: '直率',
        action_and_speech: '「嗨——找誰？」',
        private_note_update: '初見面。',
        wants_to_leave: false
      })
    })
  })

  mock.tavern.publishOutput = async function ({ gameId: gId, turn, name, value } = {}) {
    publishedOutputs.push({ gameId: gId, turn, name, value: structuredClone(value) })
    return { turn, textVersion: mock.turns.get(`${gId}:${turn}`)?.textVersion || '' }
  }

  const origReadGameData = mock.tavern.readGameData.bind(mock.tavern)
  mock.tavern.readGameData = async function (args) {
    if (slowUpdateOnce) {
      slowUpdateOnce = false
      await new Promise(r => setTimeout(r, 25))
    }
    return origReadGameData(args)
  }

  apply(mock.ctx, { autoInstallBlankStage: false })

  const stateHandler = mock.handlers.get(`${pluginName}/state`)
  const updateSettings = mock.handlers.get(`${pluginName}/update-settings`)
  const addChar = mock.handlers.get(`${pluginName}/add-character`)
  const turnReceiptsHandler = mock.handlers.get(`${pluginName}/turn-receipts`)
  const tool = mock.registeredTools.get('consult_characters')

  await updateSettings({ gameId: 'game-race', patch: { enabled: true, outputMode: 'bubbles', locale: 'zh-TW' } })
  const { addedCharacter: chui } = await addChar({ gameId: 'game-race', cardId: 'cards/chui.png' })

  // Verify live cross-plugin provider & deriveShortAliases
  assert.deepEqual(deriveShortAliases('越南情事之阮氏垂'), ['阮氏垂', '垂'])
  assert.deepEqual(deriveShortAliases('司波達也'), ['達也'])
  const liveProvider = globalThis[Symbol.for('dsh-tavern-group-dm.contextProvider')]
  assert.equal(typeof liveProvider, 'function')
  const liveCtx = liveProvider('game-race')
  assert.equal(liveCtx.enabled, true)
  assert.equal(liveCtx.outputMode, 'bubbles')
  assert.equal(liveCtx.locale, 'zh-TW')
  assert.deepEqual(liveCtx.characters[0].aliases, ['阮氏垂', '垂'])

  // Verify zh-TW locale alignment in DM turnSection and actor turn prompt
  const curState = await stateHandler({ gameId: 'game-race' })
  const dmTurnText = buildDmTurnSection(curState)
  assert.ok(dmTurnText.includes('繁体中文') || dmTurnText.includes('正体中文'))
  const actorPromptTw = buildActorTurnPrompt({
    char: curState.characters[0],
    sceneContext: '下雨的巷口。',
    mode: 'bubbles',
    locale: 'zh-TW'
  })
  assert.ok(actorPromptTw.includes('繁体中文') || actorPromptTw.includes('正体中文'))
  const actorPromptCn = buildActorTurnPrompt({
    char: curState.characters[0],
    sceneContext: '下雨的巷口。',
    mode: 'bubbles',
    locale: 'zh-CN'
  })
  assert.equal(actorPromptCn.includes('繁体中文'), false)

  // Simulate concurrent onTurnSettled(v1) racing with immediate Tier-1 editTurn(v2)
  mock.setInFlight(true)
  await tool.execute({ scene_context: '雨點敲著鐵皮棚檐。' }, { agent: { session: { id: 'game-race' } }, signal: new AbortController().signal })

  // Fire initial settle(v1) WITHOUT awaiting yet, then immediately mutate turn to v2 and emit timeline edit + settle(v2)
  const p1 = mock.settleTurn(2, '[[group_reply:' + chui.id + ']]「嗨——找谁？」[[/group_reply]]', 'k2-v1')
  // Immediately overwrite turn 2 in mock host before p1 finishes saving turnData
  mock.turns.set('game-race:2', {
    turn: 2,
    textVersion: 'k2-v2',
    text: '[[group_reply:' + chui.id + ']]「嗨——找誰？」[[/group_reply]]'
  })
  const pEdit = mock.emitTimelineChanged({ kind: 'edit', turn: 2 })
  const p2 = mock.settleTurn(2, '[[group_reply:' + chui.id + ']]「嗨——找誰？」[[/group_reply]]', 'k2-v2')

  await Promise.all([p1, pEdit, p2])

  const receiptRes = await turnReceiptsHandler({ gameId: 'game-race', turn: 2 })
  assert.equal(receiptRes.textVersion, 'k2-v2')
  assert.equal(receiptRes.stale, false)
  assert.equal(receiptRes.receipt.actors[0].innerThought, '先看他怎麼接招。')

  const afterState = await stateHandler({ gameId: 'game-race' })
  assert.equal(afterState.characters[0].privateNotes.length, 1)
  assert.equal(afterState.turnReceipts['2'].textVersion, 'k2-v2')

  // Verify group-turn-saved never overwrote textVersion with ''
  const savedEvents = mock.publishedStates.filter(e => e.name === 'group-turn-saved' && e.data?.turn === 2)
  assert.ok(savedEvents.length >= 1)
  assert.ok(savedEvents.every(e => e.data.textVersion === 'k2-v2' || e.data.textVersion === 'k2-v1'))

  // Verify publishOutput('group-context') was emitted
  const ctxOuts = publishedOutputs.filter(o => o.name === 'group-context' && o.turn === 2)
  assert.ok(ctxOuts.length >= 1)
  assert.equal(ctxOuts[ctxOuts.length - 1].value.outputMode, 'bubbles')
  assert.equal(ctxOuts[ctxOuts.length - 1].value.characters[0].name, '越南情事之阮氏垂')

  const snap = buildGroupContextSnapshot(afterState)
  assert.equal(snap.characters[0].present, true)

  mock.disposeAll()
  assert.equal(globalThis[Symbol.for('dsh-tavern-group-dm.contextProvider')], undefined)
})

