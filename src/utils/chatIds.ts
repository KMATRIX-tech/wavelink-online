/**
 * Deterministic direct-message conversation ID generator.
 * Always sorts both UIDs alphabetically so both participants compute the exact same ID.
 */
export const computeDmConversationId = (uidA: string, uidB: string): string => {
  const cleanA = String(uidA || '').trim();
  const cleanB = String(uidB || '').trim();
  if (!cleanA || !cleanB || cleanA === cleanB) return '';
  const sorted = [cleanA, cleanB].sort();
  return `dm_${sorted[0]}_${sorted[1]}`;
};

/**
 * Safely extracts the other participant's UID from a `dm_<uid1>_<uid2>` conversationId,
 * even if one of the UIDs contains underscores (e.g. `wavelink_support_bot`).
 * Returns empty string if `myUid` is not one of the two participants.
 */
export const getOtherDmParticipantId = (conversationId: string, myUid: string): string => {
  const cleanId = String(conversationId || '').trim();
  const cleanMyUid = String(myUid || '').trim();
  if (!cleanId || !cleanId.startsWith('dm_') || !cleanMyUid) return '';
  const body = cleanId.slice(3);
  if (body.startsWith(`${cleanMyUid}_`)) {
    const other = body.slice(cleanMyUid.length + 1);
    return other && other !== cleanMyUid ? other : '';
  }
  if (body.endsWith(`_${cleanMyUid}`)) {
    const other = body.slice(0, body.length - (cleanMyUid.length + 1));
    return other && other !== cleanMyUid ? other : '';
  }
  return '';
};
