import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_JS_PATH = path.resolve(__dirname, '..', 'client.js')

/**
 * Lightweight synchronous React + Hook runtime for testing client.js components in Node vm.
 */
function createMiniReact() {
  const Fragment = Symbol('Fragment')
  let activeInstance = null

  function createElement(type, props, ...children) {
    const nextProps = { ...(props || {}) }
    if (children.length > 0) {
      const flat = children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== true)
      nextProps.children = flat.length === 1 ? flat[0] : flat
    }
    return {
      $$vnode: true,
      type,
      props: nextProps
    }
  }

  function nextSlot(init) {
    const inst = activeInstance
    if (!inst) throw new Error('Hook called outside render')
    const idx = inst.cursor++
    if (!(idx in inst.slots)) {
      inst.slots[idx] = typeof init === 'function' ? init() : init
    }
    return [inst, idx]
  }

  function useState(initial) {
    const [inst, idx] = nextSlot(() => ({
      value: typeof initial === 'function' ? initial() : initial
    }))
    const slot = inst.slots[idx]
    const setState = action => {
      const next = typeof action === 'function' ? action(slot.value) : action
      if (!Object.is(next, slot.value)) {
        slot.value = next
        inst.scheduleUpdate?.()
      }
    }
    return [slot.value, setState]
  }

  function useRef(initial) {
    const [inst, idx] = nextSlot(() => ({ current: initial }))
    return inst.slots[idx]
  }

  function depsChanged(prev, next) {
    if (!prev || !next) return true
    if (prev.length !== next.length) return true
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true
    }
    return false
  }

  function useEffect(effect, deps) {
    const [inst, idx] = nextSlot(() => ({ deps: undefined, cleanup: null, initialized: false }))
    const slot = inst.slots[idx]
    if (!slot.initialized || depsChanged(slot.deps, deps)) {
      inst.pendingEffects.push(() => {
        if (typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch {}
        }
        slot.deps = deps
        slot.initialized = true
        const cleanup = effect()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : null
      })
    }
  }

  function useMemo(factory, deps) {
    const [inst, idx] = nextSlot(() => ({ deps: undefined, value: undefined, initialized: false }))
    const slot = inst.slots[idx]
    if (!slot.initialized || depsChanged(slot.deps, deps)) {
      slot.value = factory()
      slot.deps = deps
      slot.initialized = true
    }
    return slot.value
  }

  function useCallback(fn, deps) {
    return useMemo(() => fn, deps)
  }

  function createHarness(rootElement) {
    const instances = new Map() // pathKey -> inst

    function renderNode(node, pathKey = '0') {
      if (node === null || node === undefined || typeof node === 'boolean') return null
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) {
        return node.map((child, idx) => renderNode(child, `${pathKey}.${idx}`)).filter(x => x !== null)
      }
      if (!node.$$vnode) return String(node)

      if (typeof node.type === 'function') {
        let inst = instances.get(pathKey)
        if (!inst || inst.type !== node.type) {
          if (inst) unmountInstance(inst)
          inst = {
            pathKey,
            type: node.type,
            slots: [],
            cursor: 0,
            pendingEffects: [],
            scheduleUpdate: () => { dirty = true }
          }
          instances.set(pathKey, inst)
        }
        inst.cursor = 0
        inst.pendingEffects = []
        const prev = activeInstance
        activeInstance = inst
        let out
        try {
          out = node.type(node.props)
        } finally {
          activeInstance = prev
        }
        const rendered = renderNode(out, `${pathKey}>0`)
        for (const runEffect of inst.pendingEffects) {
          runEffect()
        }
        return rendered
      }

      const rawChildren = node.props?.children
      const childList = Array.isArray(rawChildren)
        ? rawChildren
        : rawChildren !== undefined ? [rawChildren] : []

      return {
        type: node.type === Fragment ? 'Fragment' : node.type,
        props: { ...node.props, children: undefined },
        children: childList.map((c, idx) => renderNode(c, `${pathKey}.${idx}`)).filter(x => x !== null)
      }
    }

    function unmountInstance(inst) {
      for (const slot of inst.slots) {
        if (slot && typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch {}
        }
      }
    }

    let dirty = false
    let currentEl = rootElement
    let tree = renderNode(currentEl)

    async function flush(rounds = 6) {
      for (let i = 0; i < rounds; i++) {
        await new Promise(r => setTimeout(r, 0))
        if (dirty) {
          dirty = false
          tree = renderNode(currentEl)
        }
      }
      return tree
    }

    function rerender(nextEl = currentEl) {
      currentEl = nextEl
      tree = renderNode(currentEl)
      return tree
    }

    function unmount() {
      for (const inst of instances.values()) {
        unmountInstance(inst)
      }
      instances.clear()
    }

    return {
      get tree() { return tree },
      flush,
      rerender,
      unmount
    }
  }

  return {
    React: { Fragment, createElement, useState, useRef, useEffect, useMemo, useCallback },
    createHarness
  }
}

function collectText(tree) {
  if (tree === null || tree === undefined) return ''
  if (typeof tree === 'string') return tree
  if (Array.isArray(tree)) return tree.map(collectText).join(' ')
  return (tree.children || []).map(collectText).join(' ')
}

function findNodes(tree, predicate, acc = []) {
  if (!tree || typeof tree !== 'object') return acc
  if (Array.isArray(tree)) {
    for (const item of tree) findNodes(item, predicate, acc)
    return acc
  }
  if (predicate(tree)) acc.push(tree)
  if (Array.isArray(tree.children)) {
    for (const child of tree.children) findNodes(child, predicate, acc)
  }
  return acc
}

function loadClientModule({ withPrimitives = true } = {}) {
  const code = fs.readFileSync(CLIENT_JS_PATH, 'utf8')
  const { React, createHarness } = createMiniReact()

  const headElements = []
  const docMock = {
    head: {
      appendChild(el) {
        headElements.push(el)
        return el
      }
    },
    getElementById(id) {
      return headElements.find(el => el.id === id) || null
    },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        id: '',
        textContent: '',
        remove() {
          const idx = headElements.indexOf(this)
          if (idx >= 0) headElements.splice(idx, 1)
        }
      }
    }
  }

  let loadedDef = null
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedDef = def
        }
      }
    },
    document: docMock
  }

  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.ok(loadedDef, 'window.__ModuleLoader__.load should be called')
  assert.equal(loadedDef.id, 'dsh-tavern-group-dm')

  const fakePrimitives = {
    MarkdownText: ({ text }) => React.createElement('div', { className: 'mock-markdown' }, text)
  }

  const plugin = loadedDef.factory(id => {
    if (id === 'react') return React
    if (id === '@deepseek-ai/dsh-client-ui-primitives') {
      if (!withPrimitives) throw new Error('Module not found')
      return fakePrimitives
    }
    throw new Error(`Unexpected require: ${id}`)
  })

  return { plugin, React, createHarness, headElements }
}

function createMockUi({ initialState, receipts = {}, cards = [], models, enablePhase2 = false, onTriggerOffscreen } = {}) {
  let state = structuredClone(initialState)
  const stateWatchers = new Map() // `${gameId}:${name}` -> Set<fn>
  const calls = []

  function emitState(gameId, name, data) {
    const key = `${gameId}:${name}`
    const set = stateWatchers.get(key)
    if (!set) return
    for (const fn of set) fn(data)
  }

  const ui = {
    async callHost(name, args = {}) {
      calls.push({ name, args })
      if (name === 'dsh-tavern-group-dm/state') {
        return structuredClone(state)
      }
      if (name === 'dsh-tavern-group-dm/models') {
        return models || {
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
      }
      if (name === 'dsh-tavern-group-dm/cards') {
        return { cards: structuredClone(cards) }
      }
      if (name === 'dsh-tavern-group-dm/update-settings') {
        state = {
          ...state,
          ...args.patch,
          offscreen: args.patch?.offscreen ? { ...state.offscreen, ...args.patch.offscreen } : state.offscreen
        }
        emitState(args.gameId, 'group-state', structuredClone(state))
        return structuredClone(state)
      }
      if (name === 'dsh-tavern-group-dm/update-character') {
        state = {
          ...state,
          characters: state.characters.map(c =>
            c.id === args.charId ? { ...c, ...args.patch, agenda: args.patch?.agenda ? { ...c.agenda, ...args.patch.agenda } : c.agenda } : c
          )
        }
        emitState(args.gameId, 'group-state', structuredClone(state))
        return structuredClone(state)
      }
      if (name === 'dsh-tavern-group-dm/add-character') {
        const card = cards.find(c => c.id === args.cardId)
        const added = {
          id: `c-${state.characters.length + 1}`,
          cardId: args.cardId,
          name: card?.name || args.cardId,
          avatarUrl: card?.imageUrl || '',
          brief: '新角色',
          present: args.present !== false,
          model: null,
          estimatedTokens: 0,
          privateNotes: [],
          emotion: '',
          agenda: { title: '', progress: 0, max: 4, active: false }
        }
        state = { ...state, characters: [...state.characters, added] }
        emitState(args.gameId, 'group-state', structuredClone(state))
        return structuredClone(state)
      }
      if (name === 'dsh-tavern-group-dm/turn-receipts') {
        const rec = receipts[`${args.gameId}:${args.turn}`] || null
        return {
          gameId: args.gameId,
          turn: args.turn,
          textVersion: rec?.textVersion || null,
          stale: false,
          receipt: rec?.receipt || null
        }
      }
      if (name === 'dsh-tavern-group-dm/trigger-offscreen') {
        if (!enablePhase2) {
          const err = new Error('NOT_FOUND')
          err.code = 'TAVERN_PLUGIN_NOT_FOUND'
          throw err
        }
        const tickResult = onTriggerOffscreen
          ? onTriggerOffscreen(args)
          : { ok: true, skipped: false, turn: 2, logs: [{ charId: 'carol' }], hooksAdded: 1 }
        emitState(args.gameId, 'group-state', structuredClone(state))
        return { ...structuredClone(state), tickResult }
      }
      if (name === 'dsh-tavern-group-dm/clear-hooks') {
        if (!enablePhase2) {
          const err = new Error('NOT_FOUND')
          err.code = 'TAVERN_PLUGIN_NOT_FOUND'
          throw err
        }
        const hookId = args?.hookId
        state = {
          ...state,
          pendingHooks: hookId
            ? (state.pendingHooks || []).filter(h => h.id !== hookId)
            : []
        }
        emitState(args.gameId, 'group-state', structuredClone(state))
        return structuredClone(state)
      }
      throw new Error(`Unhandled RPC: ${name}`)
    },
    watchState(gameId, name, listener) {
      const key = `${gameId}:${name}`
      let set = stateWatchers.get(key)
      if (!set) {
        set = new Set()
        stateWatchers.set(key, set)
      }
      set.add(listener)
      return () => set.delete(listener)
    }
  }

  return {
    ui,
    calls,
    emitState,
    setState(next) { state = structuredClone(next) },
    setReceipt(gameId, turn, rec) { receipts[`${gameId}:${turn}`] = rec }
  }
}

test('client.js: syntax parse, style injection, and tavernUi registrations (including primitive fallback)', () => {
  for (const withPrimitives of [true, false]) {
    const { plugin, headElements } = loadClientModule({ withPrimitives })
    assert.equal(plugin.name, 'dsh-tavern-group-dm')
    assert.deepEqual([...plugin.inject], ['tavernUi'])

    const registered = { panels: [], turnViews: [], statusSections: [], composerActions: [] }
    const effectCleanups = []

    plugin.apply({
      tavernUi: {
        registerPanel: def => registered.panels.push(def),
        registerTurnView: def => registered.turnViews.push(def),
        registerStatusSection: def => registered.statusSections.push(def),
        registerComposerAction: def => registered.composerActions.push(def),
        callHost: async () => ({}),
        watchState: () => () => {}
      },
      effect(fn) {
        const off = fn()
        if (typeof off === 'function') effectCleanups.push(off)
      }
    })

    assert.equal(registered.panels.length, 1)
    assert.equal(registered.panels[0].id, 'group-dm')
    assert.equal(registered.panels[0].title, '群聊剧场')

    assert.equal(registered.turnViews.length, 1)
    assert.equal(registered.turnViews[0].id, 'group-dm-view')
    assert.equal(registered.turnViews[0].label, '群聊剧场')

    assert.equal(registered.statusSections.length, 1)
    assert.equal(registered.statusSections[0].id, 'group-dm-status')
    assert.equal(registered.statusSections[0].title, '群聊剧场')

    assert.equal(registered.composerActions.length, 1)
    assert.equal(registered.composerActions[0].id, 'group-dm-open')
    assert.equal(registered.composerActions[0].label, '🎭 群聊劇場')

    assert.equal(headElements.length, 1)
    assert.equal(headElements[0].id, 'dsh-group-dm-style')
    assert.ok(headElements[0].textContent.includes('body[data-ds-dark-theme]'))
    assert.ok(headElements[0].textContent.includes('--dsh-tavern-accent'))

    for (const off of effectCleanups) off()
    assert.equal(headElements.length, 0)
  }
})

test('parseBubbleSegments: handles [[group_reply:id]], [[char:id]], unclosed tags, and missing markers', () => {
  const { plugin } = loadClientModule()
  const actors = [
    { charId: 'alice', name: '爱丽丝', emotion: '冷静', actionAndSpeech: '爱丽丝推了推眼镜。' },
    { charId: 'bob', name: '鲍勃', emotion: '戒备', actionAndSpeech: '鲍勃按住剑柄。' },
    { charId: 'carol', name: '卡萝尔', emotion: '好奇', actionAndSpeech: '卡萝尔探出头来。' }
  ]

  // 1. Standard [[group_reply:id]] + [[char:id]] alias + 1 unplaced actor
  const text1 = [
    '雨夜酒馆的木门吱呀作响。',
    '[[group_reply:alice]]“先别急着下结论。”爱丽丝轻声说道。[[/group_reply]]',
    '大厅陷入短暂的沉默。',
    '[[char:bob]]“门口有人。”鲍勃低声警告。[[/char]]'
  ].join('\n\n')

  const parsed1 = plugin.parseBubbleSegments(text1, actors)
  assert.equal(parsed1.hasMarkers, true)
  assert.equal(parsed1.hasClosedMarker, true)
  assert.equal(parsed1.segments.length, 4)
  assert.equal(parsed1.segments[0].type, 'narration')
  assert.equal(parsed1.segments[1].type, 'bubble')
  assert.equal(parsed1.segments[1].actor.name, '爱丽丝')
  assert.ok(parsed1.segments[1].content.includes('先别急着下结论'))
  assert.equal(parsed1.segments[2].type, 'narration')
  assert.equal(parsed1.segments[3].type, 'bubble')
  assert.equal(parsed1.segments[3].actor.name, '鲍勃')
  assert.equal(parsed1.unplacedActors.length, 1)
  assert.equal(parsed1.unplacedActors[0].charId, 'carol')

  // 2. Missing markers
  const parsed2 = plugin.parseBubbleSegments('纯旁白正文，没有任何标签。', actors)
  assert.equal(parsed2.hasMarkers, false)
  assert.equal(parsed2.unplacedActors.length, 3)

  // 3. Unclosed streaming marker
  const parsed3 = plugin.parseBubbleSegments('旁白\n[[group_reply:alice]]还在输出中…', actors)
  assert.equal(parsed3.hasMarkers, true)
  assert.equal(parsed3.hasClosedMarker, false)
})

test('StatusSection & GroupDmPanel smoke test: live banner, card picker, character drawer, anti-spoiler & Phase 2 slots', async () => {
  const { plugin, createHarness } = loadClientModule()
  const registered = {}
  plugin.apply({
    tavernUi: {
      registerPanel: def => { registered.panel = def },
      registerTurnView: def => { registered.turnView = def },
      registerStatusSection: def => { registered.status = def },
      ...createMockUi({ initialState: {} }).ui
    }
  })

  const mock = createMockUi({
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-TW',
      ignoreBasePersona: false,
      baseCard: { cardId: 'cards/alice.png', name: '爱丽丝', isBlankStage: false },
      outputMode: 'fused',
      antiSpoiler: true,
      maxWakePerTurn: 3,
      defaultModel: { provider: 'openai', model: 'gpt-4.1-mini' },
      offscreen: { enabled: true, intervalTurns: 4, maxActorsPerTick: 2 },
      pendingHooks: [{ id: 'h1', actorName: '卡萝尔', text: '已在地下室找到旧钥匙。' }],
      characters: [
        {
          id: 'alice',
          cardId: 'cards/alice.png',
          name: '爱丽丝',
          avatarUrl: '/img/alice.png',
          brief: '情报贩子',
          present: true,
          model: null,
          needsRebuild: true,
          estimatedTokens: 6400,
          memorySummary: '早期已与林默达成交易。',
          privateNotes: [{ turn: 2, text: '林默并不知道密室密码。' }],
          emotion: '警觉',
          agenda: { title: '探明密道位置', progress: 1, max: 4, active: true }
        },
        {
          id: 'carol',
          cardId: 'cards/carol.png',
          name: '卡萝尔',
          avatarUrl: '',
          brief: '炼金术士',
          present: false,
          model: { provider: 'openai', model: 'gpt-4.1' },
          needsRebuild: false,
          estimatedTokens: 1200,
          memorySummary: '',
          privateNotes: [],
          emotion: '',
          agenda: { title: '', progress: 0, max: 4, active: false }
        }
      ]
    },
    cards: [
      { id: 'cards/alice.png', name: '爱丽丝', imageUrl: '/img/alice.png' },
      { id: 'cards/bob.png', name: '鲍勃', imageUrl: '/img/bob.png' }
    ]
  })

  const reg2 = {}
  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerPanel: def => { reg2.panel = def },
      registerTurnView: def => { reg2.turnView = def },
      registerStatusSection: def => { reg2.status = def }
    }
  })

  // Status section smoke test (default zh-TW)
  const statusHarness = createHarness(reg2.status.render({ gameId: 'g1' }))
  await statusHarness.flush()
  const statusText = collectText(statusHarness.tree)
  assert.ok(statusText.includes('已啟用'))
  assert.ok(statusText.includes('融合正文'))
  assert.ok(statusText.includes('在場 1 / 共 2 人'))
  assert.ok(statusText.includes('防劇透鎖'))
  statusHarness.unmount()

  // Panel smoke test (3 tabs, base-card warning, card picker, character drawer)
  const panelHarness = createHarness(reg2.panel.render({ gameId: 'g1', visible: true }))
  await panelHarness.flush()
  let panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('群聊劇場'))
  assert.ok(panelText.includes('偵測到單人卡底座'))
  assert.ok(panelText.includes('爱丽丝'))
  assert.ok(panelText.includes('需重置會話'))
  assert.ok(panelText.includes('卡萝尔'))

  // Toggle ignoreBasePersona checkbox in base-card warning
  const ignoreCheckbox = findNodes(panelHarness.tree, n => n.type === 'input' && n.props?.type === 'checkbox')[0]
  assert.ok(ignoreCheckbox)
  ignoreCheckbox.props.onChange({ target: { checked: true } })
  await panelHarness.flush()
  assert.ok(mock.calls.some(c => c.name === 'dsh-tavern-group-dm/update-settings' && c.args.patch?.ignoreBasePersona === true))

  // Emit live thinking banner
  mock.emitState('g1', 'group-live', {
    phase: 'running',
    actors: [
      { charId: 'alice', name: '爱丽丝', status: 'thinking', emotion: '警觉', preview: '', durationMs: 0 },
      { charId: 'bob', name: '鲍勃', status: 'done', emotion: '冷静', preview: '点了点头。', durationMs: 850 }
    ]
  })
  await panelHarness.flush()
  panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('思考中'))
  assert.ok(panelText.includes('850ms'))
  assert.ok(panelText.includes('点了点头'))

  // Open card picker and verify "已入群" + "底座卡" for Alice & "拉入群" for Bob
  const openPickerBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n).includes('從人物卡庫拉人'))[0]
  assert.ok(openPickerBtn)
  openPickerBtn.props.onClick()
  await panelHarness.flush()
  panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('已入群'))
  assert.ok(panelText.includes('底座卡'))
  assert.ok(panelText.includes('鲍勃'))
  assert.ok(panelText.includes('拉入群'))

  // Expand Alice's drawer and verify antiSpoiler masking, token meter, agenda, and actions
  const detailBtns = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '詳情')
  assert.ok(detailBtns.length >= 1)
  detailBtns[0].props.onClick()
  await panelHarness.flush()
  panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('6,400 / 25,000'))
  assert.ok(panelText.includes('已壓縮摘要'))
  assert.ok(panelText.includes('重置記憶會話'))
  assert.ok(panelText.includes('移出群聊'))
  const maskedNotes = findNodes(panelHarness.tree, n => String(n.props?.className || '').includes('gdm-spoiler-mask'))
  assert.ok(maskedNotes.length >= 1)

  // Switch to Offscreen tab -> verify pending hook + trigger-offscreen fallback message
  const offscreenTabBtn = findNodes(panelHarness.tree, n => n.type === 'button' && n.props?.role === 'tab' && collectText(n).includes('幕後'))[0]
  assert.ok(offscreenTabBtn)
  offscreenTabBtn.props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('已在地下室找到旧钥匙'))
  const triggerBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '立即推進一次場外暗箱')[0]
  assert.ok(triggerBtn)
  triggerBtn.props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('未啟用'))

  // Switch to Settings tab -> test UI style switchers (glass & director) + zh-TW <-> zh-CN toggle
  const settingsTabBtn = findNodes(panelHarness.tree, n => n.type === 'button' && n.props?.role === 'tab' && collectText(n).includes('設定'))[0]
  assert.ok(settingsTabBtn)
  settingsTabBtn.props.onClick()
  await panelHarness.flush()
  const glassOptBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n).includes('極簡霧面'))[0]
  assert.ok(glassOptBtn)
  glassOptBtn.props.onClick()
  await panelHarness.flush()
  // Glass style displays QuickPresenceStrip above tabs!
  assert.ok(collectText(panelHarness.tree).includes('快速點名在場'))

  // Switch to Director style and go back to Cast tab -> verify split sections
  const directorOptBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n).includes('導演指揮台'))[0]
  assert.ok(directorOptBtn)
  directorOptBtn.props.onClick()
  await panelHarness.flush()
  const castTabBtn = findNodes(panelHarness.tree, n => n.type === 'button' && n.props?.role === 'tab' && collectText(n).includes('陣容'))[0]
  castTabBtn.props.onClick()
  await panelHarness.flush()
  panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('● 在場角色 (1)'))
  assert.ok(panelText.includes('○ 離場角色 (1)'))

  // Live toggle locale to zh-CN
  const cnBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '简体')[0]
  assert.ok(cnBtn)
  cnBtn.props.onClick()
  await panelHarness.flush()
  panelText = collectText(panelHarness.tree)
  assert.ok(panelText.includes('群聊剧场'))
  assert.ok(panelText.includes('● 在场角色 (1)'))

  panelHarness.unmount()
})

test('GroupTurnView smoke test: greeting/disabled/no-receipt guards, fused mode, bubbles mode, [[char:id]] alias, missing markers & antiSpoiler', async () => {
  const { plugin, React, createHarness } = loadClientModule()
  const receipt = {
    version: 1,
    turn: 2,
    textVersion: 'tv-2',
    outputMode: 'fused',
    actors: [
      {
        charId: 'alice',
        name: '爱丽丝',
        avatarUrl: '/img/alice.png',
        ok: true,
        emotion: '微笑',
        innerThought: '他果然在试探我。',
        actionAndSpeech: '「来杯麦芽酒？」爱丽丝微笑道。',
        privateNoteUpdate: '记录试探行为。',
        wantsToLeave: false
      },
      {
        charId: 'bob',
        name: '鲍勃',
        avatarUrl: '',
        ok: true,
        emotion: '戒备',
        innerThought: '保持距离。',
        actionAndSpeech: '鲍勃沉默地擦拭剑刃。',
        privateNoteUpdate: '',
        wantsToLeave: false
      }
    ]
  }

  const mock = createMockUi({
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-CN',
      outputMode: 'fused',
      antiSpoiler: true,
      characters: []
    },
    receipts: {
      'g1:2': { textVersion: 'tv-2', receipt }
    }
  })

  const reg = {}
  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerPanel: def => { reg.panel = def },
      registerTurnView: def => { reg.turnView = def },
      registerStatusSection: def => { reg.status = def }
    }
  })

  const childrenEl = React.createElement('p', { className: 'native-story' }, '原生剧情正文内容')

  // 1. Greeting turn -> registerTurnView returns null directly so Tavern uses host fallback
  const greetDirect = reg.turnView.render({
    gameId: 'g1', turn: 1, settled: true, greeting: true, text: '开场白', lines: [], children: childrenEl
  })
  assert.equal(greetDirect, null)

  // 2. Turn without receipt -> passes through native children without swallowing prose
  const noReceiptHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 99, settled: true, greeting: false, text: '无回执', lines: [], children: childrenEl
  }))
  await noReceiptHarness.flush()
  assert.ok(collectText(noReceiptHarness.tree).includes('原生剧情正文内容'))
  noReceiptHarness.unmount()

  // 3. Fused mode with antiSpoiler ON -> children + drawer + masked innerThought + peek button
  const fusedHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 2, settled: true, greeting: false, text: '原生剧情正文内容', lines: [], children: childrenEl
  }))
  await fusedHarness.flush()
  const fusedText = collectText(fusedHarness.tree)
  assert.ok(fusedText.includes('原生剧情正文内容'))
  assert.ok(fusedText.includes('🎭 本轮角色内心戏与草案（2 人）'))
  assert.ok(fusedText.includes('「来杯麦芽酒？」爱丽丝微笑道。'))
  const maskedBeforePeek = findNodes(fusedHarness.tree, n => String(n.props?.className || '').includes('gdm-spoiler-mask'))
  assert.ok(maskedBeforePeek.length >= 2)
  // Click peek button on first actor
  const peekBtns = findNodes(fusedHarness.tree, n => n.type === 'button' && collectText(n) === '偷看')
  assert.ok(peekBtns.length >= 1)
  peekBtns[0].props.onClick()
  await fusedHarness.flush()
  assert.ok(collectText(fusedHarness.tree).includes('遮蔽'))
  fusedHarness.unmount()

  // 4. Bubbles mode with [[group_reply:id]] and [[char:id]] alias
  mock.setReceipt('g1', 3, {
    textVersion: 'tv-3',
    receipt: { ...receipt, turn: 3, outputMode: 'bubbles' }
  })
  const bubbleText = '酒馆灯火摇曳。\n\n[[group_reply:alice]]“今晚风很大。”[[/group_reply]]\n\n[[char:bob]]鲍勃默默点头。[[/char]]'
  const bubblesHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 3, settled: true, greeting: false, text: bubbleText, lines: [], children: childrenEl
  }))
  await bubblesHarness.flush()
  const renderedBubblesText = collectText(bubblesHarness.tree)
  assert.ok(renderedBubblesText.includes('酒馆灯火摇曳。'))
  assert.ok(renderedBubblesText.includes('“今晚风很大。”'))
  assert.ok(renderedBubblesText.includes('鲍勃默默点头。'))
  assert.equal(findNodes(bubblesHarness.tree, n => String(n.props?.className || '').split(/\s+/).includes('gdm-bubble')).length, 2)
  bubblesHarness.unmount()

  // 4b. group-turn-saved live update populates receipt cache immediately
  mock.emitState('g1', 'group-turn-saved', {
    turn: 4,
    textVersion: 'tv-4',
    receipt: { ...receipt, turn: 4, outputMode: 'bubbles' }
  })
  const liveSavedHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 4, settled: true, greeting: false, text: '[[group_reply:alice]]收到。[[/group_reply]]', lines: [], children: childrenEl
  }))
  await liveSavedHarness.flush()
  assert.ok(collectText(liveSavedHarness.tree).includes('收到。'))
  liveSavedHarness.unmount()

  // 5. Bubbles mode with missing markers -> graceful fallback to children + unplaced verbatim bubbles
  const fallbackHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 3, settled: true, greeting: false, text: 'DM忘记写标记的正文。', lines: [], children: childrenEl
  }))
  await fallbackHarness.flush()
  const fallbackText = collectText(fallbackHarness.tree)
  assert.ok(fallbackText.includes('原生剧情正文内容'))
  assert.ok(fallbackText.includes('「来杯麦芽酒？」爱丽丝微笑道。'))
  assert.ok(fallbackText.includes('鲍勃沉默地擦拭剑刃。'))
  fallbackHarness.unmount()

  // 6. Disabled group-dm -> passes through native children even when receipt exists
  mock.emitState('g1', 'group-state', { version: 1, enabled: false, outputMode: 'fused', antiSpoiler: false, characters: [] })
  const disabledHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 2, settled: true, greeting: false, text: '正文', lines: [], children: childrenEl
  }))
  await disabledHarness.flush()
  assert.ok(collectText(disabledHarness.tree).includes('原生剧情正文内容'))
  disabledHarness.unmount()
})

test('Phase 2 UI: pendingHooks antiSpoiler, per-hook dismiss, clear-all, manual trigger, and GroupTurnView offscreenLogs drawer', async () => {
  const { plugin, React, createHarness } = loadClientModule()
  const mock = createMockUi({
    enablePhase2: true,
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-CN',
      outputMode: 'fused',
      antiSpoiler: true,
      maxWakePerTurn: 3,
      offscreen: { enabled: true, intervalTurns: 4, maxActorsPerTick: 2 },
      pendingHooks: [
        { id: 'h1', actorName: '卡萝尔', text: '密室门锁被撬开了一道缝隙。', createdAtTurn: 2 },
        { id: 'h2', actorName: '戴夫', text: '后院马车悄悄驶离了酒馆。', createdAtTurn: 2 }
      ],
      characters: []
    },
    receipts: {
      'g1:2': {
        textVersion: 'tv-2',
        receipt: {
          version: 1,
          turn: 2,
          outputMode: 'fused',
          actors: [],
          offscreenLogs: [
            {
              charId: 'carol',
              actorName: '卡萝尔',
              agendaTitle: '调查密室',
              progressBefore: 1,
              progressAfter: 2,
              max: 4,
              completed: false,
              summary: '卡萝尔在地下室发现了旧账本。',
              interruptHook: '密室门锁被撬开了一道缝隙。'
            }
          ]
        }
      }
    }
  })

  const reg = {}
  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerPanel: def => { reg.panel = def },
      registerTurnView: def => { reg.turnView = def },
      registerStatusSection: def => { reg.status = def }
    }
  })

  const panelHarness = createHarness(reg.panel.render({ gameId: 'g1', visible: true }))
  await panelHarness.flush()
  const offscreenTabBtn = findNodes(panelHarness.tree, n => n.type === 'button' && n.props?.role === 'tab' && collectText(n).includes('幕后'))[0]
  assert.ok(offscreenTabBtn)
  offscreenTabBtn.props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('待切入幕后线索 (2)'))
  assert.ok(findNodes(panelHarness.tree, n => String(n.props?.className || '').includes('gdm-spoiler-mask')).length >= 2)

  // Trigger manual offscreen tick
  const triggerBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '立即推进一次场外暗箱')[0]
  assert.ok(triggerBtn)
  await triggerBtn.props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('已完成幕后推演'))
  assert.ok(mock.calls.some(c => c.name === 'dsh-tavern-group-dm/trigger-offscreen'))

  // Dismiss single hook
  const dismissBtns = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '忽略')
  assert.equal(dismissBtns.length, 2)
  dismissBtns[0].props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('待切入幕后线索 (1)'))
  assert.ok(mock.calls.some(c => c.name === 'dsh-tavern-group-dm/clear-hooks' && c.args.hookId === 'h1'))

  // Clear all remaining hooks
  const clearAllBtn = findNodes(panelHarness.tree, n => n.type === 'button' && collectText(n) === '清空全部')[0]
  assert.ok(clearAllBtn)
  clearAllBtn.props.onClick()
  await panelHarness.flush()
  assert.ok(collectText(panelHarness.tree).includes('待切入幕后线索 (0)'))
  panelHarness.unmount()

  // TurnView renders offscreenLogs drawer even when actors array is empty, masked under antiSpoiler
  const childrenEl = React.createElement('p', null, '主场景正文')
  const turnHarness = createHarness(reg.turnView.render({
    gameId: 'g1', turn: 2, settled: true, greeting: false, text: '主场景正文', lines: [], children: childrenEl
  }))
  await turnHarness.flush()
  const turnText = collectText(turnHarness.tree)
  assert.ok(turnText.includes('🌙 本轮场外暗箱推演记录（1 条）'))
  assert.ok(turnText.includes('卡萝尔在地下室发现了旧账本'))
  assert.ok(findNodes(turnHarness.tree, n => String(n.props?.className || '').includes('gdm-spoiler-mask')).length >= 1)
  turnHarness.unmount()
})

test('Composer action opens GroupDmPanel inside openOverlay modal', async () => {
  const { plugin, createHarness } = loadClientModule()
  const mock = createMockUi({
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-TW',
      baseCard: { cardId: 'cards/group-dm-blank-stage.json', name: '群聊劇場 · 空白 DM 舞台', isBlankStage: true },
      outputMode: 'fused',
      antiSpoiler: false,
      characters: []
    }
  })

  let composerAction = null
  let openedOverlay = null
  let closed = false

  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerComposerAction: def => { composerAction = def },
      openOverlay: opts => {
        openedOverlay = opts
        return { close: () => { closed = true } }
      }
    }
  })

  assert.ok(composerAction)
  assert.equal(composerAction.when({ gameId: 'g1', turn: 1, busy: false }), true)
  composerAction.run({ gameId: 'g1' })
  assert.ok(openedOverlay)
  assert.equal(openedOverlay.dismissible, true)

  const overlayHarness = createHarness(openedOverlay.render({ gameId: 'g1', close: () => { closed = true } }))
  await overlayHarness.flush()
  const overlayText = collectText(overlayHarness.tree)
  assert.ok(overlayText.includes('🎭 群聊劇場 · 控制面板'))
  assert.ok(overlayText.includes('空白 DM 舞台已就緒'))
  assert.ok(overlayText.includes('陣容 (0)'))

  const closeBtn = findNodes(overlayHarness.tree, n => n.type === 'button' && collectText(n) === '關閉 ✕')[0]
  assert.ok(closeBtn)
  closeBtn.props.onClick()
  assert.equal(closed, true)
  overlayHarness.unmount()
})

test('GroupTurnView recovers bubble rendering from [[group_reply:...]] markers when old turn receipt is null after restart', async () => {
  const { plugin, React, createHarness } = loadClientModule()
  const mock = createMockUi({
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-TW',
      outputMode: 'bubbles',
      antiSpoiler: false,
      characters: [
        { id: 'c1', name: '范氏玉', avatarUrl: '', present: true },
        { id: 'c2', name: '阮氏垂', avatarUrl: '', present: true }
      ]
    },
    receipts: {}
  })

  const reg = {}
  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerPanel: def => { reg.panel = def },
      registerTurnView: def => { reg.turnView = def },
      registerStatusSection: def => { reg.status = def }
    }
  })

  const rawText = '巷口雨聲漸密。\n\n[[group_reply:c1]]\n范氏玉拉開門簾迎了出去。\n[[/group_reply]]\n[[group_reply:c2]]\n「雨停前記得算帳。」阮氏垂倚著門框笑道。\n[[/group_reply]]'
  const fallbackChild = React.createElement('p', null, '不應直接裸露原始標記')

  const hTurn = createHarness(reg.turnView.render({
    gameId: 'g1',
    turn: 2,
    settled: true,
    streaming: false,
    greeting: false,
    text: rawText,
    lines: [],
    children: fallbackChild
  }))
  await hTurn.flush()

  const text = collectText(hTurn.tree)
  assert.ok(text.includes('巷口雨聲漸密。'))
  assert.ok(text.includes('范氏玉'))
  assert.ok(text.includes('范氏玉拉開門簾迎了出去。'))
  assert.ok(text.includes('阮氏垂'))
  assert.ok(text.includes('「雨停前記得算帳。」阮氏垂倚著門框笑道。'))
  assert.ok(!text.includes('[[group_reply:'), 'Must NOT leak raw marker tags')

  const bubbles = findNodes(hTurn.tree, n => n.props?.className === 'gdm-bubble')
  assert.equal(bubbles.length, 2)
  hTurn.unmount()
})

test('Studio UI v2 design system: CSS guardrails, orbital SVG ornaments, gradient wash layers & ripple cleanup', async () => {
  const { plugin, createHarness, headElements } = loadClientModule()
  const mock = createMockUi({
    initialState: {
      version: 1,
      enabled: true,
      locale: 'zh-TW',
      outputMode: 'fused',
      antiSpoiler: false,
      characters: [
        { id: 'c1', name: '范氏玉', avatarUrl: '', present: true, brief: '按摩店主' }
      ]
    }
  })

  const reg = {}
  const effectCleanups = []
  plugin.apply({
    tavernUi: {
      ...mock.ui,
      registerPanel: def => { reg.panel = def },
      registerTurnView: def => { reg.turnView = def },
      registerStatusSection: def => { reg.status = def }
    },
    effect(fn) {
      const off = fn()
      if (typeof off === 'function') effectCleanups.push(off)
    }
  })

  assert.equal(headElements.length, 1)
  const css = headElements[0].textContent
  assert.ok(!/transition\s*:\s*all\b/i.test(css), 'CSS_TEXT must never use transition: all')
  const kfBlocks = css.match(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\}\s*\}/g) || []
  for (const kf of kfBlocks) {
    assert.ok(!/\b(width|height|top|left)\s*:/i.test(kf), `Keyframe must not animate layout property: ${kf.slice(0, 60)}`)
  }
  for (const token of [
    '--gdm-ease-silk',
    '@media (prefers-reduced-motion: reduce)',
    ':focus-visible',
    '.gdm-atmos-layer',
    '.gdm-ornament-layer',
    '.gdm-theme-wash',
    '.gdm-ripple-stage',
    'radial-gradient('
  ]) {
    assert.ok(css.includes(token), `Missing UI v2 token: ${token}`)
  }

  const hPanel = createHarness(reg.panel.render({ gameId: 'g1', visible: true }))
  await hPanel.flush()

  assert.ok(findNodes(hPanel.tree, n => n.props?.className === 'gdm-bg-stage').length === 1)
  assert.ok(findNodes(hPanel.tree, n => String(n.props?.className || '').includes('gdm-atmos-layer')).length === 3)
  assert.ok(findNodes(hPanel.tree, n => String(n.props?.className || '').includes('gdm-ornament-layer')).length === 3)
  assert.ok(findNodes(hPanel.tree, n => String(n.props?.className || '').includes('gdm-theme-wash')).length === 1)
  assert.ok(findNodes(hPanel.tree, n => n.props?.className === 'gdm-brand-seal').length === 1)
  // Quick presence dock is now consistently shown across all styles
  assert.ok(findNodes(hPanel.tree, n => n.props?.className === 'gdm-quick-strip').length === 1)

  // Switch through all 3 styles without throwing
  const settingsBtn = findNodes(hPanel.tree, n => n.type === 'button' && n.props?.role === 'tab' && collectText(n).includes('設定'))[0]
  settingsBtn.props.onClick()
  await hPanel.flush()
  for (const label of ['夜幕手札', '場控監視器', '素紙劇本']) {
    const opt = findNodes(hPanel.tree, n => n.type === 'button' && collectText(n).includes(label))[0]
    assert.ok(opt, `Missing style option: ${label}`)
    opt.props.onClick()
    await hPanel.flush()
  }

  hPanel.unmount()
  for (const off of effectCleanups) off()
  assert.equal(headElements.length, 0)
})

test('Multi-character extraction UI: scan base card, preview/toggle, confirm import, extracted badge & avatarUrl editor', async () => {
  const { plugin, createHarness } = loadClientModule()
  const baseCardId = 'cards/harem-base.json'
  let state = {
    version: 1,
    enabled: false,
    locale: 'zh-TW',
    ignoreBasePersona: false,
    baseCard: { cardId: baseCardId, name: '星耀後宮錄', isBlankStage: false },
    outputMode: 'fused',
    antiSpoiler: false,
    maxWakePerTurn: 3,
    defaultModel: null,
    offscreen: { enabled: true, intervalTurns: 4, maxActorsPerTick: 2 },
    pendingHooks: [],
    characters: []
  }

  const calls = []
  const previewResponse = {
    ok: true,
    cardId: baseCardId,
    cardName: '星耀後宮錄',
    fromCache: true,
    totalWorldbookEntries: 8,
    filteredSystemEntries: 2,
    sharedWorldSummary: '星耀學院四季如春。',
    sharedLoreEntryIds: ['wb-world'],
    characters: [
      {
        extractId: 'ext-a1',
        name: '白鈴蘭',
        aliases: ['會長'],
        brief: '冷面學生會長',
        loreEntryIds: ['wb-a', 'wb-a2'],
        defaultPresent: true,
        alreadyInGroup: false
      },
      {
        extractId: 'ext-b2',
        name: '緋櫻',
        aliases: ['小櫻'],
        brief: '元氣劍道主將',
        loreEntryIds: ['wb-b'],
        defaultPresent: false,
        alreadyInGroup: false
      }
    ]
  }

  const reg = {}
  plugin.apply({
    tavernUi: {
      registerPanel: def => { reg.panel = def },
      registerTurnView: def => { reg.turnView = def },
      registerStatusSection: def => { reg.status = def },
      watchState: () => () => {},
      async callHost(name, args = {}) {
        calls.push({ name, args })
        if (name === 'dsh-tavern-group-dm/state') return structuredClone(state)
        if (name === 'dsh-tavern-group-dm/models') return { catalog: [], background: null }
        if (name === 'dsh-tavern-group-dm/blank-stage-status') return { installed: true, canAutoInstall: true }
        if (name === 'dsh-tavern-group-dm/extract-card-preview') return structuredClone(previewResponse)
        if (name === 'dsh-tavern-group-dm/add-extracted-characters') {
          const added = (args.characters || []).map((c, idx) => ({
            id: `ex-${idx + 1}`,
            cardId: args.cardId,
            sourceType: 'extracted',
            extractId: c.extractId,
            sourceCardName: '星耀後宮錄',
            name: c.name,
            brief: c.brief,
            avatarUrl: '',
            present: c.present !== false,
            model: null,
            estimatedTokens: 0,
            privateNotes: [],
            emotion: '',
            agenda: { title: '', progress: 0, max: 4, active: false }
          }))
          state = {
            ...state,
            enabled: true,
            ignoreBasePersona: true,
            characters: [...state.characters, ...added]
          }
          return { ...structuredClone(state), addedCharacters: added, skippedCount: 0 }
        }
        if (name === 'dsh-tavern-group-dm/update-character') {
          state = {
            ...state,
            characters: state.characters.map(c => c.id === args.charId ? { ...c, ...args.patch } : c)
          }
          return structuredClone(state)
        }
        throw new Error(`Unexpected RPC: ${name}`)
      }
    }
  })

  const hPanel = createHarness(reg.panel.render({ gameId: 'g-ui-ext', visible: true }))
  await hPanel.flush()

  // Initial state keeps ignoreBasePersona as the first checkbox (drawer closed by default)
  assert.equal(findNodes(hPanel.tree, n => n.props?.['data-gdm-extract-drawer'] === 'true').length, 0)
  const scanBtn = findNodes(hPanel.tree, n => n.type === 'button' && collectText(n).includes('掃描剝離本卡角色'))[0]
  assert.ok(scanBtn, 'Expected base-card quick extract button')
  scanBtn.props.onClick()
  await hPanel.flush()

  assert.ok(calls.some(c => c.name === 'dsh-tavern-group-dm/extract-card-preview' && c.args.cardId === baseCardId))
  let text = collectText(hPanel.tree)
  assert.ok(text.includes('快取命中'))
  assert.ok(text.includes('專屬設定 2 條'))
  assert.ok(text.includes('白鈴蘭'))
  assert.ok(text.includes('緋櫻'))
  assert.ok(text.includes('已自動過濾 2 條'))

  // Toggle second character's presence before confirming import
  const itemB = findNodes(hPanel.tree, n => n.props?.['data-extract-id'] === 'ext-b2')[0]
  const togglePresentBtn = findNodes(itemB, n => n.type === 'button' && collectText(n).includes('離場'))[0]
  assert.ok(togglePresentBtn)
  togglePresentBtn.props.onClick()
  await hPanel.flush()

  const confirmBtn = findNodes(hPanel.tree, n => n.type === 'button' && collectText(n).includes('一鍵加入群聊（已選 2 位）'))[0]
  assert.ok(confirmBtn)
  confirmBtn.props.onClick()
  await hPanel.flush()

  const addCall = calls.find(c => c.name === 'dsh-tavern-group-dm/add-extracted-characters')
  assert.ok(addCall, 'Expected add-extracted-characters RPC call')
  assert.equal(addCall.args.characters.length, 2)
  assert.equal(addCall.args.characters[1].present, true)

  // Drawer closes, extracted badges appear, and avatarUrl input is editable
  assert.equal(findNodes(hPanel.tree, n => n.props?.['data-gdm-extract-drawer'] === 'true').length, 0)
  text = collectText(hPanel.tree)
  assert.ok(text.includes('剝離'))
  assert.ok(text.includes('已從「星耀後宮錄」剝離並加入 2 位角色'))

  const firstRow = findNodes(hPanel.tree, n => n.props?.['data-char-id'] === 'ex-1')[0]
  const detailsBtn = findNodes(firstRow, n => n.type === 'button' && collectText(n).includes('詳情'))[0]
  detailsBtn.props.onClick()
  await hPanel.flush()

  const avatarInput = findNodes(hPanel.tree, n => n.type === 'input' && n.props?.placeholder?.includes('圖片網址'))[0]
  assert.ok(avatarInput, 'Expected optional avatarUrl input in character drawer')
  avatarInput.props.onChange({ target: { value: 'https://example.com/linglan.png' } })
  await hPanel.flush()
  const saveAvatarBtn = findNodes(hPanel.tree, n => n.type === 'button' && collectText(n).includes('儲存頭像'))[0]
  saveAvatarBtn.props.onClick()
  await hPanel.flush()

  assert.ok(calls.some(c =>
    c.name === 'dsh-tavern-group-dm/update-character' &&
    c.args.charId === 'ex-1' &&
    c.args.patch?.avatarUrl === 'https://example.com/linglan.png'
  ))

  hPanel.unmount()
})
