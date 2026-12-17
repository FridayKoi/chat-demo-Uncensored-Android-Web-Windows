import clsx from 'clsx'
import { useState } from 'react'
import {
  IconEditOutline16,
  IconEyeOffOutline16,
  IconEyeOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { ApiError, testProviderConnection } from '../../services/api/client.js'
import { classifyApiError } from '../../services/api/errors.js'
import {
  DEFAULT_MODEL,
  addProvider,
  defaultApiBaseFor,
  defaultModelFor,
  isValidApiBase,
  normalizeApiBase,
  normalizeApiKey,
  normalizeModelName,
  normalizeProviderName,
  REASONING_MODES,
  removeProvider,
  setActiveProvider,
  updateProvider,
  useSettings,
  type OpenAIWireApi,
  type Provider,
  type ProviderProtocol,
  type ReasoningMode,
} from '../../services/settings.js'
import { editProvider, setSettingsPage } from './settingsDialogState.js'
import styles from './Settings.module.css'

type TestResult = { ok: boolean; text: string }

const maskKey = (apiKey: string): string =>
  apiKey ? `••••${apiKey.length > 8 ? apiKey.slice(-4) : ''}` : '—'

const protocolLabel = (protocol: ProviderProtocol): string =>
  protocol === 'openai' ? 'OpenAI' : 'Anthropic'

const reasoningModeLabelKey: Record<ReasoningMode, TranslationKey> = {
  auto: 'settingsProviderReasoningModeAuto',
  reasoning_effort: 'settingsProviderReasoningModeEffort',
  deepseek: 'settingsProviderReasoningModeDeepseek',
  qwen: 'settingsProviderReasoningModeQwen',
  thinking: 'settingsProviderReasoningModeThinking',
  openrouter: 'settingsProviderReasoningModeOpenRouter',
  none: 'settingsProviderReasoningModeNone',
}

/** 设置 → 服务商：保存多个协议 / API 地址 / Key / 模型，随时切换当前使用的一个。 */
export const ProvidersPanel = () => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const active = providers.find((provider) => provider.id === activeProviderId) ?? providers[0]
  const [deleting, setDeleting] = useState<Provider | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, TestResult>>({})

  const describeFailure = (cause: unknown): string => {
    if (classifyApiError(cause) === 'unauthorized') {
      return t('apiKeyInvalid')
    }
    if (classifyApiError(cause) === 'network') {
      return t('commonNetworkErrorToast')
    }
    return t('apiKeyVerificationFailed', {
      message:
        cause instanceof ApiError && cause.localMessage
          ? t(cause.localMessage.key, cause.localMessage.params)
          : cause instanceof Error
            ? cause.message
            : String(cause),
    })
  }

  const use = (provider: Provider) => {
    if (!provider.apiKey.trim()) {
      showToast({ key: 'settingsProviderNoKey', type: 'error' })
      return
    }
    setActiveProvider(provider.id)
    showToast({ key: 'settingsProviderSwitched' })
  }

  const test = async (provider: Provider) => {
    if (!provider.apiKey.trim()) {
      setResults((current) => ({
        ...current,
        [provider.id]: { ok: false, text: t('settingsProviderNoKey') },
      }))
      return
    }
    setTestingId(provider.id)
    setResults((current) => {
      const next: Record<string, TestResult> = {}
      for (const [id, result] of Object.entries(current)) {
        if (id !== provider.id) {
          next[id] = result
        }
      }
      return next
    })
    try {
      await testProviderConnection(
        provider.apiKey,
        provider.apiBase,
        provider.protocol,
        provider.model,
        provider.openaiApi
      )
      setResults((current) => ({
        ...current,
        [provider.id]: { ok: true, text: t('settingsProviderTestOk') },
      }))
    } catch (error) {
      setResults((current) => ({
        ...current,
        [provider.id]: { ok: false, text: describeFailure(error) },
      }))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <>
      <div className={styles.providerIntro}>
        <div className={styles.label}>{t('settingsProvidersLabel')}</div>
        <div className={styles.description}>{t('settingsProvidersDescription')}</div>
      </div>

      {providers.length ? (
        <div className={styles.providerList}>
          {providers.map((provider) => {
            const result = results[provider.id]
            return (
              <div
                key={provider.id}
                className={clsx(
                  styles.providerCard,
                  provider.id === active?.id && styles.providerCardActive
                )}
              >
                <div className={styles.providerTop}>
                  <div className={styles.providerName}>{provider.name}</div>
                  <span className={styles.providerProtocol}>
                    {protocolLabel(provider.protocol)}
                  </span>
                  {provider.id === active?.id ? (
                    <span className={styles.providerBadge}>{t('settingsProviderActive')}</span>
                  ) : null}
                  <div className={styles.providerActions}>
                    <IconButton
                      size="m"
                      icon={<IconEditOutline16 />}
                      tooltip={t('settingsProviderEdit')}
                      onClick={() => editProvider(provider.id)}
                    />
                    {provider.builtin ? null : (
                      <IconButton
                        size="m"
                        icon={<IconTrashOutline16 />}
                        tooltip={t('settingsProviderDelete')}
                        onClick={() => setDeleting(provider)}
                      />
                    )}
                  </div>
                </div>
                <div className={styles.providerMeta}>{provider.apiBase}</div>
                <div className={styles.providerMeta}>
                  {t('settingsProviderModel')}: {provider.model}
                  <span className={styles.providerDot}>·</span>
                  {t('settingsProviderKey')}: {maskKey(provider.apiKey)}
                </div>
                <div className={styles.providerFooter}>
                  {provider.id !== active?.id ? (
                    <Button
                      variant="outlined"
                      size="s"
                      className={styles.cellButton}
                      onClick={() => use(provider)}
                    >
                      {t('settingsProviderUse')}
                    </Button>
                  ) : null}
                  <Button
                    variant="outlined"
                    size="s"
                    className={styles.cellButton}
                    disabled={testingId === provider.id}
                    onClick={() => void test(provider)}
                  >
                    {testingId === provider.id
                      ? t('settingsProviderTesting')
                      : t('settingsProviderTest')}
                  </Button>
                  {result ? (
                    <span
                      className={clsx(
                        styles.providerStatus,
                        result.ok ? styles.providerStatusOk : styles.providerStatusError
                      )}
                    >
                      {result.text}
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className={styles.providerEmpty}>{t('settingsProvidersEmpty')}</div>
      )}

      <div className={styles.providerAddRow}>
        <Button variant="outlined" size="m" onClick={() => editProvider(null)}>
          {t('settingsProviderAdd')}
        </Button>
      </div>

      {deleting ? (
        <Modal
          title={t('settingsProviderDeleteTitle')}
          className={styles.deleteConfirm}
          onClose={() => setDeleting(null)}
          footer={
            <div className={styles.deleteActions}>
              <Button variant="outlined" autoFocus onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  removeProvider(deleting.id)
                  setDeleting(null)
                  setResults({})
                  showToast({ key: 'settingsProviderDeleted' })
                }}
              >
                {t('settingsProviderDelete')}
              </Button>
            </div>
          }
        >
          {t('settingsProviderDeleteDescription', { name: deleting.name })}
        </Modal>
      ) : null}
    </>
  )
}

/** 服务商编辑独立二级页：协议、基址、Key、模型与连接测试。 */
export const ProviderEditorPage = ({ providerId }: { providerId: string | null }) => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const provider = providerId ? providers.find((item) => item.id === providerId) ?? null : null
  const [name, setName] = useState(provider?.name ?? '')
  const [protocol, setProtocol] = useState<ProviderProtocol>(provider?.protocol ?? 'openai')
  const [openAIApi, setOpenAIApi] = useState<OpenAIWireApi>(provider?.openaiApi ?? 'chat')
  const [reasoningMode, setReasoningMode] = useState<ReasoningMode>(
    provider?.reasoningMode ?? 'auto'
  )
  const [extraBodyText, setExtraBodyText] = useState(
    provider?.extraBody ? JSON.stringify(provider.extraBody, null, 2) : ''
  )
  const [apiBase, setApiBase] = useState(provider?.apiBase ?? '')
  const [model, setModel] = useState(provider?.model ?? '')
  const [contextWindow, setContextWindow] = useState(
    provider?.contextWindow ? String(provider.contextWindow) : ''
  )
  // 打开已保存的服务商时直接回填 Key；默认仍遮蔽，右侧小眼睛可切换明文。
  const [apiKey, setApiKey] = useState(provider?.apiKey ?? '')
  const [showKey, setShowKey] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestResult | null>(null)

  const describeFailure = (cause: unknown): string => {
    if (classifyApiError(cause) === 'unauthorized') {
      return t('apiKeyInvalid')
    }
    if (classifyApiError(cause) === 'network') {
      return t('commonNetworkErrorToast')
    }
    return t('apiKeyVerificationFailed', {
      message:
        cause instanceof ApiError && cause.localMessage
          ? t(cause.localMessage.key, cause.localMessage.params)
          : cause instanceof Error
            ? cause.message
            : String(cause),
    })
  }

  const changeProtocol = (next: ProviderProtocol) => {
    setProtocol(next)
    setTestResult(null)
    setError(null)
  }

  /** 上下文窗口：全角数字转半角，去掉复制带入的空格/换行。 */
  const normalizeWindowInput = (value: string) =>
    value.normalize('NFKC').replace(/\s+/g, '')

  const test = async () => {
    const rawBase = normalizeApiBase(apiBase)
    const key = normalizeApiKey(apiKey) || normalizeApiKey(provider?.apiKey ?? '')
    const normalizedModel = normalizeModelName(model) || defaultModelFor(protocol)
    // 把修正后的值写回输入框，用户能直接看到“－/–/空格”被清理的结果。
    setApiBase(rawBase)
    setApiKey(normalizeApiKey(apiKey))
    setModel(normalizedModel)
    if (rawBase && !isValidApiBase(rawBase)) {
      setTestResult({ ok: false, text: t('settingsProviderUrlInvalid') })
      return
    }
    if (!key) {
      setTestResult({ ok: false, text: t('settingsProviderNoKey') })
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      await testProviderConnection(
        key,
        rawBase || defaultApiBaseFor(protocol),
        protocol,
        normalizedModel,
        openAIApi
      )
      setTestResult({ ok: true, text: t('settingsProviderTestOk') })
    } catch (cause) {
      setTestResult({ ok: false, text: describeFailure(cause) })
    } finally {
      setTesting(false)
    }
  }

  const save = () => {
    const rawBase = normalizeApiBase(apiBase)
    const normalizedModel = normalizeModelName(model) || defaultModelFor(protocol)
    const normalizedKey = normalizeApiKey(apiKey)
    const normalizedName = normalizeProviderName(name) || t('settingsProviderDefaultName')
    const rawWindow = normalizeWindowInput(contextWindow)
    setApiBase(rawBase)
    setModel(normalizedModel)
    setApiKey(normalizedKey)
    setContextWindow(rawWindow)
    if (rawBase && !isValidApiBase(rawBase)) {
      setError(t('settingsProviderUrlInvalid'))
      return
    }
    const parsedWindow = rawWindow ? Number(rawWindow) : undefined
    if (
      parsedWindow !== undefined &&
      (!Number.isFinite(parsedWindow) || parsedWindow <= 0)
    ) {
      setError(t('settingsProviderContextWindowInvalid'))
      return
    }
    let parsedExtraBody: Record<string, unknown> | undefined
    const rawExtraBody = extraBodyText.trim()
    if (rawExtraBody) {
      try {
        const parsed: unknown = JSON.parse(rawExtraBody)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setError(t('settingsProviderExtraBodyInvalid'))
          return
        }
        parsedExtraBody = parsed as Record<string, unknown>
      } catch {
        setError(t('settingsProviderExtraBodyInvalid'))
        return
      }
    }
    setExtraBodyText(parsedExtraBody ? JSON.stringify(parsedExtraBody, null, 2) : '')
    const key = normalizedKey || normalizeApiKey(provider?.apiKey ?? '')
    const input = {
      name: normalizedName,
      protocol,
      openaiApi: protocol === 'openai' ? openAIApi : undefined,
      reasoningMode: protocol === 'openai' ? reasoningMode : undefined,
      extraBody: protocol === 'openai' ? parsedExtraBody : undefined,
      apiBase: rawBase || defaultApiBaseFor(protocol),
      apiKey: key,
      model: normalizedModel,
      contextWindow: parsedWindow,
    }
    if (provider) {
      updateProvider(provider.id, input)
    } else {
      addProvider(input)
    }
    setSettingsPage('providers')
    showToast({ key: 'settingsProviderSaved' })
  }

  return (
    <div className={styles.providerEditorPage}>
      <div className={styles.providerIntro}>
        <div className={styles.label}>{t('settingsProviderProtocol')}</div>
        <div className={styles.description}>{t('settingsProviderFormDescription')}</div>
      </div>

      <div className={styles.protocolTabs} role="radiogroup" aria-label={t('settingsProviderProtocol')}>
        {(['anthropic', 'openai'] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={protocol === item}
            className={clsx(styles.protocolTab, protocol === item && styles.protocolTabActive)}
            onClick={() => changeProtocol(item)}
          >
            {item === 'anthropic'
              ? t('settingsProviderProtocolAnthropic')
              : t('settingsProviderProtocolOpenAI')}
          </button>
        ))}
      </div>

      <div className={styles.providerEditor}>
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsProviderName')}</span>
          <input
            className={styles.providerInput}
            value={name}
            placeholder={t('settingsProviderNamePlaceholder')}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            onBlur={() => setName(normalizeProviderName(name))}
          />
        </label>
        {protocol === 'openai' ? (
          <div className={styles.providerField}>
            <span className={styles.providerFieldLabel}>{t('settingsProviderOpenAIApi')}</span>
            <div
              className={styles.openAIApiTabs}
              role="radiogroup"
              aria-label={t('settingsProviderOpenAIApi')}
            >
              {(['chat', 'responses'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={openAIApi === item}
                  className={clsx(
                    styles.protocolTab,
                    openAIApi === item && styles.protocolTabActive
                  )}
                  onClick={() => {
                    setOpenAIApi(item)
                    setTestResult(null)
                    setError(null)
                  }}
                >
                  {item === 'chat'
                    ? t('settingsProviderOpenAIApiChat')
                    : t('settingsProviderOpenAIApiResponses')}
                </button>
              ))}
            </div>
            <div className={styles.providerHint}>{t('settingsProviderOpenAIApiHint')}</div>
          </div>
        ) : null}
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsProviderOrigin')}</span>
          <input
            className={styles.providerInput}
            value={apiBase}
            placeholder="https://..."
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setApiBase(event.target.value)}
            onBlur={() => setApiBase(normalizeApiBase(apiBase))}
          />
        </label>
        <div className={styles.providerHint}>{t('settingsProviderOriginHint')}</div>
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsProviderModel')}</span>
          <input
            className={styles.providerInput}
            value={model}
            placeholder={protocol === 'anthropic' ? DEFAULT_MODEL : 'gpt-4o-mini'}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setModel(event.target.value)}
            onBlur={() => setModel(normalizeModelName(model))}
          />
        </label>
        {protocol === 'openai' ? (
          <div className={styles.providerField}>
            <span className={styles.providerFieldLabel}>
              {t('settingsProviderReasoningMode')}
            </span>
            {openAIApi === 'chat' ? (
              <>
                <Select
                  ariaLabel={t('settingsProviderReasoningMode')}
                  className={styles.providerSelect}
                  value={reasoningMode}
                  options={REASONING_MODES.map((mode) => ({
                    value: mode,
                    label: t(reasoningModeLabelKey[mode]),
                  }))}
                  onChange={(next) => {
                    setReasoningMode(next)
                    setTestResult(null)
                    setError(null)
                  }}
                />
                <div className={styles.providerHint}>
                  {t('settingsProviderReasoningModeHint')}
                </div>
              </>
            ) : (
              <div className={styles.providerHint}>
                {t('settingsProviderReasoningModeResponsesHint')}
              </div>
            )}
          </div>
        ) : null}
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsProviderContextWindow')}</span>
          <input
            className={styles.providerInput}
            type="number"
            min={1}
            inputMode="numeric"
            value={contextWindow}
            placeholder="128000"
            autoComplete="off"
            onChange={(event) => setContextWindow(event.target.value)}
            onBlur={() => setContextWindow(normalizeWindowInput(contextWindow))}
          />
        </label>
        <div className={styles.providerHint}>{t('settingsProviderContextWindowHint')}</div>
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsProviderKey')}</span>
          <div className={styles.providerKeyRow}>
            <input
              className={clsx(
                styles.providerInput,
                styles.providerKeyInput,
                !showKey && styles.providerKeyMasked
              )}
              type="text"
              value={apiKey}
              placeholder={t('apiKeyPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setApiKey(event.target.value)}
              onBlur={() => setApiKey(normalizeApiKey(apiKey))}
            />
            <button
              type="button"
              className={styles.providerKeyToggle}
              aria-label={showKey ? t('hideApiKey') : t('showApiKey')}
              title={showKey ? t('hideApiKey') : t('showApiKey')}
              onClick={() => setShowKey((visible) => !visible)}
            >
              {showKey ? <IconEyeOffOutline16 /> : <IconEyeOutline16 />}
            </button>
          </div>
        </label>
        <div className={styles.providerHint}>{t('settingsProviderKeyHint')}</div>
        {protocol === 'openai' ? (
          <>
            <label className={styles.providerField}>
              <span className={styles.providerFieldLabel}>{t('settingsProviderExtraBody')}</span>
              <textarea
                className={clsx(styles.systemPrompt, styles.providerTextarea)}
                value={extraBodyText}
                placeholder={t('settingsProviderExtraBodyPlaceholder')}
                spellCheck={false}
                onChange={(event) => setExtraBodyText(event.target.value)}
              />
            </label>
            <div className={styles.providerHint}>{t('settingsProviderExtraBodyHint')}</div>
          </>
        ) : null}
        {protocol === 'openai' ? (
          <div className={styles.providerWarning}>{t('settingsProviderOpenAIHint')}</div>
        ) : (
          <div className={styles.providerWarning}>{t('settingsProviderAnthropicHint')}</div>
        )}
        {error ? <div className={styles.error}>{error}</div> : null}
        {testResult ? (
          <div className={clsx(styles.providerStatus, testResult.ok ? styles.providerStatusOk : styles.providerStatusError)}>
            {testResult.text}
          </div>
        ) : null}
        <div className={styles.providerFormActions}>
          <Button variant="outlined" size="m" onClick={() => setSettingsPage('providers')}>
            {t('cancel')}
          </Button>
          <Button variant="outlined" size="m" disabled={testing} onClick={() => void test()}>
            {testing ? t('settingsProviderTesting') : t('settingsProviderTest')}
          </Button>
          <Button variant="primary" size="m" onClick={save}>
            {t('settingsProviderSave')}
          </Button>
        </div>
      </div>
    </div>
  )
}
