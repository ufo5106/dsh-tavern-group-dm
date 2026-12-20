import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.mjs'
import { compileExtractedCharacter, estimateTokens, PREFIX_TOKEN_BUDGET } from '../lib/card-compiler.mjs'
import {
  buildExtractionSystemPrompt,
  classifyWorldbookEntries,
  computeCardSourceHash,
  createExtractionStore,
  DEFAULT_EXTRACT_TIMEOUT_MS,
  extractCharactersFromCard,
  parseExtractionJson
} from '../lib/card-extractor.mjs'
import { MAX_GAME_DATA_BYTES } from '../lib/cast-store.mjs'
import { buildGroupContextSnapshot } from '../lib/dm-orchestrator.mjs'

function createExtractorMockTavern({ cards = {}, worldbooks = {}, initialPluginData = null, onRunTask } = {}) {
  let pluginData = initialPluginData ? structuredClone(initialPluginData) : null
  const gameData = new Map()
  const turnData = new Map()
  const handlers = new Map()
  const tools = new Map()
  const promptSections = []
  const turnSections = []
  const publishedStates = []
  const publishedOutputs = []
  const members = new Map()
  const runTaskCalls = []

  const cardList = Object.entries(cards).map(([id, raw]) => ({
    id,
    path: id,
    name: raw?.data?.name || raw?.name || id,
    imageUrl: `/cover/${id}.png`
  }))

  let activeBaseCardId = cardList[0]?.id || ''

  const tavern = {
    async readPluginData() {
      return pluginData ? structuredClone(pluginData) : null
    },
    async savePluginData({ data }) {
      pluginData = data === null ? null : structuredClone(data)
    },
    async readGameData({ gameId }) {
      const saved = gameData.get(gameId)
      return saved ? structuredClone(saved) : null
    },
    async saveGameData({ gameId, data }) {
      const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8')
      assert.ok(bytes <= MAX_GAME_DATA_BYTES, `saveGameData exceeded 58KB: ${bytes}`)
      gameData.set(gameId, structuredClone(data))
    },
    async saveTurnData({ gameId, turn, textVersion, data }) {
      turnData.set(`${gameId}:${turn}`, { turn, textVersion: textVersion || 'v1', data: structuredClone(data) })
      return { turn, textVersion: textVersion || 'v1' }
    },
    async readTurnData({ gameId, turn }) {
      return turnData.get(`${gameId}:${turn}`) || null
    },
    async listCards() {
      return structuredClone(cardList)
    },
    async readCardRaw({ card }) {
      const raw = cards[card]
      if (!raw) throw new Error(`Missing card: ${card}`)
      return structuredClone(raw)
    },
    async readWorldbook({ card }) {
      const wb = worldbooks[card]
      return wb ? structuredClone(wb) : null
    },
    async getGameCardId() {
      return activeBaseCardId
    },
    async getCard() {
      return activeBaseCardId ? structuredClone(cards[activeBaseCardId]) : null
    },
    async getPlayerName() {
      return '林默'
    },
    async getTurnState() {
      return { turn: 0, textVersion: null, busy: false, generating: false }
    },
    async taskModels() {
      return {
        catalog: [
          {
            provider: 'openai',
            providerName: 'OpenAI',
            models: [{ id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' }]
          }
        ],
        background: { provider: 'openai', model: 'gpt-4.1-mini' }
      }
    },
    async publishState(evt) {
      publishedStates.push(structuredClone(evt))
    },
    async publishOutput(evt) {
      publishedOutputs.push(structuredClone(evt))
    },
    handle(name, fn) {
      handlers.set(name, fn)
      return () => handlers.delete(name)
    },
    registerTool(def) {
      tools.set(def.name, def)
      return () => tools.delete(def.name)
    },
    promptSection(def) {
      promptSections.push(def)
      return () => {}
    },
    turnSection(def) {
      turnSections.push(def)
      return () => {}
    },
    member({ name, title }) {
      members.set(name, { name, title })
      return () => members.delete(name)
    },
    async runTask(input) {
      runTaskCalls.push(input)
      if (onRunTask) return onRunTask(input, runTaskCalls.length)
      return { text: '{}' }
    }
  }

  return {
    tavern,
    handlers,
    tools,
    promptSections,
    turnSections,
    publishedStates,
    publishedOutputs,
    members,
    runTaskCalls,
    getPluginData: () => pluginData,
    getGameData: id => gameData.get(id),
    setBaseCard: id => { activeBaseCardId = id },
    updateCard: (id, nextRaw) => { cards[id] = structuredClone(nextRaw) }
  }
}

test('computeCardSourceHash & classifyWorldbookEntries: deterministic hash and system-entry filtering', () => {
  const rawCard = {
    data: {
      name: '星耀学院后宫录',
      description: '包含三位主要女主角的多角卡。',
      personality: '',
      scenario: '星耀学院春季学期',
      mes_example: '',
      first_mes: '铃兰与绯樱在社团活动室等你。'
    }
  }
  const worldbook = {
    entries: [
      { id: 'wb-world', title: '星耀学院地理', keys: ['学院'], constant: true, content: '学院分为东西两区。' },
      { id: 'wb-a', title: '白铃兰档案', keys: ['铃兰'], constant: false, content: '白铃兰是学生会长。' },
      { id: 'wb-sys-1', title: 'MVU状态栏渲染规则', keys: ['状态栏'], constant: true, content: '渲染 <mvu-status/> 面板。' },
      { id: 'wb-sys-2', title: '变量初始化', keys: ['init'], constant: true, content: '<initvar>{}</initvar> $meta.strictSet' },
      { id: 'wb-sys-3', title: '防出戏写作规范', keys: ['规则'], constant: false, content: '请勿替玩家行动。' },
      { id: 'wb-disabled', title: '废弃设定', keys: ['旧'], enabled: false, content: '已停用内容。' }
    ]
  }

  const hash1 = computeCardSourceHash({ rawCard, worldbook })
  const hash2 = computeCardSourceHash({ rawCard, worldbook })
  assert.equal(hash1, hash2)
  assert.equal(hash1.length, 16)

  const changedCard = structuredClone(rawCard)
  changedCard.data.description += ' 新增一段设定。'
  const hash3 = computeCardSourceHash({ rawCard: changedCard, worldbook })
  assert.notEqual(hash1, hash3)

  const { loreEntries, systemEntries, totalCount } = classifyWorldbookEntries([
    { id: 'wb-world', title: '星耀学院地理', keys: ['学院'], content: '学院分为东西两区。' },
    { id: 'wb-a', title: '白铃兰档案', keys: ['铃兰'], content: '白铃兰是学生会长。' },
    { id: 'wb-sys-1', title: 'MVU状态栏渲染规则', keys: ['状态栏'], content: '渲染 <mvu-status/> 面板。' },
    { id: 'wb-sys-2', title: '变量初始化', keys: ['init'], content: '<initvar>{}</initvar> $meta.strictSet' },
    { id: 'wb-sys-3', title: '防出戏写作规范', keys: ['规则'], content: '请勿替玩家行动。' }
  ])
  assert.equal(totalCount, 5)
  assert.equal(loreEntries.length, 2)
  assert.deepEqual(loreEntries.map(e => e.id), ['wb-world', 'wb-a'])
  assert.equal(systemEntries.length, 3)
})

test('parseExtractionJson: code fences, dedup, hallucinated ID strip, private-vs-shared isolation & invalid error', () => {
  const validIds = new Set(['wb-world', 'wb-a', 'wb-b'])
  const raw = [
    '好的，解析如下：',
    '```json',
    JSON.stringify({
      sharedWorldSummary: '星耀学院是一个融合魔法与日常的学园。',
      sharedLoreEntryIds: ['wb-world', 'wb-a', 'wb-fake-id'],
      characters: [
        {
          name: '{{user}}',
          brief: '玩家化身，应被忽略'
        },
        {
          name: '白铃兰',
          aliases: ['铃兰', '会长', '白铃兰', '会长'],
          brief: '冷面 student council 会长',
          description: '银发蓝瞳，学生会长。',
          personality: '严谨克制但内心温柔。',
          speechStyle: '「规矩就是规矩。」',
          relationshipToUser: '起初对 {{user}} 保持距离。',
          loreEntryIds: ['wb-a', 'wb-ghost'],
          defaultPresent: true
        },
        {
          name: '白铃兰',
          brief: '重复条目，应被去重'
        },
        {
          name: '绯樱',
          aliases: ['小樱'],
          brief: '元气剑道部主将',
          description: '黑长直，剑道部王牌。',
          personality: '率真护短。',
          speechStyle: '「交给我吧！」',
          relationshipToUser: '把 {{user}} 当成挚友。',
          loreEntryIds: ['wb-b'],
          defaultPresent: false
        }
      ]
    }),
    '```'
  ].join('\n')

  const parsed = parseExtractionJson(raw, { validEntryIds: validIds, cardId: 'cards/harem.json' })
  assert.equal(parsed.characters.length, 2)
  assert.equal(parsed.characters[0].name, '白铃兰')
  assert.deepEqual(parsed.characters[0].aliases, ['铃兰', '会长'])
  assert.deepEqual(parsed.characters[0].loreEntryIds, ['wb-a'])
  assert.equal(parsed.characters[0].defaultPresent, true)
  assert.equal(parsed.characters[1].name, '绯樱')
  assert.deepEqual(parsed.characters[1].loreEntryIds, ['wb-b'])
  assert.equal(parsed.characters[1].defaultPresent, false)
  // wb-a belongs to character A privately, wb-fake-id is hallucinated -> both stripped from shared!
  assert.deepEqual(parsed.sharedLoreEntryIds, ['wb-world'])

  // Invalid / empty output throws clear error
  assert.throws(() => parseExtractionJson(''), /未能从该卡片中识别出有效的主要角色/)
  assert.throws(() => parseExtractionJson('{"characters": []}'), /未能从该卡片中识别出有效的主要角色/)
  assert.throws(() => parseExtractionJson('not json at all'), /未能从该卡片中识别出有效的主要角色/)
})

test('compileExtractedCharacter: strict epistemic isolation, blank default avatar & prefix budget', () => {
  const worldbook = {
    entries: [
      { id: 'wb-world', title: '学院总览', keys: ['学院'], constant: true, content: '星耀学院位于海滨山丘。' },
      { id: 'wb-a', title: '铃兰秘密', keys: ['秘密', '怀表'], constant: false, content: '白铃兰每晚在钟楼修补祖母留下的怀表。' },
      { id: 'wb-b', title: '绯樱秘密', keys: ['秘剑', '家传'], constant: false, content: '绯樱的木刀里藏着失传的樱刃残卷。' }
    ]
  }

  const profileA = compileExtractedCharacter({
    cardId: 'cards/harem.json',
    extracted: {
      extractId: 'ext-aaaa1111',
      name: '白铃兰',
      aliases: ['会长'],
      brief: '学生会长',
      description: '银发学生会长，擅长统筹。',
      personality: '冷静严谨。',
      speechStyle: '「{{user}}，请先提交社团预算。」',
      relationshipToUser: '对 {{user}} 略有期待。',
      loreEntryIds: ['wb-a']
    },
    sharedWorldSummary: '公开背景：星耀学院。',
    sharedLoreEntryIds: ['wb-world'],
    worldbook,
    playerName: '林默'
  })

  assert.equal(profileA.sourceType, 'extracted')
  assert.equal(profileA.extractId, 'ext-aaaa1111')
  assert.equal(profileA.imageUrl, '')
  assert.ok(profileA.prefixTokens <= PREFIX_TOKEN_BUDGET)
  assert.ok(profileA.prefix.includes('白铃兰'))
  assert.ok(profileA.prefix.includes('林默'))
  assert.ok(profileA.prefix.includes('星耀学院位于海滨山丘'))
  assert.ok(!profileA.prefix.includes('樱刃残卷'), 'Character A must NEVER receive Character B lore in prefix')
  assert.deepEqual(profileA.loreEntries.map(e => e.id), ['wb-a'])
  assert.ok(!profileA.loreEntries.some(e => e.id === 'wb-b'), 'Character A loreEntries must exclude Character B')
  assert.ok(estimateTokens(profileA.prefix) <= PREFIX_TOKEN_BUDGET)
})

test('createExtractionStore & extractCharactersFromCard: preserves pluginData keys, caches by hash & refreshes on force/change', async () => {
  const cardId = 'cards/harem.json'
  const mock = createExtractorMockTavern({
    initialPluginData: { blankStageAutoInstalled: true, blankStageInstalledAt: 123456 },
    cards: {
      [cardId]: {
        data: {
          name: '双子花嫁',
          description: '两位女主林晚晴与苏念薇。',
          first_mes: '林晚晴率先打开门。'
        }
      }
    },
    worldbooks: {
      [cardId]: {
        entries: [
          { id: 'wb-city', title: '雾都背景', keys: ['雾都'], constant: true, content: '终年多雨的港口城市。' },
          { id: 'wb-1', title: '林晚晴身世', keys: ['晚晴'], content: '林晚晴是钟表店继承人。' },
          { id: 'wb-2', title: '苏念薇身世', keys: ['念薇'], content: '苏念薇是夜航船医。' }
        ]
      }
    },
    onRunTask(input) {
      // Stateless runTask guardrail: must NEVER pass member/history/opening/ephemeral
      assert.equal(input.member, undefined)
      assert.equal(input.history, undefined)
      assert.equal(input.opening, undefined)
      assert.equal(input.ephemeral, undefined)
      assert.equal(input.taskName, 'group-extract')
      return {
        text: JSON.stringify({
          sharedWorldSummary: '雾都港口城市。',
          sharedLoreEntryIds: ['wb-city'],
          characters: [
            { name: '林晚晴', brief: '钟表店继承人', description: '温柔细腻。', loreEntryIds: ['wb-1'], defaultPresent: true },
            { name: '苏念薇', brief: '夜航船医', description: '沉稳果断。', loreEntryIds: ['wb-2'], defaultPresent: false }
          ]
        })
      }
    }
  })

  const store = createExtractionStore({ tavern: mock.tavern })
  const first = await extractCharactersFromCard({
    tavern: mock.tavern,
    extractionStore: store,
    gameId: 'g1',
    cardId
  })
  assert.equal(first.fromCache, false)
  assert.equal(mock.runTaskCalls.length, 1)
  // Unrelated pluginData keys MUST survive intact
  const savedRoot = mock.getPluginData()
  assert.equal(savedRoot.blankStageAutoInstalled, true)
  assert.equal(savedRoot.blankStageInstalledAt, 123456)
  assert.ok(savedRoot.extractedCards[cardId])

  // Cache hit skips runTask
  const second = await extractCharactersFromCard({
    tavern: mock.tavern,
    extractionStore: store,
    gameId: 'g1',
    cardId
  })
  assert.equal(second.fromCache, true)
  assert.equal(mock.runTaskCalls.length, 1)

  // force=true bypasses cache
  const forced = await extractCharactersFromCard({
    tavern: mock.tavern,
    extractionStore: store,
    gameId: 'g1',
    cardId,
    force: true
  })
  assert.equal(forced.fromCache, false)
  assert.equal(mock.runTaskCalls.length, 2)

  // Card content change invalidates cache automatically via sourceHash
  mock.updateCard(cardId, {
    data: {
      name: '双子花嫁',
      description: '两位女主林晚晴与苏念薇（修订版）。',
      first_mes: '林晚晴率先打开门。'
    }
  })
  const afterEdit = await extractCharactersFromCard({
    tavern: mock.tavern,
    extractionStore: store,
    gameId: 'g1',
    cardId
  })
  assert.equal(afterEdit.fromCache, false)
  assert.equal(mock.runTaskCalls.length, 3)
  assert.notEqual(afterEdit.sourceHash, first.sourceHash)
})

test('end-to-end host integration: extract, import same-card actors, parallel isolation, context aliases & rebuild', async () => {
  const cardId = 'cards/harem-base.json'
  const actorInputsByMember = new Map()

  const mock = createExtractorMockTavern({
    cards: {
      [cardId]: {
        data: {
          name: '庭院三姐妹',
          description: '同居庭院故事：大姐清月与二姐星璃。',
          first_mes: '清月与星璃同时看向你。'
        }
      }
    },
    worldbooks: {
      [cardId]: {
        entries: [
          { id: 'wb-yard', title: '老庭院地图', keys: ['庭院'], constant: true, content: '老庭院有三间卧房与一处温室。' },
          { id: 'wb-qingyue', title: '清月的秘事', keys: ['清月', '茶室'], constant: false, content: '清月偷偷在茶室藏了一封家书。' },
          { id: 'wb-xingli', title: '星璃的秘事', keys: ['星璃', '画室'], constant: false, content: '星璃正在画一幅给林默的肖像画。' },
          { id: 'wb-mvu', title: 'MVU状态栏规范', keys: ['mvu'], constant: true, content: '<mvu-status/> 变量说明' }
        ]
      }
    },
    async onRunTask(input) {
      if (input.taskName === 'group-extract') {
        assert.equal(input.member, undefined)
        assert.equal(input.ephemeral, undefined)
        return {
          text: JSON.stringify({
            sharedWorldSummary: '老庭院四季如春。',
            sharedLoreEntryIds: ['wb-yard'],
            characters: [
              {
                name: '清月',
                aliases: ['大姐', '月姐'],
                brief: '温婉持家的大姐',
                description: '清月负责打理庭院与茶室。',
                personality: '端庄温柔。',
                speechStyle: '「先喝口热茶吧。」',
                relationshipToUser: '照顾林默的日常。',
                loreEntryIds: ['wb-qingyue'],
                defaultPresent: true
              },
              {
                name: '星璃',
                aliases: ['二姐'],
                brief: '傲娇画师二姐',
                description: '星璃常待在阁楼画室。',
                personality: '嘴硬心软。',
                speechStyle: '「才不是特地为你画的！」',
                relationshipToUser: '表面拌嘴，实则在意林默。',
                loreEntryIds: ['wb-xingli'],
                defaultPresent: true
              }
            ]
          })
        }
      }

      if (input.taskName === 'group-actor') {
        const opening = await input.opening()
        actorInputsByMember.set(input.member, {
          system: input.system,
          opening,
          tools: input.tools || []
        })
        const isQingyue = input.system.includes('清月')
        return {
          text: JSON.stringify({
            inner_thought: isQingyue ? '茶室的信不能被发现。' : '画布还没干呢。',
            emotion: isQingyue ? '微笑' : '微赧',
            action_and_speech: isQingyue ? '清月轻声递上热茶：「回来了？」' : '星璃抱起画板：「别偷看！」',
            private_note_update: '',
            wants_to_leave: false
          })
        }
      }
      return { text: '{}' }
    }
  })

  apply({ tavern: mock.tavern }, { autoInstallBlankStage: false })

  // 1. Preview extraction
  const preview = await mock.handlers.get('dsh-tavern-group-dm/extract-card-preview')({
    gameId: 'g-harem'
  })
  assert.equal(preview.ok, true)
  assert.equal(preview.cardId, cardId)
  assert.equal(preview.filteredSystemEntries, 1)
  assert.equal(preview.characters.length, 2)
  assert.equal(preview.characters[0].alreadyInGroup, false)

  // 2. Import both characters from the SAME base cardId
  const imported = await mock.handlers.get('dsh-tavern-group-dm/add-extracted-characters')({
    gameId: 'g-harem',
    cardId,
    characters: preview.characters.map(c => ({
      extractId: c.extractId,
      name: c.name,
      brief: c.brief,
      present: true
    })),
    autoConfigureBase: true
  })

  assert.equal(imported.enabled, true)
  assert.equal(imported.ignoreBasePersona, true)
  assert.equal(imported.addedCharacters.length, 2)
  assert.equal(imported.skippedCount, 0)

  // saveGameData must stay tiny & free of full persona prose
  const saved = mock.getGameData('g-harem')
  const rawSavedStr = JSON.stringify(saved)
  assert.ok(!rawSavedStr.includes('清月负责打理庭院与茶室'))
  assert.ok(!rawSavedStr.includes('星璃常待在阁楼画室'))
  assert.ok(Buffer.byteLength(rawSavedStr, 'utf8') < 10 * 1024)

  // 3. Re-importing same characters skips duplicates cleanly
  const dup = await mock.handlers.get('dsh-tavern-group-dm/add-extracted-characters')({
    gameId: 'g-harem',
    cardId,
    characters: [{ extractId: preview.characters[0].extractId }]
  })
  assert.equal(dup.addedCharacters.length, 0)
  assert.equal(dup.skippedCount, 1)

  // 4. DM prompt section activates multi-character extracted base rule
  const dmRules = await mock.promptSections[0].text({ gameId: 'g-harem' })
  assert.ok(dmRules.includes('多角底座剥离模式'))

  // 5. Context snapshot includes extracted character aliases
  const snapshot = buildGroupContextSnapshot(saved)
  const qingyueSnap = snapshot.characters.find(c => c.name === '清月')
  assert.ok(qingyueSnap.aliases.includes('大姐'))
  assert.ok(qingyueSnap.aliases.includes('月姐'))

  // 6. Parallel consult_characters wakes both same-cardId actors with STRICT isolation
  const consultTool = mock.tools.get('consult_characters')
  const consultRaw = await consultTool.execute(
    { scene_context: '林默回到庭院，清月和星璃都在客厅。' },
    { gameId: 'g-harem' }
  )
  const consultRes = JSON.parse(consultRaw)
  assert.equal(consultRes.ok, true)
  assert.equal(consultRes.consultedCount, 2)

  const [charA, charB] = imported.addedCharacters
  const inputA = actorInputsByMember.get(charA.memberKey)
  const inputB = actorInputsByMember.get(charB.memberKey)
  assert.ok(inputA && inputB, 'Both extracted characters must run in separate member sessions')

  // Verify NO compiledMap collision & strict lore isolation via read_own_lore
  assert.ok(inputA.opening.prefix.includes('清月负责打理庭院与茶室'))
  assert.ok(!inputA.opening.prefix.includes('星璃常待在阁楼画室'))
  assert.ok(inputB.opening.prefix.includes('星璃常待在阁楼画室'))
  assert.ok(!inputB.opening.prefix.includes('清月负责打理庭院与茶室'))

  const loreToolA = inputA.tools.find(t => t.name === 'read_own_lore')
  const loreToolB = inputB.tools.find(t => t.name === 'read_own_lore')
  assert.ok(loreToolA && loreToolB)

  const resA = JSON.parse(await loreToolA.execute({ query: '画室 肖像画' }))
  assert.equal(resA.matches.length, 0, 'Qingyue MUST NOT see Xingli private lore')
  const resAOwn = JSON.parse(await loreToolA.execute({ query: '茶室 家书' }))
  assert.equal(resAOwn.matches[0].id, 'wb-qingyue')

  const resB = JSON.parse(await loreToolB.execute({ query: '茶室 家书' }))
  assert.equal(resB.matches.length, 0, 'Xingli MUST NOT see Qingyue private lore')
  const resBOwn = JSON.parse(await loreToolB.execute({ query: '画室 肖像画' }))
  assert.equal(resBOwn.matches[0].id, 'wb-xingli')

  // 7. rebuild-character works cleanly for extracted actors
  const rebuilt = await mock.handlers.get('dsh-tavern-group-dm/rebuild-character')({
    gameId: 'g-harem',
    charId: charA.id
  })
  assert.equal(rebuilt.character.needsRebuild, true)
  assert.equal(rebuilt.character.memberGen, 2)
  assert.equal(rebuilt.character.compiledMeta.loreCount, 1)
})

test('extractCharactersFromCard: timeout budget, concise prompt limits & reasoningEffort downgrade', async () => {
  assert.equal(DEFAULT_EXTRACT_TIMEOUT_MS, 300000)

  const sysPrompt = buildExtractionSystemPrompt('zh-TW')
  assert.ok(sysPrompt.includes('500 字以内'))
  assert.ok(sysPrompt.includes('120 字以内'))
  assert.ok(sysPrompt.includes('保持字段精炼不重复'))

  const cardId = 'cards/reasoning-test.json'
  const mock = createExtractorMockTavern({
    cards: {
      [cardId]: {
        data: {
          name: '推理测试卡',
          description: '包含角色林月。',
          first_mes: '林月站在门口。'
        }
      }
    },
    onRunTask() {
      return {
        text: JSON.stringify({
          sharedWorldSummary: '测试背景。',
          sharedLoreEntryIds: [],
          characters: [
            { name: '林月', brief: '测试角色', description: '简洁描述。', defaultPresent: true }
          ]
        })
      }
    }
  })

  // Inherited high/medium/xhigh reasoningEffort from state.defaultModel downgrades to low
  await extractCharactersFromCard({
    tavern: mock.tavern,
    gameId: 'g-r1',
    cardId,
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini', reasoningEffort: 'high' } },
    force: true
  })
  assert.equal(mock.runTaskCalls[0].selection.reasoningEffort, 'low')

  // Unset reasoningEffort stays omitted
  await extractCharactersFromCard({
    tavern: mock.tavern,
    gameId: 'g-r2',
    cardId,
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' } },
    force: true
  })
  assert.equal('reasoningEffort' in mock.runTaskCalls[1].selection, false)

  // Explicit selection.reasoningEffort is preserved as requested
  await extractCharactersFromCard({
    tavern: mock.tavern,
    gameId: 'g-r3',
    cardId,
    state: { defaultModel: { provider: 'openai', model: 'gpt-4.1-mini', reasoningEffort: 'high' } },
    selection: { provider: 'openai', model: 'gpt-4.1-mini', reasoningEffort: 'high' },
    force: true
  })
  assert.equal(mock.runTaskCalls[2].selection.reasoningEffort, 'high')
})
