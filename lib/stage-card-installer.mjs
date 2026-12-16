import { existsSync } from 'node:fs'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BLANK_STAGE_FILENAME = 'group-dm-blank-stage.json'
export const BLANK_STAGE_CARD_PATH = 'cards/group-dm-blank-stage.json'
export const BLANK_STAGE_ASSET_FILE = 'group-dm-blank-stage-v2.json'
const BLANK_STAGE_NAME = '群聊劇場 · 空白 DM 舞台'

/**
 * Return true if a listCards() entry represents the bundled blank DM stage card.
 */
export function isBlankStageCardEntry(card) {
  if (!card || typeof card !== 'object') return false
  const cardPath = typeof card.path === 'string' ? card.path.trim() : ''
  const cardName = typeof card.name === 'string' ? card.name.trim() : ''
  return (
    cardPath === BLANK_STAGE_CARD_PATH ||
    cardPath.includes('group-dm-blank-stage') ||
    cardName === BLANK_STAGE_NAME
  )
}

/**
 * Manage first-boot auto-installation and manual install/restore of the bundled blank DM stage card.
 */
export function createStageCardInstaller({ tavern, pluginDir, cardsDir } = {}) {
  const resolvedPluginDir = pluginDir
    ? path.resolve(pluginDir)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const bundledCardPath = path.join(resolvedPluginDir, 'cards', BLANK_STAGE_FILENAME)

  function resolveTargetCardsDir() {
    if (cardsDir) {
      const explicit = path.resolve(cardsDir)
      return existsSync(explicit) ? explicit : null
    }
    if (path.basename(path.resolve(resolvedPluginDir, '..')).toLowerCase() !== 'plugins') {
      return null
    }
    const candidate = path.resolve(resolvedPluginDir, '..', '..', 'resources', 'cards')
    return existsSync(candidate) ? candidate : null
  }

  async function readBundledStageCard() {
    if (!existsSync(bundledCardPath)) {
      throw new Error(`找不到内置空白舞台卡模板：${bundledCardPath}`)
    }
    const raw = await readFile(bundledCardPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (
      parsed?.kind !== 'dsh-tavern-character-workspace' ||
      parsed?.raw?.data?.extensions?.group_dm_stage !== true
    ) {
      throw new Error('内置空白舞台卡模板格式无效')
    }
    return parsed
  }

  async function markPluginDataFlag() {
    if (!tavern || typeof tavern.readPluginData !== 'function' || typeof tavern.savePluginData !== 'function') {
      return
    }
    const prev = await tavern.readPluginData().catch(() => null)
    const next = {
      ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}),
      blankStageAutoInstalled: true,
      blankStageInstalledAt: Date.now()
    }
    await tavern.savePluginData({ data: next }).catch(() => {})
  }

  async function listExistingMatch() {
    if (!tavern || typeof tavern.listCards !== 'function') return null
    const cards = await tavern.listCards().catch(() => [])
    return Array.isArray(cards) ? cards.find(isBlankStageCardEntry) || null : null
  }

  async function writeStageCardFile(targetFile, payload) {
    const jsonText = JSON.stringify(payload, null, 2) + '\n'
    const tempFile = path.join(path.dirname(targetFile), '.group-dm-blank-stage.tmp')
    try {
      await writeFile(tempFile, jsonText, 'utf8')
      await rename(tempFile, targetFile)
    } catch {
      await unlink(tempFile).catch(() => {})
      await writeFile(targetFile, jsonText, 'utf8')
    }
  }

  async function getStatus() {
    const existing = await listExistingMatch()
    const targetDir = resolveTargetCardsDir()
    const bundledExists = existsSync(bundledCardPath)
    const canAutoInstall = Boolean(targetDir && bundledExists)
    return {
      installed: Boolean(existing),
      existingCardPath: existing?.path || null,
      canAutoInstall,
      assetFile: BLANK_STAGE_ASSET_FILE
    }
  }

  async function installBlankStage({ force = false, markAutoInstalled = false } = {}) {
    const targetDir = resolveTargetCardsDir()
    const bundledExists = existsSync(bundledCardPath)
    const canAutoInstall = Boolean(targetDir && bundledExists)

    if (!force) {
      const existing = await listExistingMatch()
      if (existing) {
        if (markAutoInstalled) await markPluginDataFlag()
        return {
          ok: true,
          status: 'already-exists',
          installed: true,
          cardPath: existing.path,
          canAutoInstall,
          assetFile: BLANK_STAGE_ASSET_FILE
        }
      }
    }

    if (!targetDir) {
      return {
        ok: false,
        status: 'unsupported-layout',
        installed: false,
        canAutoInstall: false,
        assetFile: BLANK_STAGE_ASSET_FILE,
        message: '无法自动定位酒馆人物卡目录，请点击下方下载标准 JSON 后拖入酒馆导入'
      }
    }

    const card = await readBundledStageCard()
    const targetFile = path.join(targetDir, BLANK_STAGE_FILENAME)

    if (!force && existsSync(targetFile)) {
      if (markAutoInstalled) await markPluginDataFlag()
      return {
        ok: true,
        status: 'already-exists',
        installed: true,
        cardPath: BLANK_STAGE_CARD_PATH,
        canAutoInstall: true,
        assetFile: BLANK_STAGE_ASSET_FILE
      }
    }

    const payload = {
      ...card,
      meta: {
        ...(card.meta && typeof card.meta === 'object' ? card.meta : {}),
        importedAt: Date.now()
      }
    }
    await writeStageCardFile(targetFile, payload)
    if (markAutoInstalled) await markPluginDataFlag()

    return {
      ok: true,
      status: force ? 'restored' : 'installed',
      installed: true,
      cardPath: BLANK_STAGE_CARD_PATH,
      canAutoInstall: true,
      assetFile: BLANK_STAGE_ASSET_FILE
    }
  }

  async function ensureAutoInstalledOnBoot() {
    if (tavern && typeof tavern.readPluginData === 'function') {
      const saved = await tavern.readPluginData().catch(() => null)
      if (saved?.blankStageAutoInstalled === true) {
        return { skipped: true, reason: 'already-handled' }
      }
    } else if (!tavern || typeof tavern.savePluginData !== 'function') {
      return { skipped: true, reason: 'no-plugin-data' }
    }

    if (!resolveTargetCardsDir()) {
      return { skipped: true, reason: 'unsupported-layout' }
    }

    const existing = await listExistingMatch()
    if (existing) {
      await markPluginDataFlag()
      return { skipped: true, reason: 'already-exists' }
    }

    const result = await installBlankStage({ force: false, markAutoInstalled: true })
    return { skipped: false, result }
  }

  return {
    getStatus,
    installBlankStage,
    ensureAutoInstalledOnBoot
  }
}
