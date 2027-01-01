import { browser } from '../../shared/browser.js';
import type {
  VaultEntryKind,
  VaultEntryMeta,
  VaultEntryPrivate,
  VaultSearchHit
} from '../../shared/types.js';

const VAULT_STORAGE_KEY = 'webgent_data_vault_v1';
const IDB_DB_NAME = 'webgent_vault_files_v1';
const IDB_STORE_NAME = 'files';

interface StoredVaultBlobRecord {
  uuid: string;
  fileName: string;
  mimeType: string;
  bytesBase64: string;
}

export interface VaultBlobBackend {
  put(record: StoredVaultBlobRecord): Promise<void>;
  get(uuid: string): Promise<StoredVaultBlobRecord | null>;
  delete(uuid: string): Promise<void>;
  clear(): Promise<void>;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'my',
  'user',
  'users',
  "user's",
  'personal',
  'data',
  'detail',
  'details',
  'info',
  'information',
  'field',
  'value',
  'for',
  'of',
  'to',
  'in',
  'is',
  'this'
]);

const SYNONYM_GROUPS: ReadonlyArray<readonly string[]> = [
  ['resume', 'cv', 'curriculum', 'vitae'],
  ['link', 'url', 'href', 'website', 'site'],
  ['age', 'dob', 'birthday', 'birth', 'born', 'years'],
  ['phone', 'mobile', 'tel', 'telephone', 'cell'],
  ['mail', 'email', 'e-mail'],
  ['name', 'fullname', 'full', 'firstname', 'lastname'],
  ['address', 'street', 'city', 'zip', 'postal', 'country', 'location']
];

export class IndexedDbVaultBlobStore implements VaultBlobBackend {
  private memoryFallback = new Map<string, StoredVaultBlobRecord>();

  private hasIndexedDb(): boolean {
    return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: 'uuid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open Vault IndexedDB'));
    });
  }

  async put(record: StoredVaultBlobRecord): Promise<void> {
    if (!this.hasIndexedDb()) {
      this.memoryFallback.set(record.uuid, record);
      return;
    }
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Vault file write failed'));
      });
    } finally {
      db.close();
    }
  }

  async get(uuid: string): Promise<StoredVaultBlobRecord | null> {
    if (!this.hasIndexedDb()) {
      return this.memoryFallback.get(uuid) ?? null;
    }
    const db = await this.openDb();
    try {
      return await new Promise<StoredVaultBlobRecord | null>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readonly');
        const req = tx.objectStore(IDB_STORE_NAME).get(uuid);
        req.onsuccess = () => resolve((req.result as StoredVaultBlobRecord | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('Vault file read failed'));
      });
    } finally {
      db.close();
    }
  }

  async delete(uuid: string): Promise<void> {
    if (!this.hasIndexedDb()) {
      this.memoryFallback.delete(uuid);
      return;
    }
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).delete(uuid);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Vault file delete failed'));
      });
    } finally {
      db.close();
    }
  }

  async clear(): Promise<void> {
    if (!this.hasIndexedDb()) {
      this.memoryFallback.clear();
      return;
    }
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Vault file clear failed'));
      });
    } finally {
      db.close();
    }
  }
}

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `vault-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeLocalPathToFileUrl(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('file://')) {
    return trimmed;
  }
  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalizedSlashes)) {
    return encodeURI(`file:///${normalizedSlashes}`);
  }
  if (normalizedSlashes.startsWith('/')) {
    return encodeURI(`file://${normalizedSlashes}`);
  }
  return null;
}

export function inferFileNameFromPath(rawPath: string): string {
  const normalized = rawPath.trim().replace(/\\/g, '/');
  const last = normalized.split('/').pop() || 'attachment';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export function inferMimeTypeFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Extension-isolated personal Data Vault stored in background `browser.storage.local`
 * and extension `IndexedDB`.
 *
 * Security boundary:
 * - Search operates strictly on `label`, `desc`, `tags`, and `fileName` (never on
 *   private `value` or `localPath` to prevent value-oracle exfiltration).
 * - `search()` returns only `{ uuid, label, desc, tags, kind, fileName, mimeType }`.
 * - Raw personal values and file bytes are resolved exclusively inside background
 *   tool execution (`resolveTextByUuid` / `resolveFileByUuid`) and sent directly to
 *   the target field without ever returning to the LLM context.
 */
export class DataVaultStore {
  private entries: Record<string, VaultEntryPrivate> | null = null;
  private initPromise: Promise<Record<string, VaultEntryPrivate>> | null = null;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly blobBackend: VaultBlobBackend = new IndexedDbVaultBlobStore()
  ) {}

  private async ensureLoaded(): Promise<Record<string, VaultEntryPrivate>> {
    if (this.entries) return this.entries;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      let loaded: Record<string, VaultEntryPrivate> = {};
      try {
        const res = await browser.storage.local.get(VAULT_STORAGE_KEY);
        const candidate = res[VAULT_STORAGE_KEY] as
          | { entries?: Record<string, VaultEntryPrivate> }
          | undefined;
        if (candidate?.entries && typeof candidate.entries === 'object') {
          loaded = candidate.entries;
        }
      } catch {
        loaded = {};
      }
      this.entries = loaded;
      this.initPromise = null;
      return this.entries;
    })();

    return this.initPromise;
  }

  private async persist(): Promise<void> {
    const current = this.entries;
    if (!current) return;
    const snapshot = structuredClone(current);
    this.persistChain = this.persistChain
      .then(async () => {
        await browser.storage.local.set({
          [VAULT_STORAGE_KEY]: { version: 1, entries: snapshot }
        });
      })
      .catch(() => undefined);
    return this.persistChain;
  }

  private toPublicMeta(entry: VaultEntryPrivate): VaultEntryMeta {
    const meta: VaultEntryMeta = {
      uuid: entry.uuid,
      label: entry.label,
      desc: entry.desc,
      tags: [...entry.tags],
      kind: entry.kind,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt
    };
    if (entry.fileName !== undefined) meta.fileName = entry.fileName;
    if (entry.mimeType !== undefined) meta.mimeType = entry.mimeType;
    if (entry.fileSize !== undefined) meta.fileSize = entry.fileSize;
    if (entry.hasLocalPath !== undefined) meta.hasLocalPath = entry.hasLocalPath;
    if (entry.hasFileBlob !== undefined) meta.hasFileBlob = entry.hasFileBlob;
    return meta;
  }

  private toSearchHit(entry: VaultEntryPrivate): VaultSearchHit {
    const hit: VaultSearchHit = {
      uuid: entry.uuid,
      label: entry.label,
      desc: entry.desc,
      tags: [...entry.tags],
      kind: entry.kind
    };
    if (entry.fileName !== undefined) hit.fileName = entry.fileName;
    if (entry.mimeType !== undefined) hit.mimeType = entry.mimeType;
    return hit;
  }

  async listMeta(): Promise<VaultEntryMeta[]> {
    const map = await this.ensureLoaded();
    return Object.values(map)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((e) => this.toPublicMeta(e));
  }

  async saveTextEntry(input: {
    uuid?: string;
    label: string;
    desc: string;
    tags: string[];
    value: string;
  }): Promise<VaultEntryMeta> {
    const map = await this.ensureLoaded();
    const uuid = input.uuid?.trim() || createUuid();
    const existing = map[uuid];
    const now = Date.now();
    const label = input.label.trim() || input.desc.trim() || 'Personal Field';
    const desc = input.desc.trim() || label;
    const tags = normalizeTags(input.tags);

    const record: VaultEntryPrivate = {
      uuid,
      label,
      desc,
      tags,
      kind: 'text',
      value: input.value,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
    map[uuid] = record;
    await this.persist();
    return this.toPublicMeta(record);
  }

  async saveFileEntry(input: {
    uuid?: string;
    label: string;
    desc: string;
    tags: string[];
    fileName?: string;
    mimeType?: string;
    fileSize?: number;
    bytesBase64?: string;
    localPath?: string;
  }): Promise<VaultEntryMeta> {
    const map = await this.ensureLoaded();
    const uuid = input.uuid?.trim() || createUuid();
    const existing = map[uuid];
    const now = Date.now();
    const label = input.label.trim() || input.desc.trim() || 'Document File';
    const desc = input.desc.trim() || label;
    const tags = normalizeTags(input.tags);

    const localPath = input.localPath?.trim() || existing?.localPath;
    const hasBlob = Boolean(input.bytesBase64) || Boolean(existing?.hasFileBlob && !input.localPath);
    const derivedName =
      input.fileName?.trim() ||
      (localPath ? inferFileNameFromPath(localPath) : undefined) ||
      existing?.fileName ||
      'document.pdf';
    const derivedMime =
      input.mimeType?.trim() ||
      existing?.mimeType ||
      inferMimeTypeFromName(derivedName);

    if (input.bytesBase64) {
      await this.blobBackend.put({
        uuid,
        fileName: derivedName,
        mimeType: derivedMime,
        bytesBase64: input.bytesBase64
      });
    }

    const record: VaultEntryPrivate = {
      uuid,
      label,
      desc,
      tags,
      kind: 'file',
      fileName: derivedName,
      mimeType: derivedMime,
      hasLocalPath: Boolean(localPath),
      hasFileBlob: Boolean(input.bytesBase64) || hasBlob,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
    if (typeof input.fileSize === 'number') {
      record.fileSize = input.fileSize;
    } else if (existing?.fileSize !== undefined) {
      record.fileSize = existing.fileSize;
    }
    if (localPath) {
      record.localPath = localPath;
    }

    map[uuid] = record;
    await this.persist();
    return this.toPublicMeta(record);
  }

  /**
   * Privileged Options-page-only helper to reveal a stored entry's value/localPath
   * for the user to inspect or edit in Settings. Never exposed to the LLM or content UI.
   */
  async revealForOptions(uuid: string): Promise<{
    uuid: string;
    value?: string;
    localPath?: string;
  } | null> {
    const map = await this.ensureLoaded();
    const entry = map[uuid];
    if (!entry) return null;
    const out: { uuid: string; value?: string; localPath?: string } = { uuid: entry.uuid };
    if (entry.value !== undefined) out.value = entry.value;
    if (entry.localPath !== undefined) out.localPath = entry.localPath;
    return out;
  }

  async deleteEntry(uuid: string): Promise<boolean> {
    const map = await this.ensureLoaded();
    const existing = map[uuid];
    if (!existing) return false;
    delete map[uuid];
    if (existing.kind === 'file') {
      await this.blobBackend.delete(uuid).catch(() => undefined);
    }
    await this.persist();
    return true;
  }

  async clear(): Promise<void> {
    this.entries = {};
    await this.blobBackend.clear().catch(() => undefined);
    await this.persist();
  }

  /**
   * Search vault metadata (`label`, `desc`, `tags`, `fileName`) so the agent can discover
   * what fields exist and pick a `uuid` without ever seeing private `value` or `localPath`.
   */
  async search(query?: string, kind?: VaultEntryKind): Promise<VaultSearchHit[]> {
    const map = await this.ensureLoaded();
    const candidates = Object.values(map).filter((e) => !kind || e.kind === kind);

    const rawQuery = (query ?? '').trim().toLowerCase();
    if (!rawQuery) {
      return candidates
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((e) => this.toSearchHit(e));
    }

    const rawTokens = rawQuery
      .replace(/['’]/g, '')
      .split(/[^a-z0-9_.-]+/)
      .filter((t) => t.length >= 2);
    const meaningfulTokens = rawTokens.filter((t) => !STOP_WORDS.has(t));
    const searchTokens = meaningfulTokens.length > 0 ? meaningfulTokens : rawTokens;
    const expandedTokens = expandSynonyms(searchTokens);

    const scored = candidates
      .map((entry) => {
        const label = entry.label.toLowerCase();
        const desc = entry.desc.toLowerCase();
        const tags = entry.tags.map((t) => t.toLowerCase());
        const fileName = (entry.fileName ?? '').toLowerCase();
        const haystack = `${label} ${desc} ${tags.join(' ')} ${fileName}`;

        let score = 0;
        if (haystack.includes(rawQuery)) score += 15;
        if (label === rawQuery || tags.includes(rawQuery)) score += 20;

        for (const tok of searchTokens) {
          if (label.includes(tok)) score += 8;
          if (tags.some((t) => t.includes(tok))) score += 7;
          if (desc.includes(tok)) score += 5;
          if (fileName.includes(tok)) score += 4;
        }

        for (const syn of expandedTokens) {
          if (haystack.includes(syn)) score += 3;
        }

        return { entry, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt);

    return scored.map((s) => this.toSearchHit(s.entry));
  }

  /**
   * Internal `toolFetch(uuid)` resolver for text fields, executed exclusively in the background worker.
   */
  async resolveTextByUuid(uuid: string): Promise<{
    uuid: string;
    label: string;
    value: string;
  }> {
    const map = await this.ensureLoaded();
    const entry = map[uuid];
    if (!entry) {
      throw new Error(`Vault entry "${uuid}" was not found.`);
    }
    if (entry.kind !== 'text') {
      throw new Error(
        `Vault entry "${uuid}" (${entry.desc}) is a file entry; use upload_from_vault instead of fill_from_vault.`
      );
    }
    if (entry.value === undefined || entry.value === '') {
      throw new Error(`Vault entry "${uuid}" has an empty text value.`);
    }
    return {
      uuid: entry.uuid,
      label: entry.label,
      value: entry.value
    };
  }

  /**
   * Internal `toolFetch(uuid)` resolver for file/PDF uploads. Reads cached binary from
   * extension IndexedDB first, or fetches a configured local `file://` path if browser
   * file-URL permissions allow it.
   */
  async resolveFileByUuid(uuid: string): Promise<{
    uuid: string;
    fileName: string;
    mimeType: string;
    bytesBase64: string;
  }> {
    const map = await this.ensureLoaded();
    const entry = map[uuid];
    if (!entry) {
      throw new Error(`Vault entry "${uuid}" was not found.`);
    }
    if (entry.kind !== 'file') {
      throw new Error(
        `Vault entry "${uuid}" (${entry.desc}) is a text entry; use fill_from_vault instead of upload_from_vault.`
      );
    }

    const storedBlob = await this.blobBackend.get(uuid);
    if (storedBlob?.bytesBase64) {
      return {
        uuid: entry.uuid,
        fileName: storedBlob.fileName || entry.fileName || 'resume.pdf',
        mimeType: storedBlob.mimeType || entry.mimeType || 'application/pdf',
        bytesBase64: storedBlob.bytesBase64
      };
    }

    if (entry.localPath) {
      const fileUrl = normalizeLocalPathToFileUrl(entry.localPath);
      if (!fileUrl) {
        throw new Error(
          `Vault file entry "${uuid}" has an invalid local path format; attach the file in Options > Vault.`
        );
      }
      try {
        const res = await fetch(fileUrl);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buffer = await res.arrayBuffer();
        const fileName = entry.fileName || inferFileNameFromPath(entry.localPath);
        const mimeType = entry.mimeType || inferMimeTypeFromName(fileName);
        return {
          uuid: entry.uuid,
          fileName,
          mimeType,
          bytesBase64: arrayBufferToBase64(buffer)
        };
      } catch {
        throw new Error(
          `Browser blocked reading the local file path for vault entry "${uuid}". Enable "Allow access to file URLs" in extension settings or attach the PDF directly under Options > Vault.`
        );
      }
    }

    throw new Error(
      `Vault file entry "${uuid}" has no stored file blob or local path configured. Attach a file under Options > Vault.`
    );
  }
}

function normalizeTags(tags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const cleaned = t.trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function expandSynonyms(tokens: string[]): string[] {
  const extra = new Set<string>();
  for (const tok of tokens) {
    for (const group of SYNONYM_GROUPS) {
      if (group.some((word) => word === tok || word.includes(tok) || tok.includes(word))) {
        for (const word of group) {
          if (word !== tok) extra.add(word);
        }
      }
    }
  }
  return Array.from(extra);
}
