// The asset ledger: assets/ledger.json is the machine record, ASSET_LEDGER.md gets a
// mirrored markdown row. Keys and signed URLs never go in either.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Cost, CreditUnit } from './prices.js';

export type LedgerStatus = 'draft' | 'approved' | 'rejected';

export interface LedgerEntry {
  id: string;
  date: string;
  tool: string;
  model: string;
  /** Prompt, or source URL and license. */
  prompt: string;
  seed?: string | number;
  usd: number;
  credits?: { unit: CreditUnit; amount: number };
  output: string;
  status: LedgerStatus;
  notes: string;
  milestone?: string;
}

export interface LedgerFile {
  entries: LedgerEntry[];
}

export interface VoiceRow {
  role: string;
  tool: string;
  voiceId: string;
  chosenFrom: string;
  date: string;
}

export const ledgerJsonPath = (root: string): string => join(root, 'assets', 'ledger.json');
export const ledgerMdPath = (root: string): string => join(root, 'ASSET_LEDGER.md');

export function readLedger(root: string): LedgerFile {
  const p = ledgerJsonPath(root);
  if (!existsSync(p)) return { entries: [] };
  const doc = JSON.parse(readFileSync(p, 'utf8')) as Partial<LedgerFile>;
  return { entries: Array.isArray(doc.entries) ? doc.entries : [] };
}

export function writeLedger(root: string, ledger: LedgerFile): void {
  const p = ledgerJsonPath(root);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(ledger, null, 2)}\n`);
}

/** Strips signed-URL query strings so a download link never lands in the repo. */
export function unsign(text: string): string {
  return text.replace(/(https?:\/\/[^\s|)"']+?)\?[^\s|)"']*/g, '$1');
}

const EN_EM_DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`, 'g');

/** One markdown table cell: no pipes, no newlines, no en or em dashes. */
export function cell(value: string | number | undefined): string {
  return unsign(String(value ?? ''))
    .replace(EN_EM_DASHES, '-')
    .replace(/\|/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCostCell(e: Pick<LedgerEntry, 'usd' | 'credits'>): string {
  const parts: string[] = [];
  if (e.usd > 0) parts.push(`$${e.usd < 0.1 ? e.usd.toFixed(4) : e.usd.toFixed(2)}`);
  if (e.credits) parts.push(`${e.credits.amount} ${e.credits.unit}`);
  return parts.length ? parts.join(' + ') : '$0';
}

/** Columns: ID, Tool, Model, Prompt or source, Seed, Cost, Output path, Status, Notes. */
export function formatAssetRow(e: LedgerEntry): string {
  const cells = [e.id, e.tool, e.model, e.prompt, e.seed ?? '', formatCostCell(e), e.output, e.status, e.notes].map(cell);
  return `| ${cells.join(' | ')} |`;
}

export function formatVoiceRow(v: VoiceRow): string {
  return `| ${[v.role, v.tool, v.voiceId, v.chosenFrom, v.date].map(cell).join(' | ')} |`;
}

/** Inserts `row` after the last row of the first table that follows `heading`. */
export function insertTableRow(md: string, heading: string, row: string): string {
  const lines = md.split('\n');
  const h = lines.findIndex((l) => l.trim() === heading);
  if (h < 0) throw new Error(`ASSET_LEDGER.md has no "${heading}" section`);
  let i = h + 1;
  while (i < lines.length && !(lines[i] ?? '').startsWith('|')) {
    if ((lines[i] ?? '').startsWith('## ')) throw new Error(`"${heading}" has no table`);
    i++;
  }
  while (i < lines.length && (lines[i] ?? '').startsWith('|')) i++;
  lines.splice(i, 0, row);
  return lines.join('\n');
}

/** Appends to assets/ledger.json and mirrors a markdown row into ASSET_LEDGER.md. */
export function recordAsset(root: string, entry: LedgerEntry): void {
  const ledger = readLedger(root);
  ledger.entries.push(entry);
  writeLedger(root, ledger);
  const md = ledgerMdPath(root);
  if (existsSync(md)) writeFileSync(md, insertTableRow(readFileSync(md, 'utf8'), '## Assets', formatAssetRow(entry)));
}

export function recordVoice(root: string, row: VoiceRow): void {
  const md = ledgerMdPath(root);
  if (existsSync(md)) writeFileSync(md, insertTableRow(readFileSync(md, 'utf8'), '## Voices', formatVoiceRow(row)));
}

/** Spend that is not an asset (the critic): ledger.json only, no markdown row. */
export function recordSpendOnly(root: string, entry: LedgerEntry): void {
  const ledger = readLedger(root);
  ledger.entries.push(entry);
  writeLedger(root, ledger);
}

export function entryFromCost(base: Omit<LedgerEntry, 'usd' | 'credits'>, cost: Cost): LedgerEntry {
  return { ...base, usd: cost.usd, ...(cost.credits ? { credits: cost.credits } : {}) };
}
