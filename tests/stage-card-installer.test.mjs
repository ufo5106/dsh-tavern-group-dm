import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, name as pluginName } from '../index.mjs'
import {
  BLANK_STAGE_ASSET_FILE,
  BLANK_STAGE_CARD_PATH,
  BLANK_STAGE_FILENAME,
  createStageCardInstaller,
  isBlankStageCardEntry
} from '../lib/stage-card-installer.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function createInstallerMockTavern({ cards = [], pluginData = null } = {}) {
  let storedPluginData = pluginData ? structuredClone(pluginData) : null
  const currentCards = structuredClone(cards)
  const handlers = new Map()
  const promptSections = []
  const turnSections = []
  const registeredTools = new Map()

  const tavern = {}
  function assertBound(self) {
    if (self !== tavern) throw new Error('must call via tavern.method()')
  }

  Object.assign(tavern, {
    capabilities: { guideSource: 1, taskHistoryRecall: 1 },
    async listCards() {
      assertBound(this)
      return structuredClone(currentCards)
    },
    async readPluginData() {
      assertBound(this)
      return storedPluginData ? structuredClone(storedPluginData) : null
    },
    async savePluginData({ data } = {}) {
      assertBound(this)
      storedPluginData = structuredClone(data)
    },
    async getGameCardId() {
      assertBound(this)
      return null
    },
    async getCard() {
      assertBound(this)
      return null
    },
    async getPlayerName() {
      assertBound(this)
      return '玩家'
    },
    async readGameData() {
      assertBound(this)
      return null
    },
    async saveGameData() {
      assertBound(this)
    },
    async getTurnState() {
      assertBound(this)
      return { turn: 0, textVersion: null, greeting: false, generating: false, settling: false, busy: false, settled: false }
    },
    async publishState() {
      assertBound(this)
    },
    async taskModels() {
      assertBound(this)
      return { catalog: [], background: null }
    },
    member({ name, title }) {
      assertBound(this)
      return { name, title }
    },
    promptSection(spec) {
      assertBound(this)
      promptSections.push(spec)
      return () => {}
    },
    turnSection(spec) {
      assertBound(this)
      turnSections.push(spec)
      return () => {}
    },
    guideSource() {
      assertBound(this)
      return () => {}
    },
    settlementTask() {
      assertBound(this)
      return () => {}
    },
    registerTool(spec) {
      assertBound(this)
      registeredTools.set(spec.name, spec)
      return () => {}
    },
    handle(method, fn) {
      assertBound(this)
      handlers.set(method, fn)
      return () => handlers.delete(method)
    },
    onTurnSettled() { return () => {} },
    onTimelineChanged() { return () => {} },
    onGameRemoved() { return () => {} }
  })

  return {
    tavern,
    handlers,
    setCards(next) {
      currentCards.length = 0
      currentCards.push(...next)
    },
    getPluginData() {
      return storedPluginData
    }
  }
}

async function setupFakeTavernDataRoot(t) {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'gdm-stage-'))
  t.after(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })
  const pluginDir = path.join(tmpRoot, 'plugins', 'dsh-tavern-group-dm')
  const cardsDir = path.join(tmpRoot, 'resources', 'cards')
  await mkdir(path.join(pluginDir, 'cards'), { recursive: true })
  await mkdir(cardsDir, { recursive: true })
  await cp(
    path.join(REPO_ROOT, 'cards', BLANK_STAGE_FILENAME),
    path.join(pluginDir, 'cards', BLANK_STAGE_FILENAME)
  )
  return { tmpRoot, pluginDir, cardsDir }
}

test('fallback asset assets/group-dm-blank-stage-v2.json is valid chara_card_v2 JSON', async () => {
  const rawText = await readFile(path.join(REPO_ROOT, 'assets', BLANK_STAGE_ASSET_FILE), 'utf8')
  const parsed = JSON.parse(rawText)
  assert.equal(parsed.spec, 'chara_card_v2')
  assert.equal(parsed.spec_version, '2.0')
  assert.equal(parsed.data?.extensions?.group_dm_stage, true)
  assert.ok(Array.isArray(parsed.data?.alternate_greetings) && parsed.data.alternate_greetings.length >= 2)
})

test('first-boot ensureAutoInstalledOnBoot installs once and does not resurrect after deletion', async t => {
  const { pluginDir, cardsDir } = await setupFakeTavernDataRoot(t)
  const mock = createInstallerMockTavern()
  const installer = createStageCardInstaller({ tavern: mock.tavern, pluginDir })

  const first = await installer.ensureAutoInstalledOnBoot()
  assert.equal(first.skipped, false)
  assert.equal(first.result.status, 'installed')

  const installedFile = path.join(cardsDir, BLANK_STAGE_FILENAME)
  assert.equal(existsSync(installedFile), true)
  const installedJson = JSON.parse(await readFile(installedFile, 'utf8'))
  assert.equal(installedJson.kind, 'dsh-tavern-character-workspace')
  assert.equal(installedJson.raw?.data?.extensions?.group_dm_stage, true)
  assert.equal(mock.getPluginData()?.blankStageAutoInstalled, true)

  // Simulate user explicitly deleting the stage card from resources/cards
  await rm(installedFile, { force: true })
  mock.setCards([])

  const secondBoot = await installer.ensureAutoInstalledOnBoot()
  assert.equal(secondBoot.skipped, true)
  assert.equal(secondBoot.reason, 'already-handled')
  assert.equal(existsSync(installedFile), false)
})

test('first boot respects existing blank stage card in listCards without overwriting', async t => {
  const { pluginDir, cardsDir } = await setupFakeTavernDataRoot(t)
  const customPath = path.join(cardsDir, BLANK_STAGE_FILENAME)
  const customMarker = '{"kind":"dsh-tavern-character-workspace","custom":true}\n'
  await cp(path.join(REPO_ROOT, 'cards', BLANK_STAGE_FILENAME), customPath)
  const mock = createInstallerMockTavern({
    cards: [{ path: BLANK_STAGE_CARD_PATH, name: '群聊劇場 · 空白 DM 舞台' }]
  })
  // Replace file contents with marker so overwrite would be detectable
  const { writeFile } = await import('node:fs/promises')
  await writeFile(customPath, customMarker, 'utf8')

  const installer = createStageCardInstaller({ tavern: mock.tavern, pluginDir })
  const res = await installer.ensureAutoInstalledOnBoot()
  assert.equal(res.skipped, true)
  assert.equal(res.reason, 'already-exists')
  assert.equal(mock.getPluginData()?.blankStageAutoInstalled, true)
  assert.equal(await readFile(customPath, 'utf8'), customMarker)
  assert.equal(isBlankStageCardEntry({ path: BLANK_STAGE_CARD_PATH }), true)
})

test('apply(ctx) returns undefined, exposes blank-stage RPCs, and restores on { force: true }', async t => {
  const { pluginDir, cardsDir } = await setupFakeTavernDataRoot(t)
  const mock = createInstallerMockTavern()
  const applyRet = apply({ tavern: mock.tavern, effect: () => {} }, { pluginDir })
  assert.equal(applyRet, undefined)

  // Wait a microtask tick for non-blocking boot auto-install
  await new Promise(resolve => setTimeout(resolve, 40))

  const installedFile = path.join(cardsDir, BLANK_STAGE_FILENAME)
  assert.equal(existsSync(installedFile), true)

  // Delete and check status -> installed: false
  await rm(installedFile, { force: true })
  mock.setCards([])
  const statusMissing = await mock.handlers.get(`${pluginName}/blank-stage-status`)()
  assert.equal(statusMissing.installed, false)
  assert.equal(statusMissing.canAutoInstall, true)
  assert.equal(statusMissing.assetFile, BLANK_STAGE_ASSET_FILE)

  // Restore via RPC with force: true
  const restored = await mock.handlers.get(`${pluginName}/install-blank-stage`)({ force: true })
  assert.equal(restored.ok, true)
  assert.equal(restored.status, 'restored')
  assert.equal(existsSync(installedFile), true)

  mock.setCards([{ path: BLANK_STAGE_CARD_PATH, name: '群聊劇場 · 空白 DM 舞台' }])
  const statusPresent = await mock.handlers.get(`${pluginName}/blank-stage-status`)()
  assert.equal(statusPresent.installed, true)
  assert.equal(statusPresent.existingCardPath, BLANK_STAGE_CARD_PATH)
})

test('non-standard plugin folder layout safely reports unsupported-layout with V2 asset fallback', async t => {
  const isolatedRoot = await mkdtemp(path.join(os.tmpdir(), 'gdm-isolated-'))
  t.after(async () => {
    await rm(isolatedRoot, { recursive: true, force: true })
  })
  const mock = createInstallerMockTavern()
  const installer = createStageCardInstaller({ tavern: mock.tavern, pluginDir: isolatedRoot })

  const boot = await installer.ensureAutoInstalledOnBoot()
  assert.equal(boot.skipped, true)
  assert.equal(boot.reason, 'unsupported-layout')
  assert.equal(mock.getPluginData(), null)

  const manual = await installer.installBlankStage({ force: false })
  assert.equal(manual.ok, false)
  assert.equal(manual.status, 'unsupported-layout')
  assert.equal(manual.canAutoInstall, false)
  assert.equal(manual.assetFile, BLANK_STAGE_ASSET_FILE)
})
