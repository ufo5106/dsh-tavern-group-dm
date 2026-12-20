window.__ModuleLoader__.load({
  id: 'dsh-tavern-group-dm',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const Fragment = React.Fragment || 'div'

    let primitives = null
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch {
      primitives = null
    }
    const MarkdownText = primitives && primitives.MarkdownText ? primitives.MarkdownText : null

    const PLUGIN_ID = 'dsh-tavern-group-dm'
    const STYLE_ID = 'dsh-group-dm-style'
    const RIPPLE_STAGE_ID = 'dsh-group-dm-ripple-stage'
    const TOKEN_LIMIT = 25000
    const PREF_LOCALE_KEY = 'dsh-group-dm:locale'
    const PREF_STYLE_KEY = 'dsh-group-dm:ui-style'

    const CHAR_PALETTE = [
      '#c8734f',
      '#4f8eb8',
      '#7f6ec9',
      '#3c9472',
      '#b88134',
      '#b85d7c',
      '#4f7ea8',
      '#6c8a47'
    ]

    function readPref(key, fallback) {
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
          const v = localStorage.getItem(key)
          return v || fallback
        }
      } catch {}
      return fallback
    }

    function writePref(key, value) {
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
          localStorage.setItem(key, String(value))
        }
      } catch {}
    }

    function createPrefStore() {
      let uiStyle = readPref(PREF_STYLE_KEY, 'warm')
      if (!['warm', 'glass', 'director'].includes(uiStyle)) uiStyle = 'warm'
      let locale = readPref(PREF_LOCALE_KEY, 'zh-TW')
      if (!['zh-TW', 'zh-CN'].includes(locale)) locale = 'zh-TW'
      const listeners = new Set()
      const emit = () => {
        for (const fn of listeners) {
          try { fn() } catch {}
        }
      }
      return {
        getStyle: () => uiStyle,
        setStyle(next) {
          if (!['warm', 'glass', 'director'].includes(next) || next === uiStyle) return
          uiStyle = next
          writePref(PREF_STYLE_KEY, next)
          emit()
        },
        getLocale: () => locale,
        setLocale(next) {
          if (!['zh-TW', 'zh-CN'].includes(next) || next === locale) return
          locale = next
          writePref(PREF_LOCALE_KEY, next)
          emit()
        },
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        }
      }
    }

    const I18N = {
      'zh-TW': {
        panelTitle: '群聊劇場',
        overlayTitle: '🎭 群聊劇場 · 控制面板',
        closeBtn: '關閉 ✕',
        openGameHint: '請先打開一局遊戲',
        loadingState: '正在載入群聊劇場狀態…',
        enabled: '已啟用',
        disabled: '未啟用',
        enableLabel: '啟用群聊劇場',
        enabledToast: '已啟用群聊劇場',
        disabledToast: '已關閉群聊劇場',
        presentSummary: (p, t) => `在場 ${p} / 共 ${t} 人`,
        outputMode: '輸出模式',
        modeFused: '融合正文',
        modeBubbles: '原聲氣泡',
        antiSpoiler: '防劇透鎖',
        antiSpoilerDesc: '模糊隱藏角色內心戲、私密筆記與幕後線索（可點擊偷看）',
        blankStageBadge: '✨ 空白 DM 舞台已就緒・零底座干擾',
        baseCardWarning: name => `⚠️ 偵測到單人卡底座「${name || '目前底座'}」：底座人設可能影響 DM，建議大亂鬥改用「空白 DM 舞台卡」或開啟下方忽略覆寫。`,
        ignoreBasePersona: '忽略底座單角設定',
        ignoreBaseHint: '開啟後 DM 會將底座卡僅視為背景參考，人物聲音全權交給子代理。',
        liveRunning: '✨ 角色子代理正在並行演繹…',
        liveDone: '✅ 本輪角色推演已完成',
        liveCount: n => `${n} 位角色`,
        liveThinking: '思考中…',
        liveFailed: '失敗',
        liveOk: '已完成',
        quickStripTitle: '快速點名在場（點擊頭像切換）',
        tabCast: n => `陣容 (${n})`,
        tabOffscreen: n => `幕後 (${n})`,
        tabSettings: '設定',
        presentSection: n => `● 在場角色 (${n})`,
        offscreenSection: n => `○ 離場角色 (${n})`,
        addFromLibrary: '＋ 從人物卡庫拉人',
        collapseLibrary: '收起人物卡庫',
        searchCardPlaceholder: '搜尋人物卡名稱…',
        refresh: '刷新',
        loading: '載入中…',
        readingCards: '正在讀取人物卡庫…',
        noMatchingCards: '沒有符合條件的人物卡',
        baseCardPill: '底座卡',
        alreadyInGroup: '已入群',
        pullIntoGroup: '拉入群',
        addedToast: name => `已將 ${name} 拉入群聊`,
        noCharacters: '尚未加入任何角色。點擊「＋ 從人物卡庫拉人」選擇角色。',
        present: '在場',
        offscreen: '離場',
        details: '詳情',
        collapse: '收起',
        needsRebuild: '需重置會話',
        wantsToLeave: '想離場',
        hasWantsToLeave: '有離場傾向',
        charModelLabel: '專屬模型',
        followGroupDefault: '跟隨群聊預設',
        briefLabel: '場景定位簡述 (brief)',
        briefHint: '失焦自動儲存或點右側按鈕',
        saveBrief: '儲存簡述',
        agendaTitle: '暗線目標 / 離場日程 (Agenda)',
        enableAgenda: '啟用暗線目標',
        agendaPlaceholder: '輸入角色目前幕後目標（例：調查地下室密道）',
        progressLabel: '當前進度',
        maxLabel: '目標上限',
        agendaHint: '供離場幕後推演引擎追蹤使用',
        saveAgenda: '儲存目標',
        privateNotesCount: n => `私密筆記 (${n})`,
        compactedBadge: '已壓縮摘要',
        noPrivateNotes: '暫無私密筆記',
        roundLabel: n => `第 ${n} 輪`,
        notePrefix: '筆記',
        peek: '偷看',
        hide: '遮蔽',
        contextUsage: '上下文用量',
        rebuildSession: '重置記憶會話',
        rebuildToast: name => `已標記重置 ${name} 的記憶會話`,
        removeFromGroup: '移出群聊',
        confirmRemove: '確認移出',
        cancel: '取消',
        removedToast: name => `已將 ${name} 移出群聊`,
        offscreenTitle: '離場角色幕後推演',
        offscreenDesc: '離場角色依設定間隔在背景推演暗線，達門檻後自然拋出切入線索給 DM。',
        enableOffscreen: '啟用離場角色幕後推演',
        intervalTurns: '推演間隔（輪）',
        maxOffscreenActors: '單次最多推演人數',
        pendingHooksLabel: n => `待切入幕後線索 (${n})`,
        triggerNow: '立即推進一次場外暗箱',
        triggeringNow: '幕後推演中…',
        clearAllHooks: '清空全部',
        clearedHooksToast: '已清空全部待切入線索',
        dismissHook: '忽略',
        dismissedHookToast: '已忽略該條幕後線索',
        noPendingHooks: '暫無待切入的幕後事件線索',
        offscreenSkippedFallback: '目前暫無可推演的離場暗線',
        offscreenDoneNotice: (n, hCount) => `已完成幕後推演：${n} 位離場角色行動，新增 ${hCount} 條線索`,
        offscreenDoneSimple: '已完成一輪幕後推演',
        offscreenPhase2Missing: '幕後推演功能未啟用或宿主未載入',
        clearHooksPhase2Missing: '清空線索介面未啟用或宿主未載入',
        uiStyleTitle: '介面視覺風格',
        styleWarmName: '素紙劇本 · 溫潤紙卷',
        styleWarmDesc: '象牙紙紋與內凹陰影質感、細襯線標題與側邊角色識別色條',
        styleGlassName: '夜幕手札 · 極簡霧面',
        styleGlassDesc: '半透明磨砂玻璃層、高光描邊與柔和雙色大氣光暈',
        styleDirectorName: '場控監視器 · 導演指揮台',
        styleDirectorDesc: '幾何硬朗邊框、在場／離場清晰分區與視覺化進度方塊',
        globalThrottleTitle: '並發調度與全域設定',
        defaultActorModel: '預設角色子代理模型',
        followTavernBg: m => m ? `跟隨酒館後台模型 (${m})` : '跟隨酒館後台模型',
        maxWakePerTurn: '單輪最多喚醒人數',
        turnDrawerTitle: n => `🎭 本輪角色內心戲與草案（${n} 人）`,
        turnOffscreenTitle: n => `🌙 本輪場外暗箱推演記錄（${n} 條）`,
        turnOffscreenMasked: '防劇透鎖已開啟，場外動態已遮蔽',
        progressText: (a, b, m, done) => `進度 ${a}→${b}/${m}${done ? ' · 已完成' : ''}`,
        hookCuePrefix: '切入線索：',
        innerThoughtLabel: '內心獨白',
        actionDraftLabel: '行動與台詞草案',
        privateNoteDeltaLabel: '私密筆記增量',
        thoughtAndNoteSummary: '內心獨白與私密記錄',
        spoilerLockedHint: '防劇透鎖已開啟',
        noteLinePrefix: '筆記：',
        responseFailed: '回應失敗',
        noResponse: '未回應',
        fallbackCharName: '角色',
        offscreenDefaultName: '幕後事件',
        blankStageSectionTitle: '空白 DM 舞台卡',
        blankStageSectionDesc: '隨插件內建的零底座污染空白開局卡（含 3 個可切換開場）。首次啟用插件時會自動安裝，也可於此手動補裝、還原或下載匯入。',
        blankStageStatusInstalled: '卡庫已就緒',
        blankStageStatusMissing: '尚未在卡庫中',
        installBlankStageBtn: '一鍵安裝空白舞台卡',
        restoreBlankStageBtn: '還原／更新空白舞台卡',
        installingBlankStage: '處理中…',
        downloadBlankStageBtn: '下載標準 V2 JSON',
        blankStageInstalledToast: '空白 DM 舞台卡已安裝至人物卡庫',
        blankStageRestoredToast: '空白 DM 舞台卡已還原／更新',
        blankStageAlreadyToast: '空白 DM 舞台卡已存在於人物卡庫',
        blankStageFallbackNotice: '無法自動寫入卡庫，請點擊「下載標準 V2 JSON」後拖進酒館匯入',
        turnViewMismatchHint: '正文樣式未選「群聊劇場」，請於上方切換以顯示氣泡',
        extractBaseCardBtn: '✨ 掃描剝離本卡角色',
        extractFromCardBtn: '✨ 從多角卡剝離',
        extractCardItemBtn: '剝離多角',
        extractedCountPill: n => `已剝離 ${n} 人`,
        extractDrawerTitle: name => `✨ 多角剝離預覽 · ${name || '未命名卡片'}`,
        extractLoadingHint: '正在以模型解析多角卡並切分專屬世界書…',
        extractCacheHit: '快取命中',
        extractFreshScan: '最新解析',
        extractRescanBtn: '重新掃描',
        extractFilteredHint: (total, filtered) => `世界書共 ${total} 條，已自動過濾 ${filtered} 條系統／狀態欄條目`,
        extractSharedWorldLabel: '共通世界觀摘要（全體可見）',
        extractSelectAll: '全選未入群',
        extractClearSelection: '取消全選',
        extractLoreCountPill: n => `專屬設定 ${n} 條`,
        extractConfirmBtn: n => `一鍵加入群聊（已選 ${n} 位）`,
        extractEmptySelection: '請先勾選至少 1 位要加入的角色',
        extractPickCardHint: '請在下方人物卡庫點擊任一張卡片旁的「剝離多角」開始掃描',
        extractedAddedToast: (cardName, n) => `已從「${cardName || '多角卡'}」剝離並加入 ${n} 位角色`,
        extractedSkippedHint: n => `（略過 ${n} 位已入群角色）`,
        extractedBadge: '剝離',
        avatarUrlLabel: '自訂頭像連結（可選，留空自動顯示首字色塊）',
        avatarUrlPlaceholder: '貼上圖片網址或站內路徑…',
        saveAvatar: '儲存頭像',
        extractNameLabel: '角色名稱',
        extractBriefPlaceholder: '一句話定位簡述'
      },
      'zh-CN': {
        panelTitle: '群聊剧场',
        overlayTitle: '🎭 群聊剧场 · 控制面板',
        closeBtn: '关闭 ✕',
        openGameHint: '请先打开一局游戏',
        loadingState: '正在加载群聊剧场状态…',
        enabled: '已启用',
        disabled: '未启用',
        enableLabel: '启用群聊剧场',
        enabledToast: '已启用群聊剧场',
        disabledToast: '已关闭群聊剧场',
        presentSummary: (p, t) => `在场 ${p} / 共 ${t} 人`,
        outputMode: '输出模式',
        modeFused: '融合正文',
        modeBubbles: '原声气泡',
        antiSpoiler: '防剧透锁',
        antiSpoilerDesc: '模糊隐藏角色内心戏、私密笔记与幕后线索（可点击偷看）',
        blankStageBadge: '✨ 空白 DM 舞台已就绪・零底座干扰',
        baseCardWarning: name => `⚠️ 检测到单人卡底座「${name || '当前底座'}」：底座人设可能影响 DM，建议大乱斗改用「空白 DM 舞台卡」或开启下方忽略覆写。`,
        ignoreBasePersona: '忽略底座单角设定',
        ignoreBaseHint: '开启后 DM 会将底座卡仅视为背景参考，人物声音全权交给子代理。',
        liveRunning: '✨ 角色子代理正在并行演绎…',
        liveDone: '✅ 本轮角色推演已完成',
        liveCount: n => `${n} 位角色`,
        liveThinking: '思考中…',
        liveFailed: '失败',
        liveOk: '已完成',
        quickStripTitle: '快速点名在场（点击头像切换）',
        tabCast: n => `阵容 (${n})`,
        tabOffscreen: n => `幕后 (${n})`,
        tabSettings: '设置',
        presentSection: n => `● 在场角色 (${n})`,
        offscreenSection: n => `○ 离场角色 (${n})`,
        addFromLibrary: '＋ 从人物卡库拉人',
        collapseLibrary: '收起人物卡库',
        searchCardPlaceholder: '搜索人物卡名称…',
        refresh: '刷新',
        loading: '加载中…',
        readingCards: '正在读取人物卡库…',
        noMatchingCards: '没有匹配的人物卡',
        baseCardPill: '底座卡',
        alreadyInGroup: '已入群',
        pullIntoGroup: '拉入群',
        addedToast: name => `已将 ${name} 拉入群聊`,
        noCharacters: '尚未加入任何角色。点击「＋ 从人物卡库拉人」添加角色。',
        present: '在场',
        offscreen: '离场',
        details: '详情',
        collapse: '收起',
        needsRebuild: '需重置会话',
        wantsToLeave: '想离场',
        hasWantsToLeave: '有离场倾向',
        charModelLabel: '专属模型',
        followGroupDefault: '跟随群聊默认',
        briefLabel: '场景定位简述 (brief)',
        briefHint: '失焦自动保存或点右侧保存',
        saveBrief: '保存简述',
        agendaTitle: '暗线目标 / 离场日程 (Agenda)',
        enableAgenda: '启用暗线目标',
        agendaPlaceholder: '输入角色当前幕后目标（如：调查地下室密道）',
        progressLabel: '当前进度',
        maxLabel: '目标上限',
        agendaHint: '供幕后推演引擎追踪使用',
        saveAgenda: '保存目标',
        privateNotesCount: n => `私密笔记 (${n})`,
        compactedBadge: '已压缩摘要',
        noPrivateNotes: '暂无私密笔记',
        roundLabel: n => `第 ${n} 轮`,
        notePrefix: '笔记',
        peek: '偷看',
        hide: '遮蔽',
        contextUsage: '上下文用量',
        rebuildSession: '重置记忆会话',
        rebuildToast: name => `已标记重置 ${name} 的记忆会话`,
        removeFromGroup: '移出群聊',
        confirmRemove: '确认移出',
        cancel: '取消',
        removedToast: name => `已将 ${name} 移出群聊`,
        offscreenTitle: '离场角色幕后推演',
        offscreenDesc: '离场角色按独立日程在后台推进暗线，达门槛后自然抛出切入线索给 DM。',
        enableOffscreen: '启用离场角色幕后推演',
        intervalTurns: '推演间隔（轮）',
        maxOffscreenActors: '单次最多推演人数',
        pendingHooksLabel: n => `待切入幕后线索 (${n})`,
        triggerNow: '立即推进一次场外暗箱',
        triggeringNow: '幕后推演中…',
        clearAllHooks: '清空全部',
        clearedHooksToast: '已清空全部待切入线索',
        dismissHook: '忽略',
        dismissedHookToast: '已忽略该条幕后线索',
        noPendingHooks: '暂无待切入的幕后事件线索',
        offscreenSkippedFallback: '当前暂无可推演的离场暗线',
        offscreenDoneNotice: (n, hCount) => `已完成幕后推演：${n} 位离场角色行动，新增 ${hCount} 条线索`,
        offscreenDoneSimple: '已完成一轮幕后推演',
        offscreenPhase2Missing: '幕后推演功能未启用或宿主未加载',
        clearHooksPhase2Missing: '清空线索接口未启用或宿主未加载',
        uiStyleTitle: '界面视觉风格',
        styleWarmName: '素纸剧本 · 温润纸卷',
        styleWarmDesc: '象牙纸纹与内凹阴影质感、细衬线标题与侧边角色识别色条',
        styleGlassName: '夜幕手札 · 极简雾面',
        styleGlassDesc: '半透明磨砂玻璃层、高光描边与柔和双色大气光晕',
        styleDirectorName: '场控监视器 · 导演指挥台',
        styleDirectorDesc: '几何硬朗边框、在场／离场清晰分区与可视化进度方块',
        globalThrottleTitle: '并发调度与全局设置',
        defaultActorModel: '默认角色子代理模型',
        followTavernBg: m => m ? `跟随酒馆后台模型 (${m})` : '跟随酒馆后台模型',
        maxWakePerTurn: '单轮最多唤醒人数',
        turnDrawerTitle: n => `🎭 本轮角色内心戏与草案（${n} 人）`,
        turnOffscreenTitle: n => `🌙 本轮场外暗箱推演记录（${n} 条）`,
        turnOffscreenMasked: '防剧透锁已开启，场外动态已遮蔽',
        progressText: (a, b, m, done) => `进度 ${a}→${b}/${m}${done ? ' · 已完成' : ''}`,
        hookCuePrefix: '切入线索：',
        innerThoughtLabel: '内心独白',
        actionDraftLabel: '行动与台词草案',
        privateNoteDeltaLabel: '私密笔记增量',
        thoughtAndNoteSummary: '内心独白与私密记录',
        spoilerLockedHint: '防剧透锁已开启',
        noteLinePrefix: '笔记：',
        responseFailed: '响应失败',
        noResponse: '未回应',
        fallbackCharName: '角色',
        offscreenDefaultName: '幕后事件',
        blankStageSectionTitle: '空白 DM 舞台卡',
        blankStageSectionDesc: '随插件内置的零底座污染空白开局卡（含 3 个可切换开场）。首次启用插件时会自动安装，也可在此手动补装、还原或下载导入。',
        blankStageStatusInstalled: '卡库已就绪',
        blankStageStatusMissing: '尚未在卡库中',
        installBlankStageBtn: '一键安装空白舞台卡',
        restoreBlankStageBtn: '还原／更新空白舞台卡',
        installingBlankStage: '处理中…',
        downloadBlankStageBtn: '下载标准 V2 JSON',
        blankStageInstalledToast: '空白 DM 舞台卡已安装至人物卡库',
        blankStageRestoredToast: '空白 DM 舞台卡已还原／更新',
        blankStageAlreadyToast: '空白 DM 舞台卡已存在于人物卡库',
        blankStageFallbackNotice: '无法自动写入卡库，请点击「下载标准 V2 JSON」后拖进酒馆导入',
        turnViewMismatchHint: '正文样式未选「群聊剧场」，请在上方切换以显示气泡',
        extractBaseCardBtn: '✨ 扫描剥离本卡角色',
        extractFromCardBtn: '✨ 从多角卡剥离',
        extractCardItemBtn: '剥离多角',
        extractedCountPill: n => `已剥离 ${n} 人`,
        extractDrawerTitle: name => `✨ 多角剥离预览 · ${name || '未命名卡片'}`,
        extractLoadingHint: '正在以模型解析多角卡并切分专属世界书…',
        extractCacheHit: '缓存命中',
        extractFreshScan: '最新解析',
        extractRescanBtn: '重新扫描',
        extractFilteredHint: (total, filtered) => `世界书共 ${total} 条，已自动过滤 ${filtered} 条系统／状态栏条目`,
        extractSharedWorldLabel: '共通世界观摘要（全体可见）',
        extractSelectAll: '全选未入群',
        extractClearSelection: '取消全选',
        extractLoreCountPill: n => `专属设定 ${n} 条`,
        extractConfirmBtn: n => `一键加入群聊（已选 ${n} 位）`,
        extractEmptySelection: '请先勾选至少 1 位要加入的角色',
        extractPickCardHint: '请在下方人物卡库点击任意卡片旁的「剥离多角」开始扫描',
        extractedAddedToast: (cardName, n) => `已从「${cardName || '多角卡'}」剥离并加入 ${n} 位角色`,
        extractedSkippedHint: n => `（跳过 ${n} 位已入群角色）`,
        extractedBadge: '剥离',
        avatarUrlLabel: '自定义头像链接（可选，留空自动显示首字色块）',
        avatarUrlPlaceholder: '粘贴图片网址或站内路径…',
        saveAvatar: '保存头像',
        extractNameLabel: '角色名称',
        extractBriefPlaceholder: '一句话定位简述'
      }
    }

    const CSS_TEXT = `
      .gdm-root, .gdm-turn, .gdm-status, .gdm-overlay-dialog, .gdm-ripple-stage {
        --gdm-accent: var(--dsh-tavern-accent, #9a5620);
        --gdm-accent-ink: #fffaf2;
        --gdm-signal: #387259;
        --gdm-surface: var(--dsh-tavern-accent-surface, var(--dsw-specific-input-major, #f5efe4));
        --gdm-card: var(--dsh-tavern-accent-cream, #ece4d4);
        --gdm-soft: var(--dsh-tavern-accent-soft, rgba(154, 86, 32, 0.11));
        --gdm-ink: var(--dsh-tavern-accent-ink, var(--dsw-alias-label-primary, #2a2219));
        --gdm-muted: var(--dsh-tavern-accent-muted, var(--dsw-alias-label-secondary, #665a4c));
        --gdm-border: var(--dsh-tavern-accent-hairline, rgba(42, 34, 25, 0.13));
        --gdm-border-strong: var(--dsh-tavern-accent-border, rgba(154, 86, 32, 0.45));
        --gdm-error: var(--dsh-tavern-accent-error, #c54f4f);
        --gdm-ok: #2e7d5b;
        --gdm-warn: #b46924;
        --gdm-bubble-bg: #faf6ee;
        --gdm-radius: 14px;
        --gdm-shadow: 6px 10px 22px rgba(128, 114, 93, 0.18), -4px -4px 12px rgba(255, 253, 248, 0.85);
        --gdm-shadow-recess: inset 2px 2px 5px rgba(128, 114, 93, 0.18), inset -2px -2px 5px rgba(255, 252, 247, 0.78);
        --gdm-ease-snap: cubic-bezier(0.16, 1, 0.3, 1);
        --gdm-ease-fluid: cubic-bezier(0.22, 1, 0.36, 1);
        --gdm-ease-silk: cubic-bezier(0.19, 1, 0.22, 1);
        --gdm-ease-spring: cubic-bezier(0.34, 1.32, 0.64, 1);
        color: var(--gdm-ink);
        font-size: 13px;
        line-height: 1.55;
      }
      body[data-ds-dark-theme] .gdm-root,
      body[data-ds-dark-theme] .gdm-turn,
      body[data-ds-dark-theme] .gdm-status,
      body[data-ds-dark-theme] .gdm-overlay-dialog,
      body[data-ds-dark-theme] .gdm-ripple-stage {
        --gdm-surface: var(--dsh-tavern-accent-surface, var(--dsw-specific-input-major, #211c18));
        --gdm-card: #191512;
        --gdm-soft: var(--dsh-tavern-accent-soft, rgba(214, 146, 86, 0.14));
        --gdm-ink: var(--dsh-tavern-accent-ink, var(--dsw-alias-label-primary, #f2ebe0));
        --gdm-muted: var(--dsh-tavern-accent-muted, var(--dsw-alias-label-secondary, #b0a392));
        --gdm-border: var(--dsh-tavern-accent-hairline, rgba(242, 235, 224, 0.11));
        --gdm-border-strong: var(--dsh-tavern-accent-border, rgba(214, 146, 86, 0.52));
        --gdm-accent: #d69256;
        --gdm-accent-ink: #1a130c;
        --gdm-signal: #74a48b;
        --gdm-ok: #5bbd92;
        --gdm-warn: #e09a4b;
        --gdm-bubble-bg: #1f1a16;
        --gdm-shadow: 8px 12px 24px rgba(6, 5, 4, 0.5), -3px -3px 10px rgba(64, 54, 45, 0.16);
        --gdm-shadow-recess: inset 2px 3px 6px rgba(6, 5, 4, 0.58), inset -2px -2px 5px rgba(58, 49, 41, 0.14);
      }

      /* Style 1: 素紙劇本 · 溫潤紙卷 (Tactile Manuscript) */
      [data-gdm-style="warm"] {
        --gdm-radius: 14px;
      }
      [data-gdm-style="warm"] .gdm-title,
      [data-gdm-style="warm"] .gdm-serif,
      [data-gdm-style="warm"] .gdm-bubble-text,
      [data-gdm-style="warm"] .gdm-narration {
        font-family: "Noto Serif TC", "Noto Serif SC", "Songti TC", Georgia, serif;
        letter-spacing: 0.015em;
      }

      /* Style 2: 夜幕手札 · 極簡霧面 (Liquid Glass Nocturne) */
      [data-gdm-style="glass"] {
        --gdm-accent: #ae6024;
        --gdm-accent-ink: #ffffff;
        --gdm-signal: #23748c;
        --gdm-surface: rgba(255, 255, 255, 0.82);
        --gdm-card: rgba(226, 232, 240, 0.55);
        --gdm-soft: rgba(174, 96, 36, 0.11);
        --gdm-ink: #181e29;
        --gdm-muted: #525d70;
        --gdm-border: rgba(15, 23, 42, 0.10);
        --gdm-border-strong: rgba(174, 96, 36, 0.48);
        --gdm-bubble-bg: rgba(255, 255, 255, 0.90);
        --gdm-radius: 14px;
        --gdm-shadow: 0 18px 36px -22px rgba(15, 23, 42, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.95);
        --gdm-shadow-recess: inset 0 1px 3px rgba(15, 23, 42, 0.12);
      }
      body[data-ds-dark-theme] [data-gdm-style="glass"] {
        --gdm-accent: #dea062;
        --gdm-accent-ink: #17120c;
        --gdm-signal: #65b8cc;
        --gdm-surface: rgba(21, 24, 32, 0.78);
        --gdm-card: rgba(9, 11, 15, 0.56);
        --gdm-soft: rgba(222, 160, 98, 0.14);
        --gdm-ink: #f1ede4;
        --gdm-muted: #a4acb9;
        --gdm-border: rgba(255, 255, 255, 0.10);
        --gdm-border-strong: rgba(222, 160, 98, 0.54);
        --gdm-bubble-bg: rgba(18, 21, 28, 0.78);
        --gdm-shadow: 0 22px 48px -24px rgba(0, 0, 0, 0.76), inset 0 1px 0 rgba(255, 255, 255, 0.12);
        --gdm-shadow-recess: inset 0 1px 3px rgba(0, 0, 0, 0.42);
      }
      [data-gdm-style="glass"] .gdm-card,
      [data-gdm-style="glass"] .gdm-bubble,
      .gdm-overlay-dialog[data-gdm-style="glass"] {
        backdrop-filter: blur(16px) saturate(145%);
        -webkit-backdrop-filter: blur(16px) saturate(145%);
      }

      /* Style 3: 場控監視器 · 導演指揮台 (Studio Monitor) */
      [data-gdm-style="director"] {
        --gdm-accent: #d06024;
        --gdm-accent-ink: #ffffff;
        --gdm-signal: #1f7f67;
        --gdm-surface: #fffdf7;
        --gdm-card: #ece7da;
        --gdm-soft: rgba(208, 96, 36, 0.11);
        --gdm-ink: #16181d;
        --gdm-muted: #525966;
        --gdm-border: #1c1f26;
        --gdm-border-strong: #d06024;
        --gdm-bubble-bg: #ffffff;
        --gdm-radius: 8px;
        --gdm-shadow: 3px 3px 0 #1c1f26;
        --gdm-shadow-recess: inset 0 0 0 1px rgba(28, 31, 38, 0.22);
      }
      body[data-ds-dark-theme] [data-gdm-style="director"] {
        --gdm-accent: #ebb244;
        --gdm-accent-ink: #121316;
        --gdm-signal: #4cc2a1;
        --gdm-surface: #16191f;
        --gdm-card: #0b0d10;
        --gdm-soft: rgba(235, 178, 68, 0.14);
        --gdm-ink: #f5f6f8;
        --gdm-muted: #9fa8b7;
        --gdm-border: #2d333f;
        --gdm-border-strong: #ebb244;
        --gdm-bubble-bg: #14171c;
        --gdm-shadow: 3px 3px 0 #07080a;
        --gdm-shadow-recess: inset 0 0 0 1px #272c36;
      }
      [data-gdm-style="director"] .gdm-card,
      [data-gdm-style="director"] .gdm-bubble {
        border-width: 1.5px;
      }

      .gdm-root *, .gdm-turn *, .gdm-status *, .gdm-overlay-dialog * { box-sizing: border-box; }
      .gdm-root {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px;
        height: 100%;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        transition: color 440ms var(--gdm-ease-silk);
      }
      .gdm-root > :not(.gdm-bg-stage):not(.gdm-theme-wash) {
        position: relative;
        z-index: 1;
      }

      /* Multi-layer Atmospheric Gradient Crossfade & Living SVG Orbital Linework */
      .gdm-bg-stage {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 0;
        overflow: hidden;
      }
      .gdm-atmos {
        position: absolute;
        inset: -8%;
        pointer-events: none;
        will-change: transform;
        animation: gdmAtmosDrift 16s ease-in-out infinite alternate;
      }
      @keyframes gdmAtmosDrift {
        0% { transform: translate3d(-1.5%, -1%, 0) scale(1); }
        100% { transform: translate3d(1.5%, 1.5%, 0) scale(1.04); }
      }
      .gdm-atmos-layer {
        position: absolute;
        inset: 0;
        opacity: 0;
        transition: opacity 720ms var(--gdm-ease-silk);
      }
      .gdm-atmos-warm {
        background:
          radial-gradient(52% 42% at 12% 20%, rgba(214, 146, 86, 0.14), transparent 72%),
          radial-gradient(48% 44% at 88% 82%, rgba(116, 164, 139, 0.11), transparent 72%);
      }
      .gdm-atmos-glass {
        background:
          radial-gradient(54% 46% at 14% 16%, rgba(222, 160, 98, 0.18), transparent 72%),
          radial-gradient(48% 48% at 86% 24%, rgba(101, 184, 204, 0.15), transparent 72%);
      }
      .gdm-atmos-director {
        background:
          radial-gradient(50% 42% at 16% 18%, rgba(235, 178, 68, 0.13), transparent 72%),
          radial-gradient(46% 44% at 88% 72%, rgba(76, 194, 161, 0.11), transparent 72%);
      }
      [data-gdm-style="warm"] .gdm-atmos-warm,
      [data-gdm-style="glass"] .gdm-atmos-glass,
      [data-gdm-style="director"] .gdm-atmos-director {
        opacity: 1;
      }

      .gdm-ornament-layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        opacity: 0;
        transition: opacity 560ms var(--gdm-ease-silk);
      }
      [data-gdm-style="warm"] .gdm-ornament-warm { opacity: 0.24; }
      [data-gdm-style="glass"] .gdm-ornament-glass { opacity: 0.28; }
      [data-gdm-style="director"] .gdm-ornament-director { opacity: 0.25; }

      @keyframes gdmOrbitSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @keyframes gdmOrbitSpinRev {
        from { transform: rotate(360deg); }
        to { transform: rotate(0deg); }
      }
      @keyframes gdmSilkFlow {
        from { stroke-dashoffset: 0; }
        to { stroke-dashoffset: -120; }
      }
      @keyframes gdmNodePulse {
        0%, 100% { transform: scale(1); opacity: 0.42; }
        50% { transform: scale(1.28); opacity: 0.85; }
      }
      .gdm-orbit-spin {
        transform-box: fill-box;
        transform-origin: center;
        animation: gdmOrbitSpin 62s linear infinite;
      }
      .gdm-orbit-spin-rev {
        transform-box: fill-box;
        transform-origin: center;
        animation: gdmOrbitSpinRev 78s linear infinite;
      }
      .gdm-silk-flow {
        stroke-dasharray: 10 8;
        animation: gdmSilkFlow 7s linear infinite;
      }
      .gdm-node-halo {
        transform-box: fill-box;
        transform-origin: center;
        animation: gdmNodePulse 4.2s ease-in-out infinite;
      }

      .gdm-theme-wash {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 25;
        opacity: 0;
        background: linear-gradient(
          115deg,
          transparent 10%,
          color-mix(in srgb, var(--gdm-accent) 18%, transparent) 42%,
          color-mix(in srgb, var(--gdm-signal) 16%, transparent) 62%,
          transparent 90%
        );
      }
      @keyframes gdmThemeSweep {
        0% { opacity: 0; transform: translate3d(-35%, 0, 0); }
        35% { opacity: 0.85; }
        100% { opacity: 0; transform: translate3d(35%, 0, 0); }
      }
      .gdm-theme-wash.is-sweeping {
        animation: gdmThemeSweep 760ms var(--gdm-ease-silk) forwards;
      }

      .gdm-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px;
        border: 1px solid var(--gdm-border);
        border-radius: var(--gdm-radius);
        background: var(--gdm-surface);
        box-shadow: var(--gdm-shadow);
        transition: background-color 560ms var(--gdm-ease-silk), border-color 480ms var(--gdm-ease-silk), box-shadow 560ms var(--gdm-ease-silk);
      }
      .gdm-spotlight-band {
        --gdm-lx: 50%;
        --gdm-ly: 50%;
        position: relative;
        isolation: isolate;
        overflow: hidden;
      }
      .gdm-spotlight-band::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        pointer-events: none;
        opacity: 0;
        background: radial-gradient(
          260px circle at var(--gdm-lx) var(--gdm-ly),
          color-mix(in srgb, var(--gdm-accent) 17%, transparent),
          color-mix(in srgb, var(--gdm-signal) 9%, transparent) 46%,
          transparent 74%
        );
        transition: opacity 380ms var(--gdm-ease-silk);
      }
      .gdm-spotlight-band:hover::before { opacity: 1; }

      .gdm-subcard {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        border: 1px solid var(--gdm-border);
        border-radius: calc(var(--gdm-radius) - 2px);
        background: var(--gdm-card);
        box-shadow: var(--gdm-shadow-recess);
        transition: background-color 480ms var(--gdm-ease-silk), border-color 420ms var(--gdm-ease-silk);
      }
      .gdm-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .gdm-row-start {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex-wrap: wrap;
      }
      .gdm-title {
        margin: 0;
        font-size: 15px;
        font-weight: 700;
        color: var(--gdm-ink);
      }
      .gdm-brand-seal {
        width: 26px;
        height: 26px;
        border-radius: 7px;
        background: linear-gradient(135deg, var(--gdm-accent), color-mix(in srgb, var(--gdm-accent) 72%, var(--gdm-signal)));
        color: var(--gdm-accent-ink);
        display: inline-grid;
        place-items: center;
        flex: none;
      }
      .gdm-section-title {
        margin: 0;
        font-size: 12.5px;
        font-weight: 700;
        color: var(--gdm-ink);
      }
      .gdm-muted {
        font-size: 12px;
        color: var(--gdm-muted);
      }
      .gdm-seg {
        display: inline-grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 2px;
        padding: 3px;
        border-radius: 10px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        box-shadow: var(--gdm-shadow-recess);
      }
      .gdm-tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 4px;
        padding: 4px;
        border-radius: var(--gdm-radius);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        box-shadow: var(--gdm-shadow-recess);
      }
      .gdm-seg-btn, .gdm-tab-btn {
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: var(--gdm-muted);
        padding: 5px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 360ms var(--gdm-ease-silk), color 320ms var(--gdm-ease-silk), border-color 320ms var(--gdm-ease-silk), transform 300ms var(--gdm-ease-spring);
      }
      .gdm-seg-btn:active:not(:disabled), .gdm-tab-btn:active:not(:disabled) {
        transform: scale(0.96);
      }
      @keyframes gdmSegPop {
        0% { transform: scale(0.92); background-position: 100% 50%; }
        100% { transform: scale(1); background-position: 0% 50%; }
      }
      .gdm-seg-btn.is-active, .gdm-tab-btn.is-active {
        background: linear-gradient(125deg, var(--gdm-accent), color-mix(in srgb, var(--gdm-accent) 76%, var(--gdm-signal)));
        background-size: 180% 100%;
        border-color: transparent;
        color: var(--gdm-accent-ink);
        box-shadow: 0 3px 10px -4px rgba(0, 0, 0, 0.35);
        animation: gdmSegPop 380ms var(--gdm-ease-spring);
      }
      .gdm-switch {
        position: relative;
        width: 40px;
        height: 22px;
        border-radius: 999px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        cursor: pointer;
        padding: 0;
        flex: none;
        transition: background-color 320ms var(--gdm-ease-silk), border-color 320ms var(--gdm-ease-silk);
      }
      .gdm-switch::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--gdm-muted);
        transition: transform 320ms var(--gdm-ease-spring), background-color 280ms var(--gdm-ease-silk);
      }
      .gdm-switch.is-on {
        background: linear-gradient(90deg, var(--gdm-soft), color-mix(in srgb, var(--gdm-signal) 22%, transparent));
        border-color: var(--gdm-border-strong);
      }
      .gdm-switch.is-on::after {
        transform: translateX(18px);
        background: var(--gdm-accent);
      }

      /* Fixed Overlay Gradient Click Ripple */
      .gdm-ripple-stage {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 9999;
        overflow: hidden;
      }
      .gdm-ripple-clip {
        position: fixed;
        overflow: hidden;
        pointer-events: none;
      }
      .gdm-ripple-dot {
        position: absolute;
        border-radius: 50%;
        background: radial-gradient(
          circle,
          color-mix(in srgb, var(--gdm-accent) 52%, currentColor) 0%,
          color-mix(in srgb, var(--gdm-signal) 32%, currentColor) 46%,
          transparent 72%
        );
        transform: scale(0);
        pointer-events: none;
        animation: gdmRippleExpand 760ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes gdmRippleExpand {
        0% { transform: scale(0); opacity: 0.44; }
        45% { opacity: 0.26; }
        100% { transform: scale(4.4); opacity: 0; }
      }

      .gdm-btn {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 5px 11px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        color: var(--gdm-ink);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: transform 340ms var(--gdm-ease-spring), border-color 280ms var(--gdm-ease-fluid), background-color 360ms var(--gdm-ease-silk), background-position 560ms var(--gdm-ease-silk), color 320ms var(--gdm-ease-silk), box-shadow 360ms var(--gdm-ease-fluid);
      }
      .gdm-btn::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        border-radius: inherit;
        pointer-events: none;
        opacity: 0;
        background: linear-gradient(125deg, color-mix(in srgb, var(--gdm-accent) 16%, transparent), color-mix(in srgb, var(--gdm-signal) 13%, transparent));
        transition: opacity 380ms var(--gdm-ease-silk);
      }
      .gdm-btn:hover:not(:disabled) {
        border-color: var(--gdm-border-strong);
        transform: translateY(-1.5px);
      }
      .gdm-btn:hover:not(:disabled)::before,
      .gdm-btn:active:not(:disabled)::before {
        opacity: 1;
      }
      .gdm-btn:active:not(:disabled) {
        transform: translateY(1px) scale(0.96);
      }
      .gdm-btn:disabled {
        opacity: 0.48;
        cursor: not-allowed;
      }
      .gdm-btn.is-primary {
        background-color: var(--gdm-accent);
        background-image: linear-gradient(120deg, var(--gdm-accent) 0%, color-mix(in srgb, var(--gdm-accent) 72%, var(--gdm-signal)) 50%, var(--gdm-accent) 100%);
        background-size: 220% 100%;
        background-position: 0% 50%;
        border-color: transparent;
        color: var(--gdm-accent-ink);
      }
      .gdm-btn.is-primary::before {
        display: none;
      }
      .gdm-btn.is-primary::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(110deg, transparent 22%, rgba(255, 255, 255, 0.30) 50%, transparent 78%);
        transform: translateX(-135%);
        transition: transform 680ms var(--gdm-ease-silk);
      }
      .gdm-btn.is-primary:hover:not(:disabled) {
        background-position: 100% 50%;
      }
      .gdm-btn.is-primary:hover:not(:disabled)::after {
        transform: translateX(135%);
      }
      .gdm-btn.is-danger {
        color: var(--gdm-error);
        border-color: rgba(197, 79, 79, 0.35);
      }
      .gdm-btn.is-sm {
        padding: 3px 8px;
        font-size: 11.5px;
      }
      .gdm-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 999px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        color: var(--gdm-muted);
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
      }
      .gdm-pill.is-accent {
        background: var(--gdm-soft);
        border-color: var(--gdm-border-strong);
        color: var(--gdm-accent);
      }
      .gdm-pill.is-ok {
        color: var(--gdm-ok);
        border-color: rgba(47, 143, 102, 0.4);
      }
      .gdm-pill.is-warn {
        color: var(--gdm-warn);
        border-color: rgba(185, 119, 47, 0.4);
      }
      .gdm-pill.is-error {
        color: var(--gdm-error);
        border-color: rgba(197, 79, 79, 0.4);
      }
      .gdm-notice-blank {
        padding: 8px 10px;
        border-radius: calc(var(--gdm-radius) - 2px);
        border: 1px solid var(--gdm-border-strong);
        background: linear-gradient(90deg, var(--gdm-soft), color-mix(in srgb, var(--gdm-signal) 10%, transparent));
        color: var(--gdm-accent);
        font-size: 12px;
        font-weight: 600;
      }
      .gdm-notice-warn {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 9px 10px;
        border-radius: calc(var(--gdm-radius) - 2px);
        border: 1px solid rgba(185, 119, 47, 0.45);
        background: rgba(185, 119, 47, 0.11);
        font-size: 12px;
      }
      .gdm-quick-strip {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 9px 10px;
        border-radius: var(--gdm-radius);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        box-shadow: var(--gdm-shadow);
        transition: background-color 520ms var(--gdm-ease-silk), border-color 480ms var(--gdm-ease-silk);
      }
      .gdm-strip-chips {
        display: flex;
        flex-wrap: nowrap;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        overscroll-behavior-x: contain;
        scrollbar-width: thin;
        padding-bottom: 2px;
        gap: 6px;
      }
      .gdm-strip-chip {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        flex: 0 0 auto;
        scroll-snap-align: start;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px 3px 4px;
        border-radius: 999px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        color: var(--gdm-ink);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: opacity 320ms var(--gdm-ease-silk), border-color 280ms var(--gdm-ease-fluid), background-color 420ms var(--gdm-ease-silk), transform 340ms var(--gdm-ease-spring);
      }
      .gdm-strip-chip::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        border-radius: inherit;
        pointer-events: none;
        opacity: 0;
        background: linear-gradient(125deg, color-mix(in srgb, var(--gdm-accent) 16%, transparent), color-mix(in srgb, var(--gdm-signal) 13%, transparent));
        transition: opacity 380ms var(--gdm-ease-silk);
      }
      .gdm-strip-chip:hover:not(:disabled) {
        border-color: var(--gdm-border-strong);
        transform: translateY(-1.5px);
      }
      .gdm-strip-chip:hover:not(:disabled)::before,
      .gdm-strip-chip:active:not(:disabled)::before {
        opacity: 1;
      }
      .gdm-strip-chip:active:not(:disabled) {
        transform: translateY(1px) scale(0.96);
      }
      .gdm-strip-chip.is-off {
        opacity: 0.54;
        border-style: dashed;
      }
      .gdm-strip-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
      }
      .gdm-input, .gdm-select, .gdm-textarea {
        width: 100%;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        color: var(--gdm-ink);
        font-size: 12px;
        font-family: inherit;
        transition: border-color 280ms var(--gdm-ease-fluid), background-color 360ms var(--gdm-ease-silk);
      }
      .gdm-textarea {
        min-height: 60px;
        resize: vertical;
      }
      .gdm-avatar {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        object-fit: cover;
        flex: none;
        color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-weight: 700;
        font-size: 12px;
        border: 1px solid var(--gdm-border);
        overflow: hidden;
        transition: transform 280ms var(--gdm-ease-spring);
      }
      .gdm-char-item:hover .gdm-avatar {
        transform: scale(1.06);
      }
      .gdm-avatar.is-sm {
        width: 22px;
        height: 22px;
        font-size: 10.5px;
      }
      .gdm-avatar.is-lg {
        width: 36px;
        height: 36px;
        font-size: 13.5px;
      }
      .gdm-live-banner {
        position: relative;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 12px;
        border-radius: var(--gdm-radius);
        border: 1px solid var(--gdm-border-strong);
        background: var(--gdm-soft);
      }
      .gdm-live-banner.is-running::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(
          90deg,
          transparent,
          color-mix(in srgb, var(--gdm-accent) 16%, transparent),
          color-mix(in srgb, var(--gdm-signal) 14%, transparent),
          transparent
        );
        animation: gdmStripSweep 2.2s var(--gdm-ease-fluid) infinite;
      }
      @keyframes gdmStripSweep {
        from { transform: translateX(-100%); }
        to { transform: translateX(100%); }
      }
      .gdm-live-chips {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .gdm-live-chip {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 7px 9px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        animation: gdmRevealIn 380ms var(--gdm-ease-silk) var(--gdm-delay, 0ms) both;
      }
      @keyframes gdmRevealIn {
        from { opacity: 0; transform: translateY(8px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes gdmProseResolve {
        from { opacity: 0; filter: blur(4px); transform: translateY(10px); }
        to { opacity: 1; filter: blur(0); transform: translateY(0); }
      }
      .gdm-char-item {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 11px;
        border-radius: var(--gdm-radius);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
        transition: background-color 360ms var(--gdm-ease-silk), border-color 360ms var(--gdm-ease-silk), transform 340ms var(--gdm-ease-spring);
        animation: gdmRevealIn 420ms var(--gdm-ease-silk) var(--gdm-delay, 0ms) both;
      }
      .gdm-char-item::before,
      .gdm-bubble::before,
      .gdm-turn-actor-card::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        pointer-events: none;
        opacity: 0;
        background: linear-gradient(90deg, var(--gdm-soft) 0%, color-mix(in srgb, var(--gdm-signal) 10%, transparent) 52%, transparent 100%);
        transition: opacity 420ms var(--gdm-ease-silk);
      }
      .gdm-char-item:hover::before { opacity: 0.8; }
      .gdm-bubble:hover::before, .gdm-turn-actor-card:hover::before { opacity: 0.65; }
      .gdm-char-drawer {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding-top: 8px;
        border-top: 1px dashed var(--gdm-border);
      }
      .gdm-picker-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 220px;
        overflow-y: auto;
      }
      .gdm-picker-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        transition: border-color 280ms var(--gdm-ease-fluid), background-color 360ms var(--gdm-ease-silk);
      }
      .gdm-blocks {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      .gdm-block {
        width: 8px;
        height: 8px;
        border-radius: 2px;
        border: 1px solid var(--gdm-border);
        background: transparent;
        opacity: 0.45;
        transition: background-color 340ms var(--gdm-ease-silk), border-color 340ms var(--gdm-ease-silk), opacity 280ms ease;
      }
      .gdm-block.is-filled {
        background: linear-gradient(90deg, var(--gdm-accent), color-mix(in srgb, var(--gdm-accent) 65%, var(--gdm-signal)));
        border-color: var(--gdm-accent);
        opacity: 1;
      }
      .gdm-meter {
        height: 6px;
        width: 100%;
        border-radius: 999px;
        background: var(--gdm-border);
        overflow: hidden;
      }
      @keyframes gdmGradientDrift {
        0% { background-position: 0% 50%; }
        100% { background-position: 200% 50%; }
      }
      .gdm-meter-fill {
        height: 100%;
        background: linear-gradient(90deg, var(--gdm-accent), var(--gdm-signal), var(--gdm-accent));
        background-size: 200% 100%;
        border-radius: 999px;
        animation: gdmGradientDrift 6s linear infinite;
      }
      .gdm-spoiler-mask {
        filter: blur(5px);
        user-select: none;
        transition: filter 380ms var(--gdm-ease-silk);
      }
      .gdm-note-item {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 7px 9px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        font-size: 12px;
        animation: gdmRevealIn 400ms var(--gdm-ease-silk) var(--gdm-delay, 0ms) both;
      }
      .gdm-style-opt {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        text-align: left;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 9px 11px;
        border-radius: calc(var(--gdm-radius) - 2px);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        color: var(--gdm-ink);
        cursor: pointer;
        transition: border-color 320ms var(--gdm-ease-fluid), background-color 400ms var(--gdm-ease-silk), transform 340ms var(--gdm-ease-spring);
      }
      .gdm-style-opt::before {
        content: "";
        position: absolute;
        inset: 0;
        z-index: -1;
        border-radius: inherit;
        pointer-events: none;
        opacity: 0;
        background: linear-gradient(125deg, var(--gdm-soft), color-mix(in srgb, var(--gdm-signal) 12%, transparent));
        transition: opacity 380ms var(--gdm-ease-silk);
      }
      .gdm-style-opt:hover {
        border-color: var(--gdm-border-strong);
        transform: translateY(-1px);
      }
      .gdm-style-opt:hover::before,
      .gdm-style-opt.is-active::before {
        opacity: 1;
      }
      .gdm-style-opt.is-active {
        border-color: var(--gdm-border-strong);
      }
      .gdm-turn {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .gdm-turn-drawer {
        position: relative;
        overflow: hidden;
        margin-top: 8px;
        border: 1px solid var(--gdm-border);
        border-radius: var(--gdm-radius);
        background: var(--gdm-card);
        padding: 9px 11px;
        transition: background-color 420ms var(--gdm-ease-silk), border-color 420ms var(--gdm-ease-silk);
      }
      .gdm-turn-drawer::before {
        content: "";
        position: absolute;
        inset: 0 0 auto 0;
        height: 1.5px;
        pointer-events: none;
        background: linear-gradient(90deg, transparent, var(--gdm-accent), var(--gdm-signal), transparent);
      }
      .gdm-turn-drawer > summary {
        cursor: pointer;
        font-size: 12.5px;
        font-weight: 650;
        color: var(--gdm-accent);
      }
      .gdm-turn-actors {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-top: 8px;
      }
      .gdm-turn-actor-card {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 9px 11px;
        border-radius: calc(var(--gdm-radius) - 2px);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        transition: background-color 360ms var(--gdm-ease-silk), border-color 360ms var(--gdm-ease-silk);
      }
      .gdm-bubble {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: flex;
        gap: 11px;
        align-items: flex-start;
        padding: 11px 13px;
        border-radius: var(--gdm-radius);
        border: 1px solid var(--gdm-border);
        background: var(--gdm-bubble-bg);
        transition: background-color 480ms var(--gdm-ease-silk), border-color 420ms var(--gdm-ease-silk), box-shadow 480ms var(--gdm-ease-silk);
        animation: gdmProseResolve 620ms var(--gdm-ease-silk) var(--gdm-delay, 0ms) both;
      }
      .gdm-bubble-body {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .gdm-bubble-text {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .gdm-narration {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        line-height: 1.68;
      }
      [data-gdm-style="warm"] .gdm-narration {
        color: var(--gdm-muted);
        border-left: 2px solid var(--gdm-border-strong);
        padding-left: 10px;
      }
      .gdm-toast {
        padding: 7px 10px;
        border-radius: 8px;
        font-size: 12px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-soft);
        animation: gdmRevealIn 320ms var(--gdm-ease-silk) both;
      }
      .gdm-toast.is-error {
        border-color: rgba(197, 79, 79, 0.45);
        background: rgba(197, 79, 79, 0.12);
        color: var(--gdm-error);
      }
      .gdm-status {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-card);
      }
      .gdm-field-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .gdm-label {
        display: flex;
        flex-direction: column;
        gap: 3px;
        font-size: 11.5px;
        color: var(--gdm-muted);
      }
      @keyframes gdmModalIn {
        from { opacity: 0; transform: scale(0.975) translateY(12px); }
        to { opacity: 1; transform: scale(1) translateY(0); }
      }
      .gdm-overlay-dialog {
        position: relative;
        width: min(680px, 94vw);
        max-height: 86vh;
        display: flex;
        flex-direction: column;
        border-radius: 14px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        color: var(--gdm-ink);
        box-shadow: 0 24px 58px rgba(0, 0, 0, 0.35);
        overflow: hidden;
        animation: gdmModalIn 360ms var(--gdm-ease-silk) both;
        transition: background-color 520ms var(--gdm-ease-silk), border-color 480ms var(--gdm-ease-silk);
      }
      .gdm-overlay-dialog::before {
        content: "";
        position: absolute;
        inset: 0 0 auto 0;
        height: 1.5px;
        pointer-events: none;
        background: linear-gradient(90deg, transparent, var(--gdm-accent), var(--gdm-signal), transparent);
        z-index: 2;
      }
      .gdm-overlay-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 12px 14px;
        border-bottom: 1px solid var(--gdm-border);
      }
      .gdm-overlay-body {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
      }
      .gdm-extract-card {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        border-radius: 10px;
        border: 1px dashed var(--gdm-accent);
        background: var(--gdm-surface-2);
      }
      .gdm-extract-summary {
        padding: 7px 9px;
        border-radius: 7px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        font-size: 11.5px;
        line-height: 1.45;
        color: var(--gdm-text);
      }
      .gdm-extract-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 300px;
        overflow-y: auto;
      }
      .gdm-extract-item {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--gdm-border);
        background: var(--gdm-surface);
        transition: border-color 0.22s var(--gdm-ease-silk), background-color 0.22s var(--gdm-ease-silk);
      }
      .gdm-extract-item.is-selected {
        border-color: var(--gdm-accent);
      }
      .gdm-extract-item.is-existing {
        opacity: 0.72;
      }
      .gdm-root button:focus-visible,
      .gdm-root input:focus-visible,
      .gdm-root select:focus-visible,
      .gdm-root summary:focus-visible,
      .gdm-turn button:focus-visible,
      .gdm-turn summary:focus-visible,
      .gdm-overlay-dialog button:focus-visible {
        outline: 2px solid var(--gdm-signal);
        outline-offset: 2px;
      }
      @media (prefers-reduced-motion: reduce) {
        .gdm-root *,
        .gdm-turn *,
        .gdm-status *,
        .gdm-overlay-dialog *,
        .gdm-ripple-stage * {
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }
    `

    function ensureStyle() {
      if (typeof document === 'undefined' || !document.head) return null
      if (typeof document.getElementById === 'function' && document.getElementById(STYLE_ID)) return null
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS_TEXT
      document.head.appendChild(style)
      return () => {
        try { style.remove?.() } catch {}
      }
    }

    function ensureRippleStage() {
      if (typeof document === 'undefined' || !document.body) return null
      if (typeof document.getElementById === 'function') {
        const existing = document.getElementById(RIPPLE_STAGE_ID)
        if (existing) return existing
      }
      if (typeof document.createElement !== 'function') return null
      const stage = document.createElement('div')
      stage.id = RIPPLE_STAGE_ID
      stage.className = 'gdm-ripple-stage'
      stage.setAttribute?.('aria-hidden', 'true')
      document.body.appendChild(stage)
      return stage
    }

    function spawnGdmRipple(event) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
      try {
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      } catch {}
      const target = event?.target?.closest?.('.gdm-btn, .gdm-seg-btn, .gdm-tab-btn, .gdm-strip-chip, .gdm-style-opt')
      if (!target || target.disabled || typeof target.getBoundingClientRect !== 'function') return
      const stage = ensureRippleStage()
      if (!stage) return
      const rect = target.getBoundingClientRect()
      if (!rect || rect.width <= 0 || rect.height <= 0) return

      let cs = null
      try {
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          cs = window.getComputedStyle(target)
        }
      } catch {}

      const dot = document.createElement('span')
      const size = Math.max(rect.width, rect.height) * 0.6
      const x = Number.isFinite(event.clientX) ? event.clientX - rect.left : rect.width / 2
      const y = Number.isFinite(event.clientY) ? event.clientY - rect.top : rect.height / 2
      dot.className = 'gdm-ripple-dot'
      dot.style.width = size + 'px'
      dot.style.height = size + 'px'
      dot.style.left = (x - size / 2) + 'px'
      dot.style.top = (y - size / 2) + 'px'

      const clip = document.createElement('div')
      clip.className = 'gdm-ripple-clip'
      clip.style.left = rect.left + 'px'
      clip.style.top = rect.top + 'px'
      clip.style.width = rect.width + 'px'
      clip.style.height = rect.height + 'px'
      clip.style.borderRadius = cs?.borderRadius || '8px'
      clip.style.color = cs?.color || 'var(--gdm-ink)'
      if (typeof cs?.getPropertyValue === 'function') {
        const accentVal = cs.getPropertyValue('--gdm-accent')?.trim()
        const signalVal = cs.getPropertyValue('--gdm-signal')?.trim()
        if (accentVal) clip.style.setProperty?.('--gdm-accent', accentVal)
        if (signalVal) clip.style.setProperty?.('--gdm-signal', signalVal)
      }
      clip.appendChild(dot)
      stage.appendChild(clip)
      setTimeout(() => { try { clip.remove?.() } catch {} }, 780)
    }

    function TheaterIcon() {
      return h('svg', {
        width: 15,
        height: 15,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true'
      },
        h('path', { d: 'M4 5h10v7a5 5 0 0 1-10 0V5Z' }),
        h('path', { d: 'M14 9h6v5a4.5 4.5 0 0 1-7.5 3.3' }),
        h('path', { d: 'M7.5 9.5h.01M10.5 9.5h.01' }),
        h('path', { d: 'M7 13c1 .8 3 .8 4 0' })
      )
    }

    function BgOrnamentsLayer({ sweeping }) {
      return h(Fragment, null,
        h('div', { className: 'gdm-bg-stage', 'aria-hidden': 'true' },
          h('div', { className: 'gdm-atmos' },
            h('div', { className: 'gdm-atmos-layer gdm-atmos-warm' }),
            h('div', { className: 'gdm-atmos-layer gdm-atmos-glass' }),
            h('div', { className: 'gdm-atmos-layer gdm-atmos-director' })
          ),
          // 1. Tactile Manuscript (warm): Left proscenium sweeping arch + lower-right silk curve
          h('svg', {
            className: 'gdm-ornament-layer gdm-ornament-warm',
            viewBox: '0 0 600 900',
            preserveAspectRatio: 'xMidYMid slice',
            fill: 'none'
          },
            h('g', { stroke: 'var(--gdm-accent)', strokeWidth: 1.2 },
              h('circle', { cx: -20, cy: 210, r: 170 }),
              h('circle', { cx: -20, cy: 210, r: 245, strokeDasharray: '4 7', strokeOpacity: 0.7, className: 'gdm-orbit-spin-rev' }),
              h('path', { d: 'M 40 -20 C 110 200, 90 480, -15 740' }),
              h('path', { d: 'M 80 -20 C 155 220, 125 510, 15 790', className: 'gdm-silk-flow', strokeOpacity: 0.72 }),
              h('circle', { cx: 560, cy: 60, r: 90, strokeDasharray: '3 6', strokeOpacity: 0.65, className: 'gdm-orbit-spin' })
            ),
            h('g', { stroke: 'var(--gdm-signal)', strokeWidth: 1.1 },
              h('circle', { cx: 540, cy: 810, r: 145 }),
              h('circle', { cx: 540, cy: 810, r: 225, strokeDasharray: '5 7', strokeOpacity: 0.68, className: 'gdm-orbit-spin' }),
              h('path', { d: 'M 250 920 C 370 780, 470 690, 620 605', className: 'gdm-silk-flow' }),
              h('circle', { cx: 430, cy: 765, r: 5 }),
              h('circle', { cx: 430, cy: 765, r: 10, className: 'gdm-node-halo' })
            )
          ),
          // 2. Nocturne Frosted Glass (glass): Diagonal spotlight rings & orbital silk curves
          h('svg', {
            className: 'gdm-ornament-layer gdm-ornament-glass',
            viewBox: '0 0 600 900',
            preserveAspectRatio: 'xMidYMid slice',
            fill: 'none'
          },
            h('g', { stroke: 'var(--gdm-accent)', strokeWidth: 1.2 },
              h('circle', { cx: 525, cy: 95, r: 130, strokeDasharray: '5 7', className: 'gdm-orbit-spin' }),
              h('circle', { cx: 525, cy: 95, r: 215 }),
              h('circle', { cx: 525, cy: 95, r: 305, strokeOpacity: 0.62, strokeDasharray: '3 8', className: 'gdm-orbit-spin-rev' }),
              h('path', { d: 'M 280 -20 C 375 160, 465 265, 620 330' }),
              h('path', { d: 'M 215 -10 C 340 205, 480 315, 625 405', className: 'gdm-silk-flow', strokeOpacity: 0.78 })
            ),
            h('g', { stroke: 'var(--gdm-signal)', strokeWidth: 1.1 },
              h('circle', { cx: 65, cy: 805, r: 115 }),
              h('circle', { cx: 65, cy: 805, r: 195, strokeDasharray: '5 7', strokeOpacity: 0.74, className: 'gdm-orbit-spin' }),
              h('path', { d: 'M -15 585 Q 130 645 215 920', className: 'gdm-silk-flow' }),
              h('circle', { cx: 145, cy: 695, r: 5 }),
              h('circle', { cx: 145, cy: 695, r: 10, className: 'gdm-node-halo' }),
              h('circle', { cx: 465, cy: 195, r: 5 }),
              h('circle', { cx: 465, cy: 195, r: 10, className: 'gdm-node-halo' })
            )
          ),
          // 3. Studio Monitor (director): Top-left astrolabe degree arcs + right-edge cue arc
          h('svg', {
            className: 'gdm-ornament-layer gdm-ornament-director',
            viewBox: '0 0 600 900',
            preserveAspectRatio: 'xMidYMid slice',
            fill: 'none'
          },
            h('g', { stroke: 'var(--gdm-accent)', strokeWidth: 1.2 },
              h('circle', { cx: 85, cy: 110, r: 120 }),
              h('circle', { cx: 85, cy: 110, r: 185, strokeDasharray: '6 6', className: 'gdm-orbit-spin' }),
              h('circle', { cx: 85, cy: 110, r: 260, strokeDasharray: '2 8', strokeOpacity: 0.65, className: 'gdm-orbit-spin-rev' }),
              h('path', { d: 'M -15 270 C 135 235, 225 140, 295 -15', className: 'gdm-silk-flow' }),
              h('line', { x1: 85, y1: 0, x2: 85, y2: 230, strokeOpacity: 0.32, strokeDasharray: '2 5' }),
              h('line', { x1: 0, y1: 110, x2: 255, y2: 110, strokeOpacity: 0.32, strokeDasharray: '2 5' })
            ),
            h('g', { stroke: 'var(--gdm-signal)', strokeWidth: 1.15 },
              h('circle', { cx: 565, cy: 490, r: 190, strokeDasharray: '4 7', className: 'gdm-orbit-spin-rev' }),
              h('circle', { cx: 565, cy: 490, r: 280, strokeOpacity: 0.56 }),
              h('path', { d: 'M 415 920 C 460 700, 505 445, 435 -15', className: 'gdm-silk-flow' }),
              h('circle', { cx: 465, cy: 525, r: 5 }),
              h('circle', { cx: 465, cy: 525, r: 11, className: 'gdm-node-halo' })
            )
          )
        ),
        h('div', {
          className: `gdm-theme-wash${sweeping ? ' is-sweeping' : ''}`,
          'aria-hidden': 'true'
        })
      )
    }

    function cleanStr(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function charAccentColor(id) {
      const text = String(id || 'actor')
      let hash = 0
      for (let i = 0; i < text.length; i++) {
        hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0
      }
      return CHAR_PALETTE[Math.abs(hash) % CHAR_PALETTE.length]
    }

    function modelToValue(selection) {
      if (!selection || !selection.provider || !selection.model) return ''
      return `${selection.provider}::${selection.model}`
    }

    function valueToModel(value) {
      const raw = cleanStr(value)
      if (!raw) return null
      const idx = raw.indexOf('::')
      if (idx <= 0) return null
      const provider = raw.slice(0, idx)
      const model = raw.slice(idx + 2)
      return provider && model ? { provider, model } : null
    }

    function formatDuration(ms) {
      const num = Number(ms)
      if (!Number.isFinite(num) || num <= 0) return ''
      if (num < 1000) return `${Math.round(num)}ms`
      return `${(num / 1000).toFixed(1)}s`
    }

    function getDict(locale) {
      return I18N[locale === 'zh-CN' ? 'zh-CN' : 'zh-TW']
    }

    /**
     * Split DM output text into narration & character bubble segments around
     * [[group_reply:<charId>]]...[[/group_reply]] or [[char:<charId>]]...[[/char]] markers.
     */
    function parseBubbleSegments(text, actors = []) {
      const source = typeof text === 'string' ? text : ''
      const actorList = Array.isArray(actors) ? actors : []
      const byRef = new Map()
      for (const actor of actorList) {
        if (!actor) continue
        if (actor.charId) byRef.set(String(actor.charId), actor)
        if (actor.id) byRef.set(String(actor.id), actor)
        if (actor.name) byRef.set(String(actor.name), actor)
      }

      const openRe = /\[\[(?:group_reply|char):([^\]\s]+)\]\]/gi
      const closeRe = /\[\[(?:\/group_reply|\/char)\]\]/gi

      const segments = []
      const placedIds = new Set()
      let cursor = 0
      let hasClosedMarker = false

      while (cursor < source.length) {
        openRe.lastIndex = cursor
        const openMatch = openRe.exec(source)
        if (!openMatch) {
          const tail = source.slice(cursor).trim()
          if (tail) segments.push({ type: 'narration', text: tail })
          break
        }

        const before = source.slice(cursor, openMatch.index).trim()
        if (before) segments.push({ type: 'narration', text: before })

        const charRef = cleanStr(openMatch[1])
        const contentStart = openMatch.index + openMatch[0].length

        closeRe.lastIndex = contentStart
        const closeMatch = closeRe.exec(source)

        openRe.lastIndex = contentStart
        const nextOpenMatch = openRe.exec(source)

        let contentEnd = source.length
        let nextCursor = source.length

        if (closeMatch && (!nextOpenMatch || closeMatch.index <= nextOpenMatch.index)) {
          contentEnd = closeMatch.index
          nextCursor = closeMatch.index + closeMatch[0].length
          hasClosedMarker = true
        } else if (nextOpenMatch) {
          contentEnd = nextOpenMatch.index
          nextCursor = nextOpenMatch.index
        }

        const content = source.slice(contentStart, contentEnd).trim()
        const actor = byRef.get(charRef) || null
        const resolvedId = actor ? String(actor.charId || actor.id || charRef) : charRef
        if (actor && resolvedId) placedIds.add(resolvedId)

        segments.push({
          type: 'bubble',
          charId: resolvedId,
          actor,
          content
        })
        cursor = nextCursor
      }

      const unplacedActors = actorList.filter(a => {
        const id = a ? String(a.charId || a.id || '') : ''
        return id && !placedIds.has(id)
      })

      return {
        segments,
        unplacedActors,
        hasMarkers: segments.some(s => s.type === 'bubble'),
        hasClosedMarker
      }
    }

    function Avatar({ name, url, color, small, large }) {
      const [broken, setBroken] = React.useState(false)
      React.useEffect(() => { setBroken(false) }, [url])
      const initial = cleanStr(name).slice(0, 1).toUpperCase() || '?'
      const cls = `gdm-avatar${small ? ' is-sm' : large ? ' is-lg' : ''}`
      const bg = color || charAccentColor(name)
      if (cleanStr(url) && !broken) {
        return h('span', { className: cls, style: { background: bg } },
          h('img', {
            src: url,
            alt: name || '',
            style: { width: '100%', height: '100%', objectFit: 'cover' },
            onError: () => setBroken(true)
          })
        )
      }
      return h('span', { className: cls, style: { background: bg }, 'aria-hidden': 'true' }, initial)
    }

    function ToggleSwitch({ checked, label, disabled, onChange }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: Boolean(disabled),
        className: `gdm-switch${checked ? ' is-on' : ''}`,
        onClick: () => !disabled && onChange?.(!checked)
      })
    }

    function ProgressBlocks({ progress, max }) {
      const cap = Math.max(1, Math.min(8, Number(max) || 4))
      const ratio = Math.max(0, Math.min(1, (Number(progress) || 0) / (Number(max) || 4)))
      const filled = Math.round(ratio * cap)
      return h('span', { className: 'gdm-blocks', 'aria-label': `${progress}/${max}` },
        Array.from({ length: cap }, (_, idx) =>
          h('span', { key: idx, className: `gdm-block${idx < filled ? ' is-filled' : ''}` })
        )
      )
    }

    function ModelSelect({ catalog, value, defaultLabel, disabled, ariaLabel, onChange }) {
      const selected = modelToValue(value)
      const groups = Array.isArray(catalog) ? catalog.filter(g => Array.isArray(g.models) && g.models.length > 0) : []
      return h('select', {
        className: 'gdm-select',
        value: selected,
        disabled: Boolean(disabled),
        'aria-label': ariaLabel || defaultLabel,
        onChange: e => onChange?.(valueToModel(e.target.value))
      },
        h('option', { value: '' }, defaultLabel),
        groups.map(group =>
          h('optgroup', { key: group.provider, label: group.providerName || group.provider },
            group.models.map(item => {
              const val = `${group.provider}::${item.id}`
              return h('option', { key: val, value: val }, item.name || item.id)
            })
          )
        )
      )
    }

    function CharacterRow({
      char,
      catalog,
      antiSpoiler,
      uiStyle,
      t,
      busy,
      staggerIndex = 0,
      onUpdate,
      onRebuild,
      onRemove
    }) {
      const [expanded, setExpanded] = React.useState(false)
      const [briefDraft, setBriefDraft] = React.useState(char.brief || '')
      const [avatarDraft, setAvatarDraft] = React.useState(char.avatarUrl || '')
      const [agendaDraft, setAgendaDraft] = React.useState(() => ({
        title: char.agenda?.title || '',
        progress: Number(char.agenda?.progress) || 0,
        max: Number(char.agenda?.max) || 4,
        active: char.agenda?.active === true
      }))
      const [peekNotes, setPeekNotes] = React.useState({})
      const [confirmRemove, setConfirmRemove] = React.useState(false)

      React.useEffect(() => { setBriefDraft(char.brief || '') }, [char.brief])
      React.useEffect(() => { setAvatarDraft(char.avatarUrl || '') }, [char.avatarUrl])
      React.useEffect(() => {
        setAgendaDraft({
          title: char.agenda?.title || '',
          progress: Number(char.agenda?.progress) || 0,
          max: Number(char.agenda?.max) || 4,
          active: char.agenda?.active === true
        })
      }, [char.agenda?.title, char.agenda?.progress, char.agenda?.max, char.agenda?.active])

      const isPresent = char.present !== false
      const tokens = Number(char.estimatedTokens) || 0
      const pct = Math.min(100, Math.round((tokens / TOKEN_LIMIT) * 100))
      const notes = Array.isArray(char.privateNotes) ? char.privateNotes : []
      const accent = charAccentColor(char.id || char.name)

      return h('div', {
        className: 'gdm-char-item',
        'data-char-id': char.id,
        style: { borderLeft: `3px solid ${accent}`, '--gdm-delay': `${staggerIndex * 65}ms` }
      },
        h('div', { className: 'gdm-row' },
          h('div', { className: 'gdm-row-start', style: { flex: '1 1 160px' } },
            h(Avatar, { name: char.name, url: char.avatarUrl, color: accent }),
            h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
              h('div', { className: 'gdm-row-start' },
                h('strong', null, char.name),
                char.sourceType === 'extracted'
                  ? h('span', { className: 'gdm-pill', title: char.sourceCardName || '' }, t.extractedBadge)
                  : null,
                char.emotion ? h('span', { className: 'gdm-pill is-accent' }, char.emotion) : null,
                char.needsRebuild ? h('span', { className: 'gdm-pill is-warn' }, t.needsRebuild) : null,
                char.lastWantsToLeave ? h('span', { className: 'gdm-pill is-warn' }, t.wantsToLeave) : null
              ),
              char.brief ? h('div', { className: 'gdm-muted' }, char.brief.slice(0, 60)) : null
            )
          ),
          h('div', { className: 'gdm-row-start' },
            h('button', {
              type: 'button',
              disabled: busy,
              className: `gdm-btn is-sm${isPresent ? ' is-primary' : ''}`,
              onClick: () => onUpdate(char.id, { present: !isPresent })
            }, isPresent ? t.present : t.offscreen),
            h('button', {
              type: 'button',
              className: 'gdm-btn is-sm',
              onClick: () => setExpanded(v => !v)
            }, expanded ? t.collapse : t.details)
          )
        ),
        h('div', { className: 'gdm-row' },
          h('span', { className: 'gdm-muted', style: { flex: 'none' } }, t.charModelLabel),
          h('div', { style: { flex: '1 1 140px', minWidth: 0 } },
            h(ModelSelect, {
              catalog,
              value: char.model,
              defaultLabel: t.followGroupDefault,
              disabled: busy,
              ariaLabel: `${char.name} ${t.charModelLabel}`,
              onChange: model => onUpdate(char.id, { model })
            })
          ),
          uiStyle === 'director'
            ? h(ProgressBlocks, { progress: agendaDraft.progress, max: agendaDraft.max })
            : h('span', { className: 'gdm-muted' }, `${pct}%`)
        ),
        expanded && h('div', { className: 'gdm-char-drawer' },
          h('label', { className: 'gdm-label' },
            h('span', null, t.briefLabel),
            h('textarea', {
              className: 'gdm-textarea',
              value: briefDraft,
              disabled: busy,
              onChange: e => setBriefDraft(e.target.value),
              onBlur: () => {
                if (cleanStr(briefDraft) !== cleanStr(char.brief)) {
                  onUpdate(char.id, { brief: cleanStr(briefDraft) })
                }
              }
            }),
            h('div', { className: 'gdm-row' },
              h('span', { className: 'gdm-muted' }, t.briefHint),
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm',
                disabled: busy || cleanStr(briefDraft) === cleanStr(char.brief),
                onClick: () => onUpdate(char.id, { brief: cleanStr(briefDraft) })
              }, t.saveBrief)
            )
          ),
          h('label', { className: 'gdm-label' },
            h('span', null, t.avatarUrlLabel),
            h('div', { className: 'gdm-row' },
              h('input', {
                type: 'text',
                className: 'gdm-input',
                placeholder: t.avatarUrlPlaceholder,
                value: avatarDraft,
                disabled: busy,
                style: { flex: '1 1 160px' },
                onChange: e => setAvatarDraft(e.target.value),
                onBlur: () => {
                  if (cleanStr(avatarDraft) !== cleanStr(char.avatarUrl)) {
                    onUpdate(char.id, { avatarUrl: cleanStr(avatarDraft) })
                  }
                }
              }),
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm',
                disabled: busy || cleanStr(avatarDraft) === cleanStr(char.avatarUrl),
                onClick: () => onUpdate(char.id, { avatarUrl: cleanStr(avatarDraft) })
              }, t.saveAvatar)
            )
          ),
          h('div', { className: 'gdm-subcard' },
            h('div', { className: 'gdm-row' },
              h('strong', { style: { fontSize: '12px' } }, t.agendaTitle),
              h('div', { className: 'gdm-row-start' },
                h(ProgressBlocks, { progress: agendaDraft.progress, max: agendaDraft.max }),
                h(ToggleSwitch, {
                  checked: agendaDraft.active,
                  label: t.enableAgenda,
                  disabled: busy,
                  onChange: next => {
                    const updated = { ...agendaDraft, active: next }
                    setAgendaDraft(updated)
                    onUpdate(char.id, { agenda: updated })
                  }
                })
              )
            ),
            h('input', {
              type: 'text',
              className: 'gdm-input',
              placeholder: t.agendaPlaceholder,
              value: agendaDraft.title,
              disabled: busy,
              onChange: e => setAgendaDraft(prev => ({ ...prev, title: e.target.value }))
            }),
            h('div', { className: 'gdm-field-grid' },
              h('label', { className: 'gdm-label' },
                h('span', null, t.progressLabel),
                h('input', {
                  type: 'number',
                  className: 'gdm-input',
                  min: 0,
                  max: 99,
                  value: agendaDraft.progress,
                  disabled: busy,
                  onChange: e => setAgendaDraft(prev => ({ ...prev, progress: Number(e.target.value) || 0 }))
                })
              ),
              h('label', { className: 'gdm-label' },
                h('span', null, t.maxLabel),
                h('input', {
                  type: 'number',
                  className: 'gdm-input',
                  min: 1,
                  max: 99,
                  value: agendaDraft.max,
                  disabled: busy,
                  onChange: e => setAgendaDraft(prev => ({ ...prev, max: Number(e.target.value) || 4 }))
                })
              )
            ),
            h('div', { className: 'gdm-row' },
              h('span', { className: 'gdm-muted' }, t.agendaHint),
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm',
                disabled: busy,
                onClick: () => onUpdate(char.id, { agenda: agendaDraft })
              }, t.saveAgenda)
            )
          ),
          h('div', { className: 'gdm-label' },
            h('div', { className: 'gdm-row' },
              h('span', null, t.privateNotesCount(notes.length)),
              char.memorySummary ? h('span', { className: 'gdm-pill is-accent' }, t.compactedBadge) : null
            ),
            notes.length === 0
              ? h('div', { className: 'gdm-muted' }, t.noPrivateNotes)
              : notes.slice(-6).reverse().map((note, idx) => {
                  const key = `${note.turn}-${idx}`
                  const peeked = Boolean(peekNotes[key])
                  const masked = antiSpoiler && !peeked
                  return h('div', { key, className: 'gdm-note-item' },
                    h('div', { className: 'gdm-row' },
                      h('span', { className: 'gdm-muted' }, note.turn ? t.roundLabel(note.turn) : t.notePrefix),
                      antiSpoiler && h('button', {
                        type: 'button',
                        className: 'gdm-btn is-sm',
                        onClick: () => setPeekNotes(prev => ({ ...prev, [key]: !prev[key] }))
                      }, peeked ? t.hide : t.peek)
                    ),
                    h('div', { className: masked ? 'gdm-spoiler-mask' : '' }, note.text)
                  )
                })
          ),
          h('div', { className: 'gdm-label' },
            h('div', { className: 'gdm-row' },
              h('span', null, t.contextUsage),
              h('span', null, `${tokens.toLocaleString()} / ${TOKEN_LIMIT.toLocaleString()} (${pct}%)`)
            ),
            h('div', { className: 'gdm-meter' },
              h('div', { className: 'gdm-meter-fill', style: { width: `${pct}%` } })
            )
          ),
          h('div', { className: 'gdm-row' },
            h('button', {
              type: 'button',
              className: 'gdm-btn is-sm',
              disabled: busy,
              onClick: () => onRebuild(char.id)
            }, t.rebuildSession),
            confirmRemove
              ? h('div', { className: 'gdm-row-start' },
                  h('button', {
                    type: 'button',
                    className: 'gdm-btn is-sm is-danger',
                    disabled: busy,
                    onClick: () => { setConfirmRemove(false); onRemove(char.id) }
                  }, t.confirmRemove),
                  h('button', {
                    type: 'button',
                    className: 'gdm-btn is-sm',
                    onClick: () => setConfirmRemove(false)
                  }, t.cancel)
                )
              : h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm is-danger',
                  disabled: busy,
                  onClick: () => setConfirmRemove(true)
                }, t.removeFromGroup)
          )
        )
      )
    }

    function LiveThinkingBanner({ live, t }) {
      if (!live || !Array.isArray(live.actors) || live.actors.length === 0) return null
      const running = live.phase === 'running'
      return h('div', { className: `gdm-live-banner${running ? ' is-running' : ''}`, role: 'status' },
        h('div', { className: 'gdm-row' },
          h('strong', { style: { fontSize: '12.5px' } }, running ? t.liveRunning : t.liveDone),
          h('span', { className: 'gdm-pill is-accent' }, t.liveCount(live.actors.length))
        ),
        h('div', { className: 'gdm-live-chips' },
          live.actors.map((actor, idx) => {
            const statusText = actor.status === 'thinking'
              ? t.liveThinking
              : actor.status === 'error'
                ? t.liveFailed
                : t.liveOk
            const tone = actor.status === 'error'
              ? 'is-error'
              : actor.status === 'done'
                ? 'is-ok'
                : 'is-accent'
            const dur = formatDuration(actor.durationMs)
            return h('div', { key: actor.charId, className: 'gdm-live-chip', style: { '--gdm-delay': `${idx * 90}ms` } },
              h('div', { className: 'gdm-row' },
                h('div', { className: 'gdm-row-start' },
                  h(Avatar, { name: actor.name, url: actor.avatarUrl, color: charAccentColor(actor.charId || actor.name) }),
                  h('strong', null, actor.name),
                  actor.emotion ? h('span', { className: 'gdm-pill is-accent' }, actor.emotion) : null
                ),
                h('div', { className: 'gdm-row-start' },
                  dur ? h('span', { className: 'gdm-muted' }, dur) : null,
                  h('span', { className: `gdm-pill ${tone}` }, statusText)
                )
              ),
              (actor.preview || actor.error)
                ? h('div', { className: 'gdm-muted' }, actor.error || actor.preview)
                : null
            )
          })
        )
      )
    }

    function GroupDmPanel({ ui, gameId, prefStore }) {
      const [state, setState] = React.useState(null)
      const [modelsData, setModelsData] = React.useState({ catalog: [], background: null })
      const [live, setLive] = React.useState(null)
      const [activeTab, setActiveTab] = React.useState('cast') // 'cast' | 'offscreen' | 'settings'
      const [uiStyle, setUiStyle] = React.useState(() => prefStore.getStyle())
      const [localLocale, setLocalLocale] = React.useState(() => prefStore.getLocale())
      const [pickerOpen, setPickerOpen] = React.useState(false)
      const [cards, setCards] = React.useState([])
      const [cardsLoading, setCardsLoading] = React.useState(false)
      const [search, setSearch] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [offscreenRunning, setOffscreenRunning] = React.useState(false)
      const [blankStageStatus, setBlankStageStatus] = React.useState(null)
      const [installingStage, setInstallingStage] = React.useState(false)
      const [peekHooks, setPeekHooks] = React.useState({})
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [themeSweeping, setThemeSweeping] = React.useState(false)
      const [extractOpen, setExtractOpen] = React.useState(false)
      const [extractLoading, setExtractLoading] = React.useState(false)
      const [extractCardId, setExtractCardId] = React.useState('')
      const [extractPreview, setExtractPreview] = React.useState(null)
      const [extractDrafts, setExtractDrafts] = React.useState({})
      const [extractError, setExtractError] = React.useState('')

      const mountedRef = React.useRef(true)
      const prevStyleRef = React.useRef(uiStyle)
      React.useEffect(() => {
        mountedRef.current = true
        return () => { mountedRef.current = false }
      }, [])

      React.useEffect(() => {
        if (prevStyleRef.current === uiStyle) return undefined
        prevStyleRef.current = uiStyle
        try {
          if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            return undefined
          }
        } catch {}
        setThemeSweeping(true)
        const timer = setTimeout(() => {
          if (mountedRef.current) setThemeSweeping(false)
        }, 780)
        return () => clearTimeout(timer)
      }, [uiStyle])

      React.useEffect(() => {
        return prefStore.subscribe(() => {
          if (!mountedRef.current) return
          setUiStyle(prefStore.getStyle())
          setLocalLocale(prefStore.getLocale())
        })
      }, [prefStore])

      React.useEffect(() => {
        if (!gameId) return undefined
        let cancelled = false
        setError('')

        Promise.all([
          ui.callHost(`${PLUGIN_ID}/state`, { gameId }).catch(err => {
            if (!cancelled && mountedRef.current) setError(String(err?.message || err))
            return null
          }),
          ui.callHost(`${PLUGIN_ID}/models`, { gameId }).catch(() => null),
          ui.callHost(`${PLUGIN_ID}/blank-stage-status`, {}).catch(() => null)
        ]).then(([st, md, bs]) => {
          if (cancelled || !mountedRef.current) return
          if (st) {
            setState(st)
            if (st.locale === 'zh-TW' || st.locale === 'zh-CN') prefStore.setLocale(st.locale)
          }
          if (md) setModelsData({ catalog: md.catalog || [], background: md.background || null })
          if (bs) setBlankStageStatus(bs)
        })

        const offState = typeof ui.watchState === 'function'
          ? ui.watchState(gameId, 'group-state', data => {
              if (!cancelled && mountedRef.current && data) {
                setState(data)
                if (data.locale === 'zh-TW' || data.locale === 'zh-CN') prefStore.setLocale(data.locale)
              }
            })
          : null

        const offLive = typeof ui.watchState === 'function'
          ? ui.watchState(gameId, 'group-live', data => {
              if (!cancelled && mountedRef.current) setLive(data || null)
            })
          : null

        return () => {
          cancelled = true
          try { offState?.() } catch {}
          try { offLive?.() } catch {}
        }
      }, [gameId])

      const activeLocale = (state?.locale === 'zh-TW' || state?.locale === 'zh-CN') ? state.locale : localLocale
      const t = getDict(activeLocale)

      async function runAction(fn, okMsg = '') {
        if (busy || !gameId) return null
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const res = await fn()
          if (mountedRef.current && res && typeof res === 'object' && Array.isArray(res.characters)) {
            setState(res)
          }
          if (mountedRef.current && okMsg) setNotice(okMsg)
          return res
        } catch (err) {
          if (mountedRef.current) setError(String(err?.message || err))
          return null
        } finally {
          if (mountedRef.current) setBusy(false)
        }
      }

      function switchLocale(nextLocale) {
        prefStore.setLocale(nextLocale)
        setLocalLocale(nextLocale)
        if (gameId && state) {
          void runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
            gameId, patch: { locale: nextLocale }
          }))
        }
      }

      async function loadCards() {
        setCardsLoading(true)
        setError('')
        try {
          const res = await ui.callHost(`${PLUGIN_ID}/cards`, {})
          if (mountedRef.current) setCards(Array.isArray(res?.cards) ? res.cards : [])
        } catch (err) {
          if (mountedRef.current) setError(String(err?.message || err))
        } finally {
          if (mountedRef.current) setCardsLoading(false)
        }
      }

      function togglePicker() {
        const next = !pickerOpen
        setPickerOpen(next)
        if (next && cards.length === 0) void loadCards()
      }

      async function handleScanCard(targetCardId, force = false) {
        const cId = cleanStr(targetCardId)
        if (!cId || !gameId || extractLoading) return
        setActiveTab('cast')
        setExtractOpen(true)
        setExtractCardId(cId)
        setExtractLoading(true)
        setExtractError('')
        setError('')
        if (force || extractPreview?.cardId !== cId) {
          setExtractPreview(null)
        }
        try {
          const res = await ui.callHost(`${PLUGIN_ID}/extract-card-preview`, {
            gameId,
            cardId: cId,
            force: Boolean(force)
          })
          if (!mountedRef.current) return
          const previewChars = Array.isArray(res?.characters) ? res.characters : []
          const nextDrafts = {}
          for (const ch of previewChars) {
            if (!ch?.extractId) continue
            nextDrafts[ch.extractId] = {
              selected: !ch.alreadyInGroup,
              name: ch.name || '',
              brief: ch.brief || '',
              present: ch.defaultPresent !== false
            }
          }
          setExtractPreview(res)
          setExtractDrafts(nextDrafts)
        } catch (err) {
          if (mountedRef.current) setExtractError(String(err?.message || err))
        } finally {
          if (mountedRef.current) setExtractLoading(false)
        }
      }

      async function handleConfirmExtracted() {
        if (!extractPreview?.cardId || busy) return
        const previewChars = Array.isArray(extractPreview.characters) ? extractPreview.characters : []
        const selectedItems = []
        for (const ch of previewChars) {
          const draft = extractDrafts[ch.extractId]
          if (!draft?.selected || ch.alreadyInGroup) continue
          selectedItems.push({
            extractId: ch.extractId,
            name: cleanStr(draft.name) || ch.name,
            brief: cleanStr(draft.brief) || ch.brief,
            present: draft.present !== false
          })
        }
        if (selectedItems.length === 0) {
          setExtractError(t.extractEmptySelection)
          return
        }
        setExtractError('')
        const res = await runAction(() => ui.callHost(`${PLUGIN_ID}/add-extracted-characters`, {
          gameId,
          cardId: extractPreview.cardId,
          characters: selectedItems,
          autoConfigureBase: true
        }))
        if (res && mountedRef.current) {
          const addedCount = Array.isArray(res.addedCharacters) ? res.addedCharacters.length : selectedItems.length
          const skippedCount = Number(res.skippedCount) || 0
          const msg = t.extractedAddedToast(extractPreview.cardName || extractPreview.cardId, addedCount) +
            (skippedCount > 0 ? t.extractedSkippedHint(skippedCount) : '')
          setNotice(msg)
          setExtractOpen(false)
          setExtractPreview(null)
          setExtractDrafts({})
        }
      }

      async function handleInstallBlankStage(force) {
        if (installingStage) return
        setInstallingStage(true)
        setError('')
        setNotice('')
        try {
          const res = await ui.callHost(`${PLUGIN_ID}/install-blank-stage`, { force: Boolean(force) })
          if (!mountedRef.current) return
          if (res && typeof res === 'object') {
            setBlankStageStatus(prev => ({
              installed: Boolean(res.installed),
              existingCardPath: res.cardPath || prev?.existingCardPath || null,
              canAutoInstall: res.canAutoInstall !== false,
              assetFile: res.assetFile || prev?.assetFile || 'group-dm-blank-stage-v2.json'
            }))
            if (res.ok === false) {
              setError(res.message || t.blankStageFallbackNotice)
            } else {
              const msg = res.status === 'restored'
                ? t.blankStageRestoredToast
                : res.status === 'already-exists'
                  ? t.blankStageAlreadyToast
                  : t.blankStageInstalledToast
              setNotice(msg)
              if (pickerOpen || cards.length > 0) void loadCards()
            }
          }
        } catch (err) {
          if (mountedRef.current) setError(String(err?.message || err))
        } finally {
          if (mountedRef.current) setInstallingStage(false)
        }
      }

      if (!gameId) {
        return h('div', { className: 'gdm-root', 'data-gdm-style': uiStyle },
          h('div', { className: 'gdm-card' }, h('span', { className: 'gdm-muted' }, t.openGameHint))
        )
      }

      if (!state) {
        return h('div', { className: 'gdm-root', 'data-gdm-style': uiStyle },
          error
            ? h('div', { className: 'gdm-toast is-error', role: 'alert' }, error)
            : h('div', { className: 'gdm-card' }, h('span', { className: 'gdm-muted' }, t.loadingState))
        )
      }

      const characters = Array.isArray(state.characters) ? state.characters : []
      const presentChars = characters.filter(c => c.present !== false)
      const offscreenChars = characters.filter(c => c.present === false)
      const addedCardIds = new Set(characters.filter(c => c.sourceType !== 'extracted').map(c => c.cardId))
      const extractedCountByCard = new Map()
      for (const c of characters) {
        if (c.sourceType === 'extracted' && c.cardId) {
          extractedCountByCard.set(c.cardId, (extractedCountByCard.get(c.cardId) || 0) + 1)
        }
      }
      const q = cleanStr(search).toLowerCase()
      const filteredCards = cards.filter(card => {
        if (!q) return true
        return cleanStr(card?.name).toLowerCase().includes(q)
      })
      const offscreen = state.offscreen || { enabled: true, intervalTurns: 4, maxActorsPerTick: 2 }
      const pendingHooks = Array.isArray(state.pendingHooks) ? state.pendingHooks : []
      const bgLabel = t.followTavernBg(modelsData.background?.model)
      const baseCard = state.baseCard || null
      const baseCardId = cleanStr(baseCard?.cardId)
      const stageAssetFile = blankStageStatus?.assetFile || 'group-dm-blank-stage-v2.json'
      const stageDownloadUrl = typeof ui.assetUrl === 'function'
        ? ui.assetUrl(stageAssetFile)
        : `/api/dsh-tavern/plugin-assets/${PLUGIN_ID}/${stageAssetFile}`

      const renderCharRow = (char, idx = 0) => h(CharacterRow, {
        key: char.id,
        char,
        catalog: modelsData.catalog,
        antiSpoiler: state.antiSpoiler === true,
        uiStyle,
        t,
        busy,
        staggerIndex: idx,
        onUpdate: (charId, patch) => runAction(
          () => ui.callHost(`${PLUGIN_ID}/update-character`, { gameId, charId, patch })
        ),
        onRebuild: charId => runAction(
          () => ui.callHost(`${PLUGIN_ID}/rebuild-character`, { gameId, charId }),
          t.rebuildToast(char.name)
        ),
        onRemove: charId => runAction(
          () => ui.callHost(`${PLUGIN_ID}/remove-character`, { gameId, charId }),
          t.removedToast(char.name)
        )
      })

      let tabContent = null
      if (activeTab === 'cast') {
        const previewChars = Array.isArray(extractPreview?.characters) ? extractPreview.characters : []
        const selectedExtractCount = previewChars.filter(ch => !ch.alreadyInGroup && extractDrafts[ch.extractId]?.selected).length
        const extractableBaseId = baseCard && !baseCard.isBlankStage && baseCardId ? baseCardId : ''
        tabContent = h('div', { className: 'gdm-card' },
          h('div', { className: 'gdm-row' },
            h('h4', { className: 'gdm-section-title' }, t.tabCast(characters.length)),
            h('div', { className: 'gdm-row-start' },
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm',
                disabled: busy || extractLoading,
                onClick: () => {
                  if (extractableBaseId) {
                    void handleScanCard(extractableBaseId, false)
                  } else {
                    setPickerOpen(true)
                    if (cards.length === 0) void loadCards()
                    setNotice(t.extractPickCardHint)
                  }
                }
              }, t.extractFromCardBtn),
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm is-primary',
                disabled: busy,
                onClick: togglePicker
              }, pickerOpen ? t.collapseLibrary : t.addFromLibrary)
            )
          ),

          extractOpen && h('div', { className: 'gdm-extract-card', 'data-gdm-extract-drawer': 'true' },
            h('div', { className: 'gdm-row' },
              h('div', { className: 'gdm-row-start', style: { flex: '1 1 160px' } },
                h('strong', { style: { fontSize: '12.5px' } },
                  t.extractDrawerTitle(extractPreview?.cardName || extractCardId)
                ),
                extractPreview && h('span', { className: `gdm-pill ${extractPreview.fromCache ? 'is-ok' : 'is-accent'}` },
                  extractPreview.fromCache ? t.extractCacheHit : t.extractFreshScan
                )
              ),
              h('div', { className: 'gdm-row-start' },
                extractCardId && h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm',
                  disabled: extractLoading || busy,
                  onClick: () => void handleScanCard(extractCardId, true)
                }, t.extractRescanBtn),
                h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm',
                  disabled: busy,
                  onClick: () => {
                    setExtractOpen(false)
                    setExtractError('')
                  }
                }, t.cancel)
              )
            ),

            extractError && h('div', { className: 'gdm-toast is-error', role: 'alert' }, extractError),

            extractLoading
              ? h('div', { className: 'gdm-muted' }, t.extractLoadingHint)
              : extractPreview && h(Fragment, null,
                  extractPreview.totalWorldbookEntries > 0 && h('div', { className: 'gdm-muted' },
                    t.extractFilteredHint(extractPreview.totalWorldbookEntries, extractPreview.filteredSystemEntries || 0)
                  ),
                  extractPreview.sharedWorldSummary && h('div', { className: 'gdm-extract-summary' },
                    h('strong', { style: { display: 'block', marginBottom: '2px', fontSize: '11px' } }, t.extractSharedWorldLabel),
                    h('span', null, extractPreview.sharedWorldSummary)
                  ),
                  h('div', { className: 'gdm-row' },
                    h('div', { className: 'gdm-row-start' },
                      h('button', {
                        type: 'button',
                        className: 'gdm-btn is-sm',
                        onClick: () => {
                          setExtractDrafts(prev => {
                            const next = { ...prev }
                            for (const ch of previewChars) {
                              if (!ch.alreadyInGroup && next[ch.extractId]) {
                                next[ch.extractId] = { ...next[ch.extractId], selected: true }
                              }
                            }
                            return next
                          })
                        }
                      }, t.extractSelectAll),
                      h('button', {
                        type: 'button',
                        className: 'gdm-btn is-sm',
                        onClick: () => {
                          setExtractDrafts(prev => {
                            const next = { ...prev }
                            for (const ch of previewChars) {
                              if (next[ch.extractId]) {
                                next[ch.extractId] = { ...next[ch.extractId], selected: false }
                              }
                            }
                            return next
                          })
                        }
                      }, t.extractClearSelection)
                    ),
                    h('button', {
                      type: 'button',
                      className: 'gdm-btn is-sm is-primary',
                      disabled: busy || selectedExtractCount === 0,
                      onClick: () => void handleConfirmExtracted()
                    }, t.extractConfirmBtn(selectedExtractCount))
                  ),
                  h('div', { className: 'gdm-extract-list' },
                    previewChars.map(ch => {
                      const draft = extractDrafts[ch.extractId] || {
                        selected: !ch.alreadyInGroup,
                        name: ch.name || '',
                        brief: ch.brief || '',
                        present: ch.defaultPresent !== false
                      }
                      const loreCount = Array.isArray(ch.loreEntryIds) ? ch.loreEntryIds.length : 0
                      const accent = charAccentColor(ch.extractId || ch.name)
                      return h('div', {
                        key: ch.extractId,
                        className: `gdm-extract-item${draft.selected && !ch.alreadyInGroup ? ' is-selected' : ''}${ch.alreadyInGroup ? ' is-existing' : ''}`,
                        'data-extract-id': ch.extractId
                      },
                        h('div', { className: 'gdm-row' },
                          h('label', { className: 'gdm-row-start', style: { flex: '1 1 160px', cursor: ch.alreadyInGroup ? 'default' : 'pointer' } },
                            h('input', {
                              type: 'checkbox',
                              checked: !ch.alreadyInGroup && Boolean(draft.selected),
                              disabled: Boolean(ch.alreadyInGroup) || busy,
                              onChange: e => {
                                const checked = Boolean(e.target.checked)
                                setExtractDrafts(prev => ({
                                  ...prev,
                                  [ch.extractId]: { ...draft, selected: checked }
                                }))
                              }
                            }),
                            h(Avatar, { name: draft.name || ch.name, color: accent, small: true }),
                            h('strong', null, draft.name || ch.name),
                            loreCount > 0 ? h('span', { className: 'gdm-pill is-accent' }, t.extractLoreCountPill(loreCount)) : null,
                            ch.alreadyInGroup ? h('span', { className: 'gdm-pill is-ok' }, t.alreadyInGroup) : null
                          ),
                          !ch.alreadyInGroup && h('button', {
                            type: 'button',
                            className: `gdm-btn is-sm${draft.present ? ' is-primary' : ''}`,
                            disabled: busy,
                            onClick: () => setExtractDrafts(prev => ({
                              ...prev,
                              [ch.extractId]: { ...draft, present: !draft.present }
                            }))
                          }, draft.present ? t.present : t.offscreen)
                        ),
                        !ch.alreadyInGroup && h('div', { className: 'gdm-field-grid' },
                          h('input', {
                            type: 'text',
                            className: 'gdm-input',
                            'aria-label': t.extractNameLabel,
                            value: draft.name,
                            disabled: busy,
                            onChange: e => setExtractDrafts(prev => ({
                              ...prev,
                              [ch.extractId]: { ...draft, name: e.target.value }
                            }))
                          }),
                          h('input', {
                            type: 'text',
                            className: 'gdm-input',
                            placeholder: t.extractBriefPlaceholder,
                            value: draft.brief,
                            disabled: busy,
                            onChange: e => setExtractDrafts(prev => ({
                              ...prev,
                              [ch.extractId]: { ...draft, brief: e.target.value }
                            }))
                          })
                        )
                      )
                    })
                  )
                )
          ),

          pickerOpen && h('div', { className: 'gdm-subcard' },
            h('div', { className: 'gdm-row' },
              h('input', {
                type: 'search',
                className: 'gdm-input',
                placeholder: t.searchCardPlaceholder,
                value: search,
                style: { flex: '1 1 140px' },
                onChange: e => setSearch(e.target.value)
              }),
              h('button', {
                type: 'button',
                className: 'gdm-btn is-sm',
                disabled: cardsLoading,
                onClick: loadCards
              }, cardsLoading ? t.loading : t.refresh)
            ),
            h('div', { className: 'gdm-picker-list' },
              cardsLoading && cards.length === 0
                ? h('div', { className: 'gdm-muted' }, t.readingCards)
                : filteredCards.length === 0
                  ? h('div', { className: 'gdm-muted' }, t.noMatchingCards)
                  : filteredCards.map(card => {
                      const cardId = card.id || card.path
                      const already = addedCardIds.has(cardId)
                      const extractedCount = extractedCountByCard.get(cardId) || 0
                      const isBase = Boolean(baseCardId && cardId === baseCardId)
                      const isStage = String(cardId).includes('group-dm-blank-stage')
                      return h('div', { key: cardId, className: 'gdm-picker-item' },
                        h('div', { className: 'gdm-row-start' },
                          h(Avatar, { name: card.name, url: card.imageUrl }),
                          h('span', { style: { fontWeight: 600 } }, card.name || cardId),
                          isBase ? h('span', { className: 'gdm-pill is-warn' }, t.baseCardPill) : null,
                          extractedCount > 0 ? h('span', { className: 'gdm-pill is-ok' }, t.extractedCountPill(extractedCount)) : null
                        ),
                        h('div', { className: 'gdm-row-start' },
                          !isStage && h('button', {
                            type: 'button',
                            className: 'gdm-btn is-sm',
                            disabled: busy || extractLoading,
                            onClick: () => void handleScanCard(cardId, false)
                          }, t.extractCardItemBtn),
                          already
                            ? h('button', {
                                type: 'button',
                                className: 'gdm-btn is-sm',
                                disabled: true
                              }, t.alreadyInGroup)
                            : h('button', {
                                type: 'button',
                                className: 'gdm-btn is-sm is-primary',
                                disabled: busy,
                                onClick: () => runAction(
                                  () => ui.callHost(`${PLUGIN_ID}/add-character`, {
                                    gameId, cardId, present: true
                                  }),
                                  t.addedToast(card.name || cardId)
                                )
                              }, t.pullIntoGroup)
                        )
                      )
                    })
            )
          ),

          characters.length === 0
            ? h('div', { className: 'gdm-muted' }, t.noCharacters)
            : uiStyle === 'director'
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                  h('div', { className: 'gdm-muted', style: { fontWeight: 700, color: 'var(--gdm-accent)' } },
                    t.presentSection(presentChars.length)
                  ),
                  presentChars.map((c, idx) => renderCharRow(c, idx)),
                  offscreenChars.length > 0 && h(Fragment, null,
                    h('div', { className: 'gdm-muted', style: { fontWeight: 700, marginTop: '4px' } },
                      t.offscreenSection(offscreenChars.length)
                    ),
                    offscreenChars.map((c, idx) => renderCharRow(c, presentChars.length + idx))
                  )
                )
              : characters.map((c, idx) => renderCharRow(c, idx))
        )
      } else if (activeTab === 'offscreen') {
        tabContent = h('div', { className: 'gdm-card' },
          h('div', { className: 'gdm-row' },
            h('div', null,
              h('h4', { className: 'gdm-section-title' }, t.offscreenTitle),
              h('div', { className: 'gdm-muted' }, t.offscreenDesc)
            ),
            h(ToggleSwitch, {
              checked: offscreen.enabled !== false,
              label: t.enableOffscreen,
              disabled: busy,
              onChange: enabled => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                gameId, patch: { offscreen: { enabled } }
              }))
            })
          ),
          h('div', { className: 'gdm-field-grid' },
            h('label', { className: 'gdm-label' },
              h('span', null, t.intervalTurns),
              h('input', {
                type: 'number',
                className: 'gdm-input',
                min: 1,
                max: 30,
                disabled: busy,
                value: Number(offscreen.intervalTurns) || 4,
                onChange: e => {
                  const val = Math.max(1, Math.min(30, Number(e.target.value) || 4))
                  void runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                    gameId, patch: { offscreen: { intervalTurns: val } }
                  }))
                }
              })
            ),
            h('label', { className: 'gdm-label' },
              h('span', null, t.maxOffscreenActors),
              h('input', {
                type: 'number',
                className: 'gdm-input',
                min: 1,
                max: 6,
                disabled: busy,
                value: Number(offscreen.maxActorsPerTick) || 2,
                onChange: e => {
                  const val = Math.max(1, Math.min(6, Number(e.target.value) || 2))
                  void runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                    gameId, patch: { offscreen: { maxActorsPerTick: val } }
                  }))
                }
              })
            )
          ),
          h('div', { className: 'gdm-char-drawer', 'data-phase2-slot': 'offscreen-hooks' },
            h('div', { className: 'gdm-row' },
              h('span', { className: 'gdm-muted' }, t.pendingHooksLabel(pendingHooks.length)),
              h('div', { className: 'gdm-row-start' },
                h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm is-primary',
                  disabled: busy || offscreenRunning,
                  onClick: async () => {
                    if (busy || offscreenRunning || !gameId) return
                    setOffscreenRunning(true)
                    try {
                      const res = await runAction(async () => {
                        try {
                          return await ui.callHost(`${PLUGIN_ID}/trigger-offscreen`, { gameId })
                        } catch (err) {
                          if (err?.code === 'TAVERN_PLUGIN_NOT_FOUND' || String(err?.message || '').includes('NOT_FOUND')) {
                            throw new Error(t.offscreenPhase2Missing)
                          }
                          throw err
                        }
                      })
                      if (res && mountedRef.current) {
                        const tick = res.tickResult
                        if (tick?.skipped) {
                          setNotice(tick.reason || t.offscreenSkippedFallback)
                        } else if (Array.isArray(tick?.logs) && tick.logs.length > 0) {
                          setNotice(t.offscreenDoneNotice(tick.logs.length, tick.hooksAdded || 0))
                        } else if (tick?.error) {
                          setError(tick.error)
                        } else {
                          setNotice(t.offscreenDoneSimple)
                        }
                      }
                    } finally {
                      if (mountedRef.current) setOffscreenRunning(false)
                    }
                  }
                }, offscreenRunning ? t.triggeringNow : t.triggerNow),
                pendingHooks.length > 0 && h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm is-danger',
                  disabled: busy || offscreenRunning,
                  onClick: () => runAction(async () => {
                    try {
                      return await ui.callHost(`${PLUGIN_ID}/clear-hooks`, { gameId })
                    } catch (err) {
                      if (err?.code === 'TAVERN_PLUGIN_NOT_FOUND' || String(err?.message || '').includes('NOT_FOUND')) {
                        throw new Error(t.clearHooksPhase2Missing)
                      }
                      throw err
                    }
                  }, t.clearedHooksToast)
                }, t.clearAllHooks)
              )
            ),
            pendingHooks.length === 0
              ? h('div', { className: 'gdm-muted' }, t.noPendingHooks)
              : pendingHooks.slice(-8).map((hook, idx) => {
                  const hookKey = hook.id || String(idx)
                  const peeked = Boolean(peekHooks[hookKey])
                  const masked = state.antiSpoiler === true && !peeked
                  return h('div', { key: hookKey, className: 'gdm-note-item' },
                    h('div', { className: 'gdm-row' },
                      h('div', { className: 'gdm-row-start' },
                        h('strong', null, cleanStr(hook.actorName || hook.charName) || t.offscreenDefaultName),
                        hook.createdAtTurn ? h('span', { className: 'gdm-muted' }, t.roundLabel(hook.createdAtTurn)) : null
                      ),
                      h('div', { className: 'gdm-row-start' },
                        state.antiSpoiler === true && h('button', {
                          type: 'button',
                          className: 'gdm-btn is-sm',
                          onClick: () => setPeekHooks(prev => ({ ...prev, [hookKey]: !prev[hookKey] }))
                        }, peeked ? t.hide : t.peek),
                        hook.id && h('button', {
                          type: 'button',
                          className: 'gdm-btn is-sm',
                          disabled: busy || offscreenRunning,
                          onClick: () => runAction(
                            () => ui.callHost(`${PLUGIN_ID}/clear-hooks`, { gameId, hookId: hook.id }),
                            t.dismissedHookToast
                          )
                        }, t.dismissHook)
                      )
                    ),
                    h('span', { className: masked ? 'gdm-spoiler-mask' : '' }, cleanStr(hook.text || hook.summary))
                  )
                })
          )
        )
      } else {
        const styleOptions = [
          ['warm', t.styleWarmName, t.styleWarmDesc],
          ['glass', t.styleGlassName, t.styleGlassDesc],
          ['director', t.styleDirectorName, t.styleDirectorDesc]
        ]
        tabContent = h('div', { className: 'gdm-card' },
          h('h4', { className: 'gdm-section-title' }, t.uiStyleTitle),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            styleOptions.map(([key, label, desc]) =>
              h('button', {
                key,
                type: 'button',
                className: `gdm-style-opt${uiStyle === key ? ' is-active' : ''}`,
                onClick: () => prefStore.setStyle(key)
              },
                h('strong', { style: { fontSize: '12.5px' } }, label),
                h('span', { className: 'gdm-muted' }, desc)
              )
            )
          ),
          h('div', { className: 'gdm-char-drawer' },
            h('h4', { className: 'gdm-section-title' }, t.globalThrottleTitle),
            h('label', { className: 'gdm-label' },
              h('span', null, t.defaultActorModel),
              h(ModelSelect, {
                catalog: modelsData.catalog,
                value: state.defaultModel,
                defaultLabel: bgLabel,
                disabled: busy,
                ariaLabel: t.defaultActorModel,
                onChange: defaultModel => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                  gameId, patch: { defaultModel }
                }))
              })
            ),
            h('div', { className: 'gdm-row' },
              h('span', { className: 'gdm-muted' }, t.maxWakePerTurn),
              h('div', { className: 'gdm-row-start' },
                [1, 2, 3, 4, 5].map(num => h('button', {
                  key: num,
                  type: 'button',
                  disabled: busy,
                  className: `gdm-btn is-sm${Number(state.maxWakePerTurn || 3) === num ? ' is-primary' : ''}`,
                  onClick: () => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                    gameId, patch: { maxWakePerTurn: num }
                  }))
                }, String(num)))
              )
            ),
            !baseCard?.isBlankStage && h('div', { className: 'gdm-row' },
              h('div', { style: { flex: '1 1 180px' } },
                h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, t.ignoreBasePersona),
                h('div', { className: 'gdm-muted' }, t.ignoreBaseHint)
              ),
              h(ToggleSwitch, {
                checked: state.ignoreBasePersona === true,
                label: t.ignoreBasePersona,
                disabled: busy,
                onChange: ignoreBasePersona => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                  gameId, patch: { ignoreBasePersona }
                }))
              })
            )
          ),
          h('div', { className: 'gdm-char-drawer' },
            h('div', { className: 'gdm-row' },
              h('h4', { className: 'gdm-section-title' }, t.blankStageSectionTitle),
              blankStageStatus && h('span', {
                className: `gdm-pill ${blankStageStatus.installed ? 'is-ok' : 'is-warn'}`
              }, blankStageStatus.installed ? t.blankStageStatusInstalled : t.blankStageStatusMissing)
            ),
            h('div', { className: 'gdm-muted' }, t.blankStageSectionDesc),
            h('div', { className: 'gdm-row-start' },
              blankStageStatus?.canAutoInstall !== false && h('button', {
                type: 'button',
                className: `gdm-btn is-sm${blankStageStatus?.installed ? '' : ' is-primary'}`,
                disabled: busy || installingStage,
                onClick: () => void handleInstallBlankStage(Boolean(blankStageStatus?.installed))
              }, installingStage
                ? t.installingBlankStage
                : (blankStageStatus?.installed ? t.restoreBlankStageBtn : t.installBlankStageBtn)),
              h('a', {
                className: 'gdm-btn is-sm',
                href: stageDownloadUrl,
                download: 'group-dm-blank-stage.json',
                style: { textDecoration: 'none' }
              }, t.downloadBlankStageBtn)
            )
          )
        )
      }

      const handleSpotlightMove = event => {
        try {
          if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        } catch {}
        const band = event?.currentTarget
        if (!band || typeof band.getBoundingClientRect !== 'function' || !band.style?.setProperty) return
        const rect = band.getBoundingClientRect()
        band.style.setProperty('--gdm-lx', `${event.clientX - rect.left}px`)
        band.style.setProperty('--gdm-ly', `${event.clientY - rect.top}px`)
      }

      return h('div', { className: 'gdm-root', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
        h(BgOrnamentsLayer, { sweeping: themeSweeping }),
        // Header Card
        h('div', { className: 'gdm-card gdm-spotlight-band', onPointerMove: handleSpotlightMove },
          h('div', { className: 'gdm-row' },
            h('div', null,
              h('div', { className: 'gdm-row-start' },
                h('span', { className: 'gdm-brand-seal', 'aria-hidden': 'true' }, h(TheaterIcon)),
                h('h3', { className: 'gdm-title' }, t.panelTitle),
                h('span', { className: `gdm-pill ${state.enabled ? 'is-ok' : ''}` }, state.enabled ? t.enabled : t.disabled)
              ),
              h('div', { className: 'gdm-muted' }, t.presentSummary(presentChars.length, characters.length))
            ),
            h('div', { className: 'gdm-row-start' },
              h('div', { className: 'gdm-seg', role: 'group', 'aria-label': 'Locale' },
                h('button', {
                  type: 'button',
                  className: `gdm-seg-btn${activeLocale === 'zh-TW' ? ' is-active' : ''}`,
                  onClick: () => switchLocale('zh-TW')
                }, '繁體'),
                h('button', {
                  type: 'button',
                  className: `gdm-seg-btn${activeLocale === 'zh-CN' ? ' is-active' : ''}`,
                  onClick: () => switchLocale('zh-CN')
                }, '简体')
              ),
              h(ToggleSwitch, {
                checked: state.enabled === true,
                label: t.enableLabel,
                disabled: busy,
                onChange: enabled => runAction(
                  () => ui.callHost(`${PLUGIN_ID}/update-settings`, { gameId, patch: { enabled } }),
                  enabled ? t.enabledToast : t.disabledToast
                )
              })
            )
          ),
          h('div', { className: 'gdm-row' },
            h('div', { className: 'gdm-seg', role: 'radiogroup', 'aria-label': t.outputMode },
              h('button', {
                type: 'button',
                role: 'radio',
                'aria-checked': state.outputMode !== 'bubbles' ? 'true' : 'false',
                disabled: busy,
                className: `gdm-seg-btn${state.outputMode !== 'bubbles' ? ' is-active' : ''}`,
                onClick: () => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                  gameId, patch: { outputMode: 'fused' }
                }))
              }, t.modeFused),
              h('button', {
                type: 'button',
                role: 'radio',
                'aria-checked': state.outputMode === 'bubbles' ? 'true' : 'false',
                disabled: busy,
                className: `gdm-seg-btn${state.outputMode === 'bubbles' ? ' is-active' : ''}`,
                onClick: () => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                  gameId, patch: { outputMode: 'bubbles' }
                }))
              }, t.modeBubbles)
            ),
            h('button', {
              type: 'button',
              disabled: busy,
              className: `gdm-btn is-sm${state.antiSpoiler ? ' is-primary' : ''}`,
              onClick: () => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                gameId, patch: { antiSpoiler: !state.antiSpoiler }
              }))
            }, `${state.antiSpoiler ? '🔒' : '🔓'} ${t.antiSpoiler}`)
          ),

          baseCard?.isBlankStage
            ? h('div', { className: 'gdm-notice-blank' }, t.blankStageBadge)
            : baseCard?.cardId
              ? h('div', { className: 'gdm-notice-warn' },
                  h('div', null, t.baseCardWarning(baseCard.name)),
                  h('div', { className: 'gdm-row' },
                    h('label', { className: 'gdm-row-start', style: { cursor: 'pointer' } },
                      h('input', {
                        type: 'checkbox',
                        checked: state.ignoreBasePersona === true,
                        disabled: busy,
                        onChange: e => runAction(() => ui.callHost(`${PLUGIN_ID}/update-settings`, {
                          gameId, patch: { ignoreBasePersona: Boolean(e.target.checked) }
                        }))
                      }),
                      h('span', { style: { fontWeight: 600 } }, t.ignoreBasePersona)
                    ),
                    h('div', { className: 'gdm-row-start' },
                      h('button', {
                        type: 'button',
                        className: 'gdm-btn is-sm is-primary',
                        disabled: busy || extractLoading,
                        onClick: () => void handleScanCard(baseCard.cardId, false)
                      }, t.extractBaseCardBtn),
                      blankStageStatus && blankStageStatus.installed === false && blankStageStatus.canAutoInstall !== false && h('button', {
                        type: 'button',
                        className: 'gdm-btn is-sm',
                        disabled: busy || installingStage,
                        onClick: () => void handleInstallBlankStage(false)
                      }, installingStage ? t.installingBlankStage : t.installBlankStageBtn)
                    )
                  )
                )
              : null
        ),

        error && h('div', { className: 'gdm-toast is-error', role: 'alert' }, error),
        notice && !error && h('div', { className: 'gdm-toast', role: 'status' }, notice),

        h(LiveThinkingBanner, { live, t }),

        characters.length > 0 && h('div', { className: 'gdm-quick-strip' },
          h('div', { className: 'gdm-muted', style: { fontSize: '11.5px', fontWeight: 600 } }, t.quickStripTitle),
          h('div', { className: 'gdm-strip-chips' },
            characters.map(c => {
              const isPresent = c.present !== false
              const accent = charAccentColor(c.id || c.name)
              return h('button', {
                key: c.id,
                type: 'button',
                disabled: busy,
                className: `gdm-strip-chip${isPresent ? '' : ' is-off'}`,
                style: isPresent ? { borderColor: accent } : undefined,
                onClick: () => runAction(() => ui.callHost(`${PLUGIN_ID}/update-character`, {
                  gameId, charId: c.id, patch: { present: !isPresent }
                }))
              },
                h(Avatar, { name: c.name, url: c.avatarUrl, color: accent, small: true }),
                h('span', null, c.name),
                h('span', {
                  className: 'gdm-strip-dot',
                  style: { background: isPresent ? 'var(--gdm-ok)' : 'var(--gdm-muted)' }
                })
              )
            })
          )
        ),

        // 3-Tab Switcher
        h('div', { className: 'gdm-tabs', role: 'tablist' },
          [
            ['cast', t.tabCast(characters.length)],
            ['offscreen', t.tabOffscreen(pendingHooks.length)],
            ['settings', t.tabSettings]
          ].map(([tabKey, label]) => h('button', {
            key: tabKey,
            type: 'button',
            role: 'tab',
            'aria-selected': activeTab === tabKey ? 'true' : 'false',
            className: `gdm-tab-btn${activeTab === tabKey ? ' is-active' : ''}`,
            onClick: () => setActiveTab(tabKey)
          }, label))
        ),

        tabContent
      )
    }

    function TurnActorCard({ actor, antiSpoiler, t }) {
      const [peek, setPeek] = React.useState(false)
      const thoughtMasked = antiSpoiler && !peek
      const accent = charAccentColor(actor.charId || actor.name)
      return h('div', { className: 'gdm-turn-actor-card', style: { borderLeft: `3px solid ${accent}` } },
        h('div', { className: 'gdm-row' },
          h('div', { className: 'gdm-row-start' },
            h(Avatar, { name: actor.name, url: actor.avatarUrl, color: accent }),
            h('strong', null, actor.name || actor.charId),
            actor.emotion ? h('span', { className: 'gdm-pill is-accent' }, actor.emotion) : null,
            actor.wantsToLeave ? h('span', { className: 'gdm-pill is-warn' }, t.hasWantsToLeave) : null
          ),
          !actor.ok ? h('span', { className: 'gdm-pill is-error' }, actor.error || t.responseFailed) : null
        ),
        actor.innerThought && h('div', { className: 'gdm-label' },
          h('div', { className: 'gdm-row' },
            h('span', null, t.innerThoughtLabel),
            antiSpoiler && h('button', {
              type: 'button',
              className: 'gdm-btn is-sm',
              onClick: () => setPeek(v => !v)
            }, peek ? t.hide : t.peek)
          ),
          h('div', { className: thoughtMasked ? 'gdm-spoiler-mask' : '' }, actor.innerThought)
        ),
        actor.actionAndSpeech && h('div', { className: 'gdm-label' },
          h('span', null, t.actionDraftLabel),
          h('div', { style: { color: 'var(--gdm-ink)' } }, actor.actionAndSpeech)
        ),
        actor.privateNoteUpdate && h('div', { className: 'gdm-label' },
          h('span', null, t.privateNoteDeltaLabel),
          h('div', { className: thoughtMasked ? 'gdm-spoiler-mask' : '' }, actor.privateNoteUpdate)
        )
      )
    }

    function VerbatimBubble({ actor, charId, content, antiSpoiler, t, staggerIndex = 0 }) {
      const [peek, setPeek] = React.useState(false)
      const name = actor?.name || charId || t.fallbackCharName
      const avatarUrl = actor?.avatarUrl || ''
      const emotion = actor?.emotion || ''
      const thought = actor?.innerThought || ''
      const note = actor?.privateNoteUpdate || ''
      const bodyText = cleanStr(content) || cleanStr(actor?.actionAndSpeech)
      const accent = charAccentColor(charId || actor?.charId || name)

      return h('div', {
        className: 'gdm-bubble',
        'data-char-id': charId || actor?.charId || '',
        style: { borderLeft: `3px solid ${accent}`, '--gdm-delay': `${staggerIndex * 110}ms` }
      },
        h(Avatar, { name, url: avatarUrl, color: accent, large: true }),
        h('div', { className: 'gdm-bubble-body' },
          h('div', { className: 'gdm-row' },
            h('div', { className: 'gdm-row-start' },
              h('strong', null, name),
              emotion ? h('span', { className: 'gdm-pill is-accent' }, emotion) : null,
              actor?.wantsToLeave ? h('span', { className: 'gdm-pill is-warn' }, t.wantsToLeave) : null
            ),
            actor && !actor.ok ? h('span', { className: 'gdm-pill is-error' }, actor.error || t.noResponse) : null
          ),
          bodyText
            ? (MarkdownText
                ? h(MarkdownText, { text: bodyText })
                : h('div', { className: 'gdm-bubble-text' }, bodyText))
            : null,
          (thought || note) && h('details', { className: 'gdm-turn-drawer', style: { marginTop: '4px' } },
            h('summary', null, t.thoughtAndNoteSummary),
            thought && h('div', { style: { marginTop: '6px' } },
              antiSpoiler && h('div', { className: 'gdm-row', style: { marginBottom: '4px' } },
                h('span', { className: 'gdm-muted' }, t.spoilerLockedHint),
                h('button', {
                  type: 'button',
                  className: 'gdm-btn is-sm',
                  onClick: () => setPeek(v => !v)
                }, peek ? t.hide : t.peek)
              ),
              h('div', { className: antiSpoiler && !peek ? 'gdm-spoiler-mask' : '' }, thought)
            ),
            note && h('div', {
              className: `gdm-muted${antiSpoiler && !peek ? ' gdm-spoiler-mask' : ''}`,
              style: { marginTop: '4px' }
            }, `${t.noteLinePrefix}${note}`)
          )
        )
      )
    }

    function createReceiptCache(ui) {
      const receipts = new Map() // `${gameId}:${turn}` -> { textVersion, stale, receipt }
      const gameStates = new Map() // gameId -> state
      const stateInflight = new Map() // gameId -> Promise
      const receiptInflight = new Map() // `${gameId}:${turn}` -> Promise
      const listeners = new Map() // gameId -> Set<fn>
      const watchedGames = new Set()

      function notify(gameId) {
        const set = listeners.get(gameId)
        if (!set) return
        for (const fn of set) {
          try { fn() } catch {}
        }
      }

      function ensureWatch(gameId) {
        if (!gameId || watchedGames.has(gameId)) return
        watchedGames.add(gameId)
        if (typeof ui.watchState === 'function') {
          ui.watchState(gameId, 'group-state', data => {
            if (data) {
              gameStates.set(gameId, data)
              notify(gameId)
            }
          })
          ui.watchState(gameId, 'group-turn-saved', payload => {
            if (payload && Number.isSafeInteger(Number(payload.turn))) {
              const key = `${gameId}:${payload.turn}`
              receipts.set(key, {
                textVersion: payload.textVersion || '',
                stale: false,
                receipt: payload.receipt || null
              })
              notify(gameId)
            }
          })
        }
      }

      function subscribe(gameId, fn) {
        ensureWatch(gameId)
        let set = listeners.get(gameId)
        if (!set) {
          set = new Set()
          listeners.set(gameId, set)
        }
        set.add(fn)
        return () => {
          set.delete(fn)
          if (set.size === 0) listeners.delete(gameId)
        }
      }

      async function fetchState(gameId) {
        if (!gameId) return null
        if (gameStates.has(gameId)) return gameStates.get(gameId)
        if (stateInflight.has(gameId)) return stateInflight.get(gameId)
        const p = Promise.resolve(ui.callHost(`${PLUGIN_ID}/state`, { gameId }))
          .then(st => {
            if (st) {
              gameStates.set(gameId, st)
              notify(gameId)
            }
            return st || null
          })
          .catch(() => null)
          .finally(() => { stateInflight.delete(gameId) })
        stateInflight.set(gameId, p)
        return p
      }

      async function fetchReceipt(gameId, turn, textVersion) {
        if (!gameId || !turn) return null
        const key = `${gameId}:${turn}`
        if (receiptInflight.has(key)) return receiptInflight.get(key)
        const p = Promise.resolve(ui.callHost(`${PLUGIN_ID}/turn-receipts`, {
          gameId,
          turn,
          ...(textVersion ? { textVersion } : {})
        }))
          .then(res => {
            if (res && typeof res === 'object') {
              receipts.set(key, {
                textVersion: res.textVersion || null,
                stale: Boolean(res.stale),
                receipt: res.receipt || null
              })
              notify(gameId)
              return res
            }
            return null
          })
          .catch(() => null)
          .finally(() => { receiptInflight.delete(key) })
        receiptInflight.set(key, p)
        return p
      }

      return {
        getState: gameId => gameStates.get(gameId) || null,
        getReceiptRecord: (gameId, turn) => receipts.get(`${gameId}:${turn}`) || null,
        subscribe,
        fetchState,
        fetchReceipt
      }
    }

    function OffscreenLogsDrawer({ logs, antiSpoiler, t }) {
      const [peek, setPeek] = React.useState(false)
      if (!Array.isArray(logs) || logs.length === 0) return null
      const masked = antiSpoiler && !peek
      return h('details', { className: 'gdm-turn-drawer' },
        h('summary', null, t.turnOffscreenTitle(logs.length)),
        antiSpoiler && h('div', { className: 'gdm-row', style: { marginTop: '6px' } },
          h('span', { className: 'gdm-muted' }, t.turnOffscreenMasked),
          h('button', {
            type: 'button',
            className: 'gdm-btn is-sm',
            onClick: () => setPeek(v => !v)
          }, peek ? t.hide : t.peek)
        ),
        h('div', { className: 'gdm-turn-actors' },
          logs.map((log, idx) => h('div', { key: `${log.charId || idx}-${idx}`, className: 'gdm-turn-actor-card' },
            h('div', { className: 'gdm-row' },
              h('div', { className: 'gdm-row-start' },
                h('strong', null, log.actorName || log.charName || log.charId),
                log.agendaTitle ? h('span', { className: 'gdm-pill' }, log.agendaTitle) : null
              ),
              h('span', { className: `gdm-pill ${log.completed ? 'is-ok' : 'is-accent'}` },
                t.progressText(log.progressBefore ?? 0, log.progressAfter ?? 0, log.max ?? 4, Boolean(log.completed))
              )
            ),
            log.summary && h('div', { className: masked ? 'gdm-spoiler-mask' : '' }, log.summary),
            log.interruptHook && h('div', {
              className: `gdm-muted${masked ? ' gdm-spoiler-mask' : ''}`
            }, `${t.hookCuePrefix}${log.interruptHook}`)
          ))
        )
      )
    }

    function GroupTurnView({ ui, cache, prefStore, gameId, turn, settled, streaming, greeting, text, textVersion, children }) {
      const [, setTick] = React.useState(0)
      const [uiStyle, setUiStyle] = React.useState(() => prefStore.getStyle())
      const [localLocale, setLocalLocale] = React.useState(() => prefStore.getLocale())

      React.useEffect(() => {
        return prefStore.subscribe(() => {
          setUiStyle(prefStore.getStyle())
          setLocalLocale(prefStore.getLocale())
        })
      }, [prefStore])

      React.useEffect(() => {
        if (!gameId || greeting) return undefined
        const unsub = cache.subscribe(gameId, () => setTick(t => t + 1))
        if (!cache.getState(gameId)) void cache.fetchState(gameId)
        return unsub
      }, [gameId, greeting])

      React.useEffect(() => {
        if (!gameId || !turn || turn < 1 || greeting) return
        const existing = cache.getReceiptRecord(gameId, turn)
        if (!existing || (settled && !existing.receipt)) {
          void cache.fetchReceipt(gameId, turn, textVersion)
        }
      }, [gameId, turn, settled, textVersion, greeting])

      if (greeting === true) return children ?? null

      const groupState = cache.getState(gameId)
      const record = cache.getReceiptRecord(gameId, turn)
      const receipt = record?.receipt || null
      const actors = Array.isArray(receipt?.actors) ? receipt.actors : []
      const offscreenLogs = Array.isArray(receipt?.offscreenLogs) ? receipt.offscreenLogs : []

      const fallbackActors = actors.length === 0 && Array.isArray(groupState?.characters)
        ? groupState.characters.map(c => ({
            charId: c.id,
            id: c.id,
            name: c.name,
            avatarUrl: c.avatarUrl || '',
            ok: true
          }))
        : []
      const fallbackParsed = actors.length === 0 ? parseBubbleSegments(text, fallbackActors) : null
      const hasMarkerFallback = Boolean(fallbackParsed?.hasMarkers)

      if (groupState && groupState.enabled === false && !hasMarkerFallback) return children ?? null
      if ((!receipt || (actors.length === 0 && offscreenLogs.length === 0)) && !hasMarkerFallback) {
        return children ?? null
      }

      const t = getDict(groupState?.locale || localLocale)
      const antiSpoiler = groupState?.antiSpoiler === true
      const outputMode = receipt?.outputMode || (hasMarkerFallback ? 'bubbles' : (groupState?.outputMode || 'fused'))

      if (actors.length === 0 && hasMarkerFallback) {
        const markersNotReady = streaming && !settled && !fallbackParsed.hasClosedMarker
        if (!markersNotReady) {
          return h('div', { className: 'gdm-turn', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
            fallbackParsed.segments.map((seg, idx) => {
              if (seg.type === 'narration') {
                return MarkdownText
                  ? h(MarkdownText, { key: `n-${idx}`, text: seg.text, streaming })
                  : h('div', { key: `n-${idx}`, className: 'gdm-narration' }, seg.text)
              }
              return h(VerbatimBubble, {
                key: `b-${seg.charId}-${idx}`,
                actor: seg.actor,
                charId: seg.charId,
                content: seg.content,
                antiSpoiler,
                t,
                staggerIndex: idx
              })
            }),
            h(OffscreenLogsDrawer, { logs: offscreenLogs, antiSpoiler, t })
          )
        }
      }

      if (actors.length === 0) {
        return h('div', { className: 'gdm-turn', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
          children || null,
          h(OffscreenLogsDrawer, { logs: offscreenLogs, antiSpoiler, t })
        )
      }

      if (outputMode === 'bubbles') {
        const parsed = parseBubbleSegments(text, actors)
        const markersNotReady = !parsed.hasMarkers || (streaming && !settled && !parsed.hasClosedMarker)

        if (markersNotReady) {
          return h('div', { className: 'gdm-turn', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
            children || (text ? h('div', { className: 'gdm-narration' }, text) : null),
            actors.map((actor, idx) => h(VerbatimBubble, {
              key: actor.charId,
              actor,
              charId: actor.charId,
              content: actor.actionAndSpeech,
              antiSpoiler,
              t,
              staggerIndex: idx
            })),
            h(OffscreenLogsDrawer, { logs: offscreenLogs, antiSpoiler, t })
          )
        }

        return h('div', { className: 'gdm-turn', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
          parsed.segments.map((seg, idx) => {
            if (seg.type === 'narration') {
              return MarkdownText
                ? h(MarkdownText, { key: `n-${idx}`, text: seg.text, streaming })
                : h('div', { key: `n-${idx}`, className: 'gdm-narration' }, seg.text)
            }
            return h(VerbatimBubble, {
              key: `b-${seg.charId}-${idx}`,
              actor: seg.actor,
              charId: seg.charId,
              content: seg.content,
              antiSpoiler,
              t,
              staggerIndex: idx
            })
          }),
          parsed.unplacedActors.map((actor, idx) => h(VerbatimBubble, {
            key: `u-${actor.charId}`,
            actor,
            charId: actor.charId,
            content: actor.actionAndSpeech,
            antiSpoiler,
            t,
            staggerIndex: parsed.segments.length + idx
          })),
          h(OffscreenLogsDrawer, { logs: offscreenLogs, antiSpoiler, t })
        )
      }

      // Fused mode
      return h('div', { className: 'gdm-turn', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
        children || null,
        h('details', { className: 'gdm-turn-drawer' },
          h('summary', null, t.turnDrawerTitle(actors.length)),
          h('div', { className: 'gdm-turn-actors' },
            actors.map(actor => h(TurnActorCard, {
              key: actor.charId,
              actor,
              antiSpoiler,
              t
            }))
          )
        ),
        h(OffscreenLogsDrawer, { logs: offscreenLogs, antiSpoiler, t })
      )
    }

    function GroupStatusSection({ ui, gameId, prefStore }) {
      const [state, setState] = React.useState(null)
      const [uiStyle, setUiStyle] = React.useState(() => prefStore.getStyle())
      const [localLocale, setLocalLocale] = React.useState(() => prefStore.getLocale())

      React.useEffect(() => {
        return prefStore.subscribe(() => {
          setUiStyle(prefStore.getStyle())
          setLocalLocale(prefStore.getLocale())
        })
      }, [prefStore])

      React.useEffect(() => {
        if (!gameId) return undefined
        let cancelled = false
        ui.callHost(`${PLUGIN_ID}/state`, { gameId }).then(st => {
          if (!cancelled && st) setState(st)
        }).catch(() => {})

        const off = typeof ui.watchState === 'function'
          ? ui.watchState(gameId, 'group-state', data => {
              if (!cancelled && data) setState(data)
            })
          : null

        return () => {
          cancelled = true
          try { off?.() } catch {}
        }
      }, [gameId])

      const t = getDict(state?.locale || localLocale)

      if (!state) {
        return h('div', { className: 'gdm-status', 'data-gdm-style': uiStyle },
          h('span', { className: 'gdm-muted' }, t.loading)
        )
      }

      const characters = Array.isArray(state.characters) ? state.characters : []
      const presentCount = characters.filter(c => c.present !== false).length
      const modeLabel = state.outputMode === 'bubbles' ? t.modeBubbles : t.modeFused
      let selectedTurnView = ''
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          selectedTurnView = window.localStorage.getItem('dsh-tavern-turn-view') || ''
        }
      } catch {}
      const viewMismatch = state.enabled === true && Boolean(selectedTurnView) && selectedTurnView !== `${PLUGIN_ID}:group-dm-view`

      return h('div', { className: 'gdm-status', 'data-gdm-style': uiStyle },
        h('span', { className: `gdm-pill ${state.enabled ? 'is-ok' : ''}` },
          state.enabled ? t.enabled : t.disabled
        ),
        h('span', { className: 'gdm-pill is-accent' }, modeLabel),
        h('span', { className: 'gdm-pill' }, t.presentSummary(presentCount, characters.length)),
        state.antiSpoiler ? h('span', { className: 'gdm-pill is-warn' }, t.antiSpoiler) : null,
        viewMismatch ? h('span', { className: 'gdm-pill is-warn' }, t.turnViewMismatchHint) : null
      )
    }

    function GroupOverlayDialog({ ui, gameId, prefStore, close }) {
      const [uiStyle, setUiStyle] = React.useState(() => prefStore.getStyle())
      const [localLocale, setLocalLocale] = React.useState(() => prefStore.getLocale())

      React.useEffect(() => prefStore.subscribe(() => {
        setUiStyle(prefStore.getStyle())
        setLocalLocale(prefStore.getLocale())
      }), [prefStore])

      const activeT = getDict(localLocale)
      return h('div', { className: 'gdm-overlay-dialog', 'data-gdm-style': uiStyle, onClick: spawnGdmRipple },
        h('div', { className: 'gdm-overlay-header' },
          h('strong', { className: 'gdm-serif' }, activeT.overlayTitle),
          h('button', { type: 'button', className: 'gdm-btn is-sm', onClick: close }, activeT.closeBtn)
        ),
        h('div', { className: 'gdm-overlay-body' },
          h(GroupDmPanel, { key: gameId, ui, gameId, visible: true, prefStore })
        )
      )
    }

    return {
      name: PLUGIN_ID,
      inject: ['tavernUi'],
      parseBubbleSegments,
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui) return

        const removeStyle = ensureStyle()
        ensureRippleStage()
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            try { removeStyle?.() } catch {}
            try {
              if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
                document.getElementById(RIPPLE_STAGE_ID)?.remove?.()
              }
            } catch {}
          })
        }

        const prefStore = createPrefStore()
        const receiptCache = createReceiptCache(ui)

        if (typeof ui.registerPanel === 'function') {
          ui.registerPanel({
            id: 'group-dm',
            title: '群聊剧场',
            render: ({ gameId, visible }) => h(GroupDmPanel, { key: gameId, ui, gameId, visible, prefStore })
          })
        }

        if (typeof ui.registerTurnView === 'function') {
          ui.registerTurnView({
            id: 'group-dm-view',
            label: '群聊剧场',
            render: props => (!props || props.greeting === true || !props.gameId)
              ? null
              : h(GroupTurnView, { ...props, ui, cache: receiptCache, prefStore })
          })
        }

        if (typeof ui.registerStatusSection === 'function') {
          ui.registerStatusSection({
            id: 'group-dm-status',
            title: '群聊剧场',
            render: ({ gameId }) => h(GroupStatusSection, { ui, gameId, prefStore })
          })
        }

        if (typeof ui.registerComposerAction === 'function') {
          ui.registerComposerAction({
            id: 'group-dm-open',
            label: '🎭 群聊劇場',
            when: () => true,
            run: ({ gameId }) => {
              if (typeof ui.openOverlay === 'function') {
                ui.openOverlay({
                  gameId,
                  dismissible: true,
                  render: ({ gameId: gid, close }) => h(GroupOverlayDialog, { ui, gameId: gid || gameId, prefStore, close })
                })
              }
            }
          })
        }
      }
    }
  }
})
