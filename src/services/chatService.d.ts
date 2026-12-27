import { DocumentReference, DocumentData, QuerySnapshot } from 'firebase/firestore';

export function resolveOtherParticipantId(
  chatOrId: string | Record<string, any> | null | undefined,
  myUid: string
): string;

export function getChatId(a: string, b: string): string;

export function getMessagePreviewText(
  text: string,
  extraFields?: Record<string, any>
): string;

export function sendMessage(
  fromUid: string,
  toUidOrChatId: string,
  text: string,
  extraFields?: Record<string, any>
): Promise<DocumentReference<DocumentData> | null>;

export function markChatRead(
  myUid: string,
  otherUidOrChatId: string
): Promise<void>;

export function markMessagesDelivered(
  myUid: string,
  otherUidOrChatId: string,
  messages: Array<Record<string, any>>
): Promise<number>;

export function markIncomingChatDelivered(
  myUid: string,
  chatId: string
): Promise<number>;

export function markMessagesRead(
  myUid: string,
  otherUidOrChatId: string,
  messages: Array<Record<string, any>>
): Promise<number>;

export function repairChatLastMessage(
  chatId: string
): Promise<{ lastMessage: string; lastMessageText: string; lastMessageAt?: string } | null>;

export function listenMessages(
  uidA: string,
  uidBOrChatId: string,
  callback: (messages: Array<Record<string, any>>, snapshot: QuerySnapshot<DocumentData> | null) => void,
  onError?: (error: any) => void,
  maxMessages?: number
): () => void;

export function listenUserChats(
  uid: string,
  callback: (chats: Array<Record<string, any>>, snapshot: QuerySnapshot<DocumentData>) => void,
  onError?: (error: any) => void
): () => void;

export function deleteMessageForMe(
  myUid: string,
  otherUidOrChatId: string,
  messageId: string
): Promise<void>;

export function deleteMessageForEveryone(
  myUid: string,
  otherUidOrChatId: string,
  messageId: string,
  isLastMessage?: boolean
): Promise<void>;
