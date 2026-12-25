import { browser } from '../../shared/browser.js';
import {
  DEFAULT_PROVIDER_ID,
  getProviderDescriptor,
  isValidProviderId,
  LLM_PROVIDERS,
  type LLMProviderId
} from '../../shared/llmProviders.js';
import type {
  AgentSettings,
  CardPrefs,
  ProviderConfigEntry,
  PublicSettingsSummary,
  ReasoningEffort
} from '../../shared/types.js';

const SETTINGS_KEY = 'webgent_settings_v1';
const CARD_PREFS_KEY = 'webgent_card_prefs_v1';

const DEFAULT_DESCRIPTOR = getProviderDescriptor(DEFAULT_PROVIDER_ID);

export const DEFAULT_SUBQ_INVOKE_URL = 'https://api.subq.ai/v1/chat/completions';
export const DEFAULT_SUBQ_MODEL = 'subq-savant-1.5';
export const DEFAULT_NIM_INVOKE_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
export const DEFAULT_NIM_MODEL = 'thinkingmachines/inkling-2-mini';
export const DEFAULT_CRT_SIZE = 72;

export const DEFAULT_SETTINGS: AgentSettings = {
  provider: DEFAULT_PROVIDER_ID,
  invokeUrl: DEFAULT_DESCRIPTOR.defaultInvokeUrl,
  model: DEFAULT_DESCRIPTOR.defaultModel,
  apiKey: '',
  providerConfigs: {},
  maxSteps: 16,
  maxCrawlPages: 10,
  temperature: 1,
  topP: 1,
  maxTokens: 2048,
  stream: true,
  reasoningEffort: 'high',
  hoverExpand: false,
  crtSize: DEFAULT_CRT_SIZE,
  showSteps: true
};

export const DEFAULT_CARD_PREFS: CardPrefs = {
  expanded: false,
  x: null,
  y: null,
  width: 396,
  height: 540
};

function sanitizeReasoningEffort(val: unknown, fallback: ReasoningEffort): ReasoningEffort {
  if (val === 'none' || val === 'low' || val === 'medium' || val === 'high') {
    return val;
  }
  return fallback;
}

function sanitizeProviderConfigs(
  rawConfigs: unknown
): Partial<Record<LLMProviderId, ProviderConfigEntry>> {
  if (!rawConfigs || typeof rawConfigs !== 'object') return {};
  const out: Partial<Record<LLMProviderId, ProviderConfigEntry>> = {};
  for (const descriptor of LLM_PROVIDERS) {
    const entry = (rawConfigs as Record<string, unknown>)[descriptor.id];
    if (entry && typeof entry === 'object') {
      const candidate = entry as Partial<ProviderConfigEntry>;
      out[descriptor.id] = {
        invokeUrl:
          typeof candidate.invokeUrl === 'string' && candidate.invokeUrl.trim()
            ? candidate.invokeUrl.trim()
            : descriptor.defaultInvokeUrl,
        model:
          typeof candidate.model === 'string' && candidate.model.trim()
            ? candidate.model.trim()
            : descriptor.defaultModel,
        apiKey: typeof candidate.apiKey === 'string' ? candidate.apiKey.trim() : ''
      };
    }
  }
  return out;
}

export async function getSettings(): Promise<AgentSettings> {
  const stored = await browser.storage.local.get(SETTINGS_KEY);
  const raw = stored[SETTINGS_KEY] as Partial<AgentSettings> | undefined;
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS, providerConfigs: {} };
  }

  const provider: LLMProviderId = isValidProviderId(raw.provider)
    ? raw.provider
    : DEFAULT_PROVIDER_ID;
  const descriptor = getProviderDescriptor(provider);
  const hasMatchingProvider = isValidProviderId(raw.provider);

  const rawModel = typeof raw.model === 'string' ? raw.model.trim() : '';
  const rawInvokeUrl = typeof raw.invokeUrl === 'string' ? raw.invokeUrl.trim() : '';
  const rawApiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';

  const providerConfigs = sanitizeProviderConfigs(raw.providerConfigs);
  if (hasMatchingProvider) {
    providerConfigs[provider] = {
      invokeUrl: rawInvokeUrl || providerConfigs[provider]?.invokeUrl || descriptor.defaultInvokeUrl,
      model: rawModel || providerConfigs[provider]?.model || descriptor.defaultModel,
      apiKey: rawApiKey || providerConfigs[provider]?.apiKey || ''
    };
  }

  const activeCfg = providerConfigs[provider];

  return {
    provider,
    invokeUrl:
      (hasMatchingProvider && (rawInvokeUrl || activeCfg?.invokeUrl)) ||
      descriptor.defaultInvokeUrl,
    model:
      (hasMatchingProvider && (rawModel || activeCfg?.model)) ||
      descriptor.defaultModel,
    apiKey: (hasMatchingProvider && (rawApiKey || activeCfg?.apiKey)) || '',
    providerConfigs,
    maxSteps: clampInt(raw.maxSteps, 2, 25, DEFAULT_SETTINGS.maxSteps),
    maxCrawlPages: clampInt(raw.maxCrawlPages, 1, 25, DEFAULT_SETTINGS.maxCrawlPages),
    temperature: clampFloat(raw.temperature, 0, 2, DEFAULT_SETTINGS.temperature),
    topP: clampFloat(raw.topP, 0.01, 1, DEFAULT_SETTINGS.topP),
    maxTokens: clampInt(raw.maxTokens, 256, 32768, DEFAULT_SETTINGS.maxTokens),
    stream: typeof raw.stream === 'boolean' ? raw.stream : DEFAULT_SETTINGS.stream,
    reasoningEffort: sanitizeReasoningEffort(
      raw.reasoningEffort,
      DEFAULT_SETTINGS.reasoningEffort
    ),
    hoverExpand:
      typeof raw.hoverExpand === 'boolean'
        ? raw.hoverExpand
        : DEFAULT_SETTINGS.hoverExpand,
    crtSize: clampInt(raw.crtSize, 48, 140, DEFAULT_SETTINGS.crtSize),
    showSteps:
      typeof raw.showSteps === 'boolean' ? raw.showSteps : DEFAULT_SETTINGS.showSteps
  };
}

export async function saveSettings(input: Partial<AgentSettings>): Promise<AgentSettings> {
  const current = await getSettings();
  const nextProvider: LLMProviderId = isValidProviderId(input.provider)
    ? input.provider
    : current.provider;
  const descriptor = getProviderDescriptor(nextProvider);

  const mergedConfigs: Partial<Record<LLMProviderId, ProviderConfigEntry>> = {
    ...(current.providerConfigs ?? {}),
    ...(input.providerConfigs ? sanitizeProviderConfigs(input.providerConfigs) : {})
  };

  const prevForTarget = mergedConfigs[nextProvider];
  const switchingProvider = nextProvider !== current.provider;

  const invokeUrl =
    typeof input.invokeUrl === 'string' && input.invokeUrl.trim()
      ? input.invokeUrl.trim()
      : switchingProvider
        ? prevForTarget?.invokeUrl || descriptor.defaultInvokeUrl
        : current.invokeUrl;

  const model =
    typeof input.model === 'string' && input.model.trim()
      ? input.model.trim()
      : switchingProvider
        ? prevForTarget?.model || descriptor.defaultModel
        : current.model;

  const apiKey =
    typeof input.apiKey === 'string'
      ? input.apiKey.trim()
      : switchingProvider
        ? prevForTarget?.apiKey || ''
        : current.apiKey;

  mergedConfigs[nextProvider] = { invokeUrl, model, apiKey };

  const next: AgentSettings = {
    provider: nextProvider,
    invokeUrl,
    model,
    apiKey,
    providerConfigs: mergedConfigs,
    maxSteps: clampInt(input.maxSteps, 2, 25, current.maxSteps),
    maxCrawlPages: clampInt(input.maxCrawlPages, 1, 25, current.maxCrawlPages),
    temperature: clampFloat(input.temperature, 0, 2, current.temperature),
    topP: clampFloat(input.topP, 0.01, 1, current.topP),
    maxTokens: clampInt(input.maxTokens, 256, 32768, current.maxTokens),
    stream: typeof input.stream === 'boolean' ? input.stream : current.stream,
    reasoningEffort: sanitizeReasoningEffort(input.reasoningEffort, current.reasoningEffort),
    hoverExpand:
      typeof input.hoverExpand === 'boolean' ? input.hoverExpand : current.hoverExpand,
    crtSize: clampInt(input.crtSize, 48, 140, current.crtSize),
    showSteps: typeof input.showSteps === 'boolean' ? input.showSteps : current.showSteps
  };

  await browser.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function isProviderConfigured(settings: AgentSettings): boolean {
  if (settings.apiKey.trim().length > 0) return true;
  if (settings.invokeUrl.trim().length > 0) {
    try {
      const parsed = new URL(settings.invokeUrl);
      return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    } catch {
      return false;
    }
  }
  return false;
}

export function toPublicSettingsSummary(settings: AgentSettings): PublicSettingsSummary {
  return {
    configured: isProviderConfigured(settings),
    provider: settings.provider,
    model: settings.model,
    maxSteps: settings.maxSteps,
    maxCrawlPages: settings.maxCrawlPages,
    hoverExpand: settings.hoverExpand,
    crtSize: settings.crtSize,
    showSteps: settings.showSteps
  };
}

export async function getCardPrefs(): Promise<CardPrefs> {
  const stored = await browser.storage.local.get(CARD_PREFS_KEY);
  const raw = stored[CARD_PREFS_KEY] as Partial<CardPrefs> | undefined;
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CARD_PREFS };
  }
  return {
    expanded: Boolean(raw.expanded),
    x: typeof raw.x === 'number' && Number.isFinite(raw.x) ? raw.x : null,
    y: typeof raw.y === 'number' && Number.isFinite(raw.y) ? raw.y : null,
    width: typeof raw.width === 'number' ? raw.width : DEFAULT_CARD_PREFS.width,
    height: typeof raw.height === 'number' ? raw.height : DEFAULT_CARD_PREFS.height
  };
}

export async function saveCardPrefs(input: Partial<CardPrefs>): Promise<CardPrefs> {
  const current = await getCardPrefs();
  const next: CardPrefs = {
    expanded: typeof input.expanded === 'boolean' ? input.expanded : current.expanded,
    x: input.x === null || typeof input.x === 'number' ? input.x : current.x,
    y: input.y === null || typeof input.y === 'number' ? input.y : current.y,
    width:
      typeof input.width === 'number' && Number.isFinite(input.width)
        ? Math.max(300, Math.min(1200, Math.round(input.width)))
        : current.width,
    height:
      typeof input.height === 'number' && Number.isFinite(input.height)
        ? Math.max(340, Math.min(1000, Math.round(input.height)))
        : current.height
  };
  await browser.storage.local.set({ [CARD_PREFS_KEY]: next });
  return next;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Number(val.toFixed(3))));
}
