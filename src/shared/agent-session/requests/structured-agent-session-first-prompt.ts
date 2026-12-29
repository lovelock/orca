import { withoutRecentChatsForTitle } from '../conversation-naming/recent-chats-title'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../journal/agent-session-journal-producer'
import { connectorMessageShownBlocks } from '../../connector-asker-prompt'
import { antigravityUserDisplayText } from '../view/messages/antigravity-orca-context-prefix'
import { claudeSavedPromptBlocks } from '../view/messages/claude-saved-prompt'
import { isStructuredAgentSessionCommandEntry } from './structured-agent-session-command-entry'
import { orcaDispatchTaskBodyOffset } from '../../orchestration/workers/orca-dispatch-status-prompt'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import { splitBotMentions } from '../../bots/turns/bot-mention-context'
import { namingMessageText } from '../../source-control/ai/naming/naming-message-text'
import { stripSentImagePromptMarkers } from '../../native-chat/transcript/images/native-chat-sent-image-prompt-markers'

export const STRUCTURED_CHAT_NAME_PROMPT_LIMIT = 4000

export function hasStructuredChatPromptText(prompt: string): boolean {
  return /[\p{L}\p{N}]/u.test(prompt)
}

import {
  formatThreadTitleContext,
  type ThreadTitleMessage
} from '../../source-control/ai/generation/thread-title-context'

export type StructuredChatNamingContext = {
  firstPrompt: string
  threadContext: string
  userMessageCount: number
}

function userItemPromptText(
  item: AgentJournalRenderItem,
  purpose: 'title' | 'submission'
): string | null {
  const body = item.body
  if (
    body.kind !== 'message' ||
    body.role !== 'user' ||
    !isRootAgentJournalItem(item) ||
    isStructuredAgentSessionCommandEntry(body) ||
    // Orca's own turns (a bot's kickoff, a card click, a takeover) are not what was asked.
    (body.origin !== undefined && body.origin !== 'connector')
  ) {
    return null
  }
  const agyUser = antigravityUserDisplayText(item)
  if (agyUser === null) {
    return null
  }
  const blocks =
    agyUser !== undefined
      ? [{ type: 'text' as const, text: agyUser }]
      : (claudeSavedPromptBlocks(item) ?? connectorMessageShownBlocks(body))
  const isWorkerTask = body.from?.orchestration?.message === 'task'
  const imageCount = blocks.filter((block) => block.type === 'image-ref').length
  let prompt = ''
  for (const block of blocks) {
    if (block.type === 'text') {
      if (prompt) {
        prompt += '\n'
      }
      const text = isWorkerTask
        ? block.text.slice(orcaDispatchTaskBodyOffset(block.text) ?? 0)
        : purpose === 'title'
          ? withoutRecentChatsForTitle(block.text)
          : block.text
      // A title names what was asked; `[Image #N]` only says where an image sat.
      prompt += sliceAtCodeUnitLimit(
        namingMessageText(
          splitBotMentions(stripSentImagePromptMarkers(text, imageCount))
            .map((part) => (typeof part === 'string' ? part : `@${part.name}`))
            .join('')
        ),
        STRUCTURED_CHAT_NAME_PROMPT_LIMIT - prompt.length
      )
      if (prompt.length >= STRUCTURED_CHAT_NAME_PROMPT_LIMIT) {
        break
      }
    }
  }
  return hasStructuredChatPromptText(prompt) ? prompt.trim() : null
}

function assistantItemText(item: AgentJournalRenderItem): string | null {
  const body = item.body
  if (
    body.kind !== 'message' ||
    body.role !== 'assistant' ||
    !isRootAgentJournalItem(item) ||
    isStructuredAgentSessionCommandEntry(body)
  ) {
    return null
  }
  let text = ''
  for (const block of body.blocks) {
    if (block.type === 'text') {
      if (text) {
        text += '\n'
      }
      text += sliceAtCodeUnitLimit(block.text, STRUCTURED_CHAT_NAME_PROMPT_LIMIT - text.length)
      if (text.length >= STRUCTURED_CHAT_NAME_PROMPT_LIMIT) {
        break
      }
    }
  }
  const trimmed = text.trim()
  return trimmed ? trimmed : null
}

export function buildStructuredChatNamingContext(
  items: readonly AgentJournalRenderItem[]
): StructuredChatNamingContext {
  const messages: ThreadTitleMessage[] = []
  let firstPrompt = ''
  let userMessageCount = 0
  for (const item of items) {
    const userText = userItemPromptText(item, 'title')
    if (userText !== null) {
      if (!firstPrompt) {
        firstPrompt = userText
      }
      userMessageCount += 1
      messages.push({ role: 'user', text: userText })
      continue
    }
    const assistantText = assistantItemText(item)
    if (assistantText !== null) {
      messages.push({ role: 'assistant', text: assistantText })
    }
  }
  return {
    firstPrompt,
    threadContext: formatThreadTitleContext(messages),
    userMessageCount
  }
}

export function firstStructuredAgentSessionPrompt(
  items: readonly AgentJournalRenderItem[],
  purpose: 'title' | 'submission' = 'title'
): string {
  for (const item of items) {
    const prompt = userItemPromptText(item, purpose)
    if (prompt !== null) {
      return prompt
    }
  }
  return ''
}
