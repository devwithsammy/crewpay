/** The conversation format CrewPay stores and the agent loop works with. No provider's wire format leaks past this folder. */
export interface TextBlock { type: 'text'; text: string }
export interface FileBlock { type: 'file'; mimeType: string; data: string }
/** `id` is ours and unique. `providerId` is what the model called it, and is only used when talking back to the model. */
export interface ToolUseBlock { type: 'tool_use'; id: string; name: string; input: unknown; providerId?: string }
export interface ToolResultBlock { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
/** Saved reasoning, which a model needs back unchanged while it works through tool calls. */
export interface ReasoningBlock { type: 'reasoning'; model: string; details: Record<string, unknown>[] }

export type AssistantBlock = TextBlock | ToolUseBlock | ReasoningBlock;
export type ApiMessage =
  | { role: 'user'; content: (TextBlock | FileBlock | ToolResultBlock)[] }
  | { role: 'assistant'; content: AssistantBlock[] };
export interface ApiTool { name: string; description: string; input_schema: Record<string, unknown> }

export interface ModelTurn { content: AssistantBlock[]; stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' }
export interface ModelRequest { system: string; tools: ApiTool[]; messages: ApiMessage[]; onText?: (delta: string) => void }

/** The seam between CrewPay and whatever answers: OpenRouter, the scripted demo, or a test. */
export interface ModelClient { complete(request: ModelRequest): Promise<ModelTurn> }
