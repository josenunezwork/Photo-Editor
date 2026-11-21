import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import type { AskMessage } from './askPresentationTypes';

export type AskSetReplyHandler = (reply: string, drafted: boolean, actionId?: string, savedPhotos?: readonly StoredAskSavedPhoto[]) => void;

/** Preparation and follow-ups keep the request that started them, even after another request arrives. */
export function retainAskSetRequestReply(messages: readonly AskMessage[], requestId: string, reply: string, drafted: boolean): readonly AskMessage[] {
  return messages.map(message => message.id === requestId && message.role === 'user' && !message.discarded
    ? { ...message, reply, replyDrafted: drafted, unkept: drafted } : message);
}

/** Button actions have their own entry; progress replaces only that action's words. */
export function retainAskSetActionReply(messages: readonly AskMessage[], actionId: string, reply: string, savedPhotos?: readonly StoredAskSavedPhoto[]): readonly AskMessage[] {
  const existing = messages.find(message => message.id === actionId && message.role === 'assistant');
  if (!reply && !savedPhotos?.length) return existing ? messages.filter(message => message !== existing) : messages;
  return existing ? messages.map(message => message === existing ? { ...message, text: reply, ...(savedPhotos ? { savedPhotos } : {}) } : message)
    : [...messages, { id: actionId, role: 'assistant', text: reply, ...(savedPhotos ? { savedPhotos } : {}) }];
}
