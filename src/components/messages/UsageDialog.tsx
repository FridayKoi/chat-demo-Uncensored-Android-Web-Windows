import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import {
  COMPACTION_KEEP_ROUNDS,
  getCompactionPlan,
} from '../../services/chat/compaction.js'
import {
  clearSessionCompaction,
  compactSession,
  useChatStore,
} from '../../services/chat/store.js'
import {
  cacheHitRate,
  messageContextUsage,
  normalizeUsage,
  replyTps,
  summarizeSessionUsage,
} from '../../services/chat/usage.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeUsageDialog, useUsageDialog } from './usageDialogState.js'
import styles from './UsageDialog.module.css'

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`
  }
  return String(Math.round(value))
}

const formatPercent = (value: number | null): string => {
  if (value === null) {
    return '—'
  }
  if (value > 0 && value < 0.01) {
    return '<1%'
  }
  return `${Math.round(value * 100)}%`
}

const formatTps = (value: number | null): string =>
  value === null ? '—' : `${value >= 100 ? Math.round(value) : value.toFixed(1)}`

const UsageRow = ({
  label,
  value,
  strong = false,
}: {
  label: string
  value: string
  strong?: boolean
}) => (
  <div className={strong ? `${styles.row} ${styles.rowStrong}` : styles.row}>
    <span>{label}</span>
    <span>{value}</span>
  </div>
)

export const UsageDialog = () => {
  const t = useTranslate()
  const open = useUsageDialog((state) => state.open)
  const sessionId = useUsageDialog((state) => state.sessionId)
  const messageId = useUsageDialog((state) => state.messageId)
  const activeId = useChatStore((state) => state.activeId)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeContextWindow = useSettings((state) => {
    const active =
      state.providers.find((provider) => provider.id === state.activeProviderId) ??
      state.providers[0]
    return active?.contextWindow
  })
  const [confirming, setConfirming] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [compactionError, setCompactionError] = useState<string | null>(null)

  const message =
    session && messageId
      ? (session.messages.find(
          (item): item is AssistantMessage =>
            item.id === messageId && item.role === 'assistant'
        ) ?? null)
      : null

  useEffect(() => {
    if (open && (!message || sessionId !== activeId)) {
      closeUsageDialog()
    }
  }, [activeId, message, open, sessionId])

  useEffect(() => {
    if (!open) {
      setConfirming(false)
      setCompacting(false)
      setCompactionError(null)
    }
  }, [open])

  if (!open || !session || !message || sessionId !== activeId) {
    return null
  }

  const visible = getVisibleMessages(session)
  const assistants = visible.filter(
    (item): item is AssistantMessage => item.role === 'assistant'
  )
  const extraUsages = session.extraUsage?.length
    ? session.extraUsage
    : session.compaction?.usage
      ? [{ usage: session.compaction.usage, protocol: session.compaction.protocol }]
      : []
  const sessionSummary = summarizeSessionUsage(assistants, extraUsages)
  const latestWithUsage = [...assistants].reverse().find((item) => item.usage)
  const sessionContext = latestWithUsage
    ? messageContextUsage(latestWithUsage, activeContextWindow)
    : null
  const replyUsage = message.usage
    ? normalizeUsage(message.usage, message.usageProtocol ?? 'anthropic')
    : null
  const replyCacheRate = replyUsage ? cacheHitRate(replyUsage) : null
  const replyContext = messageContextUsage(message, activeContextWindow)
  const tps = replyTps(message)
  const searchUsage = message.searchUsage
    ? normalizeUsage(message.searchUsage, message.searchUsageProtocol ?? 'anthropic')
    : null
  const mainTotal = replyUsage ? replyUsage.promptTokens + replyUsage.outputTokens : 0
  const searchTotal = searchUsage ? searchUsage.promptTokens + searchUsage.outputTokens : 0
  const roundTotal = mainTotal + searchTotal
  const mainRequestCount = assistants.filter((item) => item.usage).length
  const searchRequestCount = assistants.filter((item) => item.searchUsage).length
  const compactionRequestCount = extraUsages.length
  const searchTokens = assistants.reduce((sum, item) => {
    if (!item.searchUsage) {
      return sum
    }
    const usage = normalizeUsage(
      item.searchUsage,
      item.searchUsageProtocol ?? 'anthropic'
    )
    return sum + usage.promptTokens + usage.outputTokens
  }, 0)
  const compactionTokens = extraUsages.reduce((sum, item) => {
    const usage = normalizeUsage(item.usage, item.protocol)
    return sum + usage.promptTokens + usage.outputTokens
  }, 0)
  const mainTokens = Math.max(
    0,
    sessionSummary.totalTokens - searchTokens - compactionTokens
  )
  const plan = getCompactionPlan(session)
  const compressed = Boolean(session.compaction)

  const runCompaction = async () => {
    setCompacting(true)
    setCompactionError(null)
    try {
      await compactSession(session.id)
      setConfirming(false)
      showToast({ key: 'compactionDone' })
    } catch (error) {
      setCompactionError(error instanceof Error ? error.message : String(error))
    } finally {
      setCompacting(false)
    }
  }

  return (
    <>
      <Modal
        sheet
        closable
        title={t('usageTitle')}
        className={styles.sheet}
        mainClassName={styles.main}
        onClose={closeUsageDialog}
      >
        <div className={styles.summaryRow}>
          <div className={styles.summaryChip}>
            <span className={styles.summaryValue}>{formatTps(tps)}</span>
            <span className={styles.summaryLabel}>{t('usageTps')}</span>
          </div>
          <div className={styles.summaryChip}>
            <span className={styles.summaryValue}>{formatPercent(replyCacheRate)}</span>
            <span className={styles.summaryLabel}>{t('usageCacheHit')}</span>
          </div>
          <div className={styles.summaryChip}>
            <span className={styles.summaryValue}>
              {formatPercent(replyContext ? replyContext.ratio : null)}
            </span>
            <span className={styles.summaryLabel}>{t('usageContext')}</span>
          </div>
        </div>

        {/* 本轮 */}
        <div className={styles.card}>
          <div className={styles.sectionTitle}>{t('usageThisReply')}</div>
          {replyUsage ? (
            <>
              <div className={styles.rows}>
                <UsageRow
                  label={t('usageInputCached')}
                  value={formatTokens(replyUsage.cachedTokens)}
                />
                <UsageRow
                  label={t('usageInputUncached')}
                  value={formatTokens(
                    Math.max(
                      0,
                      replyUsage.promptTokens -
                        replyUsage.cachedTokens -
                        replyUsage.cacheWriteTokens
                    )
                  )}
                />
                {replyUsage.cacheWriteTokens > 0 ? (
                  <UsageRow
                    label={t('usageCacheWrite')}
                    value={formatTokens(replyUsage.cacheWriteTokens)}
                  />
                ) : null}
                <UsageRow
                  label={t('usageOutput')}
                  value={formatTokens(replyUsage.outputTokens)}
                />
                <UsageRow label={t('usageTotal')} value={formatTokens(mainTotal)} strong />
              </div>
              {searchUsage ? (
                <div className={styles.subSection}>
                  <div className={styles.subTitle}>{t('usageSearchPrefetch')}</div>
                  <div className={styles.rows}>
                    {searchUsage.cachedTokens > 0 ? (
                      <UsageRow
                        label={t('usageInputCached')}
                        value={formatTokens(searchUsage.cachedTokens)}
                      />
                    ) : null}
                    <UsageRow
                      label={t('usageInputTokens')}
                      value={formatTokens(
                        Math.max(
                          0,
                          searchUsage.promptTokens -
                            searchUsage.cachedTokens -
                            searchUsage.cacheWriteTokens
                        )
                      )}
                    />
                    {searchUsage.cacheWriteTokens > 0 ? (
                      <UsageRow
                        label={t('usageCacheWrite')}
                        value={formatTokens(searchUsage.cacheWriteTokens)}
                      />
                    ) : null}
                    <UsageRow
                      label={t('usageOutput')}
                      value={formatTokens(searchUsage.outputTokens)}
                    />
                    <UsageRow
                      label={t('usageTotal')}
                      value={formatTokens(searchTotal)}
                      strong
                    />
                  </div>
                  <div className={styles.note}>{t('usageSearchPrefetchNote')}</div>
                  <UsageRow
                    label={t('usageRoundTotal')}
                    value={formatTokens(roundTotal)}
                    strong
                  />
                </div>
              ) : null}
            </>
          ) : (
            <div className={styles.empty}>{t('usageNoData')}</div>
          )}
        </div>

        {/* 当前分支累计 */}
        <div className={styles.card}>
          <div className={styles.sectionTitle}>{t('usageThisSession')}</div>
          <div className={styles.metricGrid}>
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {formatTokens(sessionSummary.totalTokens)}
              </span>
              <span className={styles.metricLabel}>{t('usageSessionTotal')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {formatTokens(sessionSummary.promptTokens)}
              </span>
              <span className={styles.metricLabel}>{t('usageInputTokens')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {formatTokens(sessionSummary.outputTokens)}
              </span>
              <span className={styles.metricLabel}>{t('usageOutput')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {formatPercent(sessionSummary.cacheHitRate)}
              </span>
              <span className={styles.metricLabel}>{t('usageCacheHit')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricValue}>
                {sessionContext
                  ? `${formatPercent(sessionContext.ratio)} · ${formatTokens(
                      sessionContext.used
                    )}/${formatTokens(sessionContext.window)}`
                  : t('usageContextUnknown')}
              </span>
              <span className={styles.metricLabel}>{t('usageContext')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricValue}>{sessionSummary.requestCount}</span>
              <span className={styles.metricLabel}>{t('usageRequests')}</span>
            </div>
          </div>
          <div className={styles.composition}>
            <span>
              {[
                `${t('usageMainRequests')} ${mainRequestCount}`,
                ...(searchRequestCount > 0
                  ? [`${t('usageSearchRequests')} ${searchRequestCount}`]
                  : []),
                ...(compactionRequestCount > 0
                  ? [`${t('usageCompactionRequests')} ${compactionRequestCount}`]
                  : []),
              ].join(' · ')}
            </span>
            <span>
              {[
                `${t('usageMainRequests')} ${formatTokens(mainTokens)}`,
                ...(searchTokens > 0
                  ? [`${t('usageSearchRequests')} ${formatTokens(searchTokens)}`]
                  : []),
                ...(compactionTokens > 0
                  ? [`${t('usageCompactionRequests')} ${formatTokens(compactionTokens)}`]
                  : []),
              ].join(' · ')}
            </span>
          </div>
        </div>

        {!activeContextWindow ? (
          <button
            type="button"
            className={styles.contextHint}
            onClick={() => {
              closeUsageDialog()
              openSettings('providers')
            }}
          >
            {t('usageConfigureContext')}
          </button>
        ) : null}

        <div className={styles.actions}>
          {compressed ? (
            <>
              <span className={styles.compressed}>{t('usageCompressed')}</span>
              <Button
                variant="outlined"
                size="m"
                onClick={() => {
                  clearSessionCompaction(session.id)
                  showToast({ key: 'compactionCleared' })
                }}
              >
                {t('usageUndoCompress')}
              </Button>
            </>
          ) : plan ? (
            <Button
              variant="outlined"
              size="m"
              disabled={streaming}
              onClick={() => setConfirming(true)}
            >
              {t('usageCompress')}
            </Button>
          ) : (
            <span className={styles.compactionHint}>{t('compactionTooShort')}</span>
          )}
        </div>
      </Modal>

      {confirming ? (
        <Modal
          title={t('compactionTitle')}
          onClose={() => {
            if (!compacting) {
              setConfirming(false)
            }
          }}
          footer={
            <div className={styles.confirmActions}>
              <Button
                variant="outlined"
                size="m"
                disabled={compacting}
                onClick={() => setConfirming(false)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                size="m"
                disabled={compacting}
                onClick={() => void runCompaction()}
              >
                {compacting ? t('compactionCompacting') : t('compactionConfirm')}
              </Button>
            </div>
          }
        >
          {plan ? (
            <div className={styles.confirmBody}>
              <p>
                {t('compactionDescription', {
                  count: plan.summarizedCount,
                  rounds: COMPACTION_KEEP_ROUNDS,
                })}
              </p>
              <p className={styles.warning}>{t('compactionCostHint')}</p>
              {compactionError ? <div className={styles.error}>{compactionError}</div> : null}
            </div>
          ) : null}
        </Modal>
      ) : null}
    </>
  )
}
