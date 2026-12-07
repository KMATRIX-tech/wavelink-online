import React, { useState, useCallback, useMemo } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc
} from 'firebase/firestore';
import {
  db,
  auth,
  firebaseConfig,
  getAuthHeaders,
  setCachedUserProfile,
  cleanFirestoreData
} from '../firebase';
import { UserProfile } from '../types';
import {
  normalizeUsernameHandle,
  formatAtUsername,
  isPlaceholderUsername,
  validateChosenUsername
} from '../utils/usernameTransaction';
import { cachedApiFetchJson } from '../utils/apiClient';
import {
  ShieldCheck,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Database,
  Download,
  Play,
  Info,
  Edit3,
  Check,
  X,
  Terminal,
  Copy,
  UserCheck,
  Sparkles,
  FileText
} from 'lucide-react';

export interface CandidateEvidence {
  handleLower: string;
  formattedHandle: string;
  sourceTier: 1 | 2 | 3 | 4 | 5;
  sourceLabel: string;
  confidence: 'high' | 'medium' | 'low';
  occurrences: number;
  earliestTimestamp?: string;
}

export interface UsernameDryRunRow {
  uid: string;
  maskedEmail: string;
  displayName: string;
  currentUsername: string;
  usernameIsPlaceholder: boolean;
  isMatchedPlaceholderPattern: boolean;
  bestCandidate: string; // lowercase handle without @
  customOverrideCandidate?: string; // admin inline override
  sourceLabel: string;
  confidence: 'high' | 'medium' | 'low' | 'none';
  allCandidates: CandidateEvidence[];
  conflictUid: string | null;
  conflictDetail: string | null;
  selected: boolean;
  restoreStatus?: 'idle' | 'restoring' | 'restored' | 'error';
  restoreMessage?: string;
}

interface AdminUsernameRecoveryToolProps {
  initialUsers?: UserProfile[];
  onUsersUpdated?: (restoredMap: Record<string, { username: string; usernameLower: string }>) => void;
}

export function maskEmailAddress(email?: string | null): string {
  const raw = String(email || '').trim();
  if (!raw || !raw.includes('@')) return '—';
  const [local, domain] = raw.split('@');
  if (!local) return `***@${domain}`;
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function isUsableRecoveredCandidate(rawValue?: string | null): string | null {
  if (!rawValue || typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  // Ignore if it contains spaces and looks like a full sentence, or transform simple 1-word displayName
  const withoutAt = trimmed.replace(/^@+/, '');
  // Only accept candidate if it conforms to valid handle characters or simple single-token name
  const cleaned = normalizeUsernameHandle(withoutAt);
  if (!cleaned || cleaned.length < 3 || cleaned.length > 30) return null;
  if (!/^[a-z0-9._]{3,30}$/.test(cleaned)) return null;
  if (isPlaceholderUsername(cleaned, false)) return null;
  const genericNames = new Set([
    'user',
    'member',
    'waver',
    'creator',
    'guest',
    'anonymous',
    'unknown',
    'admin',
    'moderator',
    'support',
    'wavelink'
  ]);
  if (genericNames.has(cleaned)) return null;
  return cleaned;
}

export const AdminUsernameRecoveryTool: React.FC<AdminUsernameRecoveryToolProps> = ({
  onUsersUpdated
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [scanLog, setScanLog] = useState<string[]>([]);
  const [rows, setRows] = useState<UsernameDryRunRow[]>([]);
  const [showAllUsersToggle, setShowAllUsersToggle] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [showPitrHelper, setShowPitrHelper] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [isRestoringBatch, setIsRestoringBatch] = useState(false);
  const [batchSummary, setBatchSummary] = useState<{
    restored: number;
    skipped: number;
    failed: number;
  } | null>(null);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');

  // Keep track of all existing username owners across the whole DB to detect conflicts accurately
  const [existingOwnerByHandle, setExistingOwnerByHandle] = useState<Record<string, string>>({});
  const [rawUserDocsSnapshot, setRawUserDocsSnapshot] = useState<Record<string, any>[]>([]);
  const [rawUsernameDocsSnapshot, setRawUsernameDocsSnapshot] = useState<Record<string, any>[]>([]);

  const projectId = firebaseConfig.projectId || 'formal-photon-n48x0';
  const databaseId =
    firebaseConfig.firestoreDatabaseId ||
    'ai-studio-remixremixwaveli-0bcdbee7-e3d1-46ba-ab1a-3448613d34ac';

  const copyCommandText = (text: string, id: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd(null), 2200);
    }
  };

  // Download a local JSON backup of /users and /usernames directly in browser
  const handleDownloadJsonBackup = useCallback(async () => {
    try {
      let usersList = rawUserDocsSnapshot;
      let usernamesList = rawUsernameDocsSnapshot;
      if (usersList.length === 0) {
        const uSnap = await getDocs(query(collection(db, 'users'), limit(500)));
        usersList = uSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }
      if (usernamesList.length === 0) {
        const unSnap = await getDocs(query(collection(db, 'usernames'), limit(500))).catch(
          () => null
        );
        usernamesList = unSnap ? unSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
      }
      const backupPayload = {
        exportedAt: new Date().toISOString(),
        projectId,
        firestoreDatabaseId: databaseId,
        exportedBy: auth.currentUser?.email || auth.currentUser?.uid || 'admin',
        counts: {
          users: usersList.length,
          usernames: usernamesList.length
        },
        users: usersList,
        usernames: usernamesList
      };
      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], {
        type: 'application/json'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wavelink-users-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      console.error('[WaveLink Recovery Backup] Export failed:', err);
    }
  }, [rawUserDocsSnapshot, rawUsernameDocsSnapshot, projectId, databaseId]);

  // STEP 2: READ-ONLY DRY RUN SCAN
  const runRecoveryDryRun = useCallback(async () => {
    setIsScanning(true);
    setBatchSummary(null);
    const logs: string[] = [];
    const appendLog = (msg: string) => {
      logs.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
      setScanLog([...logs]);
    };

    try {
      appendLog(
        `Starting Read-Only Dry Run on project "${projectId}" (database: "${databaseId}"). Zero writes will be performed.`
      );

      // 1. Read /users collection
      const usersSnap = await getDocs(query(collection(db, 'users'), limit(500)));
      const allUsersRaw: Record<string, any>[] = usersSnap.docs.map((d) => ({
        ...d.data(),
        id: d.id
      }));
      setRawUserDocsSnapshot(allUsersRaw);
      appendLog(`Loaded ${allUsersRaw.length} user profile document(s) from /users.`);

      // 2. Read /usernames reservation collection
      const reservationsByUid: Record<string, string[]> = {};
      const handleOwnerMap: Record<string, string> = {};
      try {
        const usernamesSnap = await getDocs(query(collection(db, 'usernames'), limit(500)));
        const rawUsernames = usernamesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRawUsernameDocsSnapshot(rawUsernames);
        usernamesSnap.docs.forEach((docSnap) => {
          const data = docSnap.data();
          const handleLower = normalizeUsernameHandle(docSnap.id || data.usernameLower || data.username);
          const ownerUid = typeof data.uid === 'string' ? data.uid.trim() : '';
          if (handleLower && ownerUid) {
            handleOwnerMap[handleLower] = ownerUid;
            if (!reservationsByUid[ownerUid]) reservationsByUid[ownerUid] = [];
            reservationsByUid[ownerUid].push(handleLower);
          }
        });
        appendLog(
          `Loaded ${usernamesSnap.size} reservation document(s) from /usernames.`
        );
      } catch (e: any) {
        appendLog(`Note: /usernames collection check returned: ${e?.message || 'empty'}`);
      }

      // Also index current non-placeholder usernames from /users into handleOwnerMap
      allUsersRaw.forEach((u) => {
        const uid = String(u.id || '');
        const cleanCurrent = normalizeUsernameHandle(u.username || u.usernameLower || '');
        if (
          uid &&
          cleanCurrent &&
          !isPlaceholderUsername(u.username, u.usernameIsPlaceholder)
        ) {
          if (!handleOwnerMap[cleanCurrent]) {
            handleOwnerMap[cleanCurrent] = uid;
          }
        }
      });

      // 3. Query server-side /api/admin/username-recovery/server-map for cached username registrations & Admin Auth records
      const serverHandlesByUid: Record<string, string[]> = {};
      const serverHandlesByEmail: Record<string, string[]> = {};
      const serverAuthRecordsByUid: Record<
        string,
        { email?: string; displayName?: string }
      > = {};
      try {
        const headers = await getAuthHeaders();
        const res = await cachedApiFetchJson<{
          serverUsernameMap?: any[];
          authUsers?: any[];
        }>(
          'admin_username_recovery_server_map',
          '/api/admin/username-recovery/server-map',
          {
            method: 'POST',
            headers,
            ttlMs: 60_000
          }
        );
        if (res.ok) {
          const data = res.data;
          const entries = Array.isArray(data?.serverUsernameMap) ? data.serverUsernameMap : [];
          entries.forEach((entry: any) => {
            const h = isUsableRecoveredCandidate(entry?.username);
            if (!h) return;
            if (typeof entry?.uid === 'string' && entry.uid.trim()) {
              const u = entry.uid.trim();
              if (!serverHandlesByUid[u]) serverHandlesByUid[u] = [];
              if (!serverHandlesByUid[u].includes(h)) serverHandlesByUid[u].push(h);
            }
            if (typeof entry?.email === 'string' && entry.email.trim()) {
              const em = entry.email.trim().toLowerCase();
              if (!serverHandlesByEmail[em]) serverHandlesByEmail[em] = [];
              if (!serverHandlesByEmail[em].includes(h)) serverHandlesByEmail[em].push(h);
            }
          });
          const authRecs = Array.isArray(data?.authUsers) ? data.authUsers : [];
          authRecs.forEach((rec: any) => {
            if (typeof rec?.uid === 'string' && rec.uid) {
              serverAuthRecordsByUid[rec.uid] = {
                email: rec.email,
                displayName: rec.displayName
              };
            }
          });
          appendLog(
            `Queried server recovery cache: ${entries.length} cached username entry(ies), ${authRecs.length} Firebase Auth record(s).`
          );
        }
      } catch {
        appendLog('Server recovery cache optional check skipped (using Firestore sources).');
      }

      // 4. Scan denormalized collections in Firestore (posts, sparks, channels, groups, challenges)
      // Store evidence map: uid -> Map<handleLower, { count, label, earliestTs, tier, confidence }>
      const denormByUid: Record<
        string,
        Record<
          string,
          {
            count: number;
            sources: Set<string>;
            earliestTs?: string;
            confidence: 'high' | 'medium' | 'low';
          }
        >
      > = {};

      const recordDenormCandidate = (
        uid: string | undefined,
        rawCandidate: string | undefined,
        sourceName: string,
        confidence: 'high' | 'medium' | 'low',
        timestamp?: string
      ) => {
        if (!uid) return;
        const clean = isUsableRecoveredCandidate(rawCandidate);
        if (!clean) return;
        if (!denormByUid[uid]) denormByUid[uid] = {};
        if (!denormByUid[uid][clean]) {
          denormByUid[uid][clean] = {
            count: 0,
            sources: new Set(),
            earliestTs: timestamp,
            confidence
          };
        }
        const entry = denormByUid[uid][clean];
        entry.count += 1;
        entry.sources.add(sourceName);
        if (confidence === 'high') entry.confidence = 'high';
        else if (confidence === 'medium' && entry.confidence === 'low') {
          entry.confidence = 'medium';
        }
        if (
          timestamp &&
          (!entry.earliestTs || timestamp.localeCompare(entry.earliestTs) < 0)
        ) {
          entry.earliestTs = timestamp;
        }
      };

      // 4a. Posts
      try {
        const postsSnap = await getDocs(query(collection(db, 'posts'), limit(400)));
        postsSnap.docs.forEach((d) => {
          const p = d.data();
          const authorId = p.authorId || p.uid;
          if (p.authorUsername) {
            recordDenormCandidate(
              authorId,
              p.authorUsername,
              `posts.authorUsername`,
              'high',
              p.createdAt
            );
          }
          if (p.authorName && !String(p.authorName).includes(' ')) {
            recordDenormCandidate(
              authorId,
              p.authorName,
              `posts.authorName`,
              'medium',
              p.createdAt
            );
          }
        });
        appendLog(`Scanned ${postsSnap.size} post(s) for denormalized authorUsername/authorName.`);
      } catch {
        // ignore if empty
      }

      // 4b. Sparks
      try {
        const sparksSnap = await getDocs(query(collection(db, 'sparks'), limit(200)));
        sparksSnap.docs.forEach((d) => {
          const s = d.data();
          const authorId = s.authorId;
          if (s.authorUsername) {
            recordDenormCandidate(
              authorId,
              s.authorUsername,
              `sparks.authorUsername`,
              'high',
              s.createdAt
            );
          }
          if (s.authorName && !String(s.authorName).includes(' ')) {
            recordDenormCandidate(
              authorId,
              s.authorName,
              `sparks.authorName`,
              'medium',
              s.createdAt
            );
          }
        });
        appendLog(`Scanned ${sparksSnap.size} spark(s) for denormalized authorUsername.`);
      } catch {
        // ignore
      }

      // 4c. General Channel Messages & Announcements
      try {
        const genMsgsSnap = await getDocs(
          query(collection(db, 'channels', 'general', 'messages'), limit(250))
        );
        genMsgsSnap.docs.forEach((d) => {
          const m = d.data();
          if (m.senderUsername) {
            recordDenormCandidate(
              m.senderId,
              m.senderUsername,
              `channels/general/messages.senderUsername`,
              'high',
              m.createdAt
            );
          }
          if (m.senderName && !String(m.senderName).includes(' ')) {
            recordDenormCandidate(
              m.senderId,
              m.senderName,
              `channels/general/messages.senderName`,
              'medium',
              m.createdAt
            );
          }
        });
        appendLog(`Scanned ${genMsgsSnap.size} message(s) in channels/general/messages.`);
      } catch {
        // ignore
      }

      // 4d. Announcements & Support Tickets
      try {
        const annSnap = await getDocs(query(collection(db, 'announcements'), limit(100)));
        annSnap.docs.forEach((d) => {
          const a = d.data();
          if (a.authorUsername) {
            recordDenormCandidate(
              a.authorId,
              a.authorUsername,
              `announcements.authorUsername`,
              'high',
              a.createdAt
            );
          }
        });
      } catch {
        // ignore
      }

      setExistingOwnerByHandle(handleOwnerMap);

      // 5. Evaluate each user in /users in priority order 1 -> 5
      const computedRows: UsernameDryRunRow[] = [];

      for (const rawUser of allUsersRaw) {
        const uid = String(rawUser.id || '');
        if (!uid) continue;

        const currentUsername = String(rawUser.username || '');
        const emailLower = String(rawUser.email || '').trim().toLowerCase();
        const flagPlaceholder = rawUser.usernameIsPlaceholder === true;
        const patternPlaceholder = isPlaceholderUsername(currentUsername, flagPlaceholder);

        const candidateMap = new Map<string, CandidateEvidence>();

        const addCandidate = (
          rawVal: string | undefined | null,
          tier: 1 | 2 | 3 | 4 | 5,
          label: string,
          confidence: 'high' | 'medium' | 'low',
          occurrences = 1,
          earliestTimestamp?: string
        ) => {
          const clean = isUsableRecoveredCandidate(rawVal);
          if (!clean) return;
          // Do not suggest the exact same placeholder username they already have
          const currentClean = normalizeUsernameHandle(currentUsername);
          if (patternPlaceholder && clean === currentClean) return;

          const existing = candidateMap.get(clean);
          if (!existing) {
            candidateMap.set(clean, {
              handleLower: clean,
              formattedHandle: formatAtUsername(clean),
              sourceTier: tier,
              sourceLabel: label,
              confidence,
              occurrences,
              earliestTimestamp
            });
          } else {
            // Keep highest priority (lowest tier number) and combine labels
            if (tier < existing.sourceTier) {
              existing.sourceTier = tier;
            }
            if (
              confidence === 'high' ||
              (confidence === 'medium' && existing.confidence === 'low')
            ) {
              existing.confidence = confidence;
            }
            if (!existing.sourceLabel.includes(label)) {
              existing.sourceLabel = `${existing.sourceLabel} + ${label}`;
            }
            existing.occurrences += occurrences;
          }
        };

        // Priority 1: /usernames reservation collection & server registration map pointing to this uid
        const reservedHandles = reservationsByUid[uid] || [];
        reservedHandles.forEach((h) => {
          addCandidate(h, 1, 'usernames/{handle} reservation', 'high', 2);
        });
        const serverUidHandles = serverHandlesByUid[uid] || [];
        serverUidHandles.forEach((h) => {
          addCandidate(h, 1, 'server registration map (by uid)', 'high', 2);
        });
        if (emailLower && serverHandlesByEmail[emailLower]) {
          serverHandlesByEmail[emailLower].forEach((h) => {
            addCandidate(h, 1, 'server registration map (by email)', 'high', 2);
          });
        }

        // Priority 2: Other fields on /users/{uid}
        const otherProfileFields: Array<{ key: string; conf: 'high' | 'medium' }> = [
          { key: 'originalUsername', conf: 'high' },
          { key: 'chosenUsername', conf: 'high' },
          { key: 'previousUsername', conf: 'high' },
          { key: 'handle', conf: 'high' },
          { key: 'usernameLower', conf: 'high' },
          { key: 'displayName', conf: 'medium' },
          { key: 'name', conf: 'medium' }
        ];
        for (const f of otherProfileFields) {
          const val = rawUser[f.key];
          if (typeof val === 'string' && val.trim()) {
            // For displayName / name, if it's a single word or valid handle without spaces, high/medium
            const trimmedVal = val.trim();
            if ((f.key === 'displayName' || f.key === 'name') && trimmedVal.includes(' ')) {
              // Also offer underscore/compact version as medium/low candidate if no spaces handle exists
              const compact = trimmedVal.toLowerCase().replace(/[^a-z0-9._]/g, '');
              addCandidate(compact, 2, `users/${uid}.${f.key} (normalized)`, 'low', 1);
            } else {
              addCandidate(trimmedVal, 2, `users/${uid}.${f.key}`, f.conf, 1);
            }
          }
        }

        // Priority 3: Firebase Auth record (displayName, email local-part)
        const authRec = serverAuthRecordsByUid[uid];
        if (authRec?.displayName) {
          addCandidate(
            authRec.displayName,
            3,
            'Firebase Auth displayName',
            authRec.displayName.includes(' ') ? 'low' : 'medium',
            1
          );
        }
        const emailSource = authRec?.email || emailLower;
        if (emailSource && emailSource.includes('@')) {
          const localPart = emailSource.split('@')[0];
          // Check if displayName matches localPart (strong signal) or offer localPart as fallback
          const cleanDisplay = normalizeUsernameHandle(rawUser.displayName || '');
          const cleanLocal = normalizeUsernameHandle(localPart);
          const isDisplayMatch = Boolean(cleanDisplay && cleanDisplay === cleanLocal);
          addCandidate(
            localPart,
            3,
            isDisplayMatch
              ? 'Firebase Auth email local-part (matches displayName)'
              : 'Firebase Auth email local-part',
            isDisplayMatch ? 'medium' : 'low',
            1
          );
        }

        // Priority 4: Denormalized copies in Firestore (posts, comments, sparks, chats)
        const userDenorms = denormByUid[uid];
        if (userDenorms) {
          Object.entries(userDenorms).forEach(([handleLower, info]) => {
            addCandidate(
              handleLower,
              4,
              `${Array.from(info.sources).join(', ')} (${info.count}x)`,
              info.confidence,
              info.count,
              info.earliestTs
            );
          });
        }

        // Sort candidates by:
        // 1. Confidence (high > medium > low)
        // 2. Source Tier (1 < 2 < 3 < 4 < 5)
        // 3. Occurrences (higher first)
        const confRank = { high: 3, medium: 2, low: 1 };
        const sortedCandidates = Array.from(candidateMap.values()).sort((a, b) => {
          if (a.sourceTier !== b.sourceTier) {
            // Priority 1 & 4 with 'high' confidence beat Priority 3 'low' email prefix
            if (confRank[b.confidence] !== confRank[a.confidence]) {
              return confRank[b.confidence] - confRank[a.confidence];
            }
            return a.sourceTier - b.sourceTier;
          }
          if (confRank[b.confidence] !== confRank[a.confidence]) {
            return confRank[b.confidence] - confRank[a.confidence];
          }
          return b.occurrences - a.occurrences;
        });

        const top = sortedCandidates[0];
        const bestCandidate = top ? top.handleLower : '';
        const ownerOfBest = bestCandidate ? handleOwnerMap[bestCandidate] : null;
        const conflictUid =
          ownerOfBest && ownerOfBest !== uid ? ownerOfBest : null;

        computedRows.push({
          uid,
          maskedEmail: maskEmailAddress(rawUser.email),
          displayName: String(rawUser.displayName || 'WaveLink User'),
          currentUsername: currentUsername || '(empty)',
          usernameIsPlaceholder: flagPlaceholder,
          isMatchedPlaceholderPattern: patternPlaceholder,
          bestCandidate,
          sourceLabel: top ? top.sourceLabel : 'No automatic trace found (use PITR or manual edit)',
          confidence: top ? top.confidence : 'none',
          allCandidates: sortedCandidates,
          conflictUid,
          conflictDetail: conflictUid
            ? `Taken by UID ${conflictUid.slice(0, 8)}...`
            : null,
          // Pre-select only placeholder accounts that have a valid non-conflicting high/medium candidate
          selected: Boolean(
            patternPlaceholder &&
              bestCandidate &&
              !conflictUid &&
              (top?.confidence === 'high' || top?.confidence === 'medium')
          ),
          restoreStatus: 'idle'
        });
      }

      // Sort affected placeholder accounts to the top
      computedRows.sort((a, b) => {
        if (a.isMatchedPlaceholderPattern !== b.isMatchedPlaceholderPattern) {
          return a.isMatchedPlaceholderPattern ? -1 : 1;
        }
        const rank = { high: 3, medium: 2, low: 1, none: 0 };
        return rank[b.confidence] - rank[a.confidence];
      });

      const affectedCount = computedRows.filter((r) => r.isMatchedPlaceholderPattern).length;
      appendLog(
        `Dry-run complete: Found ${affectedCount} account(s) with generated placeholder usernames out of ${computedRows.length} total users. Nothing was modified.`
      );

      setRows(computedRows);
      setHasScanned(true);
    } catch (err: any) {
      appendLog(`Error during dry-run scan: ${err?.message || String(err)}`);
    } finally {
      setIsScanning(false);
    }
  }, [projectId, databaseId]);

  const checkConflictForHandle = useCallback(
    (uid: string, candidateRaw: string): { conflictUid: string | null; conflictDetail: string | null } => {
      const clean = normalizeUsernameHandle(candidateRaw);
      if (!clean) return { conflictUid: null, conflictDetail: null };
      const existingOwner = existingOwnerByHandle[clean];
      if (existingOwner && existingOwner !== uid) {
        return {
          conflictUid: existingOwner,
          conflictDetail: `Already owned by UID ${existingOwner.slice(0, 8)}...`
        };
      }
      // Also check if another selected row in the table is claiming the exact same candidate
      const duplicateInSelection = rows.find(
        (r) =>
          r.uid !== uid &&
          r.selected &&
          normalizeUsernameHandle(r.customOverrideCandidate ?? r.bestCandidate) === clean
      );
      if (duplicateInSelection) {
        return {
          conflictUid: duplicateInSelection.uid,
          conflictDetail: `Also selected for UID ${duplicateInSelection.uid.slice(0, 8)}... in this batch`
        };
      }
      return { conflictUid: null, conflictDetail: null };
    },
    [existingOwnerByHandle, rows]
  );

  const visibleRows = useMemo(() => {
    return rows.filter((r) => {
      if (!showAllUsersToggle && !r.isMatchedPlaceholderPattern) {
        return false;
      }
      if (searchFilter.trim()) {
        const q = searchFilter.trim().toLowerCase();
        const matchUid = r.uid.toLowerCase().includes(q);
        const matchCurrent = r.currentUsername.toLowerCase().includes(q);
        const matchCandidate = (r.customOverrideCandidate ?? r.bestCandidate)
          .toLowerCase()
          .includes(q);
        const matchName = r.displayName.toLowerCase().includes(q);
        const matchEmail = r.maskedEmail.toLowerCase().includes(q);
        return matchUid || matchCurrent || matchCandidate || matchName || matchEmail;
      }
      return true;
    });
  }, [rows, showAllUsersToggle, searchFilter]);

  const selectedRows = useMemo(() => {
    return rows.filter((r) => {
      if (!r.selected) return false;
      const targetHandle = normalizeUsernameHandle(
        r.customOverrideCandidate ?? r.bestCandidate
      );
      if (!targetHandle) return false;
      const { conflictUid } = checkConflictForHandle(r.uid, targetHandle);
      return !conflictUid;
    });
  }, [rows, checkConflictForHandle]);

  const handleToggleSelectRow = (uid: string) => {
    setRows((prev) =>
      prev.map((r) => (r.uid === uid ? { ...r, selected: !r.selected } : r))
    );
  };

  const handleSelectCandidateForRow = (uid: string, candidateLower: string, sourceLabel?: string) => {
    const clean = normalizeUsernameHandle(candidateLower);
    setRows((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const owner = clean ? existingOwnerByHandle[clean] : null;
        const conflictUid = owner && owner !== uid ? owner : null;
        return {
          ...r,
          customOverrideCandidate: clean,
          sourceLabel: sourceLabel || r.sourceLabel,
          conflictUid,
          conflictDetail: conflictUid ? `Taken by UID ${conflictUid.slice(0, 8)}...` : null,
          selected: Boolean(clean && !conflictUid)
        };
      })
    );
  };

  const handleSaveManualEdit = (uid: string) => {
    const validation = validateChosenUsername(editingValue);
    if (!validation.valid) {
      setRows((prev) =>
        prev.map((r) =>
          r.uid === uid
            ? { ...r, restoreStatus: 'error', restoreMessage: validation.error }
            : r
        )
      );
      return;
    }
    handleSelectCandidateForRow(
      uid,
      validation.cleanLower,
      'Admin verified manual entry'
    );
    setRows((prev) =>
      prev.map((r) =>
        r.uid === uid
          ? {
              ...r,
              confidence: 'high',
              restoreStatus: 'idle',
              restoreMessage: undefined
            }
          : r
      )
    );
    setEditingUid(null);
    setEditingValue('');
  };

  // STEP 3: RESTORE SELECTED USERS IN SMALL TRANSACTIONAL BATCHES
  const handleRestoreSelected = async () => {
    if (!backupConfirmed || selectedRows.length === 0 || isRestoringBatch) return;
    setIsRestoringBatch(true);
    setBatchSummary(null);

    const adminUser = auth.currentUser;
    const adminId = adminUser?.uid || 'admin';
    const adminEmail = adminUser?.email || 'keylanmbilinyi5@gmail.com';
    const adminName = adminUser?.displayName || 'Platform Owner';

    let restoredCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const restoredMap: Record<string, { username: string; usernameLower: string }> = {};
    const updatedOwnerMap = { ...existingOwnerByHandle };

    // Process in small batches of 3 with a 350ms pause so quota is never hit
    const BATCH_SIZE = 3;
    for (let i = 0; i < selectedRows.length; i += BATCH_SIZE) {
      const chunk = selectedRows.slice(i, i + BATCH_SIZE);

      for (const row of chunk) {
        const candidateLower = normalizeUsernameHandle(
          row.customOverrideCandidate ?? row.bestCandidate
        );
        const validation = validateChosenUsername(candidateLower);
        if (!validation.valid) {
          failedCount += 1;
          setRows((prev) =>
            prev.map((r) =>
              r.uid === row.uid
                ? {
                    ...r,
                    restoreStatus: 'error',
                    restoreMessage: validation.error || 'Invalid username format'
                  }
                : r
            )
          );
          continue;
        }

        setRows((prev) =>
          prev.map((r) =>
            r.uid === row.uid
              ? { ...r, restoreStatus: 'restoring', restoreMessage: 'Running transaction...' }
              : r
          )
        );

        try {
          const formattedAt = formatAtUsername(candidateLower);
          const nowIso = new Date().toISOString();
          const userRef = doc(db, 'users', row.uid);
          const newReservationRef = doc(db, 'usernames', candidateLower);

          let oldPlaceholderUsername = row.currentUsername;

          await runTransaction(db, async (tx) => {
            const [userSnap, reservationSnap] = await Promise.all([
              tx.get(userRef),
              tx.get(newReservationRef)
            ]);

            if (!userSnap.exists()) {
              throw new Error(`User document users/${row.uid} does not exist.`);
            }

            if (reservationSnap.exists()) {
              const ownerUid = reservationSnap.data()?.uid;
              if (ownerUid && ownerUid !== row.uid) {
                throw new Error(
                  `Conflict: @${candidateLower} is already reserved by UID ${ownerUid}.`
                );
              }
            }

            const userData = userSnap.data() || {};
            oldPlaceholderUsername = String(userData.username || row.currentUsername || '');
            const oldLower = normalizeUsernameHandle(
              userData.usernameLower || oldPlaceholderUsername
            );

            // If user had an old placeholder reservation doc, read & delete it if owned by them
            let oldReservationSnap = null;
            let oldReservationRef = null;
            if (oldLower && oldLower !== candidateLower) {
              oldReservationRef = doc(db, 'usernames', oldLower);
              oldReservationSnap = await tx.get(oldReservationRef);
            }

            // 1. Reserve /usernames/{candidateLower}
            tx.set(newReservationRef, {
              uid: row.uid,
              username: formattedAt,
              usernameLower: candidateLower,
              createdAt: reservationSnap.exists()
                ? reservationSnap.data()?.createdAt || nowIso
                : nowIso,
              updatedAt: nowIso,
              recoveredBy: adminEmail,
              recoveredSource: row.sourceLabel
            });

            // 2. Delete old placeholder reservation if owned by row.uid
            if (
              oldReservationRef &&
              oldReservationSnap &&
              oldReservationSnap.exists() &&
              oldReservationSnap.data()?.uid === row.uid
            ) {
              tx.delete(oldReservationRef);
            }

            // 3. Update /users/{uid}
            tx.update(userRef, {
              username: formattedAt,
              usernameLower: candidateLower,
              usernameIsPlaceholder: false,
              previousPlaceholderUsername: oldPlaceholderUsername,
              usernameRecoveredAt: nowIso,
              usernameRecoveredBy: adminEmail,
              usernameRecoveredSource: row.sourceLabel,
              updatedAt: nowIso
            });
          });

          // 4. Write audit log entry to /adminAuditLogs
          const auditId = `audit_username_restore_${row.uid}_${Date.now()}`;
          await setDoc(
            doc(db, 'adminAuditLogs', auditId),
            cleanFirestoreData({
              id: auditId,
              actorId: adminId,
              actorEmail: adminEmail,
              actorName: adminName,
              action: 'username_recovery_restore',
              targetId: row.uid,
              targetLabel: `${oldPlaceholderUsername} -> ${formattedAt}`,
              details: `Restored username for UID ${row.uid} from "${oldPlaceholderUsername}" to "${formattedAt}" (source: ${row.sourceLabel}, confidence: ${row.confidence})`,
              createdAt: nowIso
            })
          ).catch((auditErr) => {
            console.warn('[WaveLink Username Recovery] Audit log write warning:', auditErr);
          });

          // 5. Update in-memory user profile cache so posts & comments immediately show restored username
          const rawExisting = rawUserDocsSnapshot.find((u) => u.id === row.uid);
          if (rawExisting) {
            setCachedUserProfile(row.uid, {
              ...(rawExisting as UserProfile),
              id: row.uid,
              username: formattedAt,
              usernameLower: candidateLower,
              usernameIsPlaceholder: false
            });
          }

          updatedOwnerMap[candidateLower] = row.uid;
          restoredMap[row.uid] = {
            username: formattedAt,
            usernameLower: candidateLower
          };
          restoredCount += 1;

          setRows((prev) =>
            prev.map((r) =>
              r.uid === row.uid
                ? {
                    ...r,
                    currentUsername: formattedAt,
                    usernameIsPlaceholder: false,
                    isMatchedPlaceholderPattern: false,
                    selected: false,
                    restoreStatus: 'restored',
                    restoreMessage: `Restored to ${formattedAt} & reserved /usernames/${candidateLower}`
                  }
                : r
            )
          );
        } catch (err: any) {
          const msg = err?.message || String(err);
          if (msg.includes('Conflict:')) {
            skippedCount += 1;
          } else {
            failedCount += 1;
          }
          setRows((prev) =>
            prev.map((r) =>
              r.uid === row.uid
                ? {
                    ...r,
                    restoreStatus: 'error',
                    restoreMessage: msg
                  }
                : r
            )
          );
        }
      }

      if (i + BATCH_SIZE < selectedRows.length) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }

    setExistingOwnerByHandle(updatedOwnerMap);
    setBatchSummary({
      restored: restoredCount,
      skipped: skippedCount,
      failed: failedCount
    });
    if (onUsersUpdated && Object.keys(restoredMap).length > 0) {
      onUsersUpdated(restoredMap);
    }
    setIsRestoringBatch(false);
  };

  const gcloudBackupCommand = `gcloud firestore export gs://${projectId}.firebasestorage.app/backups/wavelink-$(date +%F-%H%M) \\
  --database="${databaseId}" \\
  --project="${projectId}"`;

  const gcloudPitrCheckCommand = `gcloud firestore databases describe \\
  --database="${databaseId}" \\
  --project="${projectId}" \\
  --format="value(pointInTimeRecoveryEnablement)"`;

  const pitrNodeSnippet = `// Read-only PITR snapshot check (run locally with Google Cloud credentials if PITR is enabled)
// Reads /users/{uid} at a timestamp BEFORE the wave#### overwrite without modifying live data:
const { Firestore, Timestamp } = require('@google-cloud/firestore');
const db = new Firestore({
  projectId: '${projectId}',
  databaseId: '${databaseId}'
});

async function readUserBeforeOverwrite(uid, isoTimestampBeforeOverwrite) {
  const readTime = Timestamp.fromDate(new Date(isoTimestampBeforeOverwrite));
  const snap = await db.collection('users').doc(uid).get({ readTime });
  console.log(uid, 'at', isoTimestampBeforeOverwrite, '->', snap.data()?.username);
}`;

  return (
    <div className="bg-white border border-[#EFECE6] rounded-3xl p-5 sm:p-7 shadow-sm space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#EFECE6] pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck size={13} />
              Safe Username Recovery &amp; Atomic Reservation Tool
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
              Step 2 Dry-Run (0 Writes) &rarr; Step 3 Approval-Gated Restore
            </span>
          </div>
          <h3 className="text-lg sm:text-xl font-extrabold text-[#1C1917]">
            Recover Overwritten Friends&apos; Usernames (&ldquo;wave####&rdquo; &rarr; Original Handle)
          </h3>
          <p className="text-xs text-[#57534E] max-w-3xl">
            Scans <code className="font-mono bg-stone-100 px-1.5 py-0.5 rounded text-[#1C1917]">/users</code> for generated placeholder handles (<code className="font-mono">wave####</code>, <code className="font-mono">waver_temp_*</code>, or <code className="font-mono">usernameIsPlaceholder: true</code>) and searches 5 historical sources in priority order without modifying any data until you tick the accounts and approve.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleDownloadJsonBackup}
            className="px-3.5 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-[#1C1917] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-stone-300/80"
          >
            <Download size={14} />
            <span>Download JSON Backup</span>
          </button>

          <button
            type="button"
            disabled={isScanning || isRestoringBatch}
            onClick={runRecoveryDryRun}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
          >
            {isScanning ? (
              <>
                <RefreshCw size={14} className="animate-spin" />
                <span>Running Dry-Run Scan...</span>
              </>
            ) : (
              <>
                <Search size={14} />
                <span>{hasScanned ? 'Re-Run Dry-Run Scan (0 Writes)' : 'Run Step 2 Dry-Run Scan (0 Writes)'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Mandatory Step 0: Backup & PITR Verification Card */}
      <div className="rounded-2xl bg-amber-50/90 border border-amber-200 p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-2.5">
            <Database size={18} className="text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs sm:text-sm font-extrabold text-amber-950">
                Before Restoring: Backup &amp; Point-in-Time Recovery (PITR) Checklist
              </h4>
              <p className="text-xs text-amber-900/90 mt-0.5">
                Step 2 (Dry-Run Scan) is 100% read-only. Before running Step 3 (Restore Selected), make sure you have a backup:
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowPitrHelper((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200/80 text-amber-950 text-[11px] font-bold border border-amber-300 transition flex items-center gap-1.5 cursor-pointer"
          >
            <Terminal size={13} />
            <span>{showPitrHelper ? 'Hide CLI & PITR Commands' : 'Show CLI Export & PITR Commands'}</span>
          </button>
        </div>

        <ul className="text-xs text-amber-950 space-y-1.5 list-disc list-inside pl-1">
          <li>
            <strong>Option A (Instant Browser Snapshot):</strong> Click{' '}
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="underline font-extrabold text-amber-900 hover:text-amber-700 cursor-pointer"
            >
              Download JSON Backup
            </button>{' '}
            above to save a full local copy of every <code className="font-mono">/users</code> and <code className="font-mono">/usernames</code> document right now.
          </li>
          <li>
            <strong>Option B (Firebase / Google Cloud Console PITR or Managed Export):</strong> Confirm Point-in-Time Recovery is enabled or run a managed Firestore export for database <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">{databaseId}</code> in project <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">{projectId}</code>.
          </li>
        </ul>

        {showPitrHelper && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2">
            <div className="bg-slate-900 text-slate-100 rounded-xl p-3.5 text-[11px] font-mono space-y-2">
              <div className="flex items-center justify-between text-slate-400">
                <span>1. Managed Firestore Export &amp; PITR Status Check</span>
                <button
                  type="button"
                  onClick={() =>
                    copyCommandText(`${gcloudPitrCheckCommand}\n\n${gcloudBackupCommand}`, 'gcloud')
                  }
                  className="text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                >
                  {copiedCmd === 'gcloud' ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedCmd === 'gcloud' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-emerald-300 leading-relaxed">
                {gcloudPitrCheckCommand}
                {'\n\n'}
                {gcloudBackupCommand}
              </pre>
            </div>

            <div className="bg-slate-900 text-slate-100 rounded-xl p-3.5 text-[11px] font-mono space-y-2">
              <div className="flex items-center justify-between text-slate-400">
                <span>2. Priority #5 PITR Historical Read Helper (ReadTime Snapshot)</span>
                <button
                  type="button"
                  onClick={() => copyCommandText(pitrNodeSnippet, 'pitr')}
                  className="text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                >
                  {copiedCmd === 'pitr' ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedCmd === 'pitr' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-sky-200 leading-relaxed">
                {pitrNodeSnippet}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Scan Logs */}
      {scanLog.length > 0 && (
        <div className="rounded-2xl bg-slate-950 text-slate-200 p-3.5 text-[11px] font-mono space-y-1 max-h-36 overflow-y-auto border border-slate-800">
          {scanLog.map((line, idx) => (
            <div key={idx} className="leading-relaxed">
              {line}
            </div>
          ))}
        </div>
      )}

      {/* Dry-Run Table Controls */}
      {hasScanned && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-stone-50 p-3.5 rounded-2xl border border-[#EFECE6]">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400"
                />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filter by UID, current handle, candidate, name..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-white border border-stone-200 text-xs text-[#1C1917] focus:outline-none focus:border-[#2563EB] w-64 sm:w-72"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-[#57534E] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showAllUsersToggle}
                  onChange={(e) => setShowAllUsersToggle(e.target.checked)}
                  className="rounded border-stone-300 text-[#2563EB] focus:ring-[#2563EB]"
                />
                <span>
                  Show all users ({rows.length}) instead of only placeholder accounts (
                  {rows.filter((r) => r.isMatchedPlaceholderPattern).length})
                </span>
              </label>
            </div>

            <div className="flex items-center gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() =>
                  setRows((prev) =>
                    prev.map((r) => {
                      if (!showAllUsersToggle && !r.isMatchedPlaceholderPattern) return r;
                      const cand = normalizeUsernameHandle(
                        r.customOverrideCandidate ?? r.bestCandidate
                      );
                      const hasConflict = Boolean(
                        cand &&
                          existingOwnerByHandle[cand] &&
                          existingOwnerByHandle[cand] !== r.uid
                      );
                      return {
                        ...r,
                        selected: Boolean(cand && !hasConflict && r.restoreStatus !== 'restored')
                      };
                    })
                  )
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-[#1C1917] hover:bg-stone-100 cursor-pointer"
              >
                Select All Conflict-Free
              </button>
              <button
                type="button"
                onClick={() =>
                  setRows((prev) => prev.map((r) => ({ ...r, selected: false })))
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-[#57534E] hover:bg-stone-100 cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>

          {/* Dry Run Table */}
          <div className="overflow-x-auto rounded-2xl border border-[#EFECE6]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-stone-100/90 text-[#57534E] border-b border-[#EFECE6] text-[11px] font-extrabold uppercase tracking-wider">
                  <th className="py-3 px-3 w-10 text-center">Restore</th>
                  <th className="py-3 px-3">UID &amp; Account</th>
                  <th className="py-3 px-3">Current Username</th>
                  <th className="py-3 px-3">Recovered Candidate</th>
                  <th className="py-3 px-3">Where Found (Source)</th>
                  <th className="py-3 px-3">Confidence</th>
                  <th className="py-3 px-3">Conflict Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE6]">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#57534E]">
                      No accounts matched the current filter. Toggle &ldquo;Show all users&rdquo; to inspect every account in <code className="font-mono">/users</code>.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row) => {
                    const effectiveCandidate = normalizeUsernameHandle(
                      row.customOverrideCandidate ?? row.bestCandidate
                    );
                    const liveConflict = checkConflictForHandle(row.uid, effectiveCandidate);
                    const hasConflict = Boolean(liveConflict.conflictUid);
                    const canSelect = Boolean(
                      effectiveCandidate && !hasConflict && row.restoreStatus !== 'restored'
                    );

                    return (
                      <tr
                        key={row.uid}
                        className={`transition ${
                          row.restoreStatus === 'restored'
                            ? 'bg-emerald-50/50'
                            : row.selected
                            ? 'bg-blue-50/40'
                            : 'hover:bg-stone-50/80'
                        }`}
                      >
                        {/* Checkbox */}
                        <td className="py-3.5 px-3 text-center align-top">
                          <input
                            type="checkbox"
                            checked={row.selected && !hasConflict}
                            disabled={!canSelect || isRestoringBatch}
                            onChange={() => handleToggleSelectRow(row.uid)}
                            className="rounded border-stone-300 text-[#2563EB] focus:ring-[#2563EB] h-4 w-4 cursor-pointer disabled:opacity-40"
                          />
                        </td>

                        {/* UID & Masked Email */}
                        <td className="py-3.5 px-3 align-top space-y-1">
                          <div className="font-mono text-[11px] font-bold text-[#1C1917] break-all">
                            {row.uid}
                          </div>
                          <div className="text-[11px] font-semibold text-[#57534E]">
                            {row.displayName} &bull;{' '}
                            <span className="font-mono">{row.maskedEmail}</span>
                          </div>
                        </td>

                        {/* Current Username */}
                        <td className="py-3.5 px-3 align-top">
                          <div className="inline-flex items-center gap-1.5 font-mono font-bold text-xs px-2.5 py-1 rounded-lg bg-stone-100 text-[#1C1917]">
                            <span>{row.currentUsername}</span>
                          </div>
                          {row.isMatchedPlaceholderPattern && (
                            <div className="mt-1 text-[10px] font-extrabold text-amber-700 flex items-center gap-1">
                              <AlertTriangle size={11} />
                              <span>
                                {row.usernameIsPlaceholder
                                  ? 'Flagged Placeholder'
                                  : 'Generated wave#### pattern'}
                              </span>
                            </div>
                          )}
                        </td>

                        {/* Recovered Candidate + Inline Edit */}
                        <td className="py-3.5 px-3 align-top min-w-[210px]">
                          {editingUid === row.uid ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1">
                                <span className="text-stone-400 font-mono font-bold">@</span>
                                <input
                                  type="text"
                                  value={editingValue}
                                  onChange={(e) => setEditingValue(e.target.value)}
                                  placeholder="chosen_username"
                                  className="px-2 py-1 rounded-lg border border-blue-400 text-xs font-mono text-[#1C1917] w-36 focus:outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveManualEdit(row.uid)}
                                  className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                                  title="Save candidate"
                                >
                                  <Check size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUid(null);
                                    setEditingValue('');
                                  }}
                                  className="p-1.5 rounded-lg bg-stone-200 text-stone-700 hover:bg-stone-300 cursor-pointer"
                                  title="Cancel"
                                >
                                  <X size={12} />
                                </button>
                              </div>
                              <div className="text-[10px] text-[#57534E]">
                                3–30 chars: letters, numbers, <code className="font-mono">.</code> or <code className="font-mono">_</code>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2">
                                {effectiveCandidate ? (
                                  <span className="font-mono font-extrabold text-xs px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    @{effectiveCandidate}
                                  </span>
                                ) : (
                                  <span className="text-stone-400 italic text-xs">
                                    No candidate yet
                                  </span>
                                )}
                                {row.restoreStatus !== 'restored' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUid(row.uid);
                                      setEditingValue(effectiveCandidate);
                                    }}
                                    className="p-1 rounded-lg text-stone-500 hover:text-[#2563EB] hover:bg-stone-100 transition cursor-pointer"
                                    title="Specify or edit original username"
                                  >
                                    <Edit3 size={13} />
                                  </button>
                                )}
                              </div>

                              {/* Alternate candidates discovered */}
                              {row.allCandidates.length > 1 && (
                                <div className="flex items-center gap-1 flex-wrap pt-0.5">
                                  <span className="text-[10px] text-[#57534E]">Alt:</span>
                                  {row.allCandidates.map((cand) => {
                                    const isCurrentChoice =
                                      cand.handleLower === effectiveCandidate;
                                    return (
                                      <button
                                        key={cand.handleLower}
                                        type="button"
                                        onClick={() =>
                                          handleSelectCandidateForRow(
                                            row.uid,
                                            cand.handleLower,
                                            cand.sourceLabel
                                          )
                                        }
                                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-pointer transition ${
                                          isCurrentChoice
                                            ? 'bg-blue-600 text-white border-blue-600 font-bold'
                                            : 'bg-white text-[#57534E] border-stone-200 hover:border-stone-400'
                                        }`}
                                        title={`Source: ${cand.sourceLabel} (${cand.confidence})`}
                                      >
                                        @{cand.handleLower}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Where it was found */}
                        <td className="py-3.5 px-3 align-top max-w-[240px]">
                          <div className="text-xs font-semibold text-[#1C1917]">
                            {row.sourceLabel}
                          </div>
                          {row.restoreMessage && (
                            <div
                              className={`mt-1 text-[11px] font-bold ${
                                row.restoreStatus === 'restored'
                                  ? 'text-emerald-700'
                                  : row.restoreStatus === 'error'
                                  ? 'text-rose-600'
                                  : 'text-blue-600'
                              }`}
                            >
                              {row.restoreMessage}
                            </div>
                          )}
                        </td>

                        {/* Confidence */}
                        <td className="py-3.5 px-3 align-top">
                          {row.confidence === 'high' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-300">
                              High
                            </span>
                          )}
                          {row.confidence === 'medium' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-800 border border-amber-300">
                              Medium
                            </span>
                          )}
                          {row.confidence === 'low' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-stone-100 text-stone-700 border border-stone-300">
                              Low
                            </span>
                          )}
                          {row.confidence === 'none' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-stone-100 text-stone-400">
                              None
                            </span>
                          )}
                        </td>

                        {/* Conflict Status */}
                        <td className="py-3.5 px-3 align-top">
                          {row.restoreStatus === 'restored' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-extrabold text-xs">
                              <CheckCircle2 size={14} />
                              <span>Restored</span>
                            </span>
                          ) : !effectiveCandidate ? (
                            <span className="text-stone-400 text-[11px]">Awaiting input</span>
                          ) : hasConflict ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-rose-600 font-extrabold text-[11px]">
                                <AlertTriangle size={13} />
                                <span>Conflict (Skipped)</span>
                              </span>
                              <div className="text-[10px] text-rose-600">
                                {liveConflict.conflictDetail}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                              <CheckCircle2 size={13} />
                              <span>Available &amp; Safe</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* STEP 3: APPROVAL & RESTORE BAR */}
          <div className="rounded-2xl bg-slate-900 text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30 text-[10px] font-extrabold uppercase tracking-wider">
                  Step 3 — Restore After Approval
                </span>
                <span className="text-xs text-slate-300 font-semibold">
                  {selectedRows.length} conflict-free account(s) ticked for transactional restore
                </span>
              </div>
              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={backupConfirmed}
                  onChange={(e) => setBackupConfirmed(e.target.checked)}
                  className="rounded border-slate-600 text-emerald-500 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                />
                <span>
                  I confirm that I have downloaded a JSON backup or verified Firestore PITR, and I approve restoring the <strong>{selectedRows.length}</strong> selected account(s) in atomic transactions.
                </span>
              </label>
            </div>

            <button
              type="button"
              disabled={!backupConfirmed || selectedRows.length === 0 || isRestoringBatch}
              onClick={handleRestoreSelected}
              className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition flex items-center justify-center gap-2 cursor-pointer shadow-lg disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              {isRestoringBatch ? (
                <>
                  <RefreshCw size={15} className="animate-spin" />
                  <span>Restoring in Transactions...</span>
                </>
              ) : (
                <>
                  <UserCheck size={15} />
                  <span>Restore Selected ({selectedRows.length})</span>
                </>
              )}
            </button>
          </div>

          {batchSummary && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                <span>
                  Batch Restore Complete: <strong>{batchSummary.restored}</strong> restored &amp; reserved in <code className="font-mono">/usernames</code>,{' '}
                  <strong>{batchSummary.skipped}</strong> conflict(s) skipped,{' '}
                  <strong>{batchSummary.failed}</strong> error(s). All actions logged to <code className="font-mono">/adminAuditLogs</code>.
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
