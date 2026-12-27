export interface ProviderPreset {
  id: string;
  vendor: string;
  badge: string;
  tone: 'emerald' | 'indigo' | 'sky' | 'violet' | 'blue' | 'amber' | 'slate' | 'teal';
  defaultName: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyPlaceholder: string;
  hint: string;
  jsonMode: boolean;
  thinking: '' | 'enabled' | 'disabled';
  local?: boolean;
}

function compatible(id: string, vendor: string, baseUrl: string, model: string,
  tone: ProviderPreset['tone'], local = false): ProviderPreset {
  return {
    id, vendor, badge: local ? 'Local' : 'API', tone, defaultName: vendor, baseUrl,
    defaultModel: model, models: model ? [model] : [], local, jsonMode: false, thinking: '',
    keyPlaceholder: local ? '按本机服务设置填写，可留空' : '填写 ' + vendor + ' API Key',
    hint: local ? '先启动本机服务，填写已加载的模型 ID。' : '使用 Chat Completions 兼容接口，模型 ID 以账号实际可用列表为准。',
  };
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    vendor: 'OpenAI GPT',
    badge: 'GPT',
    tone: 'emerald',
    defaultName: 'OpenAI GPT',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    models: ['gpt-5.4', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o3-mini'],
    keyPlaceholder: 'sk-proj-...',
    hint: 'OpenAI 官方接口，粘贴 API Key 即可开用 GPT 系列模型。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'gemini',
    vendor: 'Google Gemini',
    badge: 'Gemini',
    tone: 'indigo',
    defaultName: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-pro',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIzaSy...',
    hint: 'Google AI Studio 官方 OpenAI 兼容入口，直接填 Gemini API Key。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'deepseek',
    vendor: 'DeepSeek',
    badge: 'DeepSeek',
    tone: 'sky',
    defaultName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    hint: '深度求索官方接口，代码生成与规划性价比极高。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'openrouter',
    vendor: 'OpenRouter (Claude)',
    badge: 'Claude',
    tone: 'violet',
    defaultName: 'OpenRouter Claude',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4.1', 'google/gemini-2.5-pro', 'deepseek/deepseek-chat-v3-0324'],
    keyPlaceholder: 'sk-or-v1-...',
    hint: '统一网关，一把 Key 调用 Claude、GPT、Gemini 等主流模型。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'zhipu',
    vendor: '智谱 GLM',
    badge: 'GLM',
    tone: 'blue',
    defaultName: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    models: ['glm-4-plus', 'glm-4.5', 'glm-4-flash'],
    keyPlaceholder: '粘贴智谱开放平台 API Key',
    hint: '智谱 AI 官方接口，中文需求与架构规划稳定。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'qwen',
    vendor: '通义千问 Qwen',
    badge: 'Qwen',
    tone: 'amber',
    defaultName: '通义千问 Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen3-coder-plus',
    models: ['qwen3-coder-plus', 'qwen-max', 'qwen-plus'],
    keyPlaceholder: 'sk-...',
    hint: '阿里云百炼 DashScope 兼容接口，含 Qwen Coder 专用编码模型。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'kimi',
    vendor: 'Moonshot Kimi',
    badge: 'Kimi',
    tone: 'slate',
    defaultName: 'Moonshot Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-128k'],
    keyPlaceholder: 'sk-...',
    hint: '月之暗面官方接口，擅长长需求文档解析。',
    jsonMode: true,
    thinking: '',
  },
  {
    id: 'ollama',
    vendor: '本地 Ollama',
    badge: 'Local',
    tone: 'teal',
    defaultName: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:32b',
    models: ['qwen2.5-coder:32b', 'deepseek-r1:14b', 'llama3.3:70b'],
    keyPlaceholder: '本机服务无需填写密钥',
    hint: '本机离线推理，免 API Key 且数据不出本机。',
    jsonMode: true,
    thinking: '',
    local: true,
  },
  compatible('anthropic', 'Anthropic Claude', 'https://api.anthropic.com/v1', 'claude-sonnet-4-6', 'amber'),
  compatible('mistral', 'Mistral', 'https://api.mistral.ai/v1', 'mistral-small-latest', 'violet'),
  compatible('xai', 'xAI Grok', 'https://api.x.ai/v1', 'grok-4.6', 'slate'),
  compatible('groq', 'Groq', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile', 'amber'),
  compatible('minimax', 'MiniMax 国际', 'https://api.minimax.io/v1', 'MiniMax-M3', 'sky'),
  compatible('siliconflow', '硅基流动', 'https://api.siliconflow.cn/v1', 'deepseek-ai/DeepSeek-V3.2', 'indigo'),
  compatible('qianfan', '百度千帆', 'https://qianfan.baidubce.com/v2', 'ernie-4.0-turbo-8k', 'blue'),
  compatible('together', 'Together AI', 'https://api.together.ai/v1', 'moonshotai/Kimi-K3', 'violet'),
  compatible('cohere', 'Cohere', 'https://api.cohere.ai/compatibility/v1', 'command-a-plus-05-2026', 'emerald'),
  compatible('fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'accounts/fireworks/models/llama-v3p1-8b-instruct', 'amber'),
  compatible('lmstudio', 'LM Studio', 'http://127.0.0.1:1234/v1', '', 'teal', true),
  compatible('vllm', 'vLLM', 'http://127.0.0.1:8000/v1', '', 'teal', true),
];

export function detectPresetByUrl(baseUrl: string): ProviderPreset | undefined {
  try {
    const url = new URL(baseUrl);
    const normalize = (value: URL) => value.origin + value.pathname.replace(/\/+$/u, '');
    return PROVIDER_PRESETS.find(preset => normalize(url) === normalize(new URL(preset.baseUrl)));
  } catch {
    return undefined;
  }
}

export function uniqueProviderName(baseName: string, existingNames: string[]): string {
  const used = new Set(existingNames.map(n => n.trim()));
  if (!used.has(baseName)) return baseName;
  for (let i = 2; i <= 30; i += 1) {
    const candidate = `${baseName} ${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${baseName} ${Date.now() % 1000}`;
}
